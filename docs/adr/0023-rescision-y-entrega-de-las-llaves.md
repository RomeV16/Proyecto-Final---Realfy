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
4. **Un contrato ocupa la propiedad todos los días que el sistema le puede facturar.** Liberarla con las llaves no
   alcanza: un rescindido entregado tarde sigue ocupándola hasta ese día, porque sus días se le cobran al inquilino
   anterior (el cargo por la ocupación posterior). Sin esta regla se activaba otro alquiler que empezaba antes de la
   entrega y los mismos días quedaban cobrados a dos inquilinos (DEF-595, la prueba del despliegue en demostración).
   Por la misma razón la facturación y la ocupación cuentan los dos extremos: otro alquiler empieza, como mínimo, el
   día siguiente al último día ocupado (DEF-598); y un activo sin fin real se sigue liquidando todos los meses hasta
   que alguien decide su final, aunque su fin pactado no haya llegado, así que ocupa sin fin, siempre (DEF-599). Hasta
   cuándo ocupa cada uno lo decide una sola función (`occupiedUntil` y `occupyingRentalsWhere` en `contract-end.ts`),
   y una prueba de propiedades la compara con la facturación real (el filtro de la generación y el armado de la
   liquidación), con el fin pactado ayer, hoy y en el futuro: ningún día facturable queda sin ocupar.

   | Estado del contrato | Ocupa la propiedad hasta (inclusive) |
   |---|---|
   | Borrador, Renovado, Archivado | no la ocupa (no se factura) |
   | Activo con fin real (prórroga de palabra, o el fin fijado al cargar el contrato siguiente) | ese fin real: desde el día siguiente no se liquida |
   | Activo sin fin real (con el fin pactado por llegar o ya pasado) | sin fin, hasta que se fije su fin real, se registre su entrega o se rescinda: se sigue liquidando |
   | Rescindido con la rescisión nueva, sin entrega | sin fin, hasta «Registrar entrega» |
   | Rescindido con la rescisión nueva, entregado | la posterior entre su fin real (la fecha de la rescisión) y la entrega |
   | Rescindido con la rescisión anterior, sin fecha de rescisión | el fin que se le factura: el menor entre su fin real y el día de su cierre |
   | Vencido cerrado por la entrega, o con fin real | la posterior entre su fin real y su entrega; la entrega deja el fin real en ese día |
   | Vencido al llegar su fin real (un activo con el fin real ya pasado y un contrato posterior ya vigente en la propiedad; el proceso diario lo pasa, todavía sin la entrega) | su fin real: no se factura más; «Registrar entrega» propone ese día y lo cierra |
   | Vencido «sin decisión» (sigue activo, sin cierre, sin fin real ni entrega; así entran los vencidos importados) | sin fin, hasta «Registrar entrega», la prórroga o la renovación: el inquilino puede seguir adentro |

   La equivalencia vale en un sentido, sin excepciones: nunca hay un día facturable sin ocupar. Se ocupa de más en un
   solo caso, declarado: el vencido «sin decisión» no se factura pero ocupa sin fin, porque el inquilino puede seguir
   adentro y nadie cerró el contrato. Para cargar con anticipación al inquilino siguiente, el mismo pedido decide el
   final del activo anterior (ver abajo).

   Lo usan todos los caminos que ocupan la propiedad: crear un contrato activo, activar un borrador, reactivar un
   vencido, extender el fin por PATCH, la prórroga de palabra, la renovación (la de un activo no miraba la
   superposición y ahora sí), deshacer una entrega y el importador en lote. El candidato se mide con la misma regla
   (uno que se crea activo sin fin real ocupa sin fin) y extender, prorrogar o renovar solo controla los días que
   agrega, desde el día siguiente a su último día acordado (su fin real, o si no su fin pactado; nunca desde un fin
   abierto). Una entrega posterior a lo que el
   contrato ocupaba no puede pisar a otro alquiler: 409 `HANDOVER_OVERLAPS_CONTRACT` con ese contrato y la última fecha
   posible (el día anterior a su inicio); si el otro es un dato de antes, se registra en esa fecha y la fecha real
   queda informada (`reportedDeliveredAt`, en la respuesta y en la auditoría). El cargo por la ocupación posterior lee
   los otros alquileres con la propiedad bloqueada y no se crea si sus días pisan los de otro contrato: 409
   `POST_TERMINATION_OVERLAPS_CONTRACT`.

   Para que un contrato sin final decidido no trabe a la cartera real, su final se deduce donde se puede (solo el de un
   vencido) y, si no, se decide en el mismo paso en que se carga el contrato siguiente:

   - La migración `20261130222327_entrega_de_vencidos_sin_decision` le completa la entrega y el fin real a cada vencido
     sin decisión cuya propiedad ya tiene un contrato posterior que estuvo vigente (Activo, Vencido, Rescindido o
     Renovado; nunca un borrador ni un archivado, que es un borrador descartado): el menor entre su fin pactado y el día anterior
     al inicio de ese contrato (el inquilino de hecho se fue). Con auditoría (`expired-delivery-backfill`), idempotente
     y sin tocar estados, cierres, ocupación ni liquidaciones.
   - El importador hace la misma deducción: una fila Vencido acepta `actualEndDate` y `deliveredAt`; sin ellas, si el
     lote o la base tiene un contrato posterior de la misma propiedad, se deduce y la fila lo informa
     (`EXPIRED_DELIVERY_DEDUCED`). Nunca cierra un vencido que no tiene posterior, y nunca deduce el final de un activo:
     una fila activa sobre una propiedad con otro activo sin fin real se rechaza con el motivo.
   - Crear o activar otro contrato sobre una propiedad con un vencido sin decisión responde 409
     `PREVIOUS_CONTRACT_UNDECIDED` con ese contrato, sus inquilinos y la entrega sugerida (la misma deducción). La misma
     petición con `closePrevious: { contractId, deliveredOn }` registra la entrega del anterior, con el código de
     «Registrar entrega» (validaciones, auditoría, seguimientos, recálculo del mes), y después crea o activa el nuevo,
     en una sola transacción. Sobre un activo sin fin real responde 409 `PREVIOUS_CONTRACT_OPEN` con el fin sugerido
     (el mismo cálculo), y `closePrevious: { contractId, endsOn }` fija su fin real: no antes de su inicio, anterior al
     inicio del nuevo y sin liquidaciones suyas (borradores o emitidas) que cubran días posteriores, que se listan y no
     se tocan. Con auditoría (`end-fixed-for-next-contract`) y el cronograma rehecho hasta ese fin; desde el día
     siguiente deja de liquidarse y de ocupar. Lo decide quien puede registrar una entrega (Admin y Gerente), con el
     mismo tiempo de transacción y la misma conversión de los errores de bloqueo que «Registrar entrega». Orden de bloqueos:
     contrato nuevo (si existe) → contrato anterior → propiedad → personas → liquidación del mes de la entrega. La
     pantalla lo pide con la fecha sugerida editable y una casilla de confirmación.
   **Ninguna operación agranda la ocupación de un contrato encima de otro.** Cada operación que puede agrandar lo que un
   contrato ocupa o se le factura pasa por el mismo control (`occupyingRentalsWhere` o `rentalOccupyingBetween`), con
   una prueba por operación:

   | Operación | Control | Prueba |
   |---|---|---|
   | Crear un contrato activo o activar un borrador | superposición con la regla de ocupación; el anterior sin final decidido, 409 con la fecha sugerida y `closePrevious` | CP-3290, CP-3310, CP-3311, CP-3338, CP-3340, CP-3450 |
   | Extender el fin por PATCH, prorrogar, renovar | los días que agrega, desde el día siguiente al último día acordado | CP-3293 a CP-3295, CP-3312 a CP-3314, CP-3342 |
   | Reactivar un vencido (prórroga o renovación) | todo su período nuevo | CP-3451 |
   | Deshacer una prórroga | con un contrato posterior, el fin real vuelve al fin pactado (nunca nulo) o 409 | CP-3347 |
   | Rescindir | lo que agrega la fecha y, sin las llaves, la ocupación sin fin: 409 `TERMINATION_OVERLAPS_CONTRACT` | CP-3346 |
   | Registrar la entrega (también la de un rescindido o de un vencido por su fin real) | los días que agrega: 409 `HANDOVER_OVERLAPS_CONTRACT` con la última fecha posible | CP-3298, CP-3315, CP-3348 |
   | Deshacer una entrega | vuelve a ocupar: superposición (la de un activo o vencido, 400 `OVERLAPPING_CONTRACT`; la de un rescindido, 409 `PROPERTY_TAKEN`) | CP-3002, CP-3452, CP-3460 |
   | Deshacer la prórroga de un vencido por su fin real | igual que la de un activo; sigue Vencido con el fin anterior | CP-3461 |
   | Cargo por la ocupación posterior | sus días, con la propiedad bloqueada | CP-3299, CP-3316, CP-3322 |
   | Fijar el fin del anterior (`closePrevious.endsOn`) | solo achica; liquidaciones posteriores, 409; quita los ajustes posteriores | CP-3339, CP-3349 |
   | Paso a Vencido al llegar el fin real | no cambia lo que se factura ni lo que ocupa; solo con un posterior ya vigente; espera el ajuste de un mes facturado | CP-3348, CP-3456, CP-3457 |
   | Importador (alta y actualización de una fila activa) | la misma regla; nunca deduce el final de un activo | CP-3296, CP-3323, CP-3343, CP-3453 |
   | Importador, fila nueva Vencida o Rescindida con fin real o entrega | la misma regla con su ocupación (`occupiedUntil`); sin fin real ni entrega futuros | CP-3459 |
   | Archivar, PATCH del fin pactado de un activo con fin real, ajustes, convenios, depósito | no agrandan la ocupación ni lo facturado | — |
   | Cambiar la propiedad, restaurar un eliminado | solo en borrador (la activación controla); los contratos no tienen baja lógica | — |

5. **Lo de antes, sin inventar.** Los rescindidos con la rescisión anterior facturan hasta el menor entre su fin
   real y el día de su cierre en Buenos Aires (la rescisión anterior no tocaba el fin real de una prórroga de
   palabra). La migración los fecha solo si la auditoría del pedido lo respalda y ninguna liquidación lo
   contradice, y completa la entrega solo si de hecho se entregó (la propiedad ya no figura ocupada o tiene otro
   contrato posterior); el motivo queda vacío y no cambia la ocupación de ninguna propiedad.

## Consecuencias

- Ningún día se factura dos veces (el fin no se mueve, la propiedad no se libera sin las llaves, queda ocupada
  hasta la entrega, el día del fin no se comparte y un activo vencido sin cerrar la sigue ocupando) y ninguno se
  pierde en silencio (se informan y se ofrecen como cargo).
- Un contrato activo sin fin real bloquea la propiedad hasta que se decide su final: para cargar al inquilino
  siguiente, el mismo pedido fija su fin real (o registra la entrega del vencido sin decisión).
- Un activo cuyo fin real ya pasó y que tiene en la misma propiedad un contrato posterior ya vigente (su fin se fijó al
  cargar el siguiente, o quedó un posterior activo) pasa a Vencido en el proceso diario de vencimientos: su final está
  decidido, no se factura ni ocupa más allá, ya no se rescinde y falta registrar la entrega, que propone su fin real.
  Una prórroga vencida sin un posterior ya vigente queda como estaba (Activa), así la primera corrida no cambia el
  estado de contratos que ninguna inmobiliaria espera ver cambiar. Mientras tenga un ajuste de un mes facturado sin
  calcular (esperando el índice) o sin aplicar, espera Activo: el barrido de ajustes y el aviso de ajuste pendiente
  solo miran activos, y abrirlos a los vencidos tocaría los vencidos importados con ajustes atrasados. Los ajustes
  posteriores al fin real se saltean y sus seguimientos abiertos se cierran sin resultado, como en la rescisión. La
  entrega anterior a su fin real prorratea el último mes como la de un activo, y una prórroga cargada por error se
  deshace. En el portal del inquilino se ve como cualquier contrato cerrado o inactivo: solo con liquidaciones impagas o
  emitidas en los últimos 60 días.
- Una rescisión nunca deja una liquidación aprobable posterior al fin real: con borradores posteriores no
  termina, la generación relee el fin con el contrato bloqueado y una liquidación posterior al fin de un contrato
  cerrado no pasa a revisión, aprobada ni enviada.
- La generación liquida el último mes de un rescindido hasta su fecha, igual que el de un contrato entregado.
- Cobrar o no la ocupación posterior es una decisión de la inmobiliaria en cada caso; si alguna pacta otra regla,
  se puede volver convenio en otra decisión.
