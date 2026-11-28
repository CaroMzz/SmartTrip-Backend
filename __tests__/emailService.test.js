/**
 * PRUEBAS UNITARIAS - emailService
 *
 * Prueba el servicio de correos salientes:
 * - detección de SMTP configurado / no configurado
 * - armado de enlaces con tokens seguros y frontendUrl
 * - escapado de caracteres HTML para prevenir inyecciones
 * - envío exitoso vía nodemailer
 */

jest.mock("nodemailer");
jest.mock("../config", () => ({
    smtpHost: "smtp.mailtrap.io",
    smtpPort: 587,
    smtpUser: "usuario_smtp",
    smtpPassword: "password_smtp",
    smtpFrom: "no-reply@smarttrip.com",
    frontendUrl: "https://smarttrip.app",
    emailVerificationPath: "/confirmar-correo"
}));

const nodemailer = require("nodemailer");
const emailService = require("../services/emailService");

describe("emailService", () => {
    let sendMailMock;

    beforeEach(() => {
        jest.clearAllMocks();
        sendMailMock = jest.fn().mockResolvedValue({ messageId: "msg-123" });
        nodemailer.createTransport.mockReturnValue({
            sendMail: sendMailMock
        });
    });

    describe("estaConfigurado", () => {
        it("debería retornar true si los parámetros SMTP están presentes", () => {
            expect(emailService.estaConfigurado()).toBe(true);
        });
    });

    describe("enviarVerificacion", () => {
        it("debería enviar el correo de verificación con URL correcta y caracteres escapados", async () => {
            const datos = {
                correo: "usuario@ejemplo.com",
                nombre: "Carla & Lucas <Test>",
                token: "token_seguro_xyz_123"
            };

            const resultado = await emailService.enviarVerificacion(datos);

            expect(resultado).toBe(true);
            expect(sendMailMock).toHaveBeenCalledTimes(1);

            const mailOptions = sendMailMock.mock.calls[0][0];
            expect(mailOptions.to).toBe("usuario@ejemplo.com");
            expect(mailOptions.from).toBe("no-reply@smarttrip.com");
            expect(mailOptions.subject).toContain("Confirmá tu correo");

            // Verifica que el token esté en el enlace
            expect(mailOptions.text).toContain("token=token_seguro_xyz_123");
            expect(mailOptions.html).toContain("https://smarttrip.app/confirmar-correo?token=token_seguro_xyz_123");

            // Verifica que los caracteres especiales del nombre se hayan escapado en el HTML
            expect(mailOptions.html).toContain("Carla &amp; Lucas &lt;Test&gt;");
        });
    });

    describe("configuración y Brevo", () => {
        const config = require("../config");
        const original = { ...config };
        const datos = { correo: "ana@mail.com", nombre: "Ana", token: "t" };

        afterEach(() => Object.assign(config, original, { brevoApiKey: undefined }));

        it("no está configurado si falta cualquier dato de SMTP y no hay Brevo", async () => {
            for (const campo of ["smtpHost", "smtpUser", "smtpPassword", "smtpFrom"]) {
                Object.assign(config, original, { [campo]: "" });
                expect(emailService.estaConfigurado()).toBe(false);
            }
            await expect(emailService.enviarVerificacion(datos)).resolves.toBe(false);
        });

        it("reutiliza el transporte SMTP y usa conexión segura en el puerto 465", async () => {
            let servicio;
            let mailer;
            jest.isolateModules(() => {
                require("../config").smtpPort = 465;
                mailer = require("nodemailer");
                mailer.createTransport.mockReturnValue({ sendMail: jest.fn() });
                servicio = require("../services/emailService");
            });
            await servicio.enviarVerificacion(datos);
            await servicio.enviarVerificacion(datos);
            expect(mailer.createTransport).toHaveBeenCalledTimes(1);
            expect(mailer.createTransport.mock.calls[0][0]).toMatchObject({ secure: true, requireTLS: false });
        });

        describe("con Brevo", () => {
            beforeEach(() => {
                config.brevoApiKey = "clave";
                global.fetch = jest.fn().mockResolvedValue({ ok: true });
            });

            it("envía por HTTPS con el nombre del remitente", async () => {
                config.smtpFrom = '"SmartTrip Equipo" <hola@smarttrip.com>';
                await expect(emailService.enviarVerificacion(datos)).resolves.toBe(true);
                const cuerpo = JSON.parse(fetch.mock.calls[0][1].body);
                expect(cuerpo.sender).toEqual({ name: "SmartTrip Equipo", email: "hola@smarttrip.com" });
                expect(cuerpo.to).toEqual([{ email: "ana@mail.com" }]);
                expect(sendMailMock).not.toHaveBeenCalled();
            });

            it("usa SmartTrip como nombre si el remitente no lo trae", async () => {
                config.smtpFrom = "<hola@smarttrip.com>";
                await emailService.enviarVerificacion(datos);
                expect(JSON.parse(fetch.mock.calls[0][1].body).sender).toEqual({ name: "SmartTrip", email: "hola@smarttrip.com" });
                config.smtpFrom = " hola@smarttrip.com ";
                await emailService.enviarVerificacion(datos);
                expect(JSON.parse(fetch.mock.calls[1][1].body).sender).toEqual({ name: "SmartTrip", email: "hola@smarttrip.com" });
            });

            it("informa si Brevo no responde o devuelve un error", async () => {
                fetch.mockRejectedValueOnce(new Error("timeout"));
                await expect(emailService.enviarVerificacion(datos)).rejects.toThrow("No se pudo conectar con Brevo: timeout");
                fetch.mockResolvedValueOnce({ ok: false, status: 401, text: async () => "clave inválida" });
                await expect(emailService.enviarVerificacion(datos)).rejects.toThrow("Brevo respondió HTTP 401: clave inválida");
            });
        });
    });
});
