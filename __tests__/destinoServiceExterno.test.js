// Casos de destinoService que dependen de servicios externos (Photon, GeoDB, Wikipedia, Unsplash),
// con fetch simulado y claves de API configuradas.
jest.mock("../config", () => ({ geoDbRapidApiKey: "clave-geodb", unsplashAccessKey: "clave-unsplash" }));
jest.mock("../services/wikidataService", () => ({ obtenerAtractivos: jest.fn() }));
jest.mock("../repositories/destinoRepository", () => ({ obtenerFicha: jest.fn() }));
jest.mock("../services/fichaDestinoService", () => ({ construirFicha: jest.fn() }));
jest.mock("../src/database/pool", () => ({ query: jest.fn() }));

const config = require("../config");
const wikidataService = require("../services/wikidataService");
const destinoRepository = require("../repositories/destinoRepository");
const fichaDestinoService = require("../services/fichaDestinoService");
const destinoService = require("../services/destinoService");

const json = (cuerpo, status = 200) => ({ ok: status < 400, status, json: async () => cuerpo });
const feature = (osmId, propiedades = {}, coordenadas = [-60.6, -32.9]) => ({
    geometry: coordenadas ? { coordinates: coordenadas } : undefined,
    properties: { osm_type: "R", osm_id: osmId, name: "Rosario", country: "Argentina", countrycode: "ar", ...propiedades }
});
// Cada prueba usa nombres distintos: el servicio guarda una caché en memoria entre llamadas.
let contador = 0;
const unico = (texto) => `${texto}${++contador}`;

// Responde según el host o el tipo de consulta de Wikipedia.
const ruteo = (rutas) => async (url) => {
    const u = new URL(url);
    if (u.hostname === "photon.komoot.io") return rutas.photon?.(u) ?? json({ features: [] });
    if (u.hostname === "wft-geo-db.p.rapidapi.com") return rutas.geodb?.(u) ?? json({});
    if (u.hostname === "api.unsplash.com") return rutas.unsplash?.(u) ?? json({});
    if (u.searchParams.get("generator") === "geosearch") return rutas.cercanos?.(u) ?? json({});
    if (u.hostname === "es.wikipedia.org") return rutas.articulo?.(u) ?? json({});
    throw new Error(`URL inesperada ${url}`);
};

beforeEach(() => {
    jest.clearAllMocks();
    config.geoDbRapidApiKey = "clave-geodb";
    config.unsplashAccessKey = "clave-unsplash";
    wikidataService.obtenerAtractivos.mockResolvedValue([]);
    global.fetch = jest.fn(ruteo({}));
});
afterEach(() => jest.restoreAllMocks());

describe("destinoService con servicios externos", () => {
    describe("buscar en Photon", () => {
        it("convierte los lugares, filtra países y descarta repetidos o incompletos", async () => {
            const nombre = unico("Pueblito");
            fetch.mockImplementation(ruteo({
                photon: () => json({
                    features: [
                        feature(1, { name: nombre, extra: { wikidata: "Q5" }, county: "Depto" }),
                        feature(1, { name: nombre }),
                        feature(2, { name: nombre, countrycode: "fr", country: undefined }),
                        feature(3, { name: nombre, countrycode: undefined }),
                        feature(4, { name: undefined }),
                        feature(5, { name: nombre }, null),
                        feature(6, { name: nombre, osm_type: undefined, extra: { wikidata: "no" } }, ["x", "y"]),
                        { geometry: { coordinates: [1, 1] } }
                    ]
                })
            }));
            const resultados = await destinoService.buscar(nombre, ["AR"]);
            expect(resultados).toEqual([expect.objectContaining({
                idExterno: "osm-R-1", nombre, pais: "Argentina", codigoPais: "AR", wikiDataId: "Q5", region: "Depto"
            })]);

            // La misma búsqueda sale de la caché.
            fetch.mockClear();
            await destinoService.buscar(nombre, ["AR"]);
            expect(fetch).not.toHaveBeenCalled();
        });

        it("sin filtro de países acepta cualquier país del catálogo y tolera respuestas sin features", async () => {
            const nombre = unico("Villa");
            fetch.mockImplementation(ruteo({ photon: () => json({ features: [feature(9, { name: nombre, countrycode: "fr", state: "Region" })] }) }));
            await expect(destinoService.buscar(nombre, [])).resolves.toEqual([expect.objectContaining({ pais: "Francia", region: "Region" })]);
            fetch.mockImplementation(ruteo({ photon: () => json({}) }));
            await expect(destinoService.buscar(unico("Nada"), [])).resolves.toEqual([]);
        });

        it.each([
            ["sin conexión", () => { throw new Error("red"); }],
            ["con límite de pedidos", () => json({}, 429)],
            ["con error", () => json({}, 500)],
            ["con JSON inválido", () => ({ ok: true, status: 200, json: async () => { throw new Error("json"); } })]
        ])("devuelve el catálogo si Photon responde %s", async (_, photon) => {
            fetch.mockImplementation(ruteo({ photon }));
            await expect(destinoService.buscar(unico("Zzz"), [])).resolves.toEqual([]);
        });

        it("descarta la entrada más vieja cuando la caché se llena", async () => {
            fetch.mockImplementation(ruteo({ photon: () => json({ features: [] }) }));
            for (let i = 0; i < 305; i++) await destinoService.buscar(unico("Lleno"), []);
            const primera = `Lleno${contador - 304}`;
            fetch.mockClear();
            await destinoService.buscar(primera, []);
            expect(fetch).toHaveBeenCalledTimes(1);
        });

        it("vuelve a consultar cuando la caché vence", async () => {
            const nombre = unico("Vence");
            const ahora = Date.now();
            jest.spyOn(Date, "now").mockReturnValue(ahora);
            await destinoService.buscar(nombre, []);
            Date.now.mockReturnValue(ahora + 16 * 60 * 1000);
            fetch.mockClear();
            await destinoService.buscar(nombre, []);
            expect(fetch).toHaveBeenCalledTimes(1);
        });
    });

    describe("verificarCiudadPorNombre", () => {
        it("sin país ni coordenadas acepta la primera ciudad con ese nombre", async () => {
            const nombre = unico("Ciudad");
            fetch.mockImplementation(ruteo({
                photon: (u) => {
                    expect(u.searchParams.get("q")).toBe(nombre);
                    return json({ features: [feature(20, { name: "Otra" }), feature(21, { name: nombre })] });
                }
            }));
            await expect(destinoService.verificarCiudadPorNombre({ nombre })).resolves.toMatchObject({ idExterno: "osm-R-21" });
        });

        it("con país exige que coincida y rechaza países fuera del catálogo", async () => {
            const nombre = unico("Ciudad");
            fetch.mockImplementation(ruteo({ photon: () => json({ features: [feature(22, { name: nombre, countrycode: "fr" })] }) }));
            await expect(destinoService.verificarCiudadPorNombre({ nombre, pais: "Argentina" })).resolves.toBeNull();
            await expect(destinoService.verificarCiudadPorNombre({ nombre, pais: "Narnia" })).resolves.toBeNull();
            fetch.mockImplementation(ruteo({ photon: () => json({}) }));
            await expect(destinoService.verificarCiudadPorNombre({ nombre, pais: "Francia" })).resolves.toBeNull();
        });
    });

    describe("verificarCiudadExterna", () => {
        it("devuelve null sin consultar si el id no es de OpenStreetMap", async () => {
            await expect(destinoService.verificarCiudadExterna({ nombre: "x" })).resolves.toBeNull();
            await expect(destinoService.verificarCiudadExterna({ idExterno: "osm-X-1", nombre: "x" })).resolves.toBeNull();
            expect(fetch).not.toHaveBeenCalled();
        });

        it("busca el lugar por tipo e id de OpenStreetMap", async () => {
            fetch.mockImplementation(ruteo({
                photon: () => json({ features: [{ geometry: { coordinates: [1, 1] } }, feature(30, { name: "Rosario" })] })
            }));
            await expect(destinoService.verificarCiudadExterna({ idExterno: "osm-R-30", nombre: "Rosario", pais: "Argentina" }))
                .resolves.toMatchObject({ idExterno: "osm-R-30", pais: "Argentina" });
        });

        it("devuelve null si el lugar está fuera del catálogo o Photon no trae resultados", async () => {
            fetch.mockImplementation(ruteo({ photon: () => json({ features: [feature(31, { countrycode: "ve" })] }) }));
            await expect(destinoService.verificarCiudadExterna({ idExterno: "osm-R-31", nombre: "Valencia" })).resolves.toBeNull();
            fetch.mockImplementation(ruteo({ photon: () => json({}) }));
            await expect(destinoService.verificarCiudadExterna({ idExterno: "osm-R-32", nombre: "Valencia" })).resolves.toBeNull();
        });
    });

    describe("obtener una ciudad del catálogo", () => {
        it("usa la ficha guardada por el batch y la guarda en caché", async () => {
            destinoRepository.obtenerFicha.mockResolvedValue({
                descripcion: "Capital", fotografiaUrl: "roma.jpg", puntajeTuristico: 95, diasSugeridos: 4,
                proveedor: "Wikidata", actualizadoEn: "2026-11-01",
                puntos: [
                    { tipo: "museo", nombre: "Vaticano", fotografiaUrl: "v.jpg" },
                    { tipo: "atraccion", nombre: "Coliseo", fotografiaUrl: null }
                ]
            });
            const ficha = await destinoService.obtener("local-IT-roma", "Roma", null);
            expect(ficha).toMatchObject({
                descripcion: "Capital", puntajeTuristico: 95, tiempoSugeridoDias: 4, fuenteContenido: "Wikidata", actualizadoEn: "2026-11-01",
                atractivos: [expect.objectContaining({ nombre: "Coliseo" })]
            });
            expect(ficha.fotos.map((foto) => foto.url)).toEqual(["roma.jpg", "v.jpg"]);
            expect(ficha.categoriasSinDatos).toEqual(["monumentos", "parques", "restaurantes"]);

            destinoRepository.obtenerFicha.mockClear();
            await destinoService.obtener("local-IT-roma", "Roma", null);
            expect(destinoRepository.obtenerFicha).not.toHaveBeenCalled();
        });

        it("si no hay ficha la arma en el momento y no la guarda si hubo avisos", async () => {
            destinoRepository.obtenerFicha.mockResolvedValue(null);
            fichaDestinoService.construirFicha.mockResolvedValue({ ficha: null, avisos: ["sin datos"] });
            const ficha = await destinoService.obtener("local-IT-venecia", "Venecia", "IT");
            expect(ficha).toMatchObject({
                descripcion: null, fotos: [], puntajeTuristico: null, tiempoSugeridoDias: null,
                fuenteContenido: null, actualizadoEn: null, avisos: ["sin datos"]
            });
            await destinoService.obtener("local-IT-venecia", "Venecia", "IT");
            expect(fichaDestinoService.construirFicha).toHaveBeenCalledTimes(2);
        });
    });

    describe("obtener una ciudad de OpenStreetMap", () => {
        it("usa el lugar en caché, Wikidata y Unsplash", async () => {
            const nombre = unico("Rosarito");
            fetch.mockImplementation(ruteo({ photon: () => json({ features: [feature(40, { name: nombre, extra: { wikidata: "Q40" } })] }) }));
            await destinoService.buscar(nombre, []);

            fetch.mockClear();
            wikidataService.obtenerAtractivos.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ nombre: `A${i}` })));
            fetch.mockImplementation(ruteo({
                unsplash: () => json({
                    results: [
                        {
                            id: "f1", urls: { regular: "r1" }, alt_description: "río",
                            user: { name: "Ana", links: { html: "https://unsplash.com/@ana" } }, links: { html: "https://unsplash.com/photos/f1" }
                        },
                        { id: "f2", urls: { regular: "r2" }, description: "puente", user: { links: { html: "https://unsplash.com/@x" } }, links: { html: "https://unsplash.com/photos/f2" } },
                        { id: "f3", urls: { regular: "r3" }, user: {}, links: {} },
                        { id: "f4" }
                    ]
                })
            }));
            const destino = await destinoService.obtener("osm-R-40", nombre, null);
            expect(destino).toMatchObject({ wikiDataId: "Q40", puntajeTuristico: 100, fuenteGeografica: "Photon / OpenStreetMap" });
            expect(destino.atractivos).toHaveLength(12);
            expect(destino.fotos).toEqual([
                expect.objectContaining({
                    idExterno: "f1", textoAlternativo: "río", fotografo: "Ana", atribucion: "Foto de Ana en Unsplash",
                    urlFotografo: "https://unsplash.com/@ana?utm_source=SmartTrip&utm_medium=referral"
                }),
                expect.objectContaining({ idExterno: "f2", textoAlternativo: "puente", fotografo: "Fotógrafo de Unsplash" })
            ]);
            expect(fetch.mock.calls.some(([url]) => new URL(url).hostname === "photon.komoot.io")).toBe(false);
        });

        it("busca el lugar en Photon y arma la ficha con Wikipedia", async () => {
            fetch.mockImplementation(ruteo({
                photon: (u) => {
                    expect(u.searchParams.get("q")).toBe("Tandil Argentina");
                    return json({ features: [{}, feature(41, { name: "Tandil" }, [-59.13, -37.32])] });
                },
                articulo: () => json({
                    query: {
                        pages: [
                            { missing: true },
                            { pageid: 1, title: "Tandil", extract: "Tandil puede referirse a varias cosas" },
                            { pageid: 2, title: "Tandil", extract: "Lejos", coordinates: [{ lat: 10, lon: 10 }] },
                            { pageid: 3, title: "Tandil", extract: "Ciudad serrana" }
                        ]
                    }
                }),
                cercanos: () => json({
                    query: {
                        pages: [
                            { pageid: 4, title: "Cerro", extract: "Cerro", fullurl: "u4" },
                            { pageid: 5, title: "Lago", extract: "Lago", fullurl: "u5", index: 1 },
                            { pageid: 6, title: "Sin texto" },
                            { pageid: 7, title: "Plaza", extract: "Plaza", fullurl: "u7" }
                        ]
                    }
                }),
                unsplash: () => json({}, 500)
            }));
            const destino = await destinoService.obtener("osm-R-41", "Tandil", "Argentina");
            expect(destino).toMatchObject({ descripcion: "Ciudad serrana", fuenteContenido: "Wikipedia", fotos: [], puntajeTuristico: null });
            expect(destino.atractivos.map((a) => a.nombre)).toEqual(["Cerro", "Plaza", "Lago"]);
        });

        it("responde 400 con un id de OpenStreetMap mal formado y 404 si Photon no lo encuentra", async () => {
            await expect(destinoService.obtener("osm-X-1", "x", null)).rejects.toMatchObject({ status: 400 });
            fetch.mockImplementation(ruteo({ photon: () => json({}) }));
            await expect(destinoService.obtener("osm-R-42", "", null)).rejects.toMatchObject({ status: 404 });
            const [url] = fetch.mock.calls[0];
            expect(new URL(url).searchParams.has("q")).toBe(false);
        });
    });

    describe("obtener una ciudad de GeoDB", () => {
        it("arma el destino con los datos de GeoDB", async () => {
            fetch.mockImplementation(ruteo({
                geodb: (u) => {
                    expect(u.pathname).toBe("/v1/geo/cities/Q1234");
                    expect(u.searchParams.get("languageCode")).toBe("es");
                    return json({ data: { id: 1234, name: "Córdoba", country: "Argentina", countryCode: "AR", region: "Córdoba", latitude: -31.4, longitude: -64.2, population: 1500000, wikiDataId: "Q1234" } });
                },
                articulo: () => json({ query: { pages: [{ pageid: 1, title: "Córdoba", extract: "Ciudad", coordinates: [{ lat: -31.4, lon: -64.2 }] }] } }),
                cercanos: () => { throw new Error("timeout"); },
                unsplash: () => { throw new Error("timeout"); }
            }));
            const destino = await destinoService.obtener("Q1234", "Cordoba", "AR");
            expect(destino).toMatchObject({
                idExterno: "1234", nombre: "Córdoba", pais: "Argentina", codigoPais: "AR", region: "Córdoba",
                poblacion: 1500000, descripcion: "Ciudad", fuenteGeografica: "GeoDB Cities"
            });
        });

        it("completa con el nombre y país pedidos y valores nulos", async () => {
            fetch.mockImplementation(ruteo({
                geodb: () => json({ data: { id: 5 } }),
                articulo: () => json({}, 500),
                unsplash: () => ({ ok: true, json: async () => { throw new Error("json"); } })
            }));
            const destino = await destinoService.obtener("geo-5", "Pueblo", "Argentina");
            expect(destino).toMatchObject({
                nombre: "Pueblo", pais: "Argentina", wikiDataId: null, codigoPais: null, region: null, latitud: null,
                longitud: null, poblacion: null, descripcion: null, atractivos: [], fotos: [], fuenteContenido: null
            });

            fetch.mockImplementation(ruteo({ geodb: () => json({ data: { id: 6 } }), articulo: () => json({ query: { pages: [{ pageid: 1, title: "Pueblo", extract: "Texto" }] } }) }));
            const sinPais = await destinoService.obtener("geo-6", "Pueblo", null);
            expect(sinPais).toMatchObject({ pais: null, descripcion: "Texto", fuenteContenido: "Wikipedia" });
        });

        it("sin Unsplash configurado no busca fotos", async () => {
            config.unsplashAccessKey = "";
            fetch.mockImplementation(ruteo({ geodb: () => json({ data: { id: 7, name: "X" } }) }));
            await destinoService.obtener("geo-7", "X", null);
            expect(fetch.mock.calls.some(([url]) => new URL(url).hostname === "api.unsplash.com")).toBe(false);
        });

        it("responde 404 si GeoDB no tiene la ciudad", async () => {
            fetch.mockImplementation(ruteo({ geodb: () => json({}) }));
            await expect(destinoService.obtener("geo-8", "X", null)).rejects.toMatchObject({ status: 404 });
        });

        it.each([
            ["no responde", () => { throw new Error("red"); }, 502],
            ["limita los pedidos", () => json({}, 429), 503],
            ["rechaza la clave", () => json({}, 401), 503],
            ["no da acceso", () => json({}, 403), 503],
            ["devuelve un error", () => json({}, 500), 502],
            ["devuelve JSON inválido", () => ({ ok: true, status: 200, json: async () => { throw new Error("json"); } }), 502]
        ])("informa cuando GeoDB %s", async (_, geodb, status) => {
            fetch.mockImplementation(ruteo({ geodb }));
            await expect(destinoService.obtener(unico("geo-err-"), "X", null)).rejects.toMatchObject({ status });
        });
    });
});
