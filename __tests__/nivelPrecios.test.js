const nivelPrecios = require("../services/nivelPrecios");

describe("nivelPrecios", () => {
    it("tiene el índice de los 30 países del catálogo y el promedio vale × 1", () => {
        expect(Object.keys(nivelPrecios.INDICE_POR_PAIS)).toHaveLength(30);
        const enPromedio = { codigoPais: "XX" };
        expect(nivelPrecios.multiplicador(enPromedio)).toBe(1);
    });

    it("usa el código de país de la ciudad si viene", () => {
        expect(nivelPrecios.multiplicador({ codigoPais: "CH" })).toBeCloseTo(128.2 / nivelPrecios.PROMEDIO);
    });

    it("busca la ciudad en el catálogo", () => {
        expect(nivelPrecios.multiplicador({ nombre: "Bangkok", pais: "Tailandia" })).toBeCloseTo(32.3 / nivelPrecios.PROMEDIO);
    });

    it("si la ciudad no está en el catálogo, usa su país", () => {
        expect(nivelPrecios.multiplicador({ nombre: "Pueblo", pais: "Paises Bajos" })).toBeCloseTo(86.7 / nivelPrecios.PROMEDIO);
    });

    it("sin país conocido usa × 1", () => {
        expect(nivelPrecios.multiplicador({ nombre: "Pueblo", pais: "Narnia" })).toBe(1);
        expect(nivelPrecios.multiplicador({ nombre: "Pueblo", pais: null })).toBe(1);
    });

    it("Suiza es más cara que España y España más que Egipto", () => {
        const zurich = nivelPrecios.multiplicador({ codigoPais: "CH" });
        const madrid = nivelPrecios.multiplicador({ codigoPais: "ES" });
        const cairo = nivelPrecios.multiplicador({ codigoPais: "EG" });
        expect(zurich).toBeGreaterThan(madrid);
        expect(madrid).toBeGreaterThan(cairo);
    });
});
