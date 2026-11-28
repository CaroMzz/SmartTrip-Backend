const prioridades = require("../services/prioridades");
const transportes = require("../services/transportes");
const zonas = require("../services/zonasTerrestres");
const catalogo = require("../services/catalogoDestinos");

describe("prioridades", () => {
    it.each([
        [null, "Las prioridades deben ser un objeto con porcentajes"],
        [[1], "Las prioridades deben ser un objeto con porcentajes"],
        [{ ahorro: 100, lujo: 0 }, "Prioridades no reconocidas: lujo"],
        [{ ahorro: 50.5, atractivos: 49.5 }, 'La prioridad "ahorro" debe ser un entero entre 0 y 100'],
        [{ ahorro: -10, atractivos: 110 }, 'La prioridad "ahorro" debe ser un entero entre 0 y 100'],
        [{ ahorro: 50 }, "Las prioridades deben sumar 100 (suman 50)"]
    ])("rechaza %p", (datos, error) => {
        expect(prioridades.validar(datos)).toEqual({ error });
    });

    it("completa con 0 las claves omitidas", () => {
        expect(prioridades.validar({ ahorro: 60, atractivos: 40 }).prioridades).toEqual(prioridades.POR_DEFECTO);
    });

    it("convierte filas de la base y usa 0 en columnas vacías", () => {
        expect(prioridades.desdeFila(null)).toEqual(prioridades.POR_DEFECTO);
        expect(prioridades.desdeFila({ minimizar_costo: "100" })).toEqual({
            ahorro: 100, distancia: 0, atractivos: 0, alojamiento: 0, tren: 0, panoramicas: 0
        });
    });

    it("arma parámetros en el orden de las columnas", () => {
        expect(prioridades.comoParametros(undefined)).toEqual([60, 0, 40, 0, 0, 0]);
        expect(prioridades.comoParametros({ ahorro: 10 })).toEqual([10, 0, 40, 0, 0, 0]);
    });

    it("ofrece las etiquetas de cada criterio y con qué transportes aplica", () => {
        const opciones = prioridades.opciones();
        expect(opciones).toHaveLength(6);
        expect(opciones.find((o) => o.clave === "tren").aplicaCon).toEqual(["tren"]);
        expect(opciones.find((o) => o.clave === "panoramicas").aplicaCon).toEqual(["tren", "auto"]);
        expect(opciones.find((o) => o.clave === "ahorro").aplicaCon).toBeNull();
    });

    it("deja las prioridades como están si todas aplican con el transporte", () => {
        const datos = { ahorro: 50, distancia: 0, atractivos: 0, alojamiento: 0, tren: 25, panoramicas: 25 };
        expect(prioridades.segunTransporte(datos, "tren")).toEqual({ prioridades: datos, ignoradas: [] });
    });

    it("reparte entre las demás el peso de las que no aplican", () => {
        const datos = { ahorro: 60, distancia: 0, atractivos: 20, alojamiento: 0, tren: 20, panoramicas: 0 };
        expect(prioridades.segunTransporte(datos, "avion")).toEqual({
            prioridades: { ahorro: 75, distancia: 0, atractivos: 25, alojamiento: 0, tren: 0, panoramicas: 0 },
            ignoradas: ["tren"]
        });
    });

    it("usa las prioridades por defecto si todo el peso estaba en las que no aplican", () => {
        const datos = { ahorro: 0, distancia: 0, atractivos: 0, alojamiento: 0, tren: 50, panoramicas: 50 };
        expect(prioridades.segunTransporte(datos, "avion")).toEqual({
            prioridades: prioridades.POR_DEFECTO,
            ignoradas: ["tren", "panoramicas"]
        });
    });
});

describe("transportes", () => {
    it("calcula el costo de cada medio", () => {
        expect(transportes.TRANSPORTES.tren.costo(100, 2)).toBeCloseTo(28);
        expect(transportes.TRANSPORTES.avion.costo(100, 2)).toBeCloseTo(36);
        expect(transportes.TRANSPORTES.auto.costo(100, 2)).toBeCloseTo(18);
    });

    it("valida el tipo y arma el mensaje de error", () => {
        expect(transportes.esValido("tren")).toBe(true);
        expect(transportes.esValido("barco")).toBe(false);
        expect(transportes.MENSAJE_INVALIDO).toBe("El transporte debe ser tren, avion o auto");
    });
});

describe("catalogoDestinos (casos borde)", () => {
    it("sin consulta lista todas las ciudades", () => {
        expect(catalogo.buscarCiudades()).toHaveLength(catalogo.ciudades.length);
    });

    it("reconoce el país por su código de tres letras", () => {
        expect(catalogo.buscarCiudad("Roma", "ITA")).toMatchObject({ nombre: "Roma" });
    });

    it("con una sola coincidencia la devuelve aunque el país no coincida", () => {
        expect(catalogo.buscarCiudad("Roma", "Francia")).toMatchObject({ nombre: "Roma", pais: "Italia" });
    });

    it("con varias coincidencias y país distinto no elige ninguna", () => {
        expect(catalogo.buscarCiudad("Ciudad", "Japon")).toBeNull();
    });
});

describe("zonasTerrestres", () => {
    it("ofrece los tres transportes si no hay ciudades", () => {
        expect(zonas.disponibles()).toEqual({ transportes: ["tren", "avion", "auto"], aviso: null });
    });

    it("solo ofrece avión si las ciudades no están unidas por tierra", () => {
        const resultado = zonas.disponibles([{ nombre: "Tokio", pais: "Japon" }, { nombre: "Madrid", pais: "Espana" }]);
        expect(resultado.transportes).toEqual(["avion"]);
        expect(resultado.aviso).toMatch(/^Tokio y Madrid no están unidas por tierra/);
    });

    it("usa el único país del viaje si la ciudad no trae país", () => {
        expect(zonas.zonaDe({ nombre: "Pueblo" }, ["Japon"])).toBe("japon");
        expect(zonas.zonaDe({ nombre: "Pueblo" }, ["Japon", "Italia"])).toBeNull();
        expect(zonas.zonaDe({ nombre: "Fira (Santorini)" })).toBe("isla_santorini");
    });

    it("un país sin zona asignada forma su propia zona", () => {
        let zonaDe;
        jest.isolateModules(() => {
            jest.doMock("../services/catalogoDestinos", () => ({
                buscarCiudad: () => null,
                obtenerPais: () => ({ codigo: "XX" }),
                normalizar: (texto) => texto.toLowerCase()
            }));
            ({ zonaDe } = require("../services/zonasTerrestres"));
        });
        expect(zonaDe({ nombre: "Nueva", pais: "Pais nuevo" })).toBe("pais_XX");
    });
});
