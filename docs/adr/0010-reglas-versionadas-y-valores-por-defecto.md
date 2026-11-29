# ADR-0010: Reglas versionadas del contrato y valores por defecto de la inmobiliaria

## Estado

Aceptado.

## Fecha

2026-10-31.

## Contexto

Las reglas de un alquiler (cómo y cada cuánto se ajusta, sobre qué base, con qué
rezago, qué día vence, quién cobra, qué descuento rige) vivían en columnas del
contrato (`adjustmentType`, `adjustmentPeriod`, `customAdjustmentPct`) y en
constantes del código (vencimiento, honorarios, rezago del IPC). Eso alcanzaba
mientras un contrato no cambiara, pero la administración real cambia contratos
todo el tiempo:

- una renegociación o una rebaja a mitad del contrato cambia el alquiler o la
  modalidad desde una fecha, y los períodos anteriores siguen siendo los que
  fueron;
- hay acuerdos de palabra (una prórroga sin contrato nuevo) y convenios con
  fecha de entrada en vigencia, a veces posterior a hoy;
- cada inmobiliaria tiene sus propios valores de arranque (día de vencimiento,
  comisión, honorarios, cadencia de cobranza) y hoy están fijos en el código;
- un ajuste ya calculado tiene que poder reconstruirse con las reglas que
  regían entonces, no con las de hoy.

Con columnas que se pisan, cada cambio destruye la regla anterior y deja la
historia en el registro de auditoría, de donde no se puede calcular nada.

## Decisión

Una regla se resuelve por capas: defecto, contrato, acuerdo, y las reglas del
contrato se versionan en lugar de pisarse.

- **Defecto.** `Tenant.operationalDefaults` (JSON, validado con
  `OperationalDefaultsSchema` del paquete compartido) guarda los valores de
  arranque de la inmobiliaria: vencimiento (día 10), anticipación de la
  liquidación (10 días, es decir el día 20), rezago del IPC (2 meses), comisión
  (7 %), honorarios (5 % alta, 5 % renovación, 3 % venta de construido, 5 % venta
  de lote), tasación (USD 100), umbral de anticipo (2 honorarios), cadencia de
  cobranza (primer recordatorio a los 5 días y luego cada 5) y umbrales del
  semáforo de vencimientos (rojo 30, amarillo 60). Si es nulo rigen los del
  código. Cada campo tiene su valor por defecto en el esquema, de modo que un
  JSON parcial es válido.
- **Contrato.** `ContractTermsVersion` es una foto de las reglas del contrato
  desde `validFrom`: modalidad y período de ajuste, base (`Original` o
  `Vigente`), rezago, meses fijos iniciales, porcentaje, escalones
  (`customSteps`), alquiler acordado, descuento (porcentaje o monto), día de
  vencimiento, flujo de cobro y configuración de punitorios. La clave es
  `[contractId, validFrom]`. La regla vigente a una fecha es la versión más
  reciente con `validFrom` anterior o igual (`getTermsAt`); lo que una versión
  no fija se toma del defecto (`resolveRule`).
- **Acuerdo.** `ContractAgreement` es un convenio fechado (renegociación,
  rebaja, bonificación, cambio de regla, de reparto o de cargo). Los cuatro
  primeros llevan un `termsPatch` que crea una versión nueva: copia de la
  vigente a la fecha del acuerdo más el cambio, en la misma transacción que el
  acuerdo. Un acuerdo se corrige o se borra solo si ninguna versión posterior
  depende de él.
- **Nunca se pisa la historia.** Un cambio de reglas es una versión nueva. Las
  columnas de ajuste de `contracts` quedan como la vista vigente
  desnormalizada y se actualizan en la misma transacción que crea o borra una
  versión cuando esta rige desde hoy o antes. Para un contrato sin convenios, la
  corrección directa de esas columnas (`PATCH /contracts/:id`) corrige también su
  versión inicial; con más de una versión, cambiar la modalidad por `PATCH` se
  rechaza (409 `RULES_CHANGE_REQUIRES_AGREEMENT`).
- **Períodos y fin efectivo.** `ContractPeriod` (original, renovación, prórroga)
  registra los tramos del contrato con su alquiler inicial, y `Contract` suma
  `actualEndDate` (fin real o prórroga de palabra) y `previousContractId`. El fin
  efectivo es `coalesce(actualEndDate, endDate)`. Un contrato pasado de su fin
  pactado sin fin real sigue liquidándose mientras esté `Activo` (decisión D-3):
  no hay vencimiento automático.
- **Índices estimados.** `IndexData.isEstimate` y `estimateSource` (por ejemplo
  REM) permiten cargar un valor esperado; el oficial lo reemplaza bajo la misma
  clave `[tenantId, indexType, period]`, y queda registrado qué se había estimado
  (`GET /index-data/estimates-replaced`). El cálculo de ajustes sigue usando solo
  valores oficiales hasta que el motor de ajuste use los
  estimados con ajuste provisional (`ContractAdjustment.isProvisional`,
  `trueUpOfId`); eso lo fija el ADR-0011.
- **Migración.** Cada contrato existente recibe un período original y una
  versión inicial con sus columnas de hoy: base `Vigente` (es lo que el motor
  actual hace, aplica el índice sobre el alquiler vigente), rezago 0 (el motor
  actual cierra la ventana del índice en el mes del ajuste), vencimiento el día
  10 y flujo `Partido`. El cálculo de los contratos existentes no cambia. Los
  contratos nuevos, y los importados del sistema anterior, toman el rezago de la
  inmobiliaria: 2 meses por defecto, la regla de la inmobiliaria piloto.

## Alternativas descartadas

- **Pisar las columnas y dejar la historia en la auditoría.** Es lo que había.
  Obliga a reconstruir las reglas de una fecha leyendo el registro de cambios, y
  un cambio con fecha futura no se puede expresar sin un planificador aparte.
- **Event sourcing completo** (reconstruir todo el contrato desde sus eventos).
  Resuelve la historia pero obliga a reescribir todos los lectores del contrato y
  a mantener proyecciones; para un puñado de reglas que cambian pocas veces por
  contrato es desproporcionado.
- **Guardar el cambio como una lista de modificaciones sobre el contrato** (sin
  foto completa). Obliga a replicar todos los cambios para saber la regla de una
  fecha; la foto completa hace que la consulta sea una sola búsqueda.

## Consecuencias

Positivas:

- La regla de cualquier fecha sale de una consulta, y un ajuste aplicado se puede
  reconstruir con las reglas de entonces.
- Los acuerdos con fecha futura entran sin planificador: la versión ya existe y
  rige cuando llega su fecha.
- Cada inmobiliaria cambia sus valores de arranque sin tocar el código, y un
  contrato nuevo nace con ellos.

Negativas:

- Hay dos fuentes durante la transición: las columnas del contrato y la versión
  vigente. Se mantienen en sincronía al escribir, y el cálculo de ajustes ya lee
  la versión; el resto de los lectores sigue con las columnas.
- Un acuerdo con fecha futura no actualiza las columnas hasta que se escriba
  otra versión o se edite el contrato: quien lea las columnas ve la regla
  anterior. Los lectores nuevos deben pedir la versión a la fecha.
- Los tableros y las notificaciones de vencimiento siguen leyendo `endDate`;
  pasar al fin efectivo es un cambio posterior.
- Base, rezago, escalonado y UVA se guardan pero todavía no cambian el cálculo
  (lo hacen desde el ADR-0011).

## Addendum: liquidaciones y numeración de recibos

La generación de liquidaciones lee las reglas con `pickTermsAt` a la fecha del
período (día de vencimiento, descuentos) y el alquiler con las mismas versiones y
los ajustes aplicados, no con `contracts.rentAmount`. El proceso diario usa
`leadDays` de los valores por defecto de cada inmobiliaria.

El número de recibo es una serie única por inmobiliaria (`RECIBO_LIQUIDACION` en
`document_sequences`), asignada al aprobar la liquidación (o al enviarla si se
saltó ese paso) con un solo `INSERT ... ON CONFLICT`. No se reasigna ni se
reutiliza: una liquidación anulada conserva su número, y los borradores que nunca
llegan a aprobarse no gastan número. La numeración fiscal con punto de venta, si
hace falta, es otra serie.

## Addendum: convenciones de liquidación pactables (1 de noviembre de 2026)

Cuatro criterios de la generación de liquidaciones no son una decisión técnica sino
un acuerdo entre las partes, y Manuel decidió que todo es pactable: cada uno es una
regla del contrato, versionada en `ContractTermsVersion`, con un valor por defecto
en `Tenant.operationalDefaults` (defecto, contrato y acuerdo, igual que
`dueDay`).

| Regla | Opciones (la primera es la de fábrica) |
|---|---|
| `prorationMode` | `DiasReales` (días del mes, el día de inicio cuenta), `Mes30` (mes comercial; el día 31 cuenta como 30), `SinProrrateo` (mes completo) |
| `midMonthAdjustmentMode` | `DesdePeriodoSiguiente`, `Prorrateado` (dos renglones de alquiler partidos por días, con el conteo de `prorationMode`; con `SinProrrateo` se cuentan días reales), `DesdeEsePeriodo` (todo el mes al alquiler nuevo) |
| `firstDueMode` | `DiaDeInicio` (vence el día de inicio si es posterior al vencimiento), `VencimientoMesSiguiente`, `AlFirmar` |
| `fixedDiscountProration` | `Proporcional`, `Completo` |
| `lateAdjustmentBilling` | `Retroactivo` (la diferencia de un ajuste aplicado después de emitir el mes se cobra en la próxima liquidación como cargo `AjusteRetroactivo`; no sobre un mes aprobado antes de que se guardara su base, que se revisa a mano), `SinRetroactivo` (rige desde la próxima). Addendum del 3 de noviembre de 2026, ADR-0011 |
| `upfrontBasis` | `ComisionPactada` (la comisión del contrato; sin ella, el porcentaje por defecto), `PorcentajePorDefecto` |
| `skippedAdjustmentsMode` | `NoRecuperar` (de fábrica: el primer ajuste de un contrato importado parte del último período salteado, porque el alquiler importado ya viene actualizado), `Recuperar` (acumula desde el inicio del contrato) |
| `upfrontThresholdFees` | entero de 0 a 24 comisiones mensuales; `null` = el de la inmobiliaria (2 de fábrica) |

Addendum (2 de noviembre de 2026): el centro de carga suma a las reglas del contrato el umbral de anticipo de un gasto (`upfrontThresholdFees`, opcional) y la comisión con que se mide (`upfrontBasis`), con la misma resolución defecto, contrato y convenio, a la fecha del gasto.

Addendum (3 de noviembre de 2026): `skippedAdjustmentsMode` resuelve una regla que ni el ADR-0011 ni la inmobiliaria habían definido, la de la inflación de los períodos de ajuste salteados al importar. Se tomó como valor de fábrica reproducir la práctica de la inmobiliaria piloto (el alquiler importado ya está actualizado, por lo que no se recupera) y se dejó pactable por contrato. Con cualquier ajuste ya aplicado, del cronograma o del historial importado, la ventana arranca en el último y la convención no interviene; solo decide el primer ajuste de un contrato sin ninguno. Queda pendiente de confirmar con la inmobiliaria.

Decisiones de modelado:

- Las columnas son obligatorias y su valor por defecto en la base es el
  comportamiento original, así que el backfill no cambia ninguna liquidación. Un
  contrato nuevo copia los valores de la inmobiliaria (o los del alta) a su primera
  versión; sin versión (datos viejos) rige el valor de la inmobiliaria.
- El redondeo no se pacta: centavo, mitad hacia arriba, siempre.
- `VencimientoMesSiguiente` aplica solo si el contrato empieza después del día de
  vencimiento de su primer mes y no termina en él. Ese mes no se liquida
  (`not_billed`, `DeferredToNextPeriod`) y la liquidación del mes siguiente suma su
  alquiler prorrateado como un renglón comisionable (`sourceType`
  `DeferredFirstMonth`); si el primer mes ya tenía liquidación (se generó antes de
  pactarlo) no se repite. Los descuentos de las reglas no se aplican a ese renglón.
- `AlFirmar` aplica al primer mes de cualquier contrato, empiece cuando empiece: el
  sistema no lo liquida (`not_billed`, `ChargedAtSigning`) y lo informa al generar;
  el cobro al firmar se registra fuera de la liquidación mensual.
- Un cambio de convenio no toca las liquidaciones ya generadas.
- Un contrato con convenios se cambia por convenio con fecha (`termsPatch`); sin
  convenios, se corrige en su versión inicial (`liquidationRules`).

Correcciones retroactivas: al armar la liquidación de un período, el servicio pide
a `ContractAdjustmentService.getPendingTrueUps(contractId, <mes anterior>)` las
correcciones de ajustes provisorios sin facturar y las pasa al generador como
renglones `AjusteRetroactivo` (comisionables, al locador; `sourceType`
`ContractAdjustment`). Una corrección negativa sale como `Descuento` a favor del
inquilino, porque los renglones no admiten importes negativos. La liquidación y
`markTrueUpBilled` van en la misma transacción: si la liquidación no se crea no se
marca, y dos generaciones simultáneas no la facturan dos veces. *Actualización (29 nov):*
la corrección ya no se marca; se cuenta mes por mes dentro de la transacción de la
generación, con el contrato bloqueado (ver ADR-0011).

Punitorios: opciones configurables, decidido por Manuel. La regla de punitorios
(`penaltyConfig`, de la inmobiliaria o de la versión de reglas de un contrato) lleva las
convenciones de dinero como opciones con valor por defecto: imputación del pago parcial
(`RentaPrimero`), redondeo (`Total`), base del tope (`SaldoInicioMora`) y, con la tasa del
BNA, tasa `Nominal`, 365 días y piso ante la falta de tasa. Siguen fijas: rige la regla de la
fecha de devengo para toda la mora, un pago con fecha anterior no revierte filas ya
devengadas y la condonación no frena el devengo futuro.
