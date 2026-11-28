jest.mock("../services/wikipediaService");
jest.mock("../services/wikidataService");

const wikipedia = require("../services/wikipediaService");
const wikidata = require("../services/wikidataService");
const { construirFicha, calcularPuntajeTuristico, calcularDiasSugeridos } = require("../services/fichaDestinoService");

const ciudad = { nombre: "Roma", pais: "Italia", latitud: 41.9, longitud: 12.5 };
const resumen = { descripcion: "Capital", fotografiaUrl: "roma.jpg", urlFuente: "u", fuente: "Wikipedia (es)" };
const puntosInteres = { totales: { museo: 100, monumento: 40, atraccion: 10, parque: 3, restaurante: 0 }, puntos: [{ nombre: "Coliseo" }] };

beforeEach(() => jest.resetAllMocks());

describe("fichaDestinoService", () => {
    it("calcula el puntaje con escala logarítmica y lo limita a 100", () => {
        expect(calcularPuntajeTuristico({ museo: 0, monumento: 0, atraccion: 0 })).toBe(0);
        expect(calcularPuntajeTuristico({ museo: 150, monumento: 0, atraccion: 0 })).toBe(100);
        expect(calcularPuntajeTuristico({ museo: 500, monumento: 0, atraccion: 0 })).toBe(100);
    });

    it("sugiere entre 1 y 5 días", () => {
        expect(calcularDiasSugeridos(0)).toBe(1);
        expect(calcularDiasSugeridos(60)).toBe(3);
        expect(calcularDiasSugeridos(100)).toBe(5);
    });

    it("arma la ficha con las dos fuentes", async () => {
        wikipedia.obtenerResumenCiudad.mockResolvedValue(resumen);
        wikidata.obtenerPuntosInteres.mockResolvedValue(puntosInteres);
        const { ficha, avisos } = await construirFicha(ciudad);
        expect(avisos).toEqual([]);
        expect(ficha).toEqual({
            descripcion: "Capital", fotografiaUrl: "roma.jpg", urlFuente: "u", puntajeTuristico: 100, diasSugeridos: 5,
            proveedor: "Wikipedia (es) / Wikidata", totales: puntosInteres.totales, puntos: puntosInteres.puntos
        });
    });

    it("sin Wikidata deja el puntaje vacío y avisa", async () => {
        wikipedia.obtenerResumenCiudad.mockResolvedValue(resumen);
        wikidata.obtenerPuntosInteres.mockRejectedValue(new Error("x"));
        const { ficha, avisos } = await construirFicha(ciudad);
        expect(ficha).toMatchObject({ puntajeTuristico: null, diasSugeridos: null, proveedor: "Wikipedia (es)", totales: null, puntos: [] });
        expect(avisos).toEqual(["No se pudieron obtener los puntos de interés desde Wikidata."]);
    });

    it("sin Wikipedia deja la descripción vacía y avisa", async () => {
        wikipedia.obtenerResumenCiudad.mockRejectedValue(new Error("x"));
        wikidata.obtenerPuntosInteres.mockResolvedValue({ totales: puntosInteres.totales });
        const { ficha, avisos } = await construirFicha(ciudad);
        expect(ficha).toMatchObject({ descripcion: null, fotografiaUrl: null, urlFuente: null, proveedor: "Wikidata", puntos: [] });
        expect(avisos).toEqual(["No se pudo obtener la descripción de la ciudad desde Wikipedia."]);
    });

    it("con un resumen incompleto usa null en los campos faltantes", async () => {
        wikipedia.obtenerResumenCiudad.mockResolvedValue({ fuente: "Wikipedia (en)" });
        wikidata.obtenerPuntosInteres.mockResolvedValue(null);
        const { ficha } = await construirFicha(ciudad);
        expect(ficha).toMatchObject({ descripcion: null, fotografiaUrl: null, urlFuente: null, proveedor: "Wikipedia (en)" });
    });

    it("sin ninguna fuente no hay ficha", async () => {
        wikipedia.obtenerResumenCiudad.mockRejectedValue(new Error("x"));
        wikidata.obtenerPuntosInteres.mockRejectedValue(new Error("y"));
        const { ficha, avisos } = await construirFicha(ciudad);
        expect(ficha).toBeNull();
        expect(avisos).toHaveLength(2);
    });
});
