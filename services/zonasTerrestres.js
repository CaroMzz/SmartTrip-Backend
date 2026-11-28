// Qué transportes se pueden usar en un viaje según si sus ciudades están unidas por tierra.
//
// Cada ciudad pertenece a una "zona": un territorio donde se puede ir de una ciudad a otra
// en auto o en tren. Si todas las ciudades del viaje están en la misma zona, se ofrecen los
// tres transportes; si el viaje mezcla zonas (por ejemplo Tokio y Madrid), solo avión.
//
// Es una lista curada por el equipo para los países del catálogo. Tiene en cuenta mares,
// fronteras cerradas y tramos sin ruta, no la distancia. Para cambiar un caso, editá estas tablas.
const catalogo = require("./catalogoDestinos");

const TODOS = Object.freeze(["tren", "avion", "auto"]);
const SOLO_AVION = Object.freeze(["avion"]);

const ZONA_POR_PAIS = Object.freeze({
    // Europa continental. Reino Unido se une por el Eurotúnel y Turquía por los puentes de Estambul.
    FR: "europa", ES: "europa", PT: "europa", IT: "europa", DE: "europa", AT: "europa",
    CH: "europa", NL: "europa", CZ: "europa", GR: "europa", TR: "europa", GB: "europa",
    // América del Norte. Colombia queda aparte: el Tapón del Darién no tiene ruta.
    US: "norteamerica", CA: "norteamerica", MX: "norteamerica",
    // América del Sur.
    AR: "sudamerica", BR: "sudamerica", PE: "sudamerica", CO: "sudamerica",
    // Sudeste asiático: Bangkok y Kuala Lumpur se unen por ruta y tren (Penang tiene puente).
    TH: "sudeste_asiatico", MY: "sudeste_asiatico",
    // Países separados del resto por mar, desierto o fronteras cerradas.
    IN: "india", AE: "emiratos", EG: "egipto", MA: "marruecos", ZA: "sudafrica",
    JP: "japon", KR: "corea_del_sur", AU: "australia", ID: "indonesia"
});

// Ciudades en una isla distinta del resto de su país. Clave: "código de país|nombre normalizado".
const ZONA_POR_CIUDAD = Object.freeze({
    "GR|fira santorini": "isla_santorini",
    "ID|denpasar bali": "isla_bali",
    "ID|yogyakarta": "isla_java"
});

// Devuelve la zona de una ciudad, o null si no se puede saber (país fuera del catálogo).
const zonaDe = (ciudad, paisesDelViaje = []) => {
    const nombrePais = ciudad.pais || (paisesDelViaje.length === 1 ? paisesDelViaje[0] : null);
    const catalogada = catalogo.buscarCiudad(ciudad.nombre, nombrePais);
    const codigo = catalogada?.codigoPais || (nombrePais ? catalogo.obtenerPais(nombrePais)?.codigo : null);
    if (!codigo) return null;
    const nombre = catalogo.normalizar(catalogada?.nombre || ciudad.nombre);
    return ZONA_POR_CIUDAD[`${codigo}|${nombre}`] || ZONA_POR_PAIS[codigo] || `pais_${codigo}`;
};

// { transportes: [...], aviso: texto o null } para la lista de ciudades de un viaje.
const disponibles = (ciudades = [], paisesDelViaje = []) => {
    const conZona = ciudades
        .map((ciudad) => ({ ciudad, zona: zonaDe(ciudad, paisesDelViaje) }))
        .filter((item) => item.zona !== null);
    const primera = conZona[0];
    const separada = conZona.find((item) => item.zona !== primera?.zona);
    if (!separada) return { transportes: [...TODOS], aviso: null };
    return {
        transportes: [...SOLO_AVION],
        aviso: `${primera.ciudad.nombre} y ${separada.ciudad.nombre} no están unidas por tierra, `
            + "así que este viaje solo se puede hacer en avión."
    };
};

module.exports = { disponibles, zonaDe, ZONA_POR_PAIS, ZONA_POR_CIUDAD };
