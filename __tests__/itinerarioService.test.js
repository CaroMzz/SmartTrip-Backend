/**
 * PRUEBAS UNITARIAS - itinerarioService
 *
 * Prueba la generación y gestión de itinerarios:
 * - validaciones de requisitos previos (presupuesto, transporte, moneda, duración vs ciudades)
 * - validación de coordenadas en ciudades
 * - generación de las 3 alternativas (más ahorro, equilibrada, más experiencias)
 * - selección de alternativa y consulta de itinerario activo
 */

jest.mock("../repositories/viajeRepository");
jest.mock("../services/routingService");
jest.mock("../src/database/pool", () => ({ query: jest.fn() }));

const repository = require("../repositories/viajeRepository");
const routingService = require("../services/routingService");
const itinerarioService = require("../services/itinerarioService");
const AppError = require("../services/appError");

describe("itinerarioService", () => {
    const usuarioId = "user-123";
    const viajeId = "viaje-456";

    const viajeMock = {
        id: viajeId,
        usuarioId,
        nombre: "Ruta Francesa",
        fechaInicio: "2026-07-01",
        duracionDias: 6,
        cantidadPersonas: 2,
        presupuestoTotal: 2000,
        moneda: "USD",
        transportePreferido: "tren",
        // Desde la base siempre llegan los seis criterios (prioridades.desdeFila).
        prioridades: { ahorro: 60, distancia: 0, atractivos: 40, alojamiento: 0, tren: 0, panoramicas: 0 },
        ciudades: [
            { nombre: "Paris", pais: "Francia", latitud: 48.8566, longitud: 2.3522, puntajeTuristico: 90 },
            { nombre: "Niza", pais: "Francia", latitud: 43.7102, longitud: 7.2620, puntajeTuristico: 80 }
        ],
        itinerarios: [],
        itinerarioSeleccionadoId: null
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("generar", () => {
        it("debería lanzar 404 si el viaje no existe", async () => {
            repository.buscarPorUsuario.mockResolvedValue(null);

            await expect(itinerarioService.generar(usuarioId, "inexistente")).rejects.toMatchObject({
                status: 404,
                message: "No se encontró el viaje"
            });
        });

        it("debería lanzar 409 si falta presupuesto o transporte preferido", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                presupuestoTotal: null
            });

            await expect(itinerarioService.generar(usuarioId, viajeId)).rejects.toMatchObject({
                status: 409,
                message: "Completá el presupuesto y el transporte antes de generar alternativas"
            });
        });

        it("debería lanzar 422 si la moneda es distinta de USD", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                moneda: "EUR"
            });

            await expect(itinerarioService.generar(usuarioId, viajeId)).rejects.toMatchObject({
                status: 422,
                message: "Las estimaciones actuales están disponibles solo en USD"
            });
        });

        it("debería lanzar 422 si la duración es menor que la cantidad de ciudades", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                duracionDias: 1, // 1 día para 2 ciudades no alcanza
                ciudades: [
                    { nombre: "Paris", latitud: 48.85, longitud: 2.35 },
                    { nombre: "Niza", latitud: 43.71, longitud: 7.26 }
                ]
            });

            await expect(itinerarioService.generar(usuarioId, viajeId)).rejects.toMatchObject({
                status: 422,
                message: "La duración debe permitir al menos un día por ciudad obligatoria"
            });
        });

        it("debería lanzar 422 si alguna ciudad no tiene coordenadas geográficas", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                ciudades: [
                    { nombre: "Paris", latitud: 48.85, longitud: 2.35 },
                    { nombre: "CiudadSinCoords", latitud: null, longitud: null }
                ]
            });

            await expect(itinerarioService.generar(usuarioId, viajeId)).rejects.toMatchObject({
                status: 422,
                message: "Faltan coordenadas para generar el recorrido"
            });
        });

        it("debería generar alternativas distintas, con la de tus prioridades primera y recomendada", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeMock);
            repository.guardarItinerarios.mockImplementation(async (vId, uId, alternativas) => ({
                ...viajeMock,
                itinerarios: alternativas
            }));

            const itinerarios = await itinerarioService.generar(usuarioId, viajeId);

            // Si una misma opción es la mejor en más de un sentido se muestra una sola vez,
            // así que puede haber de 1 a 3 alternativas, nunca repetidas.
            expect(itinerarios.length).toBeGreaterThanOrEqual(1);
            expect(itinerarios.length).toBeLessThanOrEqual(3);
            const tipos = itinerarios.map((i) => i.tipo);
            expect(tipos[0]).toBe("equilibrada");
            expect(new Set(tipos).size).toBe(tipos.length);
            const puntajes = itinerarios.map((i) => i.puntaje);
            expect(puntajes.every(Number.isFinite)).toBe(true);
            // Ninguna alternativa supera el puntaje de la que sigue tus prioridades.
            expect(Math.max(...puntajes)).toBe(puntajes[0]);

            // Solo la primera (según tus prioridades) es la recomendada
            const recomendados = itinerarios.filter((i) => i.recomendada === true);
            expect(recomendados).toHaveLength(1);
            expect(itinerarios[0].recomendada).toBe(true);

            // Cada alternativa debe tener calendario y presupuesto calculado
            expect(itinerarios[0].calendario.length).toBe(viajeMock.duracionDias);
            expect(itinerarios[0].presupuesto).toHaveProperty("totalEstimado");
            expect(itinerarios[0].presupuesto).toHaveProperty("categorias");
        });

        it("debería consultar routingService cuando el transporte es en auto", async () => {
            const viajeAuto = {
                ...viajeMock,
                transportePreferido: "auto"
            };
            repository.buscarPorUsuario.mockResolvedValue(viajeAuto);
            routingService.obtenerRutaEnAuto.mockResolvedValue({
                distanciaKm: 950,
                duracionHoras: 9.5,
                geometria: { type: "LineString", coordinates: [] }
            });
            repository.guardarItinerarios.mockImplementation(async (vId, uId, alternativas) => ({
                ...viajeAuto,
                itinerarios: alternativas
            }));

            await itinerarioService.generar(usuarioId, viajeId);

            expect(routingService.obtenerRutaEnAuto).toHaveBeenCalled();
        });
        it("debería generar un itinerario para un viaje de una sola ciudad (DEF-23)", async () => {
            const unaCiudad = { ...viajeMock, ciudades: [viajeMock.ciudades[0]] };
            repository.buscarPorUsuario.mockResolvedValue(unaCiudad);
            repository.guardarItinerarios.mockImplementation(async (vId, uId, alternativas) => ({ ...unaCiudad, itinerarios: alternativas }));

            const itinerarios = await itinerarioService.generar(usuarioId, viajeId);

            expect(itinerarios.length).toBeGreaterThanOrEqual(1);
            expect(itinerarios[0].tramos).toEqual([]);
            expect(itinerarios[0].calendario).toHaveLength(unaCiudad.duracionDias);
            expect(itinerarios[0].ciudades[0]).toMatchObject({ nombre: unaCiudad.ciudades[0].nombre, dias: unaCiudad.duracionDias });
            expect(Number.isFinite(itinerarios[0].puntaje)).toBe(true);
        });

    });

    describe("listar", () => {
        it("debería devolver la lista de itinerarios generados", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                itinerarios: [{ id: "itin-1", titulo: "Opción 1" }]
            });

            const resultado = await itinerarioService.listar(usuarioId, viajeId);
            expect(resultado).toHaveLength(1);
            expect(resultado[0]).toHaveProperty("id", "itin-1");
        });

        it("debería lanzar 404 si el viaje no existe", async () => {
            repository.buscarPorUsuario.mockResolvedValue(null);

            await expect(itinerarioService.listar(usuarioId, "viaje-desconocido")).rejects.toMatchObject({
                status: 404
            });
        });
    });

    describe("seleccionar", () => {
        it("debería seleccionar un itinerario existente y devolverlo", async () => {
            const itinerarioElegido = { id: "11", titulo: "Elegido" };
            repository.seleccionarItinerario.mockResolvedValue({
                ...viajeMock,
                itinerarioSeleccionadoId: "11",
                itinerarios: [itinerarioElegido]
            });

            const resultado = await itinerarioService.seleccionar(usuarioId, viajeId, "11");
            expect(resultado).toMatchObject(itinerarioElegido);
            expect(repository.seleccionarItinerario).toHaveBeenCalledWith(viajeId, usuarioId, "11");
        });

        it("debería lanzar 400 si el id del itinerario no es numérico (DEF-09)", async () => {
            await expect(itinerarioService.seleccionar(usuarioId, viajeId, "abc")).rejects.toMatchObject({ status: 400 });
            expect(repository.seleccionarItinerario).not.toHaveBeenCalled();
        });

        it("debería lanzar 400 si el id del itinerario no es string válido", async () => {
            await expect(itinerarioService.seleccionar(usuarioId, viajeId, null)).rejects.toMatchObject({
                status: 400
            });
        });

        it("debería lanzar 404 si no se encontró el viaje o el itinerario", async () => {
            repository.seleccionarItinerario.mockResolvedValue(null);

            await expect(itinerarioService.seleccionar(usuarioId, viajeId, "999")).rejects.toMatchObject({
                status: 404
            });
        });
    });

    describe("obtenerSeleccionado", () => {
        it("debería devolver el itinerario seleccionado actualmente", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                itinerarioSeleccionadoId: "itin-2",
                itinerarios: [
                    { id: "itin-1", titulo: "Opción 1" },
                    { id: "itin-2", titulo: "Opción 2" }
                ]
            });

            const resultado = await itinerarioService.obtenerSeleccionado(usuarioId, viajeId);
            expect(resultado).toHaveProperty("id", "itin-2");
            expect(resultado).toHaveProperty("titulo", "Opción 2");
        });

        it("debería lanzar 409 si todavía no se seleccionó ninguna alternativa", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                itinerarioSeleccionadoId: null
            });

            await expect(itinerarioService.obtenerSeleccionado(usuarioId, viajeId)).rejects.toMatchObject({
                status: 409,
                message: "Primero elegí una alternativa de itinerario"
            });
        });
    });

    // ── Casos borde agregados para cubrir todas las ramas ──────────────────────
    describe("generar (casos borde)", () => {
        const guardarComoVino = () => repository.guardarItinerarios.mockImplementation(async (id, usuario, itinerarios) => ({ itinerarios }));

        it("ofrece tres opciones distintas con títulos que dicen si son las mejores de todas", async () => {
            const ciudad = (nombre, pais, latitud, longitud, puntajeTuristico, diasSugeridos) => ({ nombre, pais, latitud, longitud, puntajeTuristico, diasSugeridos });
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                duracionDias: 14,
                presupuestoTotal: 8000,
                paises: ["Francia", "Espana", "Portugal"],
                ciudades: [
                    ciudad("Paris", "Francia", 48.8566, 2.3522, 98, 4),
                    ciudad("Niza", "Francia", 43.7102, 7.262, 75, 2),
                    ciudad("Barcelona", "Espana", 41.3851, 2.1734, 88, 3),
                    ciudad("Madrid", "Espana", 40.4168, -3.7038, 80, 3),
                    ciudad("Lisboa", "Portugal", 38.7223, -9.1393, 82, 3)
                ]
            });
            guardarComoVino();

            const alternativas = await itinerarioService.generar(usuarioId, viajeId);

            expect(alternativas.map((alt) => alt.titulo)).toEqual([
                "Según tus prioridades · también la más económica",
                "Otra opción económica",
                "Más experiencias"
            ]);
            const turisticos = alternativas.map((alt) => alt.metricas.puntajeTuristico);
            expect(turisticos[2]).toBe(Math.max(...turisticos));
        });

        it("con dos ciudades y dos días ofrece también el recorrido en sentido inverso", async () => {
            repository.buscarPorUsuario.mockResolvedValue({ ...viajeMock, duracionDias: 2, transportePreferido: "avion" });
            guardarComoVino();

            const alternativas = await itinerarioService.generar(usuarioId, viajeId);

            expect(alternativas).toHaveLength(2);
            expect(alternativas[1]).toMatchObject({ tipo: "sentido_inverso", titulo: "El mismo recorrido en sentido inverso" });
            expect(alternativas[1].calendario[0].ciudad).not.toBe(alternativas[0].calendario[0].ciudad);
        });

        it("con una sola ciudad no hay sentido inverso que ofrecer", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock, transportePreferido: "avion", ciudades: [viajeMock.ciudades[0]]
            });
            guardarComoVino();

            expect(await itinerarioService.generar(usuarioId, viajeId)).toHaveLength(1);
        });

        it("sin prioridades guardadas usa las de por defecto", async () => {
            repository.buscarPorUsuario.mockResolvedValue({ ...viajeMock, prioridades: null });
            guardarComoVino();

            const [recomendada] = await itinerarioService.generar(usuarioId, viajeId);

            expect(recomendada.recomendada).toBe(true);
            expect(Number.isFinite(recomendada.puntaje)).toBe(true);
        });

        it("en avión ignora las prioridades de tren y panorámicas y lo avisa", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                transportePreferido: "avion",
                prioridades: { ahorro: 40, distancia: 0, atractivos: 20, alojamiento: 0, tren: 20, panoramicas: 20 }
            });
            guardarComoVino();

            const alternativas = await itinerarioService.generar(usuarioId, viajeId);

            for (const alternativa of alternativas) {
                expect(alternativa.desglosePuntaje.R).toBe(0);
                expect(alternativa.notas).toEqual(expect.arrayContaining([
                    'Como el viaje es en avión, no se tuvo en cuenta "Priorizar tren sobre avión".',
                    'Como el viaje es en avión, no se tuvo en cuenta "Priorizar rutas panorámicas".'
                ]));
            }
        });

        it("con más de 7 ciudades usa vecino más cercano y 2-opt, y propone excursiones", async () => {
            const ciudad = (nombre, pais, latitud, longitud, puntajeTuristico = null, extra = {}) => ({ nombre, pais, latitud, longitud, puntajeTuristico, ...extra });
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                moneda: undefined,
                duracionDias: 14,
                prioridades: { ahorro: 20, distancia: 20, atractivos: 20, alojamiento: 10, tren: 20, panoramicas: 10 },
                ciudades: [
                    ciudad("Amsterdam", "Paises Bajos", 52.3676, 4.9041, 90, { idExterno: "local-NL-amsterdam" }),
                    ciudad("Praga", "Republica Checa", 50.0755, 14.4378),
                    ciudad("Rotterdam", "Paises Bajos", 51.9244, 4.4777, 60),
                    ciudad("Viena", "Austria", 48.2082, 16.3738, 85),
                    ciudad("Paris", "Francia", 48.8566, 2.3522),
                    ciudad("Salzburgo", "Austria", 47.8095, 13.0550, 70),
                    ciudad("Berlin", "Alemania", 52.5200, 13.4050),
                    ciudad("Munich", "Alemania", 48.1351, 11.5820, 75),
                    ciudad("Pueblo", "Paises Bajos", 52.1, 5.1)
                ]
            });
            guardarComoVino();

            const alternativas = await itinerarioService.generar(usuarioId, viajeId);

            expect(alternativas.length).toBeGreaterThanOrEqual(2);
            expect(alternativas.filter((alt) => alt.recomendada)).toHaveLength(1);
            const conExcursion = alternativas.find((alt) => alt.calendario.some((dia) => dia.tipo === "excursion"));
            expect(conExcursion.notas.at(-1)).toMatch(/excursión de día/);
            expect(conExcursion.tramos.some((tramo) => tramo.tipo === "excursion")).toBe(true);
            const pueblo = alternativas[0].ciudades.find((item) => item.nombre === "Pueblo");
            expect(pueblo).toMatchObject({ idExterno: null, puntajeTuristico: 50 });
            expect(alternativas[0].desglosePuntaje.R).toBeGreaterThan(0);
        });

        it("en avión con una sola ciudad no hay traslados ni excursiones", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock, transportePreferido: "avion", duracionDias: 3,
                ciudades: [{ nombre: "Paris", pais: "Francia", latitud: 48.8566, longitud: 2.3522, puntajeTuristico: 90 }]
            });
            guardarComoVino();
            const [alternativa] = await itinerarioService.generar(usuarioId, viajeId);
            expect(alternativa.tramos).toEqual([]);
            expect(alternativa.metricas.distanciaTotalKm).toBe(0);
        });

        it("rechaza un transporte que no une las ciudades", async () => {
            repository.buscarPorUsuario.mockResolvedValue({
                ...viajeMock,
                ciudades: [
                    { nombre: "Tokio", pais: "Japon", latitud: 35.6762, longitud: 139.6503 },
                    { nombre: "Madrid", pais: "Espana", latitud: 40.4168, longitud: -3.7038 }
                ]
            });
            await expect(itinerarioService.generar(usuarioId, viajeId)).rejects.toMatchObject({ status: 422 });
        });

        it("responde 404 si el viaje desaparece al guardar", async () => {
            repository.buscarPorUsuario.mockResolvedValue({ ...viajeMock });
            repository.guardarItinerarios.mockResolvedValue(null);
            await expect(itinerarioService.generar(usuarioId, viajeId)).rejects.toMatchObject({ status: 404 });
        });
    });

    it("obtenerSeleccionado responde 404 si el viaje no existe", async () => {
        repository.buscarPorUsuario.mockResolvedValue(null);
        await expect(itinerarioService.obtenerSeleccionado(usuarioId, viajeId)).rejects.toMatchObject({ status: 404 });
    });

    it("con dos ciudades en las mismas coordenadas el costo por tramo es 0", async () => {
        repository.buscarPorUsuario.mockResolvedValue({
            ...viajeMock,
            ciudades: [
                { nombre: "Rotterdam", pais: "Paises Bajos", latitud: 51.9244, longitud: 4.4777 },
                { nombre: "Rotterdam Centro", pais: "Paises Bajos", latitud: 51.9244, longitud: 4.4777 }
            ]
        });
        repository.guardarItinerarios.mockImplementation(async (id, usuario, itinerarios) => ({ itinerarios }));
        const [alternativa] = await itinerarioService.generar(usuarioId, viajeId);
        expect(alternativa.tramos[0]).toMatchObject({ distanciaKm: 0, costoUsd: 0 });
    });

    it("listar devuelve [] si el viaje no tiene itinerarios cargados", async () => {
        repository.buscarPorUsuario.mockResolvedValue({ ...viajeMock, itinerarios: undefined });
        await expect(itinerarioService.listar(usuarioId, viajeId)).resolves.toEqual([]);
    });
});
