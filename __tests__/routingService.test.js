/**
 * PRUEBAS UNITARIAS - routingService
 *
 * Prueba la integración con OpenRouteService:
 * - cuando no hay API Key o hay menos de 2 ciudades
 * - cuando la API responde exitosamente con GeoJSON de ruta
 * - cuando la API falla o responde con código HTTP de error (debe atrapar el error y devolver null)
 */

jest.mock("../config", () => ({
    openRouteServiceApiKey: "fake_ors_api_key_123"
}));

const routingService = require("../services/routingService");

describe("routingService", () => {
    const ciudadesMock = [
        { nombre: "Madrid", latitud: 40.4168, longitud: -3.7038 },
        { nombre: "Barcelona", latitud: 41.3851, longitud: 2.1734 }
    ];

    beforeEach(() => {
        jest.clearAllMocks();
        // Silenciar warnings de consola esperados durante pruebas de error
        jest.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
        console.warn.mockRestore();
    });

    it("debería devolver null si se envían menos de 2 ciudades", async () => {
        const resultado = await routingService.obtenerRutaEnAuto([{ nombre: "Madrid", latitud: 40, longitud: -3 }]);
        expect(resultado).toBeNull();
    });

    it("debería procesar la respuesta de OpenRouteService cuando es exitosa", async () => {
        const respuestaFalsa = {
            features: [
                {
                    properties: {
                        summary: {
                            distance: 620000, // 620 km en metros
                            duration: 21600   // 6 horas en segundos
                        }
                    },
                    geometry: {
                        coordinates: [
                            [-3.7038, 40.4168],
                            [2.1734, 41.3851]
                        ]
                    }
                }
            ]
        };

        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => respuestaFalsa
        });

        const resultado = await routingService.obtenerRutaEnAuto(ciudadesMock);

        expect(resultado).not.toBeNull();
        expect(resultado).toHaveProperty("fuente", "OpenRouteService");
        expect(resultado.distanciaKm).toBe(620);
        expect(resultado.duracionHoras).toBe(6);
        expect(resultado.geometria.coordinates).toHaveLength(2);
    });

    it("debería devolver null si la API responde con un error HTTP", async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 500
        });

        const resultado = await routingService.obtenerRutaEnAuto(ciudadesMock);
        expect(resultado).toBeNull();
    });

    it("debería devolver null si fetch lanza una excepción (por ejemplo timeout o caída de red)", async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error("Network timeout"));

        const resultado = await routingService.obtenerRutaEnAuto(ciudadesMock);
        expect(resultado).toBeNull();
    });

    describe("consultarRutaEnAuto", () => {
        const config = require("../config");
        const respuestaError = (cuerpo, status = 400) => ({ ok: false, status, json: async () => cuerpo });

        it("no está disponible sin una lista de al menos dos ciudades", async () => {
            await expect(routingService.consultarRutaEnAuto(null)).resolves.toEqual({ estado: "no_disponible", ruta: null });
        });

        it("no se puede verificar sin clave de OpenRouteService", async () => {
            config.openRouteServiceApiKey = "";
            await expect(routingService.consultarRutaEnAuto(ciudadesMock)).resolves.toEqual({ estado: "no_verificable", ruta: null });
            config.openRouteServiceApiKey = "fake_ors_api_key_123";
        });

        it.each([2009, 2010])("informa que no hay ruta cuando ORS responde el código %i", async (code) => {
            global.fetch = jest.fn().mockResolvedValue(respuestaError({ error: { code } }));
            await expect(routingService.consultarRutaEnAuto(ciudadesMock)).resolves.toEqual({ estado: "no_disponible", ruta: null });
        });

        it("no se puede verificar ante otros errores, aunque el cuerpo no sea JSON", async () => {
            global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error("html"); } });
            await expect(routingService.consultarRutaEnAuto(ciudadesMock)).resolves.toMatchObject({ estado: "no_verificable" });
            expect(console.warn).toHaveBeenCalledWith("OpenRouteService respondió HTTP 502");
        });

        it.each([
            ["sin features", {}],
            ["sin resumen", { features: [{ geometry: { coordinates: [[0, 0], [1, 1]] } }] }],
            ["sin coordenadas", { features: [{ properties: { summary: {} } }] }],
            ["con una sola coordenada", { features: [{ properties: { summary: {} }, geometry: { coordinates: [[0, 0]] } }] }]
        ])("no se puede verificar con una respuesta %s", async (_, cuerpo) => {
            global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => cuerpo });
            await expect(routingService.consultarRutaEnAuto(ciudadesMock)).resolves.toMatchObject({ estado: "no_verificable" });
        });
    });
});
