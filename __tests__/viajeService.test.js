/**
 * PRUEBAS UNITARIAS - viajeService
 *
 * En este test probamos todas las operaciones sobre viajes:
 * - crear (validaciones de campos requeridos, ciudades, fechas, duraciones, etc.)
 * - listar (recorrido y vista pública)
 * - obtener (existente vs 404)
 * - actualizar (campos permitidos, actualización en borrador)
 * - configurar (actualización parcial de preferencias)
 * - borrar (éxito vs 404)
 */

jest.mock("../repositories/viajeRepository");
jest.mock("../src/database/pool", () => ({ query: jest.fn() }));

const repository = require("../repositories/viajeRepository");
const destinoService = require("../services/destinoService");
const viajeService = require("../services/viajeService");
const AppError = require("../services/appError");

describe("viajeService", () => {
    const usuarioId = "user-123";
    const viajeBaseMock = {
        id: "viaje-1",
        usuarioId,
        nombre: "Eurotrip 2026",
        paises: ["Francia", "Espana"],
        ciudades: [
            { nombre: "Paris", pais: "Francia", latitud: 48.8566, longitud: 2.3522, orden: 0, puntajeTuristico: null },
            { nombre: "Madrid", pais: "Espana", latitud: 40.4168, longitud: -3.7038, orden: 1, puntajeTuristico: null }
        ],
        fechaInicio: "2026-05-10",
        duracionDias: 15,
        cantidadPersonas: 2,
        presupuestoTotal: 3000,
        moneda: "EUR",
        transportePreferido: "tren",
        prioridades: { ahorro: 50, atractivos: 50 },
        estado: "borrador",
        itinerarios: [],
        itinerarioSeleccionadoId: null,
        creadoEn: "2026-01-01T00:00:00.000Z",
        actualizadoEn: "2026-01-01T00:00:00.000Z"
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("crear", () => {
        const datosValidos = {
            nombre: "Vacaciones en Europa",
            paises: ["Francia", "Espana"],
            ciudadesObligatorias: ["Paris", "Madrid"],
            fechaInicio: "2027-06-01",
            duracionDias: 10,
            cantidadPersonas: 2,
            presupuestoTotal: 2500,
            moneda: "USD",
            transportePreferido: "tren",
            prioridades: { ahorro: 60, atractivos: 40 }
        };

        it("debería crear un viaje exitosamente cuando los datos son válidos", async () => {
            repository.crear.mockResolvedValue({
                ...viajeBaseMock,
                nombre: datosValidos.nombre,
                fechaInicio: datosValidos.fechaInicio,
                duracionDias: 10
            });

            const resultado = await viajeService.crear(usuarioId, datosValidos);

            expect(resultado).toHaveProperty("id", "viaje-1");
            expect(resultado).toHaveProperty("nombre", "Vacaciones en Europa");
            expect(resultado).toHaveProperty("fechaFin", "2027-06-10"); // 10 días desde el 2027-06-01
            expect(repository.crear).toHaveBeenCalledTimes(1);
        });

        it("debería rechazar si contiene campos no permitidos", async () => {
            const datosConExtra = {
                ...datosValidos,
                campoInvalido: "hack"
            };

            await expect(viajeService.crear(usuarioId, datosConExtra)).rejects.toThrow(AppError);
            await expect(viajeService.crear(usuarioId, datosConExtra)).rejects.toMatchObject({
                status: 400,
                message: "El viaje contiene campos no permitidos"
            });
        });

        it("debería fallar si faltan campos obligatorios", async () => {
            const datosIncompletos = {
                nombre: "Incompleto"
            };

            await expect(viajeService.crear(usuarioId, datosIncompletos)).rejects.toMatchObject({
                status: 400,
                message: "Hay errores en los datos enviados"
            });
        });

        it("debería aceptar un viaje con una sola ciudad (el alcance pide al menos un destino)", async () => {
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "viaje-2" }));

            const resultado = await viajeService.crear(usuarioId, { ...datosValidos, paises: ["Francia"], ciudadesObligatorias: ["Paris"] });

            expect(resultado.ciudadesObligatorias).toHaveLength(1);
            expect(resultado.ciudadesObligatorias[0]).toMatchObject({ nombre: "Paris", idExterno: "local-FR-paris" });
        });

        it.each([
            [123], [null], [["Paris"]], [{ nombre: "Paris", pais: "a".repeat(101) }]
        ])("debería responder 400 (no 500) con la ciudad inválida %p", async (ciudad) => {
            await expect(viajeService.crear(usuarioId, { ...datosValidos, ciudadesObligatorias: [ciudad] })).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({ ciudadesObligatorias: expect.stringContaining("nombre válido") })
            });
        });

        it("debería numerar el orden de las ciudades según su posición", async () => {
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "viaje-3" }));
            const resultado = await viajeService.crear(usuarioId, {
                ...datosValidos,
                ciudadesObligatorias: ["Madrid", "Paris"]
            });
            expect(resultado.ciudadesObligatorias.map((ciudad) => ciudad.orden)).toEqual([0, 1]);
        });

        it("debería fallar si no hay ciudades", async () => {
            await expect(viajeService.crear(usuarioId, { ...datosValidos, ciudadesObligatorias: [] })).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({
                    ciudadesObligatorias: "Indicá entre 1 y 20 ciudades obligatorias"
                })
            });
        });

        it("debería rechazar una ciudad inexistente aunque traiga coordenadas (DEF-21)", async () => {
            const porNombre = jest.spyOn(destinoService, "verificarCiudadPorNombre").mockResolvedValue(null);
            const datos = {
                ...datosValidos,
                ciudadesObligatorias: [
                    { nombre: "Xyzabc", pais: "Espana", latitud: 40.1, longitud: -3.1 },
                    { nombre: "Madrid", pais: "Espana", latitud: 40.4168, longitud: -3.7038 }
                ]
            };

            await expect(viajeService.crear(usuarioId, datos)).rejects.toMatchObject({
                status: 422,
                detalles: expect.objectContaining({
                    ciudadesObligatorias: expect.stringContaining("Xyzabc")
                })
            });
            expect(porNombre).toHaveBeenCalledWith(expect.objectContaining({ nombre: "Xyzabc", latitud: 40.1 }));
            expect(repository.crear).not.toHaveBeenCalled();
            porNombre.mockRestore();
        });

        it("debería aceptar una ciudad real fuera del catálogo verificada por nombre en OpenStreetMap", async () => {
            const porNombre = jest.spyOn(destinoService, "verificarCiudadPorNombre").mockResolvedValue({
                idExterno: "osm-R-344953", nombre: "València", pais: "Espana", codigoPais: "ES", latitud: 39.4697, longitud: -0.3763, wikiDataId: null
            });
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "viaje-6" }));

            const resultado = await viajeService.crear(usuarioId, {
                ...datosValidos,
                ciudadesObligatorias: ["Madrid", { nombre: "Valencia", pais: "España", latitud: 39.4699, longitud: -0.3763 }]
            });

            expect(resultado.ciudadesObligatorias[1]).toMatchObject({
                idExterno: "osm-R-344953", nombre: "Valencia", pais: "Espana", latitud: 39.4699
            });
            porNombre.mockRestore();
        });

        it("debería rechazar un país que no está en el catálogo", async () => {
            await expect(viajeService.crear(usuarioId, { ...datosValidos, paises: ["Narnia"] })).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({ paises: expect.stringContaining("Narnia") })
            });
        });

        it("debería usar los datos del catálogo cuando la ciudad llega con su id local", async () => {
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "viaje-3" }));

            const resultado = await viajeService.crear(usuarioId, {
                ...datosValidos,
                ciudadesObligatorias: [{ idExterno: "local-FR-paris", nombre: "París", latitud: 1, longitud: 1 }, "Madrid"]
            });

            expect(resultado.ciudadesObligatorias[0]).toMatchObject({ nombre: "Paris", pais: "Francia", latitud: 48.8566 });
        });

        it("debería verificar en OpenStreetMap una ciudad externa y guardar sus datos verificados", async () => {
            const verificar = jest.spyOn(destinoService, "verificarCiudadExterna").mockResolvedValue({
                idExterno: "osm-R-3399642", nombre: "Tandil", pais: "Argentina", codigoPais: "AR",
                latitud: -37.3282887, longitud: -59.1356957, wikiDataId: null
            });
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "viaje-4" }));

            const resultado = await viajeService.crear(usuarioId, {
                ...datosValidos,
                paises: ["Argentina"],
                ciudadesObligatorias: [{ idExterno: "osm-R-3399642", nombre: "tandil", pais: "Argentina", latitud: -37.3, longitud: -59.1 }]
            });

            expect(verificar).toHaveBeenCalledTimes(1);
            expect(resultado.ciudadesObligatorias[0]).toMatchObject({ nombre: "Tandil", latitud: -37.3282887 });
            verificar.mockRestore();
        });

        it("debería responder 422 si la ciudad externa no existe en OpenStreetMap", async () => {
            const verificar = jest.spyOn(destinoService, "verificarCiudadExterna").mockResolvedValue(null);

            await expect(viajeService.crear(usuarioId, {
                ...datosValidos,
                paises: ["Argentina"],
                ciudadesObligatorias: [{ idExterno: "osm-N-1", nombre: "Inventada", pais: "Argentina", latitud: -37, longitud: -59 }]
            })).rejects.toMatchObject({ status: 422 });
            expect(repository.crear).not.toHaveBeenCalled();
            verificar.mockRestore();
        });

        it("debería rechazar una fecha de inicio anterior a hoy", async () => {
            await expect(viajeService.crear(usuarioId, { ...datosValidos, fechaInicio: "2020-01-01" })).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({ fechaInicio: "La fecha de inicio no puede ser anterior a hoy" })
            });
        });

        it("debería aceptar nombres de hasta 150 caracteres y rechazar los más largos", async () => {
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "viaje-5" }));

            await expect(viajeService.crear(usuarioId, { ...datosValidos, nombre: "a".repeat(150) })).resolves.toHaveProperty("nombre", "a".repeat(150));
            await expect(viajeService.crear(usuarioId, { ...datosValidos, nombre: "a".repeat(151) })).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({ nombre: "El nombre es obligatorio y admite hasta 150 caracteres" })
            });
        });

        it("debería fallar si se repiten ciudades en la lista", async () => {
            const datosCiudadesRepetidas = {
                ...datosValidos,
                ciudadesObligatorias: ["Paris", "Paris"]
            };

            await expect(viajeService.crear(usuarioId, datosCiudadesRepetidas)).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({
                    ciudadesObligatorias: "No repitas ciudades en el recorrido"
                })
            });
        });

        it("debería fallar si las prioridades no suman 100", async () => {
            const datosPrioridadesMal = {
                ...datosValidos,
                prioridades: { ahorro: 50, atractivos: 30 } // suma 80
            };

            await expect(viajeService.crear(usuarioId, datosPrioridadesMal)).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({
                    prioridades: "Las prioridades deben sumar 100 (suman 80)"
                })
            });
        });

        it("debería fallar si la fecha de inicio no tiene formato AAAA-MM-DD", async () => {
            const datosFechaInvalida = {
                ...datosValidos,
                fechaInicio: "01/06/2026"
            };

            await expect(viajeService.crear(usuarioId, datosFechaInvalida)).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({
                    fechaInicio: "Usá una fecha válida con formato AAAA-MM-DD"
                })
            });
        });
    });

    describe("listar", () => {
        it("debería retornar la lista de viajes del usuario formateados", async () => {
            const viajeConItinerario = {
                ...viajeBaseMock,
                itinerarioSeleccionadoId: "itin-1",
                itinerarios: [
                    { id: "itin-1", presupuesto: { totalEstimado: 1200 } }
                ]
            };
            repository.listarPorUsuario.mockResolvedValue([viajeConItinerario]);

            const resultado = await viajeService.listar(usuarioId);

            expect(resultado).toHaveLength(1);
            expect(resultado[0]).toHaveProperty("id", "viaje-1");
            expect(resultado[0]).toHaveProperty("costoEstimado", 1200);
            expect(resultado[0].itinerarios).toBeUndefined(); // se remueve en la vista resumida
        });
    });

    describe("obtener", () => {
        it("debería devolver el viaje si existe y pertenece al usuario", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);

            const resultado = await viajeService.obtener(usuarioId, "viaje-1");

            expect(resultado).toHaveProperty("id", "viaje-1");
            expect(resultado).toHaveProperty("nombre", "Eurotrip 2026");
        });

        it("debería lanzar error 404 si el viaje no existe", async () => {
            repository.buscarPorUsuario.mockResolvedValue(null);

            await expect(viajeService.obtener(usuarioId, "inexistente")).rejects.toMatchObject({
                status: 404,
                message: "No se encontró el viaje"
            });
        });
    });

    describe("actualizar", () => {
        it("debería actualizar los datos del viaje y ponerlo en borrador", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);
            repository.guardar.mockImplementation(async (datos) => datos);

            const cambios = {
                nombre: "Eurotrip Renovado",
                duracionDias: 20
            };

            const resultado = await viajeService.actualizar(usuarioId, "viaje-1", cambios);

            expect(resultado.nombre).toBe("Eurotrip Renovado");
            expect(resultado.duracionDias).toBe(20);
            expect(resultado.estado).toBe("borrador");
            expect(repository.guardar).toHaveBeenCalled();
        });

        it("debería reescribir solo los datos básicos cuando cambia el nombre (DEF-29)", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);
            repository.guardar.mockImplementation(async (datos) => datos);

            await viajeService.actualizar(usuarioId, "viaje-1", {
                nombre: "Solo el nombre",
                paises: ["Francia", "Espana"],
                ciudadesObligatorias: ["Paris", "Madrid"],
                fechaInicio: viajeBaseMock.fechaInicio
            });

            expect(repository.guardar).toHaveBeenCalledWith(
                expect.objectContaining({ nombre: "Solo el nombre", itinerarios: [], estado: "borrador" }),
                { ruta: false, preferencias: false, transporte: false }
            );
        });

        it("debería reescribir países y ciudades cuando cambia el recorrido", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);
            repository.guardar.mockImplementation(async (datos) => datos);

            await viajeService.actualizar(usuarioId, "viaje-1", { ciudadesObligatorias: ["Paris", "Barcelona"] });

            expect(repository.guardar.mock.calls[0][1]).toMatchObject({ ruta: true, preferencias: false });
        });

        it("debería permitir editar un viaje ya iniciado si no cambia la fecha, pero no moverlo al pasado", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);
            repository.guardar.mockImplementation(async (datos) => datos);

            await expect(viajeService.actualizar(usuarioId, "viaje-1", { nombre: "Ya empezó", fechaInicio: viajeBaseMock.fechaInicio }))
                .resolves.toHaveProperty("nombre", "Ya empezó");
            await expect(viajeService.actualizar(usuarioId, "viaje-1", { fechaInicio: "2026-01-02" })).rejects.toMatchObject({
                status: 400,
                detalles: expect.objectContaining({ fechaInicio: "La fecha de inicio no puede ser anterior a hoy" })
            });
        });

        it("debería devolver los países con su código para la edición", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);

            const resultado = await viajeService.obtener(usuarioId, "viaje-1");

            expect(resultado.paisesDetalle).toEqual([{ nombre: "Francia", codigo: "FR" }, { nombre: "Espana", codigo: "ES" }]);
        });

        it("debería lanzar 404 si el viaje a actualizar no existe", async () => {
            repository.buscarPorUsuario.mockResolvedValue(null);

            await expect(
                viajeService.actualizar(usuarioId, "viaje-inexistente", { nombre: "Test" })
            ).rejects.toMatchObject({
                status: 404
            });
        });
    });

    describe("configurar", () => {
        it("debería permitir actualizar solo preferencias (presupuesto, transporte, etc.)", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);
            repository.guardar.mockImplementation(async (datos) => datos);

            const configuracion = {
                presupuestoTotal: 4500,
                transportePreferido: "auto"
            };

            const resultado = await viajeService.configurar(usuarioId, "viaje-1", configuracion);

            expect(resultado.presupuestoTotal).toBe(4500);
            expect(resultado.transportePreferido).toBe("auto");
            expect(repository.guardar.mock.calls[0][1]).toEqual({ ruta: false, preferencias: false, transporte: true });
        });

        it("debería fallar si se envían campos ajenos a la configuración", async () => {
            repository.buscarPorUsuario.mockResolvedValue(viajeBaseMock);

            const invalido = {
                presupuestoTotal: 4500,
                nombre: "Intentando cambiar nombre acá"
            };

            await expect(viajeService.configurar(usuarioId, "viaje-1", invalido)).rejects.toMatchObject({
                status: 400,
                message: "La configuración contiene campos no permitidos"
            });
        });
    });

    describe("borrar", () => {
        it("debería eliminar el viaje correctamente", async () => {
            repository.eliminar.mockResolvedValue(true);

            await expect(viajeService.borrar(usuarioId, "viaje-1")).resolves.toBeUndefined();
            expect(repository.eliminar).toHaveBeenCalledWith("viaje-1", usuarioId);
        });

        it("debería lanzar 404 si el viaje no existe para borrar", async () => {
            repository.eliminar.mockResolvedValue(false);

            await expect(viajeService.borrar(usuarioId, "viaje-1")).rejects.toMatchObject({
                status: 404,
                message: "No se encontró el viaje"
            });
        });
    });

    // ── Casos borde agregados para cubrir todas las ramas ──────────────────────
    describe("validaciones de detalle", () => {
        const base = {
            nombre: "Viaje", paises: ["Italia"], ciudadesObligatorias: ["Roma"], fechaInicio: "2027-06-01",
            duracionDias: 3, cantidadPersonas: 1
        };
        const errorEn = async (cambios) => {
            const error = await viajeService.crear(usuarioId, { ...base, ...cambios }).catch((e) => e);
            expect(error).toBeInstanceOf(AppError);
            return error.detalles;
        };

        beforeEach(() => {
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "v" }));
        });

        it("rechaza un cuerpo vacío", async () => {
            await expect(viajeService.crear(usuarioId, {})).rejects.toMatchObject({ message: "Indicá al menos un campo para guardar" });
        });

        it("acepta países como objetos del autocompletado", async () => {
            const invalido = await viajeService.crear(usuarioId, { ...base, paises: [{ nombre: "Italia", codigo: "IT" }, null] }).catch((e) => e);
            expect(invalido.detalles.paises).toBe("Indicá entre 1 y 10 países");
            const valido = await viajeService.crear(usuarioId, { ...base, paises: [{ nombre: "Italia", codigo: "IT" }] });
            expect(valido.paises).toEqual(["Italia"]);
        });

        it.each([
            ["nombre", { nombre: 5 }],
            ["paises", { paises: "Italia" }],
            ["duracionDias", { duracionDias: 0 }],
            ["cantidadPersonas", { cantidadPersonas: 21 }],
            ["presupuestoTotal", { presupuestoTotal: "mucho" }],
            ["presupuestoTotal", { presupuestoTotal: -1 }],
            ["moneda", { moneda: "PESOS" }],
            ["moneda", { moneda: 1 }],
            ["transportePreferido", { transportePreferido: "barco" }],
            ["prioridades", { prioridades: { ahorro: 10 } }],
            ["fechaInicio", { fechaInicio: "2027-02-30" }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [""] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [null] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [[1]] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: 5 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", pais: "x".repeat(101) }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", latitud: 10 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", longitud: 10 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", latitud: "abc", longitud: 10 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", latitud: 10, longitud: "abc" }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", latitud: 100, longitud: 10 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", latitud: -100, longitud: 10 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", latitud: 10, longitud: 200 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", latitud: 10, longitud: -200 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", puntajeTuristico: 1.5 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", puntajeTuristico: -1 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", puntajeTuristico: 101 }] }],
            ["ciudadesObligatorias", { ciudadesObligatorias: [{ nombre: "Roma", idExterno: "local-IT-nada" }] }]
        ])("informa el error en %s (%#)", async (campo, cambios) => {
            expect(await errorEn(cambios)).toHaveProperty(campo);
        });

        it("normaliza las ciudades del catálogo y detecta repetidas", async () => {
            const repetidas = await viajeService.crear(usuarioId, {
                ...base,
                ciudadesObligatorias: [
                    { nombre: "Roma", pais: "  ", latitud: "", longitud: null, puntajeTuristico: null },
                    { nombre: "Roma", pais: "Italia", idExterno: "x".repeat(81), puntajeTuristico: 70 }
                ]
            }).catch((e) => e);
            expect(repetidas.detalles.ciudadesObligatorias).toBe("No repitas ciudades en el recorrido");

            const valido = await viajeService.crear(usuarioId, {
                ...base,
                ciudadesObligatorias: [
                    { nombre: "Roma", pais: "  ", latitud: "", longitud: null, puntajeTuristico: null },
                    { idExterno: "local-IT-venecia", nombre: "Venecia", puntajeTuristico: 80 }
                ]
            });
            expect(valido.ciudadesObligatorias).toEqual([
                expect.objectContaining({ nombre: "Roma", puntajeTuristico: null, orden: 0 }),
                expect.objectContaining({ nombre: "Venecia", puntajeTuristico: 80, orden: 1 })
            ]);
        });

        it("guarda moneda en mayúsculas y redondea el presupuesto", async () => {
            const viaje = await viajeService.crear(usuarioId, { ...base, moneda: "eur", presupuestoTotal: 10.555 });
            expect(viaje).toMatchObject({ moneda: "EUR", presupuestoTotal: 10.56 });
        });
    });

    describe("ciudades externas", () => {
        const base = { nombre: "Viaje", paises: ["Argentina"], fechaInicio: "2027-06-01", duracionDias: 3, cantidadPersonas: 1 };
        const lugar = { idExterno: "osm-R-1", nombre: "Tandil", pais: "Argentina", latitud: -37.3, longitud: -59.1, wikiDataId: "Q1" };

        beforeEach(() => {
            repository.crear.mockImplementation(async (viaje) => ({ ...viaje, id: "v" }));
        });
        afterEach(() => jest.restoreAllMocks());

        it("verifica por nombre una ciudad escrita como texto y completa coordenadas y wikidata", async () => {
            jest.spyOn(destinoService, "verificarCiudadPorNombre").mockResolvedValue(lugar);
            const viaje = await viajeService.crear(usuarioId, { ...base, ciudadesObligatorias: ["Tandil"] });
            expect(viaje.ciudadesObligatorias[0]).toMatchObject({ nombre: "Tandil", idExterno: "osm-R-1", latitud: -37.3, wikiDataId: "Q1" });
        });

        it("respeta el id de wikidata enviado si OpenStreetMap no trae uno", async () => {
            jest.spyOn(destinoService, "verificarCiudadPorNombre").mockResolvedValue({ ...lugar, wikiDataId: null });
            const viaje = await viajeService.crear(usuarioId, {
                ...base, ciudadesObligatorias: [{ nombre: "Tandil", wikiDataId: "Q99", latitud: -37, longitud: -59 }]
            });
            expect(viaje.ciudadesObligatorias[0]).toMatchObject({ wikiDataId: "Q99", latitud: -37, longitud: -59 });
        });

        it("trata como externa una ciudad del catálogo enviada con id de OpenStreetMap", async () => {
            const verificar = jest.spyOn(destinoService, "verificarCiudadExterna").mockResolvedValue({ ...lugar, nombre: "Roma", pais: "Italia" });
            await viajeService.crear(usuarioId, {
                ...base, paises: ["Italia"], ciudadesObligatorias: [{ nombre: "Roma", pais: "Italia", idExterno: "osm-N-5", wikiDataId: "no" }]
            });
            expect(verificar).toHaveBeenCalledWith(expect.objectContaining({ idExterno: "osm-N-5", wikiDataId: null }));
        });

        it("descarta ids externos con formato desconocido", async () => {
            const porNombre = jest.spyOn(destinoService, "verificarCiudadPorNombre").mockResolvedValue(lugar);
            await viajeService.crear(usuarioId, { ...base, ciudadesObligatorias: [{ nombre: "Tandil", idExterno: "otro-1" }] });
            expect(porNombre).toHaveBeenCalledWith(expect.objectContaining({ idExterno: null }));
        });

        it("responde 503 si OpenStreetMap no responde", async () => {
            jest.spyOn(destinoService, "verificarCiudadPorNombre").mockRejectedValue(new Error("timeout"));
            await expect(viajeService.crear(usuarioId, { ...base, ciudadesObligatorias: ["Tandil"] })).rejects.toMatchObject({ status: 503 });
        });

        it("al editar reutiliza los datos de una ciudad externa ya guardada", async () => {
            const verificar = jest.spyOn(destinoService, "verificarCiudadExterna");
            const guardada = { ...lugar, orden: 0 };
            repository.buscarPorUsuario.mockResolvedValue({ ...viajeBaseMock, paises: ["Argentina"], ciudades: [guardada], transportePreferido: null });
            repository.guardar.mockImplementation(async (viaje) => viaje);
            const viaje = await viajeService.actualizar(usuarioId, "viaje-1", {
                ciudadesObligatorias: [{ idExterno: "osm-R-1", nombre: "tandil", latitud: 0, longitud: 0 }]
            });
            expect(viaje.ciudadesObligatorias[0]).toMatchObject({ nombre: "Tandil", latitud: -37.3 });
            expect(verificar).not.toHaveBeenCalled();
        });
    });

    describe("transporte según las ciudades", () => {
        const lejanas = {
            nombre: "Viaje", paises: ["Japon", "Espana"], ciudadesObligatorias: ["Tokio", "Madrid"],
            fechaInicio: "2027-06-01", duracionDias: 3, cantidadPersonas: 1
        };

        it("rechaza un transporte terrestre elegido entre ciudades sin conexión", async () => {
            await expect(viajeService.crear(usuarioId, { ...lejanas, transportePreferido: "tren" }))
                .rejects.toMatchObject({ status: 422, detalles: { transportePreferido: expect.stringMatching(/solo se puede hacer en avión/) } });
        });

        it("borra el transporte guardado si las nuevas ciudades no lo admiten", async () => {
            repository.buscarPorUsuario.mockResolvedValue({ ...viajeBaseMock });
            repository.guardar.mockImplementation(async (viaje) => viaje);
            const viaje = await viajeService.actualizar(usuarioId, "viaje-1", { paises: lejanas.paises, ciudadesObligatorias: lejanas.ciudadesObligatorias });
            expect(viaje.transportePreferido).toBeNull();
            expect(viaje.transportesDisponibles).toEqual(["avion"]);
        });
    });

    describe("vista pública y cambios", () => {
        it("completa los valores por defecto y el costo del itinerario elegido", async () => {
            repository.listarPorUsuario.mockResolvedValue([{
                id: "v", nombre: "x", paises: ["Francia", "Narnia"], ciudades: [], fechaInicio: "2027-01-01", duracionDias: 2,
                cantidadPersonas: 1, estado: "borrador", itinerarioSeleccionadoId: "i1",
                itinerarios: [{ id: "i1", presupuesto: { totalEstimado: 900 } }]
            }]);
            const [viaje] = await viajeService.listar(usuarioId);
            expect(viaje).toMatchObject({
                paisesDetalle: [{ nombre: "Francia", codigo: "FR" }, { nombre: "Narnia", codigo: null }],
                presupuestoTotal: null, moneda: "USD", transportePreferido: null, costoEstimado: 900, itinerarioSeleccionadoId: "i1"
            });
            expect(viaje.itinerarios).toBeUndefined();
        });

        it("tolera viajes guardados sin países, ciudades ni preferencias al calcular qué cambió", async () => {
            const actual = { ...viajeBaseMock, paises: undefined, ciudades: undefined, prioridades: undefined, transportePreferido: undefined };
            repository.buscarPorUsuario.mockResolvedValue(actual);
            repository.guardar.mockImplementation(async (viaje) => viaje);
            await viajeService.actualizar(usuarioId, "viaje-1", { paises: ["Italia"], ciudadesObligatorias: ["Roma"] });
            expect(repository.guardar).toHaveBeenCalledWith(expect.anything(), { ruta: true, preferencias: false, transporte: false });
        });

        it("configurar responde 404 o 400 según corresponda", async () => {
            repository.buscarPorUsuario.mockResolvedValueOnce(null);
            await expect(viajeService.configurar(usuarioId, "x", { moneda: "USD" })).rejects.toMatchObject({ status: 404 });
            repository.buscarPorUsuario.mockResolvedValueOnce({ ...viajeBaseMock });
            await expect(viajeService.configurar(usuarioId, "x", {})).rejects.toMatchObject({ status: 400 });
        });
    });

    describe("vista pública de un viaje mínimo", () => {
        const minimo = { id: "v", nombre: "x", ciudades: [], fechaInicio: "2027-01-01", duracionDias: 1, cantidadPersonas: 1, estado: "borrador" };

        it("usa listas vacías si faltan países e itinerarios", async () => {
            repository.buscarPorUsuario.mockResolvedValue(minimo);
            await expect(viajeService.obtener(usuarioId, "v")).resolves.toMatchObject({ paisesDetalle: [], itinerarios: [] });
        });

        it("sin itinerario elegido el costo estimado es null", async () => {
            repository.listarPorUsuario.mockResolvedValue([minimo]);
            const [viaje] = await viajeService.listar(usuarioId);
            expect(viaje.costoEstimado).toBeNull();
        });
    });
});
