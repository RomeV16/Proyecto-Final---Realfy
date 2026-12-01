# Prueba de estrés de la API (1 de diciembre de 2026)

Primera prueba de carga de **toda la API** con un volumen realista (10
inmobiliarias, 500 propiedades, 1.000 personas, 600 contratos y 24 meses de
liquidaciones y cobros), con un recorrido de usuario completo y una rampa hasta
la ruptura. Complementa a [`calidad/10-stress.md`](./calidad/10-stress.md), que
mide solo el módulo de índices.

Resultado en una línea: **con 10 usuarios simultáneos la API cumple (p95 de
1,2 s); con 25 ya no (p95 de 3,1 s) y se rompe entre 30 y 50** (p95 mayor que
2 s a los 30; errores mayores que 1 % a los 50). El techo es de unos 7
pedidos por segundo en una sola réplica, y pasado ese punto el rendimiento
*baja* en lugar de estabilizarse. La causa no es la base de datos (que casi no
trabaja) sino siete patrones de la aplicación, descritos en
[Cuellos de botella](#cuellos-de-botella-y-propuestas). No se corrigió nada en
este cambio.

## Método

### Ambiente

| | |
|---|---|
| Proyecto | `realfy-estres` en Railway, **aparte** de `realfy-tesis-demo`, creado para la prueba y **borrado al terminar** (ver [Limpieza](#limpieza)) |
| API | `Dockerfile.api` desde `git archive` de `origin/main` (`f9202ab0`), una réplica, `railway up` |
| Base | PostgreSQL 18.7 (plantilla de Railway), sin ajustes: `shared_buffers` 128 MB, `work_mem` 4 MB, `max_connections` 100 |
| Recursos | Mismo plan del espacio de trabajo que la demostración, sin límites propios cargados. La métrica de Railway informa 32 GB de memoria en ambos servicios; no se consultó el servicio de la demo (no se lo tocó), así que la equivalencia de tamaño es una suposición del plan y no una comparación |
| Variables | Secretos nuevos (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `ARCA_MASTER_KEY`), clave maestra de datos propia (`DATA_MASTER_KEY_V1` de `openssl rand -base64 32`), `MESSAGING_MODE=off`, sin credenciales de correo, ARCA ni almacenamiento |
| Límite de peticiones | `RATE_LIMIT_DISABLED=1` con `NODE_ENV=staging`, **solo en este proyecto efímero**. La API ignora esa variable con `NODE_ENV=production` (a propósito), y con el límite de 600 peticiones por minuto por IP la prueba habría medido el limitador. Nunca se usa en `production` ni en `piloto` |
| Diagnóstico de la base | `log_min_duration_statement = 100`, `log_lock_waits = on` y `pg_stat_statements` (ya cargado en la plantilla), reiniciado antes de cada corrida |
| Cliente | k6 v2.4.0 en una máquina de desarrollo de 4 núcleos, por internet. El tiempo mínimo de un pedido fue de 124 ms y un `GET /api/health` tarda 190 a 300 ms: **todo número de este documento incluye unos 130 a 150 ms de red** |

Lo aprendido del [ensayo de restauración](./ensayo-de-restauracion.md) se aplicó
tal cual: `RAILWAY_DOCKERFILE_PATH=Dockerfile.api` en el servicio, sin
`railway ssh` con entrada estándar (los comandos de `psql` van como argumento) y
`psql -P pager=off`. Además, `railway ssh` al servicio `api` exige la CLI 4.43 o
posterior (la instalada era la 4.35): el consumo de la API se leyó de la API de
métricas de Railway y no desde dentro del contenedor.

### Datos

Los siembra `apps/api/test/stress/seed.mjs` **por la propia API**, como lo haría
una inmobiliaria: así quedan pobladas las tablas que un SQL directo dejaría
vacías (cuenta corriente de locadores, caja, recibos numerados, auditoría,
punitorios). Todo es sintético (nombres, direcciones, DNI e importes inventados,
generador pseudoaleatorio con semilla); no se usó nada del piloto ni de la
demostración. Tardó 31 minutos.

| Tabla | Filas |
|---|---|
| Inmobiliarias | 10 (repartidas 22 %, 17 %, 13 %, 11 %, 10 %, 8 %, 7 %, 5 %, 4 % y 3 %; la mayor tiene 110 propiedades, 220 personas y 132 contratos) |
| Propiedades | 500 |
| Personas | 1.000 (400 propietarios, 500 inquilinos y 100 garantes) |
| Contratos | 600: 500 activos (uno por propiedad, ajuste por porcentaje fijo) y 100 borradores de renovación |
| Liquidaciones | 11.707 (24 meses; el 80 % de los contratos empieza hace 24 meses o más, el resto en los 6 meses siguientes), con 13.785 renglones |
| Cobros | 9.849, con 15.500 recibos, 9.849 movimientos de caja y 20.686 asientos de cuenta corriente. Sin cobrar: el 3 % de cada mes (morosos), el 7 % de cobros tardíos (mes siguiente) y los 3 últimos meses completos (el «pool» de cobros de la prueba) |
| Auditoría | 17.365 |
| Tamaño de la base | 117 MB |

La interpretación de «500 propiedades, 1.000 personas, 600 contratos» es la del
**total** de las 10 inmobiliarias, repartido de forma desigual como en la
realidad. Un volumen por inmobiliaria diez veces mayor es un escenario distinto
(sección [Pendiente](#pendiente)).

### Recorrido

`apps/api/test/stress/journey.js`. Cada usuario virtual es administrador de una
de las inmobiliarias (según su tamaño), inicia sesión una vez y repite este
recorrido con pausas de 1 a 3 s entre pedidos (22 pedidos por vuelta, unos 46 s):

1. Panel: `GET /dashboard/stats`, `/dashboard/cash-flow` y, la mitad de las veces, `/dashboard/delinquency-rate`.
2. Propiedades: listado, listado con filtros (tipo, estado, ciudad), búsqueda por texto y ficha.
3. Personas: búsqueda por texto, listado por rol ordenado y ficha.
4. Contratos: listado por estado, búsqueda por texto y ficha.
5. Liquidaciones: listado del mes, listado por estado, ficha, `POST /liquidaciones/generate` del mes en curso (1 de cada 5 vueltas), extracto de cobros del mes y, 3 de cada 10 veces, la deuda.
6. Registrar un cobro (1 de cada 3 vueltas): una cuota de $ 1.000 sobre una liquidación sin cobrar propia del usuario virtual, así el pool no se agota y todos los pedidos recorren la misma ruta (caja, recibo numerado, cuenta corriente).
7. Reportes: flujo de caja, morosidad, rentabilidad por propiedad, estado de cuenta del locador o resumen de comisiones.

Un estado 4xx o 5xx, o un pedido sin respuesta en 30 s, cuenta como error.
Percentiles exactos sobre todas las muestras (`summarize.mjs`), no los
aproximados del resumen de k6.

### Corridas

| Corrida | Perfil |
|---|---|
| Base | 10 usuarios virtuales durante 3 min y, a continuación, 25 durante 3 min |
| Rampa | Escalones de +10 usuarios cada 75 s (15 s de subida y 60 s de meseta) de 10 a 150, es decir 15 escalones y 19 min. Cada pedido lleva la etiqueta del escalón por reloj, así que en los bordes de cada uno hay unos segundos del anterior |

Criterio de ruptura (el pedido del responsable de producto): **p95 mayor que 2 s
o errores mayores que 1 %**.

Dos aclaraciones sobre las corridas. En la corrida base, el primer
`generate` de diciembre de cada inmobiliaria crea las liquidaciones del mes
(tardó 27 s en la mayor, 110 contratos) y bloquea al resto de los usuarios de
esa inmobiliaria; en la rampa, que corrió después, esos meses ya existían y
`generate` solo recorre los contratos y los saltea. La rampa es por eso un poco
más benévola en ese punto.

## Resultados

### Nivel base: 10 y 25 usuarios virtuales

| Nivel | Pedidos | Pedidos/s | Errores | p50 | p95 | p99 | Máximo | Cumple p95 < 2 s |
|---|---|---|---|---|---|---|---|---|
| 10 usuarios | 774 | 4,0 | 0,00 % | 165 ms | 1,18 s | 6,91 s | 27,4 s | si |
| 25 usuarios | 1.685 | 8,7 | 0,00 % | 199 ms | 3,09 s | 22,3 s | 29,0 s | **no** |

Cobros registrados: 36. El p50 es el de la red (unos 140 ms de ida y vuelta):
casi todo el recorrido responde bien, y la cola larga es de unos pocos endpoints.

Por endpoint (ordenados por p95 con 25 usuarios; red incluida):

| Endpoint | Pedidos (25) | p50 (10) | p95 (10) | p50 (25) | p95 (25) | p99 (25) |
|---|---|---|---|---|---|---|
| `POST /liquidaciones/generate` | 17 | 844 ms | 27,4 s | 986 ms | 28,4 s | 28,4 s |
| `GET /dashboard/stats` | 97 | 1,13 s | 6,80 s | 2,85 s | 28,0 s | 29,0 s |
| `GET /reports/propertyProfitability` | 11 | 3,55 s | 7,15 s | 2,33 s | 11,3 s | 11,3 s |
| `GET /reports/commissionSummary` | 10 | 1,37 s | 1,37 s | 932 ms | 11,1 s | 11,1 s |
| `GET /reports/morosidad` | 19 | 524 ms | 2,04 s | 689 ms | 9,67 s | 9,67 s |
| `GET /reports/cashFlow` | 27 | 445 ms | 2,04 s | 895 ms | 8,18 s | 9,16 s |
| `POST /liquidaciones/:id/payments` | 28 | 307 ms | 994 ms | 485 ms | 3,43 s | 3,57 s |
| `GET /dashboard/cash-flow` | 97 | 161 ms | 322 ms | 220 ms | 2,79 s | 3,38 s |
| `POST /auth/login` | 15 | 654 ms | 907 ms | 1,31 s | 2,06 s | 2,06 s |
| `GET /properties/:id` | 95 | 145 ms | 187 ms | 158 ms | 2,06 s | 3,17 s |
| `GET /persons?role` | 94 | 152 ms | 177 ms | 155 ms | 1,90 s | 3,25 s |
| `GET /properties?filtros` | 97 | 156 ms | 235 ms | 171 ms | 1,86 s | 2,52 s |
| `GET /payments/debt` | 20 | 176 ms | 1,29 s | 247 ms | 1,84 s | 2,02 s |
| `GET /persons?search` | 94 | 157 ms | 210 ms | 170 ms | 1,43 s | 3,67 s |
| `GET /liquidaciones?periodo` | 87 | 160 ms | 394 ms | 252 ms | 1,29 s | 3,09 s |
| `GET /properties?search` | 95 | 157 ms | 221 ms | 177 ms | 1,28 s | 3,30 s |
| `GET /contracts?search` | 91 | 193 ms | 224 ms | 198 ms | 1,18 s | 2,56 s |
| `GET /properties` | 97 | 158 ms | 233 ms | 180 ms | 1,00 s | 3,29 s |
| `GET /liquidaciones/:id` | 86 | 153 ms | 226 ms | 162 ms | 339 ms | 717 ms |
| `GET /reports/ownerStatement` | 12 | 183 ms | 242 ms | 216 ms | 700 ms | 700 ms |

Las lecturas simples (ficha, listados, búsquedas) responden en 150 a 250 ms
con 10 usuarios y suben a 1 a 3 s en su cola con 25: sufren por los endpoints
pesados que corren al mismo tiempo, no por su propia consulta.

### Rampa hasta la ruptura

| Escalón | Usuarios | Pedidos | Pedidos/s | Errores | p50 | p95 | p99 | Criterio |
|---|---|---|---|---|---|---|---|---|
| 1 | 10 | 292 | 3,6 | 0,00 % | 173 ms | 586 ms | 1,74 s | cumple |
| 2 | 20 | 608 | 5,0 | 0,00 % | 174 ms | 1,29 s | 2,45 s | cumple |
| **3** | **30** | 808 | **5,8** | 0,12 % | 267 ms | **2,81 s** | 6,33 s | **p95 > 2 s** |
| 4 | 40 | 1.024 | **7,0** (máximo) | 0,68 % | 485 ms | 6,72 s | 15,7 s | p95 > 2 s |
| **5** | **50** | 859 | 5,1 | **2,68 %** | 422 ms | 13,7 s | 30,0 s | **errores > 1 %** |
| 6 | 60 | 866 | 3,8 | 1,96 % | 2,47 s | 15,3 s | 30,0 s | ambos |
| 7 | 70 | 849 | 4,1 | 2,36 % | 2,69 s | 18,2 s | 28,3 s | ambos |
| 8 | 80 | 925 | 3,7 | 3,03 % | 3,57 s | 18,4 s | 30,0 s | ambos |
| 9 | 90 | 803 | 2,8 | 1,87 % | 5,01 s | 20,9 s | 25,7 s | ambos |
| 10 | 100 | 917 | 3,0 | 2,84 % | 6,79 s | 21,2 s | 30,0 s | ambos |
| 11 | 110 | 870 | 2,7 | 4,37 % | 5,54 s | 23,8 s | 30,0 s | ambos |
| 12 | 120 | 1.012 | 3,0 | 4,64 % | 7,95 s | 27,6 s | 30,0 s | ambos |
| 13 | 130 | 834 | 3,1 | 5,76 % | 7,38 s | 30,0 s | 30,0 s | ambos |
| 14 | 140 | 432 | 2,3 | 5,32 % | 5,56 s | 30,0 s | 30,0 s | ambos |
| 15 | 150 | 328 | 2,8 | 6,10 % | 4,02 s | 30,0 s | 30,0 s | ambos |

(Los escalones 14 y 15 tienen menos pedidos porque la corrida termina antes de
completar sus 75 s. Un p99 de 30,0 s es el tiempo de espera del cliente.)

**Punto de ruptura**

| Criterio | Escalón | Usuarios virtuales | Pedidos/s |
|---|---|---|---|
| p95 mayor que 2 s | 3 | **30** (20 todavía cumple, con 1,29 s) | 5,8 |
| Errores mayores que 1 % | 5 | **50** | 5,1 |
| Máximo rendimiento | 4 | 40 | **7,0** |

Pasado el máximo el sistema no se estabiliza: el rendimiento baja de 7 a unos 3
pedidos por segundo y el p50 sube de 0,2 a 8 s. Con 80 usuarios hasta
`GET /properties/:id` tarda 2,3 s de mediana. Es un colapso por congestión: los
pedidos pesados se acumulan, ocupan todo y arrastran a los livianos.

Errores de la rampa (316 de 11.720 pedidos, 2,69 %):

| Tipo | Pedidos | Dónde |
|---|---|---|
| 500 | 91 | `POST /liquidaciones/:id/payments`: «Unable to start a transaction in the given time» y «Transaction already closed» (la transacción interactiva de Prisma vence a los 5 s) |
| Sin respuesta en 30 s | 222 | `dashboard/stats` (72), `generate` (41), `reports/propertyProfitability` (32), `liquidaciones?periodo` (18), `reports/cashFlow` (15), `commissionSummary` (9), `morosidad` (7), otros |
| 502 | 3 | `POST /auth/login` (el proxy de Railway) |

Cobros registrados en la rampa: 103.

### Consumo de recursos

Fuente: API de métricas de Railway, muestras cada 30 s.

| | Base (10 y 25 usuarios) | Rampa (hasta 150) |
|---|---|---|
| API, memoria | pico 0,44 GB | pico 0,98 GB |
| API, CPU | pico 12 (en la unidad de la métrica) | pico 30; meseta en 12 a 19 desde los 30 usuarios |
| Postgres, memoria | pico 0,67 GB | pico 0,92 GB |
| Postgres, CPU | pico 0,11 | pico 0,15 (el límite es 32) |
| Conexiones a Postgres | — | pico de 66 de 100 |
| Tiempo de base de datos | — | 810 s de ejecución acumulada en 19 min de pared, para 115.000 sentencias (concurrencia media de 0,7) |

La unidad de la métrica de CPU del servicio `api` no está documentada (su
límite figura como 320), así que no se infiere un porcentaje. Lo que sí se
lee con claridad: la base no está saturada (CPU 0,15 de 32, menos de una
sentencia en ejecución en promedio) y la memoria no es el límite (1 GB de 32).

### Consultas lentas

El registro de Postgres (`log_min_duration_statement = 100`) acumuló 798
sentencias de más de 100 ms. Las ocho peores (7,9 a 9,7 s) son la **misma
consulta**, la lectura de cobros con el filtro de inmobiliaria y rango de fechas
que usan los reportes:

```sql
SELECT p.* FROM payments p
  LEFT JOIN liquidaciones j0 ON j0.id = p."liquidacionId"
  LEFT JOIN contracts j1 ON j1.id = j0."contractId"
 WHERE j1."tenantId" = $1 AND j0.id IS NOT NULL AND j1.id IS NOT NULL
   AND p."paidAt" >= $2 AND p."paidAt" <= $3 AND p."voidedAt" IS NULL AND p."tenantId" = $4
```

`pg_stat_statements` en la rampa, las que más tiempo acumulan:

| Consulta | Llamadas | Media | Máximo | Filas devueltas |
|---|---|---|---|---|
| Cobros con inmobiliaria y fechas (la de arriba) | 197 | 2.026 ms | 8.073 ms | 240.936 |
| Cobros con inmobiliaria, fechas y `status = Pagada` (rentabilidad) | 98 | 2.433 ms | 9.709 ms | 138.399 |
| Liquidaciones de la inmobiliaria sin filtro (`dashboard/stats`) | 699 | 87 ms | 1.133 ms | 1.109.500 |
| Liquidaciones con renglones y cobros (listado, detalle) | 34 | 621 ms | 2.117 ms | 70.482 |
| Cuenta corriente del locador | 55 | 273 ms | 1.639 ms | 65.452 |
| `pg_advisory_xact_lock(hashtext($1))` (cobros) | 164 | 65 ms | 2.655 ms | 164 |

**`EXPLAIN (ANALYZE, BUFFERS)` de la primera, con la base en reposo** (inmobiliaria
mayor, 2.107 cobros):

```
Hash Join  (actual time=5.171..8.557 rows=2107)
  -> Bitmap Heap Scan on payments p   (rows=2107, 672 bloques)   Bitmap Index Scan on payments_tenantId_clientRequestId_key
  -> Hash  -> Hash Join (rows=2672)
        -> Seq Scan on liquidaciones j0 (rows=12207)             Bitmap Index Scan on contracts_tenantId_externalRef_key
Execution Time: 8.716 ms
```

Esta es la observación central: **la misma consulta tarda 8,7 ms en reposo y
2.000 ms de media bajo carga**. Postgres no la hace lenta: el tiempo medido
incluye esperar a que el proceso de la API consuma las filas, y ese proceso es
el que está saturado. El plan es razonable; solo notar que usa un índice
(`tenantId, clientRequestId`) que no fue pensado para esto y que no hay un
índice por `(tenantId, paidAt)`.

Una búsqueda de texto de personas (`ILIKE '%Acosta%'` sobre cinco columnas, la
mayor inmobiliaria) tarda 0,5 ms (recorre las 220 personas por el índice de la
inmobiliaria). Con este volumen las búsquedas **no** son un cuello de botella;
el `ILIKE` sin índice trigrama sería un riesgo recién con decenas de miles de
filas por inmobiliaria.

### Tres pruebas dirigidas

Hechas con la API en reposo, para separar causas:

| Prueba | Resultado |
|---|---|
| 8 pedidos simultáneos de `reports/propertyProfitability` (1,2 s cada uno solo) | tardaron entre 17 y 22 s cada uno: mucho peor que en fila (8 × 1,2 = 10 s). `GET /health` en ese momento: 0,19 a 0,33 s, igual que en reposo |
| 4 `POST /liquidaciones/generate` simultáneos con el mes ya generado (1,4 s solo) | `GET /health` sin cambios (0,19 a 0,36 s) |
| 12 inicios de sesión simultáneos | 0,45 a 0,98 s: se resuelven de a 4 (el bcrypt corre en el grupo de hilos de 4 de Node) |

Es decir, los pedidos pesados no congelan el proceso entero (un pedido nuevo y
barato sigue entrando), pero se degradan entre sí de forma peor que lineal y,
con muchos a la vez, arrastran a los demás. Todo apunta al costo de
materializar y agregar en la API miles de filas con relaciones anidadas
(Prisma, `Decimal`), no a la base.

## Cuellos de botella y propuestas

Ordenados por impacto. Cada uno tiene su defecto (DEF-723 a DEF-729) y su caso.
Ninguno se arregló en este cambio; tampoco se agregó ningún índice (el único
candidato, `payments(tenantId, paidAt)`, no cambia el plan observado y queda
dentro de la propuesta 2).

### 1. El panel lee toda la historia de la inmobiliaria en cada pedido (DEF-723)

`GET /dashboard/stats` hace `findMany` de **todas** las propiedades con sus
operaciones, los contratos activos con sus personas, **todas** las liquidaciones
con sus cobros y el contrato y la propiedad de cada una, y todos los reclamos
abiertos; después suma en memoria. Las demás vistas del panel usan
`DashboardCacheService`; esta no. Es el endpoint que todo usuario abre al
entrar. Medido: p95 de 28 s con 25 usuarios; es la sentencia de 1,1 millones de
filas devueltas en la rampa. La inmobiliaria mayor tiene 2.562 liquidaciones en
24 meses: crece sin tope con los años.

**Propuesta:** contar y sumar en SQL (`count`, `sum` y `groupBy` por estado y
moneda, que Prisma ya expone) en lugar de traer filas; usar el caché del panel
con el mismo evento de invalidación que ya tienen las otras vistas
(`liquidacion.paid`, `liquidacion.generated`). Objetivo: p95 menor que 300 ms con
25 usuarios, independiente del historial.

### 2. Los reportes cargan todos los cobros con relaciones anidadas (DEF-724)

`propertyProfitability`, `cashFlow`, `morosidad` y `commissionSummary` hacen
`findMany` de todos los cobros del rango con `include` de liquidación, contrato,
propiedad, comisión y comprobantes con sus notas de crédito, y agregan con
`Decimal` en JavaScript. Medido: 1,2 s solos para la mayor inmobiliaria, 17 a
22 s con 8 simultáneos, p95 de 8 a 11 s con 25 usuarios, y los primeros en
quedarse sin respuesta en la rampa (`propertyProfitability`, 44 % de errores con
80 usuarios).

**Propuesta:** agregar en SQL (`GROUP BY` propiedad y moneda con `SUM`, un
`$queryRaw` con `tenantId` explícito como ya hace el cobro); índice parcial
`payments("tenantId", "paidAt") WHERE "voidedAt" IS NULL`; limitar a 1 o 2 la
cantidad de reportes pesados simultáneos por inmobiliaria (cola con 429 o 503 con
`Retry-After`); a futuro, pre-calcular el cierre de cada mes cerrado.

### 3. Generar liquidaciones es secuencial por contrato (DEF-725)

`POST /liquidaciones/generate` recorre los contratos del mes uno por uno y por
cada uno consulta alquiler vigente, boletas de servicios, punitorios y cargos
pendientes, y crea la liquidación y sus renglones, todo dentro del pedido HTTP.
Medido: **27 s** para crear 110 liquidaciones (la inmobiliaria mayor),
0,8 a 1,4 s para un mes ya generado (hay que cargar todos los contratos con sus
relaciones solo para descubrir que ya existen) y tiempo de espera agotado
(30 s) desde los 40 usuarios. Mientras corre, sus consultas compiten con las de
todos los demás.

**Propuesta:** (a) salir antes si ya existen tantas liquidaciones como contratos
vigentes (un `count` por mes, sin cargar relaciones); (b) precargar en lote, una
vez por mes y no por contrato, las boletas, los punitorios y los cargos
pendientes; (c) para más de unas decenas de contratos, responder 202 con un
identificador y procesar en segundo plano (el proceso diario ya lo hace),
con el avance consultable.

### 4. Registrar un cobro serializa por inmobiliaria y falla con 500 bajo carga (DEF-726)

Cada cobro toma un `pg_advisory_xact_lock` por inmobiliaria (cuenta de caja por
defecto), dos `UPSERT` sobre `document_sequences` (número de recibo; media de
16,7 ms y máximo de 1.054 ms con solo 10 hilos sembrando) y `SELECT ... FOR
UPDATE` sobre la liquidación y el contrato, todo en una transacción interactiva
de Prisma de 5 s. Al sembrar los datos se vio el efecto en pequeño: aun con 10
inmobiliarias en paralelo el sistema no pasó de unos 6 cobros por segundo. En
la rampa, la espera por el cerrojo llegó a 2,7 s y la transacción venció: **91
respuestas 500** (la única fuente de 500 de la prueba), 72 % de los cobros
fallidos con 80 usuarios.

**Propuesta:** numerar el recibo con un único `UPDATE document_sequences SET
next = next + 1 ... RETURNING` al final de la transacción (sin cerrojo
consultivo ni segundo `UPSERT`); crear la cuenta por defecto al alta de la
inmobiliaria para que el cobro no tome el cerrojo; subir el tiempo de la
transacción solo con medición; y responder 503 con `Retry-After` (reintentable)
y no 500 cuando se vence. El cobro lleva `clientRequestId`, así que el
reintento ya es seguro.

### 5. No hay protección contra la saturación (DEF-727)

Una sola réplica, sin tiempo máximo por pedido en la API, sin límite de
concurrencia por inmobiliaria ni por tipo de endpoint, y sin pool de conexiones
explícito (Prisma usa su valor por defecto, que depende de los núcleos que ve el
proceso; la rampa llegó a 66 conexiones de 100 con una réplica). Consecuencia
medida: pasado el máximo, el rendimiento cae de 7 a 3 pedidos por segundo, los
pedidos cuelgan hasta que el cliente se rinde a los 30 s y el panel de un
usuario común queda inutilizable porque otra inmobiliaria pide un reporte.
También es un riesgo latente: con una segunda réplica y el valor por defecto del
pool, las conexiones podrían superar el máximo de Postgres.

**Propuesta:** `connection_limit` explícito por réplica (por ejemplo 15, con
`numReplicas` 2 y `max_connections` 100); tiempo máximo de pedido de 15 s que
responda 503 con `Retry-After`; cola de trabajos pesados (reportes, generar) con
concurrencia limitada por inmobiliaria; salud (`/api/health`) separada de la
carga. Con las propuestas 1 a 4 este punto pasa de urgente a preventivo.

### 6. El inicio de sesión (bcrypt de costo 12) compite por 4 hilos (DEF-728)

`POST /auth/login` tarda 650 ms de mediana con 10 usuarios y 1,3 s con 25
(incluye 140 ms de red): el hash corre en el grupo de hilos de libuv, de 4, y 12
inicios simultáneos se resuelven en tres tandas. Un máximo de unos 11 inicios por
segundo por réplica; una entrada masiva (el lunes a las 9) hace esperar a todos.
Los 3 errores 502 de la rampa fueron de este endpoint.

**Propuesta:** `UV_THREADPOOL_SIZE=8` (es una variable de entorno, sin código) y
medir; mantener el costo 12; el cliente debe reutilizar la sesión (token de
refresco) y no volver a iniciar sesión por cada pantalla. Prioridad baja
mientras los pedidos 1 a 4 no estén resueltos.

### 7. La deuda y la morosidad hacen trabajo de más (DEF-729)

`GET /payments/debt` trae todas las liquidaciones por cobrar con sus cobros y
suma en memoria (p95 de 1,8 s con 25 usuarios y 6,3 s con 80). `getDelinquencyRate` lanza **26 consultas** `count` por
pedido (2 para el valor actual y 24 para la tendencia de 12 meses) y solo la
protege el caché del panel.

**Propuesta:** un `groupBy` por estado y moneda para la deuda; una única
consulta con `FILTER` por mes para la tendencia (o un `groupBy` por mes y
estado).

### Lo que no resultó un cuello de botella

Con este volumen: las búsquedas con `ILIKE` (0,5 ms), los listados paginados y
las fichas (140 a 250 ms, que es casi todo red), el plan de las consultas
(índices por inmobiliaria en todas las tablas grandes; el mayor es un recorrido
secuencial de 12.207 liquidaciones en 3 ms) y los recursos de la base y de memoria.
El tamaño de la base (117 MB) cabe de sobra en la memoria del servicio.

## Reproducir

Solo contra un ambiente descartable. Los scripts viven en `apps/api/test/stress/`
(ver su `README.md`).

```bash
# 1. Proyecto efímero (desde un directorio con `git archive origin/main`, nunca desde el repositorio)
railway init -n realfy-estres -w "<espacio de trabajo>"
railway add -d postgres
railway add -s api \
  -v RAILWAY_DOCKERFILE_PATH=Dockerfile.api -v NODE_ENV=staging -v RATE_LIMIT_DISABLED=1 \
  -v MESSAGING_MODE=off -v PORT=3001 -v 'DATABASE_URL=${{Postgres.DATABASE_URL}}' \
  -v JWT_SECRET=$(openssl rand -hex 64) -v JWT_REFRESH_SECRET=$(openssl rand -hex 64) \
  -v DATA_MASTER_KEY_V1=$(openssl rand -base64 32) -v DATA_MASTER_KEY_ACTIVE=1 \
  -v ARCA_MASTER_KEY=$(openssl rand -base64 32)
railway up --service api --detach && railway domain --service api

# 2. Diagnóstico de la base (comandos como argumento: `railway ssh` no pasa la entrada estándar)
railway ssh --service Postgres -- "psql -U postgres -d railway -P pager=off -c 'ALTER SYSTEM SET log_min_duration_statement = 100'"
railway ssh --service Postgres -- "psql -U postgres -d railway -P pager=off -c 'select pg_reload_conf()'"
railway ssh --service Postgres -- "psql -U postgres -d railway -P pager=off -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'"

# 3. Datos, base y rampa
export STRESS_URL=https://<api>.up.railway.app
node apps/api/test/stress/seed.mjs                       # unos 30 minutos
k6 run -e K6_URL=$STRESS_URL -e SCENARIO=base --out json=base.json.gz apps/api/test/stress/journey.js
k6 run -e K6_URL=$STRESS_URL -e SCENARIO=ramp -e RAMP_STEP_VUS=10 -e RAMP_MAX_VUS=150 --out json=ramp.json.gz apps/api/test/stress/journey.js
node apps/api/test/stress/summarize.mjs base.json.gz --by=level
node apps/api/test/stress/summarize.mjs ramp.json.gz --by=step

# 4. Consultas más costosas (apps/api/test/stress/slow-queries.sql) y, al terminar, borrar el proyecto
railway delete -p <id del proyecto> -y
```

Dos cosas a tener en cuenta: el token de acceso dura 15 minutos (la siembra
renueva la sesión sola al recibir 401), y `TRUNCATE tenants CASCADE` para
reiniciar la siembra puede chocar con los procesos programados de la API
(deadlock): reintentar.

## Limpieza

Al terminar se ejecutó `railway delete` sobre `realfy-estres`; `railway list`
muestra solo `realfy-tesis-demo` y la URL de la API de la prueba responde 404.
Las claves y secretos del ambiente (todos propios de este proyecto) se fueron
con él. `RATE_LIMIT_DISABLED=1` no quedó en ningún otro servicio.

## Pendiente

- Repetir después de las correcciones 1 a 4 con los mismos scripts: la meta es
  p95 menor que 1 s con 25 usuarios y sin errores hasta 100.
- Un volumen por inmobiliaria diez veces mayor (5.000 propiedades, 6.000
  contratos): `SEED_PROPERTIES`, `SEED_PERSONS` y `SEED_CONTRACTS` lo
  parametrizan. Es donde las búsquedas con `ILIKE` y los índices pasarían a
  importar.
- Medir con el cliente dentro de Railway (la red de esta prueba suma 130 a
  150 ms a cada número) y con el perfilador de Node sobre el reporte de
  rentabilidad para confirmar dónde se va el tiempo de la API (la base queda
  descartada).
- Incorporar el escenario base a un trabajo programado (no en cada cambio): con
  el ambiente actual la siembra tarda 31 minutos.
