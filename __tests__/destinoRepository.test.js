jest.mock("../src/database/pool", () => ({ query: jest.fn(), connect: jest.fn() }));

const pool = require("../src/database/pool");
const repo = require("../repositories/destinoRepository");
const { crearCliente, respuesta } = require("./helpers/baseFalsa");

const reglasBase = [
    [/INSERT INTO smarttrip\.pais/, respuesta([{ id: 7 }])],
    [/INSERT INTO smarttrip\.destino/, respuesta([{ id: 70 }])]
];

describe("destinoRepository", () => {
    describe("obtenerPaisId", () => {
        it("guarda el país del catálogo y devuelve su id junto con los datos", async () => {
            const cliente = crearCliente(reglasBase);
            const pais = await repo.obtenerPaisId(cliente, "Italia");
            expect(pais).toEqual(expect.objectContaining({ id: 7, codigo: "IT", nombre: "Italia" }));
            expect(cliente.consultas[0].params).toEqual(["IT", "Italia"]);
        });

        it("rechaza con 422 un país que no está en el catálogo", async () => {
            await expect(repo.obtenerPaisId(crearCliente(), "Narnia")).rejects.toMatchObject({ status: 422 });
        });
    });

    describe("obtenerDestinoId", () => {
        it("usa el idExterno si existe y null si no", async () => {
            const cliente = crearCliente(reglasBase);
            await repo.obtenerDestinoId(cliente, { nombre: " Roma ", idExterno: "local-IT-roma", latitud: 1, longitud: 2 }, { id: 7 });
            await repo.obtenerDestinoId(cliente, { nombre: "Roma", latitud: 1, longitud: 2 }, { id: 7 });
            expect(cliente.consultas[0].params).toEqual([7, "Roma", "local-IT-roma", 1, 2]);
            expect(cliente.consultas[1].params[2]).toBeNull();
        });
    });

    describe("guardarFicha", () => {
        const ciudad = { nombre: "Roma", pais: "Italia", latitud: 41.9, longitud: 12.5 };
        const ficha = {
            descripcion: "Capital", fotografiaUrl: "f.jpg", diasSugeridos: 3, puntajeTuristico: 90, proveedor: "Wikidata",
            puntos: [{ nombre: "Coliseo", tipo: "monumento", descripcion: "d", fotografiaUrl: null, idExterno: "Q10285" }]
        };

        it("guarda la ficha y los puntos en una transacción", async () => {
            const cliente = crearCliente(reglasBase);
            pool.connect.mockResolvedValue(cliente);
            await expect(repo.guardarFicha(ciudad, ficha)).resolves.toBe(70);
            expect(cliente.ejecuto(/COMMIT/)).toBe(true);
            expect(cliente.ejecuto(/INSERT INTO smarttrip\.punto_interes/)).toBe(true);
            expect(cliente.off).toHaveBeenCalledWith("error", expect.any(Function));
            expect(cliente.release).toHaveBeenCalledWith(false);
        });

        it("hace rollback si falla una consulta", async () => {
            const cliente = crearCliente([...reglasBase, [/UPDATE smarttrip\.destino/, new Error("falla")]]);
            pool.connect.mockResolvedValue(cliente);
            await expect(repo.guardarFicha(ciudad, ficha)).rejects.toThrow("falla");
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(true);
            expect(cliente.release).toHaveBeenCalledWith(false);
        });

        it("ignora un error del rollback", async () => {
            const cliente = crearCliente([...reglasBase, [/UPDATE smarttrip\.destino/, new Error("falla")], [/ROLLBACK/, new Error("sin conexión")]]);
            pool.connect.mockResolvedValue(cliente);
            await expect(repo.guardarFicha(ciudad, ficha)).rejects.toThrow("falla");
        });

        it("si se corta la conexión no hace rollback y descarta el cliente", async () => {
            const cliente = crearCliente(reglasBase);
            cliente.query.mockImplementation(async (sql) => {
                cliente.consultas.push({ sql });
                if (/BEGIN/.test(sql)) {
                    cliente.on.mock.calls[0][1](new Error("conexión perdida"));
                    throw new Error("conexión perdida");
                }
                return respuesta([]);
            });
            pool.connect.mockResolvedValue(cliente);
            await expect(repo.guardarFicha(ciudad, ficha)).rejects.toThrow("conexión perdida");
            expect(cliente.ejecuto(/ROLLBACK/)).toBe(false);
            expect(cliente.release).toHaveBeenCalledWith(true);
        });
    });

    describe("obtenerFicha", () => {
        it("devuelve null si la ciudad no tiene ficha", async () => {
            pool.query.mockResolvedValueOnce(respuesta([]));
            await expect(repo.obtenerFicha("Roma", "IT")).resolves.toBeNull();
        });

        it("arma la ficha con sus puntos de interés", async () => {
            pool.query
                .mockResolvedValueOnce(respuesta([{
                    id: 1, descripcion: "d", fotografia_url: "f", dias_sugeridos: 2,
                    puntaje_turistico: 80, proveedor: "Wikidata", actualizado_fuente_en: "2026-01-01"
                }]))
                .mockResolvedValueOnce(respuesta([
                    { nombre: "Coliseo", tipo: "t", descripcion: "x", fotografia_url: null, identificador_externo: "Q1" },
                    { nombre: "Otro", tipo: "t", descripcion: null, fotografia_url: null, identificador_externo: null }
                ]));
            const ficha = await repo.obtenerFicha("Roma", "IT");
            expect(ficha).toMatchObject({ descripcion: "d", fotografiaUrl: "f", diasSugeridos: 2, puntajeTuristico: 80 });
            expect(ficha.puntos[0].urlFuente).toBe("https://www.wikidata.org/wiki/Q1");
            expect(ficha.puntos[1].urlFuente).toBeNull();
        });
    });

    describe("ejecuciones del batch", () => {
        it("inicia y finaliza una ejecución", async () => {
            pool.query.mockResolvedValueOnce(respuesta([{ id: 5 }])).mockResolvedValueOnce(respuesta([]));
            await expect(repo.iniciarEjecucion()).resolves.toBe(5);
            await repo.finalizarEjecucion(5, "completado", 10, null);
            expect(pool.query).toHaveBeenLastCalledWith(expect.stringContaining("UPDATE smarttrip.ejecucion_batch"), [5, "completado", 10, null]);
        });
    });
});
