jest.mock("../src/database/pool", () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock("../services/viajeService");
jest.mock("../services/itinerarioService");
jest.mock("../services/destinoService");

const viajeService = require("../services/viajeService");
const itinerarioService = require("../services/itinerarioService");
const destinoService = require("../services/destinoService");
const viajeController = require("../controllers/viajeController");
const destinoController = require("../controllers/destinoController");

const crearRes = () => {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.end = jest.fn(() => res);
    return res;
};
const req = (extra = {}) => ({ usuario: { id: "1" }, params: { id: "5" }, query: {}, body: {}, ...extra });

beforeEach(() => jest.resetAllMocks());

describe("viajeController", () => {
    const itinerario = {
        geometria: { type: "LineString" }, calendario: [1], ciudades: [2], presupuesto: { total: 3 },
        esEstimacion: true, notas: ["n"]
    };

    it("lista, obtiene y borra viajes", async () => {
        viajeService.listar.mockResolvedValue([]);
        viajeService.obtener.mockResolvedValue({ id: "5" });
        const res = crearRes();
        await viajeController.listar(req(), res);
        expect(res.json).toHaveBeenCalledWith({ viajes: [] });
        await viajeController.obtener(req(), res);
        expect(res.json).toHaveBeenLastCalledWith({ viaje: { id: "5" } });
        await viajeController.borrar(req(), res);
        expect(viajeService.borrar).toHaveBeenCalledWith("1", "5");
        expect(res.status).toHaveBeenCalledWith(204);
    });

    it("crea, actualiza y configura con el cuerpo recibido", async () => {
        const body = { nombre: "Viaje" };
        viajeService.crear.mockResolvedValue({ id: "5" });
        viajeService.actualizar.mockResolvedValue({ id: "5" });
        viajeService.configurar.mockResolvedValue({ id: "5" });
        const res = crearRes();
        await viajeController.crear(req({ body }), res);
        expect(res.status).toHaveBeenCalledWith(201);
        await viajeController.actualizar(req({ body }), res);
        await viajeController.configurar(req({ body }), res);
        expect(viajeService.actualizar).toHaveBeenCalledWith("1", "5", body);
        expect(viajeService.configurar).toHaveBeenCalledWith("1", "5", body);
    });

    it.each([undefined, "texto", []])("rechaza el cuerpo %p con 400", async (body) => {
        await expect(viajeController.crear(req({ body }), crearRes())).rejects.toMatchObject({ status: 400 });
    });

    it("genera, lista y selecciona itinerarios", async () => {
        itinerarioService.generar.mockResolvedValue([1]);
        itinerarioService.listar.mockResolvedValue([2]);
        itinerarioService.seleccionar.mockResolvedValue(itinerario);
        const res = crearRes();
        await viajeController.generarItinerarios(req(), res);
        expect(res.status).toHaveBeenCalledWith(201);
        await viajeController.listarItinerarios(req(), res);
        expect(res.json).toHaveBeenLastCalledWith({ itinerarios: [2] });
        await viajeController.seleccionarItinerario(req({ body: { itinerarioId: "9" } }), res);
        expect(itinerarioService.seleccionar).toHaveBeenCalledWith("1", "5", "9");
    });

    it("devuelve itinerario, calendario y presupuesto del seleccionado", async () => {
        itinerarioService.obtenerSeleccionado.mockResolvedValue(itinerario);
        const res = crearRes();
        await viajeController.obtenerItinerarioSeleccionado(req(), res);
        expect(res.json).toHaveBeenLastCalledWith({ itinerario, geometria: itinerario.geometria });
        await viajeController.obtenerCalendario(req(), res);
        expect(res.json).toHaveBeenLastCalledWith({ calendario: [1], ciudades: [2] });
        await viajeController.obtenerPresupuesto(req(), res);
        expect(res.json).toHaveBeenLastCalledWith({ presupuesto: { total: 3 }, esEstimacion: true, notas: ["n"] });
    });
});

describe("destinoController", () => {
    it("busca ciudades filtrando por países", async () => {
        destinoService.buscar.mockResolvedValue([{ nombre: "Roma" }]);
        const res = crearRes();
        await destinoController.buscar(req({ query: { q: " Ro ", paises: "it, fr,," } }), res);
        expect(destinoService.buscar).toHaveBeenCalledWith("Ro", ["IT", "FR"]);
        await destinoController.buscar(req({ query: { q: "Roma" } }), res);
        expect(destinoService.buscar).toHaveBeenLastCalledWith("Roma", []);
    });

    it("valida la búsqueda y los países", async () => {
        await expect(destinoController.buscar(req({ query: {} }), crearRes())).rejects.toMatchObject({ status: 400 });
        await expect(destinoController.buscar(req({ query: { q: "x".repeat(101) } }), crearRes())).rejects.toMatchObject({ status: 400 });
        await expect(destinoController.buscar(req({ query: { q: "Roma", paises: "ITA" } }), crearRes())).rejects.toMatchObject({ status: 400 });
        const muchos = Array.from({ length: 11 }, () => "IT").join(",");
        await expect(destinoController.buscar(req({ query: { q: "Roma", paises: muchos } }), crearRes())).rejects.toMatchObject({ status: 400 });
    });

    it("lista países", async () => {
        destinoService.listarPaises.mockResolvedValue([]);
        const res = crearRes();
        await destinoController.listarPaises(req({ query: { q: "ita" } }), res);
        expect(res.json).toHaveBeenCalledWith({ resultados: [], fuente: "Catálogo local SmartTrip" });
        await expect(destinoController.listarPaises(req({ query: {} }), crearRes())).rejects.toMatchObject({ status: 400 });
        await expect(destinoController.listarPaises(req({ query: { q: "i" } }), crearRes())).rejects.toMatchObject({ status: 400 });
        await expect(destinoController.listarPaises(req({ query: { q: "x".repeat(101) } }), crearRes())).rejects.toMatchObject({ status: 400 });
    });

    it("obtiene un destino con nombre y país opcionales", async () => {
        destinoService.obtener.mockResolvedValue({ nombre: "Roma" });
        const res = crearRes();
        await destinoController.obtener(req({ params: { id: "x" }, query: { nombre: " Roma ", pais: " Italia " } }), res);
        expect(destinoService.obtener).toHaveBeenCalledWith("x", "Roma", "Italia");
        await destinoController.obtener(req({ params: { id: "x" } }), res);
        expect(destinoService.obtener).toHaveBeenLastCalledWith("x", "", null);
    });
});
