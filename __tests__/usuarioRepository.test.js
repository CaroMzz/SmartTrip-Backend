jest.mock("../src/database/pool", () => ({ query: jest.fn(), connect: jest.fn() }));

const pool = require("../src/database/pool");
const repo = require("../repositories/usuarioRepository");
const prioridades = require("../services/prioridades");
const { crearCliente, respuesta } = require("./helpers/baseFalsa");

const filaUsuario = {
    id: 3, nombre: "Ana", correo: "ana@mail.com", contrasena_hash: "h",
    correo_verificado_en: null, transporte_preferido: "tren"
};
const filaPreferencia = {
    minimizar_costo: 50, reducir_distancia: 50, maximizar_turismo: 0,
    minimizar_cambios_alojamiento: 0, priorizar_tren: 0, priorizar_rutas_panoramicas: 0
};
const duplicado = Object.assign(new Error("dup"), { code: "23505" });

beforeEach(() => jest.resetAllMocks());

describe("usuarioRepository", () => {
    describe("buscarPorCorreo / buscarPorId", () => {
        it("mapea el usuario con sus preferencias", async () => {
            pool.query.mockResolvedValue(respuesta([{ ...filaUsuario, ...filaPreferencia }]));
            const usuario = await repo.buscarPorCorreo("ana@mail.com");
            expect(usuario).toMatchObject({ id: "3", transporte_preferido: "tren" });
            expect(usuario.preferencias.prioridades).toMatchObject({ ahorro: 50, distancia: 50 });
            expect(pool.query.mock.calls[0][0]).toContain("WHERE u.correo = $1");
        });

        it("usa las prioridades por defecto si no hay fila de preferencia", async () => {
            pool.query.mockResolvedValue(respuesta([{ ...filaUsuario, transporte_preferido: null, minimizar_costo: null }]));
            const usuario = await repo.buscarPorId("3");
            expect(usuario.transporte_preferido).toBeNull();
            expect(usuario.preferencias).toEqual({ transportePreferido: null, prioridades: { ...prioridades.POR_DEFECTO } });
        });

        it("devuelve null si no existe", async () => {
            pool.query.mockResolvedValue(respuesta([]));
            await expect(repo.buscarPorId("9")).resolves.toBeNull();
        });
    });

    describe("crearUsuario", () => {
        const datos = { nombre: "Ana", correo: "ana@mail.com", contrasena_hash: "h", correo_verificado_en: null };

        it("inserta usuario y preferencia en una transacción", async () => {
            const cliente = crearCliente([
                [/INSERT INTO smarttrip\.usuario/, respuesta([filaUsuario])],
                [/INSERT INTO smarttrip\.preferencia/, respuesta([filaPreferencia])]
            ]);
            pool.connect.mockResolvedValue(cliente);
            const usuario = await repo.crearUsuario({ ...datos, preferencias: { prioridades: { ahorro: 100 } } });
            expect(usuario.id).toBe("3");
            expect(cliente.ejecuto(/COMMIT/)).toBe(true);
            expect(cliente.release).toHaveBeenCalled();
        });

        it("traduce el correo duplicado", async () => {
            pool.connect.mockResolvedValue(crearCliente([[/INSERT INTO smarttrip\.usuario/, duplicado]]));
            await expect(repo.crearUsuario(datos)).rejects.toMatchObject({ codigo: "CORREO_DUPLICADO" });
        });

        it("propaga otros errores", async () => {
            pool.connect.mockResolvedValue(crearCliente([[/INSERT INTO smarttrip\.usuario/, new Error("otro")]]));
            await expect(repo.crearUsuario(datos)).rejects.toThrow("otro");
        });
    });

    describe("guardarUsuario", () => {
        const usuario = { ...filaUsuario, id: "3", preferencias: { prioridades: prioridades.POR_DEFECTO } };

        it("actualiza el usuario y su preferencia existente", async () => {
            const cliente = crearCliente([
                [/UPDATE smarttrip\.usuario/, respuesta([filaUsuario])],
                [/UPDATE smarttrip\.preferencia/, respuesta([filaPreferencia])]
            ]);
            pool.connect.mockResolvedValue(cliente);
            await expect(repo.guardarUsuario(usuario)).resolves.toMatchObject({ id: "3" });
            expect(cliente.ejecuto(/INSERT INTO smarttrip\.preferencia/)).toBe(false);
        });

        it("crea la preferencia si no existía", async () => {
            const cliente = crearCliente([
                [/UPDATE smarttrip\.usuario/, respuesta([filaUsuario])],
                [/INSERT INTO smarttrip\.preferencia/, respuesta([filaPreferencia])]
            ]);
            pool.connect.mockResolvedValue(cliente);
            await repo.guardarUsuario({ ...usuario, transporte_preferido: undefined, preferencias: undefined });
            expect(cliente.ejecuto(/INSERT INTO smarttrip\.preferencia/)).toBe(true);
        });

        it("devuelve null si el usuario no existe", async () => {
            const cliente = crearCliente();
            pool.connect.mockResolvedValue(cliente);
            await expect(repo.guardarUsuario(usuario)).resolves.toBeNull();
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });

        it("traduce el correo duplicado y propaga otros errores", async () => {
            pool.connect.mockResolvedValueOnce(crearCliente([[/UPDATE smarttrip\.usuario/, duplicado]]));
            await expect(repo.guardarUsuario(usuario)).rejects.toMatchObject({ codigo: "CORREO_DUPLICADO" });
            pool.connect.mockResolvedValueOnce(crearCliente([[/UPDATE smarttrip\.usuario/, new Error("otro")]]));
            await expect(repo.guardarUsuario(usuario)).rejects.toThrow("otro");
        });
    });

    describe("confirmarVerificacion", () => {
        it("confirma la cuenta", async () => {
            pool.connect.mockResolvedValue(crearCliente([
                [/UPDATE smarttrip\.verificacion_correo/, respuesta([{ usuario_id: 3 }])],
                [/UPDATE smarttrip\.usuario/, respuesta([{ id: 3, correo: "ana@mail.com" }])]
            ]));
            await expect(repo.confirmarVerificacion("hash")).resolves.toEqual({ id: "3", correo: "ana@mail.com" });
        });

        it("devuelve null si el token no sirve", async () => {
            pool.connect.mockResolvedValue(crearCliente());
            await expect(repo.confirmarVerificacion("hash")).resolves.toBeNull();
        });

        it("devuelve null si el usuario ya no existe", async () => {
            pool.connect.mockResolvedValue(crearCliente([
                [/UPDATE smarttrip\.verificacion_correo/, respuesta([{ usuario_id: 3 }])]
            ]));
            await expect(repo.confirmarVerificacion("hash")).resolves.toBeNull();
        });

        it("hace rollback ante un error", async () => {
            const cliente = crearCliente([[/UPDATE smarttrip\.verificacion_correo/, new Error("falla")]]);
            pool.connect.mockResolvedValue(cliente);
            await expect(repo.confirmarVerificacion("hash")).rejects.toThrow("falla");
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
        });
    });

    describe("verificaciones y sesiones", () => {
        it("guarda y busca verificaciones", async () => {
            pool.query.mockResolvedValueOnce(respuesta([{ id: 1 }]));
            await expect(repo.guardarVerificacion("h", { usuarioId: "3", venceEn: 1, usadoEn: null })).resolves.toBe(true);

            pool.query.mockResolvedValueOnce(respuesta([{ usuario_id: 3, vence_ms: "1000", usado_ms: null }]));
            await expect(repo.buscarVerificacion("h")).resolves.toEqual({ usuarioId: "3", venceEn: 1000, usadoEn: null });

            pool.query.mockResolvedValueOnce(respuesta([{ usuario_id: 3, vence_ms: "1000", usado_ms: "500" }]));
            await expect(repo.buscarVerificacion("h")).resolves.toMatchObject({ usadoEn: 500 });

            pool.query.mockResolvedValueOnce(respuesta([]));
            await expect(repo.buscarVerificacion("h")).resolves.toBeNull();
        });

        it("revoca verificaciones", async () => {
            pool.query.mockResolvedValue(respuesta([]));
            await repo.revocarVerificacionesUsuario("3");
            expect(pool.query.mock.calls[0][1]).toEqual(["3"]);
        });

        it("guarda, busca y elimina sesiones", async () => {
            pool.query.mockResolvedValueOnce(respuesta([]));
            await repo.guardarSesion("h", { usuarioId: "3", venceEn: 10 });

            pool.query.mockResolvedValueOnce(respuesta([{ usuario_id: 3, vence_ms: "10" }]));
            await expect(repo.buscarSesion("h")).resolves.toEqual({ usuarioId: "3", venceEn: 10 });

            pool.query.mockResolvedValueOnce(respuesta([]));
            await expect(repo.buscarSesion("h")).resolves.toBeNull();

            pool.query.mockResolvedValueOnce({ rows: [], rowCount: 1 });
            await expect(repo.eliminarSesion("h")).resolves.toBe(true);
        });

        it("revoca sesiones conservando opcionalmente una", async () => {
            pool.query.mockResolvedValue(respuesta([]));
            await repo.revocarSesionesUsuario("3");
            await repo.revocarSesionesUsuario("3", "h");
            expect(pool.query.mock.calls.map((llamada) => llamada[1])).toEqual([["3", null], ["3", "h"]]);
        });
    });
});
