# ADR-0022: Emisión con reserva y conciliación

## Estado

Aceptado.

## Fecha

2026-11-29.

## Contexto

La emisión de un comprobante electrónico pide a ARCA un CAE para un número que ARCA exige
consecutivo, y esa respuesta no se puede volver a pedir. La primera versión leía el último
número de ARCA, lo usaba en la misma llamada y mantenía abierta una transacción de la base
(con un candado de PostgreSQL) durante toda la comunicación. Eso dejaba tres problemas
que una revisión independiente señaló:

- un tiempo de espera, una caída del servicio o una falla al guardar **después** de que ARCA
  autorizó dejaba un comprobante perdido o, al reintentar, un número duplicado;
- la clave de idempotencia comparaba solo cuatro campos y no impedía usar la misma clave en
  otra serie al mismo tiempo;
- una transacción abierta contra un servicio externo agota conexiones y la numeración del
  simulador no sobrevivía a un reinicio.

## Decisión

**Una reserva corta, una llamada sin transacciones y una recuperación que nunca adivina.**

1. **Reserva.** Antes de llamar a ARCA, y bajo el candado de la serie, una transacción corta
   guarda un intento (`EmissionAttempt`) «en curso» con la inmobiliaria, el emisor, el punto de
   venta, el tipo, el ambiente, el número esperado, la clave del cliente, el cobro (`paymentId`)
   y la **huella** del pedido ya validado (SHA-256 del JSON con las claves ordenadas, sin las
   fechas que cambian con el día). En esa misma transacción se validan **todas** las
   referencias que podrían hacer fallar el guardado después: que el cobro, la liquidación y la
   cuota de honorarios existan y sean de la inmobiliaria (404 si no), y el cobro se bloquea con
   `FOR UPDATE`. La llamada a ARCA se hace sin ninguna transacción abierta y el cliente verifica
   que el ambiente que se le pide sea el que se esperaba.
2. **Estados con control de filas** (diagrama más abajo). `EnCurso`, `SinGuardar` (ARCA autorizó y el CAE ya está en
   el intento, pero el comprobante no se guardó), `Autorizado` y `Liberado`. Cada cambio es un
   `updateMany` con el estado esperado y se controla cuántas filas cambió: una liberación no
   pisa un intento ya autorizado y una respuesta tardía de ARCA levanta de nuevo un intento
   liberado. El CAE y su vencimiento se guardan en el intento apenas ARCA contesta; el
   comprobante se guarda desde ahí, **sin volver a consultar a ARCA**.
3. **Plazo por intento.** Cada intento lleva `inFlightUntil` (con un margen amplio sobre el peor
   caso de la llamada) y `sentAt`. Un intento no se consulta mientras su plazo vigente diga
   que puede estar en vuelo.
4. **Recuperación sin adivinar.** Las respuestas de ARCA se interpretan con un parser de XML y
   se validan campo por campo. Algo sin la forma esperada (una página de mantenimiento con
   HTTP 200, un error 500 o 501, un SOAP Fault, un campo con otro formato) es un **resultado
   desconocido**: nunca «no existe». «No existe» es solo el error 602 explícito, y liberar un
   número exige **dos** respuestas 602 separadas por un margen (5 minutos desde el último envío,
   `ARCA_RECONCILE_MARGIN_MS`). Un comprobante recuperado solo se toma como propio si coincide
   con el intento en punto de venta, tipo, número, documento del receptor, total y fecha; si no,
   es de otro. Un rechazo 10016 (número ya usado) sobre un número reservado dispara una consulta,
   no una liberación.
5. **Exclusión entre instancias.** Un proceso cada cinco minutos concilia los intentos sin
   resolver de **todos** los ambientes, con el cliente de cada uno. Cada intento se toma con un
   **arrendamiento**: un `updateMany` condicional atómico que solo cambia `claimedUntil` si está
   vacío o vencido, así que de dos instancias que lo intentan a la vez una sola gana (la base
   serializa la escritura de esa fila). El arrendamiento **vence** solo (`claimedUntil`): si la
   instancia que lo tomó se cae, otra lo toma pasado el plazo. Se eligió esto y no un candado
   consultivo de PostgreSQL porque no depende de que la conexión siga abierta durante la
   llamada a ARCA. Un error en un intento se atrapa, se registra, avisa a los administradores y
   no frena a los demás ni a la serie.
6. **Idempotencia.** La clave es por inmobiliaria **y ambiente**. Un intento ya autorizado devuelve su
   comprobante **solo si la huella del pedido coincide**; con cualquier otro contenido (otro importe, moneda,
   receptor, emisor o serie) la misma clave es 409 `IDEMPOTENCY_KEY_REUSED`, sin excepción por identidad. Las claves de la facturación por cuenta del locador y de la
   anulación no contienen nada que cambie con el día. La web usa una clave nueva después de un
   rechazo definitivo o cuando el usuario cambia los datos, y conserva la misma cuando no se
   sabe cómo terminó la emisión.
7. **Numeración desfasada.** Si el último número de ARCA no coincide con el del sistema, 409
   `ARCA_DESYNC`. Un administrador, con confirmación y auditoría, puede **sincronizar** la
   numeración: se recorre desde el último local + 1 hasta el último de ARCA (con un tope por
   llamada); lo que coincide con un intento propio se recupera y el resto se registra como
   comprobante de origen `externo`, solo con lo que ARCA devuelve (el receptor queda **sin
   dato**, nunca inventado), fuera de cobros y cuenta corriente y marcado en los listados y en
   el Libro IVA.
8. **Ambiente.** Cada comprobante e intento guarda su ambiente (`simulado`, `homologacion` o
   `produccion`), que forma parte de la numeración y de la clave. Los listados, informes, el
   tablero, la facturación del locador y la factura vigente de un cobro cuentan solo el ambiente
   actual; en un servidor simulado (`ARCA_MOCK=1`) los simulados sí cuentan. Cambiar el ambiente
   o quitar el certificado se rechaza con intentos sin resolver (409 `UNRESOLVED_ATTEMPTS`), y
   pasar a producción aplica los mismos controles de CUIT que subir el certificado.
9. **Candado de producción.** Ningún certificado queda en producción (al subirlo, reemplazarlo o
   cambiar de ambiente) y ninguno emite ni consulta como producción (al resolver el cliente de ARCA) si el servidor
   no tiene `ARCA_PRODUCTION_ENABLED=1`: 409 `ARCA_PRODUCTION_DISABLED`. Está apagado por defecto: la emisión real se habilita después de
   verificar en homologación (`docs/homologacion-arca.md`).
10. **Ticket de acceso.** El ticket de WSAA se guarda cifrado (el mismo servicio de cifrado de los
    certificados), por inmobiliaria, servicio y ambiente, y se reutiliza entre reinicios e
    instancias hasta que vence o se cambia el certificado.
11. **Notas de crédito.** Bloquean la fila del original (`FOR UPDATE`) al calcular el tope. El **tope es acumulado y
    exacto**: lo emitido, lo que está en curso y la nota nueva no superan al original en el total ni, por alícuota, en
    base ni en IVA; no hay tolerancia que se acumule. La tolerancia de un centavo vive solo en la validación de cada
    nota (IVA ≈ base × tasa). El reparto (la misma función en la web y en las pruebas del servidor) es proporcional a lo
    que **queda** por acreditar en cada alícuota: las notas intermedias calculan su IVA desde su base y dejan coherente lo
    que queda; la nota que **cierra** (importe igual al saldo) toma el resto exacto por alícuota, como la anulación. Límite
    conocido: con un original de una sola alícuota, sin exento, no gravado ni tributos y notas de montos mínimos
    (centavos), el resto puede quedar a un par de centésimas del IVA teórico y la nota que cierra no pasar la validación de
    un centavo; con montos normales no ocurre (20.000 secuencias de 2 a 10 notas, 0 rechazos; con montos mínimos, menos del
    0,5 %). La tolerancia real de ARCA se confirma en homologación (punto 6).

12. **Intentos simulados y sin guardar.** Un intento simulado sin resolver nunca traba el paso a homologación o a
    producción: la guarda de cambio de ambiente y de borrado del certificado cuenta solo los intentos del ambiente
    que se abandona, y un simulado se cierra contra la base cuando el simulador ya no está encendido o lo cierra un
    Admin con motivo y auditoría. Un intento «autorizado sin guardar» ya tiene su número tomado y su CAE: **no frena
    la serie** (la numeración lo respeta); un Admin puede guardarlo sin la referencia perdida, con motivo y auditoría
    que dice cuál se perdió, y el aviso a los administradores sale una vez por intento y después, como mucho, uno por día.
13. **Cobro anulado y comprobantes externos.** Si el cobro se anuló mientras el comprobante estaba sin guardar, el
    comprobante se guarda marcado «requiere nota de crédito», con aviso y auditoría. Un comprobante de origen externo
    no se imprime como propio, no admite nota de crédito ni anulación desde el sistema (409) y no cuenta como emitido
    por la plataforma en el panel ni en los informes.
14. **Errores previos al envío y fecha.** Lo que falla antes de mandar el pedido (ticket, cliente, emisor) libera el
    número: nada llegó a ARCA. Antes de reservar se valida que la fecha no sea anterior a la del último comprobante de
    la serie (400 `CBTE_DATE_BEFORE_LAST`): ARCA rechaza esa fecha con el mismo error que un número usado.

15. **Plazos.** Ninguna llamada ni espera puede dejar una serie trabada para siempre: la llamada a WSFEv1 y la de WSAA tienen
    un plazo TOTAL (90 y 45 segundos, con corte de la conexión; no solo inactividad del socket), la emisión corta la espera a
    ARCA a los 150 segundos y la deja como resultado desconocido, el turno de la cola en memoria de la serie se libera al
    vencer su plazo, y las transacciones de reserva y guardado fijan `lock_timeout` (5 s) y `statement_timeout` (15 s) locales
    (`set_config(..., true)`): un candado o una consulta que pasa su plazo en la reserva es un 409 `EMISSION_IN_PROGRESS`. Todos
    son menores que el plazo del intento (10 minutos). Variables: `ARCA_HTTP_TOTAL_MS`, `ARCA_CALL_DEADLINE_MS`, `ARCA_TURN_MARGIN_MS`.
16. **Fecha.** La fecha del comprobante no puede ser anterior a la del último de la serie, contando también los comprobantes
    autorizados sin guardar.

## Estados del intento

```
  (nuevo) ──reserva (transacción con el candado de la serie)──► EnCurso ◄── Liberado
                                                                  │  │        ▲
   markSent / markIndeterminate / firstNotFoundAt [donde EnCurso]│  │        │ release [donde EnCurso]: rechazo definitivo,
                                                                  │  │        │ error previo al envío, ambiente cambiado, dos 602
        storeAuthorization [donde EnCurso y mismo número]         │  └────────┘ o número de otro comprobante
        (o consulta que coincide)                                 ▼
                                                              SinGuardar ◄── restauración [donde Liberado]: la respuesta
                                                                  │          tardía de ARCA levanta el intento y su número
        persistFromAttempt [donde EnCurso o SinGuardar,           ▼
        bajo el candado de la serie]                         Autorizado (final)
```

El arrendamiento del conciliador (`claimedUntil`) se toma con una escritura condicional atómica (solo si está vacío
o vencido) y lo libera únicamente quien lo tomó (la condición incluye su propia marca).

## Consecuencias

**Lo que se garantiza.**

- Nunca se pide un segundo CAE para el mismo pedido sin haber comprobado antes, con ARCA, que el
  primero no existe, y un número solo se libera tras dos respuestas «no existe» separadas por el
  margen. Nunca se toma por propio un comprobante que no coincide con el intento.
- Un CAE que ARCA devolvió queda guardado en el intento antes de intentar guardar el
  comprobante, y el comprobante se guarda desde ahí.
- Una referencia inexistente o ajena se rechaza antes de llamar a ARCA.
- Un intento que no se puede guardar no bloquea a los demás de su serie.

**Lo que no se garantiza, y qué hace un administrador.**

- Si el proceso muere o la base no responde después de que ARCA autorizó, el comprobante queda
  como `SinGuardar` hasta que se pueda guardar: el reintento con la misma clave o el proceso
  periódico lo guardan solos. Si sigue fallando, la pantalla *Configuración fiscal > Emisiones
  sin resolver* lo muestra con su motivo y el administrador usa *Reintentar la conciliación*; si
  la causa es un dato (por ejemplo un cobro eliminado) hay que corregir el dato o registrar el
  comprobante a mano, porque el CAE ya existe en ARCA.
- Si ARCA no contesta durante mucho tiempo, el intento queda `EnCurso` y la serie espera; no se
  emite a ciegas.
- Si el punto de venta se usó por fuera del sistema, un administrador sincroniza la numeración;
  lo registrado como externo no tiene receptor ni cobros.
- Mientras haya intentos sin resolver no se puede cambiar el ambiente ni quitar el certificado.
- Lo que solo se confirma con un certificado de homologación real (orden de los elementos de
  `FECompConsultar`, código 602, comportamiento de WSAA con un ticket vigente, errores 500/501) está en
  `docs/homologacion-arca.md` como procedimiento pendiente; hasta hacerlo, la emisión real
  queda bloqueada por `ARCA_PRODUCTION_ENABLED`.
- La tabla de intentos no se borra.

## Integración con la anulación de cobros: una sola fuente de verdad

La rama de liquidaciones y cobros había agregado su propia marca por emisión
(`payment_invoicing_claims`) para impedir que un cobro se anule con una emisión en vuelo.
Dos tablas que dicen lo mismo se contradicen tarde o temprano, así que **el intento de
emisión pasó a ser la única fuente de verdad** y la tabla de marcas se retiró.

- **Decisión.** Un intento con `paymentId` es la marca. Cada garantía de la marca quedó sobre
  el intento: una sola emisión viva por cobro (se comprueba antes de la cola de la serie y otra
  vez con el cobro bloqueado `FOR UPDATE`); «CAE pedido» queda escrito en el intento (`sentAt`)
  justo antes de pedirlo y, si no se puede escribir, no se pide; guardar el comprobante de un
  cobro lo bloquea, relee `voidedAt` y, si está anulado, lo guarda marcado «requiere nota de
  crédito» con aviso y auditoría y responde 409 `PAYMENT_VOIDED_DURING_INVOICING`; la anulación
  del cobro lee los intentos sin resolver de ese cobro y conserva los códigos y el contrato de
  respuesta (`PAYMENT_INVOICE_IN_PROGRESS`, `PAYMENT_INVOICE_RESULT_UNKNOWN` con `claimId` y
  `stuck`, `PAYMENT_HAS_INVOICE`); un intento con el CAE pedido nunca se da por abandonado.
- **Plazos.** Un solo juego: plazo total de la llamada a ARCA (150 s), ventana de inicio (60 s
  desde la reserva), vida máxima de una emisión y vigencia de una reserva sin CAE pedido (15
  minutos). La cola en memoria de la serie libera el turno con ese plazo más un margen.
- **Acciones de Admin.** Un solo juego de endpoints bajo `/invoices/emission-attempts`:
  listar, reintentar la conciliación (reemplaza a «recuperar»), liberar con motivo (reemplaza a
  «liberar la marca»), cerrar un simulado y guardar sin referencia. Todos exigen Admin y
  auditan. La liberación no se permite mientras el intento pueda seguir vivo.
- **Resolución al arrancar.** La conciliación periódica (cada 5 minutos) también corre al
  arrancar la API, como hacía la resolución de marcas.
- **Migración sin pérdida.** `20261129155300_retiro_de_las_marcas_de_emision_de_cobros` convierte
  cada marca vigente en un intento (`requestHash = 'marca-heredada'`, sin datos del comprobante:
  se verifica en ARCA y se libera), deja una fila de auditoría por marca migrada y recién
  entonces elimina la tabla. Las marcas ya resueltas no se migran. Un intento heredado no se
  puede reintentar (no tiene el pedido): responde un error claro y se libera a mano.
- **Alternativa descartada.** Dejar la tabla como capa fina sobre los intentos: obligaba a
  mantener dos escrituras coordinadas por cada emisión, justo lo que se quería evitar.
