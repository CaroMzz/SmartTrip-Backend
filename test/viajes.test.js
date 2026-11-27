require("./preparar");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const repository = require("../repositories/viajeRepository");
const viajeService = require("../services/viajeService");

// Base de datos de mentira: "guardar" un viaje devuelve lo mismo que recibe, con un id.
repository.crear = async (viaje) => ({ ...viaje, id: "1" });

const viajeValido = () => ({
    nombre: "España, a tu ritmo",
    paises: ["España"],
    ciudadesObligatorias: [
        { nombre: "Madrid", pais: "España", latitud: 40.4168, longitud: -3.7038 },
        { nombre: "Barcelona", pais: "España", latitud: 41.3874, longitud: 2.1686 }
    ],
    fechaInicio: "2030-10-12",
    duracionDias: 10,
    cantidadPersonas: 2
});

test("crea un viaje válido y calcula la fecha de fin", async () => {
    const viaje = await viajeService.crear("1", viajeValido());
    assert.equal(viaje.estado, "borrador");
    // 10 días desde el 12/10, contando el primero: termina el 21/10.
    assert.equal(viaje.fechaFin, "2030-10-21");
    assert.equal(viaje.ciudadesObligatorias.length, 2);
});

test("acepta países como objetos del autocompletado", async () => {
    const viaje = await viajeService.crear("1", { ...viajeValido(), paises: [{ nombre: "España", codigo: "ES" }] });
    assert.deepEqual(viaje.paises, ["España"]);
});

test("completa las coordenadas de ciudades del catálogo escritas como texto", async () => {
    const viaje = await viajeService.crear("1", { ...viajeValido(), ciudadesObligatorias: ["Madrid", "Barcelona"] });
    assert.equal(viaje.ciudadesObligatorias[0].latitud, 40.4168);
    assert.equal(viaje.ciudadesObligatorias[1].pais, "Espana");
});

test("avisa qué campos obligatorios faltan", async () => {
    await assert.rejects(viajeService.crear("1", { nombre: "Sin datos" }), (error) => {
        assert.equal(error.status, 400);
        for (const campo of ["paises", "ciudadesObligatorias", "fechaInicio", "duracionDias", "cantidadPersonas"]) {
            assert.ok(error.detalles[campo], `debería avisar que falta ${campo}`);
        }
        return true;
    });
});

test("acepta un viaje con una sola ciudad", async () => {
    const viaje = await viajeService.crear("1", { ...viajeValido(), ciudadesObligatorias: ["Madrid"] });
    assert.equal(viaje.ciudadesObligatorias.length, 1);
    assert.deepEqual(viaje.transportesDisponibles, ["tren", "avion", "auto"]);
});

test("rechaza fechas de inicio anteriores a hoy", async () => {
    const datos = { ...viajeValido(), fechaInicio: "2020-01-10" };
    await assert.rejects(viajeService.crear("1", datos), (error) => Boolean(error.detalles.fechaInicio));
});

test("no permite repetir ciudades", async () => {
    const datos = { ...viajeValido(), ciudadesObligatorias: ["Madrid", "madrid"] };
    await assert.rejects(viajeService.crear("1", datos), (error) => /No repitas/.test(error.detalles.ciudadesObligatorias));
});

test("rechaza fechas que no existen", async () => {
    const datos = { ...viajeValido(), fechaInicio: "2030-02-30" };
    await assert.rejects(viajeService.crear("1", datos), (error) => Boolean(error.detalles.fechaInicio));
});

test("rechaza duraciones fuera de 1 a 60 días", async () => {
    await assert.rejects(viajeService.crear("1", { ...viajeValido(), duracionDias: 0 }), { status: 400 });
    await assert.rejects(viajeService.crear("1", { ...viajeValido(), duracionDias: 61 }), { status: 400 });
});

test("rechaza un transporte que no existe", async () => {
    const datos = { ...viajeValido(), transportePreferido: "barco" };
    await assert.rejects(viajeService.crear("1", datos), (error) => Boolean(error.detalles.transportePreferido));
});

test("rechaza campos que no forman parte del viaje", async () => {
    await assert.rejects(viajeService.crear("1", { ...viajeValido(), hackeado: true }), { status: 400 });
});

// ---------- Transportes según las ciudades ----------

const conTokio = () => ({
    ...viajeValido(),
    paises: ["España", "Japón"],
    ciudadesObligatorias: [...viajeValido().ciudadesObligatorias, { nombre: "Tokio", pais: "Japón", latitud: 35.6762, longitud: 139.6503 }]
});

test("el viaje informa qué transportes se pueden elegir", async () => {
    const soloEspana = await viajeService.crear("1", viajeValido());
    assert.deepEqual(soloEspana.transportesDisponibles, ["tren", "avion", "auto"]);
    assert.equal(soloEspana.avisoTransporte, null);

    const conJapon = await viajeService.crear("1", conTokio());
    assert.deepEqual(conJapon.transportesDisponibles, ["avion"]);
    assert.match(conJapon.avisoTransporte, /solo se puede hacer en avión/);
});

test("no deja elegir auto ni tren para un viaje con España y Japón", async () => {
    for (const transportePreferido of ["auto", "tren"]) {
        await assert.rejects(viajeService.crear("1", { ...conTokio(), transportePreferido }), (error) => {
            assert.equal(error.status, 422);
            assert.ok(error.detalles.transportePreferido);
            return true;
        });
    }
    const enAvion = await viajeService.crear("1", { ...conTokio(), transportePreferido: "avion" });
    assert.equal(enAvion.transportePreferido, "avion");
});

test("al guardar la configuración, rechaza un transporte imposible", async () => {
    const guardado = await viajeService.crear("1", conTokio());
    repository.buscarPorUsuario = async () => ({ ...guardado, ciudades: guardado.ciudadesObligatorias });
    repository.guardar = async (viaje) => viaje;
    await assert.rejects(viajeService.configurar("1", "1", { transportePreferido: "auto" }), { status: 422 });
});

test("si al editar las ciudades el transporte guardado deja de servir, se borra para elegirlo de nuevo", async () => {
    const guardado = await viajeService.crear("1", { ...viajeValido(), transportePreferido: "auto" });
    repository.buscarPorUsuario = async () => ({ ...guardado, ciudades: guardado.ciudadesObligatorias });
    repository.guardar = async (viaje) => viaje;
    const editado = await viajeService.actualizar("1", "1", {
        paises: conTokio().paises,
        ciudadesObligatorias: conTokio().ciudadesObligatorias
    });
    assert.equal(editado.transportePreferido, null);
    assert.deepEqual(editado.transportesDisponibles, ["avion"]);
});
