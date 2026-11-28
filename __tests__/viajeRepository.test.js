jest.mock("../src/database/pool", () => ({ query: jest.fn(), connect: jest.fn() }));

const pool = require("../src/database/pool");
const repo = require("../repositories/viajeRepository");
const { crearCliente, respuesta } = require("./helpers/baseFalsa");

const fecha = (texto) => new Date(`${texto}T00:00:00.000Z`);
const filaPreferencia = {
    minimizar_costo: 70, reducir_distancia: 30, maximizar_turismo: 0,
    minimizar_cambios_alojamiento: 0, priorizar_tren: 0, priorizar_rutas_panoramicas: 0
};

// ---------- Datos que devuelve la base para armar un viaje ----------
const cabeceraCompleta = {
    id: 1, FK_usuario_id: 2, nombre: "Italia", fecha_inicio: fecha("2026-01-01"), cantidad_dias: 5,
    cantidad_personas: 2, presupuesto_usd: "2000", transporte_tipo: "tren", preferencia_viaje: filaPreferencia,
    preferencia_perfil: null, estado: null, itinerario_seleccionado_id: 10,
    creado_en: fecha("2025-12-01"), actualizado_en: fecha("2025-12-02")
};

const itinerarioCompleto = {
    id: 10, tipo: "economica", nombre: "Económica", recomendada: true, presupuesto_total_usd: "1000",
    distancia_total_km: "500", tiempo_total_minutos: "300", cantidad_traslados: 2, cantidad_ciudades: 3,
    cambios_alojamiento: 1, puntaje_turistico: 80, aptitud_tren: 1, tramos_panoramicos: 1, puntaje: 70,
    presupuesto_restante_usd: 100, porcentaje_usado: 90, geometria_geojson: { type: "LineString", coordinates: [] },
    es_estimacion: true, atribucion_mapa: "OSM", metodo_ruta: "haversine"
};
const itinerarioVacio = {
    id: 11, tipo: null, nombre: "Vacía", recomendada: false, presupuesto_total_usd: null, distancia_total_km: null,
    tiempo_total_minutos: null, cantidad_traslados: null, cantidad_ciudades: null, cambios_alojamiento: 0,
    puntaje_turistico: null, aptitud_tren: null, tramos_panoramicos: null, puntaje: null,
    presupuesto_restante_usd: null, porcentaje_usado: null, geometria_geojson: null, es_estimacion: false
};

const porItinerario = (completo, vacio = []) => (params) => respuesta(params[0] === "10" ? completo : vacio);

const reglasViaje = (cabecera, itinerarios) => [
    [/SELECT v\.\*/, cabecera ? respuesta([cabecera]) : respuesta([])],
    [/FROM smarttrip\.viaje_pais vp/, respuesta([{ nombre: "Italia", codigo_iso: "IT" }])],
    [/dias_sugeridos\s+FROM smarttrip\.viaje_destino/, respuesta([
        { identificador_externo: "local-IT-roma", nombre: "Roma", pais: "Italia", latitud: "41.9", longitud: "12.5", puntaje_turistico: "90", dias_sugeridos: "3" },
        { identificador_externo: null, nombre: "Pueblo", pais: "Italia", latitud: null, longitud: null, puntaje_turistico: null, dias_sugeridos: null }
    ])],
    [/SELECT \* FROM smarttrip\.itinerario/, respuesta(itinerarios)],
    [/FROM smarttrip\.itinerario_destino it/, porItinerario([
        { identificador_externo: "x", nombre: "Roma", pais: "Italia", latitud: "1", longitud: "2", puntaje_turistico: "70",
            alojamiento_en: "Roma", fecha_inicio: fecha("2026-01-01"), fecha_fin: fecha("2026-01-02") },
        { identificador_externo: null, nombre: "Roma", pais: "Italia", latitud: null, longitud: null, puntaje_turistico: null,
            alojamiento_en: null, alojamiento: "Florencia", fecha_inicio: "2026-01-03", fecha_fin: "2026-01-04" },
        { identificador_externo: null, nombre: "Atlantis", pais: "Nada", latitud: null, longitud: null, puntaje_turistico: null,
            alojamiento_en: null, alojamiento: null, fecha_inicio: null, fecha_fin: null }
    ])],
    [/FROM smarttrip\.tramo tr/, porItinerario([
        { origen: "Roma", destino: "Florencia", transporte: "tren", tipo: "excursion", distancia_km: "200", tiempo_minutos: "90", costo_usd: "30", panoramico: true },
        { origen: "Florencia", destino: "Roma", transporte: "tren", tipo: null, distancia_km: "200", tiempo_minutos: "90", costo_usd: "30", panoramico: false }
    ])],
    [/JOIN smarttrip\.calendario_dia/, porItinerario([
        { numero: 1, fecha: fecha("2026-01-01"), ciudad: "Roma", alojamiento: "Roma", tipo: "traslado", origen: "Roma", destino: "Florencia" },
        { numero: 2, fecha: "2026-01-02", ciudad: "Florencia", alojamiento: null, tipo: "estadia", origen: null }
    ])],
    [/FROM smarttrip\.costo/, porItinerario([
        { transporte_usd: 1, hospedaje_usd: 2, alimentacion_usd: 3, atracciones_usd: 4, total_usd: 10 }
    ])],
    [/SELECT criterio, puntaje/, porItinerario([{ criterio: "ahorro", puntaje: "50" }])],
    [/SELECT texto FROM/, porItinerario([{ texto: "nota" }])],
    [/SELECT id FROM smarttrip\.transporte/, respuesta([{ id: 4 }])],
    [/INSERT INTO smarttrip\.viaje \(/, respuesta([{ id: 1 }])],
    [/INSERT INTO smarttrip\.pais/, (params) => respuesta([{ id: params[0] === "IT" ? 7 : 8 }])],
    [/INSERT INTO smarttrip\.destino/, respuesta([{ id: 70 }])]
];

const conCliente = (reglas) => {
    const cliente = crearCliente(reglas);
    pool.connect.mockResolvedValue(cliente);
    pool.query.mockImplementation(cliente.query);
    return cliente;
};

beforeEach(() => jest.resetAllMocks());

describe("viajeRepository", () => {
    describe("buscarPorUsuario (armado del viaje)", () => {
        it("arma un viaje completo con sus alternativas", async () => {
            conCliente(reglasViaje(cabeceraCompleta, [itinerarioCompleto, itinerarioVacio]));
            const viaje = await repo.buscarPorUsuario("1", "2");

            expect(viaje).toMatchObject({
                id: "1", usuarioId: "2", fechaInicio: "2026-01-01", presupuestoTotal: 2000, transportePreferido: "tren",
                estado: "itinerario_seleccionado", itinerarioSeleccionadoId: "10", creadoEn: "2025-12-01T00:00:00.000Z",
                paises: ["Italia"], paisesDetalle: [{ nombre: "Italia", codigo: "IT" }]
            });
            expect(viaje.prioridades).toMatchObject({ ahorro: 70, distancia: 30 });
            expect(viaje.ciudades[0]).toMatchObject({ latitud: 41.9, puntajeTuristico: 90, diasSugeridos: 3 });
            expect(viaje.ciudades[1]).toMatchObject({ latitud: null, longitud: null, puntajeTuristico: null, diasSugeridos: null });

            const [completo, vacio] = viaje.itinerarios;
            expect(completo.ciudades[0]).toMatchObject({ idExterno: "x", fechaInicio: "2026-01-01", dias: 2, latitud: 1 });
            expect(completo.ciudades[1]).toMatchObject({ idExterno: "local-IT-roma", alojamientoEn: "Florencia", puntajeTuristico: 50, latitud: null });
            expect(completo.ciudades[2]).toMatchObject({ idExterno: null, alojamientoEn: "Atlantis", fechaInicio: "", dias: 0 });
            expect(completo.tramos.map((tramo) => tramo.tipo)).toEqual(["excursion", "traslado"]);
            expect(completo.calendario[0]).toMatchObject({ fecha: "2026-01-01", origen: "Roma", destino: "Florencia" });
            expect(completo.calendario[1]).toEqual({ numero: 2, fecha: "2026-01-02", ciudad: "Florencia", alojamiento: "Florencia", tipo: "estadia" });
            expect(completo.presupuesto).toMatchObject({ totalEstimado: 10, presupuestoTotal: 1000, restanteEstimado: 100 });
            expect(completo.desglosePuntaje).toEqual({ ahorro: 50 });
            expect(completo.notas).toEqual(["nota"]);

            expect(vacio).toMatchObject({ tipo: "equilibrada", puntaje: 0, esEstimacion: false, ciudades: [], tramos: [] });
            expect(vacio.presupuesto).toMatchObject({ totalEstimado: 0, presupuestoTotal: null, porcentajeUsado: 0 });
            expect(vacio.metricas).toMatchObject({ distanciaTotalKm: 0, cantidadTraslados: 0, cantidadCiudades: 0 });
            expect(vacio.geometria).toEqual({ type: "LineString", coordinates: [] });
        });

        it("usa valores de texto y las preferencias del perfil", async () => {
            const cabecera = {
                ...cabeceraCompleta, fecha_inicio: "2026-02-01T00:00:00", presupuesto_usd: null, transporte_tipo: null,
                preferencia_viaje: null, preferencia_perfil: filaPreferencia, itinerario_seleccionado_id: null,
                creado_en: "creado", actualizado_en: "actualizado"
            };
            conCliente(reglasViaje(cabecera, [{ ...itinerarioCompleto, geometria_geojson: null }]));
            const viaje = await repo.buscarPorUsuario("1", "2");
            expect(viaje.itinerarios[0].geometria.coordinates).toEqual([[2, 1], [0, 0], [0, 0]]);
            expect(viaje).toMatchObject({
                fechaInicio: "2026-02-01", presupuestoTotal: null, transportePreferido: null, estado: "alternativas_generadas",
                itinerarioSeleccionadoId: null, creadoEn: "creado", actualizadoEn: "actualizado"
            });
        });

        it("calcula el estado borrador o respeta el guardado", async () => {
            conCliente(reglasViaje({ ...cabeceraCompleta, itinerario_seleccionado_id: null }, []));
            await expect(repo.buscarPorUsuario("1", "2")).resolves.toMatchObject({ estado: "borrador" });
            conCliente(reglasViaje({ ...cabeceraCompleta, estado: "archivado" }, []));
            await expect(repo.buscarPorUsuario("1", "2")).resolves.toMatchObject({ estado: "archivado" });
        });

        it("devuelve null si el viaje no existe", async () => {
            conCliente(reglasViaje(null, []));
            await expect(repo.buscarPorUsuario("1", "2")).resolves.toBeNull();
        });
    });

    describe("listarPorUsuario y eliminar", () => {
        it("arma cada viaje del usuario", async () => {
            conCliente([[/SELECT id FROM smarttrip\.viaje WHERE/, respuesta([{ id: 1 }])], ...reglasViaje(cabeceraCompleta, [])]);
            const viajes = await repo.listarPorUsuario("2");
            expect(viajes).toHaveLength(1);
        });

        it("informa si borró el viaje", async () => {
            pool.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
            await expect(repo.eliminar("1", "2")).resolves.toBe(true);
            await expect(repo.eliminar("1", "2")).resolves.toBe(false);
        });
    });

    describe("crear", () => {
        it("guarda el viaje con países, ciudades y preferencias", async () => {
            const cliente = conCliente(reglasViaje(cabeceraCompleta, []));
            const viaje = await repo.crear({
                usuarioId: "2", nombre: "Europa", fechaInicio: "2026-01-01", duracionDias: 5, cantidadPersonas: 2,
                transportePreferido: "tren", paises: ["Italia"],
                ciudades: [{ nombre: "Roma", pais: "Italia" }, { nombre: "Florencia" }, { nombre: "Paris", pais: "Francia" }]
            });
            expect(viaje.id).toBe("1");
            const insercion = cliente.consultas.find(({ sql }) => /INSERT INTO smarttrip\.viaje \(/.test(sql));
            expect(insercion.params).toEqual(["2", 4, "Europa", "2026-01-01", 5, null, 2, "borrador"]);
            const destinos = cliente.consultas.find(({ sql }) => /INSERT INTO smarttrip\.viaje_destino/.test(sql));
            expect(destinos.params[2]).toEqual([7, 7, 8]);
            expect(cliente.ejecuto(/COMMIT/)).toBe(true);
            expect(cliente.release).toHaveBeenCalled();
        });

        it("sin transporte ni países, una ciudad sin país no se puede asociar", async () => {
            const cliente = conCliente(reglasViaje(cabeceraCompleta, []));
            await expect(repo.crear({
                usuarioId: "2", nombre: "X", fechaInicio: "2026-01-01", duracionDias: 1, cantidadPersonas: 1,
                presupuestoTotal: 100, estado: "borrador", transportePreferido: null, ciudades: [{ nombre: "Roma" }]
            })).rejects.toMatchObject({ status: 422 });
            expect(cliente.ejecuto(/SELECT id FROM smarttrip\.transporte/)).toBe(false);
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });

        it("rechaza un país que no está en el catálogo", async () => {
            conCliente(reglasViaje(cabeceraCompleta, []));
            await expect(repo.crear({ usuarioId: "2", ciudades: [{ nombre: "Roma", pais: "Narnia" }] }))
                .rejects.toMatchObject({ status: 422 });
        });

        it("rechaza un transporte inactivo", async () => {
            conCliente([[/SELECT id FROM smarttrip\.transporte/, respuesta([])]]);
            await expect(repo.crear({ usuarioId: "2", transportePreferido: "auto", ciudades: [] }))
                .rejects.toMatchObject({ status: 422 });
        });
    });

    describe("guardar", () => {
        const viaje = {
            id: "1", usuarioId: "2", nombre: "Europa", fechaInicio: "2026-01-01", duracionDias: 5, cantidadPersonas: 2,
            transportePreferido: "tren", paises: ["Italia"], ciudades: [{ nombre: "Roma", pais: "Italia" }]
        };

        it("por defecto reescribe ruta, preferencias y transporte", async () => {
            const cliente = conCliente([[/UPDATE smarttrip\.viaje SET/, { rows: [{ id: 1 }], rowCount: 1 }], ...reglasViaje(cabeceraCompleta, [])]);
            await expect(repo.guardar(viaje)).resolves.toMatchObject({ id: "1" });
            expect(cliente.ejecuto(/DELETE FROM smarttrip\.viaje_destino/)).toBe(true);
            expect(cliente.ejecuto(/INSERT INTO smarttrip\.preferencia/)).toBe(true);
            expect(cliente.ejecuto(/SELECT id FROM smarttrip\.transporte/)).toBe(true);
        });

        it("solo actualiza la cabecera si no cambió nada más", async () => {
            const cliente = conCliente([[/UPDATE smarttrip\.viaje SET/, { rows: [{ id: 1 }], rowCount: 1 }], ...reglasViaje(cabeceraCompleta, [])]);
            await repo.guardar({ ...viaje, presupuestoTotal: 500, estado: "borrador" }, { ruta: false, preferencias: false, transporte: false });
            expect(cliente.ejecuto(/DELETE FROM smarttrip\.viaje_destino/)).toBe(false);
            expect(cliente.ejecuto(/INSERT INTO smarttrip\.preferencia/)).toBe(false);
            expect(cliente.ejecuto(/SELECT id FROM smarttrip\.transporte/)).toBe(false);
        });

        it("devuelve null si el viaje no es del usuario", async () => {
            const cliente = conCliente(reglasViaje(cabeceraCompleta, []));
            await expect(repo.guardar(viaje)).resolves.toBeNull();
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });

        it("hace rollback ante un error", async () => {
            const cliente = conCliente([[/UPDATE smarttrip\.viaje SET/, new Error("falla")], ...reglasViaje(cabeceraCompleta, [])]);
            await expect(repo.guardar(viaje)).rejects.toThrow("falla");
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });
    });

    describe("guardarItinerarios", () => {
        const reglasItinerarios = (extra = []) => [
            ...extra,
            [/SELECT d\.id, d\.nombre, p\.nombre AS pais/, respuesta([
                { id: 70, nombre: "Roma", pais: "Italia" },
                { id: 71, nombre: "Florencia", pais: "Italia" },
                { id: 72, nombre: "Paris", pais: "Francia" }
            ])],
            [/INSERT INTO smarttrip\.itinerario \(/, respuesta([{ id: 10 }])],
            [/INSERT INTO smarttrip\.calendario \(/, respuesta([{ id: 20 }])],
            ...reglasViaje(cabeceraCompleta, [])
        ];

        const alternativaCompleta = {
            titulo: "Económica", tipo: "economica", recomendada: true, puntaje: 80, esEstimacion: false,
            geometria: { type: "LineString", coordinates: [] }, metodoRuta: "ors", atribucionMapa: "OSM",
            metricas: {
                puntajeTuristico: 70, cambiosAlojamiento: 1, distanciaTotalKm: 900, tiempoTrasladosHoras: 5,
                cantidadTraslados: 2, cantidadCiudades: 3, aptitudTren: 1, tramosPanoramicos: 1
            },
            presupuesto: {
                presupuestoTotal: 2000, restanteEstimado: 500, porcentajeUsado: 75,
                categorias: { transporte: 100, hospedaje: 200, alimentacion: 300, actividades: 400 }
            },
            ciudades: [
                { nombre: "Roma", pais: "Italia", fechaInicio: "2026-01-01", fechaFin: "2026-01-02", alojamientoEn: "Roma" },
                { nombre: "Florencia", pais: "Italia", fechaInicio: "2026-01-03", fechaFin: "2026-01-03" },
                { nombre: "Paris", pais: "Francia", fechaInicio: "2026-01-04", fechaFin: "2026-01-05", alojamientoEn: "Versalles" }
            ],
            calendario: [
                { numero: 1, fecha: "2026-01-01", ciudad: "Roma", alojamiento: "Roma", tipo: "traslado", origen: "Roma", destino: "Florencia" },
                { numero: 2, fecha: "2026-01-02", ciudad: "Florencia", alojamiento: "Hotel" }
            ],
            tramos: [
                { origen: "Roma", destino: "Florencia", distanciaKm: 200, tiempoHoras: 1.5, costoUsd: 30, tipo: "excursion", panoramico: true }
            ],
            desglosePuntaje: { ahorro: 50 },
            notas: ["nota"]
        };

        it("guarda cada alternativa con su calendario, tramos, costos y notas", async () => {
            const cliente = conCliente(reglasItinerarios());
            const viaje = await repo.guardarItinerarios("1", "2", [alternativaCompleta, {}, { tipo: "rapida" }]);
            expect(viaje.id).toBe("1");

            const itinerarios = cliente.consultas.filter(({ sql }) => /INSERT INTO smarttrip\.itinerario \(/.test(sql));
            expect(itinerarios.map(({ params }) => params[1])).toEqual(["Económica", "Alternativa 2", "rapida"]);
            expect(itinerarios[0].params.at(-1)).toBe(false);
            expect(itinerarios[1].params).toEqual(["1", "Alternativa 2", null, null, 0, "equilibrada", false, 0, 0, 0, 0, 0, 0,
                null, null, null, "null", null, null, true]);

            const estadias = cliente.consultas.filter(({ sql }) => /INSERT INTO smarttrip\.estadia/.test(sql));
            expect(estadias.map(({ params }) => params.slice(5))).toEqual([["Roma", 70], ["Florencia", 71], ["Versalles", 72]]);

            const dias = cliente.consultas.filter(({ sql }) => /INSERT INTO smarttrip\.calendario_dia/.test(sql));
            expect(dias[0].params.slice(3)).toEqual([70, 70, "traslado", 70, 71]);
            expect(dias[1].params.slice(3)).toEqual([71, 71, "estadia", null, null]);

            const tramos = cliente.consultas.filter(({ sql }) => /INSERT INTO smarttrip\.tramo/.test(sql));
            expect(tramos[0].params).toEqual(["10", 70, 71, 4, 1, 200, 90, 30, "excursion", true]);
            expect(tramos[1].params).toEqual(["10", 71, 72, 4, 2, 0, 0, 0, "traslado", false]);

            const costos = cliente.consultas.filter(({ sql }) => /INSERT INTO smarttrip\.costo/.test(sql));
            expect(costos.map(({ params }) => params.slice(1))).toEqual([[100, 200, 300, 400], [0, 0, 0, 0], [0, 0, 0, 0]]);

            const calendarios = cliente.consultas.filter(({ sql }) => /INSERT INTO smarttrip\.calendario \(/.test(sql));
            expect(calendarios.map(({ params }) => params.slice(1))).toEqual([
                ["2026-01-01", "2026-01-05"], ["2026-01-01", "2026-01-01"], ["2026-01-01", "2026-01-01"]
            ]);
            expect(cliente.ejecuto(/criterio_itinerario \(/)).toBe(true);
            expect(cliente.ejecuto(/nota_itinerario \(/)).toBe(true);
            expect(cliente.ejecuto(/COMMIT/)).toBe(true);
        });

        it("devuelve null si el viaje no existe", async () => {
            const cliente = conCliente(reglasViaje(null, []));
            await expect(repo.guardarItinerarios("1", "2", [])).resolves.toBeNull();
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });

        it("falla si una ciudad de la ruta no está guardada en el viaje", async () => {
            const cliente = conCliente(reglasItinerarios());
            await expect(repo.guardarItinerarios("1", "2", [{ ciudades: [{ nombre: "Tokio", pais: "Japon" }] }]))
                .rejects.toMatchObject({ status: 500 });
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });

        it("falla si un día del calendario no tiene ciudad conocida", async () => {
            conCliente(reglasItinerarios());
            await expect(repo.guardarItinerarios("1", "2", [{
                ciudades: [{ nombre: "Roma", pais: "Italia" }], calendario: [{ numero: 1, ciudad: "Tokio" }]
            }])).rejects.toMatchObject({ status: 500 });
        });
    });

    describe("seleccionarItinerario", () => {
        it("marca el itinerario elegido", async () => {
            const cliente = conCliente([
                [/SELECT id FROM smarttrip\.viaje WHERE id=\$1/, respuesta([{ id: 1 }])],
                [/SELECT id FROM smarttrip\.itinerario WHERE id=\$1/, respuesta([{ id: 10 }])],
                ...reglasViaje(cabeceraCompleta, [])
            ]);
            await expect(repo.seleccionarItinerario("1", "2", "10")).resolves.toMatchObject({ id: "1" });
            expect(cliente.ejecuto(/SET seleccionado = \(id = \$2\)/)).toBe(true);
        });

        it("devuelve null si el viaje o el itinerario no existen", async () => {
            conCliente([]);
            await expect(repo.seleccionarItinerario("1", "2", "10")).resolves.toBeNull();
            conCliente([[/SELECT id FROM smarttrip\.viaje WHERE id=\$1/, respuesta([{ id: 1 }])]]);
            await expect(repo.seleccionarItinerario("1", "2", "10")).resolves.toBeNull();
        });

        it("hace rollback ante un error", async () => {
            const cliente = conCliente([[/FOR UPDATE/, new Error("falla")]]);
            await expect(repo.seleccionarItinerario("1", "2", "10")).rejects.toThrow("falla");
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });
    });
});
