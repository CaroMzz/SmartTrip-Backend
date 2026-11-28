jest.mock("../src/database/pool", () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock("../services/usuarioService");
jest.mock("../services/emailService");
jest.mock("../config", () => ({ imprimirTokensVerificacion: false, devolverTokenVerificacion: false }));

const usuarioService = require("../services/usuarioService");
const emailService = require("../services/emailService");
const config = require("../config");
const controller = require("../controllers/usuarioController");

const crearRes = () => {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.end = jest.fn(() => res);
    return res;
};
const llamar = async (accion, body, extra = {}) => {
    const res = crearRes();
    await controller[accion]({ body, ...extra }, res);
    return { status: res.status.mock.calls[0]?.[0], cuerpo: res.json.mock.calls[0]?.[0], res };
};
const errorCon = (codigo) => Object.assign(new Error(codigo), { codigo });

const CONTRASENA = "una contraseña larga";
const usuario = { id: "1", nombre: "Ana", correo: "ana@mail.com", correo_verificado_en: null };

beforeEach(() => {
    jest.resetAllMocks();
    config.imprimirTokensVerificacion = false;
    config.devolverTokenVerificacion = false;
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "info").mockImplementation(() => {});
});

describe("usuarioController", () => {
    describe("cuerpo JSON", () => {
        it.each([undefined, null, "texto", [1]])("rechaza el cuerpo %p", async (body) => {
            const { status } = await llamar("registrarUsuario", body);
            expect(status).toBe(400);
        });

        it("cada acción valida el cuerpo", async () => {
            for (const accion of ["reenviarVerificacion", "iniciarSesion", "confirmarCorreo", "actualizarPerfil", "cambiarContrasena"]) {
                expect((await llamar(accion, null)).status).toBe(400);
            }
        });
    });

    describe("registrarUsuario", () => {
        const datos = { nombre: " Ana ", email: " ANA@mail.com ", "contraseña": CONTRASENA };

        it("informa todos los errores de validación", async () => {
            const { status, cuerpo } = await llamar("registrarUsuario", { nombre: 1, email: 2, "contraseña": 3 });
            expect(status).toBe(400);
            expect(Object.keys(cuerpo.errores)).toEqual(["nombre", "email", "contraseña"]);
        });

        it("rechaza nombres largos, emails inválidos y contraseñas de más de 72 bytes", async () => {
            const { cuerpo } = await llamar("registrarUsuario", { nombre: "a".repeat(151), email: "a@b", "contraseña": "ñ".repeat(40) });
            expect(cuerpo.errores.nombre).toBeDefined();
            expect(cuerpo.errores.email).toBeDefined();
            expect(cuerpo.errores.contraseña).toMatch(/72 bytes/);
        });

        it.each([
            "a".repeat(316) + "@b.co", "a b@c.de", "@b.co", "a@@b.co", "a@.co", "a@b.", "a@bc"
        ])("rechaza el email %p", async (email) => {
            const { cuerpo } = await llamar("registrarUsuario", { ...datos, email });
            expect(cuerpo.errores.email).toBeDefined();
        });

        it("registra y avisa que se envió el correo", async () => {
            usuarioService.registrarUsuario.mockResolvedValue({ usuario, token: "tok" });
            emailService.enviarVerificacion.mockResolvedValue(true);
            const { status, cuerpo } = await llamar("registrarUsuario", datos);
            expect(status).toBe(201);
            expect(usuarioService.registrarUsuario).toHaveBeenCalledWith("Ana", "ana@mail.com", CONTRASENA);
            expect(cuerpo).toMatchObject({ correoEnviado: true, cuentaVerificada: false, mensaje: expect.stringMatching(/Revisá tu correo/) });
            expect(cuerpo.tokenVerificacion).toBeUndefined();
        });

        it("registra aunque falle el correo e imprime/devuelve el token en desarrollo", async () => {
            config.imprimirTokensVerificacion = true;
            config.devolverTokenVerificacion = true;
            usuarioService.registrarUsuario.mockResolvedValue({ usuario, token: "tok" });
            emailService.enviarVerificacion.mockRejectedValue(new Error("smtp"));
            const { cuerpo } = await llamar("registrarUsuario", datos);
            expect(cuerpo).toMatchObject({ correoEnviado: false, tokenVerificacion: "tok", mensaje: expect.stringMatching(/no está configurado/) });
            expect(console.info).toHaveBeenCalled();
        });

        it("avisa si la cuenta ya quedó verificada", async () => {
            usuarioService.registrarUsuario.mockResolvedValue({ usuario: { ...usuario, correo_verificado_en: new Date() }, token: "tok" });
            emailService.enviarVerificacion.mockResolvedValue(false);
            const { cuerpo } = await llamar("registrarUsuario", datos);
            expect(cuerpo).toMatchObject({ cuentaVerificada: true, mensaje: expect.stringMatching(/ya está activa/) });
        });

        it("responde 409 con correo duplicado y 500 ante otros errores", async () => {
            usuarioService.registrarUsuario.mockRejectedValueOnce(errorCon("CORREO_DUPLICADO"));
            expect((await llamar("registrarUsuario", datos)).status).toBe(409);
            usuarioService.registrarUsuario.mockRejectedValueOnce(new Error("db"));
            expect((await llamar("registrarUsuario", datos)).status).toBe(500);
        });
    });

    describe("reenviarVerificacion", () => {
        it("valida el email", async () => {
            expect((await llamar("reenviarVerificacion", { email: 5 })).status).toBe(400);
            expect((await llamar("reenviarVerificacion", { email: "x".repeat(321) })).status).toBe(400);
            expect((await llamar("reenviarVerificacion", { email: "malo" })).status).toBe(400);
        });

        it("no consulta nada si el correo no está configurado", async () => {
            emailService.estaConfigurado.mockReturnValue(false);
            expect((await llamar("reenviarVerificacion", { email: "ana@mail.com" })).status).toBe(200);
            expect(usuarioService.reenviarVerificacion).not.toHaveBeenCalled();
        });

        it("responde igual si la cuenta no existe", async () => {
            emailService.estaConfigurado.mockReturnValue(true);
            usuarioService.reenviarVerificacion.mockResolvedValue(null);
            expect((await llamar("reenviarVerificacion", { email: "ana@mail.com" })).status).toBe(200);
            expect(emailService.enviarVerificacion).not.toHaveBeenCalled();
        });

        it("reenvía el correo, imprime el token en desarrollo y tolera fallas de envío", async () => {
            emailService.estaConfigurado.mockReturnValue(true);
            usuarioService.reenviarVerificacion.mockResolvedValue({ usuario, token: "tok" });
            emailService.enviarVerificacion.mockResolvedValueOnce(true);
            await llamar("reenviarVerificacion", { email: "ana@mail.com" });
            expect(console.info).not.toHaveBeenCalled();

            config.imprimirTokensVerificacion = true;
            emailService.enviarVerificacion.mockResolvedValueOnce(true);
            await llamar("reenviarVerificacion", { email: "ana@mail.com" });
            expect(console.info).toHaveBeenCalled();

            emailService.enviarVerificacion.mockRejectedValueOnce(new Error("smtp"));
            expect((await llamar("reenviarVerificacion", { email: "ana@mail.com" })).status).toBe(200);
            expect(console.error).toHaveBeenCalled();
        });
    });

    describe("iniciarSesion", () => {
        it("exige email y contraseña", async () => {
            expect((await llamar("iniciarSesion", {})).status).toBe(400);
            expect((await llamar("iniciarSesion", { email: "ana@mail.com" })).status).toBe(400);
        });

        it("devuelve el token de sesión", async () => {
            usuarioService.iniciarSesion.mockResolvedValue({ token: "t", usuario });
            const { status, cuerpo } = await llamar("iniciarSesion", { email: "ANA@mail.com", "contraseña": "x" });
            expect(status).toBe(200);
            expect(cuerpo).toMatchObject({ token: "t", tipo: "Bearer" });
        });

        it.each([["CREDENCIALES_INVALIDAS", 401], ["CORREO_NO_VERIFICADO", 403], ["OTRO", 500]])("traduce %s a %i", async (codigo, esperado) => {
            usuarioService.iniciarSesion.mockRejectedValue(errorCon(codigo));
            expect((await llamar("iniciarSesion", { email: "a@b.co", "contraseña": "x" })).status).toBe(esperado);
        });
    });

    describe("confirmarCorreo", () => {
        const token = "a".repeat(64);

        it("valida el formato del token", async () => {
            expect((await llamar("confirmarCorreo", { token: 1 })).status).toBe(400);
            expect((await llamar("confirmarCorreo", { token: "xyz" })).status).toBe(400);
        });

        it("confirma el correo", async () => {
            usuarioService.confirmarCorreo.mockResolvedValue(usuario);
            expect((await llamar("confirmarCorreo", { token })).status).toBe(200);
        });

        it.each([["TOKEN_INVALIDO", 400], ["OTRO", 500]])("traduce %s a %i", async (codigo, esperado) => {
            usuarioService.confirmarCorreo.mockRejectedValue(errorCon(codigo));
            expect((await llamar("confirmarCorreo", { token })).status).toBe(esperado);
        });
    });

    describe("obtenerPerfil y cerrarSesion", () => {
        it("devuelve el usuario de la sesión", async () => {
            const { status, cuerpo } = await llamar("obtenerPerfil", undefined, { usuario });
            expect(status).toBe(200);
            expect(cuerpo).toEqual({ usuario });
        });

        it("cierra la sesión", async () => {
            const { status, res } = await llamar("cerrarSesion", undefined, { tokenSesion: "t" });
            expect(usuarioService.cerrarSesion).toHaveBeenCalledWith("t");
            expect(status).toBe(204);
            expect(res.end).toHaveBeenCalled();
        });
    });

    describe("actualizarPerfil", () => {
        const sesion = { usuario, tokenSesion: "t" };
        const actualizar = (body) => llamar("actualizarPerfil", body, sesion);

        it("rechaza campos desconocidos y cuerpos vacíos", async () => {
            expect((await actualizar({ rol: "admin" })).cuerpo.errores).toEqual(["rol"]);
            expect((await actualizar({})).status).toBe(400);
        });

        it("valida el correo", async () => {
            expect((await actualizar({ email: 5 })).status).toBe(400);
            expect((await actualizar({ correo: "x".repeat(321) })).status).toBe(400);
            expect((await actualizar({ correo: "malo" })).status).toBe(400);
        });

        it("pide la contraseña actual para cambiar el correo", async () => {
            expect((await actualizar({ email: "nuevo@mail.com" })).status).toBe(400);
            expect((await actualizar({ email: "nuevo@mail.com", contrasenaActual: "" })).status).toBe(400);
        });

        it("valida nombre, transporte y prioridades", async () => {
            expect((await actualizar({ nombre: 1 })).status).toBe(400);
            expect((await actualizar({ nombre: "   " })).status).toBe(400);
            expect((await actualizar({ nombre: "a".repeat(151) })).status).toBe(400);
            expect((await actualizar({ transportePreferido: "barco" })).status).toBe(400);
            expect((await actualizar({ prioridades: { ahorro: 10 } })).status).toBe(400);
        });

        it("actualiza los campos válidos", async () => {
            usuarioService.actualizarPerfil.mockResolvedValue(usuario);
            const { cuerpo } = await actualizar({
                email: "nuevo@mail.com", contrasenaActual: "clave", nombre: " Ana B ", transportePreferido: "tren",
                prioridades: { ahorro: 100 }
            });
            expect(cuerpo.mensaje).toBe("Perfil actualizado");
            expect(usuarioService.actualizarPerfil).toHaveBeenCalledWith("1", expect.objectContaining({
                correo: "nuevo@mail.com", contrasenaActual: "clave", nombre: "Ana B", transportePreferido: "tren"
            }), "t");
        });

        it("acepta reenviar el mismo correo sin otros cambios", async () => {
            usuarioService.actualizarPerfil.mockResolvedValue(usuario);
            await actualizar({ correo: "ANA@mail.com" });
            expect(usuarioService.actualizarPerfil).toHaveBeenCalledWith("1", {}, "t");
        });

        it.each([["CORREO_DUPLICADO", 409], ["CONTRASENA_ACTUAL_INCORRECTA", 401], ["USUARIO_NO_ENCONTRADO", 404]])(
            "traduce %s a %i", async (codigo, esperado) => {
                usuarioService.actualizarPerfil.mockRejectedValue(errorCon(codigo));
                expect((await actualizar({ nombre: "Ana" })).status).toBe(esperado);
            });

        it("propaga otros errores", async () => {
            usuarioService.actualizarPerfil.mockRejectedValue(new Error("db"));
            await expect(actualizar({ nombre: "Ana" })).rejects.toThrow("db");
        });
    });

    describe("cambiarContrasena", () => {
        const sesion = { usuario, tokenSesion: "t" };
        const cambiar = (body) => llamar("cambiarContrasena", body, sesion);

        it("valida los datos", async () => {
            expect((await cambiar({ otra: 1 })).status).toBe(400);
            expect((await cambiar({ contrasenaActual: 1, nuevaContrasena: CONTRASENA })).status).toBe(400);
            expect((await cambiar({ contrasenaActual: "x", nuevaContrasena: 1 })).status).toBe(400);
            expect((await cambiar({ contrasenaActual: "x", nuevaContrasena: "ñ".repeat(40) })).status).toBe(400);
        });

        it("cambia la contraseña", async () => {
            usuarioService.cambiarContrasena.mockResolvedValue();
            expect((await cambiar({ contrasenaActual: "x", nuevaContrasena: CONTRASENA })).status).toBe(200);
            expect(usuarioService.cambiarContrasena).toHaveBeenCalledWith("1", "x", CONTRASENA, "t");
        });

        it.each([["CONTRASENA_ACTUAL_INCORRECTA", 401], ["USUARIO_NO_ENCONTRADO", 404], ["OTRO", 500]])(
            "traduce %s a %i", async (codigo, esperado) => {
                usuarioService.cambiarContrasena.mockRejectedValue(errorCon(codigo));
                expect((await cambiar({ contrasenaActual: "x", nuevaContrasena: CONTRASENA })).status).toBe(esperado);
            });
    });
});
