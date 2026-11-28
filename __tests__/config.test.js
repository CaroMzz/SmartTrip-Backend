// Lee config/index.js y src/database/pool.js con distintas variables de entorno.
const VARIABLES = [
    "PORT", "HOST", "DATABASE_URL", "SMTP_PORT", "CORS_ORIGINS", "FRONTEND_URL", "ESTIMATED_LODGING_USD",
    "PRINT_VERIFICATION_TOKENS", "RETURN_VERIFICATION_TOKENS", "GEODB_RAPIDAPI_KEY", "ORS_API_KEY",
    "UNSPLASH_ACCESS_KEY", "SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "BREVO_API_KEY",
    "EMAIL_VERIFICATION_PATH"
];
const original = { ...process.env };

const cargarConfig = (variables = {}) => {
    for (const nombre of VARIABLES) delete process.env[nombre];
    Object.assign(process.env, variables);
    let config;
    jest.isolateModules(() => {
        config = require("../config");
    });
    return config;
};

afterEach(() => {
    process.env = { ...original };
});

describe("config", () => {
    it("usa valores por defecto sin variables de entorno", () => {
        const config = cargarConfig();
        expect(config).toMatchObject({
            puerto: 3000, host: "localhost", databaseUrl: "", smtpPort: 587, frontendUrl: "http://localhost:5173",
            emailVerificationPath: "/confirmar-correo", origenesCors: [], imprimirTokensVerificacion: false
        });
        expect(config.costosReferenciales.alojamientoPorPersonaNocheUsd).toBe(60);
        expect(Object.isFrozen(config)).toBe(true);
    });

    it("lee las variables definidas", () => {
        const config = cargarConfig({
            PORT: "8080", HOST: "0.0.0.0", DATABASE_URL: "postgres://x", SMTP_PORT: "465",
            CORS_ORIGINS: " http://a.test , ,http://b.test", ESTIMATED_LODGING_USD: "0",
            PRINT_VERIFICATION_TOKENS: "true", RETURN_VERIFICATION_TOKENS: "false",
            GEODB_RAPIDAPI_KEY: "g", ORS_API_KEY: "o", UNSPLASH_ACCESS_KEY: "u", SMTP_HOST: "h", SMTP_USER: "s",
            SMTP_PASSWORD: "p", SMTP_FROM: "f", BREVO_API_KEY: "b", EMAIL_VERIFICATION_PATH: "/confirmar"
        });
        expect(config).toMatchObject({
            puerto: 8080, host: "0.0.0.0", databaseUrl: "postgres://x", smtpPort: 465, frontendUrl: "http://a.test",
            origenesCors: ["http://a.test", "http://b.test"], imprimirTokensVerificacion: true, devolverTokenVerificacion: false,
            geoDbRapidApiKey: "g", openRouteServiceApiKey: "o", unsplashAccessKey: "u", smtpHost: "h", smtpUser: "s",
            smtpPassword: "p", smtpFrom: "f", brevoApiKey: "b", emailVerificationPath: "/confirmar"
        });
        expect(config.costosReferenciales.alojamientoPorPersonaNocheUsd).toBe(0);
    });

    it("prioriza FRONTEND_URL y trata los valores vacíos como no definidos", () => {
        const config = cargarConfig({ FRONTEND_URL: "https://smarttrip.app", PORT: "", PRINT_VERIFICATION_TOKENS: "", ESTIMATED_LODGING_USD: "" });
        expect(config).toMatchObject({ frontendUrl: "https://smarttrip.app", puerto: 3000, imprimirTokensVerificacion: false });
    });

    it.each([
        [{ PORT: "0" }, "PORT debe ser un entero positivo"],
        [{ PORT: "1.5" }, "PORT debe ser un entero positivo"],
        [{ PRINT_VERIFICATION_TOKENS: "si" }, 'PRINT_VERIFICATION_TOKENS debe ser "true" o "false"'],
        [{ ESTIMATED_LODGING_USD: "-1" }, "ESTIMATED_LODGING_USD debe ser un número no negativo"],
        [{ ESTIMATED_LODGING_USD: "abc" }, "ESTIMATED_LODGING_USD debe ser un número no negativo"]
    ])("rechaza %p", (variables, mensaje) => {
        expect(() => cargarConfig(variables)).toThrow(mensaje);
    });
});

describe("pool de PostgreSQL", () => {
    const cargarPool = (variables) => {
        cargarConfig(variables);
        let resultado;
        jest.isolateModules(() => {
            jest.doMock("pg", () => ({ Pool: jest.fn(() => ({ on: jest.fn() })) }));
            const pool = require("../src/database/pool");
            resultado = { pool, Pool: require("pg").Pool };
        });
        return resultado;
    };

    it("exige DATABASE_URL", () => {
        expect(() => cargarPool({})).toThrow("Falta DATABASE_URL");
    });

    it("crea el pool con el esquema de SmartTrip y registra los errores inesperados", () => {
        const { pool, Pool } = cargarPool({ DATABASE_URL: "postgres://x" });
        expect(Pool).toHaveBeenCalledWith(expect.objectContaining({
            connectionString: "postgres://x", options: "-c search_path=smarttrip,public", max: 5
        }));
        const espia = jest.spyOn(console, "error").mockImplementation(() => {});
        pool.on.mock.calls[0][1](new Error("se cortó"));
        expect(espia).toHaveBeenCalledWith("Error inesperado en el pool de PostgreSQL:", "se cortó");
        espia.mockRestore();
    });
});
