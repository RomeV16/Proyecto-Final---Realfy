# Preparación de la defensa

Material de trabajo para la defensa. No es un guion de la exposición: el recorrido
del sistema está en `docs/demo.md` y no se repite acá. Este documento reúne las
preguntas que esperamos del tribunal, con su respuesta y su evidencia; los puntos
fuertes; los puntos débiles y qué contestar en cada uno, y el reparto de la
exposición entre los tres integrantes. Las cifras son las de la medición de
cierre del informe final (sección 10.7, commit `3b8a66d9`, 11/12/2026), salvo donde se
aclara que corresponden a otra fecha.

Acordamos tres reglas para la defensa:

1. Lo que no está, se dice antes de que lo pregunten. Todo lo que falta está
   declarado en las secciones 5, 7, 9.11 y 10.8 del informe final.
2. Ninguna cifra se dice de memoria si no está medida. Las que están en el
   informe se pueden volver a medir en el momento; las que no están en el informe
   no se dicen.
3. Ante una pregunta cuya respuesta no se sabe, se dice que no se sabe y dónde se
   buscaría. Improvisar expone a que el propio repositorio contradiga la
   respuesta.

---

## 1. Preguntas del tribunal

Ordenadas de la más difícil a la más general. Cada una tiene la respuesta corta,
lo que conviene agregar si insisten y dónde está la evidencia.

### 1.1. ¿Por qué el aislamiento entre inmobiliarias fallaba abierto? ¿Cuánto tiempo estuvo así?

**Corto.** Porque la extensión que inyecta el filtro estaba escrita para el caso en
que hay inmobiliaria en el contexto, y para el caso en que no la hay no hacía
nada: dejaba pasar la consulta sin filtro. Estuvo así desde que se implementó el
aislamiento hasta la revisión de seguridad previa a la etapa de pruebas, que es
cuando se corrigió.

**Si insisten.** El defecto existió. Se lo buscó, se lo encontró antes de que
hubiera datos de una segunda inmobiliaria en producción, y la corrección fue
estructural. La revisión encontró dos consultas que ya leían sin filtro: la de los
emisores fiscales en el resumen del panel y la de valores de índice dentro del
barrido de ajustes. Ninguna había fallado nunca (una leía por identificadores que
ya venían acotados aguas arriba y la otra corría en un ambiente con una sola
inmobiliaria) y las dos habían pasado revisión por pares. El defecto no se ve en
la línea de código a la que le falta el filtro, así que la revisión no alcanza
para garantizarlo. Por eso la corrección fue invertir el comportamiento por
omisión y no solamente arreglar las dos consultas.

**Evidencia.** `docs/adr/0006-aislamiento-entre-inmobiliarias-fallando-cerrado.md`
(contexto, los dos casos encontrados, las cuatro alternativas descartadas y las
consecuencias negativas asumidas);
`apps/api/src/common/tenant/prisma-tenant.extension.ts` (la extensión);
`apps/api/test/unit/prisma-tenant.extension.spec.ts` (verifica operación por
operación, y que sin contexto lance);
`apps/api/test/tenant-isolation.e2e-spec.ts` (dos inmobiliarias recorriendo
endpoints sensibles).

### 1.2. ¿Cómo saben que el modelo de lenguaje no inventa cifras?

**Corto.** Porque no se le pide ninguna. Las métricas las calcula el servidor de
forma determinista contra los registros del contrato; al modelo se le manda esa
grilla ya cerrada y se le pide únicamente prosa. La estructura de respuesta que se
espera no tiene ni un campo numérico, así que no hay lugar donde pueda devolver un
número. Y por si el texto libre trae uno, hay una verificación que recorre cada
número del resumen y lo compara contra las cifras de la grilla, con sus redondeos
razonables: si aparece una cifra ajena, el resumen se descarta y lo redactan las
plantillas deterministas.

**Si insisten** (por ejemplo, si preguntan qué pasa con un número escrito en
palabras o con una fecha). La verificación es sobre números escritos con dígitos.
Las fechas de vigencia se admiten porque sus dígitos ya están en la grilla. Un
número escrito en palabras no lo detecta, y eso hay que reconocerlo. Lo compensa
que el modelo no tiene de dónde sacar un número que no esté en la grilla, porque
la grilla es todo lo que recibió. La verificación es la segunda barrera.

**Evidencia.** `apps/api/src/modules/ai/contract-closure.ts` (la proyección a
hechos, `knownFigures` y `findUnknownFigure`);
`apps/api/src/modules/ai/contract-closure.service.ts` (el descarte y la caída a
plantilla); `apps/api/src/modules/ai/contract-closure.spec.ts` y
`contract-closure.service.spec.ts`; `docs/api.md`, sección de asistencia sobre el
modelo de lenguaje.

### 1.3. ¿Y los datos personales? ¿Qué se le manda al proveedor del modelo?

**Corto.** Nada que identifique a nadie. En la priorización, cada pendiente sale
como una referencia opaca más sus datos objetivos (monto, días de atraso, horas de
acuerdo de nivel de servicio vencidas, estado). En el resumen de cierre sale una
grilla de métricas cuyos campos son todos números, fechas y tipos: no existe campo
para nombre, documento, correo, teléfono, domicilio, propiedad ni identificador
interno. Los datos locales se reponen del lado del sistema, después de que la
respuesta volvió.

**Si insisten.** La proyección se hace copiando campo por campo, no descartando los
que sobran. La diferencia importa: una métrica nueva queda afuera del pedido hasta
que alguien la agregue a propósito, en lugar de viajar por defecto. El
comportamiento por omisión es no compartir.

**Evidencia.** `apps/api/src/modules/ai/contract-closure.ts` (`ContractClosureFacts`
y `toClosureFacts`); `apps/api/src/modules/ai/daily-context.ts` (`toModelFacts`);
las pruebas de seudonimización en `contract-closure.spec.ts` y
`daily-context.service.spec.ts`.

### 1.4. ¿Qué pasa si se cae el proveedor del modelo?

**Corto.** El sistema entrega el mismo resultado por un camino determinista y lo
declara. La priorización la ordenan reglas propias y el resumen lo redactan
plantillas. El cliente del modelo nunca lanza: sin credencial, con la llamada
cortada por tiempo, con un error del proveedor o con una respuesta que no valida
contra el esquema, devuelve ausencia de respuesta y el servicio sigue por su
camino. La respuesta que llega a la pantalla trae un campo que dice si el orden lo
resolvió el modelo o las reglas.

**En la demostración corre con el modelo.** El ambiente tiene la credencial
configurada, así que las dos funciones usan el modelo y la interfaz lo declara con
su nombre. La credencial vive en la configuración del ambiente y no en el
repositorio, que es público; cambiar de proveedor sigue siendo configuración (raíz
de la API, identificador del modelo y credencial) y no código.

**Conviene mostrar el respaldo.** El panel se responde siempre con el orden por
reglas y el del modelo llega unos segundos después. Se ve en vivo, porque la
leyenda al pie cambia sola de las reglas al modelo. Con eso queda mostrado que la
funcionalidad no depende de que el proveedor conteste.

**Evidencia.** `apps/api/src/modules/ai/language-model.client.ts` (el cliente que no
lanza, el corte por tiempo, la credencial resuelta en el primer uso);
`apps/api/src/modules/ai/priority-rules.ts` y
`apps/api/src/modules/ai/closure-summary-template.ts` (los dos respaldos);
`apps/api/src/modules/ai/ai-priorities.service.ts` (el campo que declara qué camino
corrió); sección 5 del informe final.

### 1.5. ¿Por qué la cobertura es la que es?

**Corto.** Hay dos números y conviene decir los dos. Al cierre de la primera
versión la cobertura de líneas de la API era 42,44 %, con 43,52 % de funciones y
32,28 % de ramas, y el informe la declaraba como baja. En la medición de cierre
es 81,39 % de líneas, 80,46 % de sentencias, 79,92 % de funciones y 70,23 % de
ramas. La web, que no tenía pruebas, tiene 96,02 % de líneas, y el paquete
compartido, 96,48 % (el informe advierte que no se verificó cuánto de ese salto
responde a un cambio de alcance de la medición).

**Si insisten.** Subió durante el piloto porque cambió el proceso: la definición
de hecho de cada pedido exige pruebas unitarias y de integración, y el control de
calidad de SonarCloud bloquea el pedido si el código nuevo tiene menos de 80 % de
cobertura. El piso de la integración continua sigue en 38 % de líneas, funciones
y sentencias y 27 % de ramas. Es un punto débil y hay que reconocerlo: quedó muy
por debajo de la cobertura real y hoy no detectaría una caída grande. Lo que
frena una regresión es el control sobre el código nuevo. La suite de integración
corre aparte y no cuenta para la medición de la API: son 2.322 pruebas en 146 archivos, y su cobertura se suma en SonarCloud, que mide la combinada.

**Evidencia.** `apps/api/jest.config.ts` (el piso); `docs/pruebas.md`, sección de
cobertura; `../calidad/08-herramienta-sonarcloud.md` (las condiciones del control
de calidad); informe final, secciones 4 y 10.7.

### 1.6. ¿Por qué no hay pruebas de navegador, si estaban en los objetivos?

**Corto.** Estaban comprometidas y no se entregaron. Es un desvío, está declarado
como tal, y no hay una excusa técnica: fue una decisión de asignación de esfuerzo
en la última etapa. Con el tiempo que quedaba, construir la suite de integración de
nivel HTTP sobre la API completa daba más señal por hora invertida que automatizar
tres o cuatro recorridos de pantalla.

**Si insisten.** La decisión tuvo un costo concreto: la transición de estado de la
rendición nunca funcionó desde la interfaz porque la pantalla enviaba un nombre de
campo distinto al que esperaba el servidor. Las pruebas del servicio pasaban,
porque no atraviesan la pantalla, y las de integración también, porque llaman a
la API con el nombre correcto. Un recorrido de navegador lo habría encontrado el
primer día. Con lo que sabemos ahora, habría sido mejor recortar una de las dos
funciones con modelo de lenguaje, que el plan de sprints contemplaba, y entregar
los recorridos.

**Qué cambió con el piloto.** La web tiene ahora 3.516 pruebas en 314 archivos,
que corren en la integración continua. Son pruebas de componentes y de pantallas
sobre un DOM simulado, no recorridos en un navegador contra la API levantada. El
hueco se achicó pero sigue: un error de contrato entre la pantalla y el servidor
todavía puede pasar las dos suites.

**Evidencia.** `01-alcance-y-objetivos.md` (el objetivo específico);
`04-backlog.md`, ítem 27; `04-plan-sprints.md` (la previsión de recortar los ítems
25 y 26); `docs/pruebas.md` (las pruebas que llama de integración son de nivel
HTTP, no recorridos de interfaz); secciones 4 y 5 del informe final.

### 1.7. ¿Cómo se protegen las claves privadas de los certificados fiscales?

**Corto.** Con cifrado en sobre. Cada certificado se cifra con una clave de datos
propia, generada al azar en el momento; esa clave de datos se envuelve con una
clave maestra que vive en la configuración del ambiente y nunca en la base. En la
base quedan sólo dos cosas: el certificado cifrado y la clave de datos envuelta.
La clave de datos no sale nunca del servicio que la usa.

**Si insisten.** El esquema admite rotar la clave maestra reenvolviendo las claves
de datos, sin volver a cifrar los certificados. La clave maestra se valida en el
primer uso y no en el arranque, para que una inmobiliaria que no factura
electrónicamente no dependa de una configuración que no le corresponde; por eso
una instancia sin esa clave levanta igual. Y si la clave maestra es incorrecta,
el desenvolvimiento falla y la operación falla: no hay camino que devuelva la
clave privada sin la clave maestra correcta.

Después de la revisión del profesor, el mismo criterio se extendió a los
datos personales (CUIT, DNI y CBU) y a los archivos, con otra clave maestra
(ADR-0024 y ADR-0027).

**Lo que hay que reconocer.** La clave maestra es una variable de ambiente. La
protección es tan buena como la protección del ambiente de despliegue; no hay
módulo de seguridad de hardware ni servicio de gestión de claves detrás. Para el
alcance de este trabajo es una decisión razonable y está declarada; para una
operación real con volumen, el paso siguiente es un servicio de gestión de claves.

**Evidencia.** `apps/api/src/common/crypto/crypto.service.ts` (el esquema, la
jerarquía de claves y la rotación); `apps/api/src/common/crypto/crypto.service.spec.ts`
y `crypto.service.extra.spec.ts`; `apps/api/src/modules/invoices/certificate.service.ts`;
`docs/despliegue.md`, tabla de variables. **En la defensa no se muestra ninguna
clave ni ningún valor de configuración.**

### 1.8. ¿Qué pasa si dos inmobiliarias administran la misma propiedad?

**Corto.** Cada una tiene su propia fila. No hay una entidad de propiedad
compartida: la propiedad pertenece a exactamente una inmobiliaria, igual que todo
el resto del dominio, y la misma dirección cargada por dos inmobiliarias son dos
registros independientes con sus propios contratos, liquidaciones y reclamos.
Ninguna de las dos ve la fila de la otra.

**Si insisten.** Hay que decir las tres consecuencias, porque son reales. Primero,
el dato queda duplicado y no hay nada que lo detecte: no existe restricción de
unicidad por dirección, y no podría existir sin cruzar el límite entre
inmobiliarias. Segundo, el micrositio público de cada una publica su propia versión
del aviso, así que la misma propiedad puede aparecer dos veces en internet con
datos distintos. Tercero, la operación compartida entre inmobiliarias (el
corretaje conjunto, con las dos operando sobre el mismo registro) no está modelada
y no se puede representar hoy.

**El argumento de fondo.** Es la consecuencia aceptada del aislamiento por fila.
El invariante en el que se apoya la seguridad del sistema es que cada fila del
dominio pertenece a una sola inmobiliaria, y una entidad visible por varias lo
rompe. Si el negocio lo pide, la forma de resolverlo es un modelo explícito de
operación compartida, con una entidad propia que vincule dos inmobiliarias con su
reparto pactado, y no una excepción en el filtro. Queda como trabajo futuro. El
piloto no lo cambia: el coorretaje que pidió la inmobiliaria piloto (ítem 41,
integrado en el pedido #168) es el registro de la parte del honorario que
corresponde a otra inmobiliaria dentro de la operación propia, sin filas
compartidas.

**Evidencia.** `apps/api/prisma/schema.prisma`, modelo `Property` (columna de
inmobiliaria, índices por inmobiliaria, sin unicidad por dirección);
`docs/adr/0003-multi-tenant-row-level.md`; `03-modelo-datos.md`. Lo mismo aplica a
`Person`, que es única por inmobiliaria e identificación fiscal: la misma persona
en dos inmobiliarias son dos registros.

### 1.9. ¿Qué impide que un cliente pida datos de otra inmobiliaria cambiando un identificador?

**Corto.** El identificador de inmobiliaria no se acepta del cliente. Sale siempre
del token verificado, lo escriben las estrategias de autenticación después de
verificar la firma, y viaja por el contexto de la petición hasta la capa de
persistencia, donde la extensión del cliente de base de datos lo inyecta en el
filtro de cada lectura, de cada mutación y en los datos de cada creación. Pedir el
registro de otra inmobiliaria por su identificador devuelve no encontrado, porque
la consulta lleva además el filtro de la inmobiliaria propia.

**Demostrable en vivo.** El paso 17 del recorrido de `docs/demo.md` entra con el
administrador de una segunda inmobiliaria y muestra las mismas pantallas con datos
completamente distintos.

**Evidencia.** `apps/api/src/common/auth/jwt.strategy.ts` y `portal-jwt.strategy.ts`;
`apps/api/src/common/tenant/`; `apps/api/test/tenant-isolation.e2e-spec.ts`;
`docs/api.md`, convenciones generales.

### 1.10. ¿Y si mañana agregan una tabla y se olvidan de sumarla al filtro?

**Corto.** Rompe la suite de pruebas. Hay una prueba que compara la lista de modelos
alcanzados por la extensión contra el esquema y exige que todo modelo con columna de
inmobiliaria esté alcanzado.

**Cómo apareció.** Esa prueba se escribió porque el problema existía. Al comparar la lista contra el esquema durante la etapa de cierre
aparecieron dos discrepancias: la lista nombraba tres modelos de inventario de
propiedad que el esquema no tiene, entradas sin efecto, y había un modelo con columna
de inmobiliaria que no estaba en la lista, el registro de exportaciones del libro de
IVA ventas. No hubo fuga por ese lado, y la razón era accidental y no de diseño: su
único acceso en todo el sistema es una escritura de la tarea programada de
facturación, que va por el cliente sin extensión y con la inmobiliaria puesta a mano,
o sea el camino que el ADR declara legítimo. Pero nada había impedido que se agregara
sin sumarlo. Se corrigieron las dos discrepancias, se agregó la prueba que compara
lista y esquema, y se verificó que esa prueba falla al quitar un modelo de la lista.
Desde entonces el modelo pasó de 55 a 113 entidades y la prueba siguió cumpliendo su
función.

**Con qué cerrar.** La deuda está declarada en el ADR y tiene dos salidas
identificadas: derivar la lista del esquema, de modo que un modelo con columna de
inmobiliaria quede alcanzado por construcción y la única lista a mano sea la de
excepciones, o mover el filtro al motor con seguridad a nivel de fila. La segunda
está evaluada y descartada para este alcance, con las razones escritas en el
ADR-0006.

**Evidencia.** ADR-0006, sección de consecuencias negativas;
`apps/api/src/common/tenant/prisma-tenant.extension.ts` frente a
`apps/api/prisma/schema.prisma`; sección 7 del informe final.

### 1.11. ¿Por qué aislamiento por fila y no una base o un esquema por inmobiliaria?

**Corto.** Porque el costo operativo de las otras dos no se justifica en este
alcance, y las razones se escribieron antes de implementar. Un esquema por
inmobiliaria obliga a aplicar cada migración a tantos destinos como clientes y
encarece el monitoreo; una base por inmobiliaria multiplica la infraestructura por
cliente y deja sin solución simple la sincronización del esquema. El aislamiento
por fila da una sola base, un solo juego de migraciones y alta instantánea de una
inmobiliaria nueva.

**Lo que hay que conceder.** Es el esquema que más depende de la aplicación, y por
eso el riesgo estaba anotado en el ADR-0003 desde antes de escribir el primer
módulo, y por eso se lo revisó específicamente antes de la etapa de pruebas. El
resultado de esa revisión es el ADR-0006.

**Evidencia.** `docs/adr/0003-multi-tenant-row-level.md` (las tres alternativas, la
elección y los riesgos con sus mitigaciones), fechado antes del primer módulo de
dominio.

### 1.12. ¿Cómo probaron la facturación electrónica sin operar contra el organismo?

**Corto.** Hay dos caminos y están separados. El módulo habla con el servicio real
del organismo (autenticación con el certificado, solicitud del comprobante,
número de autorización) y para las pruebas automatizadas hay un simulador incluido
en el repositorio que responde en su lugar, activado por configuración. Ninguna
prueba automatizada consulta al organismo: sería dependencia externa dentro de la
integración continua. Las unitarias simulan las llamadas HTTP al organismo, y una
suite de integración recorre la emisión completa hasta la base con el simulador
activo (`ARCA_MOCK=1`): emisión, numeración correlativa, dos emisores con el mismo
número, idempotencia y aislamiento. Contra el ambiente de prueba del
organismo se verificó una parte: el 7/12/2026 ARCA autorizó en homologación una
factura C a consumidor final y su nota de crédito. No se probaron las clases A y
B, ni la moneda extranjera, ni el emisor delegado, falta la confirmación de un
contador y la emisión en producción sigue bloqueada.

**El caso que conviene contar.** El primer intento falló: el pedido de acceso se
firmaba de una forma que el organismo rechaza, y ni las pruebas ni el simulador lo
veían porque no validan la firma (DEF-846). La misma corrida dejó cuatro
limitaciones que siguen abiertas.

**Si insisten.** Si la demostración corre contra el simulador, se dice; está
previsto así en el guion. Y si el organismo no responde
durante una emisión en vivo, la contingencia también está prevista: se muestra un
comprobante ya emitido con su número de autorización y su PDF, y se explica el
circuito sobre eso.

**Evidencia.** `docs/homologacion-arca.md` (lo probado y lo que falta);
`docs/pruebas.md` (el simulador y su variable);
`apps/api/src/modules/invoices/arca/`; `docs/demo.md`, paso 10 y contingencias.

### 1.13. La anulación de un comprobante, ¿borra algo?

**Corto.** No. La anulación es fiscal: se emite una nota de crédito contra el
comprobante original, que sigue existiendo con su número y su autorización. Un
comprobante autorizado por el organismo no se puede eliminar.

**Evidencia.** `docs/api.md`, sección de facturación electrónica; `docs/demo.md`,
paso 10; `03-modelo-datos.md`.

### 1.14. ¿Por qué los índices se consumen como variación y no como nivel?

**Corto.** Porque es como se publican y como se pactan los ajustes: el contrato se
actualiza por la variación del período, no por el cociente entre dos niveles
absolutos que el sistema podría no tener completos. Confundir las dos cosas produce
factores de ajuste sin sentido, y es la decisión de dominio más delicada del
módulo.

**Lo que hay que agregar.** Es un error que ninguna prueba unitaria detecta si la
prueba parte del mismo malentendido que el código. La cobertura no ayuda en ese
caso; hay que entender el dominio antes de escribir el cálculo.

**Evidencia.** `apps/api/src/modules/index-data/`;
`apps/api/test/e2e/index-data.e2e-spec.ts`; `03-modelo-datos.md`; lecciones del
Hito 2.

### 1.15. ¿Por qué las modalidades de ajuste no son las que dice el documento de alcance?

**Corto.** Porque el documento de alcance decía IPC, UVA y valor manual, y lo
primera versión entregó son IPC, ICL, CCP, porcentaje fijo y personalizado, con la
tabla histórica de índices admitiendo IPC, ICL, CVS, CER y UVA. El cambio fue de
dominio: se priorizó el ICL, y el valor manual quedó cubierto por el porcentaje
fijo y el personalizado. Después se sumó UVA, que hoy se ofrece en el alta; el
escalonado está en el modelo y no se ofrece. La documentación de planificación se
corrigió contra el sistema en la última etapa.

**Lo que hay que reconocer.** Que se corrigió al final es en sí un desvío, y está
declarado: durante meses hubo documentos de planificación que describían un sistema
distinto del que se estaba construyendo. La lección operativa que queda es que el
cambio de dominio y la actualización del documento que lo describe pertenecen al
mismo cambio.

**Evidencia.** `01-alcance-y-objetivos.md` frente al enumerado de modalidades en
`apps/api/prisma/schema.prisma`; `03-modelo-datos.md`; sección 5 del informe final.

### 1.16. ¿Por qué la rendición al propietario no estaba en el backlog?

**Corto.** Porque el backlog priorizado enumera los ítems 05 a 29 del cronograma y
ninguno era la rendición, aunque el caso de uso estaba declarado desde la
planificación (es el CU-13). El backlog tenía un hueco: enumeraba los módulos por
donde entra el dinero y no el que lo reparte.

**Cómo se detectó.** Al cerrar el Hito 2, cuyo criterio de aceptación obligaba a
recorrer el circuito completo. El sistema sabía cuánto había cobrado de cada
contrato pero no cuánto le correspondía a cada propietario después de la comisión y
las deducciones, así que ese número se seguía calculando por fuera. Está anotado
como próximo paso en el documento del Hito 2, en esos términos, y se construyó en
el Hito 3.

**Lo que conviene agregar.** El patrón se repitió con el piloto, y esta vez se
detectó antes de construir: el documento que más trabajo le cuesta a la
inmobiliaria no es la rendición por contrato sino el estado de cuenta consolidado
de cada locador, que no estaba en ningún documento de la tesis. Salió del
relevamiento (FB-10) y es el ítem 37.

**Evidencia.** `04-backlog.md`; `02-roles-y-casos-uso.md`, CU-13; `hito-02.md`,
próximos pasos; `hito-03.md`, alcance entregado; sección 5 del informe final;
`31-registro-de-feedback.md`, FB-10.

### 1.17. ¿El panel puede mostrar un número desactualizado?

**Corto.** Sí, hasta quince minutos. Las agregaciones del panel se guardan en
memoria por inmobiliaria con vencimiento por tiempo, y registrar un pago o cerrar
una liquidación no descarta lo cacheado. Es una limitación conocida y declarada.

**Si insisten.** El arreglo está diseñado y escrito al lado del código: emitir
eventos de dominio en las operaciones que mueven las métricas y descartar el caché
de esa inmobiliaria al recibirlos. Es trabajo acotado y no se hizo por prioridad.
Hay además una segunda limitación del mismo caché: es de proceso, así que con más
de una instancia de la API cada una tiene su copia y dos peticiones consecutivas
pueden ver números distintos dentro de la ventana. Escalar horizontalmente exige
moverlo a un almacén compartido.

**Evidencia.** `apps/api/src/modules/dashboard/dashboard-cache.service.ts`;
sección 7 del informe final.

### 1.18. ¿Cómo se garantiza que un inquilino del portal no vea el contrato de otro?

**Corto.** Con dos filtros que se aplican juntos. El token del portal es de un
ámbito distinto del token del personal (uno no sirve en el lugar del otro, y eso
está probado) y trae la inmobiliaria y la persona. Las consultas del portal van por
el cliente con la extensión, así que llevan el filtro de inmobiliaria inyectado, y
además filtran explícitamente por la persona autenticada a través de su vínculo con
el contrato. Sin persona en el contexto, la consulta se rechaza.

**Evidencia.** `apps/api/src/modules/portal/portal.service.ts`;
`apps/api/src/common/auth/portal-jwt.strategy.ts`;
`apps/api/test/e2e/portal.e2e-spec.ts` y `portal-auth.e2e-spec.ts` (que incluye el
rechazo de tokens del ámbito equivocado y la rotación del token de refresco).

### 1.19. Un error del servidor, ¿puede filtrar información interna?

**Corto.** No hay camino que evite el filtro global de excepciones, y sobre un error
no previsto responde siempre el mismo texto genérico, sin código de origen, sin
detalle y sin traza. Lo que queda en el registro del servidor es la línea completa,
con el método, la ruta, el estado, el identificador de traza, la inmobiliaria y el
usuario, más el stack. El cliente recibe el identificador de traza, con el que el
reporte de un usuario se puede buscar en el registro.

**Si insisten.** Antes del filtro, una violación de unicidad llegaba al cliente como
error 500 con el mensaje interno del motor, que incluye el nombre de la restricción
y la tabla. Hoy llega como 409, que además es lo que corresponde semánticamente.

**Demostrable en vivo.** Paso 19 del recorrido: forzar un error de validación y
mostrar el cuerpo con su código y su identificador de traza.

**Evidencia.** `docs/adr/0005-manejo-uniforme-de-errores.md`;
`apps/api/src/common/filters/all-exceptions.filter.ts` y su prueba unitaria, que
recorre cada rama.

### 1.20. ¿Qué pasa si se despliega sin configurar las variables obligatorias?

**Corto.** Depende de la variable. Si falta la conexión a la base de datos o, en
producción, el secreto de firma de los tokens, la API no arranca. Si falta la clave
maestra de los certificados, el sistema levanta igual y el error aparece recién en
la operación que necesita cifrar o descifrar, que es deliberado. En cambio, si en
producción falta la clave maestra de los datos y los archivos, `/api/health`
responde 503 y el despliegue nuevo no reemplaza al anterior.

**Con qué cerrar.** El secreto de firma fue, hasta la revisión final, una
limitación declarada: la aplicación arrancaba con un valor de reserva escrito en el
código, que es público. Al verificar el informe contra el código se corrigió: en
producción la falta de la variable impide el arranque, y fuera de producción se usa
la clave de desarrollo con un aviso en el registro.

**Evidencia.** `docs/despliegue.md`, tabla de variables y su columna de
consecuencia; sección 7 del informe final.

### 1.21. ¿Las tareas programadas están probadas?

**Corto.** En parte. En la primera versión no estaban probadas como tareas: su
lógica se probaba sólo a través de los servicios que invocan, y hubo un
antecedente, porque faltaba registrar el planificador en la aplicación y durante
un tiempo no corrieron los avisos, el cálculo de punitorios ni la obtención de
índices, sin que nada lo indicara. Hoy varios procesos programados tienen prueba
unitaria propia (índices, proceso fiscal, avisos y punitorios desde antes del
piloto; liquidaciones, reportes, ventas y plazo de respuesta de la bandeja desde
el piloto), y el recorrido por inmobiliaria que usan pasa por una pieza común con
su prueba. Lo que sigue sin probarse es el disparo por horario en un ambiente
levantado.

**Lo que agrega el endurecimiento del aislamiento.** Una tarea programada que use
el cliente equivocado falla en lugar de correr sin filtro. Es el intercambio
buscado, y es una razón más para probarlas.

**Evidencia.** `apps/api/src/common/scheduler/` (`cron.service.spec.ts` y
`tenant-cron.spec.ts`) y los `*.scheduler.spec.ts` de cada módulo;
`docs/pruebas.md`; ADR-0006, consecuencias negativas; lecciones del Hito 2;
secciones 4 y 7 del informe final.

### 1.22. ¿Los reclamos del portal notifican a alguien?

**Corto.** Hoy sí; en la primera versión no. Al cierre de la primera versión el
servicio de notificación de reclamos dejaba una línea en el registro del servidor
y no creaba un aviso ni enviaba un correo, y el informe lo declara como limitación
en la sección 7. Desde el pedido #172 el servicio crea el aviso para el personal
cuando entra un reclamo o un comentario, y al inquilino le avisa el cambio de
estado por la bandeja de salida, por WhatsApp si dio su consentimiento y si no
por correo.

**Si insisten.** En el ambiente `piloto` la mensajería está en modo apagado: el
mensaje al inquilino queda en la bandeja con su motivo y no sale hasta que la
inmobiliaria apruebe los envíos. El aviso interno al personal no depende de ese
modo.

**Evidencia.** `apps/api/src/modules/tickets/ticket-notification.service.ts`;
`../adr/0013-mensajeria-saliente-con-outbox-y-cobranza-escalonada.md`; sección 7
del informe final.

### 1.23. ¿Cómo encontraron los últimos defectos? ¿Y cuántos quedan sin encontrar?

**Corto.** No leyendo código. Los cinco últimos de la primera versión aparecieron
por cuatro vías distintas: ejercitar el proveedor real, mirar datos reales con
desconfianza, abrir las pantallas en un navegador y medir en lugar de suponer. La
sección 6 del informe los detalla uno por uno. En el piloto pasó lo mismo a otra
escala: los dos ensayos generales sobre una copia de la cartera encontraron
veinticuatro defectos, uno de ellos bloqueante, que la suite sintética no veía
(informe, sección 9.5).

**El caso que conviene contar** es el de la fecha de saldado. El resumen de un
contrato informaba cero por ciento de puntualidad sobre seis cobranzas pagadas en
fecha. Los datos estaban bien: el sistema guardaba como fecha de pago el momento en
que el pago se registraba, así que le atribuía al inquilino la demora
administrativa de la inmobiliaria. Y esa fecha alimenta el puntaje del inquilino,
que es un dato con el que se decide si se le alquila a alguien. Ninguna prueba lo
cubría, y sobrevivió a la etapa completa de pruebas integrales.

**El caso de la corrección refutada**, que conviene contar antes de que lo
pregunten: una de esas correcciones fue refutada por su propia prueba. Al
reescribir el indicador de ocupación se hizo histórico el numerador y quedó el
denominador anterior; la prueba escrita para verificar la corrección falló en
integración continua.

**Cuántos quedan.** No se sabe. Lo que se puede decir es dónde se buscó y dónde
no: hay pruebas unitarias, de componentes de la web y de integración de la API;
no hay pruebas de navegador, y la medición de carga de la API completa son dos
corridas, de una sola pasada cada una (`../prueba-de-estres.md`). Todavía no hay uso real: el
7/12/2026 hubo una demostración al titular, no operación. Las
limitaciones conocidas están en las secciones 7, 9.11 y 10.8 del informe.

**Evidencia.** Sección 5 del informe final (el desvío de método), sección 6
(las cuatro vías), sección 7 (lo que queda abierto).

### 1.24. ¿Cuál es el aporte del trabajo, más allá de ser un sistema que funciona?

**Corto.** Tres cosas, y conviene tenerlas ensayadas.

La primera es metodológica. Un mecanismo de seguridad que depende de que nadie se
olvide de aplicarlo es una convención. Se revisó el aislamiento con criterio de
seguridad antes de la etapa de pruebas, se encontró que fallaba abierto, se
encontraron dos casos reales en código ya revisado, y se lo invirtió documentando
el razonamiento, las alternativas descartadas y las consecuencias negativas de la
elección. Desde entonces esa clase de defecto produce un error, y la superficie a
auditar es un conjunto enumerable de excepciones.

La segunda es sobre integrar un componente no determinista en un dominio
financiero, donde lo difícil es poder sostener el resultado. Se le quitó al modelo
la posibilidad de calcular, se le mandan datos sin información personal, se valida
lo que vuelve contra las cifras conocidas y hay siempre un camino determinista de
respaldo. El esquema se puede aplicar en otros dominios.

La tercera es la validación con una operación real, todavía sin un ciclo mensual
cerrado. El relevamiento de una
inmobiliaria cambió el modelo antes de cargar datos (locadores, reglas pactables
por contrato, tres flujos de cobro), y la reconciliación al centavo contra su
sistema actual es el criterio de aceptación, primero con casos sintéticos en cada
cambio y después con ensayos sobre una copia de la cartera.

**Evidencia.** ADR-0006 y el módulo de asistencia sobre el modelo de lenguaje;
secciones 8 y 9 del informe final.

### Preguntas sobre el piloto

Se agregaron el 2 de noviembre de 2026, con el piloto en curso, y se actualizaron con el estado del 4 de noviembre, que es el de la sección 9 del informe final, y se revisaron después contra la sección 10. Se vuelven a actualizar con el anexo de validación después de cada ciclo; en la defensa se contesta con el estado del último ciclo cerrado, no con el plan.

### 1.25. ¿Por qué el locador no es el propietario? ¿No es lo mismo?

**Corto.** No, y suponerlo era un error del modelo original. El propietario es quien figura como dueño del inmueble; el locador es quien tiene la potestad de alquilarlo y firma el contrato en ese carácter. Suelen coincidir, pero el relevamiento mostró que el locador puede ser el titular, un usufructuario, un sublocador o un acreedor, que un inmueble puede tener varios, que lo que cobra cada uno no coincide necesariamente con su parte como dueño y que hay apoderados que firman o cobran por otro, con firma conjunta o indistinta. Por eso un contrato tiene uno o más locadores, cada uno con su porcentaje de cobro y su vigencia, que en cada fecha suman exactamente cien; la titularidad se registra aparte, es opcional y no decide quién cobra.

**Si insisten.** El cambio salió del relevamiento: el registro lo tiene como FB-01 y FB-02. Se resolvió antes de cargar datos reales, que es lo que lo hizo barato; con la cartera cargada sobre el modelo viejo habría sido una migración de datos con reparto dudoso en cada contrato compartido. Los contratos que el sistema anterior no distinguía se cargaron marcados para revisar el reparto. La rendición, la activación del contrato y las plantillas leen ahora de los locadores, en el mismo cambio, para que no convivan dos fuentes.

**Evidencia.** `../adr/0007-locadores-apoderados-y-titularidad.md`; `31-registro-de-feedback.md`, FB-01 y FB-02; `02-roles-y-casos-uso.md`, CU-25 y CU-26; `../calidad/05-casos-de-prueba.md`, CP-110 a CP-119 y CP-244 a CP-256.

### 1.26. ¿Cómo se validó el sistema en uso real?

**Corto.** Con una inmobiliaria real y su ciclo mensual, en cuatro escalones que no se saltean: una línea base que mide cómo trabaja hoy, un ciclo en sombra en el que el equipo reproduce su mes en Realfy, un ciclo en paralelo en el que la inmobiliaria compara, y un ciclo en el que opera ella con su sistema actual de respaldo. Las metas (diferencia cero en la reconciliación, tiempo del ciclo, atraso del estado de cuenta y valoración de uso) se fijaron antes de medir.

**Lo que hay que decir sin que lo pregunten.** El escalonado de ciclos es el plan y no
se completó. Al 4/11 el piloto tiene hecho el relevamiento (28 hallazgos, 26 implementados), la carga de la cartera real con sus servicios y reglas de traslado, y dos ensayos generales del primer ciclo sobre una copia de la base, que encontraron veinticuatro defectos ya corregidos. El 7/12/2026 hubo una demostración: el titular de la inmobiliaria miró el sistema junto con un integrante del equipo y dio su opinión y sus tiempos estimados. No operó el sistema, no hubo medición con cronómetro ni casos de prueba ejecutados por él, y en el ambiente del piloto no hay cobros, estados de cuenta ni ingresos de la inmobiliaria registrados. La migración sigue incompleta (faltan boletas, saldos iniciales, plantillas y ventas) y no se cerró ningún ciclo mensual. Los hallazgos del registro de feedback son
del relevamiento y así se presentan: el registro distingue los dos orígenes con
etiquetas distintas.

**Evidencia.** `30-piloto.md`, «Objetivos y métricas» y «Fases y fechas»; `31-registro-de-feedback.md`, «Relevamiento y uso real»; `../calidad/12-piloto.md`; el anexo de validación en campo del informe final.

### 1.27. Hay datos personales reales. ¿Cómo se protegen, y qué hay en un repositorio público?

**Corto.** En el repositorio no hay ningún dato real: ni nombres, ni documentos, ni montos, ni el nombre de la inmobiliaria. Los datos reales viven solo en el ambiente `piloto`, que tiene base, almacenamiento y secretos propios, separados del de demostración; los scripts de migración, las listas de corrección y la evidencia de cada ciclo se guardan fuera del repositorio con acceso restringido al equipo. La demostración de la defensa usa datos sintéticos.

**Si insisten.** La base legal del tratamiento es la ejecución de los contratos de locación, que la Ley 25.326 exceptúa del consentimiento; lo que excede el contrato, como la mensajería instantánea, exige consentimiento y baja, y por eso la mensajería registra el consentimiento por canal y está en modo apagado en `piloto`. El 7/12/2026 el titular de la inmobiliaria autorizó, de palabra, que se la nombre y que se den cifras agregadas en el informe formal de la tesis, que es un documento aparte y no está en este repositorio. En este repositorio, que es público, no se la nombra ni se publican cifras de su cartera. No hay un acuerdo escrito de tratamiento de datos. Las lecturas sensibles —documento, cuentas bancarias, comisiones, rendiciones, reportes, facturas y auditoría— tienen una política por rol que se puede cerrar sin desarrollo, y la API falla cerrado si no la puede cargar.

**Evidencia.** `../privacidad-datos.md`; `../adr/0014-ambiente-piloto-con-datos-reales.md`; `../operacion-piloto.md`; `02-roles-y-casos-uso.md`, «Matriz de lectura de datos sensibles».

### 1.28. ¿Qué pasó con la reconciliación?

**Corto.** El criterio es diferencia cero por contrato —total del recibo, comisión y neto al locador— y por locador —total del estado de cuenta—, o cada diferencia explicada y registrada como hallazgo o como defecto. No se cerró ningún ciclo mensual completo, así que no hay un resultado de
reconciliación en campo para informar. Si antes de la defensa se cierra uno, se
informan sus diferencias y el destino de cada una, aunque no sean cero.

**Lo que ya se sabe.** Los dos ensayos generales del 3 y el 4/11, sobre una copia de la base de `piloto`, reprodujeron octubre sin diferencias por regla ni por error del sistema en alquiler, comisión, cargos y punitorios; la diferencia fue la falta de las boletas de impuestos y servicios, que todavía no estaban cargadas. Son ensayos corridos por el equipo y no el resultado del C1, y sus cifras no están en este repositorio.

**Si insisten.** La reconciliación tiene dos mitades. La que corre en la integración continua usa casos sintéticos con la forma real y se puede repetir en el momento; la que usa los datos reales corre fuera del repositorio y solo se publica agregada. Una diferencia que viene de algo que el sistema anterior hacía implícitamente se registra como hallazgo; una que viene de un error de Realfy, como defecto, con su prueba primero en rojo.

**Evidencia.** `../calidad/12-piloto.md`; `30-piloto.md`, «Criterio de reconciliación»; `32-migracion.md`.

### 1.29. ¿Por qué tantas reglas configurables por contrato? ¿No complica el sistema?

**Corto.** Lo complica, y es necesario para que sirva. Con la normativa de alquileres vigente casi todo es pactable, y el relevamiento lo confirmó regla por regla: el vencimiento, el prorrateo, el rezago y la base del ajuste, el punitorio, quién paga cada impuesto, el umbral de anticipo. Cada vez que el equipo supuso una regla «de la inmobiliaria», apareció un contrato que la pactaba distinto. La solución es una sola y se aplica igual en todas partes: un valor por defecto de la inmobiliaria, una versión de reglas del contrato que lo pisa y acuerdos fechados para los cambios posteriores, que crean una versión nueva sin reescribir la anterior.

**Si insisten.** La complejidad está contenida en dos lugares: la resolución de la regla vigente a una fecha, que es una sola función, y los motores de cálculo, que son puros, viven en el paquete compartido y se prueban con valores calculados a mano. Lo que se evitó es la alternativa: reglas fijas en el código, que obligan a cambiar el sistema por cada contrato distinto, o a cambiarlo para todos cuando cambia uno.

**Evidencia.** `../adr/0010-reglas-versionadas-y-valores-por-defecto.md`; `../adr/0011-ajuste-con-rezago-estimacion-y-correccion.md`; `02-roles-y-casos-uso.md`, CU-32 y CU-37.

### 1.30. ¿Por qué se reabrió el Hito 4 y se amplió el alcance tan cerca de la entrega?

**Corto.** Porque la validación con usuarios reales era la limitación más seria que el propio informe declaraba, y la oportunidad de hacerla apareció con una inmobiliaria dispuesta. El Hito 4 ya tenía fecha 30/11 en el cronograma; lo que se reabrió fue el documento que lo daba por cerrado en agosto. Se eligió reabrirlo y no abrir un hito nuevo para contar una sola historia, y la ampliación del alcance se declara como desvío, con el hallazgo que motivó cada parte.

**Evidencia.** `hito-04.md`, «Por qué se reabre»; `01-alcance-y-objetivos.md`, «Revisión del alcance por el piloto»; `04-plan-sprints.md`, «Fases del piloto».

---

## 2. Puntos fuertes

Los que conviene mencionar primero, con lo que los respalda.

1. **El circuito completo cierra.** De la consulta en el micrositio público al
   estado de cuenta del locador, sin intervención manual sobre la base. Se puede
   mostrar de punta a punta y cada paso tiene prueba de integración.
2. **Las particularidades del contexto argentino están implementadas.** Ajuste
   por índices con tabla histórica, facturación electrónica con certificados por
   inmobiliaria, varios emisores y numeración por punto de venta, libro de IVA
   ventas, notas de crédito, punitorios configurables por inmobiliaria.
3. **El aislamiento entre inmobiliarias se revisó como problema de seguridad.**
   La revisión encontró dos fugas reales en código ya revisado y la corrección
   fue estructural. Está documentada con alternativas y consecuencias.
4. **Las decisiones están registradas.** Veintiocho registros de decisión: seis de la primera versión, trece del piloto y
   nueve de la revisión posterior (índice en `../adr/README.md`), con
   contexto, alternativas descartadas y consecuencias negativas asumidas. El
   ADR-0003 está fechado antes del primer módulo de dominio; el ADR-0006 documenta
   la corrección de un riesgo que ese mismo ADR había anotado.
5. **La verificación está automatizada.** Doce trabajos en cada cambio, ocho de
   ellos obligatorios para integrar: estilo, compilación, código muerto y
   duplicación, pruebas unitarias con cobertura (5.080 de la API, 1.365
   del paquete compartido y 3.516 de la web), aplicación de las 130 migraciones sobre
   una base vacía y su ensayo sobre datos sintéticos, 2.322 pruebas de integración
   contra PostgreSQL, despliegue efímero con prueba de humo y de esfuerzo, y el
   análisis de SonarCloud. El contrato con las fuentes externas de
   índices, no es obligatorio porque depende de terceros.
6. **El trabajo con el modelo de lenguaje está acotado por diseño.** Sin datos
   personales, sin cálculo, con la salida validada y con respaldo determinista que
   se declara en la respuesta.
7. **El error tiene una sola forma.** Un filtro global que ningún camino evita,
   con código de dominio e identificador de traza, y un error inesperado no
   devuelve nada interno.
8. **La documentación de operación existe.** Referencia de API, manual de
   pruebas, manual de usuario por rol, guía de despliegue y guion de la
   demostración.
9. **El sistema se está validando con una inmobiliaria real.** La cartera real
   está cargada y el ciclo mensual se ensayó dos veces sobre una copia; la
   reconciliación en campo ciclo por ciclo todavía no se hizo. Cada hallazgo sigue el
   mismo camino hasta una corrección verificada. El relevamiento cambió el modelo
   (locadores, reglas pactables, tres flujos de cobro) antes de cargar datos, que
   es cuando cambiarlo cuesta menos.

Las cifras de los puntos 4 y 5 son las de la medición de cierre del informe
final (sección 10.7). Antes de la defensa se vuelven a medir y se dice la fecha
de medición.

---

## 3. Puntos débiles reconocidos

Cada uno con lo que hay que contestar. La regla es adelantarlos.

| Punto débil | Con qué contestar |
|---|---|
| No hay pruebas de navegador, y estaban comprometidas | Es un desvío declarado. Se explica la decisión de asignación de esfuerzo, se nombra el defecto concreto que costó y se dice cuál habría sido la mejor decisión con lo que se sabe hoy. Las 3.516 pruebas de la web son de componentes, no de navegador (1.6). |
| La cobertura de la primera versión era de 42 % de líneas y 32 % de ramas | Se dicen los dos números: 42,44 % al cierre de la primera versión y 81,39 % de líneas y 70,23 % de ramas en la medición de cierre. El piso de la integración continua quedó en 38 %, muy por debajo de la cobertura real, y se reconoce (1.5). |
| La capacidad se midió tarde y con poco margen de confianza | El ítem 27 la contemplaba y en la primera versión no se hizo. Después hubo dos corridas sobre toda la API, de una pasada cada una: con 25 usuarios el p95 pasó de 3,09 s a 0,73 s (`../prueba-de-estres.md`). Quedan un techo cerca de 18 pedidos por segundo sin diagnosticar, y el panel, los cobros y el inicio de sesión lejos de su meta. La generación en segundo plano (#331) no se volvió a medir. |
| La lista de modelos filtrados se mantiene a mano | Se cuenta que había un modelo afuera, que se detectó comparando la lista contra el esquema, que se corrigió, y que ahora una prueba impide que vuelva a pasar. La mejora estructural queda declarada como pendiente (1.10). |
| El secreto de firma tenía valor de reserva en el código | Estaba declarado como limitación y se corrigió en la revisión final: en producción, sin la variable la API no arranca (1.20). |
| Las aprobaciones de los pedidos no equivalen a una revisión humana | Al cierre hay 253 pedidos integrados (contados en GitHub); 239 tienen aprobación registrada desde otra cuenta. Los 14 restantes son anteriores a la protección de la rama principal (30/10/2026): tres tienen revisión con comentarios y once no tienen ninguna. En los 178 del piloto en adelante (#105 a #354), la aprobación se registró desde la cuenta de otro integrante y se apoyó en revisiones hechas con herramientas de IA, con instrucciones específicas según el tipo de cambio. No equivale a una lectura humana de cada cambio; el control que se puede acreditar son las ocho verificaciones obligatorias. No se agregaron revisiones a posteriori. |
| El camino del modelo se verificó contra el proveedor recién al cierre | Hasta entonces corría contra dobles de prueba, y ejercitarlo contra el proveedor encontró cuatro defectos. Es un desvío de método y está declarado (1.4 y sección 5 del informe). |
| El panel puede mostrar números de hasta quince minutos | Limitación declarada, con el arreglo diseñado y la segunda limitación —caché de proceso— dicha también (1.17). |
| Los avisos de reclamos no se persistían en la primera versión | Era una limitación declarada y se corrigió en el piloto (#172): el aviso al personal se crea y el del inquilino sale por la bandeja de salida, que en `piloto` está apagada (1.22). |
| La documentación de planificación estuvo desalineada del sistema durante meses | Se declara como desvío, se enumera qué estaba mal y se dice la regla que quedó: la documentación se actualiza en el mismo cambio (1.15). |
| El aislamiento depende de la aplicación y no del motor | La alternativa está evaluada y descartada con las razones escritas en el ADR-0006, y es el paso siguiente si el proyecto crece (1.11). |
| No se puede representar una propiedad administrada por dos inmobiliarias | Es la consecuencia aceptada del aislamiento por fila. La forma de resolverlo está identificada y no pasa por una excepción en el filtro (1.8). |
| El disparo de las tareas programadas no está probado en un ambiente levantado | Varias tienen prueba unitaria propia; el antecedente de la primera versión se cuenta (1.21). |
| El piloto no terminó al momento de la defensa | No se cerró ningún ciclo mensual completo; se dice cuáles se cierran antes de la defensa y cuáles no. El cuarto ciclo cae alrededor del 20/02/2027 y puede quedar después de la defensa; si es así, se informa como cierre posterior, sin adelantar resultados (1.26). |
| Todavía no hay uso real | El 7/12/2026 hubo una demostración: el titular miró el sistema con un integrante del equipo y dio su opinión y sus tiempos estimados; no lo operó ni hubo medición. Ningún ciclo mensual se cerró y la migración está incompleta. Los hallazgos del registro de feedback son del relevamiento. Se muestra el mecanismo, no una validación estadística (1.26). |
| Hay datos personales reales en un ambiente operado por el equipo | Ambiente separado con secretos propios, copias fuera del proveedor, restauración ensayada con datos de demostración, despliegue controlado y nada en el repositorio. No hay acuerdo escrito de tratamiento de datos (1.27). |
| La reconciliación con datos reales no se puede reproducir desde el repositorio | Es a propósito: los datos no pueden estar ahí. Se reproduce la suite con casos sintéticos de la misma forma y se muestran los resultados agregados de cada ciclo (1.28). |
| La mensajería está apagada en el piloto | El dominio de correo está verificado y el envío de prueba llegó; faltan la cuenta de WhatsApp y la aprobación de la inmobiliaria para enviar a su cartera. Mientras tanto los documentos se descargan, los enlaces los comparte el Admin y el sistema no marca como enviado lo que no se envió. |
| Los resultados del piloto no tienen cifras en el repositorio | El titular autorizó de palabra, el 7/12/2026, cifras agregadas solo en el informe formal. Acá se muestran el método, los defectos encontrados y su corrección (1.27 y 1.28). |

---

## 4. Reparto de la exposición

El criterio es que cada uno defienda lo que construyó, porque es lo que puede
sostener cuando la pregunta baja al detalle. El reparto sale del historial del
repositorio, que se puede verificar con `git shortlog -sn --no-merges` y con
`git log --no-merges -- <ruta>` sobre cada módulo. Al cierre de la primera versión
del código, en el commit `98e34b7`, el reparto era de 105 commits de Romeo
Valdomero, 94 de Manuel Ferreras y 83 de Mariano (`marianonallar` en el
historial). Con el piloto, sobre la rama principal en el pedido #244, es de 344 de
Manuel, 293 de Romeo y 214 de Mariano. Para repartir la exposición importa qué
partes del sistema construyó cada uno más que el total.

### Manuel Ferreras: el circuito del dinero y la infraestructura de verificación

**Qué construyó.** El núcleo contractual y financiero de la API: contratos y sus
plantillas, liquidaciones, punitorios, la rendición al propietario, la facturación
electrónica (emisión contra el organismo con numeración por punto de venta,
comprobantes, notas de crédito y consulta de padrón), el cifrado de las
credenciales sensibles, el panel, los avisos, el portal del inquilino y su
autenticación, los servicios de la propiedad y las inmobiliarias. Es además quien
más tocó el esquema de datos y las migraciones, quien escribió la suite de
integración sobre base limpia, y quien hizo el endurecimiento del aislamiento.
Cinco de los seis registros de decisión de la primera versión son suyos, incluidos
el 0005 y el 0006.

**Qué expone.** La apertura y el cierre. En la apertura, el problema, el alcance y
el recorrido del circuito del dinero (contrato, ajuste, liquidación, pago,
morosidad, rendición), que es la parte más larga del recorrido. En el cierre, la
arquitectura, las decisiones registradas y el aislamiento fallando cerrado, que
es la pregunta más difícil y le corresponde a quien lo corrigió.

**Preguntas que le tocan.** 1.1, 1.7, 1.9, 1.10, 1.11, 1.16, 1.17, 1.23.

### Romeo Valdomero: la aplicación web y la superficie de acceso

**Qué construyó.** La mayor parte del frontend: las pantallas, el sistema de
tarjetas compartido para los listados (el registro de decisión 0004 es suyo), las
transiciones y las utilidades del cliente. En la API, la autenticación y los
usuarios, el micrositio público, el puntaje de inquilinos, los reportes y las
interacciones del módulo comercial, el libro de IVA ventas, y la respuesta uniforme
de error con el límite estricto en el ingreso. Construyó también la integración
continua inicial (estilo, compilación y pruebas), la priorización diaria y el
resumen de cierre sobre el modelo de lenguaje, y la mayor parte de la documentación
de la última etapa: la referencia de API, el manual de pruebas, el manual de
usuario por rol y el guion de la demostración, más las correcciones de la
documentación de planificación.

**Qué expone.** La demostración del sistema en la parte de interfaz (micrositio,
panel, propiedades, contrato, portal del inquilino en sus dos situaciones) y las
dos funciones con modelo de lenguaje, incluida la aclaración de que en el ambiente
de demostración corren contra el proveedor real, con la priorización determinista
como respuesta inmediata y la marca de origen visible en la interfaz. Le
corresponde también el cierre técnico sobre la forma uniforme del error y el
control de acceso por rol.

**Preguntas que le tocan.** 1.2, 1.3, 1.4, 1.18, 1.19, y la parte de interfaz de
1.6.

### Mariano (`marianonallar`): el dominio operativo y la puesta en marcha

**Qué construyó.** Los módulos operativos de la API: propiedades, personas, pagos,
reclamos y proveedores, interesados y embudos, tasaciones, importación y
exportación, los índices de ajuste, la auditoría, y el cliente de modelo de
lenguaje configurable por ambiente con el contexto del día. Del lado web, el panel
de prioridades y buena parte del lenguaje visual. También la puesta en marcha: la
ampliación de la integración continua a los cinco trabajos de la primera versión
(estilo, compilación, cobertura con su piso, migraciones desde cero y pruebas de
integración) y la guía de despliegue.

**Qué expone.** El recorrido operativo (propiedades y personas, el circuito del
reclamo de punta a punta entre el portal y el ámbito interno, la asignación de
proveedor por rubro y zona, los interesados y el embudo, la importación con
validación previa fila por fila) y la parte de ingeniería: los trabajos de
integración continua, con detenimiento en el que aplica todas las migraciones
sobre una base vacía, y el despliegue.

**Preguntas que le tocan.** 1.5, 1.12, 1.13, 1.14, 1.20, 1.21, 1.22.

### El piloto en el reparto

Los ítems del piloto siguen el mismo criterio: cada uno defiende lo que construyó.
Manuel es dueño de los ítems 30, 35, 37, 38, 40, 41 y 45 y coordina el piloto:
expone el relevamiento, el ciclo mensual y la liquidación completa, y contesta
1.26, 1.28 y 1.30. Mariano es dueño de los ítems 33, 34, 36, 39 y 42: expone el
modelo de locadores y apoderados, las reglas versionadas y el ajuste con rezago,
la caja y los cobros, y la migración de la cartera real, y contesta 1.25 y 1.29.
Romeo es dueño de los ítems 31, 32, 43 y 44: expone la base de proceso, los
usuarios y la política de lectura por rol, el ambiente piloto con su despliegue
y sus copias, y contesta 1.27. El ítem 46, la documentación, es de los tres.

### Preguntas que contesta quien la reciba

Las de alcance y método (1.6, 1.8, 1.15, 1.23 y 1.24) las puede tomar cualquiera,
porque son del trabajo y no de un módulo. Lo que no se hace es pasarse la pregunta entre
integrantes delante del tribunal: se contesta y, si hace falta, otro completa.

---

## 5. Antes de la defensa

El recorrido, los accesos necesarios y el estado con el que el ambiente tiene que
llegar están en `docs/demo.md`, con sus contingencias. No se duplican acá. Lo que
falta agregar es lo que corresponde a la preparación y no al recorrido:

- **Ensayar sobre una copia.** Cada paso del recorrido deja datos. Si se ensaya
  completo más de una vez, se ensaya sobre una copia o se sabe exactamente qué
  registros se consumen.
- **Tener el sistema corriendo también en local**, con su base propia, como
  respaldo del ambiente desplegado.
- **Repasar las respuestas de la sección 1 en voz alta**, en particular 1.1, 1.5 y
  1.6, donde una respuesta dubitativa da a entender que el problema es nuevo para
  quien contesta.
- **Acordar quién abre y quién cierra**, y que los tiempos de cada uno estén
  medidos en un ensayo completo y no estimados.
- **Ninguna credencial en pantalla.** Los accesos van en una hoja aparte, no en el
  repositorio, y las variables de configuración no se muestran.
- **Volver a medir las cifras.** Las de este documento son las de la medición de cierre (`3b8a66d9`). Antes de exponer se repite la medición sobre la rama principal y se corrigen acá y en la sección 10.7 del informe si cambiaron.
- **La defensa es en febrero de 2027.** Antes, el anexo de validación en campo se actualiza con los ciclos que se cierren, y las respuestas de 1.25 a 1.30 se
  repasan con el resultado del último ciclo cerrado.
- **El piloto no se muestra en vivo.** La demostración corre en el ambiente de
  demostración con datos sintéticos; del ambiente `piloto` no se abre ninguna
  pantalla ni se proyecta ninguna captura. En este repositorio no hay cifras de la cartera; las agregadas van en el
  informe formal, con la autorización de palabra del 7/12/2026.
