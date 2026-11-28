const pool = require("../src/database/pool");
const catalogo = require("../services/catalogoDestinos");
const AppError = require("../services/appError");

const prioridades = require("../services/prioridades");
const { obtenerPaisId, obtenerDestinoId } = require("./destinoRepository");

const obtenerTransporteId = async (cliente, tipo) => {
    if (!tipo) return null;
    const resultado = await cliente.query(
        "SELECT id FROM smarttrip.transporte WHERE tipo = $1 AND activo = true",
        [tipo]
    );
    if (!resultado.rowCount) throw new AppError(422, `El transporte "${tipo}" no está disponible en la base de datos`);
    return resultado.rows[0].id;
};

const persistirPaisesYDestinos = async (cliente, viaje) => {
    const paises = new Map();
    for (const nombre of viaje.paises || []) {
        const pais = await obtenerPaisId(cliente, nombre);
        paises.set(pais.codigo, pais);
    }
    const destinos = [];
    for (let indice = 0; indice < viaje.ciudades.length; indice++) {
        const ciudad = viaje.ciudades[indice];
        const nombrePais = ciudad.pais || (paises.size === 1 ? [...paises.values()][0].nombre : null);
        const paisCatalogo = nombrePais ? catalogo.obtenerPais(nombrePais) : null;
        if (!paisCatalogo) {
            throw new AppError(422, `No pude asociar "${ciudad.nombre}" con un país del catálogo. Seleccioná el país correspondiente.`);
        }
        let pais = paises.get(paisCatalogo.codigo);
        if (!pais) {
            pais = await obtenerPaisId(cliente, paisCatalogo.nombre);
            paises.set(pais.codigo, pais);
        }
        const destinoId = await obtenerDestinoId(cliente, ciudad, pais);
        destinos.push({ id: destinoId, ciudad: { ...ciudad, pais: pais.nombre }, pais, orden: indice + 1 });
    }

    // Una sola inserción por tabla: cada consulta a Supabase suma una ida y vuelta de red (RNF02).
    const idsPaises = [...paises.values()].map((pais) => pais.id);
    await cliente.query(`
        INSERT INTO smarttrip.viaje_pais ("FK_viaje_id", "FK_pais_id")
        SELECT $1, unnest($2::bigint[])
        ON CONFLICT ("FK_viaje_id", "FK_pais_id") DO NOTHING
    `, [viaje.id, idsPaises]);
    await cliente.query(`
        INSERT INTO smarttrip.viaje_destino ("FK_viaje_id", "FK_destino_id", "FK_pais_id", orden)
        SELECT $1, d.destino, d.pais, d.orden
        FROM unnest($2::bigint[], $3::bigint[], $4::smallint[]) AS d(destino, pais, orden)
        ON CONFLICT ("FK_viaje_id", "FK_destino_id") DO UPDATE SET orden = EXCLUDED.orden
    `, [viaje.id, destinos.map((destino) => destino.id), destinos.map((destino) => destino.pais.id),
        destinos.map((destino) => destino.orden)]);
    return destinos;
};

const guardarPreferenciasViaje = async (cliente, viaje) => {
    await cliente.query("DELETE FROM smarttrip.preferencia WHERE \"FK_viaje_id\" = $1", [viaje.id]);
    await cliente.query(`
        INSERT INTO smarttrip.preferencia ("FK_viaje_id", ${prioridades.COLUMNAS.join(", ")})
        VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, [viaje.id, ...prioridades.comoParametros(viaje.prioridades)]);
};

const armarItinerario = async (cliente, fila) => {
    const id = String(fila.id);
    const [ciudades, tramos, calendario, costo, criterios, notas] = await Promise.all([
        cliente.query(`
            SELECT d.id, d.nombre, d.identificador_externo, d.latitud, d.longitud,
                   d.puntaje_turistico, p.nombre AS pais, e.alojamiento_en,
                   da.nombre AS alojamiento, e.fecha_inicio, e.fecha_fin
            FROM smarttrip.itinerario_destino it
            JOIN smarttrip.destino d ON d.id = it."FK_destino_id"
            JOIN smarttrip.pais p ON p.id = d."FK_pais_id"
            LEFT JOIN smarttrip.calendario c ON c."FK_itinerario_id" = it."FK_itinerario_id"
            LEFT JOIN smarttrip.estadia e ON e."FK_calendario_id" = c.id AND e.orden = it.orden
            LEFT JOIN smarttrip.destino da ON da.id = e."FK_destino_alojamiento_id"
            WHERE it."FK_itinerario_id" = $1 ORDER BY it.orden
        `, [id]),
        cliente.query(`
            SELECT o.nombre AS origen, po.nombre AS pais_origen, d.nombre AS destino,
                   pd.nombre AS pais_destino, t.tipo AS transporte, tr.tipo,
                   tr.distancia_km, tr.tiempo_minutos, tr.costo_usd, tr.panoramico
            FROM smarttrip.tramo tr
            JOIN smarttrip.destino o ON o.id = tr."FK_destino_origen_id"
            JOIN smarttrip.pais po ON po.id = o."FK_pais_id"
            JOIN smarttrip.destino d ON d.id = tr."FK_destino_fin_id"
            JOIN smarttrip.pais pd ON pd.id = d."FK_pais_id"
            JOIN smarttrip.transporte t ON t.id = tr."FK_transporte_id"
            WHERE tr."FK_itinerario_id" = $1 ORDER BY tr.orden
        `, [id]),
        cliente.query(`
            SELECT cd.numero, cd.fecha, cd.tipo, d.nombre AS ciudad, p.nombre AS pais,
                   da.nombre AS alojamiento, dor.nombre AS origen, dfin.nombre AS destino
            FROM smarttrip.calendario c
            JOIN smarttrip.calendario_dia cd ON cd."FK_calendario_id" = c.id
            JOIN smarttrip.destino d ON d.id = cd."FK_destino_id"
            JOIN smarttrip.pais p ON p.id = d."FK_pais_id"
            LEFT JOIN smarttrip.destino da ON da.id = cd."FK_destino_alojamiento_id"
            LEFT JOIN smarttrip.destino dor ON dor.id = cd."FK_destino_origen_id"
            LEFT JOIN smarttrip.destino dfin ON dfin.id = cd."FK_destino_fin_id"
            WHERE c."FK_itinerario_id" = $1 ORDER BY cd.numero
        `, [id]),
        cliente.query(`
            SELECT transporte_usd, hospedaje_usd, alimentacion_usd, atracciones_usd, total_usd
            FROM smarttrip.costo WHERE "FK_itinerario_id" = $1 LIMIT 1
        `, [id]),
        cliente.query(`SELECT criterio, puntaje FROM smarttrip.criterio_itinerario WHERE "FK_itinerario_id" = $1`, [id]),
        cliente.query(`SELECT texto FROM smarttrip.nota_itinerario WHERE "FK_itinerario_id" = $1 ORDER BY orden`, [id])
    ]);

    const costos = costo.rows[0] || {};
    const total = Number(costos.total_usd || 0);
    const presupuestoTotal = fila.presupuesto_total_usd === null ? null : Number(fila.presupuesto_total_usd);
    const distanciaTotal = Number(fila.distancia_total_km || 0);
    const tiempoMinutos = Number(fila.tiempo_total_minutos || 0);
    const estadias = ciudades.rows.map((ciudad) => ({
        // Identificador para pedir la ficha con GET /destinos/:id; si la base no lo tiene, sale del catálogo.
        idExterno: ciudad.identificador_externo || catalogo.buscarCiudad(ciudad.nombre, ciudad.pais)?.idExterno || null,
        nombre: ciudad.nombre,
        pais: ciudad.pais,
        latitud: ciudad.latitud === null ? null : Number(ciudad.latitud),
        longitud: ciudad.longitud === null ? null : Number(ciudad.longitud),
        puntajeTuristico: ciudad.puntaje_turistico === null ? 50 : Number(ciudad.puntaje_turistico),
        alojamientoEn: ciudad.alojamiento_en || ciudad.alojamiento || ciudad.nombre,
        fechaInicio: ciudad.fecha_inicio?.toISOString?.().slice(0, 10) || String(ciudad.fecha_inicio || "").slice(0, 10),
        fechaFin: ciudad.fecha_fin?.toISOString?.().slice(0, 10) || String(ciudad.fecha_fin || "").slice(0, 10),
        dias: ciudad.fecha_inicio && ciudad.fecha_fin
            ? Math.round((new Date(ciudad.fecha_fin).getTime() - new Date(ciudad.fecha_inicio).getTime()) / 86400000) + 1
            : 0
    }));
    return {
        id,
        tipo: fila.tipo || "equilibrada",
        titulo: fila.nombre,
        recomendada: Boolean(fila.recomendada),
        ciudades: estadias,
        tramos: tramos.rows.map((tramo) => ({
            origen: tramo.origen,
            destino: tramo.destino,
            tipo: tramo.tipo || "traslado",
            transporte: tramo.transporte,
            distanciaKm: Number(tramo.distancia_km),
            tiempoHoras: Number(tramo.tiempo_minutos) / 60,
            costoUsd: Number(tramo.costo_usd),
            panoramico: Boolean(tramo.panoramico)
        })),
        calendario: calendario.rows.map((dia) => ({
            numero: Number(dia.numero),
            fecha: dia.fecha?.toISOString?.().slice(0, 10) || String(dia.fecha).slice(0, 10),
            ciudad: dia.ciudad,
            alojamiento: dia.alojamiento || dia.ciudad,
            tipo: dia.tipo,
            ...(dia.origen ? { origen: dia.origen, destino: dia.destino } : {})
        })),
        metricas: {
            distanciaTotalKm: distanciaTotal,
            tiempoTrasladosHoras: tiempoMinutos / 60,
            cantidadTraslados: Number(fila.cantidad_traslados || tramos.rowCount),
            cantidadCiudades: Number(fila.cantidad_ciudades || ciudades.rowCount),
            cambiosAlojamiento: Number(fila.cambios_alojamiento),
            puntajeTuristico: Number(fila.puntaje_turistico || 0),
            aptitudTren: Number(fila.aptitud_tren || 0),
            tramosPanoramicos: Number(fila.tramos_panoramicos || 0)
        },
        puntaje: Number(fila.puntaje || 0),
        desglosePuntaje: Object.fromEntries(criterios.rows.map((item) => [item.criterio, Number(item.puntaje)])),
        presupuesto: {
            moneda: "USD",
            categorias: {
                transporte: Number(costos.transporte_usd || 0),
                hospedaje: Number(costos.hospedaje_usd || 0),
                alimentacion: Number(costos.alimentacion_usd || 0),
                actividades: Number(costos.atracciones_usd || 0)
            },
            totalEstimado: total,
            presupuestoTotal,
            restanteEstimado: Number(fila.presupuesto_restante_usd || 0),
            porcentajeUsado: Number(fila.porcentaje_usado || 0),
            // No se guardan aparte: salen del restante (negativo cuando la opción supera el presupuesto).
            faltanteEstimado: Math.max(0, -Number(fila.presupuesto_restante_usd || 0)),
            dentroDelPresupuesto: Number(fila.presupuesto_restante_usd || 0) >= 0
        },
        atribucionMapa: fila.atribucion_mapa,
        metodoRuta: fila.metodo_ruta,
        geometria: fila.geometria_geojson || {
            type: "LineString",
            coordinates: ciudades.rows.map((ciudad) => [Number(ciudad.longitud), Number(ciudad.latitud)])
        },
        esEstimacion: Boolean(fila.es_estimacion),
        notas: notas.rows.map((nota) => nota.texto)
    };
};

const armarViaje = async (cliente, id, usuarioId) => {
    const cabecera = await cliente.query(`
        SELECT v.*, t.tipo AS transporte_tipo, to_jsonb(pu) AS preferencia_perfil,
               to_jsonb(pv) AS preferencia_viaje,
               (SELECT i.id FROM smarttrip.itinerario i
                WHERE i."FK_viaje_id" = v.id AND i.seleccionado = true LIMIT 1) AS itinerario_seleccionado_id
        FROM smarttrip.viaje v
        LEFT JOIN smarttrip.transporte t ON t.id = v."FK_transporte_id"
        LEFT JOIN smarttrip.preferencia pu ON pu."FK_usuario_id" = v."FK_usuario_id" AND pu."FK_viaje_id" IS NULL
        LEFT JOIN smarttrip.preferencia pv ON pv."FK_viaje_id" = v.id
        WHERE v.id = $1 AND v."FK_usuario_id" = $2
    `, [id, usuarioId]);
    const fila = cabecera.rows[0];
    if (!fila) return null;

    const [paises, destinos, itinerarios] = await Promise.all([
        cliente.query(`
            SELECT p.nombre, p.codigo_iso FROM smarttrip.viaje_pais vp
            JOIN smarttrip.pais p ON p.id = vp."FK_pais_id"
            WHERE vp."FK_viaje_id" = $1 ORDER BY p.nombre
        `, [id]),
        cliente.query(`
            SELECT d.id, d.nombre, d.identificador_externo, d.latitud, d.longitud, d."FK_pais_id",
                   p.nombre AS pais, d.proveedor, d.puntaje_turistico, d.dias_sugeridos
            FROM smarttrip.viaje_destino vd
            JOIN smarttrip.destino d ON d.id = vd."FK_destino_id"
            JOIN smarttrip.pais p ON p.id = vd."FK_pais_id"
            WHERE vd."FK_viaje_id" = $1 ORDER BY vd.orden
        `, [id]),
        cliente.query(`
            SELECT * FROM smarttrip.itinerario
            WHERE "FK_viaje_id" = $1 ORDER BY generacion, id
        `, [id])
    ]);

    const preferenciasViaje = prioridades.desdeFila(fila.preferencia_viaje || fila.preferencia_perfil);
    const alternativas = await Promise.all(itinerarios.rows.map((item) => armarItinerario(cliente, item)));
    const seleccionado = itinerarios.rows.find((item) => String(item.id) === String(fila.itinerario_seleccionado_id));

    return {
        id: String(fila.id),
        usuarioId: String(fila.FK_usuario_id),
        nombre: fila.nombre,
        paises: paises.rows.map((pais) => pais.nombre),
        paisesDetalle: paises.rows.map((pais) => ({ nombre: pais.nombre, codigo: pais.codigo_iso })),
        ciudades: destinos.rows.map((destino, indice) => ({
            idExterno: destino.identificador_externo,
            nombre: destino.nombre,
            pais: destino.pais,
            latitud: destino.latitud === null ? null : Number(destino.latitud),
            longitud: destino.longitud === null ? null : Number(destino.longitud),
            // Cargados por el batch geográfico; null si la ciudad todavía no se procesó.
            puntajeTuristico: destino.puntaje_turistico === null ? null : Number(destino.puntaje_turistico),
            diasSugeridos: destino.dias_sugeridos === null ? null : Number(destino.dias_sugeridos),
            orden: indice
        })),
        fechaInicio: fila.fecha_inicio.toISOString ? fila.fecha_inicio.toISOString().slice(0, 10) : String(fila.fecha_inicio).slice(0, 10),
        duracionDias: Number(fila.cantidad_dias),
        cantidadPersonas: Number(fila.cantidad_personas),
        presupuestoTotal: fila.presupuesto_usd === null ? null : Number(fila.presupuesto_usd),
        moneda: "USD",
        transportePreferido: fila.transporte_tipo || null,
        prioridades: preferenciasViaje,
        estado: fila.estado || (seleccionado ? "itinerario_seleccionado" : (alternativas.length ? "alternativas_generadas" : "borrador")),
        itinerarios: alternativas,
        itinerarioSeleccionadoId: seleccionado ? String(seleccionado.id) : null,
        creadoEn: fila.creado_en.toISOString ? fila.creado_en.toISOString() : fila.creado_en,
        actualizadoEn: fila.actualizado_en.toISOString ? fila.actualizado_en.toISOString() : fila.actualizado_en
    };
};

const crear = async (viaje) => {
    const cliente = await pool.connect();
    try {
        await cliente.query("BEGIN");
        const transporteId = await obtenerTransporteId(cliente, viaje.transportePreferido);
        const resultado = await cliente.query(`
            INSERT INTO smarttrip.viaje (
                "FK_usuario_id", "FK_transporte_id", nombre, fecha_inicio, cantidad_dias,
                presupuesto_usd, cantidad_personas, estado
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id
        `, [viaje.usuarioId, transporteId, viaje.nombre, viaje.fechaInicio, viaje.duracionDias,
            viaje.presupuestoTotal ?? null, viaje.cantidadPersonas, viaje.estado || "borrador"]);
        viaje.id = String(resultado.rows[0].id);
        await persistirPaisesYDestinos(cliente, viaje);
        await guardarPreferenciasViaje(cliente, viaje);
        const guardado = await armarViaje(cliente, viaje.id, viaje.usuarioId);
        await cliente.query("COMMIT");
        return guardado;
    } catch (error) {
        await cliente.query("ROLLBACK");
        throw error;
    } finally {
        cliente.release();
    }
};

const listarPorUsuario = async (usuarioId) => {
    const ids = await pool.query(`
        SELECT id FROM smarttrip.viaje WHERE "FK_usuario_id" = $1 ORDER BY actualizado_en DESC
    `, [usuarioId]);
    return Promise.all(ids.rows.map((fila) => armarViaje(pool, fila.id, usuarioId)));
};

const buscarPorUsuario = (id, usuarioId) => armarViaje(pool, id, usuarioId);

// Guarda los datos editados del viaje. Solo reescribe países y ciudades, preferencias o transporte
// cuando cambian (cambios.ruta / preferencias / transporte); renombrar un viaje pasó de unas 40
// consultas a 8. Editar siempre invalida las alternativas generadas (DEF-29, RNF02).
const CAMBIA_TODO = Object.freeze({ ruta: true, preferencias: true, transporte: true });

const guardar = async (viaje, cambios = CAMBIA_TODO) => {
    const cliente = await pool.connect();
    try {
        await cliente.query("BEGIN");
        const transporteId = cambios.transporte ? await obtenerTransporteId(cliente, viaje.transportePreferido) : null;
        const actualizado = await cliente.query(`
            UPDATE smarttrip.viaje SET
                "FK_transporte_id" = CASE WHEN $10::boolean THEN $3 ELSE "FK_transporte_id" END,
                nombre = $4, fecha_inicio = $5, cantidad_dias = $6,
                presupuesto_usd = $7, cantidad_personas = $8, estado = $9, actualizado_en = now()
            WHERE id = $1 AND "FK_usuario_id" = $2
            RETURNING id
        `, [viaje.id, viaje.usuarioId, transporteId, viaje.nombre, viaje.fechaInicio, viaje.duracionDias,
            viaje.presupuestoTotal ?? null, viaje.cantidadPersonas, viaje.estado || "borrador", Boolean(cambios.transporte)]);
        if (!actualizado.rowCount) {
            await cliente.query("ROLLBACK");
            return null;
        }
        await cliente.query("DELETE FROM smarttrip.itinerario WHERE \"FK_viaje_id\" = $1", [viaje.id]);
        if (cambios.ruta) {
            await cliente.query("DELETE FROM smarttrip.viaje_destino WHERE \"FK_viaje_id\" = $1", [viaje.id]);
            await cliente.query("DELETE FROM smarttrip.viaje_pais WHERE \"FK_viaje_id\" = $1", [viaje.id]);
            await persistirPaisesYDestinos(cliente, viaje);
        }
        if (cambios.preferencias) await guardarPreferenciasViaje(cliente, viaje);
        const guardado = await armarViaje(cliente, viaje.id, viaje.usuarioId);
        await cliente.query("COMMIT");
        return guardado;
    } catch (error) {
        await cliente.query("ROLLBACK");
        throw error;
    } finally {
        cliente.release();
    }
};

const eliminar = async (id, usuarioId) => {
    const resultado = await pool.query(
        'DELETE FROM smarttrip.viaje WHERE id = $1 AND "FK_usuario_id" = $2', [id, usuarioId]
    );
    return resultado.rowCount > 0;
};

const guardarItinerarios = async (id, usuarioId, itinerarios) => {
    const cliente = await pool.connect();
    try {
        await cliente.query("BEGIN");
        const viaje = await armarViaje(cliente, id, usuarioId);
        if (!viaje) {
            await cliente.query("ROLLBACK");
            return null;
        }
        const transporteId = await obtenerTransporteId(cliente, viaje.transportePreferido);
        const destinoIds = new Map();
        const destinos = await cliente.query(`
            SELECT d.id, d.nombre, p.nombre AS pais
            FROM smarttrip.viaje_destino vd
            JOIN smarttrip.destino d ON d.id = vd."FK_destino_id"
            JOIN smarttrip.pais p ON p.id = vd."FK_pais_id"
            WHERE vd."FK_viaje_id" = $1
        `, [id]);
        for (const destino of destinos.rows) {
            destinoIds.set(`${catalogo.normalizar(destino.nombre)}|${catalogo.normalizar(destino.pais)}`, destino.id);
        }
        await cliente.query("DELETE FROM smarttrip.itinerario WHERE \"FK_viaje_id\" = $1", [id]);

        for (let indice = 0; indice < itinerarios.length; indice++) {
            const alternativa = itinerarios[indice];
            const nombre = String(alternativa.titulo || alternativa.tipo || `Alternativa ${indice + 1}`).slice(0, 120);
            const destinosRuta = alternativa.ciudades || [];
            const metricas = alternativa.metricas || {};
            const presupuesto = alternativa.presupuesto || {};
            const fila = await cliente.query(`
                INSERT INTO smarttrip.itinerario (
                    "FK_viaje_id", generacion, nombre, puntaje, puntaje_turistico,
                    cambios_alojamiento, seleccionado, tipo, recomendada,
                    distancia_total_km, tiempo_total_minutos, cantidad_traslados,
                    cantidad_ciudades, aptitud_tren, tramos_panoramicos,
                    presupuesto_total_usd, presupuesto_restante_usd, porcentaje_usado,
                    geometria_geojson, metodo_ruta, atribucion_mapa, es_estimacion
                ) VALUES ($1, 1, $2, $3, $4, $5, false, $6, $7, $8, $9, $10,
                    $11, $12, $13, $14, $15, $16, $17::jsonb, $18, $19, $20)
                RETURNING id
            `, [id, nombre, alternativa.puntaje ?? null, alternativa.metricas?.puntajeTuristico ?? null,
                metricas.cambiosAlojamiento ?? Math.max(0, destinosRuta.length - 1),
                alternativa.tipo || "equilibrada", Boolean(alternativa.recomendada),
                metricas.distanciaTotalKm ?? 0, Math.round((metricas.tiempoTrasladosHoras || 0) * 60),
                metricas.cantidadTraslados ?? Math.max(0, destinosRuta.length - 1),
                metricas.cantidadCiudades ?? destinosRuta.length, metricas.aptitudTren ?? 0,
                metricas.tramosPanoramicos ?? 0, presupuesto.presupuestoTotal ?? null,
                presupuesto.restanteEstimado ?? null, presupuesto.porcentajeUsado ?? null,
                JSON.stringify(alternativa.geometria || null), alternativa.metodoRuta || null,
                alternativa.atribucionMapa || null, alternativa.esEstimacion !== false]);
            const itinerarioId = String(fila.rows[0].id);

            for (let orden = 0; orden < destinosRuta.length; orden++) {
                const destino = destinosRuta[orden];
                const clave = `${catalogo.normalizar(destino.nombre)}|${catalogo.normalizar(destino.pais)}`;
                const destinoId = destinoIds.get(clave);
                if (!destinoId) throw new AppError(500, `No se encontró el destino persistido "${destino.nombre}"`);
                await cliente.query(`
                    INSERT INTO smarttrip.itinerario_destino ("FK_itinerario_id", "FK_destino_id", orden)
                    VALUES ($1, $2, $3)
                `, [itinerarioId, destinoId, orden + 1]);
            }

            const inicio = destinosRuta[0]?.fechaInicio || viaje.fechaInicio;
            const fin = destinosRuta.at(-1)?.fechaFin || viaje.fechaInicio;
            const calendario = await cliente.query(`
                INSERT INTO smarttrip.calendario ("FK_itinerario_id", fecha_inicio, fecha_fin)
                VALUES ($1, $2, $3) RETURNING id
            `, [itinerarioId, inicio, fin]);
            for (let orden = 0; orden < destinosRuta.length; orden++) {
                const destino = destinosRuta[orden];
                const destinoId = destinoIds.get(`${catalogo.normalizar(destino.nombre)}|${catalogo.normalizar(destino.pais)}`);
                await cliente.query(`
                    INSERT INTO smarttrip.estadia (
                        "FK_calendario_id", "FK_destino_id", orden, fecha_inicio, fecha_fin,
                        alojamiento_en, "FK_destino_alojamiento_id"
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7)
                `, [calendario.rows[0].id, destinoId, orden + 1, destino.fechaInicio, destino.fechaFin,
                    destino.alojamientoEn || destino.nombre,
                    destinoIds.get(`${catalogo.normalizar(destino.alojamientoEn || destino.nombre)}|${catalogo.normalizar(destino.pais)}`) || destinoId]);
            }

            for (const dia of alternativa.calendario || []) {
                const ciudadId = destinoIds.get(`${catalogo.normalizar(dia.ciudad)}|${catalogo.normalizar(destinosRuta.find((destino) => destino.nombre === dia.ciudad)?.pais)}`);
                const alojamientoDestino = destinosRuta.find((destino) => destino.nombre === dia.alojamiento);
                const alojamientoId = alojamientoDestino
                    ? destinoIds.get(`${catalogo.normalizar(alojamientoDestino.nombre)}|${catalogo.normalizar(alojamientoDestino.pais)}`)
                    : ciudadId;
                const origenDestino = destinosRuta.find((destino) => destino.nombre === dia.origen);
                const finDestino = destinosRuta.find((destino) => destino.nombre === dia.destino);
                if (!ciudadId) throw new AppError(500, `No se encontró la ciudad del día ${dia.numero} del itinerario`);
                await cliente.query(`
                    INSERT INTO smarttrip.calendario_dia (
                        "FK_calendario_id", numero, fecha, "FK_destino_id",
                        "FK_destino_alojamiento_id", tipo, "FK_destino_origen_id", "FK_destino_fin_id"
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                `, [calendario.rows[0].id, dia.numero, dia.fecha, ciudadId, alojamientoId,
                    dia.tipo || "estadia",
                    origenDestino ? destinoIds.get(`${catalogo.normalizar(origenDestino.nombre)}|${catalogo.normalizar(origenDestino.pais)}`) : null,
                    finDestino ? destinoIds.get(`${catalogo.normalizar(finDestino.nombre)}|${catalogo.normalizar(finDestino.pais)}`) : null]);
            }

            for (let orden = 0; orden < destinosRuta.length - 1; orden++) {
                const tramoDetalle = alternativa.tramos?.[orden] || {};
                const ciudadOrigen = destinosRuta.find((destino) => destino.nombre === tramoDetalle.origen) || destinosRuta[orden];
                const ciudadFin = destinosRuta.find((destino) => destino.nombre === tramoDetalle.destino) || destinosRuta[orden + 1];
                const origenKey = `${catalogo.normalizar(ciudadOrigen.nombre)}|${catalogo.normalizar(ciudadOrigen.pais)}`;
                const finKey = `${catalogo.normalizar(ciudadFin.nombre)}|${catalogo.normalizar(ciudadFin.pais)}`;
                await cliente.query(`
                    INSERT INTO smarttrip.tramo (
                        "FK_itinerario_id", "FK_destino_origen_id", "FK_destino_fin_id",
                        "FK_transporte_id", orden, distancia_km, tiempo_minutos, costo_usd,
                        geometria_geojson, tipo, panoramico
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9, $10)
                `, [itinerarioId, destinoIds.get(origenKey), destinoIds.get(finKey), transporteId,
                    orden + 1, tramoDetalle.distanciaKm || 0,
                    Math.round((tramoDetalle.tiempoHoras || 0) * 60), tramoDetalle.costoUsd || 0,
                    tramoDetalle.tipo || "traslado", Boolean(tramoDetalle.panoramico)]);
            }

            const categorias = presupuesto.categorias || {};
            // total_usd es una columna generada: la base la calcula sumando las cuatro categorías.
            await cliente.query(`
                INSERT INTO smarttrip.costo (
                    "FK_itinerario_id", transporte_usd, hospedaje_usd, alimentacion_usd, atracciones_usd
                ) VALUES ($1, $2, $3, $4, $5)
            `, [itinerarioId, categorias.transporte || 0, categorias.hospedaje || 0,
                categorias.alimentacion || 0, categorias.actividades || 0]);

            for (const [criterio, puntaje] of Object.entries(alternativa.desglosePuntaje || {})) {
                await cliente.query(`
                    INSERT INTO smarttrip.criterio_itinerario ("FK_itinerario_id", criterio, puntaje)
                    VALUES ($1, $2, $3)
                `, [itinerarioId, criterio, puntaje]);
            }
            for (let orden = 0; orden < (alternativa.notas || []).length; orden++) {
                await cliente.query(`
                    INSERT INTO smarttrip.nota_itinerario ("FK_itinerario_id", orden, texto)
                    VALUES ($1, $2, $3)
                `, [itinerarioId, orden + 1, alternativa.notas[orden]]);
            }
        }
        await cliente.query('UPDATE smarttrip.viaje SET estado = $2, actualizado_en = now() WHERE id = $1', [id, "alternativas_generadas"]);
        await cliente.query("COMMIT");
        return await armarViaje(pool, id, usuarioId);
    } catch (error) {
        await cliente.query("ROLLBACK");
        throw error;
    } finally {
        cliente.release();
    }
};

const seleccionarItinerario = async (id, usuarioId, itinerarioId) => {
    const cliente = await pool.connect();
    try {
        await cliente.query("BEGIN");
        const viaje = await cliente.query('SELECT id FROM smarttrip.viaje WHERE id=$1 AND "FK_usuario_id"=$2 FOR UPDATE', [id, usuarioId]);
        if (!viaje.rowCount) {
            await cliente.query("ROLLBACK");
            return null;
        }
        const existente = await cliente.query('SELECT id FROM smarttrip.itinerario WHERE id=$1 AND "FK_viaje_id"=$2', [itinerarioId, id]);
        if (!existente.rowCount) {
            await cliente.query("ROLLBACK");
            return null;
        }
        await cliente.query('UPDATE smarttrip.itinerario SET seleccionado = (id = $2) WHERE "FK_viaje_id" = $1', [id, itinerarioId]);
        await cliente.query('UPDATE smarttrip.viaje SET estado = $2, actualizado_en = now() WHERE id = $1', [id, "itinerario_seleccionado"]);
        await cliente.query("COMMIT");
        return await armarViaje(pool, id, usuarioId);
    } catch (error) {
        await cliente.query("ROLLBACK");
        throw error;
    } finally {
        cliente.release();
    }
};

module.exports = { crear, listarPorUsuario, buscarPorUsuario, guardar, eliminar, guardarItinerarios, seleccionarItinerario };
