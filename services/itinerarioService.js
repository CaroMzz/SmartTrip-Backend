const { randomUUID } = require("node:crypto");
const config = require("../config");
const repository = require("../repositories/viajeRepository");
const AppError = require("./appError");
const routingService = require("./routingService");
const catalogoDestinos = require("./catalogoDestinos");
const prioridadesUsuario = require("./prioridades");
const nivelPrecios = require("./nivelPrecios");
const { TRANSPORTES } = require("./transportes");
const zonasTerrestres = require("./zonasTerrestres");

// Con hasta esta cantidad de ciudades se evalúan todos los órdenes posibles (7! = 5040).
const MAX_CIUDADES_PERMUTACION = 7;

const redondear = (numero, decimales = 2) => {
    const factor = 10 ** decimales;
    return Math.round((numero + Number.EPSILON) * factor) / factor;
};

const distanciaEntre = (a, b) => {
    const radianes = (grados) => grados * Math.PI / 180;
    const lat1 = radianes(a.latitud);
    const lat2 = radianes(b.latitud);
    const deltaLat = lat2 - lat1;
    const deltaLon = radianes(b.longitud - a.longitud);
    const h = Math.sin(deltaLat / 2) ** 2
        + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

// ---------- Generación de órdenes candidatos ----------

const ordenarPorProximidad = (ciudades, inicio) => {
    const restantes = ciudades.filter((_, indice) => indice !== inicio);
    const orden = [ciudades[inicio]];
    while (restantes.length) {
        const actual = orden[orden.length - 1];
        let indiceMasCercano = 0;
        for (let i = 1; i < restantes.length; i++) {
            if (distanciaEntre(actual, restantes[i]) < distanciaEntre(actual, restantes[indiceMasCercano])) {
                indiceMasCercano = i;
            }
        }
        orden.push(restantes.splice(indiceMasCercano, 1)[0]);
    }
    return orden;
};

const longitudRecorrido = (orden) => orden.slice(1)
    .reduce((total, ciudad, i) => total + distanciaEntre(orden[i], ciudad), 0);

// Mejora local 2-opt: invierte tramos mientras eso acorte el recorrido.
const mejorarDosOpt = (orden) => {
    let mejor = orden.slice();
    let mejoro = true;
    while (mejoro) {
        mejoro = false;
        for (let i = 0; i < mejor.length - 1; i++) {
            for (let j = i + 1; j < mejor.length; j++) {
                const candidato = [...mejor.slice(0, i), ...mejor.slice(i, j + 1).reverse(), ...mejor.slice(j + 1)];
                if (longitudRecorrido(candidato) + 1e-9 < longitudRecorrido(mejor)) {
                    mejor = candidato;
                    mejoro = true;
                }
            }
        }
    }
    return mejor;
};

const permutaciones = (lista) => {
    if (lista.length <= 1) return [lista];
    return lista.flatMap((item, indice) =>
        permutaciones([...lista.slice(0, indice), ...lista.slice(indice + 1)]).map((resto) => [item, ...resto]));
};

const ordenesCandidatos = (ciudades) => {
    if (ciudades.length <= MAX_CIUDADES_PERMUTACION) return permutaciones(ciudades);
    const ordenes = [
        ciudades.slice(),
        ciudades.slice().sort((a, b) => (b.puntajeTuristico ?? 50) - (a.puntajeTuristico ?? 50))
    ];
    for (let inicio = 0; inicio < ciudades.length; inicio++) {
        const cercano = ordenarPorProximidad(ciudades, inicio);
        ordenes.push(cercano, mejorarDosOpt(cercano));
    }
    return ordenes;
};

// ---------- Evaluación de un candidato ----------

// Distribuye los días proporcionalmente al peso de cada ciudad, con al menos un día por ciudad.
const repartirDias = (totalDias, ciudades, peso) => {
    const libres = totalDias - ciudades.length;
    const pesos = ciudades.map((ciudad) => Math.max(0.01, peso(ciudad)));
    const sumaPesos = pesos.reduce((suma, item) => suma + item, 0);
    const exactos = pesos.map((item) => libres * item / sumaPesos);
    const dias = exactos.map((item) => 1 + Math.floor(item));
    const faltan = totalDias - dias.reduce((suma, item) => suma + item, 0);
    const restos = exactos.map((item, indice) => ({ indice, resto: item - Math.floor(item) }))
        .sort((a, b) => b.resto - a.resto || a.indice - b.indice);
    for (let i = 0; i < faltan; i++) dias[restos[i].indice]++;
    return dias;
};

// Formas de repartir los días: todas usan los días sugeridos de la ciudad (si el batch los cargó)
// y se diferencian en cuánto pesan el puntaje turístico o el nivel de precios del país.
const REPARTOS = {
    uniforme: () => 1,
    turistico: (ciudad) => (ciudad.puntajeTuristico ?? 50) / 50,
    muy_turistico: (ciudad) => ((ciudad.puntajeTuristico ?? 50) / 50) ** 1.5,
    economico: (ciudad) => 1 / nivelPrecios.multiplicador(ciudad)
};

const pesoDias = (reparto) => (ciudad) => (ciudad.diasSugeridos ?? 1) * REPARTOS[reparto](ciudad);

// Recorre el orden decidiendo dónde se aloja el viajero. Con excursiones, una ciudad cercana
// al alojamiento actual se visita en el día (ida y vuelta) sin cambiar de alojamiento.
const armarTramos = (orden, transporte, conExcursiones) => {
    const ajustes = TRANSPORTES[transporte];
    const tramos = [];
    const alojamientos = [orden[0]];
    let base = orden[0];
    for (let i = 1; i < orden.length; i++) {
        const ciudad = orden[i];
        const distanciaBase = distanciaEntre(base, ciudad);
        const esExcursion = conExcursiones && distanciaBase <= config.radioExcursionKm;
        const distanciaKm = esExcursion ? 2 * distanciaBase : distanciaBase;
        tramos.push({
            origen: base.nombre,
            destino: ciudad.nombre,
            tipo: esExcursion ? "excursion" : "traslado",
            distanciaKm: distanciaKm * ajustes.factor,
            tiempoHoras: distanciaKm * ajustes.factor / ajustes.velocidad
                + ajustes.horasPorTraslado * (esExcursion ? 2 : 1),
            panoramico: catalogoDestinos.esTramoPanoramico(base.nombre, ciudad.nombre),
            aptoTren: distanciaBase <= config.tramoTrenMaxKm
        });
        if (!esExcursion) base = ciudad;
        alojamientos.push(base);
    }
    return { tramos, alojamientos };
};

// Cada día se cobra según el nivel de precios de su país (services/nivelPrecios.js): el hospedaje,
// en la ciudad donde se duerme (con excursiones, la base); la comida y las actividades, en la ciudad
// que se visita. El último día no suma noche de hotel.
const calcularCostos = (viaje, distanciaKm, { orden, dias, alojamientos }) => {
    const tasas = config.costosReferenciales;
    const personas = viaje.cantidadPersonas;
    let hospedaje = 0;
    let porDia = 0;
    orden.forEach((ciudad, i) => {
        const noches = i === orden.length - 1 ? dias[i] - 1 : dias[i];
        hospedaje += noches * personas * tasas.alojamientoPorPersonaNocheUsd * nivelPrecios.multiplicador(alojamientos[i]);
        porDia += dias[i] * personas * nivelPrecios.multiplicador(ciudad);
    });
    const transporte = TRANSPORTES[viaje.transportePreferido].costo(distanciaKm, personas);
    const categorias = {
        hospedaje: redondear(hospedaje),
        alimentacion: redondear(porDia * tasas.comidaPorPersonaDiaUsd),
        transporte: redondear(transporte),
        actividades: redondear(porDia * tasas.actividadesPorPersonaDiaUsd)
    };
    const total = redondear(Object.values(categorias).reduce((suma, item) => suma + item, 0));
    return { categorias, total };
};

// Para cada candidato, las versiones que pasan un día de una ciudad a otra (cada ciudad sigue con al
// menos uno). Con una sola ciudad no hay variantes.
const variantesDeUnDia = (viaje, candidatos) => candidatos.flatMap((candidato) =>
    candidato.orden.flatMap((_, desde) => candidato.orden.map((__, hacia) => {
        if (desde === hacia || candidato.dias[desde] < 2) return null;
        const dias = candidato.dias.slice();
        dias[desde]--;
        dias[hacia]++;
        return evaluarCandidato(viaje, candidato.orden, candidato.conExcursiones, "ajuste", dias);
    })).filter(Boolean));

const porcentaje = (tramos, condicion) => tramos.length
    ? tramos.filter(condicion).length / tramos.length * 100
    : 100;

// `diasFijos` permite evaluar un reparto armado a mano (las variantes de un día, en generar).
const evaluarCandidato = (viaje, orden, conExcursiones, reparto, diasFijos = null) => {
    const { tramos, alojamientos } = armarTramos(orden, viaje.transportePreferido, conExcursiones);
    const dias = diasFijos || repartirDias(viaje.duracionDias, orden, pesoDias(reparto));
    const distanciaKm = tramos.reduce((total, tramo) => total + tramo.distanciaKm, 0);
    return {
        orden, dias, tramos, alojamientos, conExcursiones, reparto,
        clave: [...orden.map((ciudad) => ciudad.nombre), "|", ...dias, "|", ...alojamientos.map((c) => c.nombre)].join(","),
        criterios: {
            costo: calcularCostos(viaje, distanciaKm, { orden, dias, alojamientos }).total,
            distanciaKm,
            tiempoHoras: tramos.reduce((total, tramo) => total + tramo.tiempoHoras, 0),
            puntajeTuristico: orden.reduce((suma, ciudad, i) => suma + (ciudad.puntajeTuristico ?? 50) * dias[i], 0)
                / viaje.duracionDias,
            cambiosAlojamiento: tramos.filter((tramo) => tramo.tipo === "traslado").length,
            aptitudTren: porcentaje(tramos, (tramo) => tramo.aptoTren),
            panoramico: porcentaje(tramos, (tramo) => tramo.panoramico)
        }
    };
};

// ---------- Fórmula P (sección 5.1 del documento de alcance) ----------
// P = wC·C + wD·D + wT·T + wA·A + wH·H + wR·R, con cada criterio expresado de 0 a 100 (más es mejor).
// Los pesos salen de las prioridades del usuario (RF08): "reducir kilómetros" se reparte entre
// distancia (D) y tiempo (T), y "priorizar tren" + "rutas panorámicas" forman el criterio R.

const pesosDesdePrioridades = (p) => ({
    C: p.ahorro, D: p.distancia / 2, T: p.distancia / 2, A: p.atractivos, H: p.alojamiento, R: p.tren + p.panoramicas
});

// El mejor valor de cada criterio a minimizar entre todos los candidatos.
const mejoresValores = (candidatos) => {
    const minimo = (campo) => Math.min(...candidatos.map((candidato) => candidato.criterios[campo]));
    return {
        costo: minimo("costo"),
        distanciaKm: minimo("distanciaKm"),
        tiempoHoras: minimo("tiempoHoras"),
        cambiosAlojamiento: minimo("cambiosAlojamiento")
    };
};

// Puntaje de un criterio a minimizar, en proporción al mejor candidato: el mejor vale 100 y los
// demás bajan según cuánto peores son. Una opción 1% más cara pierde cerca de 1 punto (no 100, como
// pasaría comparando "del peor al mejor"), así las diferencias mínimas no deciden el itinerario.
// El +1 evita dividir por cero cuando el mejor valor es 0 (por ejemplo, ningún cambio de alojamiento).
const proporcional = (valor, mejor) => Math.min(100, 100 * (mejor + 1) / (valor + 1));

// A (puntaje turístico) y R (aptitud para tren y tramos panorámicos) ya están en una escala real
// de 0 a 100, así que se usan tal cual.
const desglose = (criterios, mejores, prioridades) => {
    const pesoR = prioridades.tren + prioridades.panoramicas;
    return {
        C: proporcional(criterios.costo, mejores.costo),
        D: proporcional(criterios.distanciaKm, mejores.distanciaKm),
        T: proporcional(criterios.tiempoHoras, mejores.tiempoHoras),
        A: criterios.puntajeTuristico,
        H: proporcional(criterios.cambiosAlojamiento, mejores.cambiosAlojamiento),
        R: pesoR ? (prioridades.tren * criterios.aptitudTren + prioridades.panoramicas * criterios.panoramico) / pesoR : 0
    };
};

const puntuar = (valores, pesos) =>
    Object.keys(pesos).reduce((total, clave) => total + pesos[clave] * valores[clave], 0) / 100;

// Huella de las métricas: dos recorridos espejados (A→B→C y C→B→A) tienen la misma.
const huella = (candidato) => Object.values(candidato.criterios).map((valor) => Math.round(valor)).join(",")
    + "|" + candidato.orden.map((ciudad, i) => `${ciudad.nombre}:${candidato.dias[i]}`).sort().join(",");

// El primero de la lista según los criterios dados, en orden. Si empatan en todos, gana el más
// barato, después el de menos kilómetros y después el más turístico: así nunca decide el azar.
const primeroSegun = (candidatos, ...criterios) => {
    const orden = [
        ...criterios,
        (c) => c.criterios.costo,
        (c) => c.criterios.distanciaKm,
        (c) => -c.criterios.puntajeTuristico
    ];
    const comparar = (a, b) => {
        for (const valor of orden) {
            const diferencia = valor(a) - valor(b);
            if (Math.abs(diferencia) > 1e-9) return diferencia;
        }
        return 0;
    };
    return candidatos.reduce((mejor, candidato) => (!mejor || comparar(candidato, mejor) < 0 ? candidato : mejor), null);
};

// Las tres opciones que se le ofrecen al usuario, siempre distintas entre sí (dos recorridos
// espejados cuentan como el mismo), para que elija él:
//   1. Según tus prioridades: el mayor puntaje P.
//   2. La más barata de las que quedan.
//   3. La de mayor puntaje turístico de las que quedan.
// Los títulos son honestos: "Más económica" solo si es la más barata de todas; si esa ya salió como
// opción 1, la 2 se llama "Otra opción económica" y la 1 lo dice ("· también la más económica").
// Lo mismo con "Más experiencias". Solo hay menos de 3 si el viaje no tiene 3 opciones distintas.
const elegirAlternativas = (candidatos, puntajeUsuario) => {
    const porPrioridades = (c) => -puntajeUsuario(c);
    const porCosto = (c) => c.criterios.costo;
    const porTurismo = (c) => -c.criterios.puntajeTuristico;
    const masEconomica = huella(primeroSegun(candidatos, porCosto, porPrioridades));
    const masTuristica = huella(primeroSegun(candidatos, porTurismo, porPrioridades));

    const usadas = new Set();
    const elegir = (...criterios) => {
        const candidato = primeroSegun(candidatos.filter((c) => !usadas.has(huella(c))), ...criterios);
        if (candidato) usadas.add(huella(candidato));
        return candidato;
    };
    const opciones = [
        { tipo: "equilibrada", titulo: "Según tus prioridades", candidato: elegir(porPrioridades) },
        { tipo: "mas_ahorro", titulo: "Otra opción económica", candidato: elegir(porCosto, porPrioridades) },
        { tipo: "mas_experiencias", titulo: "Otra opción con más experiencias", candidato: elegir(porTurismo, porPrioridades) }
    ].filter((opcion) => opcion.candidato);

    // Si solo hay una opción pero el viaje tiene más de una ciudad, se ofrece el mismo recorrido en el
    // sentido inverso (empezar por la otra punta), así el usuario siempre tiene al menos dos para elegir.
    const principal = opciones[0].candidato;
    const inverso = opciones.length === 1 && candidatos.find((c) =>
        c.orden.length > 1 && c.orden[0].nombre !== principal.orden[0].nombre);
    if (inverso) opciones.push({ tipo: "sentido_inverso", titulo: "El mismo recorrido en sentido inverso", candidato: inverso });

    for (const opcion of opciones.filter((item) => item.tipo !== "sentido_inverso")) {
        const marca = huella(opcion.candidato);
        if (opcion.tipo === "mas_ahorro" && marca === masEconomica) opcion.titulo = "Más económica";
        if (opcion.tipo === "mas_experiencias" && marca === masTuristica) opcion.titulo = "Más experiencias";
        if (opcion.tipo !== "mas_ahorro" && marca === masEconomica) opcion.titulo += " · también la más económica";
        if (opcion.tipo !== "mas_experiencias" && marca === masTuristica) opcion.titulo += " · también la de más experiencias";
    }
    return opciones;
};

// ---------- Armado de la alternativa final ----------

const fechaDesdeDia = (inicio, desplazamiento) => {
    const fecha = new Date(`${inicio}T00:00:00.000Z`);
    fecha.setUTCDate(fecha.getUTCDate() + desplazamiento);
    return fecha.toISOString().slice(0, 10);
};

const construirCalendario = (viaje, candidato) => {
    const dias = [];
    const estadias = [];
    let diaActual = 0;
    candidato.orden.forEach((ciudad, indiceCiudad) => {
        const alojamiento = candidato.alojamientos[indiceCiudad].nombre;
        const tramo = candidato.tramos[indiceCiudad - 1];
        const inicio = diaActual;
        for (let diaCiudad = 0; diaCiudad < candidato.dias[indiceCiudad]; diaCiudad++) {
            const llegada = diaCiudad === 0 && tramo;
            dias.push({
                numero: diaActual + 1,
                fecha: fechaDesdeDia(viaje.fechaInicio, diaActual),
                ciudad: ciudad.nombre,
                alojamiento,
                tipo: !llegada ? "estadia" : tramo.tipo === "excursion" ? "excursion" : "traslado_y_estadia",
                ...(llegada ? { origen: tramo.origen, destino: ciudad.nombre } : {})
            });
            diaActual++;
        }
        estadias.push({
            // Identificador para pedir la ficha de la ciudad con GET /destinos/:id.
            idExterno: ciudad.idExterno || catalogoDestinos.buscarCiudad(ciudad.nombre, ciudad.pais)?.idExterno || null,
            nombre: ciudad.nombre,
            pais: ciudad.pais,
            latitud: ciudad.latitud,
            longitud: ciudad.longitud,
            puntajeTuristico: ciudad.puntajeTuristico ?? 50,
            alojamientoEn: alojamiento,
            fechaInicio: fechaDesdeDia(viaje.fechaInicio, inicio),
            fechaFin: fechaDesdeDia(viaje.fechaInicio, diaActual - 1),
            dias: candidato.dias[indiceCiudad]
        });
    });
    return { dias, estadias };
};

const formatearUsd = (monto) => `USD ${Math.ceil(monto).toLocaleString("es-AR")}`;

const crearAlternativa = async (viaje, candidato, tipo, titulo, mejores) => {
    const transporte = viaje.transportePreferido;
    // Si el auto es posible lo decide la tabla de zonas (services/zonasTerrestres.js), antes de llegar acá.
    // OpenRouteService solo aporta la distancia y la línea reales; si no responde, si no tiene clave
    // o si el recorrido supera su límite, se usa la aproximación geográfica.
    const rutaReal = transporte === "auto" ? await routingService.obtenerRutaEnAuto(candidato.orden) : null;
    const aproximadoKm = longitudRecorrido(candidato.orden) * TRANSPORTES.auto.factor;
    const usarRutaReal = rutaReal && aproximadoKm > 0;
    const tramos = candidato.tramos.map((tramo) => usarRutaReal ? {
        ...tramo,
        distanciaKm: tramo.distanciaKm * rutaReal.distanciaKm / aproximadoKm,
        tiempoHoras: tramo.distanciaKm / aproximadoKm * rutaReal.duracionHoras
    } : tramo);
    const distanciaKm = tramos.reduce((total, tramo) => total + tramo.distanciaKm, 0);
    const costos = calcularCostos(viaje, distanciaKm, candidato);
    const criterios = {
        ...candidato.criterios,
        costo: costos.total,
        distanciaKm,
        tiempoHoras: tramos.reduce((total, tramo) => total + tramo.tiempoHoras, 0)
    };
    const valores = desglose(criterios, mejores, viaje.prioridades);
    const faltante = redondear(Math.max(0, costos.total - viaje.presupuestoTotal));
    const { dias, estadias } = construirCalendario(viaje, candidato);

    return {
        id: randomUUID(),
        tipo,
        titulo,
        recomendada: false,
        ciudades: estadias,
        tramos: tramos.map((tramo) => ({
            origen: tramo.origen,
            destino: tramo.destino,
            tipo: tramo.tipo,
            transporte,
            distanciaKm: redondear(tramo.distanciaKm, 1),
            tiempoHoras: redondear(tramo.tiempoHoras, 1),
            costoUsd: redondear(distanciaKm ? costos.categorias.transporte * tramo.distanciaKm / distanciaKm : 0),
            panoramico: tramo.panoramico
        })),
        calendario: dias,
        metricas: {
            distanciaTotalKm: redondear(distanciaKm, 1),
            tiempoTrasladosHoras: redondear(criterios.tiempoHoras, 1),
            cantidadTraslados: tramos.length,
            cantidadCiudades: estadias.length,
            cambiosAlojamiento: criterios.cambiosAlojamiento,
            puntajeTuristico: redondear(criterios.puntajeTuristico, 1),
            aptitudTren: Math.round(criterios.aptitudTren),
            tramosPanoramicos: tramos.filter((tramo) => tramo.panoramico).length
        },
        puntaje: redondear(puntuar(valores, pesosDesdePrioridades(viaje.prioridades)), 1),
        desglosePuntaje: Object.fromEntries(Object.entries(valores).map(([clave, valor]) => [clave, redondear(valor, 1)])),
        presupuesto: {
            moneda: "USD",
            categorias: costos.categorias,
            totalEstimado: costos.total,
            presupuestoTotal: viaje.presupuestoTotal,
            restanteEstimado: redondear(viaje.presupuestoTotal - costos.total),
            porcentajeUsado: Math.round(costos.total / viaje.presupuestoTotal * 100),
            // Cuánto habría que sumar al presupuesto para cubrir esta opción (0 si entra).
            faltanteEstimado: faltante,
            dentroDelPresupuesto: faltante === 0
        },
        atribucionMapa: rutaReal
            ? "© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors"
            : "Coordenadas aproximadas del catálogo de destinos",
        metodoRuta: rutaReal ? "openrouteservice" : "aproximacion_geografica",
        geometria: rutaReal?.geometria || {
            type: "LineString",
            coordinates: candidato.orden.map((ciudad) => [ciudad.longitud, ciudad.latitud])
        },
        esEstimacion: true,
        notas: [
            ...(faltante > 0
                ? [`Supera tu presupuesto de ${formatearUsd(viaje.presupuestoTotal)}: le faltan ${formatearUsd(faltante)}.`]
                : []),
            rutaReal
                ? "Para auto, la distancia y el tiempo siguen una ruta vial de OpenRouteService."
                : "La distancia une coordenadas en línea aproximada; no es una ruta de navegación.",
            "Tiempos y costos usan parámetros configurables del backend; no son cotizaciones ni disponibilidad en tiempo real.",
            "Hospedaje, comida y actividades se ajustan al nivel de precios de cada país (Banco Mundial).",
            ...(candidato.conExcursiones && tramos.some((tramo) => tramo.tipo === "excursion")
                ? [`Las ciudades a menos de ${config.radioExcursionKm} km del alojamiento se visitan como excursión de día.`]
                : [])
        ]
    };
};

const generar = async (usuarioId, viajeId) => {
    const viaje = await repository.buscarPorUsuario(viajeId, usuarioId);
    if (!viaje) throw new AppError(404, "No se encontró el viaje");
    if (!viaje.presupuestoTotal || !viaje.transportePreferido) {
        throw new AppError(409, "Completá el presupuesto y el transporte antes de generar alternativas");
    }
    const { transportes: posibles, aviso } = zonasTerrestres.disponibles(viaje.ciudades, viaje.paises);
    if (!posibles.includes(viaje.transportePreferido)) throw new AppError(422, aviso);
    if ((viaje.moneda || "USD") !== "USD") {
        throw new AppError(422, "Las estimaciones actuales están disponibles solo en USD");
    }
    if (viaje.duracionDias < viaje.ciudades.length) {
        throw new AppError(422, "La duración debe permitir al menos un día por ciudad obligatoria");
    }
    const sinCoordenadas = viaje.ciudades.filter((ciudad) => ciudad.latitud === null || ciudad.longitud === null);
    if (sinCoordenadas.length) {
        throw new AppError(422, "Faltan coordenadas para generar el recorrido", {
            ciudades: sinCoordenadas.map((ciudad) => ciudad.nombre)
        });
    }
    // Las prioridades que no aplican con el transporte del viaje (por ejemplo, "tren sobre avión"
    // viajando en avión) se ignoran y su porcentaje se reparte entre las demás.
    const { prioridades: aplicables, ignoradas } = prioridadesUsuario.segunTransporte(
        viaje.prioridades || prioridadesUsuario.POR_DEFECTO, viaje.transportePreferido
    );
    viaje.prioridades = aplicables;
    const etiquetaTransporte = TRANSPORTES[viaje.transportePreferido].etiqueta.toLowerCase();
    const notasPrioridades = ignoradas.map((clave) =>
        `Como el viaje es en ${etiquetaTransporte}, no se tuvo en cuenta "${prioridadesUsuario.ETIQUETAS[clave]}".`);

    const estrategias = TRANSPORTES[viaje.transportePreferido].excursiones ? [false, true] : [false];
    const candidatos = [];
    for (const orden of ordenesCandidatos(viaje.ciudades)) {
        for (const conExcursiones of estrategias) {
            for (const reparto of Object.keys(REPARTOS)) {
                candidatos.push(evaluarCandidato(viaje, orden, conExcursiones, reparto));
            }
        }
    }
    // Un viaje chico (por ejemplo, dos ciudades en avión) puede tener menos de tres opciones distintas.
    // Para que el usuario tenga para elegir, se suman variantes que pasan un día de una ciudad a otra.
    if (new Set(candidatos.map(huella)).size < 3) candidatos.push(...variantesDeUnDia(viaje, candidatos));

    // Presupuesto: si alguna opción entra, se descartan las que se pasan. Si ninguna entra, se muestran
    // igual y cada una informa cuánto le falta al presupuesto (presupuesto.faltanteEstimado).
    const dentroDelPresupuesto = candidatos.filter((candidato) => candidato.criterios.costo <= viaje.presupuestoTotal);
    const elegibles = dentroDelPresupuesto.length ? dentroDelPresupuesto : candidatos;

    const mejores = mejoresValores(elegibles);
    const pesosUsuario = pesosDesdePrioridades(viaje.prioridades);
    const puntajeUsuario = (candidato) => puntuar(desglose(candidato.criterios, mejores, viaje.prioridades), pesosUsuario);

    const alternativas = [];
    for (const { candidato, tipo, titulo } of elegirAlternativas(elegibles, puntajeUsuario)) {
        const alternativa = await crearAlternativa(viaje, candidato, tipo, titulo, mejores);
        alternativa.notas.push(...notasPrioridades);
        alternativas.push(alternativa);
    }
    // La recomendada es la que sigue las prioridades del usuario, que siempre va primera.
    alternativas[0].recomendada = true;

    const guardado = await repository.guardarItinerarios(viajeId, usuarioId, alternativas);
    if (!guardado) throw new AppError(404, "No se encontró el viaje");
    return guardado.itinerarios;
};

const listar = async (usuarioId, viajeId) => {
    const viaje = await repository.buscarPorUsuario(viajeId, usuarioId);
    if (!viaje) throw new AppError(404, "No se encontró el viaje");
    return viaje.itinerarios || [];
};

const seleccionar = async (usuarioId, viajeId, itinerarioId) => {
    if (typeof itinerarioId !== "string" || !/^\d{1,18}$/.test(itinerarioId)) {
        throw new AppError(400, "Indicá un identificador de itinerario válido");
    }
    const actualizado = await repository.seleccionarItinerario(viajeId, usuarioId, itinerarioId);
    if (!actualizado) throw new AppError(404, "No se encontró el viaje o el itinerario");
    return actualizado.itinerarios.find((item) => item.id === itinerarioId);
};

const obtenerSeleccionado = async (usuarioId, viajeId) => {
    const viaje = await repository.buscarPorUsuario(viajeId, usuarioId);
    if (!viaje) throw new AppError(404, "No se encontró el viaje");
    if (!viaje.itinerarioSeleccionadoId) throw new AppError(409, "Primero elegí una alternativa de itinerario");
    return viaje.itinerarios.find((item) => item.id === viaje.itinerarioSeleccionadoId);
};

module.exports = { generar, listar, seleccionar, obtenerSeleccionado };
