# API de viajes de SmartTrip

Todos los endpoints de viajes y destinos requieren `Authorization: Bearer <token>` obtenido de `POST /usuarios/login`. Los cuerpos y respuestas usan JSON.

## Viajes

| Acción | Método y ruta | Respuesta |
| --- | --- | --- |
| Listar mis viajes | `GET /viajes` | `{ "viajes": [] }` |
| Crear viaje | `POST /viajes` | `201 { "viaje": {} }` |
| Ver un viaje | `GET /viajes/:id` | `{ "viaje": {} }` |
| Editar viaje | `PATCH /viajes/:id` | `{ "viaje": {} }` |
| Guardar presupuesto y preferencias | `PATCH /viajes/:id/configuracion` | `{ "viaje": {} }` |
| Eliminar viaje | `DELETE /viajes/:id` | `204` |

Ejemplo para crear el primer paso del formulario:

```json
{
  "nombre": "España, a tu ritmo",
  "paises": ["España"],
  "ciudadesObligatorias": [
    { "nombre": "Madrid", "pais": "España", "latitud": 40.4168, "longitud": -3.7038 },
    { "nombre": "Valencia", "pais": "España", "latitud": 39.4699, "longitud": -0.3763 },
    { "nombre": "Barcelona", "pais": "España", "latitud": 41.3874, "longitud": 2.1686 }
  ],
  "fechaInicio": "2027-10-12",
  "duracionDias": 10,
  "cantidadPersonas": 2
}
```

Las fechas usan `AAAA-MM-DD`; la fecha de fin se calcula contando ambos extremos y la de inicio no puede ser anterior a hoy (un viaje ya iniciado se puede editar mientras no cambie su fecha). El nombre admite hasta 150 caracteres. Se indican de 1 a 20 ciudades.

Cada ciudad tiene que existir: se acepta si está en el catálogo local (por `idExterno` `local-…` o por nombre y país) o si OpenStreetMap la confirma, ya sea por su `idExterno` `osm-…` (el que devuelve la búsqueda) o, sin id, por nombre, país y coordenadas a menos de 50 km. Una ciudad inexistente responde `422`. Cada ciudad acepta además `latitud`, `longitud` y un `puntajeTuristico` entero entre 0 y 100 opcionales.

`GET /viajes/:id` devuelve `paises` (nombres) y `paisesDetalle` (`[{ "nombre": "Espana", "codigo": "ES" }]`) para precargar el autocompletado. Editar un viaje vuelve a borrador y descarta las alternativas generadas; países, ciudades y preferencias solo se reescriben si cambiaron.

Ejemplo para el segundo paso:

```json
{
  "presupuestoTotal": 3000,
  "moneda": "USD",
  "transportePreferido": "tren",
  "prioridades": { "ahorro": 60, "atractivos": 40 }
}
```

Las prioridades deben sumar 100. Los transportes aceptados son `tren`, `avion` y `auto`.

`GET /opciones` (sin autenticación) devuelve los transportes y los seis criterios de prioridad con sus etiquetas. Están definidos en `services/transportes.js` y `services/prioridades.js`: para agregar un transporte se suma una entrada en ese módulo y su fila activa en `smarttrip.transporte`, y la interfaz lo toma de este endpoint.

### Transportes disponibles según las ciudades

Cada viaje devuelto por la API incluye `transportesDisponibles` y `avisoTransporte`:

```json
{
  "transportesDisponibles": ["avion"],
  "avisoTransporte": "Madrid y Tokio no están unidas por tierra, así que este viaje solo se puede hacer en avión."
}
```

Si todas las ciudades están unidas por tierra, la lista es `["tren", "avion", "auto"]` y el aviso es `null`. El frontend debe mostrar solo los transportes de la lista y, si hay aviso, mostrarlo. La decisión sale de una tabla fija de zonas en `services/zonasTerrestres.js` (por ejemplo, un viaje solo por Japón permite auto, pero Japón con España no). No depende de la distancia ni de servicios externos.

Elegir un transporte que no está en la lista, al crear, editar o configurar el viaje, devuelve `422` con el aviso en `mensaje` y en `errores.transportePreferido`. Si al editar las ciudades el transporte guardado deja de ser posible, se borra (`transportePreferido: null`) y hay que volver a elegirlo.

## Itinerarios, mapa, calendario y presupuesto

| Acción | Método y ruta | Respuesta |
| --- | --- | --- |
| Generar alternativas | `POST /viajes/:id/itinerarios/generar` | `201 { "itinerarios": [] }` |
| Comparar alternativas | `GET /viajes/:id/itinerarios` | `{ "itinerarios": [] }` |
| Elegir una alternativa | `PUT /viajes/:id/itinerario-seleccionado` | `{ "itinerario": {} }` |
| Ver recorrido para el mapa | `GET /viajes/:id/itinerario` | `{ "itinerario": {}, "geometria": {} }` |
| Ver calendario | `GET /viajes/:id/calendario` | `{ "calendario": [], "ciudades": [] }` |
| Ver presupuesto | `GET /viajes/:id/presupuesto` | `{ "presupuesto": {}, "esEstimacion": true }` |

### Cómo se eligen las alternativas

Se generan tres alternativas distintas entre sí (dos recorridos espejados cuentan como el mismo) y el usuario elige:

| `tipo` | `titulo` | Cómo se elige |
| --- | --- | --- |
| `equilibrada` | Según tus prioridades | Mayor puntaje P con los pesos del usuario. Siempre va primera y es la `recomendada`. |
| `mas_ahorro` | Más económica u Otra opción económica | La más barata de las que quedan. |
| `mas_experiencias` | Más experiencias u Otra opción con más experiencias | La de mayor puntaje turístico de las que quedan. |

Los títulos son honestos: "Más económica" solo aparece si es la más barata de todas. Si esa ya salió como primera opción, la primera lo dice (`"Según tus prioridades · también la más económica"`) y la segunda se llama "Otra opción económica". Lo mismo con "Más experiencias". El frontend debería mostrar el `titulo` que manda el backend.

Si un viaje chico tiene menos de tres opciones distintas (por ejemplo, dos ciudades en avión), se suman variantes que pasan un día de una ciudad a otra. Si aun así queda una sola opción y el viaje tiene más de una ciudad (por ejemplo, dos ciudades en dos días), se agrega el mismo recorrido en sentido inverso, con `tipo: "sentido_inverso"` y título "El mismo recorrido en sentido inverso". Así hay siempre entre 2 y 3 alternativas; solo un viaje de una única ciudad devuelve una. A igual puntaje gana la más barata, después la de menos kilómetros y después la más turística.

En el puntaje P, costo (C), distancia (D), tiempo (T) y cambios de alojamiento (H) se comparan en proporción a la mejor opción: la mejor vale 100 y una opción 5% peor vale cerca de 95. El puntaje turístico (A) y el criterio R ya están en una escala de 0 a 100 y se usan tal cual. `desglosePuntaje` devuelve cada valor.

### Costos según el país

Hospedaje, comida y actividades se multiplican por el nivel de precios del país: el hospedaje según la ciudad donde se duerme y la comida y las actividades según la ciudad que se visita. El transporte no cambia, porque ya depende de los kilómetros. El nivel sale del índice de precios del consumo de los hogares del Banco Mundial (indicador `PA.NUS.PRVT.PLI`, Estados Unidos = 100, datos 2025; Argentina 2021 y Emiratos 2024), guardado como tabla fija en `services/nivelPrecios.js`. Los costos de referencia de `.env.example` corresponden a un país de nivel promedio del catálogo: Suiza queda en × 2,03, España en × 1,09 y Tailandia en × 0,51. Por eso repartir los días de otra forma cambia el costo, y las prioridades "ahorro" y "atractivos" pueden recomendar itinerarios distintos.

### Prioridades según el transporte

El itinerario usa un único transporte para todo el viaje, así que dos prioridades solo aplican con algunos transportes:

| Prioridad | Aplica con |
| --- | --- |
| `tren` (Priorizar tren sobre avión) | tren |
| `panoramicas` (Priorizar rutas panorámicas) | tren y auto |

`GET /opciones` lo informa en `criterios[].aplicaCon` (`null` = aplica siempre). El frontend debería desactivar el deslizador que no aplica con el transporte elegido y mostrar al lado, por ejemplo, "No aplica: este viaje es en avión". Si igual llega un porcentaje en una prioridad que no aplica, al generar se ignora: su porcentaje se reparte entre las demás en proporción y cada alternativa lo avisa en `notas` (`Como el viaje es en avión, no se tuvo en cuenta "Priorizar tren sobre avión".`).

### Presupuesto

Si alguna opción entra en `presupuestoTotal`, solo se ofrecen las que entran. Si ninguna entra, se ofrecen igual y cada alternativa lo indica en `presupuesto`:

```json
{
  "totalEstimado": 3147.93,
  "presupuestoTotal": 2500,
  "restanteEstimado": -647.93,
  "faltanteEstimado": 647.93,
  "dentroDelPresupuesto": false
}
```

Además, la primera nota de la alternativa lo explica: `"Supera tu presupuesto de USD 2.500: le faltan USD 648."`. El frontend puede mostrar `faltanteEstimado` al lado de cada opción.

Para elegir una alternativa:

```json
{ "itinerarioId": "id-devuelto-por-generar" }
```

Las distancias de tren y avión se aproximan entre coordenadas. Para auto, la distancia, el tiempo y la línea del mapa siguen la ruta vial de OpenRouteService cuando `ORS_API_KEY` está configurada; si falta la clave, si el servicio no responde o si el recorrido supera su límite, se usa la aproximación geográfica. El campo `metodoRuta` de cada alternativa indica cuál se usó (`openrouteservice` o `aproximacion_geografica`). Generar alternativas con un transporte que no está en `transportesDisponibles` devuelve `422`. Los costos salen de tasas configurables en `.env.example`; hospedaje, comida y actividades se multiplican por el nivel de precios del país de cada ciudad (ver abajo). La respuesta los marca como estimaciones; no incluye tarifas ni disponibilidad en vivo. Por ahora las estimaciones solo aceptan USD. Editar un viaje invalida sus alternativas anteriores.

## Destinos

| Acción | Método y ruta | Respuesta |
| --- | --- | --- |
| Buscar países por prefijo | `GET /destinos/paises?q=Esp` | `{ "resultados": [] }` |
| Buscar ciudades por prefijo | `GET /destinos/buscar?q=Bar&paises=ES` | `{ "resultados": [] }` |
| Ver detalles y artículos relacionados | `GET /destinos/:id?nombre=Barcelona&pais=España` | `{ "destino": {} }` |

La búsqueda usa el catálogo local y, cuando encuentra menos de 5 ciudades, la completa con Photon (OpenStreetMap, sin clave) limitado a los países del catálogo. Si Photon no responde, devuelve solo el catálogo. Las búsquedas repetidas se guardan en caché durante 15 minutos.

Para destinos de OpenStreetMap el detalle toma la descripción del artículo de Wikipedia cuyo título es la ciudad y los atractivos de artículos geolocalizados a menos de 10 km; el frontend envía `nombre` y `pais` en la consulta. Los ids de GeoDB solo responden si está configurada `GEODB_RAPIDAPI_KEY`. La respuesta incluye enlaces de origen; el frontend debe mantenerlos visibles al mostrar contenido de terceros.

El detalle combina artículos de Wikipedia con atractivos y coordenadas de Wikidata. Las fotos aparecen cuando `UNSPLASH_ACCESS_KEY` está configurada; el frontend debe mostrar la atribución `Foto de … en Unsplash`, enlazar al fotógrafo y a Unsplash con las URL devueltas y cargar la URL de la imagen sin descargarla ni volver a alojarla.

## Perfil

| Acción | Método y ruta |
| --- | --- |
| Ver perfil | `GET /usuarios/me` |
| Actualizar nombre, correo y preferencias | `PATCH /usuarios/me` |
| Cambiar contraseña | `PATCH /usuarios/me/contrasena` |
| Cerrar sesión | `POST /usuarios/logout` |

El cierre de sesión invalida el token actual.

Para cambiar el correo se envía `email` (o `correo`) junto con `contrasenaActual`: responde `400` sin contraseña, `401` si no coincide y `409` si el correo ya es de otra cuenta. Al cambiarlo se cierran las demás sesiones y la actual sigue activa.

## Registro y verificacion de correo

| Accion | Metodo y ruta | Respuesta |
| --- | --- | --- |
| Registrar cuenta | `POST /usuarios/registro` | `201 { "usuario": {}, "correoEnviado": true }` |
| Confirmar correo | `POST /usuarios/confirmar-correo` | `200 { "usuario": {} }` |
| Reenviar confirmacion | `POST /usuarios/reenviar-verificacion` | `200 { "mensaje": "..." }` |

El reenvio recibe `{ "email": "ana@example.com" }` y responde igual si la cuenta no existe o ya fue confirmada. El envio requiere SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`); sin esa configuracion, el registro igual se crea y se informa `correoEnviado: false`. Para probar localmente se puede habilitar `PRINT_VERIFICATION_TOKENS`; los tokens nunca se registran ni devuelven en produccion.

## Estado de persistencia

Los repositorios de usuarios y viajes guardan usuarios, sesiones, viajes, alternativas y calendarios en PostgreSQL, en el esquema `smarttrip`. Los itinerarios se reconstruyen desde tablas relacionales; no se guarda una copia completa en JSON. La conexión requiere `DATABASE_URL`. `npm run db:inspect` consulta tablas y columnas sin modificarlas; `npm run db:migrate` migra el contenido existente de `detalle_json` a las tablas y columnas relacionales, valida la migración y elimina la columna duplicada.
