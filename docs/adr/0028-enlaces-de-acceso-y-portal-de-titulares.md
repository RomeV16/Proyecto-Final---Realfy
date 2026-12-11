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
`migrado:<id>`: ninguno queda en claro. La tabla vieja no se escribe más; su retiro (`retiro_del_rol_unico_y_de_las_invitaciones_viejas`) la quita junto con `user_invitations`, con una guarda que se niega si queda una invitación vigente sin su enlace o un token en claro. La migración no se deshace en los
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
- La sesión del portal se movió a cookies `HttpOnly` (ver «Adenda: sesión del portal en cookies y tokens hasheados»); el enlace
  de activación abre la sesión con las mismas cookies que el ingreso.
- Prisma no describe los índices parciales ni el `CHECK` de los enlaces del portal: los controla la verificación 79 del
  ensayo de migraciones.

## Adenda: sesión del portal en cookies y tokens hasheados

**Contexto.** El portal guardaba el token de acceso y el de renovación en `localStorage` y una copia del de acceso en una
cookie que escribía JavaScript: un XSS en el portal, que además muestra datos financieros de los titulares, se llevaba la
sesión. Los tokens de renovación de las dos tablas (`refresh_tokens`, `portal_refresh_tokens`) estaban en claro: una copia de
la base alcanzaba para abrir sesiones.

**Decisión.**

- La sesión del portal viaja en dos cookies `HttpOnly` con nombres propios (`portal_access_token`, `portal_refresh_token`),
  con el dominio, la duración, `SameSite=Lax` y `Secure` de las del personal. La API las lee antes que el encabezado
  `Authorization` (que sigue valiendo para clientes que no son un navegador). Ingreso, definir la contraseña y el enlace de
  activación dejan las cookies y responden solo `{ person }`; la renovación las rota y responde `{ refreshed: true }`; salir las
  borra. La web no lee ni guarda tokens: solo la persona, para pintar la interfaz.
- CSRF: el ingreso, la renovación y definir la contraseña exigen JSON y rechazan un pedido de otro sitio (`assertSameSiteJson`).
  Todo pedido que cambia datos y llega con la cookie de acceso se somete, en la guarda del portal, al control de origen
  (`Sec-Fetch-Site`, `Origin`), también el multipart; las lecturas y los pedidos con Bearer sin cookie no.
- Los tokens de renovación del personal y del portal se guardan como su SHA-256; cada búsqueda hashea el valor recibido. La
  migración los hashea en el lugar para que nadie pierda la sesión. Rotación, detección de reutilización y revocación en
  bloque siguen igual; se descartó invalidar los tokens existentes.
- Consecuencia de hashear: el token del sucesor ya no se puede devolver, así que la gracia de unos segundos de la renovación
  entrega a la segunda pestaña un par nuevo propio en vez del mismo.
- Transición: la web nueva canjea una vez el token que la versión anterior dejó en el navegador por las cookies y lo borra.
  El middleware acepta además la marca `portalSession` de la versión anterior hasta ese canje.

**Residual.** Con la cookie de acceso a 15 minutos y la renovación a 7 días, un XSS todavía puede *usar* la sesión (hacer
pedidos desde la página), pero ya no puede llevársela. La renovación mantiene su límite de 20 por minuto.

## Addendum: portal de titulares

Las rutas de `/portal/titular/*` (propiedades, contratos en curso, cuenta corriente, estados de cuenta y rendiciones, con sus
PDF) son de solo lectura y llevan `@PortalAccess('titular')`.

- **Una sola entrada de datos.** `OwnerScopeService` devuelve las personas cuyo portal ve la sesión (hoy, solo la propia) y
  arma los filtros de titularidad y de locador vigentes. El `personId` sale del token, nunca de la ruta ni de la consulta, y
  sumar apoderados más adelante no toca los endpoints.
- **Lo ajeno y lo inexistente responden igual** (404 con el mismo código), también entre inmobiliarias y para borradores.
- **No se reusan las lecturas del personal.** Cada ruta tiene su `select` cerrado: sin CUIT, DNI, notas, origen de los asientos
  (`sourceType`, `sourceId`), `pdfUrl` ni datos de contacto del inquilino. De una propiedad compartida se dice solo la parte
  propia. Los PDF sí reusan los generadores (`OwnerStatementsService.pdf`, `RenditionsService.generatePdf`), después de comprobar
  que el documento es de la persona de la sesión.
- **La cuenta corriente es la del último estado emitido** en la moneda: los asientos bloqueados en los estados emitidos y el
  cierre del propio estado, no un corte por fecha. Lo asentado después de emitir va aparte, como en la pantalla del personal;
  sin estado emitido está vacía. Para el titular (pantalla y PDF, también el que se adjunta al correo), la compensación entre
  cotitulares es genérica porque la del asiento nombra al otro titular, y los pagos al locador no dicen la cuenta de la
  inmobiliaria ni la nota del personal.
- **Contratos en curso**: locador vigente hoy, contrato ni en borrador ni terminado. Los terminados quedan fuera.
- **Rendiciones**: solo las enviadas o depositadas; las aprobadas sin enviar se ven cuando la inmobiliaria las envía. El PDF
  no lleva las notas internas.
- **Sin migración**: todo sale de datos existentes.
- **Documentos**: la página `/portal/titular/documentos` lista lo compartido con la audiencia `Propietario` (`GET /portal/documents`)
  y se baja con `GET /portal/files/:id`.

## Addendum (2 de diciembre de 2026): el dueño del correo verifica y la inmobiliaria decide el acceso tras el contrato

Dos reglas de negocio decididas por el responsable del producto.

**1. Una cuenta solo ingresa cuando el dueño del correo probó que lo controla.** Un enlace de invitación (del equipo o del
portal) que un Admin copió a mano («Copiar enlace», o el reemplazo cuando el correo no sale) no prueba nada: quien lo abre
puede no ser el dueño de la dirección. Decisión:

- `access_links.deliveredToEmail` guarda la dirección a la que se encoló el correo con el token vigente; cualquier rotación del
  token lo borra. Es la prueba de entrega que el planteo original pensaba tomar de `access_link_sends` (esa tabla no guarda la
  dirección ni si el envío llegó a encolarse, porque se anota al reservar el cupo, antes de encolar).
- Al abrir el enlace, si `deliveredToEmail` es la dirección de la cuenta, abrirlo es la prueba y la cuenta nace verificada. Si no,
  nace con `emailVerificationPending = true`: la contraseña queda elegida, no se abre sesión y se manda un enlace de verificación
  (nuevo propósito `EmailVerification`, un solo uso, solo el hash, 7 días, plantilla transaccional `email_verification`, contado
  en los topes de envío). El ingreso del equipo y del portal se rechaza con 403 `EMAIL_NOT_VERIFIED` recién con la contraseña
  correcta (con otra sigue el 401 de siempre, así el mensaje no revela cuentas).
- La marca es una columna aparte (`emailVerificationPending`, falso por defecto) y no una fecha nula: ningún otro camino de
  alta (semillas, pruebas) queda sin ingresar por olvido. `emailVerifiedAt` guarda cuándo se probó; la migración marca
  verificadas, con su fecha de alta, las cuentas que ya existían y estaban activas (las dadas de baja vuelven pendientes al
  reactivarlas).
- Reenviar la verificación: el Admin (equipo) o Admin/Gerente (portal) desde su panel, y la propia persona desde la pantalla de
  ingreso (pedido público que responde siempre 202). Cada cuenta admite 3 envíos por día y todos cuentan contra los topes de
  envío; el enlace nunca se devuelve en una respuesta. Un restablecimiento de contraseña del portal que llegó por correo al
  correo de acceso y la confirmación de un cambio de correo (U4: el enlace va a la dirección nueva) también prueban el correo.
- El registro público entra en la regla (decisión del dueño: el dueño del correo verifica siempre). `POST /auth/register` crea
  la cuenta pendiente, manda la verificación (con el presupuesto de los pedidos públicos) y no abre sesión. Un registro sin
  verificar de más de 7 días no reserva la dirección: quien lo hizo no probó que el correo es suyo, así que el dueño real puede
  registrarse o aceptar una invitación y esa cuenta queda liberada (correo inválido, desactivada). No hay variable que saltee la
  verificación: solo con `NODE_ENV` `test`, `development` o `staging` y sin proveedor de correo la cuenta nace verificada.
- La unión de personas copia con el correo de acceso su estado de verificación, y el cambio de correo que el Admin confirma con
  un enlace devuelto en la respuesta (el correo no salió) deja la cuenta pendiente.
- El reenvío reserva el cupo de envío en la misma transacción que rota el token: si no hay cupo, el enlace que la persona ya tenía
  sigue sirviendo. Completar una verificación exige además la prueba de entrega.
- Consecuencia: sin servicio de correo, una cuenta registrada o creada con un enlace copiado no puede verificarse (el piloto usa Resend).

**2. El acceso al portal tras terminar el contrato no se corta: avisa la plataforma y decide la inmobiliaria.** Una persona con
acceso activo cuyos contratos como inquilino terminaron (ninguno `Activo`) o que dejó de ser titular (ninguna titularidad ni
locación vigente) abre una revisión (`portal_access_reviews`, una abierta por persona por índice único parcial) que un proceso
diario con cerrojo de la base calcula por inmobiliaria y notifica a Admin y Gerente. «Mantener acceso» recuerda la decisión (no se
repite el aviso mientras siga igual; si la persona recupera algo vivo la revisión se resuelve y una pérdida futura vuelve a
avisar) y «Quitar acceso» desactiva el acceso con la misma auditoría de siempre. Quien es inquilino y titular solo aparece cuando
no le queda nada vivo en ninguno de los dos portales. Los controles de la verificación 84 del ensayo cubren la migración.
