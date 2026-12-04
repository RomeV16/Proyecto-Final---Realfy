# ADR-0020: Eliminación lógica uniforme

## Estado

Aceptado. El mecanismo entra con la lista de modelos vacía; cada modelo se suma
con sus columnas en un pedido posterior, sin volver a tocar el mecanismo.

Avance: persona, propiedad e interesado ya están en la lista (con proveedor, que
es su persona). Durante la transición se escribió también `isActive = false`
al eliminar, para poder volver a la versión anterior; los datos existentes se migraron desde `isActive` (lo eliminado lo
decide el estado actual, y la auditoría solo aporta fecha y autor). Después de un ciclo en el piloto, la migración
`retira_is_active_de_personas_propiedades_interesados_y_emisores` quitó `isActive` de personas, propiedades, interesados y
emisores ARCA (con una guarda que se niega si una fila estaba dada de baja solo con `isActive`), y con ella la escritura doble
y la reparación del arranque de esas filas. Donde `isActive` es una pausa (proveedor, servicio, categoría de reclamo,
plantillas, embudos, programaciones, llaves, cuentas) o el acceso del portal, la columna sigue.

Avance (30 de noviembre): plantillas de contrato, plantillas de correo y envíos
programados de reportes también están en la lista. Hasta acá se borraban en duro, así
que no hubo relleno; su `isActive` sigue significando "pausado". No se restauran desde
la interfaz. El nombre de una plantilla pasó a ser único solo entre las vivas (ver
«Índices únicos» abajo). También embudos y etapas: una etapa se elimina después de mover
a sus interesados (también los eliminados), y un embudo sin interesados vivos arrastra a
sus etapas con `deletedVia`; el tipo de embudo y el orden de etapa son únicos solo entre
los vivos. Como la clave foránea de un interesado ya no frena un alta o un cambio de etapa
que llega a la vez que la eliminación, quien elimina toma el embudo con `FOR UPDATE` y quien
pone un interesado en él lo toma vivo con `FOR SHARE` (`modules/pipelines/pipeline-lock.ts`).
Los índices cargados a mano también: el SQL directo del listado y del último valor
filtra `deletedAt`, el cálculo de ajustes lee por la extensión, y el único por
inmobiliaria, índice y período sigue completo (cargar otra vez el período reactiva la
fila con un `upsert` que pone `deletedAt: null`). También la configuración de
ARCA: el emisor (que tuvo escritura doble en `isActive`, hoy retirada), el punto de venta y el certificado. Los únicos siguen completos y dar de alta
otra vez reactiva la fila; los comprobantes leen al emisor por la relación a-uno (sin filtro)
y guardan el número de punto de venta, así que lo emitido sigue legible. Un emisor con
comprobantes sigue sin poder darse de baja. El certificado eliminado conserva la fila y su
registro de accesos pero no su material cifrado: una clave privada eliminada no se guarda.
También servicios y categorías de reclamo, con una decisión propia: hasta acá «Dar de baja»
llamaba a `DELETE` y solo apagaba `isActive`, con la fila a la vista y reactivable, así que la
pausa y la eliminación se separan (`PATCH isActive: false` pausa; `DELETE` elimina, con escritura
doble en `isActive`) y la migración no rellena nada: todo lo apagado antes queda vivo y pausado
(ante la duda, viva). El nombre de categoría pasa a único parcial; la referencia externa de un
servicio sigue completa y la importación no recrea ni reactiva uno eliminado. También las
cuentas bancarias, los poderes y los roles de una persona, sin relleno (lo quitado antes ya no existe).
El rol es la etiqueta de la persona: quitarlo no toca los contratos vigentes donde figura (dependen de
sus partes y locadores, no del rol), y asignarlo otra vez reactiva la fila (el único persona y rol sigue
completo, `ensureRole` hace `upsert` con `deletedAt: null`). La cuenta donde cobra un locador vigente de
un contrato abierto no se quita (409 `BANK_ACCOUNT_IN_USE`); la de un contrato cerrado sí, y el locador
la sigue mostrando por la relación a-uno. Esa cuenta guardada se acepta mientras no cambie (el editor de locadores no se traba); elegir una quitada es 400 `BANK_ACCOUNT_DELETED`, y reabrir el contrato (prórroga, renovación, deshacer la entrega) con un locador vigente sobre una cuenta quitada es 409 `LESSOR_BANK_ACCOUNT_DELETED`. La cuenta quitada deja de ser predeterminada y quitar o asignar toma la fila de la cuenta con cerrojo. La unión de personas marca los roles y las cuentas repetidos en
lugar de borrarlos, y sus reglas de repetidos leen también las filas eliminadas, que ocupan la clave.
También las titularidades de una propiedad y las tasaciones, sin restauración y sin relleno (hasta acá
quitarlas borraba la fila): quitar un titular o una tasación escribe `deletedAt` y `deletedById`, y la fila
sale de las fichas, de los controles de calidad de la titularidad, del cálculo de a quién se le carga lo que
no tiene contrato y de la última tasación. Ninguna de las dos tablas tiene único, así que una persona puede
volver a cargarse como titular; el honorario de una tasación eliminada conserva su `valuationId`. El
importador de propiedades, que reemplazaba el conjunto de titulares borrando, los marca y deja un `UPDATE`
con `batchId` en la auditoría. Y los borradores de liquidación (en Borrador o En Revisión; la emitida solo se anula): la fila y sus
renglones quedan con la marca, sin restauración, y el único por contrato y período pasa a
parcial para poder generar el mes otra vez (con lo que corresponde hoy; lo cargado a mano no vuelve). Los renglones no llevan
marca propia: las consultas que los leen sin pasar por la liquidación filtran por
`liquidacion: { deletedAt: null }` y el SQL directo de liquidaciones agrega
`"deletedAt" IS NULL` (defensivo). Una prueba guardiana exige que toda lectura de renglones se acote.
Por último, los adjuntos: una foto de propiedad o un documento de persona eliminado queda marcado (`deletedAt`,
`deletedById`), su archivo del almacén cifrado se da de baja en la misma transacción y el objeto no se borra, tampoco el
de una fila anterior al almacén (ya no hay borrado de objetos en la baja). Sin restauración y sin relleno. Con esto ningún
endpoint de borrado queda pendiente: lo que se quita en duro son partes internas auditadas, filas derivadas o conjuntos que se
reemplazan (`HARD_DELETE_EXCEPTIONS`), el borrado de una persona a pedido (`erase-person`) y las colas y tokens efímeros.
Los adjuntos de reclamos (`TicketAttachment`) no tienen endpoint de borrado: viven con su comentario, que nunca se elimina.

Criterio para los servicios: una búsqueda por id que lee o que opera sobre algo que ya
existe (un contrato, una cuenta corriente, un honorario, un documento) usa
`includeDeleted()`, porque lo eliminado sigue existiendo para su historia; la
comprobación de que no esté eliminado (409 `PERSON_INACTIVE`, `PROPERTY_INACTIVE`,
`LEAD_INACTIVE`) se aplica solo a los vínculos nuevos y a las escrituras sobre la propia
fila eliminada; y los listados para elegir algo nuevo excluyen lo eliminado, que es el
comportamiento por defecto de la extensión.

## Fecha

2026-11-28.

## Contexto

La revisión de la tesis pidió que ninguna eliminación sea física: lo que un usuario
elimina tiene que poder verse en los históricos y, donde corresponde, restaurarse.
Hoy conviven tres maneras de eliminar:

- **`isActive=false`** en persona, propiedad, interesado, proveedor, servicio,
  categoría de reclamo y emisor ARCA. En persona, propiedad e interesado ese campo
  solo significa "eliminado"; en servicio y categoría significa también "pausado",
  y el PATCH y el DELETE escriben el mismo campo, así que no se distinguen.
- **Borrado físico** en embudos y etapas (con cascada sobre los interesados),
  plantillas, programaciones de reportes, índices manuales, puntos de venta,
  certificado ARCA, fotos y documentos (con su archivo), cuentas bancarias, poderes,
  titularidades, roles, tasaciones y borradores de liquidación.
- **Borrado físico de partes internas**, a veces con auditoría (presupuestos de
  reclamo, repartos y comisiones de un honorario) y a veces sin ella (renglones de
  una liquidación, locadores, convenios y comisión de un contrato).

Cada servicio filtra a mano lo inactivo, y alcanza con olvidar un filtro en un
`include` anidado para que una foto eliminada aparezca en el portal público o un
rol quitado siga encontrando a la persona. Además el cliente sin filtro de
inmobiliaria (`baseClient`), que usan el portal, los procesos programados y el
cálculo de ajustes por índice, se saltea toda extensión.

## Decisión

**Una columna y una extensión.** Cada modelo con eliminación lógica lleva
`deletedAt` (fecha, opcional) y `deletedById` (texto, sin clave foránea, como
`CashMovement.createdById`). Los modelos se listan en `SOFT_DELETE_MODELS`
(`apps/api/src/common/prisma/soft-delete.ts`), y una extensión de Prisma
(`soft-delete.extension.ts`) aplica las reglas a toda consulta:

- **Lecturas y actualizaciones** (`find*`, `count`, `aggregate`, `groupBy`,
  `update*`) de un modelo de la lista reciben `deletedAt: null` salvo que su `where`
  decida sobre `deletedAt` (abajo). No se puede editar algo eliminado: Prisma
  responde P2025, que cada servicio ya traduce a 404.
- **`delete` y `deleteMany`** de un modelo de la lista lanzan
  `PhysicalDeleteForbiddenError`, igual que un `delete`/`deleteMany` anidado en
  `data`. No se convierten en silencio en una actualización: eso saltearía los
  bloqueos de negocio de cada servicio (contratos abiertos, ventas) y ocultaría a
  quien borra sin darse cuenta.
- **`upsert`**, también anidado en `data`, lanza error si su `update` no da un
  valor definido a `deletedAt`: cada uno decide explícitamente si reactiva una fila
  eliminada.
- **Escrituras anidadas** en `data` hacia un modelo de la lista: `update`,
  `updateMany` y `connect` reciben `deletedAt: null` en su `where` (un `connect` o un
  `update` hacia una fila eliminada falla en lugar de tocarla), y `connectOrCreate`,
  `set` y `disconnect` se rechazan con `SoftDeleteQueryError`, porque no se pueden
  filtrar sin cambiar su significado. Hoy el código no usa ninguna de esas formas
  hacia los modelos previstos.
- **Relaciones a-muchos**, desde cualquier modelo y a cualquier profundidad: en
  `include`, `select`, `_count` y en los filtros `some`, `every` y `none` del
  `where`, la relación hacia un modelo de la lista recibe `deletedAt: null`
  (`every` exige la condición solo a las filas vivas; un operador `undefined` no se
  toca). El mapa de relaciones sale de `Prisma.dmmf.datamodel` y se arma una sola vez.
- **Relaciones a-uno** no se filtran. La ficha histórica de un contrato o de una
  liquidación sigue mostrando a la parte eliminada, marcada como tal; Prisma además
  no admite `where` en un `include` a-uno. Las comprobaciones de acceso que
  dependen de una relación a-uno se corrigen a mano.

**Cuándo un `where` decide sobre `deletedAt`.** Cuando lo nombra con un valor
definido en su raíz o dentro de un `AND` de la raíz, a cualquier profundidad de
`AND`. Si lo nombra solo dentro de un `OR` o un `NOT`, la intención no se puede
deducir (`{ NOT: { deletedAt: null } }` y `{ OR: [{ deletedAt: null }, …] }` dan
resultados opuestos según dónde se agregue el filtro) y la consulta se rechaza con
`SoftDeleteQueryError`. La misma regla vale en los `where` anidados y en `some`,
`every` y `none`. Un `deletedAt: undefined` no cuenta como decisión: el patrón
`deletedAt: cond ? { not: null } : undefined` oculta lo eliminado en el caso por
defecto, es decir, falla cerrado.

**Vía de escape explícita.** `includeDeleted()` devuelve
`{ deletedAt: INCLUDE_DELETED }`, un `Symbol`. La extensión lo reconoce como
decisión, no agrega su filtro y lo quita antes de llamar al motor. Es un valor y no
una clave: Prisma descarta las claves `Symbol` al clonar los argumentos entre
extensiones y conserva los valores, también a través de la copia
`{ ...where }` de la extensión de inmobiliaria (lo fija una prueba contra el
motor). Si el centinela se pierde, por ejemplo con `JSON.stringify`, la clave
desaparece y la consulta vuelve a filtrar; si llegara al motor sin quitar (en un
modelo fuera de la lista), Prisma lo rechaza con `PrismaClientValidationError`.
En los dos casos falla cerrado. Va en la raíz del `where` o dentro de un `AND`;
en un modelo sin eliminación lógica es un error. `onlyDeleted()` deja solo lo
eliminado; `softDeleteData(userId, via?)` y `restoreData()` arman los datos de
eliminar y restaurar. `via` guarda el id de la fila raíz cuya eliminación arrastró
a esta, para que restaurar la raíz devuelva exactamente lo que cayó con ella.

**Montaje.** La extensión se monta sobre el cliente base y la de inmobiliaria
encima. Así `baseClient` también oculta lo eliminado, igual que el cliente de la
aplicación con el filtro de inmobiliaria salteado. Las dos extensiones solo agregan
condiciones y no tocan los mismos campos, así que el resultado no depende del
orden. La extensión solo define ganchos `query`, que no cambian los tipos del
cliente: `baseClient` se sigue exponiendo con el tipo del cliente sin extender, y
una prueba falla si la definición gana `result`, `model` o `client`.

**Costo.** Lo caro no es la regla sino la capa: Prisma clona en profundidad los
argumentos de cada consulta en cada capa de extensión. `baseClient` antes no tenía
ninguna e iba directo al motor; ahora tiene una. `client` pasa de una clonación (la
de inmobiliaria) a dos. El costo crece con el tamaño de los argumentos. La regla en
sí se precalcula una vez (desde qué modelos se llega a la lista) y, con la lista
vacía o desde un modelo sin camino hacia la lista, no recorre nada (unos 20 ns).
Medido con el cliente completo y una captura al final en lugar del motor, en la VPS
del proyecto y con ruido de unos microsegundos:

| Consulta | Capa nueva, lista vacía | Con los 22 modelos previstos |
|---|---|---|
| Listado simple (`where` de dos campos) | +1 a +4 µs (de unos 8 a unos 10 µs) | similar |
| Ficha de una persona (6 `include` y `_count: true`) | +0 a +11 µs (de unos 70 µs) | +15 a +30 µs |
| `createMany` de 1000 filas | +300 a +450 µs | +350 a +700 µs |

Como referencia, la consulta más chica contra el Postgres local tarda de 0,3 a
0,6 ms. En las consultas habituales la capa nueva queda por debajo del 5 % de la
consulta; en las cargas masivas (`createMany` grandes del importador) suma del
orden de una consulta más por cada mil filas.

**Qué se elimina y cómo.** `apps/api/src/common/prisma/delete-policy.ts` declara el
tratamiento de cada `DELETE` del API (`soft`, `internal-audited` o, mientras dure
la migración, `pending` con su destino y su pedido) y las excepciones de borrado
físico sin endpoint (`HARD_DELETE_EXCEPTIONS`), cada una con su justificación:

- **Con eliminación lógica:** personas, propiedades, interesados, proveedores (su
  persona), catálogos y configuración, adjuntos y datos de persona y propiedad, y
  borradores de liquidación.
- **Partes internas** que se quitan en duro, en la misma transacción que registra
  la fila completa en la auditoría: renglones de un borrador, repartos y comisiones
  de un honorario, locadores, convenios y comisión de un contrato, presupuestos de
  reclamo.
- **Filas derivadas** que se regeneran a partir de otras (cronograma de ajustes,
  cuotas de un depósito, reparto de una boleta, asientos no emitidos).
- **Nunca se eliminan:** contrato, liquidación emitida, pago, recibo, comprobante,
  movimiento de caja, usuario (se desactiva) e inmobiliaria.

**Cascadas.** Ninguna relación `onDelete: Cascade` cuelga de un modelo de la lista, y
ningún modelo de la lista es hijo en cascada de un padre que se borra en duro: un
borrado así se llevaría también sus filas eliminadas. Las dos excepciones están en
`CASCADE_PARENT_EXCEPTIONS`: `Tenant`, porque la baja de una inmobiliaria es borrar
su base fuera de la aplicación (`docs/privacidad-datos.md`, «Retención»), y
`Contract`, que nunca se elimina. La prueba verifica que ninguno de los dos tenga un
`DELETE` ni un borrado en el código.

**Pruebas de política.** Tres pruebas unitarias contrastan la política con el código
(`docs/pruebas.md`, «Pruebas de la política de borrado»): que la lista coincida con
el esquema; que todo `@Delete(` tenga su tratamiento declarado; que todo
`.delete(`/`.deleteMany(`, y todo borrado o enlace anidado en `data`, tenga endpoint
o excepción; las cascadas del párrafo anterior; y que el SQL directo sobre una tabla
de la lista filtre su `deletedAt` (con la tabla o su alias) o lleve el comentario
`-- incluye eliminados: <motivo>`. Ante una forma que no saben clasificar (un
decorador con una constante, un delegado guardado en una variable, SQL que no es un
texto literal) fallan en lugar de dejarla pasar.

**Pruebas que limpian.** Las pruebas de integración preparan y limpian datos con
`rawPrisma()` (`apps/api/test/helpers/raw-prisma.ts`), un cliente sin extensiones que
vive en `test/` y que el entorno de Jest cierra al terminar cada archivo. El código
de producción nunca borra en duro un modelo de la lista y no tiene ese cliente.

**Índices únicos.** Un identificador del mundo real (CUIT y referencia externa de una
persona, referencia de una propiedad o de un servicio, CUIT de un emisor, número de
punto de venta, índice por período) sigue con su único completo: una fila eliminada
sigue ocupándolo y el alta choca con ella, que es lo que permite ofrecer restaurarla en
lugar de cargar un duplicado. Un nombre que elige el usuario (plantilla de contrato,
plantilla de correo, tipo de embudo, orden de una etapa, categoría de reclamo) pasa a un
único **parcial** (`WHERE "deletedAt" IS NULL`): una plantilla eliminada
no impide crear otra con su nombre. El índice parcial conserva el nombre del completo, así
que el código que traduce P2002 a 400 `TEMPLATE_NAME_EXISTS` no cambia. Prisma no modela
índices parciales: el `@@unique` sale del esquema, un comentario `///` en el modelo
apunta a la migración que lo crea, y el control de deriva del CI no lo ve (la consulta de
índices del motor de Prisma descarta los parciales), así que no aparece como diferencia.
Las verificaciones 59, 64, 67 y 70 del ensayo de migraciones comprueban que cada índice
exista con su predicado y que no quede un único completo.

**Restauración.** Personas, propiedades, interesados y proveedores se restauran
desde la interfaz (`POST /<entidad>/:id/restore`, los mismos roles que eliminan); lo
demás vuelve al darlo de alta otra vez o no vuelve. Cada restauración bloquea primero
la misma fila que la baja y devuelve exactamente lo que cayó con el registro: el
perfil de proveedor con la misma `deletedAt` que la persona y los interesados con su
`deletedVia`. Lo que no debe reactivarse solo no se reactiva: la credencial del
portal sigue inactiva (hay que volver a invitar), los avisos publicados de una
propiedad quedan pausados y un proveedor pausado sigue pausado. Una persona unida no
se restaura. No hay columnas de restauración: el quién y el cuándo quedan en la
auditoría. El detalle por entidad está en `docs/api.md`, «Restauración».

## Alternativas descartadas

- **Meter la regla en la extensión de inmobiliaria.** No cubre `baseClient` ni los
  modelos sin `tenantId` (las etapas de un embudo, por ejemplo).
- **Convertir `delete` en una actualización.** Es lo que hacen muchos ejemplos de
  eliminación lógica con Prisma, pero se saltea las validaciones de cada servicio y
  vuelve invisible un borrado olvidado. Un error en las pruebas es más barato.
- **Filtrar en cada consulta.** Hay decenas de `include` (fotos, documentos, cuentas,
  roles, etapas); olvidar uno solo filtra datos eliminados en alguna pantalla.
- **Una marca en el contexto del pedido para incluir eliminados.** Duraría todo el
  pedido, como el bypass de inmobiliaria, y alcanzaría a otras consultas.
- **`deletedAt: undefined` como vía de escape.** Prisma ignora la clave, pero
  cualquier `deletedAt` que quede `undefined` por accidente desactivaría el filtro:
  falla abierta. El centinela solo lo produce `includeDeleted()`.
- **Adivinar la intención de un `deletedAt` dentro de `OR` o `NOT`.** Agregar el
  filtro afuera o adentro da resultados distintos, y cualquiera de las dos
  elecciones es silenciosa cuando se equivoca. Un error obliga a escribirlo claro.
- **Seguir con `isActive`.** No distingue "pausado" de "eliminado" en servicios y
  categorías, no registra quién ni cuándo, y no se puede aplicar de forma uniforme.

## Consecuencias

- Lo eliminado deja de aparecer en todas las lecturas sin que cada servicio lo
  recuerde, también en el portal público y en los procesos programados.
- Ver lo eliminado es siempre explícito (`includeDeleted()` u `onlyDeleted()` en la
  raíz del `where` o en un `AND`), y la búsqueda de esas llamadas muestra cada lugar
  que lo hace.
- Un modelo nuevo con eliminación lógica se suma a la lista junto con sus columnas,
  y las pruebas de política exigen en el mismo cambio que sus endpoints pasen a
  `soft`, que no queden cascadas colgando de él, que nadie lo borre en duro y que su
  SQL directo lo contemple.
- Las relaciones a-uno no se filtran: la ficha que muestra a una parte eliminada la
  marca en la interfaz, y un control de acceso que dependa de una relación a-uno
  tiene que mirar `deletedAt` a mano.
- Lo que la extensión no cubre, y queda a cargo de cada servicio o de las pruebas
  de política:
  - el SQL directo no pasa por la extensión: cada consulta filtra `deletedAt` a mano
    o explica por qué incluye lo eliminado, y la prueba lo exige;
  - una clave foránea escalar (`personId: …` en `data`) puede apuntar a una fila
    eliminada sin que la extensión lo vea: el servicio que la escribe comprueba que
    la fila esté viva;
  - las restricciones únicas completas y las claves foráneas `Restrict` siguen
    contando las filas eliminadas: dar de alta con el CUIT de una persona eliminada
    choca con el único, y una fila eliminada sigue impidiendo borrar a su padre;
  - el orden por cantidad de una relación (`orderBy: { rel: { _count } }`) cuenta
    también las filas eliminadas;
  - las cascadas desde un padre que se borra en duro solo se admiten desde los padres
    exceptuados (`Tenant`, `Contract`).
- La supresión física a pedido del titular (Ley 25.326, art. 16) queda fuera de la
  aplicación: si se aprueba, es un procedimiento de operación auditado.
