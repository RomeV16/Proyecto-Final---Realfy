# ADR-0023: Rescisión con fecha efectiva y entrega de las llaves posterior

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

En la práctica las dos fechas no siempre coinciden: se rescinde el 15 y las llaves vuelven el 20, o se
devuelven antes de la fecha pactada en la rescisión. Ni el contrato modelo ni la documentación de dominio
dicen qué fecha manda para la facturación.

## Decisión

1. **Las mismas reglas del fin real.** La rescisión pide la fecha efectiva (hoy por defecto, nunca futura:
   no hay rescisiones programadas) y el motivo, y fija el fin real con la misma evaluación que la entrega
   (`apps/api/src/modules/contracts/contract-end.ts`): no antes del inicio ni del comienzo del último
   período emitido, 409 con la lista si hay borradores de meses posteriores (se anulan primero), el
   borrador del mes recalculado prorrateado, el mes ya emitido sin tocar. No hay un segundo mecanismo.
2. **Manda la fecha posterior.** Un contrato rescindido registra después la entrega de las llaves y sigue
   Rescindido. Se factura hasta la posterior de las dos fechas: si las llaves volvieron después de la
   fecha de la rescisión, el inquilino ocupó hasta entonces y el fin real se corre a la entrega (con las
   mismas reglas); si volvieron antes o ese día, el fin real sigue siendo la rescisión (el contrato
   corría hasta ella) y solo queda registrada la entrega. La entrega se puede deshacer y el fin real
   vuelve a la rescisión.
3. **Lo de antes, sin inventar.** Los contratos rescindidos con la rescisión anterior toman como fin real el
   día de su cierre en Buenos Aires solo si la auditoría del pedido que los rescindió lo respalda y ninguna
   liquidación lo contradice; el motivo queda vacío. Los demás se resuelven a mano: la ficha avisa de sus
   borradores posteriores y esos borradores no se emiten.

## Consecuencias

- Una rescisión nunca deja una liquidación aprobable posterior al fin real: con borradores posteriores no
  termina, y la generación relee el fin real con el contrato bloqueado.
- La generación liquida el último mes de un rescindido hasta su fin real, igual que el de un contrato
  entregado.
- Si una inmobiliaria pacta otra regla (por ejemplo, facturar siempre hasta la rescisión aunque las llaves
  vuelvan después), la diferencia se registra como cargo o crédito; la regla se puede volver convenio en
  otra decisión.
