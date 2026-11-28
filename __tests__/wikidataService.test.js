const wikidata = require("../services/wikidataService");

const jsonResponse = (cuerpo, ok = true, status = 200) => ({
    ok, status, json: async () => cuerpo, text: async () => (typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo))
});

beforeEach(() => {
    global.fetch = jest.fn();
});
afterEach(() => jest.restoreAllMocks());

describe("wikidataService.obtenerAtractivos", () => {
    it("devuelve [] sin consultar si el id no es de Wikidata", async () => {
        await expect(wikidata.obtenerAtractivos(undefined)).resolves.toEqual([]);
        await expect(wikidata.obtenerAtractivos("abc")).resolves.toEqual([]);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("mapea las atracciones válidas y las guarda en caché", async () => {
        fetch.mockResolvedValue(jsonResponse({
            results: {
                bindings: [
                    {
                        atraccion: { value: "http://www.wikidata.org/entity/Q1" }, atraccionLabel: { value: "Coliseo" },
                        coordenadas: { value: "Point(12.49 41.89)" }, descripcion: { value: "anfiteatro" }
                    },
                    { atraccion: { value: "http://www.wikidata.org/entity/Q2" }, atraccionLabel: { value: "Sin coordenadas" } },
                    { coordenadas: { value: "Point(1 2)" } }
                ]
            }
        }));
        const esperado = [{
            idExterno: "Q1", nombre: "Coliseo", descripcion: "anfiteatro", longitud: 12.49, latitud: 41.89,
            urlFuente: "http://www.wikidata.org/entity/Q1"
        }];
        await expect(wikidata.obtenerAtractivos("Q100")).resolves.toEqual(esperado);
        await expect(wikidata.obtenerAtractivos("Q100")).resolves.toEqual(esperado);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("vuelve a consultar cuando vence la caché y tolera descripciones vacías", async () => {
        fetch.mockResolvedValue(jsonResponse({
            results: { bindings: [{ atraccion: { value: "x/Q3" }, atraccionLabel: { value: "Foro" }, coordenadas: { value: "Point(1 2)" } }] }
        }));
        const ahora = Date.now();
        jest.spyOn(Date, "now").mockReturnValue(ahora);
        await wikidata.obtenerAtractivos("Q101");
        Date.now.mockReturnValue(ahora + 2 * 60 * 60 * 1000);
        const [atractivo] = await wikidata.obtenerAtractivos("Q101");
        expect(atractivo.descripcion).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("devuelve [] si falla la red, la respuesta o el JSON", async () => {
        fetch.mockRejectedValueOnce(new Error("red"));
        await expect(wikidata.obtenerAtractivos("Q102")).resolves.toEqual([]);
        fetch.mockResolvedValueOnce(jsonResponse({}, false, 500));
        await expect(wikidata.obtenerAtractivos("Q102")).resolves.toEqual([]);
        fetch.mockResolvedValueOnce({ ok: true, json: async () => { throw new Error("json"); } });
        await expect(wikidata.obtenerAtractivos("Q102")).resolves.toEqual([]);
        fetch.mockResolvedValueOnce(jsonResponse({}));
        await expect(wikidata.obtenerAtractivos("Q103")).resolves.toEqual([]);
    });
});

describe("wikidataService.obtenerPuntosInteres", () => {
    const fila = (id, tipo, links, loc) => ({
        item: { value: `http://www.wikidata.org/entity/${id}` }, tipo: { value: tipo }, links: { value: String(links) },
        ...(loc ? { loc: { value: loc } } : {})
    });

    it("cuenta por tipo, elige los destacados y completa nombre, descripción y foto", async () => {
        fetch
            .mockResolvedValueOnce(jsonResponse({
                results: {
                    bindings: [
                        fila("Q1", "museo", 50, "Point(2.33 48.86)"),
                        fila("Q1", "museo", 50, "Point(2.33 48.86)"),
                        fila("Q2", "museo", 90),
                        fila("Q3", "parque", 10, "Point(1 1)"),
                        fila("Q4", "atraccion", 5, "Point(1 1)"),
                        fila("Q5", "monumento", 1, "Point(1 1)")
                    ]
                }
            }))
            .mockResolvedValueOnce(jsonResponse({
                entities: {
                    Q1: {
                        labels: { es: { value: "Louvre" } }, descriptions: { en: { value: "museum" } },
                        claims: { P18: [{ mainsnak: { datavalue: { value: "Louvre foto.jpg" } } }] }
                    },
                    Q2: { labels: { en: { value: "Orsay" } } },
                    Q3: { labels: { es: { value: "Q3" } } },
                    Q4: { labels: {} }
                }
            }));

        const { totales, puntos } = await wikidata.obtenerPuntosInteres(48.86, 2.33);
        expect(totales).toEqual({ museo: 2, monumento: 1, parque: 1, restaurante: 0, atraccion: 1 });
        expect(puntos).toEqual([
            {
                idExterno: "Q2", tipo: "museo", nombre: "Orsay", descripcion: null, fotografiaUrl: null,
                latitud: null, longitud: null, urlFuente: "https://www.wikidata.org/wiki/Q2"
            },
            {
                idExterno: "Q1", tipo: "museo", nombre: "Louvre", descripcion: "museum",
                fotografiaUrl: "https://commons.wikimedia.org/wiki/Special:FilePath/Louvre%20foto.jpg?width=800",
                latitud: 48.86, longitud: 2.33, urlFuente: "https://www.wikidata.org/wiki/Q1"
            }
        ]);
        expect(fetch.mock.calls[0][1].body.get("query")).toContain('wikibase:radius "6"');
    });

    it("se queda con 8 destacados por tipo y acepta otro radio", async () => {
        const filas = Array.from({ length: 60 }, (_, i) => fila(`Q${i + 1}`, ["museo", "monumento", "parque", "restaurante", "atraccion"][i % 5], i));
        fetch
            .mockResolvedValueOnce(jsonResponse({ results: { bindings: filas } }))
            .mockResolvedValue(jsonResponse({ entities: {} }));
        const { puntos } = await wikidata.obtenerPuntosInteres(1, 1, 10);
        expect(puntos).toEqual([]);
        expect(fetch.mock.calls[0][1].body.get("query")).toContain('wikibase:radius "10"');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("tolera una respuesta sin resultados", async () => {
        fetch.mockResolvedValueOnce(jsonResponse({})).mockResolvedValueOnce(jsonResponse({ entities: {} }));
        await expect(wikidata.obtenerPuntosInteres(1, 1)).resolves.toMatchObject({ puntos: [] });
    });

    it("falla si el SPARQL responde un error o HTML", async () => {
        fetch.mockResolvedValueOnce(jsonResponse("error", false, 500));
        await expect(wikidata.obtenerPuntosInteres(1, 1)).rejects.toThrow("HTTP 500");
        fetch.mockResolvedValueOnce(jsonResponse("<html>", true, 200));
        await expect(wikidata.obtenerPuntosInteres(1, 1)).rejects.toThrow("HTTP 200");
    });

    it("falla si la API de entidades responde un error", async () => {
        fetch
            .mockResolvedValueOnce(jsonResponse({ results: { bindings: [fila("Q1", "museo", 1)] } }))
            .mockResolvedValueOnce(jsonResponse({}, false, 503));
        await expect(wikidata.obtenerPuntosInteres(1, 1)).rejects.toThrow("HTTP 503");
    });
});
