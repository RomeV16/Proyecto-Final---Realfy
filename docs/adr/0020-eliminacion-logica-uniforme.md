# ADR-0020: Eliminación lógica uniforme

## Estado

Aceptado. El mecanismo entra con la lista de modelos vacía; cada modelo se suma
con sus columnas en un pedido posterior, sin volver a tocar el mecanismo.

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
  `update*`) de un modelo de la lista reciben `deletedAt: null` si su `where` no
  nombra `deletedAt`. No se puede editar algo eliminado: Prisma responde P2025, que
  cada servicio ya traduce a 404.
- **`delete` y `deleteMany`** de un modelo de la lista lanzan
  `PhysicalDeleteForbiddenError`, igual que un `delete`/`deleteMany` anidado en
  `data`. No se convierten en silencio en una actualización: eso saltearía los
  bloqueos de negocio de cada servicio (contratos abiertos, ventas) y ocultaría a
  quien borra sin darse cuenta.
- **`upsert`** lanza error si su `update` no nombra `deletedAt`: cada uno decide
  explícitamente si reactiva una fila eliminada.
- **Relaciones a-muchos**, desde cualquier modelo y a cualquier profundidad: en
  `include`, `select`, `_count` y en los filtros `some`, `every` y `none` del
  `where`, la relación hacia un modelo de la lista recibe `deletedAt: null`
  (`every` exige la condición solo a las filas vivas). El mapa de relaciones sale
  de `Prisma.dmmf.datamodel` y se arma una sola vez.
- **Relaciones a-uno** no se filtran. La ficha histórica de un contrato o de una
  liquidación sigue mostrando a la parte eliminada, marcada como tal; Prisma además
  no admite `where` en un `include` a-uno. Las comprobaciones de acceso que
  dependen de una relación a-uno se corrigen a mano.

**Vía de escape explícita.** `includeDeleted()` devuelve `{ deletedAt: undefined }`:
la clave existe, así que la extensión no agrega su filtro, y Prisma ignora el valor
`undefined` porque el generador no activa `strictUndefinedChecks` (una prueba lo
fija). `onlyDeleted()` deja solo lo eliminado; `softDeleteData(userId, via?)` y
`restoreData()` arman los datos de eliminar y restaurar. `via` guarda el id de la
fila raíz cuya eliminación arrastró a esta, para que restaurar la raíz devuelva
exactamente lo que cayó con ella.

**Montaje.** La extensión se monta sobre el cliente base y la de inmobiliaria
encima. Así `baseClient` también oculta lo eliminado, igual que el cliente de la
aplicación con el filtro de inmobiliaria salteado. Las dos extensiones solo agregan
condiciones y no tocan los mismos campos, así que el resultado no depende del
orden. La extensión solo define ganchos `query`, que no cambian los tipos del
cliente: `baseClient` se sigue exponiendo con el tipo del cliente sin extender.

**Costo.** La extensión precalcula, una vez, desde qué modelos se llega a un modelo
de la lista por alguna cadena de relaciones. Una consulta sobre un modelo que no
está en la lista ni llega a ella pasa sin recorrer nada; con la lista vacía, ninguna
consulta se recorre. Cuando hay que recorrer, se visitan solo las claves de `where`,
`include` y `select` que son relaciones, y se copia solo lo que cambia. Medido sobre
la transformación de argumentos, sin la base: unos 20 ns por consulta con la lista
vacía; con los 22 modelos previstos, de 0,1 a 1,6 µs en consultas habituales y unos
8 µs en la ficha de una persona con `_count: true`, que se expande a sus 41
relaciones a-muchos. Es tres órdenes de magnitud menos que la consulta misma.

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

**Pruebas de política.** Tres pruebas unitarias contrastan la política con el código
(`docs/pruebas.md`, «Pruebas de la política de borrado»): que la lista coincida con
el esquema, que todo `@Delete(` y todo `.delete(`/`.deleteMany(` sobre un modelo de
Prisma tenga su tratamiento declarado, que ninguna `onDelete: Cascade` cuelgue de un
modelo de la lista y que el SQL directo sobre una tabla de la lista mencione
`deletedAt` o lleve el comentario `-- incluye eliminados: <motivo>`.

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
- **Seguir con `isActive`.** No distingue "pausado" de "eliminado" en servicios y
  categorías, no registra quién ni cuándo, y no se puede aplicar de forma uniforme.

## Consecuencias

- Lo eliminado deja de aparecer en todas las lecturas sin que cada servicio lo
  recuerde, también en el portal público y en los procesos programados.
- Ver lo eliminado es siempre explícito (`includeDeleted()` u `onlyDeleted()`), y
  la búsqueda de esas llamadas muestra cada lugar que lo hace.
- Un modelo nuevo con eliminación lógica se suma a la lista junto con sus columnas,
  y las pruebas de política exigen en el mismo cambio que sus endpoints pasen a
  `soft`, que no queden cascadas colgando de él, que nadie lo borre en duro y que su
  SQL directo lo contemple.
- Las relaciones a-uno no se filtran: la ficha que muestra a una parte eliminada la
  marca en la interfaz, y un control de acceso que dependa de una relación a-uno
  tiene que mirar `deletedAt` a mano.
- No se filtran el orden por cantidad de una relación (`orderBy: { rel: { _count } }`)
  ni las actualizaciones anidadas en `data`; si alguna vez hacen falta, se agregan a
  la extensión con su prueba.
- La supresión física a pedido del titular (Ley 25.326, art. 16) queda fuera de la
  aplicación: si se aprueba, es un procedimiento de operación auditado.
