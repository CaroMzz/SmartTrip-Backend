require("./preparar");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const repository = require("../repositories/viajeRepository");
const routingService = require("../services/routingService");
const itinerarioService = require("../services/itinerarioService");

// ---------- Datos y base de mentira ----------
const ciudad = (nombre, pais, latitud, longitud) => ({
    nombre, pais, latitud, longitud, puntajeTuristico: null, diasSugeridos: null
});

let viajeGuardado;
const viajeDePrueba = (cambios = {}) => ({
    id: "1",
    usuarioId: "1",
    nombre: "Europa",
    paises: ["Espana", "Francia"],
    ciudades: [
        ciudad("Madrid", "Espana", 40.4168, -3.7038),
        ciudad("Barcelona", "Espana", 41.3851, 2.1734),
        ciudad("Paris", "Francia", 48.8566, 2.3522)
    ],
    fechaInicio: "2026-10-12",
    duracionDias: 10,
    cantidadPersonas: 2,
    presupuestoTotal: 3000,
    moneda: "USD",
    transportePreferido: "tren",
    prioridades: { ahorro: 60, distancia: 0, atractivos: 40, alojamiento: 0, tren: 0, panoramicas: 0 },
    itinerarios: [],
    ...cambios
});

beforeEach(() => { viajeGuardado = viajeDePrueba(); });
repository.buscarPorUsuario = async () => structuredClone(viajeGuardado);
repository.guardarItinerarios = async (id, usuarioId, itinerarios) => ({ itinerarios });

// ---------- Resultado del algoritmo ----------

test("genera entre 1 y 3 alternativas y recomienda la de mayor puntaje", async () => {
    const alternativas = await itinerarioService.generar("1", "1");
    assert.ok(alternativas.length >= 1 && alternativas.length <= 3);
    assert.equal(alternativas.filter((alternativa) => alternativa.recomendada).length, 1);
    assert.equal(alternativas[0].recomendada, true);
    const puntajes = alternativas.map((alternativa) => alternativa.puntaje);
    assert.deepEqual(puntajes, [...puntajes].sort((a, b) => b - a));
});

test("cada alternativa visita todas las ciudades obligatorias", async () => {
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        const nombres = alternativa.ciudades.map((item) => item.nombre).sort();
        assert.deepEqual(nombres, ["Barcelona", "Madrid", "Paris"]);
    }
});

test("el calendario tiene un día por cada día del viaje, con fechas seguidas", async () => {
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.calendario.length, 10);
        assert.equal(alternativa.calendario[0].fecha, "2026-10-12");
        assert.equal(alternativa.calendario.at(-1).fecha, "2026-10-21");
        const diasPorCiudad = alternativa.ciudades.map((item) => item.dias);
        assert.equal(diasPorCiudad.reduce((suma, dias) => suma + dias, 0), 10);
        assert.ok(diasPorCiudad.every((dias) => dias >= 1), "cada ciudad necesita al menos un día");
    }
});

test("el total del presupuesto es la suma de sus categorías", async () => {
    for (const { presupuesto } of await itinerarioService.generar("1", "1")) {
        const suma = Object.values(presupuesto.categorias).reduce((total, valor) => total + valor, 0);
        assert.ok(Math.abs(suma - presupuesto.totalEstimado) < 0.01);
        assert.equal(presupuesto.presupuestoTotal, 3000);
    }
});

test("con 3 ciudades hay 2 tramos entre ellas", async () => {
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.tramos.length, 2);
        assert.ok(alternativa.tramos.every((tramo) => tramo.distanciaKm > 0));
    }
});

// ---------- Casos en que no se puede generar ----------

test("pide presupuesto y transporte antes de generar", async () => {
    viajeGuardado = viajeDePrueba({ presupuestoTotal: null });
    await assert.rejects(itinerarioService.generar("1", "1"), { status: 409 });
});

test("pide al menos un día por ciudad", async () => {
    viajeGuardado = viajeDePrueba({ duracionDias: 2 });
    await assert.rejects(itinerarioService.generar("1", "1"), { status: 422 });
});

test("avisa qué ciudades no tienen coordenadas", async () => {
    viajeGuardado = viajeDePrueba();
    viajeGuardado.ciudades[2] = ciudad("Pueblo", "Francia", null, null);
    await assert.rejects(itinerarioService.generar("1", "1"), (error) => {
        assert.equal(error.status, 422);
        assert.deepEqual(error.detalles.ciudades, ["Pueblo"]);
        return true;
    });
});

test("devuelve 404 si el viaje no existe", async () => {
    viajeGuardado = null;
    await assert.rejects(itinerarioService.generar("1", "99"), { status: 404 });
});

// ---------- Viajes en auto (sin llamar de verdad a OpenRouteService) ----------

test("no genera en auto ni en tren un viaje que mezcla Japón y España", async () => {
    for (const transportePreferido of ["auto", "tren"]) {
        viajeGuardado = viajeDePrueba({ transportePreferido });
        viajeGuardado.ciudades[2] = ciudad("Tokio", "Japon", 35.6762, 139.6503);
        await assert.rejects(itinerarioService.generar("1", "1"), (error) => {
            assert.equal(error.status, 422);
            assert.match(error.message, /solo se puede hacer en avión/);
            return true;
        });
    }
});

test("el mismo viaje con Japón sí se genera en avión", async () => {
    viajeGuardado = viajeDePrueba({ transportePreferido: "avion" });
    viajeGuardado.ciudades[2] = ciudad("Tokio", "Japon", 35.6762, 139.6503);
    const alternativas = await itinerarioService.generar("1", "1");
    assert.ok(alternativas.length >= 1);
});

test("en auto, si el servicio de rutas no responde, usa la distancia aproximada", async () => {
    viajeGuardado = viajeDePrueba({ transportePreferido: "auto" });
    routingService.consultarRutaEnAuto = async () => ({ estado: "no_verificable", ruta: null });
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.metodoRuta, "aproximacion_geografica");
        assert.ok(alternativa.metricas.distanciaTotalKm > 0);
    }
});

test("en auto, usa la distancia real que devuelve el servicio de rutas", async () => {
    viajeGuardado = viajeDePrueba({ transportePreferido: "auto" });
    routingService.consultarRutaEnAuto = async (ciudades) => ({
        estado: "disponible",
        ruta: {
            distanciaKm: 1800,
            duracionHoras: 18,
            geometria: { type: "LineString", coordinates: ciudades.map((item) => [item.longitud, item.latitud]) }
        }
    });
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.metodoRuta, "openrouteservice");
        assert.ok(alternativa.metricas.distanciaTotalKm > 0);
    }
});
