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
