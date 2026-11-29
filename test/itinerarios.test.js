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
    fechaInicio: "2030-10-12",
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
        assert.equal(alternativa.calendario[0].fecha, "2030-10-12");
        assert.equal(alternativa.calendario.at(-1).fecha, "2030-10-21");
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
    routingService.obtenerRutaEnAuto = async () => null;
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.metodoRuta, "aproximacion_geografica");
        assert.ok(alternativa.metricas.distanciaTotalKm > 0);
    }
});

test("en auto, usa la distancia real que devuelve el servicio de rutas", async () => {
    viajeGuardado = viajeDePrueba({ transportePreferido: "auto" });
    routingService.obtenerRutaEnAuto = async (ciudades) => ({
        distanciaKm: 1800,
        duracionHoras: 18,
        geometria: { type: "LineString", coordinates: ciudades.map((item) => [item.longitud, item.latitud]) }
    });
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.metodoRuta, "openrouteservice");
        assert.ok(alternativa.metricas.distanciaTotalKm > 0);
    }
});

// ---------- Ponderaciones y presupuesto ----------

const europa = () => viajeDePrueba({
    paises: ["Italia", "Alemania", "Austria"],
    ciudades: [
        { ...ciudad("Roma", "Italia", 41.9028, 12.4964), puntajeTuristico: 95, diasSugeridos: 4 },
        { ...ciudad("Venecia", "Italia", 45.4408, 12.3155), puntajeTuristico: 88, diasSugeridos: 2 },
        { ...ciudad("Munich", "Alemania", 48.1351, 11.582), puntajeTuristico: 70, diasSugeridos: 2 },
        { ...ciudad("Salzburgo", "Austria", 47.8095, 13.055), puntajeTuristico: 62, diasSugeridos: 1 },
        { ...ciudad("Viena", "Austria", 48.2082, 16.3738), puntajeTuristico: 85, diasSugeridos: 3 }
    ],
    duracionDias: 14,
    presupuestoTotal: 4000
});
const soloPrioridad = (clave) => ({ ahorro: 0, distancia: 0, atractivos: 0, alojamiento: 0, tren: 0, panoramicas: 0, [clave]: 100 });

test("ninguna alternativa se repite y cada una es la mejor en lo suyo", async () => {
    viajeGuardado = { ...europa(), prioridades: soloPrioridad("alojamiento") };
    const alternativas = await itinerarioService.generar("1", "1");
    // Distintas = cambia algo del viaje: el día a día, dónde se duerme o lo que cuesta.
    const viajes = alternativas.map((a) => JSON.stringify([
        a.calendario.map((dia) => `${dia.ciudad}/${dia.alojamiento}`), a.presupuesto.totalEstimado
    ]));
    assert.equal(alternativas.length, 3);
    assert.equal(new Set(viajes).size, 3);
    assert.equal(alternativas[0].tipo, "equilibrada");
    assert.equal(alternativas[0].recomendada, true);

    // Los títulos "Más económica" / "también la más económica" solo van en la más barata de todas.
    const costos = alternativas.map((a) => a.presupuesto.totalEstimado);
    const economica = alternativas.find((a) => /(^|también la )más económica/i.test(a.titulo));
    assert.equal(economica.presupuesto.totalEstimado, Math.min(...costos));
    const experiencias = alternativas.find((a) => /(^|también la de )más experiencias/i.test(a.titulo));
    assert.equal(experiencias.metricas.puntajeTuristico, Math.max(...alternativas.map((a) => a.metricas.puntajeTuristico)));
});

test("si una opción es la mejor en todo, igual ofrece otras dos para elegir", async () => {
    viajeGuardado = { ...europa(), prioridades: soloPrioridad("atractivos") };
    const alternativas = await itinerarioService.generar("1", "1");
    assert.equal(alternativas.length, 3);
    assert.match(alternativas[0].titulo, /Según tus prioridades · también la más económica · también la de más experiencias/);
    assert.equal(alternativas[1].titulo, "Otra opción económica");
    assert.equal(alternativas[2].titulo, "Otra opción con más experiencias");
});

test("con dos ciudades en avión también ofrece tres opciones", async () => {
    viajeGuardado = viajeDePrueba({
        paises: ["Colombia", "Peru"],
        ciudades: [ciudad("Medellin", "Colombia", 6.2442, -75.5812), ciudad("Lima", "Peru", -12.0464, -77.0428)],
        transportePreferido: "avion",
        duracionDias: 8,
        presupuestoTotal: 500,
        prioridades: { ...soloPrioridad("alojamiento"), alojamiento: 59, distancia: 41 }
    });
    const alternativas = await itinerarioService.generar("1", "1");
    assert.equal(alternativas.length, 3);
    assert.equal(alternativas.filter((a) => a.recomendada).length, 1);
});

test("subir la prioridad de ahorro nunca hace más cara la recomendada", async () => {
    let anterior = Infinity;
    for (const ahorro of [0, 25, 50, 75, 100]) {
        viajeGuardado = { ...europa(), prioridades: { ...soloPrioridad("alojamiento"), alojamiento: 100 - ahorro, ahorro } };
        const [recomendada] = await itinerarioService.generar("1", "1");
        assert.ok(recomendada.presupuesto.totalEstimado <= anterior, `con ahorro ${ahorro}% salió más cara`);
        anterior = recomendada.presupuesto.totalEstimado;
    }
});

test("subir la prioridad de atractivos nunca baja el puntaje turístico de la recomendada", async () => {
    let anterior = -Infinity;
    for (const atractivos of [0, 25, 50, 75, 100]) {
        viajeGuardado = { ...europa(), prioridades: { ...soloPrioridad("alojamiento"), alojamiento: 100 - atractivos, atractivos } };
        const [recomendada] = await itinerarioService.generar("1", "1");
        assert.ok(recomendada.metricas.puntajeTuristico >= anterior, `con atractivos ${atractivos}% bajó el puntaje`);
        anterior = recomendada.metricas.puntajeTuristico;
    }
});

test("si hay opciones dentro del presupuesto, no ofrece las que se pasan", async () => {
    viajeGuardado = { ...europa(), prioridades: soloPrioridad("atractivos") };
    const [unica] = await itinerarioService.generar("1", "1");
    // Un presupuesto que cubre la opción más barata, pero no necesariamente todas.
    viajeGuardado = { ...europa(), prioridades: soloPrioridad("alojamiento"), presupuestoTotal: unica.presupuesto.totalEstimado };
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.presupuesto.dentroDelPresupuesto, true);
        assert.equal(alternativa.presupuesto.faltanteEstimado, 0);
    }
});

test("si ninguna opción entra en el presupuesto, las muestra igual con cuánto falta", async () => {
    viajeGuardado = { ...europa(), prioridades: soloPrioridad("ahorro"), presupuestoTotal: 2500 };
    const alternativas = await itinerarioService.generar("1", "1");
    assert.ok(alternativas.length >= 1);
    for (const alternativa of alternativas) {
        const { totalEstimado, faltanteEstimado, dentroDelPresupuesto } = alternativa.presupuesto;
        assert.equal(dentroDelPresupuesto, false);
        assert.equal(faltanteEstimado, Math.round((totalEstimado - 2500) * 100) / 100);
        assert.match(alternativa.notas[0], /^Supera tu presupuesto de USD 2\.500: le faltan USD [\d.]+\.$/);
    }
});

test("en avión ignora 'tren sobre avión' y lo avisa en las notas", async () => {
    viajeGuardado = {
        ...europa(),
        transportePreferido: "avion",
        prioridades: { ahorro: 60, distancia: 0, atractivos: 20, alojamiento: 0, tren: 20, panoramicas: 0 }
    };
    for (const alternativa of await itinerarioService.generar("1", "1")) {
        assert.equal(alternativa.desglosePuntaje.R, 0);
        assert.ok(alternativa.notas.includes('Como el viaje es en avión, no se tuvo en cuenta "Priorizar tren sobre avión".'));
    }
});

// ---------- Nivel de precios por país ----------

const parisEspanaLisboa = (prioridades) => viajeDePrueba({
    paises: ["Francia", "Espana", "Portugal"],
    ciudades: [
        { ...ciudad("Paris", "Francia", 48.8566, 2.3522), puntajeTuristico: 98, diasSugeridos: 4 },
        { ...ciudad("Niza", "Francia", 43.7102, 7.262), puntajeTuristico: 75, diasSugeridos: 2 },
        { ...ciudad("Barcelona", "Espana", 41.3851, 2.1734), puntajeTuristico: 88, diasSugeridos: 3 },
        { ...ciudad("Madrid", "Espana", 40.4168, -3.7038), puntajeTuristico: 80, diasSugeridos: 3 },
        { ...ciudad("Lisboa", "Portugal", 38.7223, -9.1393), puntajeTuristico: 82, diasSugeridos: 3 }
    ],
    duracionDias: 14,
    presupuestoTotal: 8000,
    prioridades
});

test("con ciudades caras y baratas, ahorro y atractivos recomiendan itinerarios distintos", async () => {
    viajeGuardado = parisEspanaLisboa(soloPrioridad("ahorro"));
    const [porAhorro] = await itinerarioService.generar("1", "1");
    viajeGuardado = parisEspanaLisboa(soloPrioridad("atractivos"));
    const [porAtractivos] = await itinerarioService.generar("1", "1");

    assert.ok(porAhorro.presupuesto.totalEstimado < porAtractivos.presupuesto.totalEstimado);
    assert.ok(porAtractivos.metricas.puntajeTuristico > porAhorro.metricas.puntajeTuristico);
    const diasEnParis = (alternativa) => alternativa.calendario.filter((dia) => dia.ciudad === "Paris").length;
    assert.ok(diasEnParis(porAtractivos) > diasEnParis(porAhorro), "priorizando atractivos debería pasar más días en París");
});

test("el mismo viaje cuesta más en un país caro que en uno barato", async () => {
    const enPais = (nombre, pais, latitud, longitud, nombre2, latitud2, longitud2) => viajeDePrueba({
        paises: [pais],
        ciudades: [ciudad(nombre, pais, latitud, longitud), ciudad(nombre2, pais, latitud2, longitud2)],
        transportePreferido: "avion",
        presupuestoTotal: 100000
    });
    viajeGuardado = enPais("Zurich", "Suiza", 47.3769, 8.5417, "Ginebra", 46.2044, 6.1432);
    const [suiza] = await itinerarioService.generar("1", "1");
    viajeGuardado = enPais("Bangkok", "Tailandia", 13.7563, 100.5018, "Chiang Mai", 18.7883, 98.9853);
    const [tailandia] = await itinerarioService.generar("1", "1");
    assert.ok(suiza.presupuesto.categorias.hospedaje > 3 * tailandia.presupuesto.categorias.hospedaje);
});

test("con más de una ciudad siempre hay al menos dos opciones, aunque sea el recorrido al revés", async () => {
    viajeGuardado = viajeDePrueba({
        paises: ["Espana"],
        ciudades: [ciudad("Madrid", "Espana", 40.4168, -3.7038), ciudad("Barcelona", "Espana", 41.3851, 2.1734)],
        transportePreferido: "avion",
        duracionDias: 2
    });
    const alternativas = await itinerarioService.generar("1", "1");
    assert.equal(alternativas.length, 2);
    assert.equal(alternativas[1].titulo, "El mismo recorrido en sentido inverso");
    assert.notEqual(alternativas[0].calendario[0].ciudad, alternativas[1].calendario[0].ciudad);
});

test("con una sola ciudad hay una sola opción, porque no hay nada para variar", async () => {
    viajeGuardado = viajeDePrueba({
        paises: ["Espana"], ciudades: [ciudad("Madrid", "Espana", 40.4168, -3.7038)], transportePreferido: "avion", duracionDias: 4
    });
    assert.equal((await itinerarioService.generar("1", "1")).length, 1);
});
