const wikipedia = require("../services/wikipediaService");

const pagina = (datos) => ({ ok: true, json: async () => ({ query: { pages: [datos] } }) });

beforeEach(() => {
    global.fetch = jest.fn();
});

describe("wikipediaService.obtenerResumenCiudad", () => {
    it("devuelve el artículo en español con imagen e id de Wikidata", async () => {
        fetch.mockResolvedValueOnce(pagina({
            title: "Roma", extract: "Capital de Italia", original: { source: "roma.jpg" },
            pageprops: { wikibase_item: "Q220" }, fullurl: "https://es.wikipedia.org/wiki/Roma"
        }));
        await expect(wikipedia.obtenerResumenCiudad("Roma", "Italia")).resolves.toEqual({
            titulo: "Roma", descripcion: "Capital de Italia", fotografiaUrl: "roma.jpg", wikiDataId: "Q220",
            urlFuente: "https://es.wikipedia.org/wiki/Roma", fuente: "Wikipedia (es)"
        });
        expect(fetch.mock.calls[0][0].searchParams.get("gsrsearch")).toBe("Roma Italia");
    });

    it("pasa al inglés si en español hay una desambiguación", async () => {
        fetch
            .mockResolvedValueOnce(pagina({ title: "Roma", extract: "x", pageprops: { disambiguation: "" } }))
            .mockResolvedValueOnce(pagina({ title: "Rome", extract: "Capital", fullurl: "u" }));
        const resumen = await wikipedia.obtenerResumenCiudad("Roma");
        expect(resumen).toMatchObject({ fuente: "Wikipedia (en)", fotografiaUrl: null, wikiDataId: null });
        expect(fetch.mock.calls[0][0].searchParams.get("gsrsearch")).toBe("Roma");
    });

    it("devuelve null si ningún idioma tiene artículo", async () => {
        fetch
            .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
            .mockResolvedValueOnce(pagina({ title: "x" }));
        await expect(wikipedia.obtenerResumenCiudad("Nada")).resolves.toBeNull();
    });

    it("falla si Wikipedia responde un error", async () => {
        fetch.mockResolvedValueOnce({ ok: false, status: 502 });
        await expect(wikipedia.obtenerResumenCiudad("Roma")).rejects.toThrow("HTTP 502");
    });
});
