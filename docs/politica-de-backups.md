# Política de copias de seguridad

Define qué se copia, con qué frecuencia, dónde queda cada copia, cómo se verifica
y cómo se restaura. Reúne lo que estaba repartido entre `despliegue.md`,
`operacion-piloto.md`, `privacidad-datos.md` y los riesgos R-12 y R-14 de
`calidad/04-riesgos.md`; esos documentos conservan un resumen y remiten a este.

La versión 1.0 es del 28 de noviembre de 2026. Describe la política objetivo y,
aparte, el estado real a esa fecha: no son lo mismo, y la diferencia está
marcada en cada sección.

## Objetivos

| Objetivo | Valor | Qué significa |
|---|---|---|
| RPO (pérdida máxima de datos) | 24 horas | Ante la pérdida de la base o del almacenamiento de `piloto`, se pierde como máximo un día de movimientos. |
| RTO (tiempo hasta volver a operar) | 2 horas | Desde que se decide restaurar hasta que la inmobiliaria puede usar el sistema con los datos recuperados. |

El RPO de 24 horas se cumple con una copia externa diaria, no semanal. Antes de
cada despliegue y de cada carga de datos se toma además una copia adicional, de
modo que el RPO respecto de esos cambios es cero.

## Alcance

| Ambiente | Contenido | Tratamiento |
|---|---|---|
| `piloto` | Datos reales de la inmobiliaria: base PostgreSQL (`db`) y archivos (bucket `realfy-media` en `storage`) | Política completa: todas las capas de este documento. |
| `production` | Demostración con datos inventados | Copia diaria cifrada de la base y de los archivos, con el mismo procedimiento que `piloto` (ver «Copias diarias cifradas»), porque es barata y sirve de ensayo permanente. Los datos también se reconstruyen con el sembrado y los scripts de demostración (`demo.md`); perder este ambiente no pierde información de nadie. |
| Local y CI | Bases efímeras de desarrollo y pruebas | Sin copia. |

No existen otros ambientes en Railway. Si se crea uno con datos reales (por
ejemplo, para una segunda inmobiliaria con ambiente propio), entra en el alcance
completo antes de cargarle datos.

De cada ambiente se copian dos cosas: la base (personas, contratos, pagos,
ajustes, bitácora) y los archivos (fotos, adjuntos y boletas de los buckets del
servicio `storage`). El código está en el repositorio y las imágenes se reconstruyen
desde `main`, por lo que no se respaldan.

Quedan fuera de las copias de datos, y por eso se tratan aparte, los secretos del
ambiente: contraseñas de la base y del almacenamiento, `JWT_SECRET` y
`ARCA_MASTER_KEY`. Esta última cifra credenciales guardadas en la base: una copia
de la base restaurada sin ella deja esos datos inutilizables. Los secretos deben
tener un registro propio, fuera de Railway, en el gestor de contraseñas del
equipo. Que ese registro esté completo y al día es un punto a verificar (ver
«Pendientes»).

## Capas de copia

| Capa | Qué cubre | Frecuencia | Retención | Dónde |
|---|---|---|---|---|
| 1. Copia nativa de Railway | Volúmenes de `db` y `storage` de `piloto` | Diaria y semanal | Diaria: 6 días; semanal: 27 días (valores de la documentación del proveedor) | Railway, mismo proyecto y ambiente |
| 2. Copia lógica de la base | `pg_dump -Fc` por `railway ssh`, cifrada | Diaria, 07:30 UTC | Local: ver «Copias diarias cifradas». Segunda ubicación: todas las de 30 días, la del lunes de cada semana hasta 12 semanas y la del día 1 de cada mes hasta 12 meses | Servidor del equipo y segunda ubicación (bucket privado en un proyecto aparte) |
| 3. Copia de los archivos | Los objetos de todos los buckets de `storage`, empaquetados (`tar`) y cifrados | Diaria, junto con la anterior | Igual que la capa 2 | Servidor del equipo y segunda ubicación |
| 4. Copia previa a un cambio | La base, con el mismo procedimiento que la capa 2 y el parámetro de solo base | Antes de cada despliegue a `piloto` y de cada carga de datos | Se rota con las demás | Servidor del equipo y segunda ubicación |

Cada capa cubre un fallo distinto. La capa 1 resuelve la corrupción o el borrado
del volumen con rapidez, pero vive en el mismo proveedor, proyecto y cuenta que
los datos. Las capas 2 a 4 resuelven la pérdida de la cuenta, del proyecto o del
proveedor (con la copia del servidor del equipo; la segunda ubicación usa el mismo proveedor), y un borrado propio que la capa 1 también habría perdido: borrar un
volumen borra sus copias nativas.

### Copias nativas de Railway: qué se sabe y qué no

La documentación pública de Railway describe las copias de volúmenes así:
programaciones diaria, semanal y mensual, que pueden combinarse en un mismo
volumen; retención de 6 días para la diaria, 27 para la semanal y 89 para la
mensual; restauración solo dentro del mismo proyecto y ambiente; y las copias
manuales no pueden superar la mitad del tamaño del volumen. Se facturan por
tamaño incremental.

Esa documentación no dice qué planes incluyen las copias, y la página de planes
(Free, Hobby, Pro) tampoco las menciona. El proyecto está en el plan Hobby. El
registro de despliegue indica que las copias nativas se activaron en los dos
volúmenes de `piloto`, pero no hay registro de que se haya comprobado en el
panel su frecuencia, su retención ni que haya copias existentes. Hasta que se
verifique en la pestaña Backups de cada volumen (qué programaciones están
activas, qué copias existen y desde cuándo), esta política no cuenta con la capa
1 para cumplir el RPO: se apoya en las capas 2 y 3. Si el plan no las ofreciera,
el almacenamiento queda protegido solo por la capa 3.

Un volumen Hobby tiene 5 GB por defecto; el tamaño del bucket y el de las copias
manuales deben vigilarse contra ese límite.

## Cifrado y gestión de la clave

Las copias que salen del proveedor se cifran con `age` antes de guardarse o
subirse. Se usa criptografía de clave pública, de modo que para generar
las copias alcanza con la clave pública. El objetivo es que el servidor no pueda
descifrarlas; hoy todavía conserva la clave del operador (ver «Clave de custodia fuera
del servidor»).

- **Clave pública.** Está en un archivo de configuración del servidor del equipo,
  con la lista de destinatarios. Se recomienda al menos dos destinatarios: el
  responsable del proyecto y otro integrante del equipo, para que perder una
  clave no deje las copias ilegibles.
- **Clave privada.** No vive en el servidor ni en el repositorio. Cada
  destinatario genera su par en su propio equipo y guarda la privada en su
  gestor de contraseñas, con una copia fuera de línea en un lugar distinto.
- **Rotación.** Si una privada se compromete o un integrante deja el equipo, se
  genera un par nuevo, se reemplaza la pública en el servidor y se vuelve a
  cifrar o se eliminan las copias que esa clave podía abrir. Las copias nuevas ya
  no pueden abrirse con la clave retirada.
- **Prueba de descifrado.** Cada ensayo de restauración (ver el calendario)
  descifra una copia real con la clave privada guardada. Una copia que no se
  puede descifrar equivale a no tenerla.

Los datos están protegidos además por el acceso a cada ubicación, descrito abajo.
Las copias de la capa 1 las cifra el proveedor en reposo; no se gestionan
claves.

## Ubicaciones y accesos

| Ubicación | Contenido | Quién accede |
|---|---|---|
| Railway (copias nativas) | Volúmenes de `db` y `storage` | Miembros del proyecto en Railway |
| Servidor del equipo | Copias cifradas de la base y de los archivos (retención en «Copias diarias cifradas»), el registro de ejecuciones y los archivos de «última copia correcta». Directorio con permisos 700 y archivos con 600 | Usuario del servicio de copias; administradores del servidor |
| Segunda ubicación (bucket privado en un proyecto de Railway aparte) | Solo los paquetes cifrados con sus `sha256`, en los prefijos `db/<ambiente>/` y `archivos/<ambiente>/` | Titular de la cuenta de Railway; las credenciales del servidor |
| Claves privadas de `age` | Descifrado de las copias | Solo sus destinatarios, fuera del servidor |

El bucket no tiene acceso público ni dominio asociado. Las credenciales del servidor
son las de ese bucket y se guardan en un
archivo con permisos 600 que no se versiona. Una copia cifrada que alguien
obtuviera sin la clave privada no revela datos, pero el acceso al bucket se
trata igual como sensible: el listado de objetos muestra la fecha y el tamaño de
cada copia.

## Verificación de cada copia

Cada ejecución, antes de dar la copia por buena:

1. Comprueba que las herramientas, la clave pública y las credenciales existen,
   y que el archivo de credenciales tiene permisos 600. Si falta algo, termina
   con error y lo registra.
2. Base: lista el contenido del volcado con `pg_restore -l` y exige un mínimo de
   50 entradas; calcula el `sha256` del volcado.
3. Archivos: compara cada objeto leído con el tamaño y la huella que informa el
   almacenamiento, y el paquete con el inventario de cada bucket.
4. Cifra, calcula el `sha256` del archivo cifrado y lo guarda junto al de origen.
5. Sube el paquete cifrado y su `sha256` a la segunda ubicación, lo vuelve a bajar y compara.
6. Solo entonces actualiza el archivo de «última copia correcta» con la fecha.

Si cualquier paso falla, la ejecución termina con código distinto de cero, deja
en el registro la línea `FALLO` con la causa y no toca el archivo de «última copia
correcta». El volcado sin cifrar se borra del disco apenas se cifra.

La verificación anterior comprueba que el archivo está completo y se puede
listar. Que se pueda restaurar y que los datos sean los esperados se comprueba
en los ensayos.

## Monitoreo y alerta

- Cada ejecución del servicio de copias deja líneas con fecha y resultado en un
  registro propio. Una ejecución que no deja ninguna línea es ya una anomalía.
- Una comprobación independiente corre una hora después de la copia. Lee los
  archivos de «última copia correcta» (base y archivos) y, si alguno tiene más de
  26 horas o falta, termina con error, deja una línea `ALERTA` en el registro y,
  si está configurado, avisa por un webhook.
- El canal que recibe el aviso lo define el responsable (correo o mensajería del
  equipo). Mientras no esté definido, el control es el registro: se revisa a
  mano cada lunes.
- Si falla la propia tarea programada, la comprobación lo detecta por
  consecuencia: sin ejecución no se actualiza la fecha y a las 26 horas salta el
  aviso.

## Estado real al 28 de noviembre de 2026

Foto anterior a las copias diarias, que se conserva. Desde el 2 de diciembre las copias
de la base de `piloto` y de la demostración son diarias y cifradas (ver «Copias diarias
cifradas») y desde el 24 de diciembre tienen una segunda ubicación.


Esta sección se actualiza en cada revisión. Hoy la política objetivo no se cumple
en estos puntos:

- **La copia externa programada nunca generó una copia.** La tarea semanal
  instalada se programó para los lunes a las 06:30 UTC. Su registro quedó vacío
  desde el 2 de noviembre y no hay copias de los lunes 2, 9, 16 ni 23 de
  noviembre. Las únicas copias externas son manuales: 3 y 4 de noviembre y 27 de
  noviembre. Entre el 4 y el 27 de noviembre no hubo ninguna, y nadie lo supo
  porque no existía una alerta.
- **Causa probable.** Al correr desde cron, el `PATH` no incluye el directorio
  de Node donde está instalado el cliente de Railway. Reproducido con un `PATH`
  mínimo, el comando `railway` no se encuentra. El script anterior descartaba
  los errores del comando y terminaba en silencio por la opción de salir ante un
  fallo, lo que explica el registro vacío. El syslog del servidor no es legible
  para el usuario del equipo, así que no se pudo ver la línea de cron de cada
  lunes: la causa es una hipótesis muy consistente con lo observado, no una
  comprobación directa. Tampoco se comprobó si la sesión de Railway se mantiene
  vigente al correr sin terminal.
- **El almacenamiento no tenía copia externa.** Solo dependía de la capa 1,
  pendiente de verificar (ver más arriba).
- **Las copias no estaban cifradas** y estaban en una sola ubicación, el servidor
  del equipo.
- **Frecuencia.** La copia externa era semanal, es decir, un RPO de hasta 7 días,
  y en la práctica de más de tres semanas por lo anterior.
- **RTO medido (actualización del 1 de diciembre).** El ensayo de Railway con la
  copia de la demo dio unos 6 minutos de recorrido técnico, sin descifrado ni
  archivos. Lo siguiente describe el estado previo a ese ensayo. El 2 de noviembre la restauración de la base en
  un PostgreSQL local tardó unos 3 segundos, con una copia de alrededor de 1 MB.
  No se midió nunca el recorrido completo: crear la base nueva en Railway,
  restaurar, apuntar la API y verificar. El RTO de 2 horas es una meta, no una
  medición. Tampoco se restauró nunca el almacenamiento.
- **Solo `piloto` estaba contemplado.**

La corrección está preparada pero no activada: una versión del script que cifra,
sube a R2, copia también los archivos, registra cada ejecución, falla de forma
visible y deja la fecha de la última copia correcta, más el script de
comprobación. Se activa con los pasos de «Activación». Mientras no se active, el
estado real es el descrito arriba.

## Copias diarias cifradas

Desde el 2 de diciembre de 2026 una tarea programada del servidor del equipo
copia cada día, a las 07:30 UTC (04:30 en Argentina), la base de `piloto` y la
de la demostración (`production`). Son la capa 2 de esta política; cada
copia se sube además a la segunda ubicación (ver más abajo).

**Qué se copia.** La base completa, con `pg_dump -Fc` ejecutado dentro del
servicio `db` por `railway ssh` (así coincide la versión de `pg_dump` con la del
servidor), y desde el 23 de diciembre de 2026 también los archivos de cada
ambiente: los objetos de todos los buckets del servicio `storage`, empaquetados
en un `tar` con su manifiesto y cifrados con `age` para los mismos dos
destinatarios que la base, con su `sha256`
(`<ambiente>-<fecha UTC>.archivos.tar.age` y `.sha256`). El contenido no se
escribe en claro en disco. A la segunda ubicación
solo suben los paquetes cifrados.

**Recuperación probada.** El 23 de diciembre se recuperaron en el servidor del
equipo la base y los archivos de la demostración (114 tablas, 6.554 filas, 86 de
86 archivos registrados abiertos), sin levantar la aplicación completa. No se
probaron así los de `piloto`.

**Cifrado.** Cada volcado se cifra al vuelo con `age` hacia dos destinatarios,
el operador (clave en el servidor, para verificar y ensayar) y la custodia (clave
privada que solo guarda el responsable del proyecto, fuera del servidor). Nunca
se escribe el volcado sin cifrar en disco. Con cualquiera de las dos claves se
puede descifrar; los archivos de claves tienen permisos 600.

**Verificación.** Tras cifrar, la ejecución descifra el archivo en flujo con la
clave del operador y lo pasa por `pg_restore --list`, sin escribir nada en
claro; exige al menos 50 entradas. Guarda el `sha256` y el tamaño junto al
archivo (`<ambiente>-<fecha UTC>.dump.age` y `.sha256`). Si algo falla, borra el
archivo parcial y termina con error; todo queda en un registro de ejecuciones.

**Retención local.** Las 14 copias más recientes de cada ambiente y, además, la
última de cada una de las 8 semanas más recientes, con la base y los archivos
rotando por separado. El resto se borra.

**Restaurar.**

1. Descifrar con la clave del operador o la de custodia:
   `age -d -i <clave> <ambiente>-<fecha>.dump.age > copia.dump` (en una máquina del
   equipo y en un directorio con permisos 700; borrar `copia.dump` al terminar).
2. Comprobar el `sha256` del archivo cifrado y el contenido con `pg_restore -l copia.dump`.
3. Restaurar con `pg_restore --no-owner --no-privileges` sobre una base vacía y
   seguir los pasos de «Procedimiento de restauración previsto».

**Segunda ubicación.** Desde el 24 de diciembre de 2026 cada paquete, ya cifrado, se sube con su
`sha256` a un almacenamiento compatible con S3 en un proyecto de Railway aparte del que corre el
sistema (región Europa), sin acceso público: un pedido anónimo responde 403. La ejecución rechaza un
archivo que no esté cifrado con `age`, vuelve a bajar lo subido y compara su `sha256`. Si la subida
falla, la copia local se conserva, pero la ejecución termina con error y avisa por correo. Las
credenciales están en un archivo del servidor con permisos 600. Se eligió en lugar de Cloudflare R2,
que no está habilitado en la cuenta. Sus límites: comparte proveedor y titular con el sistema, así que
una pérdida de esa cuenta deja solo la copia del servidor; y las credenciales del servidor permiten
borrar los objetos.

**Recuperación desde la segunda ubicación.** El 24 de diciembre se bajaron de ahí la base y los archivos
de la demostración, se descifraron con la clave de custodia y se restauraron en un PostgreSQL local:
114 tablas y 6.252 filas, iguales a las del volcado, y 210 de 210 archivos con el `sha256` del
manifiesto. No se levantó la aplicación sobre ella.

**Ensayo mensual de restauración.** El primer lunes de cada mes: descifrar la copia
más reciente de `piloto` con la clave del operador, restaurarla en un PostgreSQL
local y comparar migraciones, inmobiliarias, contratos y personas con los de la
base viva; registrar fecha, copia usada y tiempo. Cada semestre, repetirlo con la
clave de custodia.

**Clave de custodia fuera del servidor.** El 24 de diciembre de 2026 el responsable guardó la clave de
custodia y las claves maestras de los dos ambientes en su gestor de contraseñas, y la de custodia se borró
del servidor. Si el servidor se pierde, las copias de la segunda ubicación se abren con ella. La clave del
operador sigue en el servidor porque verifica cada copia: quien entre a él puede descifrarlas.

## Activación

Las copias diarias cifradas de la base y de los archivos ya están activas: corren desde una tarea
programada del servidor del equipo, con dos destinatarios, y una ejecución fallida deja
registro y avisa por correo al responsable. Los pasos siguientes son del responsable y
no se hacen desde el repositorio:

1. Programar la comprobación independiente de antigüedad de «Monitoreo y alerta».
2. Retirar la tarea semanal anterior, si sigue instalada.

## Procedimiento de restauración previsto

Los pasos de la base en Railway se validaron en el primer ensayo del 1 de
diciembre de 2026 (informe en [`ensayo-de-restauracion.md`](./ensayo-de-restauracion.md),
RTO técnico de unos 6 minutos) y se corrigieron con lo que mostró. Los de archivos en
Railway y la copia nativa siguen siendo hipótesis: el 23 de diciembre los archivos de
la demostración se recuperaron y abrieron en el servidor del equipo, sin volver a
subirlos a un almacenamiento.

### Antes de empezar

1. Declarar el incidente y avisar a la inmobiliaria de que el sistema queda
   detenido. Anotar la hora: es el inicio del RTO.
2. Elegir el origen. Si el volumen se corrompió o se borró hace poco y la capa 1
   tiene copias, es lo más rápido; si no, o si se perdió el proyecto o la cuenta,
   se usa la copia externa.
3. Antes de tocar nada, tomar una copia de lo que quede, si se puede.

### Base de datos

Desde la copia nativa:

1. En la pestaña Backups del volumen de `db`, elegir la copia por su fecha y
   restaurar. Railway deja el cambio en preparación: revisarlo en los detalles
   del proyecto y desplegar.
2. El volumen restaurado se monta en el mismo servicio; el original queda sin
   montar y se conserva hasta cerrar el incidente.

Desde la copia externa:

1. En una máquina del equipo (no el servidor de copias), descargar de la segunda ubicación la copia
   elegida y su `sha256`.
2. Descifrar con la clave privada y comprobar el `sha256`.
3. Comprobar el contenido con `pg_restore -l`.
4. Crear una base PostgreSQL vacía en `piloto` (servicio nuevo, o el volumen vaciado
   del existente).
5. Restaurar con `pg_restore --no-owner --no-privileges` sobre la base vacía, ya
   sea por el acceso de red temporal del servicio o enviando el archivo por
   `railway ssh`. Este último no pasa la entrada estándar (`< archivo` deja el
   archivo vacío): se envía el archivo en base64, en trozos de unos 60 KB como
   argumento (`echo <trozo> >> /tmp/c.b64`), se decodifica en destino y se
   compara el `sha256` antes de restaurar. Con `psql` dentro de `railway ssh`,
   usar `-P pager=off`.
6. Verificar: migraciones aplicadas y conteos de personas, contratos y pagos
   iguales a los de la copia.
7. Apuntar `DATABASE_URL` del servicio `api` a la base restaurada y desplegar la
   configuración vigente del servicio (no un redeploy). En un servicio `api` nuevo
   hay que cargar además `RAILWAY_DOCKERFILE_PATH=Dockerfile.api`, porque el
   `railway.json` está en `apps/api/` y no en la raíz. Tener a mano antes de empezar
   `DATA_MASTER_KEY_V<n>` del ambiente (custodia): con otra clave `/api/health`
   responde 503 y el despliegue no reemplaza al anterior. Al arrancar, la API
   aplica las migraciones que falten a la copia.
8. Verificar `/api/health`, iniciar sesión y revisar con la inmobiliaria los
   últimos movimientos: lo posterior a la copia hay que volver a cargarlo.

### Archivos

Desde la copia nativa: igual que la base, sobre el volumen de `storage`.

Desde la copia externa:

1. Descargar y descifrar la copia de archivos más reciente y comprobar su
   `sha256`.
2. Extraer el paquete, comprobar cada objeto contra `MANIFIESTO.json` y subir
   cada uno a su bucket de `storage` con la misma clave.
3. Comprobar en la aplicación que las fotos y los adjuntos abren, y que el conteo
   de objetos coincide con el del manifiesto.

### Cierre

Registrar la hora de fin y el tiempo total, qué origen se usó, qué se perdió
respecto del RPO y qué falló o sobró en el procedimiento. Corregir este documento
con lo aprendido.

## Calendario de ensayos

| Ensayo | Frecuencia | Qué se hace | Registro |
|---|---|---|---|
| Restauración de la base en local | Mensual y antes de cada cierre de ciclo | Descifrar la copia más reciente de la segunda ubicación con la clave privada, restaurar en un PostgreSQL local y comparar conteos | Fecha, copia usada, tiempo, conteos |
| Restauración completa en Railway | Trimestral; el primero, lo antes posible tras activar la política | Base y archivos en un ambiente temporal del mismo proyecto, apuntando una API temporal; cronometrar de punta a punta y borrar el ambiente al terminar | Tiempo total (RTO medido) y desvíos del procedimiento |
| Descifrado con la clave de cada destinatario | Semestral y tras cualquier cambio de claves | Cada destinatario descifra una copia con su clave | Quién, cuándo, resultado |
| Revisión de la alerta | Trimestral | Simular una copia vencida (por ejemplo, con la fecha de «última copia correcta» atrasada en una copia de prueba del directorio) y comprobar que la comprobación avisa | Resultado y canal |
| Copias nativas en el panel | Mensual | Confirmar programaciones activas, copias existentes y su antigüedad | Captura o nota |

El ensayo no se hace sobre la base de `piloto` en uso, y nunca con
`prisma migrate reset` (ver `operacion-piloto.md`).

## Responsables y revisión

| Rol | Responsabilidad |
|---|---|
| Responsable del proyecto | Dueño de esta política; titular de la cuenta de Railway; activa y cambia las tareas programadas; destinatario de las alertas |
| Segundo destinatario de la clave | Guarda una clave privada independiente y participa en el ensayo de descifrado |
| Equipo | Toma la copia previa a cada despliegue y carga de datos; registra los ensayos |

La política se revisa cada tres meses, antes de cada cierre de ciclo y tras
cualquier incidente que haya requerido restaurar o que muestre una laguna. Una
revisión actualiza la sección de estado real con la fecha y los resultados de
los ensayos.

## Pendientes

- Cerrar los pasos de «Activación»: comprobación de antigüedad.
- Sacar del servidor la clave del operador, lo que exige verificar las copias en otro equipo.
- Verificar en el panel qué copias nativas existen en el plan Hobby y con qué
  retención.
- Repetir el ensayo de Railway con la copia de la segunda ubicación, los archivos de
  `storage` y la copia nativa (el del 1 de diciembre cubrió la base con una copia
  de la demo: [`ensayo-de-restauracion.md`](./ensayo-de-restauracion.md)).
- Confirmar que los secretos del ambiente `piloto` tienen un registro propio
  fuera de Railway.
- Confirmar con un ensayo que los archivos del paquete se vuelven a subir a
  `storage` y la aplicación los sirve.
