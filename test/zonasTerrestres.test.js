require("./preparar");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const catalogo = require("../services/catalogoDestinos");
const zonasTerrestres = require("../services/zonasTerrestres");

// Busca una ciudad del catálogo por nombre, con su país, para armar los casos.
const c = (nombre) => {
    const ciudad = catalogo.buscarCiudad(nombre);
    assert.ok(ciudad, `${nombre} debería estar en el catálogo`);
    return { nombre: ciudad.nombre, pais: ciudad.pais };
};
const opciones = (...nombres) => zonasTerrestres.disponibles(nombres.map(c)).transportes;

const TODOS = ["tren", "avion", "auto"];

test("un viaje solo por Japón permite auto y tren", () => {
    assert.deepEqual(opciones("Tokio", "Kioto"), TODOS);
});

test("Japón con España solo permite avión, y explica por qué", () => {
    const resultado = zonasTerrestres.disponibles([c("Madrid"), c("Tokio")]);
    assert.deepEqual(resultado.transportes, ["avion"]);
    assert.match(resultado.aviso, /Madrid y Tokio no están unidas por tierra/);
});

test("países de Europa continental se unen por tierra", () => {
    assert.deepEqual(opciones("Madrid", "Paris", "Roma", "Berlin", "Viena", "Praga"), TODOS);
});

test("Londres se une con Europa por el Eurotúnel y Estambul por sus puentes", () => {
    assert.deepEqual(opciones("Londres", "Paris"), TODOS);
    assert.deepEqual(opciones("Atenas", "Estambul"), TODOS);
});

test("las islas quedan separadas aunque sean del mismo país", () => {
    assert.deepEqual(opciones("Atenas", "Fira"), ["avion"]);
    assert.deepEqual(opciones("Denpasar", "Yogyakarta"), ["avion"]);
});

test("Marruecos, Australia y Corea del Sur no se unen por tierra con otros países del catálogo", () => {
    assert.deepEqual(opciones("Madrid", "Marrakech"), ["avion"]);
    assert.deepEqual(opciones("Sidney", "Bangkok"), ["avion"]);
    assert.deepEqual(opciones("Seul", "Tokio"), ["avion"]);
});

test("en América, el Tapón del Darién separa Colombia de México", () => {
    assert.deepEqual(opciones("Buenos Aires", "Lima", "Medellin"), TODOS);
    assert.deepEqual(opciones("Nueva York", "Toronto", "Cancun"), TODOS);
    assert.deepEqual(opciones("Cancun", "Cartagena"), ["avion"]);
});

test("una ciudad sin país usa el país del viaje si el viaje tiene uno solo", () => {
    const resultado = zonasTerrestres.disponibles([{ nombre: "Sapporo", pais: null }, c("Tokio")], ["Japon"]);
    assert.deepEqual(resultado.transportes, TODOS);
});

test("todos los países del catálogo tienen una zona asignada", () => {
    const sinZona = catalogo.listarPaises().filter((pais) => !zonasTerrestres.ZONA_POR_PAIS[pais.codigo]);
    assert.deepEqual(sinZona.map((pais) => pais.nombre), []);
});
