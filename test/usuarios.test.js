require("./preparar");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const repository = require("../repositories/usuarioRepository");
const usuarioService = require("../services/usuarioService");
const usuarioController = require("../controllers/usuarioController");

// ---------- Base de datos de mentira, en memoria ----------
// Reemplaza las funciones del repositorio para que las pruebas no usen Supabase.
let usuarios, verificaciones, sesiones, siguienteId;
const copia = (valor) => (valor ? structuredClone(valor) : null);

beforeEach(() => {
    usuarios = new Map();
    verificaciones = new Map();
    sesiones = new Map();
    siguienteId = 1;
});

Object.assign(repository, {
    crearUsuario: async (datos) => {
        if ([...usuarios.values()].some((usuario) => usuario.correo === datos.correo)) {
            const error = new Error("Ya existe una cuenta con ese correo");
            error.codigo = "CORREO_DUPLICADO";
            throw error;
        }
        const usuario = {
            id: String(siguienteId++),
            nombre: datos.nombre,
            correo: datos.correo,
            contrasena_hash: datos.contrasena_hash,
            correo_verificado_en: datos.correo_verificado_en,
            transporte_preferido: null,
            preferencias: datos.preferencias
        };
        usuarios.set(usuario.id, usuario);
        return copia(usuario);
    },
    buscarPorCorreo: async (correo) => copia([...usuarios.values()].find((usuario) => usuario.correo === correo)),
    buscarPorId: async (id) => copia(usuarios.get(id)),
    guardarUsuario: async (usuario) => { usuarios.set(usuario.id, copia(usuario)); return copia(usuario); },
    guardarVerificacion: async (hash, registro) => { verificaciones.set(hash, copia(registro)); return true; },
    buscarVerificacion: async (hash) => copia(verificaciones.get(hash)),
    // Igual que la base real: marca el token como usado y confirma la cuenta en un solo paso.
    confirmarVerificacion: async (hash) => {
        const registro = verificaciones.get(hash);
        const usuario = registro && usuarios.get(registro.usuarioId);
        if (!usuario || registro.usadoEn || registro.venceEn <= Date.now()) return null;
        registro.usadoEn = Date.now();
        usuario.correo_verificado_en ||= new Date().toISOString();
        return { id: usuario.id, correo: usuario.correo };
    },
    revocarVerificacionesUsuario: async (usuarioId) => {
        for (const registro of verificaciones.values()) {
            if (registro.usuarioId === usuarioId && !registro.usadoEn) registro.usadoEn = Date.now();
        }
    },
    guardarSesion: async (hash, sesion) => { sesiones.set(hash, copia(sesion)); },
    buscarSesion: async (hash) => copia(sesiones.get(hash)),
    eliminarSesion: async (hash) => sesiones.delete(hash),
    revocarSesionesUsuario: async (usuarioId, conservarHash) => {
        for (const [hash, sesion] of sesiones) {
            if (sesion.usuarioId === usuarioId && hash !== conservarHash) sesiones.delete(hash);
        }
    }
});

// Imita el objeto `res` de Express y guarda lo que el controlador respondió.
const respuestaFalsa = () => ({
    statusCode: 200,
    body: undefined,
    status(codigo) { this.statusCode = codigo; return this; },
    json(cuerpo) { this.body = cuerpo; return this; }
});

const CONTRASENA = "una frase larga de ejemplo";

// ---------- Validaciones del registro ----------

test("el registro rechaza contraseñas de menos de 15 caracteres", async () => {
    const res = respuestaFalsa();
    await usuarioController.registrarUsuario({ body: { nombre: "Ana", email: "ana@example.com", "contraseña": "corta" } }, res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.errores["contraseña"]);
});

test("el registro rechaza un email inválido", async () => {
    const res = respuestaFalsa();
    await usuarioController.registrarUsuario({ body: { nombre: "Ana", email: "esto-no-es-un-email", "contraseña": CONTRASENA } }, res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.errores.email);
});

test("el registro rechaza contraseñas de más de 72 bytes (límite de bcrypt)", async () => {
    const res = respuestaFalsa();
    await usuarioController.registrarUsuario({ body: { nombre: "Ana", email: "ana@example.com", "contraseña": "ñ".repeat(40) } }, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.errores["contraseña"], /72 bytes/);
});

test("no se puede registrar dos veces el mismo correo", async () => {
    const datos = { nombre: "Ana", email: "ana@example.com", "contraseña": CONTRASENA };
    await usuarioController.registrarUsuario({ body: datos }, respuestaFalsa());
    const res = respuestaFalsa();
    await usuarioController.registrarUsuario({ body: { ...datos, email: "ANA@example.com" } }, res);
    assert.equal(res.statusCode, 409);
});

// ---------- Confirmación de correo ----------

test("una cuenta nueva queda sin verificar hasta confirmar el correo", async () => {
    const res = respuestaFalsa();
    await usuarioController.registrarUsuario({ body: { nombre: "Ana", email: "ana@example.com", "contraseña": CONTRASENA } }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.cuentaVerificada, false);
});

test("no se puede iniciar sesión sin confirmar el correo", async () => {
    await usuarioService.registrarUsuario("Ana", "ana@example.com", CONTRASENA);
    await assert.rejects(
        usuarioService.iniciarSesion("ana@example.com", CONTRASENA),
        { codigo: "CORREO_NO_VERIFICADO" }
    );
});

test("después de confirmar el correo se puede iniciar sesión", async () => {
    const { token } = await usuarioService.registrarUsuario("Ana", "ana@example.com", CONTRASENA);
    await usuarioService.confirmarCorreo(token);
    const sesion = await usuarioService.iniciarSesion("ana@example.com", CONTRASENA);
    assert.match(sesion.token, /^[a-f0-9]{64}$/);
    assert.equal(sesion.usuario.correo, "ana@example.com");
});

test("el token de confirmación solo sirve una vez", async () => {
    const { token } = await usuarioService.registrarUsuario("Ana", "ana@example.com", CONTRASENA);
    await usuarioService.confirmarCorreo(token);
    await assert.rejects(usuarioService.confirmarCorreo(token), { codigo: "TOKEN_INVALIDO" });
});

test("la base guarda el token de confirmación cifrado, no el original", async () => {
    const { token } = await usuarioService.registrarUsuario("Ana", "ana@example.com", CONTRASENA);
    assert.equal(verificaciones.has(token), false);
    assert.equal(verificaciones.size, 1);
});

// ---------- Inicio de sesión ----------

test("el login rechaza una contraseña incorrecta", async () => {
    const { token } = await usuarioService.registrarUsuario("Ana", "ana@example.com", CONTRASENA);
    await usuarioService.confirmarCorreo(token);
    await assert.rejects(
        usuarioService.iniciarSesion("ana@example.com", "otra frase que no es la correcta"),
        { codigo: "CREDENCIALES_INVALIDAS" }
    );
});

test("después de cerrar sesión, el token deja de valer", async () => {
    const { token } = await usuarioService.registrarUsuario("Ana", "ana@example.com", CONTRASENA);
    await usuarioService.confirmarCorreo(token);
    const sesion = await usuarioService.iniciarSesion("ana@example.com", CONTRASENA);
    assert.ok(await usuarioService.obtenerUsuarioDeSesion(sesion.token));
    await usuarioService.cerrarSesion(sesion.token);
    assert.equal(await usuarioService.obtenerUsuarioDeSesion(sesion.token), null);
});
