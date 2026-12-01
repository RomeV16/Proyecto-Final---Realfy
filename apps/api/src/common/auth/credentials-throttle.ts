/**
 * Límite propio para los endpoints con credenciales o tokens de un solo uso:
 * 5 intentos por minuto. El límite general del ThrottlerModule es mucho más
 * alto porque el tráfico del frontend llega por el proxy con una IP compartida.
 */
export const CREDENTIALS_THROTTLE = { default: { ttl: 60000, limit: 5 } };

/**
 * Límite de la renovación de la sesión del portal: 20 por minuto. El token de refresco tiene 256 bits, así que el
 * límite no protege contra la adivinación sino contra el abuso; es más holgado que el de las credenciales porque una
 * persona con varias pestañas abiertas renueva desde cada una. La renovación del personal sigue en el límite general.
 */
export const REFRESH_THROTTLE = { default: { ttl: 60000, limit: 20 } };

/**
 * Límite de las altas por correo del equipo (invitar, reenviar, copiar el enlace): 10 por minuto. Cada una puede mandar
 * un correo transaccional, que sale aunque el envío de mensajes esté apagado; el tope por enlace y por inmobiliaria
 * (`AccessLinksService.assertCanSend`) es el que acota el total.
 */
export const INVITE_THROTTLE = { default: { ttl: 60000, limit: 10 } };
