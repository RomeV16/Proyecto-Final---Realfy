# ADR-0028: Enlaces de acceso y portal de titulares

## Estado

Aceptado. Entra en pasos que se despliegan por separado:

1. **Enlaces de acceso del equipo** (ya integrado): una sola tabla, `access_links`, para las invitaciones del equipo, con el
   token en el fragmento de `/activar` y el correo transaccional (ADR-0025, «Choques de correo»).
2. **Invitación al portal por correo** (este pedido): el mismo mecanismo para las personas de la cartera, la credencial con
   correo de acceso propio y el acceso al portal deducido de los datos.
3. **Sesión del portal en cookies `HttpOnly` y tokens de renovación con hash**, **portal de titulares** (rutas, pantallas,
   documentos compartidos) y retiro de las tablas viejas de invitaciones. Cada uno en su pedido.

## Fecha

2026-12-02.

## Contexto

El portal solo existía para el inquilino. La invitación era un token en claro (`portal_invitations.token`) que el personal
tenía que copiar de la respuesta y mandar a mano, sin ninguna señal de si había llegado, y la credencial se buscaba por el
correo de la ficha de la persona, que no es único y que el personal corrige: un correo repetido hacía entrar siempre a la
credencial más antigua y corregir una ficha cambiaba, sin que nadie lo notara, con qué entraba la persona. Cualquier persona
invitada entraba a las rutas del inquilino aunque no lo fuera (devolvían vacío, pero respondían), y el portal del titular
(propiedades, contratos, cuenta corriente, estados de cuenta) necesita una forma de decir quién es titular que no dependa de
una marca que se desincroniza.

Además, la revisión pidió que la invitación llegue por correo sin abrir la puerta del envío de mensajes: con
`MESSAGING_MODE=off` en el piloto, un cambio mal escrito en el despacho mandaría a clientes reales todo lo retenido.

## Decisión

**Una sola maquinaria de enlaces.** La invitación y el restablecimiento de contraseña del portal son `AccessLink`
(`PortalInvitation`, 7 días; `PortalPasswordReset`, 1 hora), con lo ya probado para el equipo: solo el SHA-256 del token, un
solo uso con reclamo atómico, rotación al reenviar, revocación, token en el fragmento, correo transaccional (lista cerrada
`TRANSACTIONAL_TEMPLATE_KEYS`, única puerta `enqueueTransactional`, solo desde el servicio de enlaces) y los topes de envío
(por enlace, por inmobiliaria y global, con cerrojo). Una sola abierta por persona y propósito, con un índice único parcial.

**Lo que cambia para una persona de la cartera.**

- **El consentimiento sí rige.** A diferencia de la invitación del equipo, una baja explícita del correo (`OptOut`) frena el
  envío: no se encola, la respuesta trae el enlace y el administrador lo copia a mano. Siguen sin regir el modo del ambiente,
  la lista permitida y el horario permitido, porque la persona espera el enlace al pedirlo.
- **Nada secreto queda en la bandeja.** `vars.link` se borra al enviarse, fallar, cancelarse o bloquearse.
- **El estado del correo se ve** en la ficha de la persona (enviando, enviada, entregada, rebotó, no salió, sin servicio de
  correo, pidió no recibir correos, vencida), derivado del enlace y del último mensaje de la bandeja.

**Credencial.** `InquilinoCredential` pasa a `PortalCredential` y conserva su tabla (`inquilino_credentials`): renombrarla
rompería el código anterior si hubiera que volver atrás. Una persona tiene una sola contraseña para todo el portal.
`loginEmail` es el correo con el que entra, en minúsculas, con un índice único en toda la base; se fija al activar la
invitación y no cambia si se corrige la ficha. El ingreso busca por ahí. Limitación asumida: el mismo correo no puede entrar al
portal de dos inmobiliarias distintas; hoy hay una por base, y a futuro la inmobiliaria se elegiría por la dirección del portal.

**A qué portal accede cada persona no se guarda: se deduce en cada pedido** (`PortalAccessService.accessFor`). Es inquilina
con un contrato que no esté en borrador; es titular con una titularidad vigente, un contrato vigente como locadora o un estado
de cuenta emitido (esto último cubre a quien dejó de ser titular y todavía tiene estados para consultar). Guardarlo en la
credencial se desincronizaría al terminar un contrato o vender una propiedad. `@PortalAccess('inquilino' | 'titular')`
responde 403 `PORTAL_ACCESS_DENIED` a quien no corresponde, y `GET /portal/me` lo informa a la web para armar el menú.
Invitar exige que la persona tenga algo para ver en algún portal.

**Lo que no se le dice a quien invita.** El control de correo ocupado en **otra** inmobiliaria se hace al activar
(`EMAIL_IN_USE`, que solo ve quien tiene el token, y gasta el enlace), no al invitar: así el administrador de una
inmobiliaria no averigua qué correos tienen cuenta en otra. Dentro de la propia inmobiliaria sí se dice de quién es el correo.
El pedido público de una contraseña nueva responde siempre 202 con el mismo cuerpo.

**Migración (`credenciales_del_portal`).** Rellena `loginEmail` de las credenciales de personas vivas con el correo de la ficha;
si dos chocan, queda con el valor la activa y más antigua y las demás en `NULL` (hay que invitarlas de nuevo; la migración
avisa cuántas, sin direcciones). Copia las invitaciones del portal pendientes y vigentes a `access_links` con el hash del token
en claro, de modo que los enlaces ya mandados siguen sirviendo, y reemplaza todos los tokens de `portal_invitations` por
`migrado:<id>`: ninguno queda en claro. La tabla vieja no se escribe más hasta su retiro. La migración no se deshace en los
datos: con el código anterior las invitaciones pendientes dejan de servir y se invita de nuevo (falla cerrado).

### Choques de correo del portal y despliegue

Antes de desplegar en un ambiente con datos reales, sobre una copia, contar las credenciales que quedarían sin correo de
acceso porque dos comparten el correo de la ficha (sin listar direcciones en el registro):

```sql
SELECT count(*) FROM (
  SELECT lower(btrim(p.email)) FROM inquilino_credentials c JOIN persons p ON p.id = c."personId"
  WHERE p."deletedAt" IS NULL AND p.email IS NOT NULL AND btrim(p.email) <> ''
  GROUP BY 1 HAVING count(*) > 1) x;
```

Si no es cero, la migración deja con el correo a la credencial activa y más antigua de cada grupo y las demás en `NULL`:
hay que avisar a la inmobiliaria para que las invite de nuevo desde la ficha (el panel muestra el acceso sin correo de
ingreso y «Reactivar acceso» responde `PORTAL_NEEDS_INVITATION`). Las invitaciones pendientes y vigentes se copian con su
hash y siguen sirviendo, pero el enlace de antes (`/portal/auth/set-password?token=`) ahora redirige a `/activar`. Después de la
migración conviene correr el ensayo sobre la copia (`scripts/migration-rehearsal.sh --despliegue <commit actual>`).

### Descartado

- **Guardar los portales de la persona en la credencial.** Se desincroniza.
- **Dos tablas de invitaciones con funciones compartidas.** Dejaría dos lugares donde implementar revocación, rotación y
  estado de entrega.
- **Mandar la invitación directo con el servicio de correo**, como el restablecimiento de contraseña del equipo. Pierde los
  reintentos, el estado de entrega por el webhook y la visibilidad en la bandeja.
- **Avisar «correo ocupado» al invitar** también entre inmobiliarias: revelaría qué correos tienen cuenta en otra.

## Consecuencias

- Las rutas del inquilino dejan de responder una lista vacía a quien no es inquilino: ahora son 403. La web oculta esas
  secciones según `GET /portal/me`.
- Con `MESSAGING_MODE=off` la invitación y la contraseña nueva del portal salen igual; recibos, estados de cuenta y
  recordatorios siguen retenidos. Un e2e lo comprueba y otra prueba fija la lista exacta de plantillas transaccionales.
- El pedido público de contraseña nueva tiene su propio presupuesto de envíos (`access_link_sends.kind = 'reset'`: 30 por
  inmobiliaria y 200 globales por día, configurables) y no gasta el de las invitaciones: un anónimo no puede dejar a la
  inmobiliaria sin cupo para invitar. Un restablecimiento vencido se reemplaza por uno nuevo (el tope de 5 envíos por enlace
  no bloquea a la persona para siempre) y, con uno vigente enviado hace menos de 5 minutos, el pedido no rota ni manda, para
  que nadie invalide el enlace que la persona acaba de recibir. Para un acceso activo, el administrador puede enviar o
  copiar el enlace para cambiar la contraseña desde el panel (con el presupuesto de las invitaciones y auditado).
- El pedido público contesta 202 sin esperar el trabajo (buscar la credencial, emitir, encolar), que corre aparte: el tiempo de
  respuesta no distingue un correo con acceso de uno sin él. Residual: bajo mucha carga ese trabajo compite por la misma base,
  pero no se mide en la respuesta. El pedido y la activación de un enlace quedan en la bitácora, sin el token.
- La sesión del portal sigue en `localStorage` hasta el pedido de cookies `HttpOnly`; el enlace de activación abre la sesión con
  el mismo par de tokens que el ingreso.
- Prisma no describe los índices parciales ni el `CHECK` de los enlaces del portal: los controla la verificación 79 del
  ensayo de migraciones.
