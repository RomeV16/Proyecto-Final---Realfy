# Riesgos del módulo de índices y ajustes

Versión 1.0 — 19 de octubre de 2026. Probabilidad e impacto en escala 1 a
5; la prioridad es el producto. Se revisa al cierre de cada día del
cronograma y la columna "estado" registra si el riesgo se materializó.

| ID | Riesgo | Prob. | Imp. | P×I | Mitigación | Verificación | Estado |
|---|---|---|---|---|---|---|---|
| R-01 | El BCRA cambia el formato de la API v4.0 o la da de baja | 3 | 5 | 15 | Prueba de contrato contra entorno real en cada ejecución; carga manual como camino alternativo; parser tolerante que descarta filas inválidas | CP-50, CP-51, CP-29 | Abierto |
| R-02 | El INDEC cambia la serie, la API de datos.gob.ar o el CSV de respaldo | 3 | 4 | 12 | Dos fuentes de organismos distintos (CSV del INDEC y variable 27 del BCRA) unidas por mes; prueba de contrato; pantalla de carga manual | CP-31, CP-50, CP-52 | **Materializado** dos veces: el contrato nunca fue el que el código asumía (DEF-06), y el 28 oct la API de series omitía el último mes (ver R-07) |
| R-03 | Los índices obtenidos automáticamente no llegan al cálculo porque se guardan bajo un identificador de sistema que el filtro por inmobiliaria no deja leer | 5 | 5 | 25 | Prueba de integración del flujo refresco → cálculo; corrección con lectura explícita de los valores de sistema | CP-53, CP-54 | **Materializado** (DEF-01), corregido el día 5 |
| R-04 | Un factor se calcula con la forma equivocada del índice (nivel donde va variación o al revés) | 2 | 5 | 10 | Tabla de decisión con valores esperados calculados a mano; prueba del motor por modalidad | CP-05 a CP-09 | Abierto |
| R-05 | La aplicación automática de ajustes altera un alquiler sin la revisión que exige CU-08 | 2 | 5 | 10 | El servicio no está conectado a ninguna tarea; se documenta la decisión y se prueba que, si se conecta, respete el cronograma y audite | CP-12 a CP-15 | Abierto (L-05) |
| R-06 | Cobertura sobre código nuevo por debajo del 80 % y el quality gate bloquea el trabajo | 3 | 3 | 9 | Escribir la prueba antes del cambio; medir por módulo en local antes de abrir el PR | Quality gate | Abierto |
| R-07 | El trabajo de integración real falla por una caída transitoria y pone el pipeline en rojo sin defecto propio | 4 | 2 | 8 | Reintento con espera; clasificación del fallo como externo en el informe; el doble sigue probando el parser | Historial de Actions | **Materializado** el 28 oct (ejecución 40804889473): CP-52 falló por frescura con julio como último mes. Se clasificó externo en `09-metricas.md`, pero el 30 oct se vio que el INDEC sí había publicado agosto y septiembre: la API de series de datos.gob.ar omite el último mes con `sort=desc` y va un mes atrás del CSV. **Resuelto** cambiando la fuente (CSV del INDEC con el BCRA de respaldo, `07-integracion-externa.md`), sin tocar el tope de 120 días |
| R-08 | La fecha de ajuste se desplaza al sumar meses sobre fin de mes (31 de enero + 1 mes) | 3 | 3 | 9 | Caso de valor límite sobre `addMonths` | CP-17 | Abierto |
| R-09 | El stress en el despliegue efímero del pipeline no representa la capacidad real de Railway | 4 | 2 | 8 | Reportar los números como relativos al ambiente; medir también en local; comparar antes y después de la mejora en el mismo ambiente | `10-stress.md` | Abierto |
| R-10 | Las versiones no fijadas de las acciones del pipeline cambian de comportamiento o introducen código no verificado | 3 | 3 | 9 | Fijar cada acción por SHA; SonarCloud lo verifica | Rating de seguridad | Abierto |
| R-11 | El equipo no entiende una prueba generada con asistencia y no puede defenderla | 2 | 4 | 8 | Cada caso tiene nombre descriptivo, criterio esperado explicado y referencia al documento; revisión de los casos antes de la entrega | Revisión del día 7 | Abierto |
| R-12 | Se pierden o corrompen los datos reales del piloto | 2 | 5 | 10 | Copias nativas de la base y el almacenamiento (cobertura del plan por verificar); copia diaria cifrada de la base y los archivos fuera del proveedor; restauración probada y ensayada según calendario (RPO 24 h, RTO 2 h) | Prueba de restauración del 2026-10-31; `politica-de-backups.md`; `operacion-piloto.md` | Abierto: copia diaria cifrada desde el 2026-12-02, con archivos desde el 23 y segunda ubicación desde el 24; clave de custodia fuera del servidor desde el 24 (el servidor conserva la del operador); el RTO de punta a punta sigue sin medir |
| R-13 | Un despliegue rompe el ciclo mensual en el piloto | 3 | 5 | 15 | Despliegue manual y controlado: solo desde `main` con CI en verde, primero `production` y verificación, después `piloto`; retroceso al despliegue anterior; ensayo local de migraciones con relleno | Verificación posterior al despliegue; `despliegue.md` | Abierto |
| R-14 | Una imagen de terceros del almacenamiento es retirada y el servicio no puede volver a levantarse | 3 | 4 | 12 | Imagen fijada por versión (`bitnamilegacy/minio:2025.7.23-debian-12-r5`); copia nativa del volumen (por verificar en el plan) y copia externa cifrada de los archivos prevista en `politica-de-backups.md`; evaluar otro almacenamiento compatible con S3 | `despliegue.md`; `politica-de-backups.md` | **Materializado** (`minio/minio` retirada de Docker Hub); mitigado el 2026-10-31 al cambiar los dos ambientes |
| R-15 | El inicio de sesión busca al usuario solo por correo, y el mismo correo puede existir en dos inmobiliarias: el ingreso queda ambiguo | 2 | 4 | 8 | Decidir antes de incorporar una segunda inmobiliaria: correo único entre inmobiliarias para el personal, o elección de la inmobiliaria al ingresar. Hoy el piloto tiene una sola | Sin prueba: decisión pendiente | Abierto |
| R-16 | Un PDF hostil recibido por correo, o subido como documento de persona, pasa la revisión y se abre en un lector de escritorio: el PDF no se normaliza con `qpdf` ni se probó con Acrobat (ADR-0024, «Estado en S7») | 2 | 4 | 8 | Revisión de la estructura y de pdf.js del #284 antes de guardar; descarga como `attachment` con registro de cada apertura; roles acotados; casilla `boletas+<slug>@`; recomendación de abrirlo con el navegador; en los documentos de persona, subida de PDF apagable con `FILES_PDF_UPLOADS=off` (adenda del 1 de diciembre de 2026). Aceptado por el responsable técnico el 2026-12-01, válido hasta marzo de 2027 (S3 ya salió con el PDF de persona aceptado); se cierra normalizando con `qpdf` y probando con Acrobat | CP-3970, CP-3974 a CP-3976; ADR-0024 | Aceptado hasta marzo de 2027 (revisión del riesgo) |

## Riesgos ordenados por prioridad

1. R-03 (25): ya materializado, fue el primer defecto que se corrigió.
2. R-01, R-13 (15)
3. R-02, R-14 (12)
4. R-04, R-05, R-12 (10)
5. R-06, R-08, R-10 (9)
6. R-07, R-09, R-11, R-15, R-16 (8)

## Relación con los riesgos de la tesis

La tabla 38 del informe declaraba "las fuentes de índices cambian de
formato o de ritmo" con la carga manual como mitigación y lo daba por no
materializado. Este plan lo desagrega en R-01 y R-02 y agrega R-03, que
la tesis no había visto: la carga manual funciona, pero la automática
nunca fue leída por ninguna inmobiliaria. Es una falla silenciosa del mismo
tipo que el informe describe en 7.10.4: no produce error visible y por eso
no estaba en la lista.
