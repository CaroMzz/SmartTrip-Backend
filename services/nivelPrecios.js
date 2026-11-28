// Nivel de precios de cada país del catálogo, para que un día en Viena no cueste lo mismo que un
// día en Bangkok. Se usa al estimar hospedaje, comida y actividades; el transporte ya depende de
// los kilómetros.
//
// Fuente: Banco Mundial, indicador PA.NUS.PRVT.PLI ("Price level index, households and NPISHs final
// consumption expenditure"), Estados Unidos = 100. Datos de 2025 salvo Emiratos Árabes Unidos (2024)
// y Argentina (2021: es el último dato publicado). Consultado el 28/11/2026.
// https://data.worldbank.org/indicator/PA.NUS.PRVT.PLI
const catalogo = require("./catalogoDestinos");

const INDICE_POR_PAIS = Object.freeze({
    CH: 128.2, US: 100.0, AU: 94.8, GB: 92.4, CA: 90.2, NL: 86.7, AT: 84.8, FR: 82.8, DE: 81.2, IT: 72.9,
    AE: 69.8, JP: 69.0, ES: 68.7, CZ: 67.0, GR: 65.5, PT: 64.9, KR: 61.9, MX: 58.8, PE: 54.0, BR: 46.2,
    AR: 45.3, TR: 45.0, ZA: 43.3, MA: 42.3, CO: 41.1, MY: 33.4, TH: 32.3, ID: 30.7, IN: 22.7, EG: 15.6
});

// Los costos de referencia (ESTIMATED_LODGING_USD y compañía) corresponden a un país de nivel
// promedio del catálogo: un país en el promedio usa × 1, uno el doble de caro × 2.
const valores = Object.values(INDICE_POR_PAIS);
const PROMEDIO = valores.reduce((suma, valor) => suma + valor, 0) / valores.length;

const codigoDe = (ciudad) => ciudad.codigoPais
    || catalogo.buscarCiudad(ciudad.nombre, ciudad.pais)?.codigoPais
    || (ciudad.pais ? catalogo.obtenerPais(ciudad.pais)?.codigo : null)
    || null;

// Multiplicador de costos para una ciudad. Si el país no está en la tabla, se usa × 1.
const multiplicador = (ciudad) => {
    const indice = INDICE_POR_PAIS[codigoDe(ciudad)];
    return indice ? indice / PROMEDIO : 1;
};

module.exports = { INDICE_POR_PAIS, PROMEDIO, multiplicador };
