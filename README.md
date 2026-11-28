# SmartTrip Backend

Backend de la aplicación SmartTrip (Express y CommonJS).

## 📚 Documentación del Proyecto

El proyecto cuenta con documentación estandarizada bajo normas internacionales para usuarios y desarrolladores:

* 📖 [**Manual de Usuario (Norma ISO/IEC/IEEE 26514)**](docs/MANUAL_DE_USUARIO.md): Guía de tareas y FAQs para el usuario final (planificación, cálculo de rutas, presupuestos y resolución de problemas).
* 🛠️ [**Manual Técnico y Guía de Testing (IEEE 829 / ISO 29119-3 / ISO 12207)**](docs/MANUAL_TECNICO.md): Arquitectura por capas, stack de versiones, ejecución de pruebas unitarias en Jest, lectura de métricas de cobertura y convenciones del repositorio.
* 🧪 [**Panel de Pruebas y Casos en Qase (IEEE 829)**](https://app.qase.io/project/ST): Suites de prueba, casos formalizados y ejecución de regresión 100% aprobada ([Ver Test Run #1](https://app.qase.io/run/ST/dashboard/1)).
* 🗺️ [**Especificación de Endpoints y API de Viajes**](docs/API-VIAJES.md): Referencia técnica detallada de requests y responses JSON.

---

## Configuración

Copiá `.env.example` a `.env` y ajustá las variables para tu entorno. El archivo `.env` se carga al iniciar y no se incluye en Git. Para que el backend arranque y persista los datos, configurá `DATABASE_URL` con la URI de PostgreSQL de Supabase. La URI y las demás credenciales deben quedar solo en `.env` o en las variables del servicio de despliegue.

Antes de iniciar el backend, comprobá la conexión y las tablas del esquema `smarttrip`:

```bash
npm run db:inspect
npm start
```

El comando de inspección es de solo lectura. `npm run db:migrate` aplica cambios al esquema, migra el detalle de los itinerarios a sus tablas relacionales y elimina la columna duplicada `detalle_json`; revisá `scripts/migrateDatabase.js` y asegurate de tener una copia de seguridad antes de ejecutarlo.

| Variable | Uso | Valor por defecto |
| --- | --- | --- |
| `HOST` | Interfaz de escucha del servidor; usar `0.0.0.0` para acceso desde la red | `localhost` |
| `PORT` | Puerto HTTP | `3000` |
| `CORS_ORIGINS` | Orígenes del frontend autorizados, separados por coma | vacío (sin orígenes de navegador autorizados) |
| `BCRYPT_ROUNDS` | Costo de bcrypt para las contraseñas | `12` |
| `VERIFICATION_TOKEN_TTL_MS` | Vigencia del token de verificación en milisegundos | `86400000` (24 h) |
| `SESSION_TTL_MS` | Vigencia de la sesión en milisegundos | `28800000` (8 h) |
| `PRINT_VERIFICATION_TOKENS` | Muestra el token de verificación en consola solo en desarrollo | `false` |
| `RETURN_VERIFICATION_TOKENS` | Devuelve el token HTTP solo en desarrollo local | `false` |
| `BREVO_API_KEY` | Clave de Brevo para mandar los emails por HTTPS (se usa antes que SMTP; necesita también `SMTP_FROM`) | Sin configurar |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Datos SMTP para los emails de verificación | Sin configurar |
| `ORS_API_KEY` | Clave de OpenRouteService para calcular la distancia real de los viajes en auto; sin ella se usa una aproximación | Sin configurar |
| `FRONTEND_URL`, `EMAIL_VERIFICATION_PATH` | URL y ruta de confirmación del frontend | `http://localhost:5173`, `/confirmar-correo` |

Iniciá el backend con `npm start`. Los valores numéricos deben ser enteros positivos y la opción para imprimir tokens acepta `true` o `false`.

## Pruebas automáticas

```bash
npm test
```

`npm test` ejecuta dos grupos de pruebas, uno después del otro:

- La suite de Jest, en `__tests__/` (`npm run test:jest` para correr solo esta).
- Las pruebas de `test/`, que usan el sistema de pruebas incorporado en Node.js (`npm run test:node` para correr solo estas).

Ninguna se conecta a Supabase ni a servicios externos: reemplazan la base de datos y los servicios externos por versiones de prueba, así que se pueden ejecutar sin `.env`, sin conexión a internet y sin riesgo para los datos. Antes de la primera ejecución hay que correr `npm install` para instalar Jest.

## Autenticación y persistencia

El flujo permite registro, inicio de sesión, confirmación de correo, actualización del perfil, cambio de contraseña y cierre de sesión. Usuarios, verificaciones, sesiones, viajes e itinerarios se guardan en PostgreSQL, en el esquema `smarttrip`. Los itinerarios se reconstruyen desde sus tablas relacionales; no se guarda una copia completa en JSON. La conexión es obligatoria y se configura mediante `DATABASE_URL`.

El correo de verificación se envía por la API de Brevo si están configuradas `BREVO_API_KEY` y `SMTP_FROM`, o por SMTP si están configuradas las variables `SMTP_*`. Si no hay ninguno configurado, la cuenta se crea igual pero queda sin verificar y no puede iniciar sesión hasta confirmar el correo. Para probar localmente sin envío de correos, usá `PRINT_VERIFICATION_TOKENS` o `RETURN_VERIFICATION_TOKENS` para obtener el token y confirmalo con `POST /usuarios/confirmar-correo`. `PRINT_VERIFICATION_TOKENS` y `RETURN_VERIFICATION_TOKENS` son opciones de desarrollo y no deben activarse en un entorno publicado.

Para mostrar el token de confirmación localmente en la consola del servidor, cambiá `PRINT_VERIFICATION_TOKENS` a `true` en `.env` o habilitá la variable solo durante la ejecución. En PowerShell:

```powershell
$env:PRINT_VERIFICATION_TOKENS = "true"
node src/app.js
```

No habilites esa opción en un entorno publicado. El token no se devuelve en la respuesta HTTP.

## Endpoints

Todos reciben y responden JSON. La base URL local por defecto es `http://localhost:3000`; cambia según `HOST` y `PORT`.

### Registro

`POST /usuarios/registro`

```json
{
  "nombre": "Ana Pérez",
  "email": "ana@example.com",
  "contraseña": "una frase larga de ejemplo"
}
```

La contraseña debe tener al menos 15 caracteres y no superar 72 bytes en UTF-8, por el formato bcrypt que exige la migración. Se permiten espacios y símbolos; no se exige una mezcla de tipos de caracteres.

### Confirmación de correo

`POST /usuarios/confirmar-correo`

```json
{
  "token": "token mostrado por el servidor en modo de desarrollo"
}
```

El token vence a las 24 horas y solo puede usarse una vez.

### Inicio de sesión

`POST /usuarios/login`

```json
{
  "email": "ana@example.com",
  "contraseña": "una frase larga de ejemplo"
}
```

Devuelve un token de sesión temporal (Bearer) cuando las credenciales son correctas y el correo está confirmado. Se almacena el hash del token de sesión en PostgreSQL; el token vence según `SESSION_TTL_MS`.

### Consultar la sesión

`GET /usuarios/me` requiere el token devuelto por el login en el encabezado `Authorization: Bearer <token>`. La sesión vence a las 8 horas por defecto. Las rutas de viajes y destinos también requieren autenticación.

## Token de confirmacion recibido por React

Para desarrollo local, si quieres que el navegador reciba el token directamente, configura `RETURN_VERIFICATION_TOKENS=true` en el `.env` del backend. La respuesta de registro incluira `tokenVerificacion`; el frontend puede pasarlo a `confirmarCorreo(tokenVerificacion)`. Esta opcion esta apagada por defecto y no debe activarse en un backend publico.

## API de viajes y destinos

Los endpoints para perfil, viajes, alternativas, recorrido, calendario, presupuesto y destinos están documentados en [`docs/API-VIAJES.md`](docs/API-VIAJES.md). El backend persiste esos datos en PostgreSQL. La búsqueda de ciudades usa el catálogo local y la completa con Photon (OpenStreetMap, sin clave); los ids de GeoDB necesitan `GEODB_RAPIDAPI_KEY`. Qué transportes se pueden elegir en cada viaje lo decide una tabla fija de zonas unidas por tierra, en `services/zonasTerrestres.js`: si el viaje mezcla ciudades que no se unen por tierra (por ejemplo, Tokio y Madrid), solo se ofrece avión. Las rutas en auto usan OpenRouteService cuando se configura `ORS_API_KEY` y, si no está disponible, recurren a una aproximación geográfica. Tren y avión no usan servicios externos: sus distancias se aproximan entre coordenadas.

La configuración de Render está en [`render.yaml`](render.yaml). El despliegue todavía requiere cargar allí las variables secretas y configurar `CORS_ORIGINS` y `FRONTEND_URL` con la URL real del frontend.
