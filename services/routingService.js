const config = require("../config");

const consultarRutaEnAuto = async (ciudades) => {
    if (!Array.isArray(ciudades) || ciudades.length < 2) {
        return { estado: "no_disponible", ruta: null };
    }
    if (!config.openRouteServiceApiKey) {
        return { estado: "no_verificable", ruta: null };
    }

    const url = "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson";
    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                Authorization: config.openRouteServiceApiKey,
                "Content-Type": "application/json",
                Accept: "application/geo+json"
            },
            body: JSON.stringify({
                coordinates: ciudades.map((ciudad) => [ciudad.longitud, ciudad.latitud]),
                instructions: false
            }),
            signal: AbortSignal.timeout(12000)
        });

        if (!response.ok) {
            const datosError = await response.json().catch(() => ({}));
            const codigo = datosError.error?.code;
            if (codigo === 2009 || codigo === 2010) {
                return { estado: "no_disponible", ruta: null };
            }
            console.warn(`OpenRouteService respondió HTTP ${response.status}`);
            return { estado: "no_verificable", ruta: null };
        }

        const datos = await response.json();
        const feature = datos.features?.[0];
        const resumen = feature?.properties?.summary;
        const coordenadas = feature?.geometry?.coordinates;
        if (!resumen || !Array.isArray(coordenadas) || coordenadas.length < 2) {
            return { estado: "no_verificable", ruta: null };
        }

        return {
            estado: "disponible",
            ruta: {
                fuente: "OpenRouteService",
                distanciaKm: resumen.distance / 1000,
                duracionHoras: resumen.duration / 3600,
                geometria: { type: "LineString", coordinates: coordenadas }
            }
        };
    } catch (error) {
        console.warn("No se pudo verificar la ruta de auto con OpenRouteService:", error.message);
        return { estado: "no_verificable", ruta: null };
    }
};

// Versión simple: solo la ruta, o null si no se pudo obtener.
const obtenerRutaEnAuto = async (ciudades) => (await consultarRutaEnAuto(ciudades)).ruta;

module.exports = { consultarRutaEnAuto, obtenerRutaEnAuto };
