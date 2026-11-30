# ADR-0023: La rescisión fija el fin de la facturación; la entrega de las llaves posterior no lo mueve

## Estado

Aceptado.

## Fecha

2026-11-30.

## Contexto

Un contrato termina antes de plazo de dos maneras que la inmobiliaria registra por separado: la
**rescisión** (la decisión de las partes, con su motivo y su fecha) y la **entrega de la propiedad**
(el día en que el inquilino devuelve las llaves). Hasta ahora la rescisión era solo un cambio de estado:
no guardaba fecha ni motivo, no fijaba el fin real y no se ocupaba de las liquidaciones, así que el
borrador del mes siguiente quedaba vivo por el mes entero y se podía emitir (DEF-550). La entrega, en
cambio, ya fijaba el fin real con reglas probadas.

Las dos fechas no siempre coinciden: se rescinde el 10 y las llaves vuelven el 25, o vuelven antes de la
fecha pactada en la rescisión. Una primera versión de esta decisión facturaba hasta la posterior de las dos
y corría el fin real con la entrega. La revisión independiente del cambio mostró dos problemas de dinero con
esa regla (DEF-556):

- con el mes de la rescisión ya emitido, la entrega corría el fin pero esa liquidación no se podía rehacer
  (una sola por mes): los días entre la rescisión y la entrega no se cobraban y nadie lo veía;
- la rescisión liberaba la propiedad aunque las llaves no hubieran vuelto, se podía activar otro alquiler y la
  entrega posterior corría el fin sobre él: los mismos días quedaban facturados a dos inquilinos.

## Decisión

1. **La rescisión fija el fin de la facturación.** Pide la fecha efectiva (hoy por defecto, nunca futura: no
   hay rescisiones programadas) y el motivo, y la fecha queda como fin real con la misma evaluación que la
   entrega (`apps/api/src/modules/contracts/contract-end.ts`): no antes del inicio ni del comienzo del último
   período emitido, 409 con la lista si hay borradores de meses posteriores (se anulan primero), el borrador
   del mes recalculado prorrateado, el mes ya emitido sin tocar. Si una aprobación simultánea deja el
   borrador del mes sin prorratear, la rescisión se deshace con 409. No hay un segundo mecanismo.
2. **La propiedad se libera con las llaves.** El diálogo de rescisión pregunta si las llaves ya volvieron: si sí,
   guarda la fecha de entrega (por defecto la de la rescisión) y libera la propiedad; si no, el contrato queda
   «rescindido, pendiente de entrega»: la propiedad sigue ocupada por él (no se activa otro sobre ella) y cuenta
   como contrato abierto para la baja de sus personas y de la propiedad.
3. **La entrega posterior no mueve el fin.** «Registrar entrega» de un rescindido guarda la fecha y libera la
   propiedad; no cambia el fin real ni recalcula liquidaciones. Si las llaves volvieron después de la fecha de la
   rescisión, informa los días de ocupación posteriores y un importe sugerido (el alquiler vigente prorrateado por
   días reales) y ofrece a Admin o Gerente crear un cargo al inquilino, con el importe que corresponda y su
   motivo. Es un cargo del sistema que toma el egreso del depósito; con el egreso ya confirmado no se crea y la
   respuesta dice que se cobre por fuera. Nunca se cobra solo. Deshacer la entrega vuelve a ocupar la propiedad,
   con control de superposición.
4. **La propiedad queda ocupada hasta la entrega.** Liberarla con las llaves no alcanza: un rescindido entregado
   tarde sigue ocupándola hasta ese día, porque sus días se le cobran al inquilino anterior (el cargo por la
   ocupación posterior). Sin esta regla se activaba otro alquiler que empezaba antes de la entrega y los mismos días
   quedaban cobrados a dos inquilinos (DEF-595, la prueba del despliegue en demostración). Hasta cuándo ocupa cada
   uno lo decide una sola función (`occupiedUntil` y `occupyingRentalsWhere` en `contract-end.ts`):

   | Estado del contrato | Ocupa la propiedad hasta |
   |---|---|
   | Borrador, Renovado, Archivado | no la ocupa |
   | Activo | su fin efectivo: el fin real o la prórroga de palabra, y si no el pactado |
   | Rescindido con la rescisión nueva, sin entrega | sin fin, hasta «Registrar entrega» |
   | Rescindido con la rescisión nueva, entregado | la posterior entre su fin real (la fecha de la rescisión) y la entrega |
   | Vencido | la posterior entre su fin real y su entrega; la entrega de un vencido deja el fin real en ese día |
   | Vencido sin fin real (importado «sin decisión») | no la ocupa: no se factura después de su fin pactado |
   | Rescindido con la rescisión anterior, sin fecha de rescisión | no la ocupa: esa rescisión liberaba la propiedad |

   Lo usan todos los caminos que ocupan la propiedad: crear un contrato activo, activar un borrador, reactivar un
   vencido, extender el fin por PATCH, la prórroga de palabra, la renovación (la de un activo no miraba la
   superposición y ahora sí), deshacer una entrega y el importador en lote. Que un contrato termine el día en que
   empieza el siguiente no es pisarse, como antes. Además, una entrega posterior a lo que el contrato ocupaba (una
   entrega tardía de un activo cuyo fin pactado ya pasó) no puede pisar a otro alquiler que ya empezó: 409
   `HANDOVER_OVERLAPS_CONTRACT` con ese contrato y la última fecha posible. Con un rescindido pendiente de entrega
   no puede pasar (la propiedad seguía ocupada), pero el control es el mismo. Y el cargo por la ocupación
   posterior no se crea si sus días pisan los de otro contrato (un dato de antes de esta regla): 409
   `POST_TERMINATION_OVERLAPS_CONTRACT`.
5. **Lo de antes, sin inventar.** Los rescindidos con la rescisión anterior facturan hasta el menor entre su fin
   real y el día de su cierre en Buenos Aires (la rescisión anterior no tocaba el fin real de una prórroga de
   palabra). La migración los fecha solo si la auditoría del pedido lo respalda y ninguna liquidación lo
   contradice, y completa la entrega solo si de hecho se entregó (la propiedad ya no figura ocupada o tiene otro
   contrato posterior); el motivo queda vacío y no cambia la ocupación de ninguna propiedad.

## Consecuencias

- Ningún día se factura dos veces (el fin no se mueve, la propiedad no se libera sin las llaves y queda ocupada
  hasta la entrega) y ninguno se pierde en silencio (se informan y se ofrecen como cargo).
- Una rescisión nunca deja una liquidación aprobable posterior al fin real: con borradores posteriores no
  termina, la generación relee el fin con el contrato bloqueado y una liquidación posterior al fin de un contrato
  cerrado no pasa a revisión, aprobada ni enviada.
- La generación liquida el último mes de un rescindido hasta su fecha, igual que el de un contrato entregado.
- Cobrar o no la ocupación posterior es una decisión de la inmobiliaria en cada caso; si alguna pacta otra regla,
  se puede volver convenio en otra decisión.
