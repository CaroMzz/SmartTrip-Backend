// Prioridades del usuario (RF08). Cada clave es un porcentaje entero y la suma debe dar 100.
// La columna indica dónde se guarda en smarttrip.preferencia.
const CRITERIOS = Object.freeze({
    ahorro: "minimizar_costo",
    distancia: "reducir_distancia",
    atractivos: "maximizar_turismo",
    alojamiento: "minimizar_cambios_alojamiento",
    tren: "priorizar_tren",
    panoramicas: "priorizar_rutas_panoramicas"
});

const CLAVES = Object.freeze(Object.keys(CRITERIOS));

// Textos que muestra la interfaz para cada criterio (GET /opciones).
const ETIQUETAS = Object.freeze({
    ahorro: "Minimizar costos",
    distancia: "Reducir kilómetros recorridos",
    atractivos: "Maximizar lugares turísticos",
    alojamiento: "Minimizar cambios de alojamiento",
    tren: "Priorizar tren sobre avión",
    panoramicas: "Priorizar rutas panorámicas"
});

// Prioridades que solo tienen sentido con ciertos transportes. El itinerario usa un único
// transporte para todo el viaje: "tren sobre avión" solo aplica si se viaja en tren, y las rutas
// panorámicas no aplican en avión. Las que no figuran acá aplican siempre.
const SOLO_CON = Object.freeze({
    tren: Object.freeze(["tren"]),
    panoramicas: Object.freeze(["tren", "auto"])
});

const aplica = (clave, transporte) => !SOLO_CON[clave] || SOLO_CON[clave].includes(transporte);

// aplicaCon: null si aplica con cualquier transporte; si no, la lista de transportes con los que aplica.
const opciones = () => CLAVES.map((clave) => ({ clave, etiqueta: ETIQUETAS[clave], aplicaCon: SOLO_CON[clave] || null }));

const POR_DEFECTO = Object.freeze({ ahorro: 60, distancia: 0, atractivos: 40, alojamiento: 0, tren: 0, panoramicas: 0 });

// Deja en 0 las prioridades que no aplican con el transporte del viaje y reparte su porcentaje entre
// las demás en proporción, para que sigan sumando 100. Si todo el peso estaba en prioridades que no
// aplican, se usan las prioridades por defecto. Devuelve también las claves que se ignoraron.
const segunTransporte = (prioridades, transporte) => {
    const ignoradas = CLAVES.filter((clave) => !aplica(clave, transporte) && prioridades[clave] > 0);
    if (!ignoradas.length) return { prioridades: { ...prioridades }, ignoradas };
    const restantes = CLAVES.filter((clave) => aplica(clave, transporte));
    const suma = restantes.reduce((total, clave) => total + prioridades[clave], 0);
    const base = suma > 0 ? prioridades : POR_DEFECTO;
    const sumaBase = suma > 0 ? suma : 100;
    const ajustadas = Object.fromEntries(CLAVES.map((clave) => [
        clave,
        restantes.includes(clave) ? base[clave] * 100 / sumaBase : 0
    ]));
    return { prioridades: ajustadas, ignoradas };
};

// Acepta el formato completo o el anterior { ahorro, atractivos }: las claves omitidas valen 0.
const validar = (datos) => {
    if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
        return { error: "Las prioridades deben ser un objeto con porcentajes" };
    }
    const desconocidas = Object.keys(datos).filter((clave) => !CLAVES.includes(clave));
    if (desconocidas.length) return { error: `Prioridades no reconocidas: ${desconocidas.join(", ")}` };

    const prioridades = {};
    for (const clave of CLAVES) {
        const valor = datos[clave] ?? 0;
        if (!Number.isInteger(valor) || valor < 0 || valor > 100) {
            return { error: `La prioridad "${clave}" debe ser un entero entre 0 y 100` };
        }
        prioridades[clave] = valor;
    }
    const suma = CLAVES.reduce((total, clave) => total + prioridades[clave], 0);
    if (suma !== 100) return { error: `Las prioridades deben sumar 100 (suman ${suma})` };
    return { prioridades };
};

// Convierte una fila de smarttrip.preferencia (o null) al objeto de prioridades.
const desdeFila = (fila) => {
    if (!fila) return { ...POR_DEFECTO };
    return Object.fromEntries(CLAVES.map((clave) => [clave, Number(fila[CRITERIOS[clave]] ?? 0)]));
};

// Valores en el orden de COLUMNAS, para usar como parámetros de INSERT/UPDATE.
const COLUMNAS = Object.freeze(CLAVES.map((clave) => CRITERIOS[clave]));
const comoParametros = (prioridades) => CLAVES.map((clave) => prioridades?.[clave] ?? POR_DEFECTO[clave]);

module.exports = {
    CLAVES, COLUMNAS, POR_DEFECTO, ETIQUETAS, validar, desdeFila, comoParametros, opciones, aplica, segunTransporte
};
