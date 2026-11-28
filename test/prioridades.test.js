require("./preparar");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const prioridades = require("../services/prioridades");

test("acepta prioridades que suman 100", () => {
    const resultado = prioridades.validar({ ahorro: 30, distancia: 10, atractivos: 30, alojamiento: 10, tren: 10, panoramicas: 10 });
    assert.equal(resultado.error, undefined);
    assert.equal(resultado.prioridades.ahorro, 30);
});

test("acepta el formato corto { ahorro, atractivos } y completa el resto con 0", () => {
    const resultado = prioridades.validar({ ahorro: 60, atractivos: 40 });
    assert.deepEqual(resultado.prioridades, { ahorro: 60, distancia: 0, atractivos: 40, alojamiento: 0, tren: 0, panoramicas: 0 });
});

test("rechaza prioridades que no suman 100", () => {
    const resultado = prioridades.validar({ ahorro: 50, atractivos: 40 });
    assert.match(resultado.error, /sumar 100/);
});

test("rechaza criterios desconocidos", () => {
    const resultado = prioridades.validar({ ahorro: 100, playa: 0 });
    assert.match(resultado.error, /no reconocidas: playa/);
});

test("rechaza valores negativos o con decimales", () => {
    assert.ok(prioridades.validar({ ahorro: 110, atractivos: -10 }).error);
    assert.ok(prioridades.validar({ ahorro: 50.5, atractivos: 49.5 }).error);
});

// ---------- Prioridades según el transporte ----------

test("en avión no aplican ni el tren ni las rutas panorámicas; en auto solo el tren", () => {
    assert.equal(prioridades.aplica("tren", "avion"), false);
    assert.equal(prioridades.aplica("panoramicas", "avion"), false);
    assert.equal(prioridades.aplica("tren", "auto"), false);
    assert.equal(prioridades.aplica("panoramicas", "auto"), true);
    assert.equal(prioridades.aplica("tren", "tren"), true);
    assert.equal(prioridades.aplica("ahorro", "avion"), true);
});

test("reparte el porcentaje de las prioridades que no aplican entre las demás", () => {
    const { prioridades: ajustadas, ignoradas } = prioridades.segunTransporte(
        { ahorro: 60, distancia: 0, atractivos: 20, alojamiento: 0, tren: 20, panoramicas: 0 }, "avion"
    );
    assert.deepEqual(ignoradas, ["tren"]);
    assert.equal(ajustadas.ahorro, 75);
    assert.equal(ajustadas.atractivos, 25);
    assert.equal(ajustadas.tren, 0);
});

test("si todo el peso estaba en prioridades que no aplican, usa las de por defecto", () => {
    const { prioridades: ajustadas } = prioridades.segunTransporte(
        { ahorro: 0, distancia: 0, atractivos: 0, alojamiento: 0, tren: 50, panoramicas: 50 }, "avion"
    );
    assert.equal(ajustadas.ahorro, 60);
    assert.equal(ajustadas.atractivos, 40);
});

test("las opciones informan con qué transportes aplica cada prioridad", () => {
    const porClave = Object.fromEntries(prioridades.opciones().map((o) => [o.clave, o.aplicaCon]));
    assert.deepEqual(porClave.tren, ["tren"]);
    assert.deepEqual(porClave.panoramicas, ["tren", "auto"]);
    assert.equal(porClave.ahorro, null);
});
