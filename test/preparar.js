// Configuración común a todas las pruebas. Se carga antes que el resto del código.
//
// Las pruebas NUNCA usan la base de Supabase: esta dirección es falsa y cada prueba
// reemplaza los repositorios por versiones en memoria. Si alguna prueba intentara
// conectarse a la base por error, fallaría en vez de modificar datos reales.
process.env.DATABASE_URL = "postgresql://pruebas:pruebas@127.0.0.1:1/pruebas";

// bcrypt con pocas rondas para que las pruebas de contraseñas tarden milisegundos.
process.env.BCRYPT_ROUNDS = "4";

// Sin envío de correos ni servicios externos durante las pruebas.
for (const variable of ["BREVO_API_KEY", "SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "ORS_API_KEY"]) {
    delete process.env[variable];
}
