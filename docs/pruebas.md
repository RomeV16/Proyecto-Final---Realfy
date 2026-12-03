# Manual de pruebas

Las pruebas se organizan en cuatro niveles, con propósitos y requisitos
distintos:

| Nivel | Qué prueba | Dónde vive | Necesita |
|---|---|---|---|
| Unitarias | Servicios, controladores, guards, utilidades y los motores puros de dinero del paquete compartido, con sus dependencias sustituidas | `apps/api/src/**/*.spec.ts`, `apps/api/test/unit/`, `packages/shared/src/**/*.spec.ts` | Nada |
| Web | Funciones, hooks, componentes y pantallas de la aplicación web, y la paridad de los catálogos de mensajes | `apps/web/**/*.test.ts(x)` | Nada |
| Integración | La aplicación NestJS completa por HTTP contra una base PostgreSQL real: permisos, aislamiento, auditoría y cada módulo | `apps/api/test/**/*.e2e-spec.ts` | PostgreSQL 16 |
| Reconciliación | El ciclo mensual completo de una cartera sintética, comparado al centavo contra lo calculado a mano: primero con los motores encadenados y después cargado por la API | `packages/shared/src/reconciliation/`, `apps/api/test/e2e/reconciliacion.e2e-spec.ts` | Nada para la primera parte; PostgreSQL para la segunda |

A eso se suman el ensayo de migraciones sobre datos sintéticos, los controles de
código muerto y duplicación, y el control de tipos, que se describen en
«Integración continua». Todo corre en cada cambio contra `main`.

Este documento no repite cantidades de pruebas ni porcentajes de cobertura: cambian
con cada integración y ya se contradijeron entre documentos. La medición vigente,
con su fecha y la ejecución de la que sale, está en la tabla única de cifras de
`tesis/29-informe-final.md`, sección 9.10, y el estado de `main` después de esa
medición en `calidad/09-metricas.md`.

## Pruebas unitarias

Prueban servicios, controladores, guards y utilidades con sus dependencias
sustituidas. No necesitan base de datos ni red.

```bash
pnpm --filter @realfy/api test
```

La configuración está en `apps/api/jest.config.ts` y toma dos ubicaciones: los
archivos `*.spec.ts` que viven al lado del código en `apps/api/src`, que son la
mayoría, y los de `apps/api/test/unit`, que prueban piezas transversales cuya
ubicación natural no es un módulo.

El paquete compartido tiene su propia suite. Ahí viven los motores puros de dinero
(ajuste, liquidación, punitorios, reparto del cobro, cuenta corriente y estado de
cuenta, honorarios, depósitos) con pruebas de valores conocidos calculados a mano,
las de fechas y dinero (`date-utils`, `money`) y la suite de reconciliación:

```bash
pnpm --filter @realfy/shared test
```

Tres archivos de la suite de la API cubren decisiones de arquitectura y no lógica
de dominio:

- `src/common/filters/all-exceptions.filter.spec.ts` recorre cada rama del filtro
  global de errores: la forma del envoltorio, la preservación del código de
  dominio y del contexto adjunto, la traducción de los errores de Prisma y el
  hecho de que un error inesperado no filtre nada al cliente (ADR-0005).
- `test/unit/prisma-tenant.extension.spec.ts` verifica la extensión de
  aislamiento operación por operación (lectura, creación, actualización, borrado,
  `upsert`, agregaciones) y que sin inmobiliaria en el contexto la consulta se
  rechace en lugar de ejecutarse (ADR-0006).
- `test/unit/credentials-throttle.spec.ts` verifica que los endpoints que reciben
  credenciales lleven el límite estricto de intentos, que es lo que la suite de
  integración no puede comprobar porque corre con el límite apagado.

Las plantillas de PDF se sustituyen por dobles (`test/mocks/`) para que las
pruebas no dependan de la carga de fuentes.

### Pruebas de la política de borrado

La eliminación lógica (ADR-0020) se sostiene con tres pruebas de `test/unit` que
contrastan la política con el código, sin base de datos:

- `soft-delete.extension.spec.ts` prueba la extensión con una lista de modelos de
  prueba sobre el esquema real: la regla de cada operación; cuándo un `where` decide
  sobre `deletedAt` (raíz o `AND`) y el error si solo lo nombra dentro de `OR` o
  `NOT`; el centinela de `includeDeleted()` y que un `deletedAt: undefined` filtre;
  el rechazo de `delete`, `deleteMany`, los borrados anidados y el `upsert` que no
  decide sobre `deletedAt`; las escrituras anidadas (`update`, `updateMany` y
  `connect` filtrados, `connectOrCreate`, `set` y `disconnect` rechazados); el filtro
  de las relaciones a-muchos en `include`, `select`, `_count`, `some`, `every` y
  `none` (y que las a-uno quedan igual); y el montaje sobre un cliente de Prisma real
  en los dos órdenes respecto del filtro de inmobiliaria, con el bypass activo y en
  `baseClient`. Los argumentos se capturan con una extensión agregada al final,
  antes del motor.
- `soft-delete-models.spec.ts` compara `SOFT_DELETE_MODELS` con el esquema: cada
  modelo de la lista tiene `deletedAt` y `deletedById` opcionales, y ninguno fuera
  de ella tiene `deletedAt` ni `deletedVia`.
- `delete-policy.spec.ts` contrasta `src/common/prisma/delete-policy.ts` con las
  fuentes: todo `@Delete(` de `src` (con el prefijo de su `@Controller`, en cualquier
  archivo) figura en `DELETE_ENDPOINTS` y nada más; lo marcado `soft` está en la
  lista y un modelo de la lista solo tiene endpoints `soft`; todo
  `.delete(`/`.deleteMany(` sobre un modelo de Prisma, y todo borrado o enlace
  anidado en `data`, tiene endpoint o excepción justificada, y una excepción sin
  borrados en el código sobra; ninguna `onDelete: Cascade` cuelga de un modelo de la
  lista ni llega a él desde un padre que se borra en duro, salvo los de
  `CASCADE_PARENT_EXCEPTIONS`; y el SQL directo que nombra una de sus tablas filtra
  el `deletedAt` de esa tabla (con su nombre o su alias, o sin calificar si es la
  única del fragmento) o lleva `-- incluye eliminados: <motivo>`.

Ante una forma que no sabe clasificar (un `@Delete` con una constante o un arreglo,
un delegado guardado en una variable o desestructurado, `$queryRawUnsafe` con una
variable, `Prisma.raw`), `delete-policy.spec.ts` falla en lugar de dejarla pasar;
cada caso legítimo se justifica en su lista de excepciones.

Contra la base real, `e2e/eliminacion-logica.e2e-spec.ts` prueba los modelos que ya
están en la lista (persona, propiedad, interesado y, a través de su persona, el
proveedor) con sus columnas: qué desaparece de listados, búsqueda, panel y portal
público; qué sigue en las fichas históricas con `deletedAt`; el parámetro `deleted`
con sus roles y la equivalencia del `isActive` anterior; el alta bloqueada por el CUIT
o la referencia de un eliminado; los interesados que caen con su persona; la unión;
el portal; y que `delete`, `deleteMany` y `findUnique` o `update` por clave única se
comportan como dice el ADR en el cliente de la aplicación y en `baseClient`. Plantillas de contrato, plantillas de correo y envíos programados
tienen su propio archivo (`e2e/eliminacion-logica-plantillas.e2e-spec.ts`), con el único de nombre
parcial contra el motor real.

Con la lista vacía varias comprobaciones no encuentran nada que revisar, así que
cada una tiene además un caso con entradas sintéticas que la hace fallar. Agregar
un modelo a `SOFT_DELETE_MODELS` sin sus columnas, con un endpoint `pending`, con
una cascada o con SQL directo sin `deletedAt` pone la suite en rojo.

### Limpieza de datos en las pruebas de integración

Las pruebas limpian con el cliente sin extensiones; el código de producción nunca.
`cleanDatabase` y los borrados de preparación de los e2e usan `rawPrisma()`
(`apps/api/test/helpers/raw-prisma.ts`), porque la eliminación lógica rechaza el
borrado físico de sus modelos también en `PrismaService.baseClient`. El cliente se
crea al primer uso, uno por archivo, y el entorno `test/setup/e2e-environment.js` lo
cierra cuando el archivo termina (después de todos sus `afterAll`, para que ninguna
limpieza tardía lo vuelva a abrir). Ese cliente vive en `test/` y no está al alcance
de `src/`.

### Zona horaria fija

Jest fija `TZ=UTC` en un `globalSetup` (`apps/api/test/setup/utc.js` y
`packages/shared/test-utc.js`), sin importar la zona de la máquina. Los cálculos
de períodos y vencimientos dependen de ella: antes de fijarla, la prueba de flujo
de caja de `reports.service.spec.ts` fallaba en una máquina con
`America/Argentina/Buenos_Aires` y pasaba en el pipeline (UTC). Es el hallazgo
registrado en `docs/calidad/09-metricas.md`, y ahora lo cubre CP-73. El mismo
`globalSetup` aplica a las pruebas del módulo, a las de contrato y a las de
integración.

Fijar la zona hace reproducibles las pruebas, pero no vuelve correcto el código en
otra zona. Para eso hay dos mecanismos:

- Los casos de CP-131 (`reports.service.spec.ts`, `liquidaciones-periodos.spec.ts`,
  `renditions-periodos.spec.ts`, `liquidaciones/email.service.spec.ts`) asignan
  `process.env.TZ = 'America/Argentina/Buenos_Aires'` en `beforeAll` y lo restauran en
  `afterAll`. Jest entrega a cada archivo una copia de `process.env`, así que el
  entorno `apps/api/test/setup/tz-environment.js` reenvía esa asignación al proceso
  real. Corren en la suite normal y fallan si alguien vuelve a armar un período en
  hora local.
- `pnpm --filter @realfy/api test:tz-ar` corre toda la suite unitaria de la API con el
  proceso en esa zona (`JEST_TZ` reemplaza el `UTC` del `globalSetup`). Sirve para
  detectar código sensible a la zona en pruebas que no la fijan por su cuenta.

### Cobertura

```bash
pnpm --filter @realfy/api test:coverage
```

El piso vigente está declarado en `apps/api/jest.config.ts` y es de 38 % de
líneas, funciones y sentencias, y 27 % de ramas. Es un piso, no una meta: se
fijó unos puntos por debajo de lo que las suites cubrían entonces (42,07 % de
líneas, 43,22 % de funciones, 31,69 % de ramas y 42,03 % de sentencias), de modo
que la integración continua se pone en rojo cuando la cobertura baja, no cuando
alguien no llega a un número aspiracional. Con el piloto la cobertura real subió
muy por encima del piso (la medición vigente está en la tabla única citada al
principio). Si el piso se sube, tiene que ser porque la cobertura real subió
primero.

El paquete compartido y la web suben su propio informe de cobertura, y SonarCloud
exige además un 80 % sobre el código nuevo de cada cambio, web incluida.

## Pruebas de la aplicación web

La web usa [vitest](https://vitest.dev) (entorno `node` por defecto, el alias `@/`
apunta a `src/`). Prueba funciones y hooks de `src/lib`, los componentes base y las
pantallas: un archivo de prueba de una pantalla declara
`// @vitest-environment jsdom` en su primera línea y la renderiza con Testing
Library, con la API sustituida. No hay pruebas de navegador.

```bash
pnpm --filter @realfy/web test            # una corrida
pnpm --filter @realfy/web test:coverage   # con cobertura (lcov y resumen JSON en apps/web/coverage)
```

- Las pruebas de `lib` viven al lado del código, con la terminación `.test.ts`.
- `apps/web/test/i18n-parity.spec.ts` es CP-72: aplana `es.json` y `en.json`,
  exige que tengan exactamente las mismas claves y que ninguna tenga el texto
  vacío. Si falla, el mensaje lista las claves que faltan en cada idioma.
- `apps/web/test/i18n-glosario.spec.ts` es **CP-1550 a CP-1554**: exige que ningún
  texto de `en.json` repita el de `es.json` fuera de una lista explícita de los
  que se escriben igual en los dos idiomas, por valor (siglas, nombres propios, «Total»), que
  ambos idiomas usen las mismas variables, que ningún texto use una variante que
  el glosario descarta (`docs/glosario.md`) y que cada opción de `IndexType`,
  `ContractAgreementKind` y `NotificationType` tenga su rótulo.

## Control de tipos

La compilación de Nest y la de `tsc` excluyen los archivos de prueba, de modo que
un error de tipos en un spec solo aparecía al ejecutarlo. Cada paquete tiene un
`tsconfig.typecheck.json` que los incluye y un script. Los tipos de la API se
verifican con `apps/api/tsconfig.typecheck.json`, que incluye `src/`, `test/` (los
e2e y sus ayudas) y los `jest.*.ts`; `pnpm --filter @realfy/api build` solo revisa
`src/`:

```bash
pnpm typecheck      # los tres paquetes, vía turbo
pnpm --filter @realfy/api typecheck
```

En la API se necesita el paquete compartido compilado y el cliente de Prisma
generado.

## Pruebas de integración

Levantan la aplicación NestJS completa, con sus guards, su filtro de errores, su
extensión de aislamiento y su cliente de Prisma, y le pegan por HTTP con
`supertest`. Recorren el camino entero: petición, autenticación, contexto de
inmobiliaria, servicio, base de datos y respuesta.

Necesitan una base PostgreSQL propia y vacía. No una base de desarrollo con datos
adentro: los casos limpian las tablas entre pruebas, en orden de dependencia, así
que apuntarlas a una base con datos reales los borra.

```bash
createdb realfy_e2e
cd apps/api
export DATABASE_URL=postgresql://localhost:5432/realfy_e2e
npx prisma migrate deploy
NODE_ENV=test RATE_LIMIT_DISABLED=1 pnpm test:e2e
```

Desde la raíz del monorepo, `pnpm test:e2e` es un atajo al mismo comando.

Las dos variables del último paso no son opcionales. `RATE_LIMIT_DISABLED=1`
apaga el límite de peticiones, que de otro modo corta la suite con 429: cada caso
abre su propia sesión contra el mismo host, y el límite de los endpoints de
ingreso es de cinco intentos por minuto. La variable se ignora cuando
`NODE_ENV=production`, a propósito, para que un entorno mal cargado no deje la
API sin límite en producción. `NODE_ENV=test` habilita además la compuerta que
permite disparar a mano la corrida de punitorios sin esperar al planificador.

La configuración (`apps/api/test/jest-e2e.json`) fija un solo trabajador y un
tiempo máximo de treinta segundos por caso. Son 94 archivos `*.e2e-spec.ts`: cuatro en la raíz de
`apps/api/test` y 90 en `apps/api/test/e2e`. La tabla de abajo los lista todos. El trabajador único es necesario: las
pruebas comparten la base, y en paralelo se pisarían entre ellas.

En el pipeline la suite corre con cobertura (`pnpm --filter @realfy/api
test:e2e:coverage`, informe en `apps/api/coverage-e2e/`), repartida en tres tandas
que corren en paralelo, cada una en su máquina y con su base
(`--shard=<n>/3`, «Integración continua»). Buena parte de los
servicios solo se ejercita contra la base real, así que SonarCloud suma los
informes de las tres tandas al de las unitarias para medir la cobertura del código
nuevo. Por eso el trabajo de Sonar espera a que termine el e2e.

Para reproducir en local una tanda tal como corre en el pipeline:

```bash
NODE_ENV=test RATE_LIMIT_DISABLED=1 pnpm --filter @realfy/api test:e2e:coverage --shard=3/3
```

`--listTests --shard=<n>/3` lista los archivos de cada tanda sin correrlos. Ningún
archivo depende de lo que deja otro, así que el reparto no cambia el resultado:
91 empiezan y terminan limpiando la base (`cleanDatabase`), y los otros tres
(`correlation-id`, `clave-maestra-de-datos` y `eliminacion-logica-mecanismo`) no
leen datos de negocio o crean y borran solo los suyos. Las tablas que
`cleanDatabase` no recorre se borran en cascada con la inmobiliaria o, como el
testigo de la clave de datos, las escribe la propia aplicación al arrancar. Dentro
de una tanda el orden sigue siendo el de Jest (por tamaño de archivo sin
historial).

### Qué cubre cada suite

Los archivos que están en la raíz de `apps/api/test` cubren comportamientos
transversales; los de `apps/api/test/e2e`, un módulo o un circuito cada uno. La
tabla empieza con las suites de la primera versión y sigue con las que sumó el
piloto.

| Suite | Qué verifica |
|---|---|
| `tenant-isolation.e2e-spec.ts` | Dos inmobiliarias con datos propios recorren los endpoints sensibles y ninguna llega a los datos de la otra. |
| `rbac.e2e-spec.ts` | Cada rol alcanza lo que le corresponde y recibe 403 en lo que no. |
| `audit-trail.e2e-spec.ts` | Las operaciones sensibles dejan traza con el usuario y la entidad afectada. |
| `invitation-flow.e2e-spec.ts` | Invitación de un usuario, aceptación y definición de contraseña. |
| `e2e/smoke.e2e-spec.ts` | La aplicación levanta, el punto de salud responde y el circuito de sesión funciona. |
| `e2e/properties.e2e-spec.ts` | Alta, edición, operaciones, transiciones de estado, media y bloqueo de la baja con contratos activos. |
| `e2e/persons.e2e-spec.ts` | Personas, sus roles múltiples y sus documentos. |
| `e2e/contracts.e2e-spec.ts` | Alta de contratos con partes y garantías, y validación de monto y fechas. |
| `e2e/contracts-lifecycle.e2e-spec.ts` | El ciclo de vida del contrato hasta la rescisión y el resumen de cierre. |
| `e2e/contract-templates.e2e-spec.ts` | Plantillas y generación del documento del contrato. |
| `e2e/plantillas-completas.e2e-spec.ts` | Plantillas de contrato con listas, condicionales y variables sobre un contrato con varios locatarios, garantes y locadores. |
| `e2e/index-data.e2e-spec.ts` | Carga de índices y cálculo y aplicación de ajustes. |
| `e2e/liquidaciones.e2e-spec.ts` | Generación del mes, líneas, transiciones de estado y pagos, incluido el rechazo del que supera el saldo. |
| `e2e/penalties.e2e-spec.ts` | Cálculo de punitorios, morosos y condonación. |
| `e2e/invoices.e2e-spec.ts` | Emisión de facturas con ARCA simulado: numeración correlativa, dos emisores con el mismo punto de venta, tipo y número, idempotencia, aislamiento y emisor obligatorio. |
| `e2e/renditions.e2e-spec.ts` | Rendición al propietario, comisión, conceptos y envío. |
| `e2e/services.e2e-spec.ts` | Servicios de la propiedad y sus pagos. |
| `e2e/tickets.e2e-spec.ts` | Circuito de reclamos, transiciones, comentarios y asignación de proveedor. |
| `e2e/tickets-backoffice.e2e-spec.ts` | Reclamos del equipo: transiciones con precondición (proveedor y estimado), usuarios asignables y aviso al asignado, listado ordenado por vencidos, abiertos y cerrados, filtros por responsable, propiedad, categoría y texto, fotos del comentario con su visibilidad y alta o reactivación de categorías. |
| `e2e/providers.e2e-spec.ts` | Proveedores, filtros por rubro y zona, y orden de los candidatos para un reclamo. |
| `e2e/leads.e2e-spec.ts` | Interesados, conversión y descarte. |
| `e2e/pipelines.e2e-spec.ts` | Embudos, etapas y reordenamiento. |
| `e2e/pipelines-sin-perdida.e2e-spec.ts` | Eliminar una etapa o un embudo con interesados: destino obligatorio, conteo, bitácora y base en `Restrict`. |
| `e2e/interactions.e2e-spec.ts` | Interacciones y visitas sobre un interesado. |
| `e2e/scoring.e2e-spec.ts` | Configuración de pesos y cálculo del puntaje en el servidor. |
| `e2e/valuations.e2e-spec.ts` | Tasaciones y comparables de la cartera. |
| `e2e/dashboard.e2e-spec.ts` | Métricas del panel y su restricción por rol. |
| `e2e/reports.e2e-spec.ts` | Los seis reportes, sus filtros y sus formatos de descarga. |
| `e2e/import-export.e2e-spec.ts` | Subida, mapeo, validación fila por fila y confirmación. |
| `e2e/email-templates.e2e-spec.ts` | Plantillas de correo, previsualización y envío a un interesado. |
| `e2e/notifications.e2e-spec.ts` | Generación de avisos y su marcado como leídos. |
| `e2e/portal-auth.e2e-spec.ts` | Invitación al portal, definición de contraseña, ingreso, rotación del token de refresco y rechazo de tokens del ámbito equivocado. |
| `e2e/portal.e2e-spec.ts` | El inquilino ve su contrato y sus liquidaciones, y solo las suyas. |
| `e2e/altas-y-sesion-del-portal.e2e-spec.ts` | Proveedores que rechazan campos ajenos y validan el CUIT, CUIT en una sola forma, responsable de un interesado, correo del equipo sin distinguir mayúsculas y, del portal: renovación de sesión, liquidaciones emitidas con lista cerrada de campos, baja de la credencial en el pedido siguiente y correo del ingreso. |
| `e2e/portal-tickets.e2e-spec.ts` | El inquilino abre un reclamo, lo comenta y lo ve en su listado. |
| `e2e/public.e2e-spec.ts` | El micrositio sin sesión: perfil por slug, catálogo con solo las propiedades disponibles, ficha no publicada y consulta que entra como interesado. |
| `e2e/index-data-scraper.e2e-spec.ts` | Los índices obtenidos automáticamente son visibles para la inmobiliaria y alimentan el ajuste sin carga manual. |
| `e2e/index-data-backfill.e2e-spec.ts` | Carga del histórico de ICL y UVA de la serie de sistema por rango de fechas, con el lector del BCRA real y la red sustituida. |
| `e2e/correlation-id.e2e-spec.ts` | Cada respuesta lleva su identificador de correlación y los errores lo incluyen en el cuerpo. |
| `e2e/clave-maestra-de-datos.e2e-spec.ts` | Arranque con la clave maestra de datos: el testigo se guarda y la salud queda lista; otra clave contra la misma base da 503 sin cortar el resto de la API. |
| `e2e/users-management.e2e-spec.ts` | Usuarios, invitaciones, roles, baja, cambio y recupero de contraseña. |
| `e2e/read-policy.e2e-spec.ts` | La política de lectura por rol: qué datos sensibles ve cada rol y que falla cerrado. |
| `e2e/roles-multiples.e2e-spec.ts` | Un usuario con varios roles: permisos, política de lectura y enmascarado por unión; reparto rotativo y asignables; nunca sin un Admin (también con dos quitas a la vez); `GET /auth/me`, tokens viejos y del portal; el disparador que mantiene `role` y `roles`. |
| `e2e/datos-sensibles-barrido.e2e-spec.ts` | Barrido de datos sensibles: con documentos y cuentas ocultos a los roles restringidos, recorre cada ruta GET que el registro de roles les permite (JSON, CSV, Excel y el texto de los PDF) y falla si aparece un DNI, CUIT, CBU, alias o banco centinela fuera de las excepciones declaradas con `@UnmaskedReads`; también el portal, lo público, las altas y ediciones que devuelven fichas (persona, proveedor, interesado, contrato, locadores) y las altas con un CUIT ajeno. Las rutas GET que no logra recorrer con el Admin tienen que estar en su lista congelada, con su motivo. `test/unit/unmasked-reads.spec.ts` exige que toda ruta con `@UnmaskedReads` tenga un `@ReadResource` o declare `@NotPersonData`. |
| `e2e/persons-datos.e2e-spec.ts` | Datos de persona, cuentas bancarias y referencias externas. |
| `e2e/locadores-apoderados.e2e-spec.ts` | Locadores con porcentaje de cobro, apoderados y titularidad. |
| `e2e/contract-activation.e2e-spec.ts` | Activación del contrato, con sus permisos y su aislamiento. |
| `e2e/reglas-del-contrato.e2e-spec.ts` | Reglas versionadas, acuerdos y valores por defecto de la inmobiliaria. |
| `e2e/ajuste-masivo.e2e-spec.ts` | Ajustes del mes: proceso diario, aplicación masiva, provisorios y corrección. |
| `e2e/ajuste-del-mes-en-la-liquidacion.e2e-spec.ts` | El ajuste que vence en el mes se aplica antes de liquidarlo, la liquidación queda bloqueada si falta el índice y un ajuste posterior recalcula los borradores. |
| `e2e/alquiler-conforme-al-contrato.e2e-spec.ts` | El alquiler y las bonificaciones del borrador frente a lo que corresponde por contrato: alquiler de más, de menos o con otro importe, mes partido, primer mes diferido y dos bonificaciones; restablecer lo calculado y confirmar los importes con su huella; recálculo tras uno y dos ajustes, mantenimiento de los borradores salteados, carreras con la aprobación y entre recálculos, envío de una aprobada y aprobación en lote; la corrección de un provisorio mes por mes, con bonificaciones porcentuales, con un cobro anulado y con la liquidación que traía la diferencia anulada. |
| `e2e/correccion-de-provisorios.e2e-spec.ts` | La corrección de un ajuste provisorio de punta a punta con los casos de la quinta revisión: la cuenta termina en el ajuste siguiente, se mide contra lo que correspondía al aprobar (una confirmación no se revierte; la casilla de cobrar la diferencia con el definitivo), respeta la convención sin retroactivo, reconoce cargos cancelados y cobrados por adelantado, no cobra dos veces con generaciones simultáneas ni con un saldo en carrera (con barrera), no queda en silencio sin próxima liquidación (cargo o saldo), no toca los meses aprobados antes del cambio (ni la generación ni un cargo tardío: quedan para revisar a mano, con una sugerencia que descuenta lo cobrado por el mecanismo anterior atribuido a cada mes, y se resuelven convirtiéndolos en un cargo o saldándolos, los cubiertos en 0 de a varios; sin dónde cobrar después del egreso no se crean cargos) y lista lo que cobraría la próxima generación; lo cobrado en el egreso, la casilla con otra rebaja, el ajuste tardío en los dos órdenes, sin retroactivo un provisorio aplicado después de aprobar, el cargo de una diferencia anulado como saldo (uno vigente por mes, que al deshacerse reactiva el cargo, también fuera de un tramo) y créditos del centro de carga. |
| `e2e/prorroga-y-lote.e2e-spec.ts` | Prórroga de palabra y aplicación masiva de ajustes sobre contratos importados. |
| `e2e/generador-de-liquidaciones.e2e-spec.ts` | Generación del mes con alquiler a la fecha, fin efectivo, prorrateo y recibo numerado. |
| `e2e/boletas-y-reglas.e2e-spec.ts` | Boletas de servicios y reglas de traslado a los tres pagadores. |
| `e2e/boletas-automaticas.e2e-spec.ts` | Obtención automática de boletas: ingreso por archivo y por mail, servicio con proveedor del catálogo, permisos y aislamiento. |
| `e2e/centro-de-carga.e2e-spec.ts` | Cargos al inquilino o al locador, cuotas, devoluciones y anticipo. |
| `e2e/punitorios-en-la-liquidacion.e2e-spec.ts` | Punitorio en la liquidación siguiente, cobro con punitorios al instante y condonación. |
| `e2e/caja-y-cobros.e2e-spec.ts` | Cobro en los tres flujos, caja y banco, recibo numerado, custodia, compensaciones y conversiones. |
| `e2e/saldo-inicial-custodia.e2e-spec.ts` | Saldo inicial de caja, banco y custodia (pesos, dólares y euros): permisos, idempotencia, corrección con auditoría, validaciones y aislamiento. |
| `e2e/cuenta-corriente.e2e-spec.ts` | Cuenta corriente del locador, estado de cuenta mensual, saldo inicial y pago al locador. |
| `e2e/import-batches.e2e-spec.ts` | Importación por lotes desde el sistema anterior: ensayo sin escritura, idempotencia y registro por fila. |
| `e2e/import-batches-cronograma.e2e-spec.ts` | Cronograma de ajustes de los contratos importados: período según la fecha, períodos vencidos aplicables y reenvío del lote. |
| `e2e/data-quality.e2e-spec.ts` | Panel de calidad de datos y unión auditada de personas. |
| `e2e/eliminacion-logica.e2e-spec.ts` | Eliminación lógica de personas, propiedades, interesados y proveedores: listados, históricos, roles, alta bloqueada, arrastre de interesados, unión, portal y borrado físico rechazado. |
| `e2e/vencimientos.e2e-spec.ts` | Semáforo y seguimientos, prórroga de palabra y renovación. |
| `e2e/depositos.e2e-spec.ts` | Depósitos con sus cuotas y liquidación de egreso. |
| `e2e/honorarios.e2e-spec.ts` | Honorarios de alta, renovación, venta y tasación, cuotas y comisiones del personal. |
| `e2e/incidencias.e2e-spec.ts` | Reparaciones: preautorización, presupuesto, pago al proveedor e imputación. |
| `e2e/contratos-correccion.e2e-spec.ts` | Corrección de contratos: el ciclo de ajustes con la forma que lee la web, la edición de un borrador y de un contrato en curso, las partes y garantías y el resumen de cierre. |
| `e2e/contratos-revision.e2e-spec.ts` | Segunda revisión de la corrección de contratos: el PATCH solo archiva, la prórroga solo por su acción, el bloqueo del contrato como primer paso de cada escritura (con el cruce forzado) y las piezas derivadas del borrador. |
| `e2e/contratos-entrega.e2e-spec.ts` | La entrega de la propiedad y deshacerla (con el borrador del mes recalculado), deshacer una prórroga, `CONTRACT_BUSY`, el importador sin atajos y los cruces con barrera sobre el bloqueo del contrato. |
| `e2e/panel-y-reportes-con-cobros-anulados.e2e-spec.ts` | Ningún número del panel ni de los reportes cuenta un cobro anulado ni una liquidación cerrada sin cobro como cobrada. |
| `e2e/recibo-y-bajas-en-cascada.e2e-spec.ts` | El PDF de la liquidación se titula «LIQUIDACIÓN» (nunca recibo) con su estado, los cobros registrados y el saldo, y la baja de una persona se lleva su perfil de proveedor y su credencial del portal. |
| `e2e/facturacion-de-punta-a-punta.e2e-spec.ts` | Facturación electrónica con ARCA simulado desde el cuerpo exacto del asistente de Nueva factura (facturas A, B y C, notas de crédito y débito asociadas): reintentos, tope de la nota de crédito, emisores, certificado (ambiente y reemplazo) y Libro IVA. |
| `e2e/facturacion-tras-el-despliegue.e2e-spec.ts` | Lo que apareció al desplegar la facturación en demo, por HTTP y con ARCA simulado: un cobro con su factura acreditada solo en parte, «Anular» repetido con la misma clave, la vista previa de una nota por más de lo pendiente, la auditoría de un reintento y las sumas del panel fiscal y de los reportes. |
| `e2e/facturacion-con-reserva.e2e-spec.ts` | Emisión con reserva del número y conciliación sobre una base real y el simulador de ARCA: rechazo y tiempos de espera antes y después de autorizar. |
| `e2e/facturacion-por-cuenta-del-locador.e2e-spec.ts` | Emisión con emisor delegado y ARCA simulado, idempotencia, cola y notas de crédito. |
| `e2e/mensajeria.e2e-spec.ts` | Bandeja de salida, modos de envío, consentimiento y webhooks, con proveedores de prueba. |
| `e2e/cobranza.e2e-spec.ts` | Cobranza escalonada en un día simulado: recordatorios, prejudicial y carta documento en borrador. |
| `e2e/bandeja.e2e-spec.ts` | Bandeja de consultas: ingreso por WhatsApp, mail, micrositio y llamadas, responsable, plazo de primera respuesta y autorrespuesta, con proveedores de prueba. |
| `e2e/publicacion.e2e-spec.ts` | Estado por portal, aviso para copiar y micrositio sin datos privados. |
| `e2e/ventas-y-llaves.e2e-spec.ts` | Operaciones de venta, señas, documentación y movimientos de llaves. |
| `e2e/listados-y-filtros.e2e-spec.ts` | Listados con filtros múltiples y búsqueda: personas (varios roles; nombre completo en cualquier orden, DNI, correo y teléfono), propiedades, contratos (también por garante) y Locadores con saldo cero, con orden estable y paginación sin repetidos ni saltos. |
| `e2e/busqueda-sin-acentos.e2e-spec.ts` | Búsqueda sin acentos, eñes ni mayúsculas, con espacios dobles, en personas, propiedades (dirección), interesados y proveedores; el nombre cambiado se busca con el nuevo; los comodines se buscan como texto. |
| `e2e/eliminados.e2e-spec.ts` | Lo eliminado no aparece en los listados ni en el panel, no se puede usar en altas nuevas (409) y la baja se bloquea con contratos o ventas abiertas. |
| `e2e/restauracion.e2e-spec.ts` | Restauración de personas, propiedades, interesados y proveedores: qué vuelve y qué no (perfil de proveedor, interesados arrastrados, portal, avisos pausados), persona unida, CUIT o DNI de otra viva, roles, otra inmobiliaria, y las carreras con un alta, una unión y un doble clic, con barrera. |
| `e2e/documentos-de-persona.e2e-spec.ts`, `e2e/fotos-de-propiedades.e2e-spec.ts` | Incluyen la eliminación lógica de documentos (CP-4734, CP-4735) y fotos (CP-4736): fila marcada, fuera de ficha y galería, objeto conservado. |
| `e2e/eliminacion-logica-mecanismo.e2e-spec.ts` | La extensión de eliminación lógica sobre la base real: transacciones, centinela de `includeDeleted()` y formas de escritura anidada que acepta el motor. |
| `e2e/eliminacion-logica-embudos.e2e-spec.ts` | Eliminación lógica de embudos y etapas: la etapa se elimina después de mover a sus interesados, el embudo sin interesados vivos arrastra a sus etapas (`deletedVia`), el tipo y el orden quedan libres, la restauración de un interesado de un embudo eliminado da 409, y las carreras contra un alta y un cambio de etapa con barrera. |
| `e2e/eliminacion-logica-datos-de-persona.e2e-spec.ts` | Cuentas bancarias, poderes y roles: quitarlos los marca con quién y cuándo y los saca de la ficha y de todo lo nuevo (cuenta de cobro, cobrador, rol para un contrato), la cuenta de cobro de un contrato abierto no se quita y la de uno cerrado se sigue mostrando marcada, quitar un rol no toca los contratos vigentes, asignarlo otra vez (o dar de alta otra vez al proveedor) reactiva la fila, la unión marca lo repetido y se lleva lo quitado, y no hay borrado físico. |
| `e2e/eliminacion-logica-titularidades.e2e-spec.ts` | Eliminación lógica de titularidades y tasaciones: la fila queda con quién y cuándo, sale de la ficha, de los controles de calidad y de la última tasación de los comparables, una persona se vuelve a cargar como titular, una tasación eliminada no sirve para un honorario nuevo pero el ya cobrado la conserva, el importador de propiedades marca lo que reemplaza con el lote en la auditoría y no hay borrado físico. |
| `e2e/eliminacion-logica-borradores.e2e-spec.ts` | Eliminación lógica de borradores de liquidación: la fila y sus renglones quedan con quién y cuándo, fuera de listado, ficha y operaciones (404), el mes se genera de nuevo con el mismo resultado (único parcial por contrato y período), la auditoría guarda el borrador con sus renglones y los cargos vuelven a Pendiente, una emitida solo se anula y no hay borrado físico. |
| `e2e/eliminacion-logica-servicios.e2e-spec.ts` | Servicios y categorías de reclamo: dar de baja pausa (a la vista, reactivable) y eliminar es otra cosa (fuera de listados y altas, sin reactivar, el nombre de la categoría queda libre, lo que ya los usaba no cambia), sin borrado físico. |
| `e2e/eliminacion-logica-arca.e2e-spec.ts` | Eliminación lógica del emisor, el punto de venta y el certificado ARCA, con ARCA simulado: baja y reactivación sobre la misma fila, un emisor con comprobantes que no se da de baja, comprobantes legibles (detalle, listado y PDF) con el emisor dado de baja o el punto de venta eliminado, certificado sin material cifrado y sin borrado físico. |
| `e2e/eliminacion-logica-indices.e2e-spec.ts` | Eliminación lógica de los índices cargados a mano: el listado y el último valor (SQL directo) y el cálculo de ajustes vuelven al valor del sistema, cargar otra vez el período reactiva la fila y no hay borrado físico. |
| `e2e/eliminacion-logica-plantillas.e2e-spec.ts` | Eliminación lógica de plantillas de contrato, plantillas de correo y envíos programados: la fila queda con quién y cuándo, sale de listados, fichas, generación de documentos y del proceso diario de envíos, el nombre de una plantilla eliminada queda libre (único parcial) y no hay borrado físico. |
| `e2e/liquidaciones-y-cobros-coherentes.e2e-spec.ts` | Una liquidación solo se salda con cobros y no se anula con cobros vigentes, un cobro se anula sin borrar nada, un reintento del mismo cobro no lo duplica, las acciones en lote informan lo que falló y los saldos y totales vienen calculados por la API, por moneda. |
| `e2e/anulacion-de-cobros.e2e-spec.ts` | Anular un cobro deja la caja, la cuenta corriente de cada locador y el saldo de la liquidación como estaban antes del cobro, en cada caso (parcial, total, en custodia, con lo ya entregado al locador). |
| `e2e/anulacion-y-emision-en-carrera.e2e-spec.ts` | La emisión de un comprobante contra la anulación del mismo cobro, en cada entrelazado: nunca queda un cobro anulado con un comprobante vigente. |
| `e2e/archivos-seguros.e2e-spec.ts` | Las claves de los archivos subidos no llevan texto del usuario y el tipo sale del contenido. |
| `e2e/comercial-y-configuracion.e2e-spec.ts` | Identificador del micrositio, CUIT de la inmobiliaria, usuarios asignables a un interesado, plantillas de correo, tablero del embudo, plantillas de contrato iniciales y filtros de la auditoría. |
| `e2e/fichas-propiedad-persona.e2e-spec.ts` | Las fichas de propiedad, persona y proveedor guardan lo que muestran: alta con operación inicial, estados de la operación, vaciar campos, cuentas bancarias de la persona, documentos y baja de proveedor. |
| `e2e/fichas-estados-y-fotos.e2e-spec.ts` | Cambios de estado de la operación frente a contratos y ventas, fotos de la propiedad sin carreras (portada única, orden) y bajas de proveedor, con barreras que cruzan los pedidos. |
| `e2e/reconciliacion.e2e-spec.ts` | El ciclo sintético de la reconciliación cargado por la API (ver la sección siguiente). |

Los servicios de ARCA no se consultan de verdad. Las pruebas unitarias simulan
las llamadas HTTP al organismo, y la suite de facturación corre con `ARCA_MOCK=1`,
que responde desde el simulador incluido en el repositorio.

Los procesos programados (ajustes, punitorios, vencimientos, mensajería, cobranza)
se disparan en estas pruebas con su ruta manual `_run-now`, que solo existe para
Admin y, en algunos casos, con un día simulado; ninguna prueba espera al
planificador.

No hay pruebas de navegador. Las pruebas que este documento llama de integración
son de nivel HTTP contra la API real, no recorridos de interfaz.

## Reconciliación del ciclo mensual

Es el criterio de aceptación del piloto llevado a una prueba: que el mes cierre al
centavo, por contrato (total del recibo, comisión y neto de cada locador) y por
locador (total del estado de cuenta). Usa un mes sintético con la forma de la
cartera real (once contratos y nueve locadores, con varias modalidades de ajuste,
un alquiler en dólares, boletas de los tres pagadores, cargos, un punitorio, un
cobro parcial, un cobro directo al locador, efectivo en custodia y una
compensación) y ningún dato de ella. Los resultados esperados se calcularon a mano
antes de ejecutar.

Corre en dos partes con la misma entrada y el mismo esperado:

- Con los motores (`packages/shared/src/reconciliation/`, CP-663 a CP-665):
  `runCycle` encadena los motores como lo hace la API y un comparador con
  tolerancia cero informa cada diferencia, por contrato o por locador, por
  concepto. Un centavo de diferencia es una diferencia.
- Por la API (`apps/api/test/e2e/reconciliacion.e2e-spec.ts`, CP-666 y
  CP-667): el mismo mes se carga como lo haría la inmobiliaria (índices, personas,
  unidades, contratos, ajustes, boletas, cargos, liquidaciones, cobros,
  compensación, pagos a locadores y estados de cuenta) y lo que devuelve la API se
  compara con el mismo esperado.

```bash
pnpm --filter @realfy/shared build
pnpm --filter @realfy/shared exec jest reconciliation      # con los motores
cd apps/api                                                 # por la API, con la base de integración
NODE_ENV=test RATE_LIMIT_DISABLED=1 pnpm exec jest --config ./test/jest-e2e.json reconciliacion
```

Cuando la suite falla, el mensaje lista las diferencias en orden estable con el
valor esperado y el obtenido. Un cambio que modifica una regla del ciclo y mueve un
esperado tiene que justificarlo en el pedido de incorporación: el esperado no se
actualiza para que la prueba pase.

La versión con datos reales de la reconciliación no está en el repositorio: corre
fuera de él, contra una copia restaurada de la base del ambiente `piloto`, con el
mismo comparador. El procedimiento está en `calidad/12-piloto.md`.

## Integración continua

El flujo de trabajo es `.github/workflows/ci.yml`, y corre en cada empuje a
`main` y en cada pedido de incorporación de cambios hacia `main`. Usa Node 22 y
pnpm con caché. En un pedido de incorporación, un empuje nuevo cancela la corrida
anterior de la misma rama; en `main` no: cada commit tiene su propio grupo de
concurrencia, así que un merge no cancela ni deja esperando la corrida del
anterior y cada commit de `main` queda con su resultado. Son nueve
trabajos: Lint, Build, Unit Tests & Coverage, SonarCloud & Quality Gate,
External contract, Ephemeral deploy, Migrations from scratch, API E2E Tests y
Gates de código muerto y duplicación. API E2E Tests corre en tres tandas en
paralelo más un paso final que reúne su resultado (ver abajo).

**Gates de código muerto y duplicación.** Corre `pnpm knip` (archivos, exports y
dependencias sin uso frente a `knip-baseline.json`; el paso sigue siendo
informativo, porque el pase a bloqueante previsto para el 14 de noviembre de 2026
no se aplicó) y `pnpm jscpd` (duplicación por paquete contra su umbral;
bloqueante). Detalle, umbrales y política de la línea base en
`docs/calidad/08-herramienta-sonarcloud.md`. La paridad de claves i18n (CP-72) y
la de enums (`test/unit/enum-parity.spec.ts`) ya corren en el trabajo de
pruebas unitarias.

**Lint.** Instala, compila el paquete compartido, genera el cliente de Prisma,
corre el linter sobre todos los paquetes y después el control de tipos
(`pnpm -r typecheck`), que incluye los archivos de prueba. Los dos pasos previos
hacen falta porque el linter y `tsc` resuelven tipos que provienen de ahí, y sin
ellos fallan por tipos inexistentes. El linter también rechaza, en el código que
no es de prueba, `.sort()` y `.toSorted()` sin comparador (usar `byCode`/`byId`
de `common/compare.ts` en la API, `Intl.Collator` o una resta en la web) y
`Math.random()` (usar `node:crypto` o `crypto.getRandomValues`), los avisos
`S2871` y `S2245` de SonarCloud.
También rechaza `reduce()`/`reduceRight()` sin valor inicial (`S6959`, también en las pruebas) y, en el código que no es de prueba, el «hoy» sacado de `new Date().toISOString()` (usar `todayIsoInAR` en la API o `today()` en la web).

**Build.** Compila el paquete compartido, genera el cliente de Prisma y compila
la API y la web. Es el trabajo que atrapa los errores de tipos.

**Unit Tests & Coverage.** Corre las unitarias de la API con cobertura, las del
módulo de índices, las del paquete compartido, las de la web y las del Worker que
recibe los mails (`infra/email-worker`), todo con `TZ=UTC`,
con lo cual el piso declarado en la configuración de Jest se convierte en una
condición de la integración continua. Los reportes (LCOV y HTML de la API, el
módulo, la web y el paquete compartido) se suben como artefacto y se conservan
catorce días.

**SonarCloud & Quality Gate.** Depende de las unitarias y de la integración:
descarga los LCOV de las dos, corre el análisis y bloquea el cambio si el quality gate falla
(`docs/calidad/08-herramienta-sonarcloud.md`).

**External contract (BCRA / INDEC).** Depende de las unitarias y pega a los
servicios reales para verificar que el contrato asumido siga vigente. Estuvo en
rojo del 28 al 30 de octubre de 2026 por una causa externa, hasta que el índice
de precios pasó a leerse del archivo del INDEC con el BCRA de respaldo; desde
entonces está en verde (`docs/calidad/07-integracion-externa.md`). No es un
trabajo obligatorio para integrar, porque su resultado depende de terceros.

**Ephemeral deploy, smoke & stress.** Depende de las unitarias y de las
migraciones. Construye la imagen de `Dockerfile.api`, la arranca contra una base
vacía y corre el smoke y las pruebas de carga con k6 (stress de dos minutos y
esfuerzo sostenido de cinco).

**Migrations from scratch.** Levanta un PostgreSQL 16 como servicio, valida el
esquema y aplica todas las migraciones sobre una base vacía. Después corre
`prisma migrate status`, que confirma que no quedan migraciones pendientes, y
`prisma migrate diff --exit-code` contra la base migrada, que falla si
`schema.prisma` y las migraciones difieren. Este trabajo existe por un incidente:
una migración quedó con una línea que no era SQL, y como en ese momento la
integración continua solo compilaba, el error apareció recién contra la base real.
Al quedar registrada como fallida, bloqueó además las migraciones siguientes y
trabó el despliegue. Aplicarlas desde cero en cada cambio es
lo que detecta eso antes de producción.

**Migration over synthetic data.** Es un paso del trabajo anterior que corre
`scripts/migration-rehearsal.sh` sobre una segunda base vacía del mismo servicio.
El script aplica las migraciones hasta el esquema para el que está escrita la
semilla (la primera línea de `apps/api/test/migration-data/seed.sql` lo declara:
`-- esquema: <carpeta>`), carga esos datos sintéticos, aplica todas las
migraciones posteriores del árbol actual y ejecuta cada archivo de
`apps/api/test/migration-data/checks/`. La rama base (en un pull request,
`origin/<rama base>`; en un push, `HEAD~1`) decide qué migraciones son nuevas:
solo se verifican las nuevas y posteriores al esquema de la semilla. Así una
migración que agrega una columna obligatoria no obliga a reescribir la semilla:
corre sobre los datos ya cargados, como en una base real. Una
verificación es una consulta que devuelve filas solo cuando algo salió mal
(una persona con datos bancarios viejos sin su cuenta, conteos que cambiaron,
filas huérfanas); si alguna devuelve filas el paso falla y las imprime. Si el
cambio no agrega migraciones, el script lo dice («NO SE ENSAYÓ NADA») y termina
bien. Antes de empezar comprueba que corre en una copia del repositorio con git,
que las dependencias están instaladas y que la base está vacía.

Para el ensayo de un despliegue (`despliegue.md`) se corre con `--despliegue
<commit que corre hoy en el ambiente>`: ahí no agregar migraciones, o una base
con migraciones que el árbol no tiene, es casi siempre una base equivocada, y el
script falla con código 3. Con `REHEARSAL_DB=<nombre>` crea esa base en el
servidor de `DATABASE_URL` y la borra al terminar, para no chocar con otro
ensayo en una máquina compartida.

Para correrlo en local hace falta una base vacía y la rama base en el
repositorio:

```bash
createdb realfy_migracion_ensayo
DATABASE_URL=postgresql://usuario:clave@localhost:5432/realfy_migracion_ensayo \
  scripts/migration-rehearsal.sh origin/main
```

Cuando una migración nueva transforma datos, se agrega el caso borde a
`seed.sql` (siempre con valores inventados) y una verificación en `checks/`; el
conjunto de datos y las verificaciones evolucionan con las migraciones.

Una verificación que prueba el backfill de una migración concreta lo declara en
su primera línea (`-- migracion: <carpeta de la migración>`) y el script solo la
corre mientras esa migración sea nueva respecto de la base: cuando la base ya la
incluye, el backfill corrió sobre una base vacía y no hay nada que verificar (las
verificaciones sin esa línea, como los conteos, corren siempre). El conjunto
sintético cubre los dos extremos de cada transformación: por ejemplo, un contrato
con tres propietarios, cuyo reparto en partes iguales no cierra en centésimas, y
un borrador sin propietario.

**API E2E Tests.** Depende del trabajo de unitarias, así que solo corre si esas
pasaron. Corre en tres tandas en paralelo, «API E2E (tanda 1 de 3)» a «API E2E
(tanda 3 de 3)». Cada una levanta su PostgreSQL 16, aplica las migraciones y corre
su parte de la suite de integración (`--shard=<n>/3`) con `NODE_ENV=test`,
`RATE_LIMIT_DISABLED=1` y secretos de sesión propios del entorno de integración:
los mismos pasos que la corrida única de antes, que con 92 a 94 archivos tardaba
entre 27 y 36 minutos y llegó a pasar el tope de 40. Jest ordena los archivos por un
hash de su ruta y los corta en tres tramos del mismo largo: con los mismos archivos
el reparto es siempre el mismo, y al sumar uno los cortes se corren y algún archivo
cambia de tanda, sin efecto porque ninguno depende de otro. Con 94 archivos las
tandas tienen 32, 31 y 31; con los tiempos de las corridas del 30 de noviembre de
2026 quedan en 10,6, 8,7 y 7,8 minutos de pruebas (pedido #275, `0c45ddb`) o en
13,7, 11,5 y 10,3 (`main` en `d97ce7d`, una corrida más lenta, con los dos archivos
nuevos al promedio). En la primera corrida en GitHub (pedido #278, `c061bcae`) los
trabajos de las tandas tardaron 16,4, 11,4 y 10 minutos con la preparación, y el
pipeline 29 minutos hasta el trabajo final, más el análisis de calidad. Una tanda que
falla no corta a las otras (`fail-fast: false`), para que el informe muestre todas
las pruebas rotas. Cada tanda sube su cobertura como `coverage-e2e-<n>` y el
trabajo de Sonar une los tres informes en `apps/api/coverage-e2e/lcov.info` antes
del análisis.

La rama protegida exige un chequeo llamado exactamente «API E2E Tests», y las
tandas informan con otro nombre. Por eso existe un trabajo final con ese nombre que
depende de las unitarias y de las tres tandas, corre aunque una tanda falle o se
cancele, y falla salvo que todas hayan terminado bien (fallida, cancelada, vencida
o salteada cuentan como fallo). Si fallan las unitarias se saltea, como se salteaba
el trabajo de integración antes de partirlo, y el pedido queda bloqueado por el
chequeo de unitarias. Sonar depende de este trabajo final.

Para pasar a más tandas alcanza con agregar números a `matrix.tanda`: el total que
recibe `--shard` sale del tamaño de la matriz.

Los trabajos tienen tiempo máximo declarado (quince minutos; treinta y cinco cada tanda
de integración, más del doble de los 16,4 minutos que tardó la más larga; cinco el trabajo final de
integración y treinta el del despliegue efímero) para que una prueba colgada no
ocupe la cola indefinidamente. Ocho son obligatorios para integrar a `main`; el
contrato externo no lo es.

## Escribir una prueba nueva

Las utilidades compartidas están en `apps/api/test/helpers/test-utils.ts`:
levantan la aplicación una sola vez por archivo, exponen el cliente de Prisma y
limpian la base entre casos. La limpieza recorre las tablas en orden de
dependencia, hijos antes que padres; cuando se agrega una entidad nueva al modelo,
hay que sumarla ahí, o las pruebas van a empezar a fallar por claves foráneas de
una forma que no señala la causa.

Para una prueba de aislamiento, el patrón es crear dos inmobiliarias con datos y
verificar dos cosas distintas: que un listado devuelva únicamente los registros
propios (no que el ajeno esté al final de la página), y que una operación sobre
un recurso de la otra inmobiliaria sea rechazada. Las dos verificaciones son
necesarias: la primera detecta un filtro faltante en la lectura, la segunda uno
faltante en la escritura, y un bug puede afectar solo a una de las dos.

## Suites del proceso de calidad del módulo de índices

Ver [`docs/calidad/`](./calidad/) para el detalle. Resumen de comandos:

| Comando | Qué corre | Necesita |
|---|---|---|
| `pnpm --filter @realfy/api test:modulo` | Unitarias del módulo `index-data`, el contrato con BCRA e INDEC sobre respuestas grabadas, y cobertura con piso propio (80 % líneas, 70 % ramas) | Nada |
| `pnpm --filter @realfy/api test:e2e:modulo` | Las pruebas de integración de `index-data` | PostgreSQL |
| `pnpm --filter @realfy/api test:integracion-real` | Contrato contra el BCRA y el INDEC reales | Internet |
| `pnpm --filter @realfy/api test:smoke -- --url=<api>` | Smoke sobre un despliegue (salud, registro, módulo de índices) | Una instancia desplegada |
