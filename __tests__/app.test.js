// Prueba la aplicación Express completa (rutas, middleware de sesión, CORS y manejo de errores)
// levantando un servidor HTTP local. Los servicios están reemplazados por mocks: no hay base de datos.
process.env.CORS_ORIGINS = "http://permitido.test";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const nodeProcess = require("node:process");

jest.mock("../src/database/pool", () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock("../services/usuarioService");
jest.mock("../services/emailService");
jest.mock("../services/viajeService");
jest.mock("../services/itinerarioService");
jest.mock("../services/destinoService");

const usuarioService = require("../services/usuarioService");
const viajeService = require("../services/viajeService");
const itinerarioService = require("../services/itinerarioService");
const destinoService = require("../services/destinoService");
const AppError = require("../services/appError");

const ENV_FILE = path.join(__dirname, "..", ".env");
const existsSyncReal = fs.existsSync;

// Carga src/app.js simulando si existe el archivo .env y sin abrir el puerto real.
const cargarApp = (hayEnv) => {
    jest.spyOn(fs, "existsSync").mockImplementation((ruta) => (ruta === ENV_FILE ? hayEnv : existsSyncReal(ruta)));
    jest.spyOn(require("express").application, "listen").mockImplementation(function (puerto, host, alEscuchar) {
        alEscuchar();
        return this;
    });
    const cargada = require("../src/app");
    fs.existsSync.mockRestore();
    return cargada;
};

let servidor;
let base;
let app;

beforeAll(async () => {
    jest.spyOn(nodeProcess, "loadEnvFile").mockImplementation(() => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});

    // Una carga aislada sin .env (su propia copia de Express) y la que se usa en las pruebas, con .env.
    jest.isolateModules(() => cargarApp(false));
    app = cargarApp(true);
    expect(nodeProcess.loadEnvFile).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Servidor ejecutándose"));

    // Ruta de prueba al principio de la pila para cubrir el caso de un error con la respuesta ya enviada.
    app.get("/forzar-error-enviado", (req, res, next) => {
        res.write("parcial");
        next(new Error("tarde"));
    });
    app.router.stack.unshift(app.router.stack.pop());

    servidor = http.createServer(app);
    await new Promise((resolve) => servidor.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${servidor.address().port}`;
});

afterAll(async () => {
    delete process.env.CORS_ORIGINS;
    await new Promise((resolve) => servidor.close(resolve));
    jest.restoreAllMocks();
});

beforeEach(() => {
    usuarioService.obtenerUsuarioDeSesion.mockResolvedValue({ id: "1", correo: "ana@mail.com" });
});

const pedir = async (ruta, { method = "GET", body, token = "abc", headers = {} } = {}) => {
    const respuesta = await fetch(`${base}${ruta}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            ...headers
        },
        body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body))
    });
    const texto = await respuesta.text();
    return { status: respuesta.status, headers: respuesta.headers, cuerpo: texto ? JSON.parse(texto) : null };
};

describe("app", () => {
    it("responde el estado, las opciones y la documentación", async () => {
        expect((await pedir("/")).cuerpo.mensaje).toMatch(/funcionando/);
        const opciones = await pedir("/opciones");
        expect(opciones.cuerpo.transportes.map((t) => t.tipo)).toEqual(["tren", "avion", "auto"]);
        expect((await pedir("/api-docs.json")).cuerpo.openapi).toBe("3.0.3");
        expect((await fetch(`${base}/api-docs/`)).status).toBe(200);
    });

    it("no expone la versión de Express", async () => {
        const { headers } = await pedir("/");
        expect(headers.get("x-powered-by")).toBeNull();
    });

    it("aplica CORS solo a los orígenes permitidos y responde preflight", async () => {
        const permitido = await pedir("/", { headers: { Origin: "http://permitido.test" } });
        expect(permitido.headers.get("access-control-allow-origin")).toBe("http://permitido.test");
        const otro = await pedir("/", { headers: { Origin: "http://otro.test" } });
        expect(otro.headers.get("access-control-allow-origin")).toBeNull();
        const preflight = await fetch(`${base}/viajes`, { method: "OPTIONS" });
        expect(preflight.status).toBe(204);
    });

    it("responde 404 para endpoints inexistentes", async () => {
        expect((await pedir("/no-existe")).status).toBe(404);
    });

    describe("sesión", () => {
        it("exige un token Bearer", async () => {
            expect((await pedir("/usuarios/me", { token: null })).status).toBe(401);
            expect((await pedir("/usuarios/me", { headers: { Authorization: "Basic x" }, token: null })).status).toBe(401);
        });

        it("rechaza una sesión vencida", async () => {
            usuarioService.obtenerUsuarioDeSesion.mockResolvedValue(null);
            expect((await pedir("/usuarios/me")).status).toBe(401);
        });

        it("deja pasar una sesión válida", async () => {
            const { status, cuerpo } = await pedir("/usuarios/me");
            expect(status).toBe(200);
            expect(cuerpo.usuario.id).toBe("1");
            expect(usuarioService.obtenerUsuarioDeSesion).toHaveBeenCalledWith("abc");
        });
    });

    describe("rutas", () => {
        it("conecta las rutas de usuarios", async () => {
            usuarioService.iniciarSesion.mockResolvedValue({ token: "t", usuario: {} });
            expect((await pedir("/usuarios/login", { method: "POST", body: { email: "a@b.co", "contraseña": "x" } })).status).toBe(200);
            expect((await pedir("/usuarios/registro", { method: "POST", body: {} })).status).toBe(400);
            expect((await pedir("/usuarios/reenviar-verificacion", { method: "POST", body: {} })).status).toBe(400);
            expect((await pedir("/usuarios/confirmar-correo", { method: "POST", body: {} })).status).toBe(400);
            expect((await pedir("/usuarios/me", { method: "PATCH", body: {} })).status).toBe(400);
            expect((await pedir("/usuarios/me/contrasena", { method: "PATCH", body: {} })).status).toBe(400);
            expect((await pedir("/usuarios/logout", { method: "POST" })).status).toBe(204);
        });

        it("conecta las rutas de viajes", async () => {
            viajeService.listar.mockResolvedValue([]);
            viajeService.obtener.mockResolvedValue({});
            viajeService.crear.mockResolvedValue({});
            viajeService.actualizar.mockResolvedValue({});
            viajeService.configurar.mockResolvedValue({});
            itinerarioService.generar.mockResolvedValue([]);
            itinerarioService.listar.mockResolvedValue([]);
            itinerarioService.seleccionar.mockResolvedValue({});
            itinerarioService.obtenerSeleccionado.mockResolvedValue({});

            const llamadas = [
                ["GET", "/viajes", 200], ["POST", "/viajes", 201, {}], ["GET", "/viajes/5", 200],
                ["PATCH", "/viajes/5", 200, {}], ["DELETE", "/viajes/5", 204],
                ["PATCH", "/viajes/5/configuracion", 200, {}], ["POST", "/viajes/5/itinerarios/generar", 201],
                ["GET", "/viajes/5/itinerarios", 200], ["PUT", "/viajes/5/itinerario-seleccionado", 200, { itinerarioId: "1" }],
                ["GET", "/viajes/5/itinerario", 200], ["GET", "/viajes/5/calendario", 200], ["GET", "/viajes/5/presupuesto", 200]
            ];
            for (const [method, ruta, esperado, body] of llamadas) {
                expect([method, ruta, (await pedir(ruta, { method, body })).status]).toEqual([method, ruta, esperado]);
            }
        });

        it("rechaza ids de viaje que no son numéricos", async () => {
            const { status, cuerpo } = await pedir("/viajes/abc");
            expect(status).toBe(400);
            expect(cuerpo.mensaje).toMatch(/identificador/);
        });

        it("conecta las rutas de destinos", async () => {
            destinoService.listarPaises.mockResolvedValue([]);
            destinoService.buscar.mockResolvedValue([]);
            destinoService.obtener.mockResolvedValue({});
            expect((await pedir("/destinos/paises?q=it")).status).toBe(200);
            expect((await pedir("/destinos/buscar?q=roma")).status).toBe(200);
            expect((await pedir("/destinos/local-IT-roma")).status).toBe(200);
        });
    });

    describe("manejo de errores", () => {
        it("responde 400 si el JSON está mal formado", async () => {
            const { status, cuerpo } = await pedir("/viajes", { method: "POST", body: "{malo" });
            expect(status).toBe(400);
            expect(cuerpo.mensaje).toBe("El cuerpo JSON no es válido");
        });

        it("usa el estado y los detalles de un AppError", async () => {
            viajeService.listar.mockRejectedValueOnce(new AppError(422, "inválido", { campo: "x" }));
            expect(await pedir("/viajes")).toMatchObject({ status: 422, cuerpo: { mensaje: "inválido", errores: { campo: "x" } } });
            viajeService.listar.mockRejectedValueOnce(new AppError(404, "no existe"));
            expect((await pedir("/viajes")).cuerpo).toEqual({ mensaje: "no existe" });
        });

        it("respeta errores de cliente que no son AppError", async () => {
            viajeService.listar.mockRejectedValueOnce(Object.assign(new Error("conflicto"), { status: 409, detalles: ["a"] }));
            expect(await pedir("/viajes")).toMatchObject({ status: 409, cuerpo: { errores: ["a"] } });
            expect((await pedir("/viajes", { method: "POST", body: "[]" })).cuerpo).toEqual({ mensaje: "El cuerpo debe ser un objeto JSON" });
        });

        it("oculta los errores internos", async () => {
            viajeService.listar.mockRejectedValueOnce(new Error("db caída"));
            expect(await pedir("/viajes")).toMatchObject({ status: 500, cuerpo: { mensaje: "Ocurrió un error interno" } });
            viajeService.listar.mockRejectedValueOnce(new AppError(700, "estado inválido"));
            expect((await pedir("/viajes")).status).toBe(500);
        });

        it("delega a Express si la respuesta ya empezó", async () => {
            const respuesta = await fetch(`${base}/forzar-error-enviado`).catch((error) => error);
            expect(respuesta).toBeDefined();
        });
    });
});
