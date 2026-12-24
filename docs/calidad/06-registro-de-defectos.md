# Registro de defectos

Versión 1.4 — 31 de octubre de 2026 (1.0: 19 de octubre; 1.2: 20 de octubre; 1.3: 28 de octubre); desde entonces se agrega una entrada por defecto corregido y al 3 de diciembre de 2026 (`abd95f0a`) el registro tiene 496 defectos, de DEF-01 a DEF-830 (la numeración reserva rangos y no es correlativa). Cada defecto se registra con la
plantilla del plan de pruebas, se vincula a su caso y a su requisito, y se
cierra únicamente con una prueba de regresión en la suite y una ejecución
del pipeline en rojo (antes) y en verde (después). El issue de GitHub es
el registro oficial; este archivo es la copia versionada.

| ID | Título | Severidad | Requisito | Caso | Issue | Estado |
|---|---|---|---|---|---|---|
| DEF-01 | Los índices obtenidos automáticamente no son visibles para ninguna inmobiliaria | Alta | RF-14 | CP-53, CP-54 | [#77](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/77) | Corregido (día 5) |
| DEF-02 | La aplicación automática informa delta 0 para contratos IPC e ICL | Media | RF-12, RF-13 | CP-14 | [#78](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/78) | Corregido (día 5) |
| DEF-03 | La modalidad CCP cae a "sin ajuste" en la previsualización y la aplicación automática | Media | RF-12 | CP-09 | [#79](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/79) | Corregido (día 5; era L-05 del informe) |
| DEF-04 | Tres DTOs de `class-validator` sin uso en el módulo | Baja | — | — | [#80](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/80) | Corregido (día 3) |
| DEF-05 | La suma de meses sobre fin de mes desplaza la fecha de ajuste | Media | RF-12 | CP-17 | [#81](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/81) | Corregido (día 5) |
| DEF-06 | El IPC se obtiene como nivel y de los 24 meses más viejos, no como variación mensual reciente | Alta | RF-14, RF-12 | CP-52, CP-54 | [#82](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/82) | Corregido (día 5) |
| DEF-07 | Los ajustes consecutivos vuelven a contar la inflación ya aplicada | Alta | RF-12, RF-13 | CP-55, CP-56, CP-58 | [#83](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/83) | Corregido (28 oct) |
| DEF-08 | El barrido automático pisa un ajuste con el siguiente del mismo contrato | Media | RF-12, RF-13 | CP-57 | [#84](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/84) | Corregido (28 oct) |
| DEF-09 | Un archivo de importación subido por una inmobiliaria se puede usar desde otra | Media | — | CP-85 | [#111](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/111) | Corregido (30 oct) |
| DEF-10 | El cronograma de ajustes encadena cada fecha a la anterior, en hora local, y un período desconocido se toma como trimestral | Media | RF-12 | CP-130 | [#118](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/118) | Corregido (31 oct) |
| DEF-11 | Períodos, "hoy" y meses de documentos se arman en hora local del proceso | Media | — | CP-131 | [#119](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/119) | Corregido (31 oct) |
| DEF-12 | La rendición muestra totales que no suman sus líneas | Media | — | CP-132 | [#120](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/120) | Corregido (31 oct) |
| DEF-13 | El motor de liquidación acepta descuentos negativos y su total puede diferir en un centavo de lo mostrado | Baja | — | CP-133 | [#121](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/121) | Corregido (31 oct) |
| DEF-14 | La comisión acepta porcentajes mayores a 100 y montos negativos | Media | — | CP-134 | [#122](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/122) | Corregido (31 oct) |
| DEF-15 | `LiquidacionStatus.Pendiente` existe en la base y no en el paquete compartido | Baja | — | CP-135 | [#123](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/123) | Corregido (31 oct) |
| DEF-16 | Un comprobante sin pago no se puede guardar después de que el organismo ya autorizó el CAE | Alta | facturación (ítem 38) | CP-160 a CP-163 | [#124](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/124) | Corregido (31 oct) |
| DEF-17 | El PDF de la liquidación imprime "Propiedad: —" | Media | — | CP-137 | [#126](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/126) | Corregido (31 oct) |
| DEF-18 | El punitorio se calcula sobre el total de la liquidación y con el día local del servidor | Alta | — | CP-138 | [#127](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/127) | Corregido (31 oct) |
| DEF-19 | Cinco criterios distintos de "deuda", todos sobre el total y con sumas en coma flotante | Alta | — | CP-139 | [#128](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/128) | Corregido (31 oct) |
| DEF-20 | El ajuste automático sin datos de índice se aplica al 0 % y marca el cronograma como aplicado | Alta | RF-12 | CP-240 | [#129](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/129) | Corregido (31 oct) |
| DEF-21 | Dos pagos simultáneos pueden superar el saldo de la liquidación | Alta | — | CP-241 | [#130](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/130) | Corregido (31 oct) |
| DEF-22 | El aviso de vencimiento de contrato se repite cada día durante 30 días | Media | — | CP-242 | [#131](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/131) | Corregido (31 oct) |
| DEF-23 | La rendición acepta pagos y deducciones negativos | Media | — | CP-243 | [#132](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/132) | Corregido (31 oct) |
| DEF-24 | Una rendición queda marcada como enviada aunque no se envió el mail | Alta | — | CP-266, CP-267 | [#144](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/144) | Corregido (31 oct) |
| DEF-25 | El barrido y la previsualización aplican 0 % donde el cálculo manual se niega | Media | RF-12, RF-13 | CP-272 | [#146](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/146) | Corregido (31 oct) |
| DEF-26 | La previsualización de un ajuste sin datos de índice muestra 0 % | Media | RF-12 | CP-270 | [#147](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/147) | Corregido (31 oct) |
| DEF-27 | Con un mes de la ventana sin publicar el ajuste se calcula con los meses que hay y deja el alquiler corto | Media | RF-12 | CP-273 | [#152](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/152) | Corregido (31 oct) |
| DEF-28 | Cada corrida diaria suma el punitorio acumulado entero y vuelve a devengar lo condonado | Alta | — | CP-360 | [#157](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/157) | Corregido (2 nov) |
| DEF-29 | Los cobros devuelven el número del recibo sin la etiqueta impresa | Baja | — | CP-450 | [#163](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/163) | Corregido (2 nov) |
| DEF-30 | La comisión del contrato no se guarda desde la pantalla y una guardada aparece sin tipo | Media | — | CP-480 | [#164](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/164) | Corregido (2 nov) |
| DEF-65 | Un mail rechazado por Resend se informa como enviado | Alta | ítem 43 (mensajería) | CP-630 | [#171](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/171) | Corregido (3 nov) |
| DEF-70 | Un renglón Descuento suma en el reparto del cobro: comisión y neto de los locadores mal y un cobro total repartido como parcial | Alta | — | CP-660, CP-663 | [#173](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/173) | Corregido (3 nov) |
| DEF-71 | La compensación sin importe deja al locador compensado sin la comisión que ya se le había descontado | Alta | — | CP-661, CP-663 | [#174](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/174) | Corregido (3 nov) |
| DEF-72 | La compensación se asienta el día en que se carga y no se le puede indicar la fecha | Media | — | CP-662, CP-667 | [#175](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/175) | Corregido (3 nov) |
| DEF-73 | El cobro del primer mes de un contrato que empieza a mitad de mes no se reparte entre sus locadores | Alta | — | CP-668, CP-666 | [#176](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/176) | Corregido (3 nov) |
| DEF-80 | Guardar los valores por defecto pisa las convenciones de depósitos con las de fábrica | Media | — | CP-805 | [#179](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/179) | Corregido (3 nov) |
| DEF-95 | El documento de casos de uso quedó con marcas de conflicto de un merge | Baja | — | `test/unit/docs-integrity.spec.ts` | [#182](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/182) | Corregido (3 nov) |
| DEF-105 | Una unidad con consumo 0 frena el reparto por consumo de toda la boleta | Media | RF de boletas (ítem 35) | CP-1130, CP-1131 | [#188](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/188) | Corregido (3 nov) |
| DEF-106 | El consumo de las unidades sin contrato con regla se ignora y las demás pagan de más | Alta | RF de boletas (ítem 35) | CP-1133, CP-1148 | [#189](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/189) | Corregido (3 nov) |
| DEF-107 | Corregir una boleta en la planilla del mes borra su consumo por unidad, importe sin descuento y notas | Alta | RF de boletas (ítem 35) | CP-1139 | [#190](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/190) | Corregido (3 nov) |
| DEF-115 | Aplicar un ajuste no ve los índices de sistema: la previsualización lo da por listo y la aplicación lo saltea | Bloqueante | RF-12, RF-14 | CP-1200 a CP-1204 | [#200](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/200) | Corregido (3 nov) |
| DEF-125 | El importador empareja historial y cronograma por número de período sin mirar la fecha del ajuste | Alta | — | CP-1240 a CP-1245 | [#207](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/207) | Corregido (3 nov) |
| DEF-126 | Los períodos vencidos sin historial quedan salteados y no se pueden aplicar nunca | Alta | — | CP-1246 a CP-1248 | [#208](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/208) | Corregido (3 nov) |
| DEF-127 | Reenviar el lote con el ajuste en el historial no pasa el período del cronograma a aplicado | Alta | — | CP-1249, CP-1250 | [#209](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/209) | Corregido (3 nov) |
| DEF-128 | Reenviar el lote con otro período de ajuste no reconstruye el cronograma pendiente | Media | — | CP-1251 a CP-1253 | [#210](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/210) | Corregido (3 nov) |
| DEF-129 | Reenviar el lote no corrige los ajustes ya cargados con el número de período equivocado | Media | — | CP-1254, CP-1256 | [#211](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/211) | Corregido (3 nov) |
| DEF-130 | La liquidación generada antes del día del ajuste sale con el alquiler anterior | Alta | RF-12 | CP-1260, CP-1261 | [#215](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/215) | Corregido (3 nov) |
| DEF-131 | El proceso diario genera las liquidaciones antes de leer los índices y de aplicar los ajustes del día | Media | RF-12 | CP-1262 | [#216](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/216) | Corregido (3 nov) |
| DEF-132 | Sin el índice del ajuste, la liquidación sale con el alquiler anterior sin aviso y se puede aprobar | Alta | RF-12 | CP-1263 a CP-1265 | [#217](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/217) | Corregido (3 nov) |
| DEF-133 | Un ajuste aplicado después de generar el borrador no cambia el borrador | Alta | RF-12 | CP-1266 a CP-1268 | [#218](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/218) | Corregido (3 nov) |
| DEF-134 | Un ajuste aplicado después de emitir la liquidación del mes se pierde | Alta | RF-12 | CP-1269 a CP-1272 | [#219](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/219) | Corregido (3 nov) |
| DEF-135 | La prórroga de palabra de un contrato importado crea pendientes ya cubiertos por el historial de ajustes | Alta | RF-12 | CP-1280, CP-1286 | [#212](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/212) | Corregido (3 nov) |
| DEF-136 | `apply-batch` no aísla los errores no HTTP y un contrato corta el lote con 409 sin informe por contrato | Media | RF-12, FB-23 | CP-1281, CP-1286 | [#213](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/213) | Corregido (3 nov) |
| DEF-137 | Sin cronograma aplicado, el primer ajuste acumula la inflación desde el inicio del contrato aunque el alquiler importado ya esté actualizado | Alta | RF-12 | CP-1282 a CP-1285, CP-1287, CP-1288 | [#214](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/214) | Corregido (3 nov) |
| DEF-120 | Los ajustes ICL y UVA se calculan con la serie incompleta, sin aviso | Alta | RF-12, RF-13 | CP-1220 a CP-1228 | [#203](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/203) | Corregido (3 nov, #223) |
| DEF-121 | No hay carga del histórico de ICL y UVA de la serie de sistema | Alta | RF-14 | CP-1230 a CP-1236 | [#205](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/205) | Corregido (3 nov, #223) |
| DEF-170 | Las boletas de un remitente automático (no-reply) se descartan en silencio | Alta | RF-09 | CP-1430 a CP-1434 | [#235](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/235) | Corregido (3 nov) |
| DEF-171 | El ingreso de boletas rechaza con 400 la marca automatic del servicio de recepción | Media | RF-09 | CP-1433 a CP-1435 | [#235](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/235) | Corregido (3 nov) |
| DEF-140 | Una boleta en otra moneda que el contrato nunca se factura y no hay ningún aviso | Media | — | CP-1300, CP-1301, CP-1309 a CP-1312 | [#201](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/201) | Corregido (3 nov) |
| DEF-141 | La liquidación con alquiler en cero se genera sin ninguna advertencia | Baja | — | CP-1302, CP-1308, CP-1313 | [#202](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/202) | Corregido (3 nov) |
| DEF-142 | La carga de una boleta con reglas por consumo y sin consumo por unidad responde creada con el reparto vacío | Baja | — | CP-1303, CP-1311 | [#204](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/204) | Corregido (3 nov) |
| DEF-143 | El importador acepta un ajuste Custom o de porcentaje fijo sin porcentaje y falla recién al calcular el ajuste | Baja | — | CP-1305 a CP-1307 | [#206](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/206) | Corregido (3 nov) |
| DEF-110 | Con varios locatarios, `inquilino.*` de la plantilla mezcla datos de personas distintas | Media | — | CP-1166 | [#194](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/194) | Corregido (3 nov) |
| DEF-111 | Un locador que dejó de serlo sigue figurando entre los locadores de la plantilla | Media | — | CP-1167 | [#195](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/195) | Corregido (3 nov) |
| DEF-173 | La prórroga de palabra de un contrato importado sin historial deja pendiente un período anterior a la importación | Media | RF-12 | CP-1440 a CP-1444 | [#238](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/238) | Corregido (4 nov) |
| DEF-174 | El porcentaje de la previsualización y la aplicación del ajuste es el del índice, no el del alquiler | Baja | RF-12, RF-13 | CP-1445 a CP-1447, CP-1453 | [#239](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/239) | Corregido (4 nov) |
| DEF-175 | Un ajuste puede bajar el alquiler vigente sin ningún aviso, en el lote y en el proceso diario | Media | RF-12, RF-13 | CP-1448 a CP-1452, CP-1457 | [#240](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/240) | Corregido (4 nov) |
| DEF-176 | Ajustes del mes no advierte de los ajustes que bajan el alquiler y los selecciona con el resto | Baja | RF-12 | CP-1454 a CP-1456 | [#241](https://github.com/RomeV16/Proyecto-Final---Realfy/issues/241) | Corregido (4 nov) |
| DEF-177 | El portal del inquilino lista y abre los reclamos de toda la propiedad, no los suyos, devuelve campos internos del ticket y los que abre no llevan contrato vigente ni plazo de atención | Alta | — | CP-1460 a CP-1462, CP-1467, CP-1468 | — | Corregido (28 nov) |
| DEF-178 | Los comentarios del personal se muestran al inquilino: no existe la nota interna | Alta | — | CP-1463 a CP-1466, CP-1469 | — | Corregido (28 nov) |
| DEF-180 | Eliminar una persona, propiedad, lead o proveedor no lo saca de los listados: el registro eliminado sigue apareciendo | Alta | — | CP-1470 a CP-1473 | sin issue | Corregido (28 nov) |
| DEF-181 | Se pueden usar registros eliminados (contratos, ventas, tickets, leads, cargos, titularidades), se puede eliminar una persona con contrato vigente, los procesos que toman servicios siguen tomando los de una propiedad eliminada y el panel y el embudo cuentan lo eliminado | Alta | RF-12 | CP-1474 a CP-1478, CP-1480 | sin issue | Corregido (28 nov) |
| DEF-182 | La ficha de persona descarta el error al eliminar, ofrece acciones que la API rechaza y quita roles, documentos, imágenes, tasaciones y repartos sin confirmar | Media | — | CP-1481 a CP-1483 | sin issue | Corregido (28 nov) |
| DEF-183 | Una violación de clave foránea responde un 500 genérico | Media | — | CP-1479 | sin issue | Corregido (28 nov) |
| DEF-184 | Contratos Vencidos, ventas abiertas y reactivaciones no se consideraban al eliminar, y varios caminos de alta (importaciones, titularidad al asignar un rol, servicios, leads y consulta pública, baja de proveedor) aceptaban lo eliminado | Alta | RF-12 | CP-1484, CP-1486 a CP-1489 | sin issue | Corregido (28 nov) |
| DEF-185 | Los históricos dejaban de verse: selectores de reportes, rol de garante, planilla de boletas de meses pasados, y los procesos y el panel seguían tomando servicios y tickets de propiedades eliminadas | Media | — | CP-1489 | sin issue | Corregido (28 nov) |
| DEF-186 | Un contrato en Borrador no se podía descartar desde la web y bloqueaba la baja para siempre; Ventas veía acciones de liquidación que la API rechaza | Media | — | CP-1482, CP-1483 | sin issue | Corregido (28 nov) |
| DEF-190 | Los filtros de los listados de personas, propiedades y contratos admiten una sola opción | Media | RF-02, RF-03, RF-04 | CP-1490, CP-1493, CP-1494, CP-1496 | Sin issue | Corregido (28 nov) |
| DEF-191 | Contratos: la fila dice «Sin locador», la búsqueda no cubre al locador ni al garante y el listado no tiene orden | Media | RF-04 | CP-1494, CP-1501 | Sin issue | Corregido (28 nov) |
| DEF-192 | Personas: buscar un nombre completo no encuentra a nadie y no se busca por DNI, correo ni teléfono | Media | RF-02 | CP-1491, CP-1492 | Sin issue | Corregido (28 nov) |
| DEF-193 | Locadores: los propietarios sin movimientos faltan (sobre todo con otra moneda), sin búsqueda ni paginación, y el clic con Ctrl o central se intercepta | Media | RF-14 | CP-1495, CP-1502 | Sin issue | Corregido (28 nov) |
| DEF-194 | Listados: los filtros se pierden al volver del detalle, llegan respuestas fuera de orden y un error de carga se ve como lista vacía | Media | RF-02, RF-03, RF-04 | CP-1497, CP-1498, CP-1499, CP-1500 | Sin issue | Corregido (28 nov) |
| DEF-195 | Personas y propiedades: con valores repetidos en el orden, la paginación repite o saltea registros | Media | RF-02, RF-03 | CP-1504 | Sin issue | Corregido (28 nov) |
| DEF-196 | Las búsquedas de los listados no tienen tope de palabras ni de largo | Baja | RF-02, RF-03, RF-04, RF-14 | CP-1507 | Sin issue | Corregido (28 nov) |
| DEF-197 | Propiedades: la búsqueda no parte el texto en palabras y no mira el número de la calle | Baja | RF-03 | CP-1505 | Sin issue | Corregido (28 nov) |
| DEF-198 | La prueba de egreso de depósitos (CP-564) falla según el día del mes | Baja | Depósitos y egreso | CP-564 | Sin issue | Corregido (28 nov) |
| DEF-200 | Los tickets llegan a estados con flujo propio sin cumplir sus precondiciones | Alta | Incidencias | CP-1520 a CP-1522, CP-1531, CP-1532, CP-1546 | — | Corregido (28 nov) |
| DEF-201 | El rol Soporte no ve a nadie en la lista de responsables | Media | Tickets | CP-1523, CP-1524, CP-1533 | — | Corregido (28 nov) |
| DEF-202 | Reasignar un ticket no valida al responsable, no cambia el estado y no avisa | Media | Tickets | CP-1525 a CP-1527, CP-1547 | — | Corregido (28 nov) |
| DEF-203 | El listado muestra un error de carga como «no hay tickets» y agrupa solo dentro de cada página | Media | Tickets | CP-1528, CP-1529, CP-1537 a CP-1540 | — | Corregido (28 nov) |
| DEF-204 | El alta de tickets tiene textos fijos, ignora errores de carga y solo ofrece 100 propiedades | Media | Tickets | CP-1541 a CP-1544 | — | Corregido (28 nov) |
| DEF-205 | El personal no puede adjuntar una imagen al comentar un ticket | Baja | Tickets | CP-1534 | — | Corregido (28 nov) |
| DEF-206 | Las categorías de tickets no se administran desde la pantalla y recrear una dada de baja falla | Media | Tickets | CP-1530, CP-1545 | — | Corregido (28 nov) |
| DEF-207 | La tarjeta de proveedor del detalle muestra textos de otro contexto y los botones en curso no tienen texto accesible | Baja | Tickets | CP-1535, CP-1536 | — | Corregido (28 nov) |
| DEF-208 | Un ticket reabierto salta a los estados de presupuesto con los datos de la vuelta anterior | Media | Incidencias | CP-1548 | — | Corregido (28 nov) |
| DEF-209 | Un comentario con imagen que falla al subir deja el comentario sin su imagen y duplica el texto al reintentar | Media | Tickets | CP-1549 | — | Corregido (28 nov) |
| DEF-215 | Eliminar una etapa o un embudo elimina por cascada a todos los interesados que tenía, con sus interacciones y visitas | Alta | — | CP-1590 a CP-1609 | — | Corregido (28 nov) |
| DEF-220 | Lo que se quita de un documento (renglón de liquidación, reparto de honorario, locador, comisión, convenio, tareas de un seguimiento) no deja registro de qué era | Alta | — | CP-1615 a CP-1623, CP-1629 | — | Corregido (28 nov) |
| DEF-221 | El registro de auditoría nombra mal la entidad (`Propertie`, `Ticket-categorie`) y, en rutas anidadas, guarda la del padre | Media | — | CP-1610 a CP-1614, CP-1626 a CP-1628 | — | Corregido (28 nov); los registros anteriores no se corrigen |
| DEF-222 | Poner en cero el saldo inicial de una cuenta borra el movimiento de caja | Media | — | CP-1625 | — | Corregido (28 nov) |
| DEF-223 | La unión de personas borra las filas repetidas sin guardar su contenido | Media | — | CP-1624 | — | Corregido (28 nov) |
| DEF-224 | El importador de contratos reemplaza partes y locadores sin dejar rastro del lote | Media | — | CP-1623 | — | Corregido (28 nov) |
| DEF-210 | La interfaz en inglés muestra textos sin traducir o con una traducción literal que no se entiende | Alta | — | CP-1550 a CP-1552 | — | Corregido (28 nov) |
| DEF-211 | Un mismo concepto se llama distinto según la pantalla y el idioma (lead, interesado y consulta; propietario, titular y locador; pipeline y embudo; mail, email y correo) | Alta | — | CP-1553 | — | Corregido (28 nov) |
| DEF-212 | Textos escritos en el código quedan en español en la interfaz en inglés (facturación, migas de navegación, proveedores, acceso, pantalla de error, metadatos del sitio) | Media | — | CP-1555 a CP-1558, CP-1560 a CP-1562 | — | Corregido (28 nov) |
| DEF-213 | Tipos de índice, de convenio y de notificación sin rótulo en los dos idiomas | Media | — | CP-1554 | — | Corregido (28 nov) |
| DEF-214 | Los importes de la confirmación del egreso salen con formato argentino aunque la interfaz esté en inglés | Baja | — | CP-1559 | — | Corregido (28 nov) |
| DEF-230 | El alta y la edición de proveedores copian el cuerpo del pedido a la base: campos y relaciones anidadas arbitrarias de la persona | Alta | — | CP-1651 a CP-1653, CP-1668, CP-1669 | — | Corregido (29 nov) |
| DEF-231 | El CUIT se guarda como se escribe: el mismo número con y sin guiones no choca con el índice único y el alta no avisa del repetido | Media | — | CP-1650, CP-1654, CP-1655, CP-1674, CP-1675 | — | Corregido (29 nov); las fichas anteriores se normalizan en un cambio aparte |
| DEF-232 | Asignar un interesado acepta cualquier usuario: dado de baja, de otra inmobiliaria o sin permiso para gestionarlos | Media | — | CP-1656, CP-1657 | — | Corregido (29 nov) |
| DEF-233 | El correo del equipo distingue mayúsculas y espacios en el ingreso y en el restablecimiento, y el registro permite el mismo correo escrito distinto | Media | — | CP-1658, CP-1659, CP-1667, CP-1671 a CP-1673 | — | Corregido (29 nov); el índice único global del correo y el listado de choques existentes llegan en un cambio posterior |
| DEF-234 | La renovación de la sesión del portal nunca funciona: la web espera otra forma de respuesta y la sesión se corta a los 15 minutos | Alta | — | CP-1660, CP-1666, CP-1676 | — | Corregido (29 nov) |
| DEF-235 | El portal devuelve las liquidaciones con todas sus columnas, incluidos los borradores, y los contratos en borrador | Alta | — | CP-1661 a CP-1663, CP-1677, CP-1678 | — | Corregido (29 nov) |
| DEF-236 | El portal no vuelve a leer la credencial en cada pedido: dar de baja el acceso tarda hasta 15 minutos y la renovación sigue sirviendo | Alta | — | CP-1660, CP-1664 | — | Corregido (29 nov) |
| DEF-237 | Definir la contraseña del portal no tiene límite de intentos y el ingreso lo tiene escrito a mano | Media | — | CP-1670 | — | Corregido (29 nov) |
| DEF-238 | El ingreso al portal distingue mayúsculas y espacios del correo | Baja | — | CP-1665, CP-1667 | — | Corregido (29 nov) |
| DEF-239 | El ingreso revela por el tiempo de respuesta si un correo tiene cuenta | Baja | — | CP-1679 | — | Corregido (29 nov) |
| DEF-225 | La extensión de un documento de persona salía del nombre que manda el usuario: un PDF llamado `a./properties/x` producía una clave dentro de la lectura anónima del bucket | Alta | — | CP-1630, CP-1631, CP-1641 | sin issue | Corregido (29 nov) |
| DEF-226 | El tipo de un archivo subido se tomaba del `Content-Type` declarado: un PDF o HTML declarado como imagen terminaba en un 500 de `sharp` y el tipo guardado en la base era el declarado | Media | — | CP-1632 a CP-1635, CP-1643 a CP-1649 | sin issue | Corregido (29 nov) |
| DEF-227 | La documentación decía que las URL de lectura de los archivos se firman y vencen; solo las boletas usan URL firmada | Media | — | — | sin issue | Corregido (29 nov) |
| DEF-240 | Los interesados de una persona eliminada siguen en el embudo | Media | — | CP-1732, CP-1744 | — | Corregido (29 nov) |
| DEF-241 | Dar de alta una persona o propiedad con el CUIT o la referencia de una eliminada da un error genérico de clave única | Media | — | CP-1740, CP-1743 | — | Corregido (29 nov) |
| DEF-242 | Eliminar un proveedor también lo pausa, y después no se distingue un proveedor pausado de uno eliminado | Media | — | CP-1735, CP-1745 | — | Corregido (29 nov); los datos anteriores quedan pausados |
| DEF-243 | El importador actualiza en silencio a una persona o propiedad eliminada con la misma referencia | Media | — | CP-1738, CP-1743 | — | Corregido (29 nov) |
| DEF-244 | Con la eliminación lógica, las operaciones sobre registros que ya existen dan 404 o 500 cuando su persona o propiedad se eliminó después | Alta | — | CP-1753 a CP-1764 | — | Corregido (29 nov) |
| DEF-245 | A una persona eliminada se le escribe, o el envío automático falla entero | Alta | — | CP-1765, CP-1766, CP-1779 | — | Corregido (29 nov) |
| DEF-246 | Vínculos nuevos con lo eliminado que pasan sin el 409 | Media | — | CP-1767, CP-1768, CP-1774 | — | Corregido (29 nov) |
| DEF-247 | Operar sobre lo que ya existe queda bloqueado por algo eliminado que es historia | Media | — | CP-1769, CP-1770, CP-1771 | — | Corregido (29 nov) |
| DEF-248 | La unión de personas no reemplaza a la unida en los garantes de los períodos de renovación | Baja | — | CP-1772 | — | Corregido (29 nov) |
| DEF-249 | Se puede eliminar una persona o una propiedad con operación en curso, y las fichas eliminadas siguen ofreciendo acciones | Media | — | CP-1773, CP-1775, CP-1776, CP-1777, CP-1778 | — | Corregido (29 nov) |
| DEF-360 | El micrositio es inalcanzable para una inmobiliaria registrada desde la aplicación y Configuración no deja ver ni cambiar el identificador | Alta | — | CP-2170 a CP-2172 | — | Corregido (29 nov) |
| DEF-361 | La inmobiliaria registrada queda con un CUIT inventado que sale impreso en los contratos y que ninguna pantalla permite corregir | Media | — | CP-2173 a CP-2176 | — | Corregido (29 nov) |
| DEF-362 | El rol Ventas no puede reasignar interesados ni elegir responsable | Alta | — | CP-2177, CP-2178 | — | Corregido (29 nov) |
| DEF-363 | Enviar correo desde un interesado no se puede usar: no hay pantalla de plantillas, el listado da 403 a Ventas, el error se traga y el envío apagado no se explica | Alta | — | CP-2179 a CP-2182, CP-2214 | — | Corregido (29 nov) |
| DEF-364 | Todas las tarjetas del embudo dicen «Sin propiedad» | Alta | — | CP-2183, CP-2184 | — | Corregido (29 nov) |
| DEF-365 | Devolver o retener una seña con importe parcial y pactar el honorario de una venta fallan si se escribe con coma decimal | Media | — | CP-2185, CP-2186 | — | Corregido (29 nov) |
| DEF-366 | El tablero del embudo muestra y deja mover interesados ya convertidos o perdidos | Media | — | CP-2187 a CP-2189 | — | Corregido (29 nov) |
| DEF-367 | Un interesado no se puede editar ni cargarle presupuesto, y la ficha no permite reasignar, convertir ni perder | Media | — | CP-2190, CP-2191 | — | Corregido (29 nov) |
| DEF-368 | Si falla la carga de interesados la lista dice «No hay interesados» | Media | — | CP-2192 | — | Corregido (29 nov) |
| DEF-369 | Una inmobiliaria nueva no tiene plantillas de contrato y no hay botón para cargar las predeterminadas | Media | — | CP-2193, CP-2194 | — | Corregido (29 nov) |
| DEF-370 | Pagos aparece en el menú de roles que reciben 403, `/import` no tiene guardia de rol y las pantallas por dirección no avisan la falta de permiso | Media | — | CP-2195, CP-2196 | — | Corregido (29 nov) |
| DEF-371 | Responder en la bandeja con el envío apagado da por cumplido el plazo de primera respuesta | Media | — | CP-2197, CP-2198 | — | Corregido (29 nov) |
| DEF-372 | En la bandeja el enlace al interesado lleva a la lista, la lista tiene un tope de 50 sin paginar y no ofrece reintento | Media | — | CP-2199, CP-2200 | — | Corregido (29 nov) |
| DEF-373 | No hay pantalla de auditoría aunque el permiso y la API existen | Alta | — | CP-2201, CP-2202, CP-2215, CP-2216 | — | Corregido (29 nov) |
| DEF-374 | La sesión del panel y del portal vence a los 15 minutos de inactividad aunque la renovación de 7 días siga vigente | Media | — | CP-2203, CP-2204 | — | Corregido (29 nov) |
| DEF-375 | El ingreso informa «credenciales inválidas» ante un límite de intentos o una falla del servidor, y el ingreso del portal ignora el destino | Baja | — | CP-2205, CP-2206 | — | Corregido (29 nov) |
| DEF-376 | La importación recorta los errores por fila sin avisar y la subida usa `fetch` directo sin renovar la sesión | Baja | — | CP-2207, CP-2208 | — | Corregido (29 nov) |
| DEF-377 | El logo de la inmobiliaria no se puede quitar | Baja | — | CP-2209 | — | Corregido (29 nov) |
| DEF-378 | La vista previa del correo inyecta el HTML de la plantilla en la página y no resuelve la propiedad | Baja | — | CP-2210 | — | Corregido (29 nov) |
| DEF-379 | Convertir un interesado propone siempre «Inquilino», aunque sea de un embudo de venta | Baja | — | CP-2211 | — | Corregido (29 nov) |
| DEF-380 | Las interacciones y las visitas de la ficha quedan limitadas a 50 sin paginar | Baja | — | CP-2212 | — | Corregido (29 nov) |
| DEF-381 | Los errores de la API en acciones de interesados se muestran en inglés | Baja | — | CP-2213 | — | Corregido (29 nov) |
| DEF-382 | Con más de 100 propiedades, o de 50 señas pendientes, las siguientes son inalcanzables | Media | — | CP-2217 | — | Corregido (29 nov) |
| DEF-383 | La bandeja da por vencidas las consultas ya respondidas mientras el envío está apagado, y cuenta como respondida una respuesta que no sale | Alta | — | CP-2220, CP-2221 | — | Corregido (29 nov) |
| DEF-384 | Un identificador de micrositio liberado lo puede tomar otra inmobiliaria y quedarse con su tráfico | Alta | — | CP-2224, CP-2225 | — | Corregido (29 nov) |
| DEF-385 | Los identificadores nuevos se pueden adivinar, la respuesta pública expone el id interno y el nombre de quien se registró, y dos registros simultáneos dan un error engañoso | Media | — | CP-2170, CP-2226 | — | Corregido (29 nov) |
| DEF-386 | Los CUIT provisorios que ya existen se siguen imprimiendo, la comprobación previa solo frena un CUIT vacío y los demás documentos imprimen cualquier CUIT | Media | — | CP-2223, CP-2249, CP-2252 a CP-2254 | — | Corregido (29 nov) |
| DEF-387 | Los errores de la subida de CSV salen en inglés crudo en la pantalla en español | Media | — | CP-2219 | — | Corregido (29 nov) |
| DEF-388 | Convertir, perder o mover un interesado verifica el estado y después escribe sin condición | Baja | — | CP-2227 | — | Corregido (29 nov) |
| DEF-389 | `POST /leads/:id/send-email` acepta una plantilla inactiva y deja a Ventas reemplazar el cuerpo HTML | Baja | — | CP-2222 | — | Corregido (29 nov) |
| DEF-390 | `PATCH /leads/:id/assign` acepta cualquier usuario, también de otra inmobiliaria | Media | — | CP-2228 | — | Corregido (29 nov) |
| DEF-391 | El presupuesto de un interesado no tiene tope y un valor enorme da 500 | Baja | — | CP-2229 | — | Corregido (29 nov) |
| DEF-392 | La marca de sesión del portal guarda una copia del token de acceso en una cookie legible durante 7 días | Media | — | CP-2204 | — | Corregido (29 nov) |
| DEF-393 | Al cerrar sesión la cookie de renovación sobrevive con `COOKIE_DOMAIN`, y el ingreso del portal es un destino de retorno válido | Baja | — | CP-2233, CP-2234 | — | Corregido (29 nov) |
| DEF-394 | La prueba de pantallas contra roles solo miraba un sentido y la guardia no cubría la configuración fiscal | Baja | — | CP-2218 | — | Corregido (29 nov) |
| DEF-395 | La ficha de un interesado eliminado ofrece acciones que la API ya no encuentra, y el tablero manda `isActive` | Baja | — | CP-2230, CP-2231 | — | Corregido (29 nov) |
| DEF-396 | Tras iniciar sesión el portal de clientes vuelve siempre al ingreso: la marca de sesión se borraba en la línea siguiente a crearse | Alta | — | CP-2204, CP-2250 | — | Corregido (29 nov) |
| DEF-397 | La retención de la respuesta de una consulta no se libera al cancelar ni al cortarse el envío, no se vuelve a poner al reintentar, sobrevive a la reapertura y solo valía con el envío apagado | Media | — | CP-2239 a CP-2242, CP-2251 | — | Corregido (29 nov) |
| DEF-398 | Al encender el envío salen mensajes viejos que quedaron retenidos por el envío apagado, con días de atraso y a clientes reales | Alta | — | CP-2237, CP-2238, CP-2244, CP-2245 | — | Corregido (29 nov) |
| DEF-399 | Cualquiera, sin cuenta, puede crear inmobiliarias con el identificador que quiera, y cada cambio reserva uno nuevo para siempre sin tope, sin límite de frecuencia ni nombres reservados | Media | — | CP-2243, CP-2246 a CP-2248 | — | Corregido (29 nov) |
| DEF-430 | Un mensaje retenido por el envío apagado se saltea el vencimiento si otro motivo lo vuelve a retener, y los pendientes sin marca o por otros motivos no tienen límite de edad | Alta | — | CP-2255, CP-2256, CP-2258, CP-2264 | — | Corregido (29 nov) |
| DEF-431 | Una respuesta que salió y después el proveedor informa fallida deja la consulta como respondida para siempre | Media | — | CP-2257, CP-2259 | — | Corregido (29 nov) |
| DEF-432 | El límite de 24 horas del cambio de identificador y el tope de anteriores se podían cruzar con pedidos simultáneos | Media | — | CP-2261 | — | Corregido (29 nov) |
| DEF-433 | El PDF fiscal de respaldo mezcla el CUIT del emisor con el nombre y el domicilio de la inmobiliaria | Media | — | CP-2263 | — | Corregido (29 nov) |
| DEF-434 | Un texto con «reenviálo» mal acentuado y una frase de la documentación que da el recupero de contraseña por mensaje de la cola | Baja | — | — | — | Corregido (29 nov) |
| DEF-250 | «Marcar como pagada» deja una liquidación saldada sin ningún cobro (sin recibo, caja ni cuenta del locador) y, como Pagada es terminal, ya no se puede cobrar | Alta | — | CP-1800, CP-1820 | — | Corregido (29 nov) |
| DEF-251 | Anular una liquidación con cobros registrados deja vigentes los cobros, recibos, movimientos de caja y asientos del locador; no existe la anulación de un cobro | Alta | — | CP-1801 a CP-1803, CP-1822 a CP-1824 | — | Corregido (29 nov) |
| DEF-252 | «Aprobar seleccionadas» y «Enviar seleccionadas» informan éxito aunque fallen, y aprobar borradores falla siempre | Alta | — | CP-1805, CP-1813, CP-1831, CP-1832 | — | Corregido (29 nov) |
| DEF-253 | «Generar mes» no informa los contratos que no se pudieron liquidar | Alta | — | CP-1811, CP-1833 | — | Corregido (29 nov) |
| DEF-254 | Saldos e importes de dinero calculados en coma flotante en el navegador: el saldo propuesto tras un pago parcial lo rechaza la API | Alta | — | CP-1806, CP-1821, CP-1840, CP-1842 | — | Corregido (29 nov) |
| DEF-255 | Los totales del libro de liquidaciones no cuentan los pagos parciales y se calculan sobre la página | Media | — | CP-1806, CP-1834 | — | Corregido (29 nov) |
| DEF-256 | El extracto de cobros se arma con los últimos 200: los meses viejos no se alcanzan y el mes del borde sale incompleto | Media | — | CP-1808, CP-1846 | — | Corregido (29 nov) |
| DEF-257 | La deuda y la morosidad suman importes de monedas distintas y los muestran como pesos | Media | — | CP-1807, CP-1846, CP-1849 | — | Corregido (29 nov) |
| DEF-258 | Un error de red o un 500 al abrir una liquidación se muestra como «no existe» | Media | — | CP-1826 | — | Corregido (29 nov) |
| DEF-259 | Selectores de contratos y propiedades con tope fijo de 100 (cargos, honorarios, caja) y nombres de inquilinos buscados de a 100 contratos | Media | — | CP-1830, CP-1847 | — | Corregido (29 nov) |
| DEF-260 | El filtro por clase del centro de carga y el total a cobrar de la cobranza se calculan sobre la página | Media | — | CP-1810, CP-1850 | — | Corregido (29 nov) |
| DEF-261 | La fecha «de hoy» de los formularios de dinero es la UTC: después de las 21 proponen el día siguiente | Media | — | CP-1841, CP-1845 | — | Corregido (29 nov) |
| DEF-262 | Reglas de cargo: un reintento tras un fallo crea otro acuerdo de cambio de cargo y deja huérfano el anterior | Media | — | CP-1851 | — | Corregido (29 nov) |
| DEF-263 | Cobrar una cuota del depósito siempre la registra en efectivo, sin elegir cuenta ni fecha, y oculta el motivo de un error | Media | — | CP-1848 | — | Corregido (29 nov) |
| DEF-264 | La liquidación de egreso no se puede confirmar cuando la inmobiliaria exige la conformidad del locador | Baja | — | CP-1852 | — | Corregido (29 nov) |
| DEF-265 | Los avisos de lectura de una boleta recibida se muestran con el código interno | Baja | — | CP-1853 | — | Corregido (29 nov) |
| DEF-266 | Alta, edición y baja de un renglón escriben el renglón y los totales en pasos separados y sin bloquear la liquidación | Baja | — | CP-1809 | — | Corregido (29 nov) |
| DEF-267 | Editar o quitar un renglón no comprueba que sea de la liquidación de la URL | Baja | — | CP-1809 | — | Corregido (29 nov) |
| DEF-268 | El filtro de mes sin año toma el año en curso (en enero, «diciembre» es el que viene) y los años del filtro y de «Generar mes» no coinciden | Baja | — | CP-1812 | — | Corregido (29 nov) |
| DEF-269 | Enviar una liquidación y las acciones en lote no piden confirmación aunque numeran el recibo y le escriben al inquilino | Media | — | CP-1825, CP-1831 | — | Corregido (29 nov) |
| DEF-270 | Un reintento del mismo cobro (respuesta perdida o doble envío) registra dos cobros | Media | — | CP-1804, CP-1843, CP-1844 | — | Corregido (29 nov) |
| DEF-271 | El menú muestra «Cobros» a roles que la API rechaza con 403 | Baja | — | CP-1854 | — | Corregido (29 nov) |
| DEF-272 | Una liquidación enviada con el vencimiento pasado figura como abierta en el libro: ningún proceso la pasa a Vencida | Media | — | CP-1835 | — | Corregido (29 nov) |
| DEF-273 | Anular un cobro que no es el último descuadra el reparto de los siguientes, y el dinero ya entregado al locador se trata distinto según haya pasado o no por la custodia; lo entregado desde la custodia contaba salidas que ya había cubierto una anulación anterior | Alta | — | CP-1855, CP-1856, CP-1861, CP-1873, CP-1874, CP-1878, CP-1879, CP-1884, CP-1886, CP-1887, CP-1895, CP-1896, CP-1898 | — | Corregido (29 nov) |
| DEF-274 | Se puede emitir un comprobante (del locador o de la inmobiliaria) sobre un cobro ya anulado, también en carrera con la anulación | Alta | — | CP-1862, CP-1863, CP-1870 a CP-1872, CP-1882, CP-1888, CP-1897, CP-1899, CP-1885 | — | Corregido (29 nov) |
| DEF-275 | Anular un cobro con punitorios deja el renglón de punitorios y los punitorios marcados como cobrados | Media | — | CP-1859 | — | Corregido (29 nov) |
| DEF-276 | Compensaciones y transiciones simultáneas a una anulación o a un cobro: la compensación de un cobro anulado queda vigente y una transición manual puede pisar Pagada | Media | — | CP-1858, CP-1864, CP-1876 | — | Corregido (29 nov) |
| DEF-277 | El PDF de la liquidación y del portal lista los cobros anulados y un recibo anulado se puede enviar | Media | — | CP-1869, CP-1877 | — | Corregido (29 nov) |
| DEF-278 | Bordes del cobro: la misma clave con otro contenido, cobros de $0, importes sin tope, fechas con hora tomadas en UTC, aprobación en lote a medias, renglones leídos antes del bloqueo, liquidaciones sin saldo sin forma de cerrarse e importes inválidos tomados como cero en la pantalla | Baja | — | CP-1867, CP-1868, CP-1875, CP-1880, CP-1881, CP-1883, CP-1889 a CP-1894 | — | Corregido (29 nov) |
| DEF-279 | Reportes y totales con cobros anulados: el criterio no estaba definido, el extracto no podía separarlos y el total de la cobranza recalculaba cada caso | Media | — | CP-1869 | — | Corregido (29 nov) |
| DEF-435 | Guardar el comprobante de un cobro no volvía a leer si el cobro se anuló: la protección dependía de que la anulación hubiera visto la marca y del bloqueo de la clave foránea | Alta | — | CP-2500, CP-2508, CP-2513, CP-2517, CP-2518 | — | Corregido (29 nov) |
| DEF-436 | La marca de una emisión podía vencer con la emisión viva: la llamada a ARCA no tenía un plazo total, y con el plazo se abandonaba la llamada y un CAE tardío se descartaba | Alta | — | CP-2501, CP-2508, CP-2514, CP-2515, CP-2516 | — | Corregido (29 nov) |
| DEF-437 | Liberar a mano una marca cuya emisión no terminó, y no reintentar ni registrar el fallo al marcar la autorización | Media | — | CP-2502, CP-2505, CP-2507, CP-2509 | — | Corregido (29 nov) |
| DEF-438 | Dos emisiones a la vez sobre el mismo cobro, y una clave de emisión reutilizada con otro cobro devolvía un comprobante ajeno | Media | — | CP-2504, CP-2510 | — | Corregido (29 nov) |
| DEF-439 | Una factura anterior del mismo cobro (anulada por su nota de crédito) resolvía la marca de la nueva cuando el CAE se repetía | Media | — | CP-2503, CP-2512 | — | Corregido (29 nov) |
| DEF-460 | Si el proceso muere después de pedir el CAE y antes de la respuesta, la marca se daba por abandonada a los 15 minutos: la anulación pasaba y otra emisión podía empezar con una factura posible en ARCA sin registrar | Alta | — | CP-2630, CP-2631, CP-2632, CP-2635 | — | Corregido (29 nov) |
| DEF-461 | Una segunda recuperación manual sobre lo ya recuperado respondía 500, y su auditoría iba fuera del guardado | Baja | — | CP-2518 | — | Corregido (29 nov) |
| DEF-462 | Un fallo del aviso del CAE tardío cambiaba el resultado de la marca, y «requiere nota de crédito» solo se apagaba con una única nota de crédito total | Baja | — | CP-2633, CP-2634 | — | Corregido (29 nov) |
| DEF-330 | Cambiar el estado de una operación de la propiedad responde 400 siempre | Alta | — | CP-2073, CP-2096, CP-2108 | — | Corregido (29 nov) |
| DEF-331 | Editar una persona que solo tiene cuenta en dólares crea una cuenta en pesos con el CBU de la de dólares | Alta | — | CP-2077, CP-2078, CP-2079, CP-2100, CP-2102 | — | Corregido (29 nov) |
| DEF-332 | Proveedores: la ficha es de solo lectura, sin forma de editar, pausar ni dar de baja | Alta | — | CP-2110 a CP-2116 | — | Corregido (29 nov) |
| DEF-333 | El código postal de la propiedad nunca se guarda | Media | — | CP-2090, CP-2094 | — | Corregido (29 nov) |
| DEF-334 | Al editar una propiedad o una persona no se pueden vaciar campos opcionales ni desmarcar la última comodidad | Media | — | CP-2074 a CP-2076, CP-2093, CP-2101, CP-2150 | — | Corregido (29 nov) |
| DEF-335 | Los documentos de la persona muestran «NaN MB · —» | Media | — | CP-2080, CP-2105 | — | Corregido (29 nov) |
| DEF-336 | «Imagen principal» no persiste, una portada eliminada no tiene reemplazo y no hay reordenamiento sin mouse | Media | — | CP-2081 a CP-2084, CP-2120 a CP-2122 | — | Corregido (29 nov) |
| DEF-337 | Subir varias fotos juntas muestra solo una | Media | — | CP-2123 | — | Corregido (29 nov) |
| DEF-338 | Selectores con tope fijo dejan elementos inalcanzables (roles de persona, poderes, locaciones, tasaciones) | Media | — | CP-2103, CP-2130, CP-2140 a CP-2142 | — | Corregido (29 nov) |
| DEF-339 | El alta de propiedad deja crear una operación en cualquier estado y guarda la propiedad y la operación en dos pasos que pueden quedar a medias | Media | — | CP-2070 a CP-2072, CP-2090 a CP-2092 | — | Corregido (29 nov) |
| DEF-340 | Las fichas de persona, propiedad y proveedor dicen «no existe» ante cualquier error, y agregar o quitar un rol falla en silencio | Media | — | CP-2106, CP-2107, CP-2109, CP-2110, CP-2117 | — | Corregido (29 nov) |
| DEF-341 | Comparables de la tasación sin superficie, con textos fijos y variaciones entre monedas; la ficha escribe «Piso» y «Depto.» fijos | Baja | — | CP-2131, CP-2135, CP-2136 | — | Corregido (29 nov) |
| DEF-342 | La fecha «de hoy» de las tasaciones y de las llaves se calcula en UTC: de 21:00 a 24:00 propone el día siguiente | Baja | — | CP-2132, CP-2137, CP-2151 | — | Corregido (29 nov) |
| DEF-343 | Las subidas de fotos y de documentos de persona no renuevan la sesión y pierden el motivo del rechazo | Baja | — | CP-2104, CP-2123 | — | Corregido (29 nov) |
| DEF-344 | Un juego de llaves no se puede editar ni dar de baja desde la ficha | Baja | — | CP-2133, CP-2134 | — | Corregido (29 nov) |
| DEF-345 | La propiedad no tiene campos para el catastro, las coordenadas ni el edificio al que pertenece una unidad | Baja | — | CP-2094, CP-2095 | — | Corregido (29 nov) |
| DEF-346 | La tarjeta de publicación de la propiedad queda con el estado viejo tras cambiar una operación y no ofrece reintentar si no carga | Baja | — | CP-2118, CP-2119 | — | Corregido (29 nov) |
| DEF-347 | Los cambios de estado de una operación no miran los contratos ni las ventas y no se auditan | Alta | — | CP-2157 a CP-2161 | — | Corregido (29 nov) |
| DEF-348 | Dar de baja un proveedor apaga a la persona entera, ignora los trabajos abiertos y no deja registro | Alta | — | CP-2152, CP-2153 | — | Corregido (29 nov) |
| DEF-349 | La edición de un proveedor acepta el atajo bancario mientras la persona lo rechaza | Media | — | CP-2154 | — | Corregido (29 nov) |
| DEF-350 | Las fotos de una propiedad tienen carreras: dos portadas, ninguna portada, posiciones repetidas y 500 al reordenar | Media | — | CP-2155, CP-2156, CP-2162 a CP-2165 | — | Corregido (29 nov) |
| DEF-351 | Un número que no se puede interpretar se manda como null y borra el dato | Media | — | CP-2166 | — | Corregido (29 nov) |
| DEF-352 | Los avisos de error muestran el texto en inglés de la API, y se ofrece dar de baja un juego de llaves que está prestado | Baja | — | CP-2167, CP-2168 | — | Corregido (29 nov) |
| DEF-353 | Los nombres de lo vinculado a un rol no se reintentan si el pedido falla | Baja | — | CP-2169 | — | Corregido (29 nov) |
| DEF-354 | «1.500» se guarda como 1,5 y «150.000» como 150 en el precio, la superficie y la tasación | Alta | — | CP-2450 a CP-2452, CP-2166 | — | Corregido (29 nov) |
| DEF-355 | Vendido y Ocupado no se pueden alcanzar de ninguna forma | Media | — | CP-2457, CP-2460 | — | Corregido (29 nov) |
| DEF-356 | Quitar el perfil de proveedor se bloquea por los contratos de la persona, el rol se puede quitar sin controles, la asignación no exige un proveedor vigente y el alta duplica a la persona | Media | — | CP-2152 a CP-2154, CP-2453, CP-2454, CP-2462, CP-2463 | — | Corregido (29 nov) |
| DEF-357 | Archivar mira cualquier contrato de la propiedad y un cambio a mano puede pisar la activación de un contrato | Media | — | CP-2456, CP-2459 a CP-2461 | — | Corregido (29 nov) |
| DEF-358 | Los errores de la subida de fotos salen en inglés y la lista de tipos del aviso no es la que acepta el servidor | Media | — | CP-2167, CP-2455 | — | Corregido (29 nov) |
| DEF-359 | Archivos huérfanos sin registro, pruebas de concurrencia que no fuerzan el cruce y pruebas con códigos que el endpoint no emite | Baja | — | CP-2162 a CP-2164, CP-2155, CP-2156, CP-2167 | — | Corregido (29 nov) |
| DEF-463 | Quitar el chip Proveedor siendo su único rol elimina a la persona sin avisar, y un rol Proveedor sin perfil no se puede quitar | Media | — | CP-2472 a CP-2474 | — | Corregido (29 nov) |
| DEF-464 | Las coordenadas no se pueden escribir en un teléfono | Media | — | CP-2464 | — | Corregido (29 nov) |
| DEF-465 | Bloqueo mutuo en Postgres al crear contratos activos a la vez | Media | — | CP-2465 a CP-2467 | — | Corregido (29 nov) |
| DEF-466 | Filas de calidad marcadas «verde» sin haber repetido la corrida | Media | — | todas las de la banda | — | Corregido (29 nov) |
| DEF-467 | El importador acepta un precio 0 y los importes no tienen tope | Baja | — | CP-2468, CP-2469 | — | Corregido (29 nov) |
| DEF-468 | El alta de proveedor desde la web no tiene CUIT y no avisa que reutilizó una persona | Baja | — | CP-2470 | — | Corregido (29 nov) |
| DEF-469 | Asignar un ticket o un presupuesto no bloquea a la persona, la unión se rompe con un perfil de proveedor eliminado y la venta con la operación archivada no pausa avisos | Baja | — | CP-2471, CP-2475, CP-2476 | — | Corregido (29 nov) |

## DEF-463 — Quitar el chip Proveedor siendo su único rol elimina a la persona sin avisar, y un rol Proveedor sin perfil no se puede quitar

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** tercera revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2472 a CP-2474.
- **Severidad:** media.
- **Resultado esperado:** ver el caso.
- **Resultado obtenido:** la ficha de persona permitía asignar Proveedor sin crear el perfil; `removeRole` terminaba en la baja de la persona si era el único rol, y con el rol suelto respondía 404 y lo dejaba pegado.
- **Corrección:** 409 `LAST_ROLE_USE_PERSON_REMOVAL` si es el único rol (con el texto que explica cómo); un rol sin perfil vivo se quita con auditoría; la ficha no ofrece Proveedor y enlaza al alta de proveedor.
- **Prueba de regresión:** CP-2472 a CP-2474.
- **Evidencia rojo/verde:** verde el 29 nov en la corrida completa posterior a la última edición; el rojo con el código anterior no se corrió por separado.

## DEF-464 — Las coordenadas no se pueden escribir en un teléfono

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** tercera revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2464.
- **Severidad:** media.
- **Resultado esperado:** ver el caso.
- **Resultado obtenido:** el ejemplo del campo decía «-34,6037» (la coma se rechaza) y el teclado decimal del teléfono no trae el signo menos.
- **Corrección:** los dos campos son texto común y el ejemplo usa punto.
- **Prueba de regresión:** CP-2464.
- **Evidencia rojo/verde:** verde el 29 nov en la corrida completa posterior a la última edición; el rojo con el código anterior no se corrió por separado.

## DEF-465 — Bloqueo mutuo en Postgres al crear contratos activos a la vez

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** tercera revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2465 a CP-2467.
- **Severidad:** media.
- **Resultado esperado:** ver el caso.
- **Resultado obtenido:** el alta tomaba `FOR SHARE` sobre la propiedad y después `FOR UPDATE` para ocuparla; dos pedidos a la vez se bloqueaban y Postgres abortaba uno con 40P01, que salía como 500. El control de superposición de la activación corría antes del bloqueo.
- **Corrección:** `lockRentalProperty` (un solo lugar) toma el bloqueo exclusivo de la propiedad al empezar la transacción de crear activo, activar, reactivar, extender, prorrogar y renovar; un interbloqueo o espera de bloqueo es 409 `LOCK_CONFLICT`.
- **Prueba de regresión:** CP-2465 a CP-2467.
- **Evidencia rojo/verde:** verde el 29 nov en la corrida completa posterior a la última edición; el rojo con el código anterior no se corrió por separado.

## DEF-466 — Filas de calidad marcadas «verde» sin haber repetido la corrida

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** tercera revisión de la rama de las fichas.
- **Caso que lo detecta:** todas las de la banda.
- **Severidad:** media.
- **Resultado esperado:** ver el caso.
- **Resultado obtenido:** unas 90 filas de `05-casos-de-prueba.md` decían «verde (29 nov)» sin que se hubiera repetido el vitest completo ni 12 de las 13 suites e2e después de los últimos arreglos.
- **Corrección:** ninguna fila se marca verde sin una corrida completa posterior a la última edición; las filas nuevas se marcan verdes recién después de esa corrida.
- **Prueba de regresión:** todas las de la banda.
- **Evidencia rojo/verde:** verde el 29 nov en la corrida completa posterior a la última edición; el rojo con el código anterior no se corrió por separado.

## DEF-467 — El importador acepta un precio 0 y los importes no tienen tope

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** tercera revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2468, CP-2469.
- **Severidad:** baja.
- **Resultado esperado:** ver el caso.
- **Resultado obtenido:** el formulario y la API piden un precio mayor que cero, pero el importador lo aceptaba (y una celda vacía se leía como 0); un precio de más de 13 cifras enteras pasaba la web y la API y fallaba en la columna `Decimal(15,2)`.
- **Corrección:** el importador rechaza el precio 0 y trata la celda vacía como «sin precio»; tope de 13 enteros y 2 decimales en el precio, el precio de operación y la tasación, en los formularios y en la API.
- **Prueba de regresión:** CP-2468, CP-2469.
- **Evidencia rojo/verde:** verde el 29 nov en la corrida completa posterior a la última edición; el rojo con el código anterior no se corrió por separado.

## DEF-468 — El alta de proveedor desde la web no tiene CUIT y no avisa que reutilizó una persona

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** tercera revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2470.
- **Severidad:** baja.
- **Resultado esperado:** ver el caso.
- **Resultado obtenido:** volver a dar de alta a alguien desde la web duplicaba la persona; por la API la reutilización ignoraba en silencio los datos nuevos.
- **Corrección:** campo CUIT con formato y dígito verificador; la respuesta trae `ignoredFields` y la pantalla informa que se reutilizó la persona y qué datos no se cambiaron.
- **Prueba de regresión:** CP-2470.
- **Evidencia rojo/verde:** verde el 29 nov en la corrida completa posterior a la última edición; el rojo con el código anterior no se corrió por separado.

## DEF-469 — Asignar un ticket o un presupuesto no bloquea a la persona, la unión se rompe con un perfil de proveedor eliminado y la venta con la operación archivada no pausa avisos

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** tercera revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2471, CP-2475, CP-2476.
- **Severidad:** baja.
- **Resultado esperado:** ver el caso.
- **Resultado obtenido:** la lectura del proveedor y de quien aprueba no tomaba `FOR SHARE` (una baja simultánea podía pasar el control); la unión de personas no veía el perfil eliminado y reasignar el vivo chocaba con la restricción única; `markOperationSold` salía sin pausar avisos ni auditar si la operación estaba archivada.
- **Corrección:** lecturas dentro de la transacción con `assertPersonsActive`; la unión reactiva el perfil eliminado con los datos del vivo; `markOperationSold` siempre pausa los avisos y audita con su resultado.
- **Prueba de regresión:** CP-2471, CP-2475, CP-2476.
- **Evidencia rojo/verde:** verde el 29 nov en la corrida completa posterior a la última edición; el rojo con el código anterior no se corrió por separado.
| DEF-280 | El asistente de Nueva factura es rechazado siempre por la API: manda otros nombres, otras fechas y los importes como números | Alta | facturación electrónica (revisión de la web) | CP-1900 a CP-1903 | — | Corregido (29 nov) |
| DEF-281 | La vista previa, el padrón y los catálogos de ARCA del asistente leen una respuesta distinta de la que manda la API | Media | facturación electrónica (revisión de la web) | CP-1904 | — | Corregido (29 nov) |
| DEF-282 | Los importes se calculan en coma flotante y la API informa a ARCA importes que el cliente no mandó | Alta | facturación electrónica (revisión de la web) | CP-1907, CP-1908, CP-1912, CP-1941 | — | Corregido (29 nov) |
| DEF-283 | Una nota de crédito emitida desde su formulario no queda vinculada al comprobante ni tiene tope | Alta | facturación electrónica (revisión de la web) | CP-1910 a CP-1912 | — | Corregido (29 nov) |
| DEF-284 | Un reintento o un doble clic puede emitir dos comprobantes iguales | Alta | facturación electrónica (revisión de la web) | CP-1913 a CP-1916 | — | Corregido (29 nov) |
| DEF-285 | La API acepta tipos de comprobante que el emisor no puede emitir, recibos que guarda como factura B y fechas fuera del plazo de ARCA | Media | facturación electrónica (revisión de la web) | CP-1909 | — | Corregido (29 nov) |
| DEF-286 | «Desactivar» un emisor llama a una ruta que no existe y el error queda tragado; un emisor dado de baja no se puede volver a dar de alta | Alta | facturación electrónica (revisión de la web) | CP-1920 a CP-1923 | — | Corregido (29 nov) |
| DEF-287 | Verificar la delegación y sincronizar los puntos de venta tragan los errores, y un punto de venta no se puede dar de baja desde la pantalla | Media | facturación electrónica (revisión de la web) | CP-1924, CP-1925 | — | Corregido (29 nov) |
| DEF-288 | El ambiente del certificado (homologación o producción) no se puede elegir ni cambiar desde la web | Alta | facturación electrónica (revisión de la web) | CP-1926 a CP-1928 | — | Corregido (29 nov) |
| DEF-289 | «Renovar» el certificado solo recarga los datos y la subida no valida que la clave corresponda, que esté vigente ni que sea del emisor | Alta | facturación electrónica (revisión de la web) | CP-1929, CP-1930 | — | Corregido (29 nov) |
| DEF-290 | La bitácora de auditoría guarda la clave privada del certificado en el cuerpo del pedido | Alta | facturación electrónica (revisión de la web) | CP-1931 | — | Corregido (29 nov) |
| DEF-291 | El menú y las pantallas de facturación se muestran a roles a los que la API responde 403, y el certificado a quien no puede leerlo | Media | facturación electrónica (revisión de la web) | CP-1932, CP-1933 | — | Corregido (29 nov) |
| DEF-292 | El Libro IVA Ventas se genera pero no tiene pantalla ni descarga, no se puede regenerar y suma las notas de crédito | Alta | facturación electrónica (revisión de la web) | CP-1934 a CP-1936, CP-1938 | — | Corregido (29 nov) |
| DEF-293 | El aviso mensual del Libro IVA trae un enlace directo al almacenamiento, que responde 403 a propósito | Media | facturación electrónica (revisión de la web) | CP-1937 | — | Corregido (29 nov) |
| DEF-294 | Un error de red o un 500 se muestra como «no existe» en el detalle de un comprobante y en la nota de crédito | Media | facturación electrónica (revisión de la web) | CP-1939 | — | Corregido (29 nov) |
| DEF-295 | Un comprobante ya acreditado por completo sigue ofreciendo emitir otra nota de crédito | Baja | facturación electrónica (revisión de la web) | CP-1940 | — | Corregido (29 nov) |
| DEF-296 | El aviso de homologación solo lo ve el Admin y ninguna pantalla dice que la facturación está en modo simulado | Media | facturación electrónica (revisión de la web) | CP-1928 | — | Corregido (29 nov) |
| DEF-297 | La emisión llama a ARCA con una transacción abierta, no reserva el número ni compara la numeración, y un tiempo de espera o una falla al guardar después de autorizar deja un comprobante perdido o duplicado | Alta | facturación electrónica (segunda revisión) | CP-1953 a CP-1958, CP-1963, CP-1964 | — | Corregido (29 nov) |
| DEF-298 | La clave privada del certificado no se puede volver a leer, el comprobante no guarda su ambiente, su fecha ni los datos del emisor, el PDF sale por un servicio de terceros, el Libro IVA mezcla emisores y no convierte a pesos, y la nota de crédito no exige original ni respeta el tope bajo concurrencia | Alta | facturación electrónica (segunda revisión) | CP-1944 a CP-1952, CP-1959 a CP-1962, CP-1966 a CP-1969 | — | Corregido (29 nov) |
| DEF-299 | El servidor acepta IVA y letras mal calculados, el XML de WSFEv1 no respeta el orden del WSDL y faltan `CanMisMonExt` y el CUIT y la fecha del comprobante asociado | Media | facturación electrónica (segunda revisión) | CP-1943, CP-1965 | — | Corregido (29 nov) |
| DEF-400 | La respuesta de `FECompConsultar` se leía con expresiones sobre el texto: `FchVtoPago` se confundía con `FchVto` y una forma inesperada (página de mantenimiento, 500/501, SOAP Fault) se tomaba como «el número no existe» y liberaba números autorizados (N1, N3 y bajos) | Alta | facturación electrónica (tercera revisión) | CP-2300, CP-2301, CP-2302 | — | Corregido en local (29 nov) |
| DEF-401 | Un cobro, liquidación o cuota inexistente o ajena hacía fallar el guardado después de autorizar y dejaba la serie bloqueada (N2, N9) | Alta | facturación electrónica (tercera revisión) | CP-2303, CP-2305, CP-2330 | — | Corregido en local (29 nov) |
| DEF-402 | Los cambios de estado de un intento no controlaban el estado anterior, el plazo de abandono era corto y varias instancias conciliaban a la vez (N4) | Alta | facturación electrónica (tercera revisión) | CP-2303, CP-2304 | — | Corregido en local (29 nov) |
| DEF-403 | El desfase de numeración (`ARCA_DESYNC`) bloqueaba la serie sin salida y no había pantalla de emisiones sin resolver (N5, N10) | Alta | facturación electrónica (tercera revisión) | CP-2307, CP-2331, CP-2332, CP-2360 | — | Corregido en local (29 nov) |
| DEF-404 | La clave de idempotencia cambiaba con el día, ignoraba el ambiente y la web la conservaba tras un rechazo (N6) | Alta | facturación electrónica (tercera revisión) | CP-2306, CP-2340 | — | Corregido en local (29 nov) |
| DEF-405 | Simulado y real se mezclaban en listados, informes, tablero y facturación del locador, y se podía cambiar el ambiente con intentos sin resolver (N7) | Alta | facturación electrónica (tercera revisión) | CP-2308, CP-2320, CP-2321, CP-2333 | — | Corregido en local (29 nov) |
| DEF-406 | El ticket de acceso de WSAA vivía solo en memoria (N8) | Alta | facturación electrónica (tercera revisión) | CP-2322 | — | Corregido en local (29 nov) |
| DEF-407 | La migración rellenaba el ambiente sin documentar sus límites, no tenía reversión y los comprobantes externos llevaban un receptor inventado (N11) | Media | facturación electrónica (tercera revisión) | verificaciones 33 y 34 del ensayo | — | Corregido en local (29 nov) |
| DEF-408 | La nota parcial de la web se rechazaba en el servidor, el esquema lanzaba con texto no numérico y aceptaba bases negativas, alícuotas repetidas y `cbtesAsoc` en una factura; en la factura B los renglones no sumaban el total y el Libro redondeaba por separado (N12, N13, N14) | Media | facturación electrónica (tercera revisión) | CP-2310, CP-2311, CP-2350, CP-2351 | — | Corregido en local (29 nov) |
| DEF-409 | La documentación afirmaba que un comprobante «no puede perderse» y marcaba en verde casos sin CI; la emisión real no tenía candado (N15) | Media | facturación electrónica (tercera revisión) | esta lista y CP-2320 | — | Corregido en local (29 nov) |
| DEF-440 | Un intento simulado sin resolver trababa el paso a homologación y a producción, y el candado de producción solo controlaba escrituras (M1, M4) | Alta | facturación electrónica (cuarta revisión) | CP-2522, CP-2524 | — | Corregido en local (29 nov) |
| DEF-441 | Un intento propio podía registrarse como externo por una ventana de cien intentos, y la misma clave con otro importe devolvía el comprobante anterior (M2, M3) | Alta | facturación electrónica (cuarta revisión) | CP-2523, CP-2525 | — | Corregido en local (29 nov) |
| DEF-442 | Los comprobantes externos se imprimían y acreditaban como propios y contaban en el panel (M5, B12) | Media | facturación electrónica (cuarta revisión) | CP-2526, CP-2565 | — | Corregido en local (29 nov) |
| DEF-443 | Un autorizado sin guardar frenaba la serie sin salida y avisaba cada cinco minutos; una fecha anterior a la última dejaba la serie esperando (D1, M6) | Alta | facturación electrónica (cuarta revisión) | CP-2527, CP-2528 | — | Corregido en local (29 nov) |
| DEF-444 | La sincronización no tomaba el candado de la serie, no guardaba las alícuotas y recorría todo en un pedido (M7) | Media | facturación electrónica (cuarta revisión) | CP-2529, CP-2543 | — | Corregido en local (29 nov) |
| DEF-445 | La última nota parcial a veces no entraba por el tope de una alícuota, y la factura B no informaba el IVA contenido (M9, M10) | Media | facturación electrónica (cuarta revisión) | CP-2521, CP-2531, CP-2566 | — | Corregido en local (29 nov) |
| DEF-446 | Un 602 con otros errores, DOCTYPE y entidades, y un aprobado con errores adjuntos se interpretaban como «no existe» o rechazo (B5, B6, B7) | Media | facturación electrónica (cuarta revisión) | CP-2520 | — | Corregido en local (29 nov) |
| DEF-447 | El arrendamiento lo liberaba quien no lo tenía, el CAE no se condicionaba al número, los errores previos al envío dejaban el intento indeterminado y el margen podía ser 0 (B8, B9, B10, B11) | Media | facturación electrónica (cuarta revisión) | CP-2532, CP-2533 | — | Corregido en local (29 nov) |
| DEF-448 | La web cambiaba la clave sin avisar tras un resultado desconocido (B13) | Baja | facturación electrónica (cuarta revisión) | CP-2564 | — | Corregido en local (29 nov) |
| DEF-449 | Las carreras del intento solo se probaban con Promise.all en memoria y la reversión dejaba externos como propios (pruebas y reversión) | Media | facturación electrónica (cuarta revisión) | CP-2540 a CP-2543 | — | Corregido en local (29 nov) |
| DEF-470 | El tope de la nota de crédito sumaba una tolerancia de un centavo por nota y permitía acreditar de más una alícuota compensándola con otra | Alta | facturación electrónica (quinta revisión) | CP-2567, CP-2568 | — | Corregido en local (29 nov) |
| DEF-471 | Una llamada a ARCA o a WSAA sin respuesta, o un candado de la base, podían dejar una serie esperando sin plazo total | Alta | facturación electrónica (quinta revisión) | CP-2641 | — | Corregido en local (29 nov) |
| DEF-472 | La fecha del comprobante no consideraba los comprobantes autorizados sin guardar | Baja | facturación electrónica (quinta revisión) | CP-2640 | — | Corregido en local (29 nov) |
| DEF-473 | La carrera de dos pedidos de la misma serie no se probaba por HTTP con la cola en memoria activa | Media | facturación electrónica (quinta revisión) | CP-2644 | — | Corregido en local (29 nov) |
| DEF-474 | Las pruebas de carrera con barreras podían dejar pedidos colgados si una aserción fallaba antes de soltar la barrera | Baja | facturación electrónica (quinta revisión) | CP-2540 a CP-2544 | — | Corregido en local (29 nov) |
| DEF-300 | La ficha del contrato lee los ajustes con campos que la API no devuelve: historial vacío, «Aplicar ajuste» que no aparece y fechas en blanco | Alta | — | CP-1970, CP-1985, CP-1989 | — | Corregido (29 nov) |
| DEF-301 | Un contrato no se puede corregir después de creado, ni siquiera en Borrador | Alta | — | CP-1971 a CP-1979, CP-1997 a CP-2007 | — | Corregido (29 nov) |
| DEF-302 | Asistente de alta: la propiedad queda «seleccionada» al volver a escribir, respuestas fuera de orden, un error de red se lee como «sin resultados», tope de cinco y se pierde lo cargado al salir | Media | — | CP-1990 a CP-1994 | — | Corregido (29 nov) |
| DEF-303 | Asistente: la venta deja seguir sin partes y el alta devuelve un 400 genérico; garantías sin tipo se descartan en silencio e importes con tres decimales fallan sin explicación | Media | — | CP-1995, CP-1996 | — | Corregido (29 nov) |
| DEF-304 | Pestaña Ajustes: error «prohibido» para Ventas y un contrato no activo se muestra como «sin configuración de ajuste» | Media | — | CP-1986 a CP-1988 | — | Corregido (29 nov) |
| DEF-305 | El reporte programado «Estado de cuenta del locador» nunca se envía, los fallos son invisibles y el cronograma avanza aunque el correo falle | Alta | — | CP-1982 a CP-1984, CP-2023 a CP-2026 | — | Corregido (29 nov) |
| DEF-306 | Los reportes suman importes de monedas distintas y los rotulan todos con «$» | Alta | — | CP-2011 | — | Corregido (29 nov) |
| DEF-307 | Selectores con tope fijo de cien dejan locadores, propiedades y contratos inalcanzables en los reportes | Media | — | CP-2012, CP-1489 | — | Corregido (29 nov) |
| DEF-308 | El resumen de cierre puede decir «contrato abierto» tras rescindir por una caché de cinco minutos | Media | — | CP-1980 | — | Corregido (29 nov) |
| DEF-309 | La ficha del contrato muestra un error de carga como «error» sin reintento y se vacía por completo tras cada acción | Media | — | CP-2004, CP-2008, CP-2009 | — | Corregido (29 nov) |
| DEF-310 | Notificaciones: tope de cincuenta, contador parcial, campana sin contador y varios tipos sin enlace | Media | — | CP-2016 a CP-2018, CP-2027 | — | Corregido (29 nov) |
| DEF-311 | Panel: los números no coinciden con la pantalla a la que enlazan y las agendas cuentan hasta cinco | Media | — | CP-2019, CP-2020, CP-2035 | — | Corregido (29 nov) |
| DEF-312 | Las descargas de reportes usan los filtros del formulario y no los del reporte que se ve; «Limpiar» deja el reporte anterior | Media | — | CP-2013 a CP-2015 | — | Corregido (29 nov) |
| DEF-313 | El aviso de error de la comisión del contrato aparece en cada contrato sin comisión | Media | — | CP-2010 | — | Corregido (29 nov) |
| DEF-314 | La fecha de hoy de las reglas del contrato se calcula en UTC: de 21:00 a 24:00 propone el día siguiente | Baja | — | CP-2028 | — | Corregido (29 nov) |
| DEF-315 | Etiquetas de gráficos, reportes y descargas en castellano en la interfaz en inglés | Baja | — | CP-2013, CP-2022 | — | Corregido (29 nov) |
| DEF-316 | El panel enlaza a pantallas prohibidas para el rol | Baja | — | CP-2021 | — | Corregido (29 nov) |
| DEF-317 | Los acuerdos del contrato (convenios) no tienen pantalla: no se pueden cargar, corregir ni quitar | Media | — | CP-2030 a CP-2034 | — | Corregido (29 nov) |
| DEF-318 | La carga masiva de índices no es todo o nada aunque la pantalla lo promete | Baja | — | CP-2029 | — | Corregido (29 nov) |
| DEF-319 | La edición de un contrato corre sin bloqueo: dos ediciones, o una edición y la activación a la vez, dejan piezas desincronizadas | Alta | — | CP-2039, CP-2040 | — | Corregido (29 nov) |
| DEF-320 | Un contrato Rescindido o Archivado se podía editar y se le rehacía el cronograma | Media | — | CP-2041, CP-2064 | — | Corregido (29 nov) |
| DEF-321 | El fin pactado de un contrato en curso se podía adelantar por debajo de lo ya liquidado | Media | — | CP-2042, CP-2043 | — | Corregido (29 nov) |
| DEF-322 | Cambiar la propiedad, la moneda o el inicio de un borrador dejaba piezas derivadas inconsistentes | Media | — | CP-2036, CP-2037, CP-2038, CP-2051 | — | Corregido (29 nov) |
| DEF-323 | La modalidad de ajuste de un contrato en curso cambiaba por PATCH, sin convenio, y el porcentaje obligatorio solo lo exigía la pantalla | Media | — | CP-2046, CP-2047, CP-2005 | — | Corregido (29 nov) |
| DEF-324 | La edición del contrato no dejaba el antes y el después en la auditoría | Baja | — | CP-2044 | — | Corregido (29 nov) |
| DEF-325 | La importación por lotes cambiaba alquiler, moneda, propiedad o inquilinos de contratos en curso | Media | — | CP-2062 | — | Corregido (29 nov) |
| DEF-326 | Los envíos programados con el envío frenado por el ambiente se reintentaban a diario, guardaban correos en el error y el alta no validaba al locador | Media | — | CP-2054, CP-2055 | — | Corregido (29 nov) |
| DEF-327 | «Facturado» se sumaba en la moneda del pago y el panel sumaba monedas distintas | Media | — | CP-2052, CP-2059, CP-2063 | — | Corregido (29 nov) |
| DEF-328 | Un listado filtrado mostraba la respuesta tardía sin filtro, y «Cargar más» de avisos se salteaba avisos | Media | — | CP-2053, CP-2056, CP-2057, CP-2058 | — | Corregido (29 nov) |
| DEF-329 | Detalles de la revisión: borrador del asistente, garante del período, tope de carga masiva y textos | Baja | — | CP-2048, CP-2049, CP-2050, CP-2060, CP-2061, CP-2065, CP-2066, CP-2067 | — | Corregido (29 nov) |
| DEF-410 | El PATCH del contrato cambiaba el estado y saltaba `terminate`: Ventas rescindía y Renovado se fijaba sin renovación | Alta | — | CP-2701, CP-2352 | — | Corregido (29 nov) |
| DEF-411 | La prórroga de palabra se cargaba por PATCH, sin los controles de su acción | Alta | — | CP-2353, CP-2354 | — | Corregido (29 nov) |
| DEF-412 | El importador saltaba la tabla de campos por estado y la máquina de estados | Media | — | CP-2370 | — | Corregido (29 nov) |
| DEF-413 | Convenios, prórroga, renovación, depósito, ajustes y locadores escribían sin bloqueo ni control de estado, con riesgo de interbloqueo | Alta | — | CP-2356 a CP-2359, CP-2702 a CP-2704 y CP-2363 | — | Corregido (29 nov) |
| DEF-414 | Acortar el fin dejaba liquidaciones en borrador, seguimientos de devolución y avisos de vencimiento sin acompañar | Media | — | CP-2364, CP-2365, CP-2366, CP-2374 | — | Corregido (29 nov) |
| DEF-415 | Moneda, honorarios y reglas de cargos del borrador quedaban incoherentes | Media | — | CP-2367, CP-2368, CP-2369 | — | Corregido (29 nov) |
| DEF-416 | El PATCH escribía todo lo recibido y la prueba de exhaustividad no exigía comprobador de cambio | Media | — | CP-2064, CP-2700 | — | Corregido (29 nov) |
| DEF-417 | Rentabilidad, flujo de caja, valor de la cartera, comisión fija e importes fiscales del panel sumaban monedas; los avisos mostraban respuestas tardías | Media | — | CP-2371, CP-2372, CP-2373, CP-2376, CP-2063 | — | Corregido (29 nov) |
| DEF-418 | Envíos programados sin correo configurado se regeneraban a diario, y los viejos mostraban correos | Baja | — | CP-2375, CP-2355 | — | Corregido (29 nov) |
| DEF-419 | Los casos de la primera corrección describían más de lo que sus pruebas fijaban y no había evidencia de corrida | Baja | — | CP-2039, CP-2040, CP-2042, CP-2068 | — | Corregido (29 nov) |
| DEF-450 | Con el plazo cumplido no había forma de registrar la entrega: el flujo de «fin real» que promete el manual no tenía camino | Media | — | CP-2570 a CP-2572, CP-2588 a CP-2590 | — | Corregido (29 nov) |
| DEF-451 | El PATCH del contrato nunca respondía `CONTRACT_BUSY`: el código que lo arma no se ejecutaba | Media | — | CP-2573 | — | Corregido (29 nov) |
| DEF-452 | El importador rescindía y vencía contratos por atajo, sin los efectos del cierre | Media | — | CP-2574, CP-2575 | — | Corregido (29 nov) |
| DEF-453 | Reglas de cargos, honorarios, cargos, comisión, liquidaciones y seguimientos escribían sin el bloqueo del contrato | Media | — | CP-2579 a CP-2587 | — | Corregido (29 nov) |
| DEF-454 | Aplicar un ajuste y corregir un provisorio no releían el estado después del bloqueo | Media | — | CP-2577, CP-2578 | — | Corregido (29 nov) |
| DEF-455 | Un ajuste provisorio guardado se podía duplicar con una entrada oficial del lote | Baja | — | CP-2576 | — | Corregido (29 nov) |
| DEF-456 | Detalles de la tercera revisión | Baja | — | CP-2587, CP-2005, CP-2068 | — | Corregido (29 nov) |
| DEF-475 | El prorrateo del último mes solo funcionaba si ese mes no tenía liquidación | Alta | — | CP-2662, CP-2663 | — | Corregido (29 nov) |
| DEF-476 | Una entrega cargada por error no se podía corregir | Alta | — | CP-2664 | — | Corregido (29 nov) |
| DEF-477 | El portal dejaba de mostrar el contrato y sus liquidaciones al cerrarse | Media | — | CP-2661 | — | Corregido (29 nov) |
| DEF-478 | Deshacer la prórroga de un contrato que ella había reactivado lo dejaba incoherente | Media | — | CP-2665 | — | Corregido (29 nov) |
| DEF-479 | Los Vencidos importados entraban cerrados y salían de Vencimientos | Media | — | CP-2667, CP-2575 | — | Corregido (29 nov) |
| DEF-480 | El egreso, el cargo de una reparación y el proceso de seguimientos escribían sin el bloqueo del contrato | Media | — | CP-2668, CP-2669, CP-2670, CP-2671, CP-2672, CP-2676 | — | Corregido (29 nov) |
| DEF-481 | El panel y la lista de tickets abiertos no coincidían en la documentación ni en el enlace | Baja | — | CP-2675 | — | Corregido (29 nov) |
| DEF-482 | Detalles de la cuarta revisión | Baja | — | CP-2660, CP-2673, CP-2674, CP-2666 | — | Corregido (29 nov) |
| DEF-483 | El estado de cuenta del locador y el resumen de comisiones contaban un cobro anulado | Media | — | CP-2680 | — | Corregido (29 nov) |
| DEF-484 | Deshacer la entrega tomaba la propiedad con FOR SHARE antes de ocuparla con FOR UPDATE | Baja | — | CP-2690, CP-2691 | — | Corregido (29 nov) |
| DEF-426 | Tras un ajuste, un borrador con un renglón de alquiler cargado a mano no se regenera y puede emitirse con un total incorrecto | Alta | — | CP-1629, CP-1780 a CP-1785, CP-1787 a CP-1799 | — | Corregido (29 nov) |
| DEF-427 | «Guardando...» de la ficha de interesado está escrito en el código y no sale en inglés | Baja | — | CP-1786 | — | Corregido (29 nov) |
| DEF-428 | La tabla de suites de integración de `pruebas.md` omite cuatro suites y la cuenta de archivos quedó vieja | Baja | — | — | — | Corregido (29 nov) |
| DEF-429 | El manual de usuario, el guion de la demo, la API y la privacidad describen pantallas anteriores y usan términos descartados del glosario | Media | — | — | — | Corregido (29 nov) |
| DEF-485 | Un ajuste que se aplica mientras se aprueba un borrador ya recalculado deja además el cargo de la diferencia: el ajuste se cobra dos veces | Media | — | CP-1795 | — | Corregido (29 nov) |
| DEF-420 | La corrección de un ajuste provisorio cobra la diferencia dos veces o la pierde según el orden de las acciones | Alta | — | CP-2400, CP-2401, CP-2407 | — | Corregido (29 nov) |
| DEF-421 | Un ajuste retroactivo cargado a mano en el centro de carga queda fuera de la comparación del alquiler | Alta | — | CP-2402 | — | Corregido (29 nov) |
| DEF-422 | Editar un renglón de otro módulo cambia el total sin pasar por la comparación del alquiler | Alta | — | CP-2403 | — | Corregido (29 nov) |
| DEF-423 | Un borrador que falla al recalcularse corta el recálculo de los demás y el cobro de la diferencia de lo emitido | Media | — | CP-2404 | — | Corregido (29 nov) |
| DEF-424 | El aviso de una aprobada que no coincide pide volver a generarla, y eso no se puede | Baja | — | CP-2405 | — | Corregido (29 nov) |
| DEF-425 | El mantenimiento no informa las Vencidas que no coinciden ni los ajustes retroactivos cargados a mano | Baja | — | CP-2406 | — | Corregido (29 nov) |
| DEF-486 | Con una bonificación porcentual, la corrección de un provisorio cobra también la parte bonificada de la diferencia | Media | — | CP-2408 | — | Corregido (29 nov) |
| DEF-487 | Al desplegar, las correcciones de provisorios ya cobradas con el mecanismo anterior y los cargos tardíos viejos se vuelven a cobrar | Alta | — | CP-2733, CP-2734 | — | Corregido (29 nov) |
| DEF-488 | La cuenta de la corrección no tiene fin: cobra como corrección cualquier diferencia de meses que el provisorio ya no cubre | Alta | — | CP-2720, CP-2721, CP-2740 | — | Corregido (29 nov) |
| DEF-489 | Una bonificación o un importe que Admin o Gerente confirmó se revierte al mes siguiente | Media | — | CP-2722, CP-2727, CP-2728, CP-2737 | — | Corregido (29 nov) |
| DEF-490 | Sin cobro retroactivo de lo emitido, la corrección cobra igual lo anterior a la aplicación | Media | — | CP-2723, CP-2724 | — | Corregido (29 nov) |
| DEF-491 | Un cargo de diferencia cancelado se vuelve a cobrar, y uno cobrado por adelantado se cobra dos veces | Media | — | CP-2725 | — | Corregido (29 nov) |
| DEF-492 | Dos generaciones simultáneas cobran la misma diferencia, y un saldo se cruza con el cobro | Media | — | CP-2731, CP-2732 | — | Corregido (29 nov) |
| DEF-493 | Una diferencia pendiente sin próxima liquidación queda en silencio | Media | — | CP-2729, CP-2739 | — | Corregido (29 nov) |
| DEF-494 | Bajas de la quinta revisión: crédito por el centro de carga sin control, informe incompleto y documentación del sello anterior | Baja | — | CP-2726, CP-2730, CP-2735, CP-2736, CP-2738 | — | Corregido (29 nov) |
| DEF-505 | El egreso vuelve a dejar pendiente una diferencia ya cobrada | Alta | — | CP-2741 | — | Corregido (29 nov) |
| DEF-506 | Una corrección vieja en un borrador se pierde si el borrador se borra o se vuelve a generar | Media | — | CP-2744, CP-2753 | — | Corregido (29 nov) |
| DEF-507 | Un ajuste aplicado tarde corta el tramo y el resultado depende del orden | Media | — | CP-2743, CP-2751 | — | Corregido (29 nov) |
| DEF-508 | La casilla de cobrar la diferencia toma todo lo que tiene el borrador, con el signo cambiado | Media | — | CP-2742, CP-2751 | — | Corregido (29 nov) |
| DEF-509 | Las liquidaciones aprobadas antes del cambio toman como base lo emitido, editado a mano | Media | — | CP-2745 | — | Corregido (29 nov) |
| DEF-510 | Liquidaciones salda un mes sin motivo anulando el cargo de su diferencia, y no se puede deshacer | Media | — | CP-2746 | — | Corregido (29 nov) |
| DEF-511 | El relleno de la migración adivina meses de los cargos viejos, no corta en el ajuste siguiente y aborta con un mes inválido | Baja | — | CP-2753 | — | Reemplazado por DEF-515 (29 nov) |
| DEF-512 | Un convenio del mismo mes que el provisorio no corta el tramo, y la prueba del mantenimiento no es la de la generación | Baja | — | CP-2747, CP-2751 | — | Corregido (29 nov) |
| DEF-513 | El motivo de un crédito se pierde al editar, y una aprobada antes del cambio sin retroactivo cobra al enviarse | Baja | — | CP-2748, CP-2749 | — | Corregido (29 nov) |
| DEF-514 | El cargo tardío de un ajuste cambia con un convenio retroactivo cargado después | Baja | — | CP-2750, CP-2751 | — | Corregido (29 nov) |
| DEF-515 | Los meses aprobados antes del cambio se corrigen solos con una base supuesta, y el relleno de la migración deduce meses leyendo descripciones | Alta | — | CP-2800, CP-2803, CP-2807, CP-2808, CP-2745, CP-2751 | — | Corregido (29 nov) |
| DEF-516 | Sin retroactivo, un provisorio aplicado después de aprobar un mes entra en lo que le corresponde o lo saca de su tramo | Media | — | CP-2801, CP-2806, CP-2751 | — | Corregido (29 nov) |
| DEF-517 | Un mes puede tener dos saldos vigentes, y anular un cargo de diferencia no toma el bloqueo del contrato | Media | — | CP-2802, CP-2751 | — | Corregido (29 nov) |
| DEF-518 | Deshacer el saldo de un cargo de diferencia anulado no lo vuelve a cobrar, y fuera de un tramo no se ve para deshacerlo | Media | — | CP-2802, CP-2805, CP-2746 | — | Corregido (29 nov) |
| DEF-519 | La prueba del mantenimiento ensaya un solo ajuste vencido y lista contratos inactivos | Baja | — | CP-2804, CP-2747 | — | Corregido (29 nov) |
| DEF-520 | La sugerencia de un mes a revisar no descuenta lo cobrado por el mecanismo anterior y la pantalla la pone ya cargada | Media | — | CP-2800, CP-2803, CP-2810, CP-2815, CP-2816 | — | Corregido (29 nov) |
| DEF-521 | La prueba del mantenimiento no lista la última liquidación de un contrato que termina ni saltea como la generación un ajuste sin índices | Baja | — | CP-2809, CP-2811 | — | Corregido (29 nov) |
| DEF-522 | Un cargo de diferencia creado o reactivado después del egreso queda sin dónde cobrarse, sin aviso de meses a revisar y con la lista abierta a cualquiera | Baja | — | CP-2812, CP-2813, CP-2814, CP-2821 | — | Corregido (29 nov) |
| DEF-540 | El mes de la entrega, emitido por el mes entero, se mide contra el mes prorrateado y propone un crédito por los días no ocupados | Media | — | CP-2817, CP-2818, CP-2819, CP-2820 | — | Corregido (29 nov) |
| DEF-565 | Lo eliminado no se puede restaurar: una persona, propiedad, interesado o proveedor eliminado por error hay que cargarlo otra vez | Alta | — | CP-3090, CP-3095, CP-3097, CP-3100 | — | Corregido (30 nov) |
| DEF-566 | Restaurar una persona sin más devolvería lo que no cayó con ella o dejaría afuera lo que sí | Media | — | CP-3091, CP-3092 | — | Corregido (30 nov) |
| DEF-567 | Una propiedad publicada volvería al micrositio al restaurarla | Media | — | CP-3098 | — | Corregido (30 nov) |
| DEF-568 | El alta con el DNI de una persona eliminada carga un duplicado | Media | — | CP-3101 | — | Corregido (30 nov) |
| DEF-569 | Restaurar una persona cuyo CUIT o DNI ya usa otra viva dejaría dos fichas activas de la misma persona | Media | — | CP-3094, CP-3102 | — | Corregido (30 nov) |
| DEF-570 | La web no ofrece restaurar: los listados no tienen vista de eliminados y el alta que choca con una eliminada solo muestra un error | Media | — | CP-3105, CP-3106, CP-3108, CP-3109 | — | Corregido (30 nov) |
| DEF-571 | La ficha de una persona unida no dice con quién se unió | Baja | — | CP-3093, CP-3106, CP-3110 | — | Corregido (30 nov) |
| DEF-572 | La marca «(eliminado)» de los históricos no lleva a la ficha | Baja | — | CP-3107 | — | Corregido (30 nov) |
| DEF-573 | Restaurar se bloquea por un DNI repetido o de relleno, y el aviso propone unir a una eliminada | Media | — | CP-3094, CP-3127 | — | Corregido (30 nov) |
| DEF-574 | Carreras de la restauración: dos fichas eliminadas con el mismo CUIT, un interesado movido por una unión y la entrega sobre una propiedad eliminada | Media | — | CP-3102, CP-3117, CP-3124 | — | Corregido (30 nov) |
| DEF-646 | Eliminar una plantilla de contrato, una plantilla de correo o un envío programado los borra en duro: no queda ni la fila ni quién lo hizo | Media | — | CP-3580, CP-3583, CP-3584, CP-3585 | — | Corregido (30 nov) |
| DEF-647 | Las confirmaciones de eliminar una plantilla no dicen qué deja de pasar, y la de correo pregunta «¿Estás seguro…?» | Baja | — | CP-3581, CP-3583 | — | Corregido (30 nov) |
| DEF-648 | Eliminar una etapa o un embudo los borra en duro: no queda ni la fila ni quién lo hizo | Media | — | CP-3588, CP-3590, CP-3593 | — | Corregido (30 nov) |
| DEF-649 | Un embudo con un interesado eliminado no se puede eliminar nunca | Baja | — | CP-3590, CP-1597 | — | Corregido (30 nov) |
| DEF-650 | Eliminar un índice cargado a mano lo borra en duro: no queda quién eliminó el valor que movía los ajustes | Media | RF-14 | CP-3599, CP-3601, CP-3602 | — | Corregido (30 nov) |
| DEF-651 | Eliminar un punto de venta o el certificado ARCA los borra en duro (el certificado, con su registro de accesos), y la baja de un emisor no guarda quién ni cuándo | Media | facturación | CP-3605, CP-3607, CP-3608, CP-3609 | — | Corregido (30 nov) |
| DEF-652 | Restaurar una persona o un proveedor revive a sus interesados dentro de un embudo eliminado | Media | — | CP-3613, CP-3614 | — | Corregido (30 nov) |
| DEF-653 | «Dar de baja» un servicio o una categoría y eliminarlos son lo mismo: no hay forma de eliminar, ni de saber quién y cuándo | Media | — | CP-3617, CP-3618, CP-3619 | — | Corregido (1 dic) |
| DEF-700 | Quitar un titular de una propiedad borra la fila: no queda quién lo quitó ni cuándo | Media | — | CP-3846, CP-3848, CP-3850 | — | Corregido (1 dic) |
| DEF-701 | Eliminar una tasación borra la fila, y su baja se audita sobre la propiedad y no sobre la tasación | Media | — | CP-3845, CP-3850, CP-3851, CP-3854 | — | Corregido (1 dic) |
| DEF-702 | El importador de propiedades reemplaza el conjunto de titulares borrándolo, sin dejar rastro del lote | Media | — | CP-3847, CP-3853 | — | Corregido (1 dic) |
| DEF-654 | Eliminar un punto de venta impide anular o acreditar lo emitido con él, y su reintento | Alta | facturación | CP-3623, CP-3624, CP-3625 | — | Corregido (1 dic) |
| DEF-665 | Quitar una cuenta bancaria, revocar un poder o quitar un rol los borra en duro (también los repetidos de una unión de personas): no queda la fila ni quién y cuándo | Media | — | CP-3700, CP-3703, CP-3704, CP-3707, CP-3708 | — | Corregido (1 dic) |
| DEF-666 | Quitar la cuenta de cobro de un locador de un contrato abierto la dejaba al locador sin cuenta, sin aviso (la clave foránea la ponía en nulo) | Alta | — | CP-3701 | — | Corregido (1 dic) |
| DEF-696 | La cuenta quitada de un locador ya terminado trababa la edición de los locadores del contrato abierto (el editor mostraba «Sin cuenta» y el PUT y el PATCH daban 400) | Alta | — | CP-3825, CP-3826 | — | Corregido (1 dic) |
| DEF-697 | Una prórroga de palabra, una renovación o deshacer la entrega reabrían un contrato con un locador vigente cobrando en una cuenta quitada | Alta | — | CP-3827, CP-3828, CP-3832 | — | Corregido (1 dic) |
| DEF-698 | Quitar una cuenta y asignarla a un locador (o repuntarla en una unión de personas) a la vez podía dejar un contrato abierto con una cuenta quitada | Media | — | CP-3833, CP-3834, CP-3835 | — | Corregido (1 dic) |
| DEF-699 | La cuenta quitada seguía marcada predeterminada, la vista previa de la unión contaba las quitadas y `ensureRole` escribía en cada alta | Baja | — | CP-3829, CP-3830, CP-3835 | — | Corregido (1 dic) |
| DEF-725 | Generar liquidaciones era secuencial por contrato (27 s para 110 contratos en la prueba de estrés) | Alta | — | CP-4090, CP-4091, CP-4098 | — | Corregido con residuo (2 dic) |
| DEF-726 | Registrar un cobro serializaba por inmobiliaria y respondía 500 bajo carga | Alta | — | CP-4092 a CP-4102 | — | Corregido (1 dic) |
| DEF-727 | No hay protección contra la saturación: los pedidos cuelgan 30 s y el rendimiento cae | Alta | RNF de desempeño | CP-4110 a CP-4122 | — | Corregido (1 dic) |
| DEF-802 | Los tokens de renovación del personal y del portal se guardaban en claro: una copia de la base abría sesiones | Alta | seguridad | CP-4554, CP-4555, CP-4565, CP-4567 | — | Corregido (2 dic) |
| DEF-803 | La sesión del portal vivía en `localStorage` y en una cookie sin `HttpOnly`: un XSS en el portal se llevaba la sesión | Alta | seguridad | CP-4550, CP-4561, CP-4563, CP-4564 | — | Corregido (2 dic) |
| DEF-804 | La gracia de la renovación del portal se medía desde otro token, no tenía tope y una escritura con cookie sin `Origin` ni `Sec-Fetch-Site` pasaba | Baja | seguridad | CP-4557, CP-4569 | — | Corregido (2 dic) |
| DEF-728 | El inicio de sesión se encola en el grupo de 4 hilos de libuv | Media | RNF de desempeño | CP-4124 | — | Corregido con residuo (2 dic) |
| DEF-805 | Una revisión del acceso al portal que se reabría dentro de las 24 horas no avisaba al equipo (el corte de duplicados de las notificaciones la descartaba) | Media | Acceso al portal (revisión tras el contrato) | CP-4586 | — | Corregido (2 dic) |
| DEF-806 | El cambio de correo del Admin con el enlace devuelto y la unión de personas dejaban cuentas verificadas con una dirección que nadie probó | Alta | Verificación de correo | CP-4580, CP-4584 | — | Corregido (2 dic) |
| DEF-807 | El registro público activaba cuentas con un correo sin probar y reservaba la dirección sin límite; el reenvío rotaba el enlace antes de reservar el cupo; «Quitar acceso» no era atómico; la migración daba por verificadas cuentas dadas de baja | Media | Verificación de correo | CP-4572, CP-4575, CP-4576, CP-4587, CP-4589 | — | Corregido (2 dic) |
| DEF-816 | La migración de archivos dejaba sin migrar ni informar filas (dueño eliminado, claves antiguas con otra extensión o mayúsculas, copia pública fallida) y la miniatura de un documento de persona quedaba en claro | Media | seguridad | CP-4682, CP-4686, CP-4688, CP-4689 | — | Corregido (2 dic) |
| DEF-817 | El borrado de los originales en claro podía quitar el objeto que otra fila todavía usaba, no tenía confirmación ni edad mínima, escribía en el seco y registraba el `Purge` después de borrar | Media | seguridad | CP-4689, CP-4690, CP-4692 | — | Corregido (2 dic) |
| DEF-818 | La lectura del bucket anterior cargaba el objeto entero, `--base` no distinguía dos bases con el mismo nombre y `ops:decrypt-file` escribía en cualquier ruta | Baja | seguridad | CP-4683, CP-4694 | — | Corregido (2 dic) |
| DEF-676 | Entre las 0 y las 3 UTC del día 1 la serie de ocupación y la de morosidad del panel ya muestran el mes siguiente | Baja | — | CP-3760, CP-3761, CP-3762, CP-3766, CP-3015 | — | Corregido (1 dic) |
| DEF-677 | Sin fecha, las reglas vigentes de un contrato se leen al instante UTC: de noche un convenio desde mañana ya figura vigente | Baja | — | CP-3763, CP-3764, CP-396 | — | Corregido (1 dic) |
| DEF-678 | Tres pruebas e2e dependían de la fecha y de la hora del día y dejaron en rojo el pipeline de `main` el 1 de diciembre | Media | — | CP-396 | — | Corregido (1 dic) |
| DEF-708 | Eliminar un borrador de liquidación lo borra en duro con sus renglones: no queda el borrador, solo la auditoría | Media | RF-14 | CP-3885, CP-3886, CP-3889, CP-3892, CP-3893 | — | Corregido (1 dic) |
| DEF-709 | Con la eliminación lógica, el único completo de contrato y período dejaría el mes ocupado por el borrador eliminado y no se podría generar | Alta | RF-14 | CP-3887, CP-3888, CP-3896 | — | Corregido (1 dic) |
| DEF-710 | Los renglones de un borrador eliminado seguirían contando en las diferencias de alquiler y en el mantenimiento | Alta | RF-14 | CP-3897 | — | Corregido (1 dic) |
| DEF-679 | Un reporte programado creado entre las 21 y las 24 de Buenos Aires saltea un día, una semana o un mes | Baja | — | CP-3765 | — | Corregido (1 dic) |
| DEF-730 | Un PDF chico que se descomprime a miles de MB agota la memoria de la API al leer una boleta | Alta | — | CP-3995, CP-3996, CP-3997, CP-3998, CP-3999 | — | Corregido (1 dic) |
| DEF-705 | Dos reglas distintas normalizan el DNI y el CBU: la calidad de datos y el alta no coinciden | Baja | — | CP-3874, CP-3876, CP-3878 | — | Corregido (1 dic) |
| DEF-706 | El sellado de la auditoría tomaba por ya sellado cualquier `{"$sealed": …}` de la entrada: texto en claro, o un documento entero ilegible | Media | — | CP-3920, CP-3923 | — | Corregido (1 dic) |
| DEF-707 | La normalización del DNI se eludía con guiones, prefijo `DNI` o dígitos de ancho completo | Media | — | CP-3924 | — | Corregido (1 dic) |
| DEF-760 | Con la política por defecto cualquier rol del personal leía el DNI y el CUIT de todas las personas | Media | — | CP-4300, CP-4302, CP-4305, CP-4306, CP-3130 | — | Corregido (1 dic) |
| DEF-761 | La regla 22 ignoraba el DNI o CUIT igual al guardado y rechazaba el distinto: quien no lee documentos podía adivinar el oculto | Media | — | CP-4313, CP-4309, CP-3130 | — | Corregido (1 dic) |
| DEF-762 | `GET /persons/:id/invoicing-settings` entregaba el CUIT de cualquier persona a Liquidaciones y a Lectura | Alta | — | CP-4314 | — | Corregido (1 dic) |
| DEF-763 | Las cuentas bancarias de las personas las leían todos los roles por defecto | Media | — | CP-258, CP-4315, CP-4316 | — | Corregido (1 dic) |
| DEF-764 | Un rol que no lee las cuentas podía agregarlas, cambiarlas o quitarlas sin verlas | Media | — | CP-4315, CP-4319 | — | Corregido (1 dic) |
| DEF-738 | Sin la clave maestra de datos, toda alta o edición de identidad fallaba con 503 aunque el texto en claro igual se escribe y se lee, y la API no reintentaba la verificación | Media | — | CP-4067, CP-4068 | — | Corregido (1 dic) |
| DEF-739 | El disparador de transición decidía todo o nada: un cambio parcial dejaba el cifrado de una columna describiendo el valor viejo, sin pendiente | Media | — | CP-4069 | — | Corregido (1 dic) |
| DEF-740 | Una edición parcial de la identidad leía la ficha fuera de la transacción y podía pisar un CUIT o un DNI corregido al mismo tiempo | Baja | — | CP-4145 | — | Corregido (1 dic) |
| DEF-741 | `/api/health`, público, informaba cuántas personas y cuentas tiene toda la plataforma pendientes de cifrar | Baja | — | CP-4148 | — | Corregido (1 dic) |
| DEF-766 | Los topes de invitaciones por correo se multiplicaban con el registro público y se podían superar en paralelo | Alta | — | CP-4141, CP-4142, CP-4143, CP-4144 | — | Corregido (1 dic) |

| DEF-776 | Las fotos de propiedades que no estaban publicadas se podían leer con su dirección directa | Alta | — | CP-4386, CP-4387, CP-4391 | — | Corregido (1 dic) |
| DEF-777 | Una foto de propiedad seguía abierta al despublicar el aviso, alquilar la propiedad, vencer el aviso o eliminarla | Alta | — | CP-4393, CP-4395, CP-4396, CP-4397, CP-4399, CP-4400 | — | Corregido (1 dic) |
| DEF-778 | Una pausa concurrente, un fallo al reclamar la clave o una inmobiliaria dada de baja dejaban copias públicas de fotos no publicadas | Media | — | CP-4381, CP-4397 | — | Corregido (2 dic) |
| DEF-779 | La baja de una foto no era atómica con su archivo y el archivo seguía abierto sin una foto viva que lo referenciara | Baja | — | CP-4398 | — | Corregido (2 dic) |
| DEF-787 | Cualquier persona invitada al portal entraba a las rutas del inquilino aunque no lo fuera (devolvían vacío, pero respondían) | Media | — | CP-4464, CP-4461 | — | Corregido (2 dic) |
| DEF-788 | El ingreso al portal buscaba por el correo de la ficha, que no es único y que el personal corrige: un correo repetido hacía entrar siempre a la credencial más antigua y corregir una ficha cambiaba, sin avisar, con qué entraba la persona | Media | — | CP-4451, CP-4465, CP-4463 | — | Corregido (2 dic) |
| DEF-789 | La invitación al portal guardaba el token en claro en la base y solo se podía compartir a mano, sin señal de si había llegado | Media | — | CP-4465, CP-4469, CP-4470 | — | Corregido (2 dic) |
| DEF-790 | Un mensaje con un enlace de un solo uso que el despacho bloqueaba (por ejemplo, por una baja del correo) conservaba el enlace en la bandeja | Baja | — | CP-4470 | — | Corregido (2 dic) |
| DEF-791 | El pedido público de contraseña nueva del portal gastaba los topes de las invitaciones y el tope por enlace bloqueaba para siempre a la persona: con 5 pedidos anónimos se la dejaba sin restablecer y un cliente agotaba el cupo de invitaciones de la inmobiliaria | Media | — | CP-4472, CP-4473, CP-4474 | — | Corregido (2 dic) |
| DEF-792 | El correo de acceso al portal no se liberaba al eliminar a una persona con el acceso ya desactivado, y la unión no lo pasaba junto con la contraseña: el correo quedaba tomado y la persona unida no podía entrar con el suyo | Media | — | CP-4477, CP-4478 | — | Corregido (2 dic) |
| DEF-808 | La cuenta corriente del portal del titular cortaba por fecha y mostraba asientos que ningún estado emitido había visto, con un cierre distinto al del estado | Media | — | CP-4622 | — | Corregido (2 dic) |
| DEF-809 | El PDF del estado de cuenta que bajaba el titular o se adjuntaba al correo nombraba al otro cotitular, la cuenta de la inmobiliaria y la nota del pago | Media | — | CP-4623, CP-4629 | — | Corregido (2 dic) |
| DEF-810 | El PDF de la rendición que bajaba el titular imprimía las notas internas, y se veían rendiciones aprobadas sin enviar | Baja | — | CP-4624, CP-4628 | — | Corregido (2 dic) |
| DEF-811 | Una titularidad con fecha de inicio futura contaba como vigente en el portal del titular | Baja | — | CP-4625, CP-4626, CP-4627 | — | Corregido (2 dic) |
| DEF-718 | Los buscadores de personas, propiedades, interesados y proveedores distinguían acentos: «Gomez» no encontraba a «Gómez» | Media | — | CP-3950, CP-3953, CP-3954, CP-3955 | — | Corregido (1 dic) |
| DEF-719 | Los buscadores de interesados y proveedores trataban `%` y `_` como comodines | Baja | — | CP-3956 | — | Corregido (1 dic) |
| DEF-711 | La foto de un reclamo quedaba en el almacenamiento con una dirección que la abría sin sesión, y no se cifraba | Alta | seguridad | CP-3903, CP-3904 | — | Corregido (1 dic) |
| DEF-712 | La foto de una nota interna o de un reclamo no visible no tenía una regla de lectura propia: bastaba tener la dirección | Alta | seguridad | CP-3905, CP-3906, CP-3908 | — | Corregido (1 dic) |
| DEF-713 | Un comentario del portal con una foto ilegible sobre un reclamo ajeno daba 400 y no el 404 de un reclamo ajeno | Baja | seguridad | CP-3910 | — | Corregido (1 dic, antes de integrar) |
| DEF-714 | La foto del portal se servía con caché privada de una hora: el inquilino la seguía viendo después de que el reclamo pasara a interno | Media | seguridad | CP-3904, CP-3930 | — | Corregido (1 dic, antes de integrar) |
| DEF-715 | La ruta del portal podía abrir cualquier propósito compartido y, ante un pedido de otro sitio, respondía 403 solo si el archivo existía | Media | seguridad | CP-3931, CP-3932 | — | Corregido (1 dic, antes de integrar) |
| DEF-685 | Los registros del servidor escriben datos personales: correo de los envíos, CUIT de emisores y del padrón, nombre del archivo importado | Media | privacidad | CP-3790 a CP-3796 | — | Corregido (1 dic) |
| DEF-686 | La importación por archivo no limita el tamaño: un CSV enorme se carga entero en memoria | Media | seguridad | CP-3797, CP-3798 | — | Corregido (1 dic) |
| DEF-687 | Los documentos y exportaciones generados al vuelo no llevan `Cache-Control: no-store`: un proxy o el navegador compartido puede guardar un PDF con nombres, CUIT y CBU | Media | privacidad | CP-3799, CP-3800, CP-3801 | — | Corregido (1 dic) |
| DEF-745 | Ocho códigos de error de la API se mostraban con el mensaje del servidor en inglés en la pantalla en español (`INVALID_TERM`, `MISSING_INDEX_DATA`, `NO_REPLY_CHANNEL`, `RENT_DECREASE_REQUIRES_REVIEW`, `TICKET_NEEDS_ESTIMATE`, `TICKET_NEEDS_PROVIDER`, `TICKET_USE_OWN_FLOW`, `WHATSAPP_WINDOW_CLOSED`) y la prueba de cobertura no los veía | Media | — | CP-4164, CP-4168 | — | Corregido (1 dic) |
| DEF-746 | Los estados, roles y tipos que viajan dentro de un error (`Borrador`, `Propietario`, `PresupuestoAprobado`) salían en español con la pantalla en inglés | Media | — | CP-4163 | — | Corregido (1 dic) |
| DEF-747 | Los errores por celda de la importación por CSV salían con el mensaje en inglés de la validación o en español fijo, sin código, y con el nombre interno del campo | Media | — | CP-4165, CP-4166 | — | Corregido (1 dic) |
| DEF-748 | Los fallos por elemento de los procesos de liquidaciones (`failureOf`) perdían `params` y `detail` | Baja | — | CP-4167 | — | Corregido (1 dic) |
| DEF-749 | Textos sueltos en la interfaz: `amb.` y `dorm.` en las tarjetas de propiedades, `PdV` en los emisores, `carousel` en el visor de fotos y los tipos de propiedad del panel con el nombre interno | Baja | — | CP-4161, CP-4162 | — | Corregido (1 dic) |
| DEF-812 | Generar el mes seguía dentro del pedido HTTP: 18,6 s para la inmobiliaria mayor y, con 25 usuarios, llegaba al tiempo máximo de 30 s | Alta | RNF de desempeño | CP-4640 a CP-4649 | — | Corregido (2 dic) |
| DEF-813 | La supresión de una persona dejaba en la auditoría lo que el titular escribió en un interesado (nombre, correo, teléfono), en las rutas anidadas, en el acceso al portal y en las acciones del portal con su IP y su navegador | Alta | Ley 25.326, art. 16 | CP-4652 | — | Corregido (2 dic) |
| DEF-814 | La baja de comunicaciones de una persona suprimida se guardaba como hash que la política de consentimiento nunca consultaba (y sin clave, reversible): quien volvía a registrar la dirección recibía mensajes | Alta | Ley 25.326, art. 16; ADR-0013 | CP-4651, CP-4669 | — | Corregido (2 dic) |
| DEF-815 | La supresión se saltaba las protecciones de la baja normal, dejaba restaurar o proponer restaurar la ficha suprimida, conservaba conversaciones por interesado, mensajes de la misma dirección y avisos pendientes, y no dejaba nada para reintentar si el proceso caía antes de borrar los objetos | Media | Ley 25.326, art. 16 | CP-4654, CP-4660, CP-4669 | — | Corregido (2 dic) |
| DEF-826 | Eliminar una foto de propiedad o un documento de persona borraba la fila (y, en las filas anteriores al almacén, su objeto), sin dejar quién ni cuándo; el borrado a pedido de una persona habría ignorado el objeto en claro de un documento eliminado | Media | Ley 25.326, art. 16 | CP-4730, CP-4732, CP-4734, CP-4736, CP-4737 | — | Corregido (3 dic) |
| DEF-829 | El smoke del despliegue no ejercía la generación de liquidaciones en segundo plano ni la regla de destinatarios de reportes: no consultaba la tarea | Baja | RNF de mantenibilidad (verificación de despliegue) | CP-4758 | — | Corregido (3 dic) |
| DEF-830 | No había forma de saber qué commit corría en cada ambiente, el despliegue dependía de una computadora personal y la guía de buckets dependía de `mc`, que ya no se descarga | Baja | RNF de mantenibilidad y operabilidad | CP-4750 a CP-4757, CP-4759 | — | Corregido (3 dic) |

---

## Contraste rojo / verde

Las pruebas de regresión se subieron solas en el commit `27a5d92` y el
pipeline las registró en rojo contra el código anterior: ejecución
[39336742449](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/39336742449), trabajo "Unit Tests & Coverage" fallido en el
paso "Unit tests with coverage" con 8 casos en rojo (CP-09, CP-14, CP-17 ×3,
CP-31, CP-50 ×2); los trabajos dependientes quedaron omitidos. Es la
ejecución fallida que detecta un problema real exigida por el TP. La
corrección entra en el commit siguiente y su ejecución en verde se enlaza
en `09-metricas.md`.

Los defectos DEF-07 y DEF-08 aparecieron después del cierre del TP, al
preparar el ambiente de la demostración con contratos que llevaban más de un
ajuste: todas las pruebas del catálogo ajustaban una sola vez. Siguieron el
mismo circuito. Las regresiones se subieron solas en el commit `0cfa450` y el
pipeline las registró en rojo: ejecución
[40804485827](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/40804485827),
trabajo "Unit Tests & Coverage" fallido con 3 casos en rojo (CP-55, CP-56,
CP-57); la integración quedó omitida por depender de ese trabajo, y CP-58 se
verificó en rojo en local sobre PostgreSQL (189.131,16 contra 171.384,28
esperado). La corrección entra en `a1591b4` (PR #85).

## DEF-01 — Los índices obtenidos automáticamente no son visibles para ninguna inmobiliaria

- **Requisito afectado:** RF-14 (obtener automáticamente los valores publicados).
- **Caso que lo detecta:** CP-53, CP-54.
- **Severidad:** alta. La funcionalidad automática existe, corre todos los
  días y nunca produce efecto para el usuario.
- **Pasos para reproducir:**
  1. Con un Admin autenticado, `POST /api/index-data/refresh` (o esperar la tarea de las 06:00).
  2. Verificar en la base que existen filas en `index_data` con `tenant_id = '__system__'`.
  3. `GET /api/index-data/latest` o `POST /api/contracts/:id/preview-adjustment` sobre un contrato IPC sin carga manual.
- **Resultado esperado:** los valores obtenidos aparecen en el listado y se usan en el cálculo.
- **Resultado obtenido:** el listado no los muestra y el cálculo devuelve factor 1 (previsualización) o `MISSING_INDEX_DATA` (cálculo manual).
- **Causa raíz:** `IndexScraperService.upsertAll` escribe con `baseClient` bajo el identificador `__system__`; todas las lecturas (`IndexDataService`, `ContractAdjustmentService.preview`, `ContractsService.loadIndexData`) pasan por el cliente con la extensión de aislamiento, que agrega `tenantId = <inmobiliaria actual>`. `applyDueAdjustments` filtra explícitamente por `contract.tenantId`. Nada lee `__system__`.
- **Corrección (día 5):** `IndexDataService` lee por el cliente base con el filtro explícito `tenantId IN (propia, __system__)`, falla cerrado sin inmobiliaria en contexto (ADR-0006) y resuelve el empate por período a favor de la carga propia (`mergeVisibleRows`). `getForPeriod` acepta inmobiliaria y cliente de transacción para los barridos. `ContractAdjustmentService` y `ContractsService.loadIndexData` leen solo por ahí. El borrado sigue acotado a filas propias.
- **Prueba de regresión:** CP-53 (×3) y CP-54 en `test/e2e/index-data-scraper.e2e-spec.ts`; unitarios en `index-data.service.spec.ts` (CP-18 fail-closed, CP-53 unitario, `mergeVisibleRows`).
- **Evidencia rojo/verde:** rojo en [39336742449](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/39336742449); verde: ver `09-metricas.md`.

## DEF-02 — La aplicación automática informa delta 0 para contratos IPC e ICL

- **Requisito afectado:** RF-12, RF-13.
- **Caso que lo detecta:** CP-14.
- **Severidad:** media. El alquiler se actualiza bien dentro de la transacción, pero el resumen que devuelve el método se recalcula afuera con un `switch` que solo contempla porcentaje fijo y personalizado; para IPC e ICL informa `deltaAmount: "0.00"`.
- **Pasos:** cronograma vencido de un contrato IPC con índices cargados; ejecutar `applyDueAdjustments()`.
- **Esperado:** `deltaAmount` igual al delta aplicado.
- **Obtenido:** `"0.00"`.
- **Causa raíz:** `contract-adjustment.service.ts` líneas 293-320 (commit `2eb2fa7`): duplicación de la lógica de armado de parámetros con un `switch` incompleto.
- **Corrección (día 5):** el armado de parámetros se extrajo a `loadParams`, compartido por `preview` y `applyDueAdjustments`; el delta se calcula una vez dentro de la transacción y es el que se informa. Se eliminó el `switch` duplicado (menos duplicación para SonarCloud).
- **Prueba de regresión:** CP-14 en `contract-adjustment.service.spec.ts`.

## DEF-03 — La modalidad CCP cae a "sin ajuste"

- **Requisito afectado:** RF-12 (cinco modalidades).
- **Caso:** CP-09.
- **Severidad:** media. Declarado como limitación L-05 en el informe de tesis.
- **Esperado:** factor `Π(1 + min(0,9·CVS_i, CER_i)/100)` con los valores CVS y CER del período.
- **Obtenido:** factor 1, porque el `default` del `switch` arma un porcentaje fijo de 0.
- **Causa raíz:** el servicio solo carga un tipo de índice por contrato; CCP necesita dos series.
- **Corrección (día 5):** `loadParams` carga CVS y CER para CCP y delega en `calculateCCP`; la previsualización informa `CVS` como índice principal.
- **Prueba de regresión:** CP-09 en `contract-adjustment.service.spec.ts` (D6 y D7 encadenadas: 102.413,50).

## DEF-04 — DTOs sin uso

- `dto/create-index-data.dto.ts`, `dto/create-index-data-bulk.dto.ts` y `dto/index-data-filter.dto.ts` no se importan desde ningún archivo. El controlador recibe `Record<string, any>` y el servicio valida con los esquemas Zod del paquete compartido.
- **Severidad:** baja. Código muerto que confunde (dos fuentes de verdad para la validación) y baja la cobertura sin aportar.
- **Corrección:** eliminados el 20 de octubre (día 3) en la rama `tp-calidad`. No hay prueba de regresión posible para código muerto; la verificación es que la compilación y las suites siguen en verde sin ellos.

## DEF-05 — Suma de meses sobre fin de mes (sospechado)

- `addMonths` usa `setMonth(getMonth() + n)`. En JavaScript, 31 de enero + 1 mes produce 3 de marzo (o 2 en bisiesto) porque febrero no tiene día 31.
- **Impacto:** un contrato con ajuste mensual cuya fecha cae el 31 vería desplazarse la fecha del siguiente ajuste.
- **Confirmación (20 de octubre):** `addMonths(2026-01-31, 1)` devuelve `2026-03-03` y `addMonths(2024-02-29, 12)` devuelve `2025-03-01`. Además, como `setMonth` opera en hora local, una fecha guardada a medianoche UTC se procesa en el día anterior en Argentina (UTC-3): los casos CP-16 y CP-17 usan mediodía UTC para no depender de la zona horaria del equipo.
- **Esperado:** la fecha se recorta al último día del mes destino (31 ene + 1 → 28 feb; 29 feb 2024 + 12 → 28 feb 2025) y el cálculo se hace en UTC.
- **Corrección (día 5):** `addMonths` opera en UTC y recorta al último día del mes destino.
- **Prueba de regresión:** CP-17 con 31 ene → 28 feb, 30 nov + 3 → 28 feb, 29 feb 2024 + 12 → 28 feb 2025, más los casos normales. La misma función existe en `ContractsService` (generación del cronograma), fuera del alcance: se reporta como hallazgo para la tesis.

## DEF-06 — El IPC se obtiene como nivel y de los meses más viejos

- **Requisito afectado:** RF-14 (obtención automática) y RF-12 (cálculo IPC).
- **Caso que lo detecta:** CP-52 (contrato contra entorno real, 19 de octubre de 2026) y CP-54.
- **Severidad:** alta. Si DEF-01 se corrigiera solo, el cálculo IPC usaría niveles como porcentajes y produciría alquileres absurdos.
- **Pasos:** llamar a `https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26&format=json&limit=24` y mirar `data`.
- **Esperado:** las últimas 24 variaciones mensuales del IPC, en porcentaje, para alimentar `calculateIPC`.
- **Obtenido:** `[["2016-12-01", 100.0], ["2017-01-01", 101.5859], ... ["2018-11-01", 179.6388]]`: niveles, y los 24 primeros de la serie.
- **Causa raíz:** `fetchIPC` no pide `sort=desc` ni `representation_mode=percent_change`, y guarda `valor` sin convertir. El respaldo CSV lee la columna de nivel. La fixture de la prueba unitaria original (`7045.47`) reproducía el malentendido.
- **Corrección (día 5):** `fetchIPC` pide `sort=desc&representation_mode=percent_change`, convierte la fracción a porcentaje con seis decimales y descarta valores no numéricos; el respaldo CSV lee la columna 9 (`ipc_ng_nacional_tasa_variacion_mensual`). La fixture de la prueba original se reemplazó por fracciones.
- **Prueba de regresión:** CP-50 con las fixtures reales (`2.113772` para 2026-07; `1.933610` para 2026-09 por CSV), CP-31 unitario, CP-52 contra el entorno real.

## DEF-07 — Los ajustes consecutivos vuelven a contar la inflación ya aplicada

- **Requisito afectado:** RF-12 (cálculo del ajuste) y RF-13 (registro del nuevo alquiler).
- **Casos que lo detectan:** CP-55, CP-56 (unitarios) y CP-58 (integración).
- **Severidad:** alta. Desde el segundo ajuste de cada contrato el alquiler queda por encima del que corresponde, y el error se acumula con cada período.
- **Pasos para reproducir:**
  1. Contrato IPC trimestral desde el 1 de enero de 2025 por 150.000, con IPC cargado de enero a julio (2; 3; 1; 4; 2; 1; 0,5 %).
  2. `POST /api/contracts/:id/adjustments/calculate` y `/apply` para el ajuste de abril.
  3. `POST /api/contracts/:id/adjustments/calculate` para el ajuste de julio.
- **Resultado esperado:** abril 165.532,54; julio 165.532,54 × 1,02 × 1,01 × 1,005 = 171.384,28.
- **Resultado obtenido:** julio 189.131,16: vuelve a encadenar enero a abril sobre un alquiler que ya los incluye.
- **Causa raíz:** la ventana de índices era siempre `[inicio del contrato, fecha de ajuste]` en `ContractAdjustmentService.loadParams` y en `ContractsService.calculateAdjustment`, mientras que la base es el alquiler vigente. Afecta IPC, ICL y CCP en la previsualización, el cálculo manual y la aplicación automática.
- **Corrección:** `adjustment-window.ts` resuelve la ventana desde el último ajuste aplicado del contrato (o su inicio si no hubo ninguno). Las series de variación mensual (IPC, CVS, CER) excluyen ese límite, que ya entró en el ajuste anterior; las de nivel (ICL, UVA) lo incluyen, porque el cociente se toma contra el valor en esa fecha. `getForPeriod` acepta `startExclusive`. El primer ajuste no cambia, así que la tabla de decisión D1 a D11 sigue vigente.
- **Prueba de regresión:** CP-55 (IPC: solo el 4 % posterior, 110.355,02), CP-56 (ICL: 121 / 110 y no 121 / 100), CP-58 de punta a punta en `test/e2e/contracts.e2e-spec.ts`; CP-27 cubre `startExclusive`.

## DEF-08 — El barrido automático pisa un ajuste con el siguiente del mismo contrato

- **Requisito afectado:** RF-12, RF-13.
- **Caso que lo detecta:** CP-57.
- **Severidad:** media. Latente: hoy ninguna tarea programada invoca `applyDueAdjustments`, pero es el camino previsto para aplicar los ajustes vencidos.
- **Pasos:** contrato con porcentaje fijo 10 % por 50.000 y dos cronogramas vencidos (abril y julio); ejecutar `applyDueAdjustments()`.
- **Esperado:** 50.000 → 55.000 → 60.500.
- **Obtenido:** 50.000 → 55.000 → 55.000.
- **Causa raíz:** el barrido trae cada cronograma con su contrato incluido y usa ese `rentAmount` dentro de la transacción: el segundo ajuste de un mismo contrato parte del alquiler leído antes de aplicar el primero.
- **Corrección:** el barrido relee el contrato dentro de la transacción de cada ajuste.
- **Prueba de regresión:** CP-57 en `contract-adjustment.service.spec.ts`.

## DEF-09 — Un archivo de importación subido por una inmobiliaria se puede usar desde otra

- **Requisito afectado:** aislamiento entre inmobiliarias (ADR-0006) aplicado a la importación masiva.
- **Origen:** revisión de código del módulo de importación, al preparar el ítem 39.
- **Caso que lo detecta:** CP-85.
- **Severidad:** media. Rompe el aislamiento (lectura de las filas ajenas por la validación e importación de datos ajenos en la inmobiliaria propia), pero exige conocer un `fileId` que es un UUID aleatorio y el archivo vive 30 minutos; por eso no es alta.
- **Pasos para reproducir:**
  1. Un Admin de la inmobiliaria A sube un CSV a `POST /api/import/upload` y obtiene un `fileId`.
  2. Un Admin de la inmobiliaria B llama a `POST /api/import/validate` o `POST /api/import/execute` con ese `fileId`.
- **Resultado esperado:** 404 `FILE_NOT_FOUND`, igual que para un archivo inexistente, sin filas creadas en B.
- **Resultado obtenido:** 200 en validate (con las filas de A en la vista previa) y 201 en execute, que crea las propiedades de A dentro de B.
- **Causa raíz:** el almacén en memoria guardaba el archivo indexado solo por `fileId` y `getUpload` no comparaba la inmobiliaria de la petición con la de quien lo subió.
- **Corrección:** cada archivo guarda `tenantId` y `userId` al subirse; `getUpload` solo lo resuelve si la inmobiliaria coincide y en caso contrario responde como si no existiera. El archivo inexistente pasa de 400 a 404 para que ambos casos sean indistinguibles. Vencimiento y borrado tras importar sin cambios.
- **Prueba de regresión:** CP-85 en `test/e2e/import-export.e2e-spec.ts` y en `import-export.service.spec.ts`.
- **Evidencia rojo/verde:** commit de regresión `92e2b99` en rojo (e2e: 1 caso en rojo de 16; unitario: 1 de 11); corrección en `5804d78`. PR [#110](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/110); pipeline verde del PR: [ejecución 41147134425](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41147134425).

## DEF-10 — El cronograma de ajustes encadena cada fecha a la anterior

- **Requisito afectado:** RF-12 (cronograma de ajustes).
- **Origen:** revisión de código (ítem 35 de la hoja de ruta).
- **Caso que lo detecta:** CP-130.
- **Severidad:** media. Todo contrato que empieza el 29, 30 o 31 de un mes arrastra un día de error en cada ajuste posterior.
- **Pasos para reproducir:** crear un contrato trimestral que empieza el 31 de enero de 2025 y ver las fechas del cronograma.
- **Resultado esperado:** 30 de abril, 31 de julio y 31 de octubre.
- **Resultado obtenido:** 1 de mayo, 1 de agosto y 1 de noviembre. Con período mensual: 3 de marzo, 3 de abril y 3 de mayo.
- **Causa raíz:** `ContractsService` tenía su propio `addMonths` con `setMonth` en hora local y generaba cada fecha a partir de la anterior, de modo que el desborde del mes corto se acumulaba. Además su copia de `periodToMonths` devolvía 3 ante un valor desconocido.
- **Corrección:** `addMonthsClamped` y `periodToMonths` en `packages/shared/src/date-utils`. Cada fecha se calcula desde el ancla (inicio del contrato o último ajuste aplicado) más k períodos, con recorte a fin de mes. Un período desconocido lanza. Se eliminan las copias locales de `ContractsService` y de `ContractAdjustmentService`, y el barrido calcula la fecha siguiente antes de escribir.
- **Prueba de regresión:** CP-130 en `contract-schedule.spec.ts`; el caso de CP-16 que fijaba la periodicidad `Inventada` como trimestral pasa a verificar que el barrido no aplica el ajuste.
- **Evidencia rojo/verde:** commit de regresión `d39bd85` en rojo (3 casos de 3); corrección en `848f612`. PR [#117](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/117); pipeline verde del PR: [ejecución 41153810147](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41153810147).

## DEF-11 — Períodos, "hoy" y meses de documentos en hora local del proceso

- **Requisito afectado:** ninguno funcional; consistencia de fechas de negocio (las fechas sin hora se guardan a medianoche UTC).
- **Origen:** revisión de código (ítem 35) y pruebas de caracterización (L0): el caso de flujo de caja que fallaba con la zona de Buenos Aires (CP-73).
- **Caso que lo detecta:** CP-131.
- **Severidad:** media. En un servidor en UTC no se nota; en un proceso con `America/Argentina/Buenos_Aires` el flujo de caja de un trimestre devuelve cuatro renglones, el período de una liquidación se guarda a las 03:00 UTC y el mail de una liquidación de marzo dice "02/2025".
- **Pasos para reproducir:** correr el servicio con `TZ=America/Argentina/Buenos_Aires` y pedir `getCashFlow` de enero a marzo, o `generate` y `findAll` de liquidaciones.
- **Resultado esperado:** tres renglones; período `2025-03-01T00:00:00.000Z`; asunto "Liquidación 03/2025".
- **Resultado obtenido:** cuatro renglones (con diciembre), `2025-03-01T03:00:00.000Z` y "Liquidación 02/2025".
- **Causa raíz:** `new Date(y, m, d)`, `getMonth()`, `getFullYear()` y `toLocaleDateString` sin `timeZone` en liquidaciones, rendiciones, reportes, panel, cron fiscal, PDF fiscal y los mails y PDF de liquidación y rendición. `computeNextRunAt` estaba copiada en dos archivos.
- **Corrección:** `monthStartUTC`, `periodFilter`, `periodKey`, `todayInAR` y `formatDateAR` en `date-utils`; los meses se formatean con `timeZone: 'UTC'`; `computeNextRunAt` queda en `reports/compute-next-run-at.ts`. Los punitorios quedan para el PR siguiente.
- **Prueba de regresión:** CP-131 en `reports.service.spec.ts`, `liquidaciones-periodos.spec.ts`, `renditions-periodos.spec.ts` y `liquidaciones/email.service.spec.ts`; cada una fuerza la zona de Buenos Aires con `process.env.TZ` (entorno `test/setup/tz-environment.js`) y la restaura. `pnpm --filter @realfy/api test:tz-ar` corre toda la suite unitaria en esa zona.
- **Evidencia rojo/verde:** commit de regresión `f934e2f` en rojo (7 casos); corrección en `708bee4`. PR [#117](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/117); pipeline verde del PR: [ejecución 41153810147](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41153810147).

## DEF-12 — La rendición muestra totales que no suman sus líneas

- **Requisito afectado:** ninguno funcional; coherencia del documento de rendición al propietario.
- **Origen:** pruebas de caracterización (L0) de `rendicion-engine`, que fijaron el comportamiento tal cual.
- **Caso que lo detecta:** CP-132.
- **Severidad:** media. Una diferencia de uno o dos centavos entre las líneas y el total aparece cuando los pagos o deducciones traen más de dos decimales.
- **Pasos para reproducir:** tres pagos de 33,333 con comisión de 3,5 %; dos deducciones de 10,005.
- **Resultado esperado:** líneas 33,33 + 33,33 + 33,33 = 99,99 y cobrado 99,99; deducciones 10,01 + 10,01 = 20,02 y total 20,02.
- **Resultado obtenido:** cobrado 100,00 con líneas que suman 99,99; total de deducciones 20,01 con líneas que suman 20,02.
- **Causa raíz:** el motor redondeaba cada línea pero acumulaba `rentCollected` y `deductionTotal` sobre los montos sin redondear.
- **Corrección:** ambos totales son la suma de las líneas ya redondeadas; la comisión y el neto se calculan sobre ellos.
- **Prueba de regresión:** CP-132 en `rendicion-engine.spec.ts` (se actualizan los dos casos de caracterización y se agrega uno de suma de líneas).
- **Evidencia rojo/verde:** commit de regresión `670f1eb` en rojo (3 casos); corrección en `560d081`. PR [#117](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/117); pipeline verde del PR: [ejecución 41153810147](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41153810147).

## DEF-13 — El motor de liquidación acepta descuentos negativos y su total no coincide con lo mostrado

- **Requisito afectado:** ninguno funcional; integridad del total de la liquidación.
- **Origen:** pruebas de caracterización (L0) de `liquidacion-engine`.
- **Caso que lo detecta:** CP-133.
- **Severidad:** baja. El esquema de la API ya rechaza montos negativos, de modo que hoy solo se alcanza con datos cargados por fuera de la API; el motor no tenía defensa propia. La diferencia de un centavo sí es alcanzable.
- **Pasos para reproducir:** alquiler de 1000 con un Descuento de -100; subtotal 20,005 con descuentos 10,004.
- **Resultado esperado:** error `INVALID_LINE_AMOUNT`; total 10,01 (20,01 menos 10,00, lo que se imprime).
- **Resultado obtenido:** total 1100,00; total 10,00 con subtotal y descuentos que muestran 20,01 y 10,00.
- **Causa raíz:** el motor no validaba el signo y redondeaba el total desde el subtotal y los descuentos sin redondear.
- **Corrección:** `InvalidLineAmountError` (código `INVALID_LINE_AMOUNT`) ante cualquier renglón negativo, que la API devuelve como 400; total = subtotal redondeado menos descuentos redondeados, con piso en cero.
- **Prueba de regresión:** CP-133 en `liquidacion-engine.spec.ts`.
- **Evidencia rojo/verde:** commit de regresión `9c71dc8` en rojo (7 casos); corrección en `facc2af`. PR [#117](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/117); pipeline verde del PR: [ejecución 41153810147](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41153810147).

## DEF-14 — La comisión acepta porcentajes mayores a 100 y montos negativos

- **Requisito afectado:** ninguno funcional; reglas de comisión de la rendición.
- **Origen:** pruebas de caracterización (L0) de `commission-engine` y revisión de código del esquema de comisión.
- **Caso que lo detecta:** CP-134.
- **Severidad:** media. `POST /api/contracts/:id/commission` aceptaba `percentage: "150.00"` (el esquema solo limitaba la cantidad de dígitos) y la rendición descontaba más de lo cobrado.
- **Pasos para reproducir:** `POST /api/contracts/:id/commission` con `{ "type": "FixedPercent", "percentage": "150.00" }`.
- **Resultado esperado:** 400 `VALIDATION_ERROR` y la configuración anterior intacta.
- **Resultado obtenido:** 201 y 150 guardado.
- **Causa raíz:** ni el esquema ni el motor acotaban el porcentaje a 0-100 ni validaban el signo de los montos.
- **Corrección:** `InvalidCommissionError` (código `INVALID_COMMISSION`) en el motor ante un porcentaje fuera de 0-100 o un monto negativo, que la generación de rendiciones devuelve como 400; el esquema de la configuración rechaza porcentajes mayores a 100.
- **Prueba de regresión:** CP-134 en `commission-engine.spec.ts` (se reemplazan dos casos de caracterización) y en `test/e2e/renditions.e2e-spec.ts`.
- **Evidencia rojo/verde:** commit de regresión `b450fe3` en rojo (6 casos unitarios y el e2e); corrección en `e28ed88`. PR [#117](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/117); pipeline verde del PR: [ejecución 41153810147](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41153810147).

## DEF-15 — `LiquidacionStatus.Pendiente` no existe en el paquete compartido

- **Requisito afectado:** ninguno funcional; paridad entre la base y el código compartido.
- **Origen:** revisión de código; la prueba de paridad de enums lo registraba como deriva conocida.
- **Caso que lo detecta:** CP-135.
- **Severidad:** baja. Una liquidación en ese estado llega a la web sin etiqueta traducida y la máquina de estados no la conoce.
- **Pasos para reproducir:** quitar `Pendiente` de la lista de excepciones de `enum-parity.spec.ts`.
- **Resultado esperado:** la paridad pasa sin excepciones para `LiquidacionStatus`.
- **Resultado obtenido:** falla porque el valor está en Prisma y no en shared.
- **Causa raíz:** la migración `20260714120000_liquidaciones_services` creó el valor y nadie lo agregó a `enums.ts`; además un comentario de `penalties.scheduler.ts` afirmaba que no existía.
- **Corrección:** el valor entra al enum y a la máquina de estados como estado heredado sin transiciones (no se inventa un flujo), con traducción en es y en, variante de etiqueta en la web y el comentario corregido.
- **Prueba de regresión:** CP-135 en `test/unit/enum-parity.spec.ts` y `liquidacion-state-machine.spec.ts`.
- **Evidencia rojo/verde:** commit de regresión `314ea95` en rojo (1 caso); corrección en `ea9a5f5`. PR [#117](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/117); pipeline verde del PR: [ejecución 41153810147](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41153810147).

## DEF-16 — Un comprobante sin pago se pierde después de que el organismo autoriza el CAE

- **Requisito afectado:** facturación electrónica (ítem 38 de la hoja de ruta).
- **Origen:** revisión de código del módulo de facturación.
- **Casos que lo detectan:** CP-160, CP-161, CP-162, CP-163.
- **Severidad:** alta. Consume un número fiscal del organismo sin dejar la fila que lo respalda.
- **Pasos para reproducir:** `POST /api/invoices/emit` sin `paymentId` (el esquema compartido lo declara opcional).
- **Resultado esperado:** 201 y un comprobante guardado sin pago asociado.
- **Resultado obtenido:** error del servidor. `Comprobante.paymentId` era NOT NULL en la base y el servicio insertaba `null`; el INSERT corre después de que el organismo ya devolvió el CAE, de modo que el comprobante quedaba autorizado y sin fila.
- **Defectos asociados en el mismo código:** la clave foránea desde `Payment` tenía `ON DELETE CASCADE`, así que borrar un pago borraba comprobantes fiscales; la moneda se guardaba siempre como `ARS` aunque el DTO trajera `monId` y cotización.
- **Causa raíz:** el modelo y el esquema compartido no coincidían, y el guardado no tenía ninguna protección después de la autorización.
- **Corrección:** migración `comprobante_pago_opcional` (`paymentId` nulo, clave foránea `ON DELETE SET NULL`); la moneda sale de `monId` (`PES` a ARS, `DOL` a USD, otro valor responde 400 antes de pedir el CAE); el guardado se reintenta tres veces y, si falla, deja el CAE, el número y los datos del comprobante en el registro de pedidos al organismo y devuelve 500 `COMPROBANTE_PERSIST_FAILED` con esos datos para recuperarlo. Limitación: el número lo asigna el organismo dentro de la emisión, por lo que no se puede reservar una fila pendiente antes de pedirlo sin volver nulos `numero` y `cae`; se eligió la variante mínima.
- **Prueba de regresión:** CP-160 a CP-162 en `test/e2e/invoices.e2e-spec.ts` y CP-163 en `invoices.service.extra.spec.ts`.

## DEF-17 — El PDF de la liquidación imprime "Propiedad: —"

- **Requisito afectado:** ninguno funcional; el comprobante de cobro al inquilino.
- **Origen:** revisión de código del backend (ítem 35).
- **Caso que lo detecta:** CP-137.
- **Severidad:** media. Todo PDF de liquidación sale sin la propiedad.
- **Pasos para reproducir:** generar el PDF de una liquidación cuyo contrato tiene una propiedad con título y dirección.
- **Resultado esperado:** `Propiedad: Depto Palermo` (título) o `Propiedad: Av. Santa Fe 1234, piso 3 B` (calle, número y unidad si no hay título).
- **Resultado obtenido:** `Propiedad: —`.
- **Causa raíz:** el servicio y el PDF leían `property.address` y `property.name`, campos que `Property` no tiene (tiene `title`, `street`, `number`, `floor` y `apartment`).
- **Corrección:** `propertyLabel` y `personName` en `packages/shared/src/format.ts` (con pruebas) y el PDF usa la etiqueta de la propiedad completa que ya traía la consulta.
- **Prueba de regresión:** CP-137 en `liquidaciones/liquidaciones-pdf.spec.ts` (verifica el contenido del `docDefinition` con el mock de pdfmake) y `packages/shared/src/format.spec.ts`.
- **Evidencia rojo/verde:** commit de regresión `e08adb7` en rojo (2 casos de 3); corrección en `ec3537d`. PR [#133](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/133); pipeline verde del PR: [ejecución 41156766671](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41156766671).

## DEF-18 — El punitorio se calcula sobre el total y con el día local

- **Requisito afectado:** ninguno funcional; cálculo de mora (lo que debe un inquilino).
- **Origen:** revisión de código del backend (ítem 35).
- **Caso que lo detecta:** CP-138.
- **Severidad:** alta. Se cobra mora sobre dinero que el inquilino ya pagó.
- **Pasos para reproducir:** liquidación de 1000 con un pago de 600, vencida hace 10 días, modo porcentual diario de 1 %; o liquidación pagada por completo y todavía en Enviada/Vencida; o correr el cron a las 22:30 de Buenos Aires.
- **Resultado esperado:** punitorio de 40 sobre un saldo de 400; ninguno si el saldo es 0; el día aplicado y los días de mora son los de Buenos Aires.
- **Resultado obtenido:** 100 sobre el total; un punitorio nuevo en la liquidación pagada; día aplicado y días de mora de la hora local del servidor (un día de más pasadas las 21:00).
- **Causa raíz:** el scheduler leía `total` y lo pasaba como deuda; el "hoy" salía de `setHours` local y los días de mora se contaban con getters locales sobre fechas guardadas en UTC.
- **Corrección:** la base es el saldo pendiente (`calculateRemainingBalance`, vía `receivables.ts`), sin devengo si el saldo es 0; `todayInAR()` en el scheduler y en los endpoints del controlador; `daysBetween` cuenta días UTC.
- **Prueba de regresión:** CP-138 en `penalties/penalties.scheduler.spec.ts` (3 casos).
- **Evidencia rojo/verde:** commit de regresión `c540958` en rojo (3 casos); corrección en `0320df9`. PR [#133](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/133); pipeline verde del PR: [ejecución 41156766671](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41156766671).

## DEF-19 — Cinco criterios distintos de deuda, sobre el total y con sumas en coma flotante

- **Requisito afectado:** ninguno funcional; cifras de morosidad que ve la inmobiliaria (panel, reportes, resumen de pagos, contexto diario).
- **Origen:** deduplicación del backend (filas 4 y 15) y limpieza L10.
- **Caso que lo detecta:** CP-139.
- **Severidad:** alta. Las mismas liquidaciones dan montos de deuda distintos según la pantalla.
- **Pasos para reproducir:** una liquidación Vencida de 250000 con un pago de 100000, una Enviada de 60000,50 con un pago de 10000,25 y ya vencida, y una Enviada de 90000 a vencer; consultar resumen de pagos, panel, contexto diario, reporte de morosidad y morosos de punitorios.
- **Resultado esperado:** todos suman el saldo pendiente de las liquidaciones por cobrar: vencido 200000,25 (150000 + 50000,25) y pendiente 90000.
- **Resultado obtenido:** vencido 250000 en el panel y los pagos, 310000,50 en la morosidad y los punitorios, y 150001 de "pendiente"; el pago parcial no se descuenta y cada lector cuenta otros estados.
- **Causa raíz:** cada lector definía por su cuenta qué estados cuentan y sumaba `total`; varias sumas de dinero usaban `Number`.
- **Corrección:** `RECEIVABLE_STATUSES` y `OVERDUE_STATUSES` en la máquina de estados compartida, `receivables.ts` (saldo por liquidación con el motor y suma con `sumMoney`) y los cinco lectores lo usan; las sumas con `Number` del panel, los pagos y las métricas de cierre pasan a `Money`.
- **Prueba de regresión:** CP-139 en `liquidaciones/deuda-lectores.spec.ts` (caracterización de los valores anteriores primero, luego los valores esperados nuevos) y `liquidaciones/receivables.spec.ts`.
- **Evidencia rojo/verde:** caracterización en verde `b549966`; regresión `103b7d5` en rojo (5 de 5 casos); corrección en `890eea6`. PR [#133](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/133); pipeline verde del PR: [ejecución 41156766671](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41156766671).

## DEF-20 — El ajuste automático sin datos de índice se aplica al 0 %

- **Requisito afectado:** RF-12.
- **Origen:** revisión de código del backend (ítem 35), previa al cron real.
- **Caso que lo detecta:** CP-240.
- **Severidad:** alta. El cronograma queda como aplicado y el alquiler sin actualizar, sin ningún aviso.
- **Pasos para reproducir:** `applyDueAdjustments` con un contrato IPC, ICL o CCP y ningún valor de índice en la ventana.
- **Resultado esperado:** el cronograma sigue pendiente, el alquiler no cambia y se informa `MISSING_INDEX_DATA` con el contrato, el cronograma y el índice que falta.
- **Resultado obtenido:** ajuste del 0 % (IPC vacío, ICL 1/1), cronograma marcado `Applied` y registro de auditoría con delta 0.
- **Causa raíz:** `loadParams` reemplazaba la ausencia de datos por valores neutros.
- **Corrección:** `loadParams` informa los índices faltantes y el barrido corta antes de escribir (la transacción no deja nada), registra `MISSING_INDEX_DATA` y sigue con los demás contratos.
- **Prueba de regresión:** CP-240 en `index-data/contract-adjustment.service.spec.ts` (5 casos).
- **Evidencia rojo/verde:** commit de regresión `5d4967a` en rojo (4 casos); corrección en `092e9c6`. PR [#133](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/133); pipeline verde del PR: [ejecución 41156766671](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41156766671).

## DEF-21 — Dos pagos simultáneos pueden superar el saldo

- **Requisito afectado:** ninguno funcional; integridad del saldo de la liquidación.
- **Origen:** revisión de código del backend (ítem 35).
- **Caso que lo detecta:** CP-241.
- **Severidad:** alta. La liquidación queda con saldo negativo.
- **Pasos para reproducir:** dos `POST /liquidaciones/:id/payments` de 100000 con `Promise.all` sobre una liquidación con saldo de 150000.
- **Resultado esperado:** uno responde 200 y el otro 400 `PAYMENT_EXCEEDS_BALANCE`; el saldo nunca es negativo.
- **Resultado obtenido:** los dos responden 200 y se registran 200000.
- **Causa raíz:** el saldo se validaba, el pago se creaba y el estado se actualizaba en operaciones separadas, sin bloqueo.
- **Corrección:** una transacción interactiva que bloquea la fila de la liquidación (`SELECT ... FOR UPDATE`, filtrando por `tenantId` a mano porque el SQL crudo no pasa por la extensión de inmobiliaria) y dentro valida el saldo, crea el pago y pasa a Pagada.
- **Prueba de regresión:** CP-241 en `test/e2e/liquidaciones.e2e-spec.ts` (dos y cinco pagos simultáneos).
- **Evidencia rojo/verde:** commit de regresión `346d028` en rojo (1 caso e2e); corrección en `2ec2616`. PR [#133](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/133); pipeline verde del PR: [ejecución 41156766671](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41156766671).

## DEF-22 — El aviso de vencimiento de contrato se repite cada día

- **Requisito afectado:** ninguno funcional; avisos a la inmobiliaria.
- **Origen:** revisión de código del backend (ítem 35).
- **Caso que lo detecta:** CP-242.
- **Severidad:** media. Cada usuario recibe un aviso y un mail por contrato todos los días durante 30 días.
- **Pasos para reproducir:** contrato a 25 días de vencer y correr el barrido en días consecutivos o dos veces el mismo día.
- **Resultado esperado:** un aviso por usuario, contrato y umbral (30, 15 y 7 días); ninguno repetido.
- **Resultado obtenido:** 4 avisos en dos corridas del mismo día y 8 en ocho días seguidos para un solo contrato y dos usuarios.
- **Causa raíz:** el barrido no consultaba avisos previos; la única protección de `createNotification` era una ventana de 24 horas. Además los crons no fijaban zona horaria.
- **Corrección:** umbrales en `CONTRACT_EXPIRY_THRESHOLDS_DAYS`, deduplicación por (usuario, contrato, tipo, umbral) con el umbral en el título (la tabla no tiene columna de umbral), mail solo si se creó el aviso, y los cuatro crons de avisos a las 08:00 de `America/Argentina/Buenos_Aires`.
- **Prueba de regresión:** CP-242 en `notifications/notification-scheduler.service.spec.ts` (7 casos).
- **Evidencia rojo/verde:** commit de regresión `38c23d7` en rojo (7 casos); corrección en `9f4155c`. PR [#133](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/133); pipeline verde del PR: [ejecución 41156766671](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41156766671).

## DEF-23 — La rendición acepta pagos y deducciones negativos

- **Requisito afectado:** ninguno funcional; lo que recibe el propietario.
- **Origen:** revisión de código del backend (ítem 35).
- **Caso que lo detecta:** CP-243.
- **Severidad:** media. Una deducción negativa sube el neto a depositar.
- **Pasos para reproducir:** `buildRendicionFromPayments` con un cobro de 100000 y una deducción de -5000, o con un pago de -20000 junto a otro positivo.
- **Resultado esperado:** error `INVALID_LINE_AMOUNT` que nombra el renglón.
- **Resultado obtenido:** neto 105000 con la deducción negativa; el pago negativo pasaba porque la comisión solo valida el cobrado total.
- **Causa raíz:** el motor validaba la comisión pero no el signo de cada renglón.
- **Corrección:** `InvalidRendicionLineError` (código `INVALID_LINE_AMOUNT`) ante un pago o deducción negativos, como el motor de liquidación; la generación de rendiciones lo devuelve como 400.
- **Prueba de regresión:** CP-243 en `rendicion-engine.spec.ts` (4 casos).
- **Evidencia rojo/verde:** commit de regresión `a5bc7e5` en rojo (3 casos); corrección en `a165c68`. PR [#133](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/133); pipeline verde del PR: [ejecución 41156766671](https://github.com/RomeV16/Proyecto-Final---Realfy/actions/runs/41156766671).

## DEF-24 — Una rendición queda marcada como enviada aunque no se envió el mail

- **Requisito afectado:** envío de la rendición al locador (ítem 37).
- **Origen:** revisión de código al unificar el transporte de mail (L5, #143).
- **Caso que lo detecta:** CP-266 y CP-267.
- **Severidad:** alta en el piloto: el ambiente no tiene mail configurado, así que toda rendición "enviada" quedaba marcada como tal sin que el locador la recibiera.
- **Pasos para reproducir:** sin `RESEND_API_KEY`, `POST /renditions/:id/send` sobre una rendición cuyo locador tiene email; o sobre una cuyo locador no tiene email.
- **Resultado esperado:** 422 `EMAIL_NOT_CONFIGURED` (u `OWNER_EMAIL_MISSING`) con un mensaje que sugiere descargar el PDF, y `sentAt` sin cambiar.
- **Resultado obtenido:** 200; con el mail sin configurar se guardaba `sentAt` y se respondía `sent: true`; sin email del locador se respondía `sent: false` con 200, y la pantalla mostraba "enviada" en ambos casos.
- **Causa raíz:** el servicio trataba "no se envió porque no hay transporte" como un envío exitoso.
- **Corrección:** el resultado `skipped` del transporte y la falta de email responden 422 con su código y no guardan `sentAt`; la pantalla muestra el mensaje del servidor.
- **Prueba de regresión:** CP-266 y CP-267 en `renditions-send-email.spec.ts` y en `renditions.e2e-spec.ts`.
- **Evidencia rojo/verde:** commit de regresión `88bcb6f` en rojo (2 de 3 casos); corrección en `74ea392`. PR [#145](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/145).

## DEF-25 — El barrido y la previsualización aplican 0 % donde el cálculo manual se niega

- **Requisito afectado:** RF-12, RF-13.
- **Origen:** deduplicación del backend (fila 2, L3): dos caminos traducían la modalidad a parámetros del motor.
- **Caso que lo detecta:** CP-272.
- **Severidad:** media. El alquiler no se actualiza y el cronograma queda como aplicado.
- **Pasos para reproducir:** un contrato ICL con un solo valor en la ventana, un contrato de porcentaje fijo o personalizado sin `customAdjustmentPct`, o una modalidad desconocida; calcular a mano, previsualizar y correr el barrido.
- **Resultado esperado:** los tres caminos se niegan igual: 400 `MISSING_INDEX_DATA`, `MISSING_ADJUSTMENT_PCT` o `UNKNOWN_ADJUSTMENT_TYPE`, y el barrido deja el cronograma pendiente.
- **Resultado obtenido:** el cálculo manual respondía el error; la previsualización proyectaba el alquiler sin cambios y el barrido lo aplicaba con delta 0, marcaba Aplicado y auditaba.
- **Causa raíz:** `ContractsService` armaba su propio `switch` con otras reglas (ICL con al menos dos valores, porcentaje obligatorio, modalidad desconocida rechazada) y `loadParams` reemplazaba lo que faltaba por valores neutros.
- **Corrección:** `ContractsService.calculateAdjustment` delega en `ContractAdjustmentService.loadParams`, que aplica las reglas más estrictas; se eliminan el `switch` y `loadIndexData` duplicados.
- **Prueba de regresión:** CP-272 en `contracts/contract-adjustment-paths.spec.ts` (tabla de casos por modalidad).
- **Evidencia rojo/verde:** caracterización en verde `94f7793`; regresión `b3374a8` en rojo (12 casos con DEF-26); corrección en `e88da9b`. PR [#148](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/148).

## DEF-26 — La previsualización de un ajuste sin datos de índice muestra 0 %

- **Requisito afectado:** RF-12.
- **Origen:** deduplicación del backend (fila 2, L3), revisión de los caminos de ajuste.
- **Caso que lo detecta:** CP-270.
- **Severidad:** media. La pantalla del contrato muestra una proyección sin cambios que parece un resultado válido.
- **Pasos para reproducir:** `POST /contracts/:id/preview-adjustment` de un contrato IPC, ICL o CCP sin valores de índice en la ventana.
- **Resultado esperado:** 400 `MISSING_INDEX_DATA` con el índice y el período que faltan, como el cálculo manual y el barrido (DEF-20).
- **Resultado obtenido:** 201 con factor 1 y delta 0.
- **Causa raíz:** `preview` ignoraba la lista de índices faltantes que `loadParams` ya informaba desde DEF-20.
- **Corrección:** `loadParams` lanza `MISSING_INDEX_DATA` (con `indexType` y `periodStart`/`periodEnd`) y la previsualización lo propaga; la web ya muestra el error de la API.
- **Prueba de regresión:** CP-270 en `test/e2e/index-data.e2e-spec.ts` y casos de previsualización de `contracts/contract-adjustment-paths.spec.ts`.
- **Evidencia rojo/verde:** regresión `b3374a8` en rojo; corrección en `e88da9b`. PR [#148](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/148).

---

## DEF-27 — Con un mes de la ventana sin publicar el ajuste se calcula con los meses que hay

- **Requisito afectado:** RF-12.
- **Origen:** diseño del motor con rezago (ítem 34, 2.2): al revisar la ventana de índices de un ajuste.
- **Caso que lo detecta:** CP-273.
- **Severidad:** media. El alquiler queda actualizado de menos y el cronograma como aplicado, sin ningún aviso.
- **Pasos para reproducir:** un contrato IPC trimestral con el ajuste del 1 de abril y el IPC de enero, febrero y marzo cargados, sin el de abril; previsualizar o aplicar el ajuste.
- **Resultado esperado:** 400 `MISSING_INDEX_DATA` con el mes que falta (`missingPeriods: ['2025-04']`), o un ajuste provisorio con el estimado si lo hay y la inmobiliaria permite el pago a cuenta.
- **Resultado obtenido:** ajuste con tres meses de cuatro; el motor solo rechazaba una ventana sin ningún valor (DEF-20 y DEF-25 cubrieron ese caso, no el parcial).
- **Causa raíz:** `loadParams` consideraba completa cualquier ventana con al menos un valor; en las series de CVS y CER, de distinto largo, además usaba el menor de los dos.
- **Corrección:** cada mes de las series mensuales se exige por fecha; los faltantes se informan con el índice y los meses, y un mes se cubre con el estimado solo con `allowProvisional`. La caracterización cambia únicamente donde corrige una ventana parcial (el caso de CCP con series de distinto largo pasa a `MISSING_INDEX_DATA`).
- **Prueba de regresión:** CP-273 en `index-data/contract-adjustment.service.spec.ts` y casos de `contracts/contract-adjustment-paths.spec.ts`.
- **Evidencia rojo/verde:** regresión `68dc253` en rojo; corrección en `fc3f189`. PR [#153](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/153).

## DEF-28 — Cada corrida diaria suma el acumulado entero y vuelve a devengar lo condonado

- **Requisito afectado:** ninguno funcional; cálculo de mora (lo que debe un inquilino), ítem 35.
- **Origen:** al mover el cálculo de punitorios a un motor compartido (2.6).
- **Caso que lo detecta:** CP-360.
- **Severidad:** alta. Con el modo diario cada día se registraba una fila por el total de días de mora, así que la suma de las filas crecía de forma cuadrática; una fila condonada o ya cobrada no se descontaba y volvía a devengarse al día siguiente.
- **Pasos para reproducir:** monto fijo de 10 por día, una liquidación vencida; correr el cron dos días seguidos y sumar las filas, o condonar la fila y correr de nuevo.
- **Resultado esperado:** 100 el primer día y 10 el segundo (110 en total); nada nuevo tras condonar lo ya devengado.
- **Resultado obtenido:** 100 y 20 (120); el modo compuesto restaba solo las filas activas, de modo que lo condonado reaparecía.
- **Causa raíz:** `computePenalty` devolvía el devengo total para los modos simples y el scheduler lo registraba como si fuera la diferencia; la suma previa solo miraba filas activas.
- **Corrección:** el motor calcula lo devengado a la fecha sobre el saldo de cada día y el servicio registra la diferencia con todas las filas (activas, condonadas o cobradas).
- **Prueba de regresión:** CP-360 en `penalties/penalties.scheduler.def28.spec.ts` (en rojo, contra el cálculo anterior) y, ya corregido, en `penalties/penalties.scheduler.spec.ts` (devengo incremental) y `penalty-engine.spec.ts`.
- **Evidencia rojo/verde:** regresión `f05c17c` en rojo (contra el código anterior: 2 pruebas fallan y 34 pasan; se registra 110 en lugar de 10, y otra fila de 100 sobre una condonada); corrección en `400d1bc`. PR [#158](https://github.com/RomeV16/Proyecto-Final---Realfy/pull/158).

## DEF-29 — Los cobros devuelven el número del recibo sin la etiqueta impresa

- **Requisito afectado:** ninguno funcional; caja y cobros (ítem 36).
- **Origen:** revisión de la caja y cobros (3.1) al construir el estado de cuenta del locador (3.2).
- **Caso que lo detecta:** CP-450.
- **Severidad:** baja. El número que mostraba la pantalla coincidía con el impreso, pero salía de una copia de la regla en la web que podía desviarse de la de la API.
- **Pasos para reproducir:** con la serie de recibos por moneda, registrar un cobro en dólares y abrir el detalle de la liquidación o la lista de sus cobros.
- **Resultado esperado:** el cobro trae el número del recibo como se imprime (`USD-00000007`), igual que `GET /receipts`.
- **Resultado obtenido:** el cobro trae solo la serie (`RECIBO_COBRO_USD`) y el número entero (7); la web rearmaba la etiqueta con su propia copia de la regla.
- **Causa raíz:** la etiqueta impresa se armaba en el servicio de recibos y la respuesta del cobro no la incluía; la web duplicaba la regla para mostrarla.
- **Corrección:** `withReceiptLabel` arma la etiqueta en un solo lugar: el detalle de la liquidación, la lista de cobros y el cobro recién registrado devuelven `receipt.label`. La web muestra esa etiqueta y se quita su copia de la regla.
- **Prueba de regresión:** CP-450 en `apps/api/src/modules/liquidaciones/liquidaciones-cobros.def29.spec.ts`.
- **Evidencia rojo/verde:** regresión `9747812` en rojo (2 pruebas fallan: la etiqueta llega vacía en los tres cobros con recibo); corrección en `1201b92`.

## DEF-30 — La comisión del contrato no se guarda desde la pantalla y una guardada aparece sin tipo

- **Requisito afectado:** ninguno funcional; comisión del contrato (base de la cuenta corriente del locador, ítem 37).
- **Origen:** al sumar el honorario por gestión de reparaciones al formulario de comisión (3.2).
- **Caso que lo detecta:** CP-480.
- **Severidad:** media. La comisión pactada solo se podía cargar por la API; desde la pantalla guardar fallaba y el reparto de los cobros usaba el porcentaje de la inmobiliaria.
- **Pasos para reproducir:** en un contrato, abrir la comisión, elegir *Porcentaje fijo*, escribir 7 y guardar; o abrir un contrato con la comisión ya cargada.
- **Resultado esperado:** se guarda la comisión; una comisión guardada se muestra con su tipo y su porcentaje.
- **Resultado obtenido:** 400 `VALIDATION_ERROR` al guardar; una comisión guardada aparece con el tipo vacío.
- **Causa raíz:** el formulario mandaba `commissionType` y el porcentaje como número, y leía `commissionType` de la respuesta; la API usa `type` y el porcentaje como texto decimal.
- **Corrección:** el formulario usa `type` al leer y al guardar y manda el porcentaje como texto decimal.
- **Prueba de regresión:** CP-480 en `apps/web/src/components/contracts/commission-config.def30.test.tsx`.
- **Evidencia rojo/verde:** regresión `abb1338` en rojo (1 prueba falla: el tipo llega vacío); corrección en `bdb07a6`.

## DEF-65 — Un mail rechazado por Resend se informa como enviado

- **Requisito afectado:** envío de mails (ítem 43): invitaciones, liquidaciones, avisos al personal y, desde la mensajería, recibos y estados de cuenta.
- **Origen:** al montar el proveedor de mail de la bandeja de salida sobre `CommonEmailService` (PR 5.1).
- **Caso que lo detecta:** CP-630.
- **Severidad:** alta. Un mail que no salió (remitente sin verificar, dominio sin SPF/DKIM, destinatario inválido) quedaba como enviado: la bandeja de salida lo habría marcado `Sent` sin reintentar ni avisar.
- **Pasos para reproducir:** configurar `RESEND_API_KEY` con un remitente de un dominio sin verificar y mandar cualquier mail.
- **Resultado esperado:** el envío se informa como fallido con el código y el mensaje del rechazo.
- **Resultado obtenido:** `{ status: 'sent', id: 'unknown' }`.
- **Causa raíz:** el SDK de Resend (v6) no lanza ante un rechazo de la API: devuelve `{ data: null, error }`. El servicio solo trataba la excepción.
- **Corrección:** un `error` en la respuesta, o una respuesta sin id, es un envío fallido.
- **Prueba de regresión:** CP-630 en `apps/api/src/common/email/common-email.service.spec.ts`.
- **Evidencia rojo/verde:** regresión `e0040a7` en rojo (1 prueba falla: llega `status: 'sent'`); corrección en `435267e`.

## DEF-70 — Un renglón Descuento suma en el reparto del cobro

- **Requisito afectado:** ninguno funcional; reparto del cobro y cuenta corriente del locador (ítems 36 y 37).
- **Origen:** reconciliación sintética del ciclo mensual (3.5, ítem 45).
- **Caso que lo detecta:** CP-663 (la suite de reconciliación da diferencias en los contratos con devolución y con bonificación); regresión CP-660.
- **Severidad:** alta. Toda liquidación con un descuento (bonificación pactada, devolución al inquilino, corrección de un ajuste provisorio a su favor) se repartía mal: la comisión de una bonificación corría sobre el alquiler más el descuento, el neto de los locadores incluía el descuento y un cobro que saldaba la liquidación se repartía como parcial.
- **Pasos para reproducir:** liquidación de 330.000 de alquiler con una devolución de 12.000 (total 318.000); registrar un cobro de 318.000.
- **Resultado esperado:** reparto sobre 318.000: comisión 23.100 a la inmobiliaria y 294.900 a los locadores.
- **Resultado obtenido:** total del reparto 342.000, así que el cobro se trataba como parcial: 21.478,95 a la inmobiliaria y 296.521,05 a los locadores. Con una bonificación del 5 % sobre 520.000, comisión de 38.220 en lugar de 34.580.
- **Causa raíz:** la liquidación guarda el descuento en positivo y lo resta al calcular el total; el reparto sumaba todos los renglones sin mirar el tipo.
- **Corrección:** el renglón lleva su tipo al motor de reparto y un `Descuento` resta del total, de la base de la comisión y de la parte de su destino.
- **Prueba de regresión:** CP-660 en `apps/api/src/modules/cash/payment-settlement.service.spec.ts` y `packages/shared/src/settlement-engine/settlement-engine.spec.ts`; CP-663 en `packages/shared/src/reconciliation/reconciliation.characterization.spec.ts`.
- **Evidencia rojo/verde:** regresión `058a4c6` en rojo (1 prueba falla y 12 pasan); corrección en `8b50778`. Contra el reparto anterior, la suite de reconciliación da 18 diferencias en recibos y estados.

## DEF-71 — La compensación sin importe deja corto al locador compensado

- **Requisito afectado:** ninguno funcional; compensaciones entre locadores (ítem 36) y estado de cuenta (ítem 37).
- **Origen:** reconciliación sintética del ciclo mensual (3.5, ítem 45).
- **Caso que lo detecta:** CP-663; regresión CP-661.
- **Severidad:** alta. En cada compensación sin importe el locador compensado perdía la comisión (que ya tenía descontada) y quien cobró se quedaba con esa diferencia. La inmobiliaria registra unas quince compensaciones por mes.
- **Pasos para reproducir:** cobro de 100.000 de un contrato con A y B al 50 %, recibido por un locador; compensar a A desde X, otro locador, sin importe.
- **Resultado esperado:** se compensan 50.000 (lo que A figuraba teniendo en mano: su parte de 46.500 más la comisión de 3.500 que debía); A queda con 46.500 a favor y X con −50.000, como en la planilla de la inmobiliaria, donde el locador que recibe la transferencia de otro inquilino responde por todo lo que recibió.
- **Resultado obtenido:** se compensaban 46.500; A quedaba con 43.000 y X con −46.500. El ejemplo de ADR-0009 daba el resultado esperado para A pero los números de CP-401 y CP-468 fijaban el del defecto.
- **Causa raíz:** el importe por defecto era la parte neta de A en el reparto, sin la deuda que el cobro le había dejado.
- **Corrección:** `compensationDefault` en el motor de reparto: la parte del locador más lo que debía por ese cobro (su parte menos su saldo); el servicio lo usa como importe por defecto. Se corrigen los esperados de CP-401 y CP-468 y el ejemplo de ADR-0009.
- **Prueba de regresión:** CP-661 en `apps/api/src/modules/cash/compensations.service.spec.ts` y `packages/shared/src/settlement-engine/settlement-engine.spec.ts`; CP-401 y CP-468 en la suite e2e.
- **Evidencia rojo/verde:** regresión `9e20cbe` en rojo (1 prueba falla y 6 pasan: 46.500 en lugar de 50.000); corrección en `a3a30ef`.

## DEF-72 — La compensación se asienta el día en que se carga

- **Requisito afectado:** ninguno funcional; estado de cuenta del locador (ítem 37).
- **Origen:** reconciliación sintética del ciclo mensual (3.5, ítem 45), al cargar en noviembre una compensación de un cobro de julio.
- **Caso que lo detecta:** CP-667; regresión CP-662.
- **Severidad:** media. Una compensación cargada después del cierre del mes caía en el estado del mes de carga: el estado del mes del cobro de los dos locadores quedaba descuadrado y no había forma de corregirlo. La planilla de la inmobiliaria se arma con un atraso mediano de tres semanas.
- **Pasos para reproducir:** registrar un cobro con fecha 8 de enero recibido por un locador y, otro mes, compensarlo.
- **Resultado esperado:** los asientos de la compensación con la fecha del cobro (o la que se indique), en el estado de enero.
- **Resultado obtenido:** los asientos con la fecha del día de la carga.
- **Causa raíz:** el servicio tomaba siempre `todayInAR()` y el alta no aceptaba fecha.
- **Corrección:** `POST /compensations` acepta `date`; sin ella, los asientos van con la fecha del cobro. La entrega de custodia sigue con la del día salvo que se indique otra.
- **Prueba de regresión:** CP-662 en `apps/api/src/modules/cash/compensations.service.spec.ts`; CP-667 en `apps/api/test/e2e/reconciliacion.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `df2744d` en rojo (1 prueba falla y 7 pasan: los asientos salen con la fecha de hoy); corrección en `13d8da3`.

## DEF-73 — El primer mes de un contrato que empieza a mitad de mes no se reparte

- **Requisito afectado:** ninguno funcional; reparto del cobro y cuenta corriente del locador (ítems 36 y 37).
- **Origen:** reconciliación de punta a punta por la API (3.5, ítem 45), con el contrato que empieza el 15 de julio.
- **Caso que lo detecta:** CP-666; regresión CP-668.
- **Severidad:** alta. El cobro del primer mes (el proporcional) de todo contrato nuevo que no empieza el día 1 quedaba sin reparto: sin comisión, sin asientos en la cuenta corriente del locador y fuera de su estado de cuenta.
- **Pasos para reproducir:** contrato que empieza el 15 de julio; generar julio, enviar y registrar el cobro.
- **Resultado esperado:** el cobro se reparte entre los locadores vigentes al día de inicio.
- **Resultado obtenido:** el reparto queda con el error `SETTLEMENT_LESSOR_SHARES` (los porcentajes suman 0) y no deja asientos.
- **Causa raíz:** el reparto, la compensación, la boleta pagada por la inmobiliaria y los locadores del recibo en PDF leían los locadores el día 1 del mes; los del contrato rigen desde su inicio. Solo el generador de liquidaciones contemplaba el caso.
- **Corrección:** `lessorsDateFor` (el día 1 o, si el contrato empieza después, su inicio), usado en esos cuatro lugares y en el generador.
- **Prueba de regresión:** CP-668 en `apps/api/src/modules/cash/payment-settlement.service.spec.ts` y `contracts/contract-parties.spec.ts`; C11 de `apps/api/test/e2e/reconciliacion.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `d2a7af9` en rojo (1 prueba falla y 13 pasan: `SETTLEMENT_LESSOR_SHARES`); corrección en `0fae979`.

## DEF-80 — Guardar los valores por defecto pisa las convenciones de depósitos con las de fábrica

- **Requisito afectado:** ninguno funcional; valores por defecto de la inmobiliaria y depósitos de contratos (ítem 40).
- **Origen:** al sumar la sección Ventas al formulario de valores por defecto (5.6).
- **Caso que lo detecta:** CP-805.
- **Severidad:** media. Quien cambiaba cualquier valor en Configuración y guardaba perdía, sin aviso, quién guarda el depósito por defecto, el plazo de devolución y la conformidad del locador: la API los reemplazaba por los de fábrica.
- **Pasos para reproducir:** cargar por la API `operationalDefaults.deposits` con valores distintos de los de fábrica (por ejemplo, plazo de devolución de 45 días), abrir *Configuración → Valores por defecto*, cambiar el día de vencimiento y guardar; volver a leer los valores.
- **Resultado esperado:** las convenciones de depósitos quedan como estaban.
- **Resultado obtenido:** vuelven a los valores de fábrica (30 días, el locador, sin conformidad).
- **Causa raíz:** el formulario no edita `deposits` y el cuerpo que arma (`operationalDefaultsFromForm`) no lo incluye; el `PUT` reemplaza el objeto entero y completa lo que falta con los valores de fábrica.
- **Corrección:** al guardar, la pantalla reenvía las convenciones de depósitos tal como estaban guardadas.
- **Prueba de regresión:** CP-805 en `apps/web/src/components/settings/operational-defaults-form.def80.test.tsx`.
- **Evidencia rojo/verde:** regresión `36132f7` en rojo (1 prueba falla: el cuerpo llega sin `deposits`); corrección en `1be5b3a`.

## DEF-95 — El documento de casos de uso quedó con marcas de conflicto de un merge

- **Requisito afectado:** ninguno funcional; documentación de casos de uso (CU-44, CU-46 y CU-47).
- **Origen:** el merge de ventas y llaves (5.6) sobre la mensajería saliente (5.2) dejó `<<<<<<<`, `=======` y `>>>>>>>` dentro de `docs/tesis/02-roles-y-casos-uso.md`.
- **Caso que lo detecta:** `apps/api/test/unit/docs-integrity.spec.ts`.
- **Severidad:** baja. El documento se leía con marcas de git en medio y la numeración de los casos de uso parecía duplicada; no afectaba al sistema.
- **Pasos para reproducir:** buscar líneas que empiecen con `<<<<<<<`, `=======` o `>>>>>>>` en `docs/**/*.md`.
- **Resultado esperado:** ningún documento tiene marcas de conflicto.
- **Resultado obtenido:** tres marcas en `tesis/02-roles-y-casos-uso.md`.
- **Causa raíz:** un conflicto de texto (las dos ramas agregaron una sección a continuación del mismo caso de uso) se resolvió sin quitar las marcas.
- **Corrección:** se quitaron las marcas y se conservaron las dos secciones.
- **Prueba de regresión:** `apps/api/test/unit/docs-integrity.spec.ts` (ningún `.md` de `docs/` puede tener marcas de conflicto).
- **Evidencia rojo/verde:** regresión `00468e8` en rojo (1 prueba falla: tres marcas); corrección en `2720074`.

## DEF-105 — Una unidad con consumo 0 frena el reparto por consumo de toda la boleta

- **Requisito afectado:** reparto de boletas de servicios entre contratos (ítem 35, ADR-0008).
- **Origen:** al preparar la migración del piloto (edificios con una boleta para varias unidades).
- **Caso que lo detecta:** CP-1130.
- **Severidad:** media. Una unidad vacía (consumo 0) hacía que ninguna unidad recibiera su parte y la boleta quedaba sin repartir, con el motivo equivocado (`MissingConsumption`).
- **Pasos para reproducir:** repartir una boleta de 900 entre dos contratos con regla por consumo y consumos 0 y 100.
- **Resultado esperado:** la unidad en 0 no paga y la otra paga la boleta (900).
- **Resultado obtenido:** ninguna parte; las dos reglas figuran como `MissingConsumption`.
- **Causa raíz:** el motor tomaba "consumo mayor que 0" como "dato conocido", y confundía un 0 declarado con un dato faltante.
- **Corrección:** un 0 declarado es un dato (la unidad no paga); solo si todo el consumo es 0 no hay con qué repartir y se informa `MissingConsumption`.
- **Prueba de regresión:** CP-1130 y CP-1131 en `packages/shared/src/charge-split/charge-split.spec.ts`; CP-1148 en `apps/api/test/e2e/boletas-y-reglas.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `b41300a` en rojo (2 pruebas fallan); corrección en `36ddd5a`.

## DEF-106 — El consumo de las unidades sin contrato con regla se ignora y las demás pagan de más

- **Requisito afectado:** reparto de boletas de servicios entre contratos (ítem 35, ADR-0008).
- **Origen:** al revisar el reparto por consumo para cargarlo desde la pantalla.
- **Caso que lo detecta:** CP-1133.
- **Severidad:** alta, es dinero del inquilino. Con una boleta sin consumo total, las unidades con regla se repartían toda la boleta aunque otras unidades (vacías o sin regla) hubieran consumido.
- **Pasos para reproducir:** cargar una boleta de 1.000 con consumos 100 (unidad con regla) y 100 (unidad sin contrato), sin consumo total.
- **Resultado esperado:** la unidad con regla paga 500.
- **Resultado obtenido:** paga 1.000.
- **Causa raíz:** el total de consumo se calculaba solo con las unidades que tienen regla; el consumo de las demás unidades cargadas no entraba.
- **Corrección:** el total es el mayor entre el consumo declarado y la suma de todas las unidades cargadas (`billConsumption`). Además, cada unidad debe ser del edificio del servicio (`UNIT_NOT_IN_BUILDING`) y no puede repetirse.
- **Prueba de regresión:** CP-1133 en `apps/api/src/modules/services/service-bills.service.spec.ts`; CP-1148 y CP-1150 en `apps/api/test/e2e/boletas-y-reglas.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `af9f81e` en rojo (1 prueba falla: 1000.00 en vez de 500.00); corrección en `af3d3ff`.

## DEF-107 — Corregir una boleta en la planilla del mes borra su consumo por unidad, importe sin descuento y notas

- **Requisito afectado:** carga de boletas del mes (ítem 35, 2.4).
- **Origen:** al agregar el consumo por unidad a la planilla.
- **Caso que lo detecta:** CP-1139.
- **Severidad:** alta. La carga masiva reemplaza la fila completa y la planilla enviaba solo importe, vencimiento, cuota y consumo total: al corregir el importe de una boleta ya cargada, la API dejaba en blanco el consumo por unidad, el importe sin descuento y las notas, y el reparto por consumo se perdía.
- **Pasos para reproducir:** cargar por la API una boleta con `unitConsumptions`, `nominalAmount` y `notes`; en *Boletas del mes* cambiar solo el importe y guardar.
- **Resultado esperado:** los demás datos de la boleta se conservan.
- **Resultado obtenido:** quedan en blanco.
- **Causa raíz:** la planilla no reenviaba los datos que no edita.
- **Corrección:** la planilla reenvía el consumo por unidad (ahora editable), el importe sin descuento y las notas de la boleta cargada.
- **Prueba de regresión:** CP-1139 en `apps/web/src/components/service-bills/monthly-service-bills.def107.test.tsx`.
- **Evidencia rojo/verde:** regresión `60d436f` en rojo (1 prueba falla: el cuerpo no trae esos datos); corrección en `fc17ff0`.

## DEF-115 — Aplicar un ajuste no ve los índices de sistema

- **Requisito afectado:** RF-12 (ajuste de alquileres) y RF-14 (índices publicados).
- **Origen:** ensayo general del primer ciclo sobre la copia de la inmobiliaria piloto, donde todos los índices los carga el lector diario como datos de sistema (`__system__`).
- **Caso que lo detecta:** CP-1200 a CP-1204.
- **Severidad:** bloqueante. Con los índices solo de sistema ningún ajuste se podía aplicar: "Ajustes del mes" los daba por listos y al aplicarlos los salteaba con `MISSING_INDEX_DATA`; el barrido diario los dejaba pendientes y la corrección de provisorios esperaba para siempre un oficial ya publicado.
- **Pasos para reproducir:** cargar el IPC de enero y febrero solo con `tenantId = __system__`; contrato IPC trimestral desde enero con el ajuste de abril vencido; `POST /adjustments/preview-batch` con `2026-04` y después `POST /adjustments/apply-batch` con ese contrato.
- **Resultado esperado:** la previsualización y la aplicación usan los mismos índices (los propios más los de sistema, con prioridad para los propios) y el ajuste se aplica.
- **Resultado obtenido:** previsualización `ready`; aplicación `skipped` con `MISSING_INDEX_DATA` y los dos meses como faltantes.
- **Causa raíz:** la aplicación, el barrido y la corrección calculan dentro de una transacción y leen los índices con ese cliente, que pasa por la extensión de aislamiento. En las lecturas la extensión reemplazaba el filtro `tenantId in [inmobiliaria, __system__]` de `IndexDataService.getForPeriod` por `tenantId = inmobiliaria`. La previsualización lee con el cliente base y por eso sí los veía.
- **Corrección:** la extensión conserva, en los modelos con filas de sistema (`SYSTEM_SHARED_MODELS`, hoy solo `IndexData`), un filtro de lectura que pide la inmobiliaria actual y/o `__system__` y nada más; cualquier otro valor se sigue reemplazando por la inmobiliaria actual y las escrituras no cambian (ADR-0006). Se revisaron los demás lectores de datos de sistema: el listado, el último valor por índice, los estimados reemplazados, los punitorios con tasa BNA y la previsualización leen por el cliente base con el filtro explícito y no estaban afectados.
- **Prueba de regresión:** CP-1200 a CP-1203 en `apps/api/test/e2e/ajuste-masivo.e2e-spec.ts` y CP-1204 en `apps/api/test/unit/prisma-tenant.extension.spec.ts`.
- **Evidencia rojo/verde:** regresión `082a069` en rojo (4 e2e fallan: tres `MISSING_INDEX_DATA` y una corrección en espera; 2 unitarias fallan: el filtro de sistema se pisa); corrección en `f42b4d2`.

## DEF-125 — El importador empareja historial y cronograma por número de período sin mirar la fecha

- **Requisito afectado:** ninguno funcional; importación desde el sistema anterior (ítem 39, paso M7) y ajustes del mes.
- **Origen:** ensayo general del ciclo C1 sobre una copia de los datos de la inmobiliaria piloto.
- **Caso que lo detecta:** CP-1243; regresión CP-1240 a CP-1245.
- **Severidad:** alta. Quedaban aplicados períodos futuros o desalineados con la fecha de sus ajustes: el ajuste de un mes que correspondía no aparecía en "Ajustes del mes" y la ventana del siguiente arrancaba en una fecha sin ajuste.
- **Pasos para reproducir:** lote con un contrato trimestral que empieza el 1/9 y un ajuste en el historial con fecha 1/10 y `periodNumber` 1.
- **Resultado esperado:** el período se deriva de la fecha del ajuste; si la fecha no cae en el calendario del contrato (o todavía no llegó) la fila falla con `ADJUSTMENT_HISTORY_INVALID`.
- **Resultado obtenido:** el período 1 del cronograma (1/12) quedaba `Applied` y la vista previa de diciembre no lo listaba.
- **Causa raíz:** `importedSchedule` marcaba aplicados los períodos cuyo número figuraba en el historial y `checkAdjustmentHistory` sólo validaba el encadenado de montos, nunca la fecha.
- **Corrección:** `adjustmentPeriodFor` cuenta los meses calendario desde el inicio sobre la duración del período; `checkAdjustmentHistory` reemplaza el número del lote por el derivado y rechaza fechas fuera del calendario, futuras o repetidas.
- **Prueba de regresión:** CP-1240 a CP-1242 en `apps/api/src/modules/import-export/batch/contract-import-rules.spec.ts`; CP-1243 a CP-1245 en `apps/api/test/e2e/import-batches-cronograma.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `6bb3b19` en rojo (5 pruebas unitarias y 3 e2e fallan); corrección en `aa6f561`.

## DEF-126 — Los períodos vencidos sin historial quedan salteados y no se pueden aplicar nunca

- **Requisito afectado:** ninguno funcional; importación (paso M7) y ajuste masivo del mes (FB-23).
- **Origen:** ensayo general del ciclo C1.
- **Caso que lo detecta:** CP-1246; regresión CP-1246 a CP-1248.
- **Severidad:** alta. Un contrato cuyo ajuste ya había vencido al importarlo no podía ajustarse: `calculate` responde `SCHEDULE_NOT_PENDING`, la vista previa del mes no lo lista y el ajuste siguiente juntaba dos períodos.
- **Pasos para reproducir:** contrato trimestral con historial hasta el segundo ajuste y el tercer período ya vencido; consultar la vista previa de ese mes.
- **Resultado esperado:** los períodos posteriores al último ajuste del historial quedan pendientes (atrasados y aplicables); los anteriores sin historial, y todos los de un contrato sin historial, quedan como estaban definidos.
- **Resultado obtenido:** todo período vencido sin historial quedaba `Skipped`.
- **Causa raíz:** `importedSchedule` salteaba todo período vencido que no estuviera en el historial, sin distinguir los posteriores al último ajuste.
- **Corrección:** `importedSchedule` deja `Pending` lo posterior al último ajuste aunque esté vencido. El cobro retroactivo de un ajuste atrasado no se decide en la importación: lo resuelve el flujo de ajuste (ADR-0011).
- **Prueba de regresión:** CP-1246 a CP-1248 en `contract-import-rules.spec.ts` y `import-batches-cronograma.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `6bb3b19` en rojo (2 pruebas unitarias y 2 e2e fallan; CP-1248 es una guarda que ya pasaba); corrección en `aa6f561`.

## DEF-127 — Reenviar el lote con el ajuste en el historial no pasa el período del cronograma a aplicado

- **Requisito afectado:** ninguno funcional; importación idempotente (ADR-0015).
- **Origen:** ensayo general del ciclo C1.
- **Caso que lo detecta:** CP-1249; regresión CP-1249 y CP-1250.
- **Severidad:** alta. La corrección del dato en el lote (agregar el ajuste que faltaba) no llegaba al cronograma: el ajuste figuraba en el historial y el período seguía salteado o pendiente.
- **Pasos para reproducir:** importar un contrato con el último período vencido sin historial y reenviar el lote con ese ajuste agregado.
- **Resultado esperado:** el período queda `Applied` y los siguientes `Pending`; reenviar otra vez es `SinCambios`.
- **Resultado obtenido:** el cronograma guardado no se tocaba.
- **Causa raíz:** `addMissingSchedule` sólo agregaba los períodos que faltaban.
- **Corrección:** `syncSchedule` y `planScheduleSync` reconcilian el cronograma con el que sale del lote: corrigen estado y fecha de pendientes y salteados, y no tocan los aplicados que tienen un ajuste detrás ni los calculados.
- **Prueba de regresión:** CP-1249 y CP-1250 en `import-batches-cronograma.e2e-spec.ts`; CP-1255 en `contract-import-rules.spec.ts`.
- **Evidencia rojo/verde:** regresión `6bb3b19` en rojo (CP-1249 falla; CP-1250 es una guarda que ya pasaba); corrección en `aa6f561`.

## DEF-128 — Reenviar el lote con otro período de ajuste no reconstruye el cronograma pendiente

- **Requisito afectado:** ninguno funcional; importación idempotente (ADR-0015).
- **Origen:** ensayo general del ciclo C1.
- **Caso que lo detecta:** CP-1251; regresión CP-1251 a CP-1253.
- **Severidad:** media. Se mezclaban fechas viejas y nuevas y quedaba el mismo mes duplicado, uno aplicado y otro pendiente.
- **Pasos para reproducir:** importar un contrato con ajuste cuatrimestral o semestral y reenviarlo como trimestral.
- **Resultado esperado:** se reconstruyen los pendientes con el período nuevo, sin tocar los aplicados.
- **Resultado obtenido:** los períodos existentes conservaban su fecha y sólo se agregaban los que faltaban.
- **Causa raíz:** la misma que DEF-127: el cronograma existente no se reconciliaba.
- **Corrección:** `planScheduleSync` actualiza la fecha de los pendientes y salteados, quita los pendientes que el calendario nuevo ya no tiene y no toca los aplicados con ajuste ni los aplicados por el flujo de ajuste.
- **Prueba de regresión:** CP-1251 a CP-1253 en `import-batches-cronograma.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `6bb3b19` en rojo (CP-1251 a CP-1253 fallan); corrección en `aa6f561`.

## DEF-129 — Reenviar el lote no corrige los ajustes ya cargados con el número de período equivocado

- **Requisito afectado:** ninguno funcional; importación idempotente (ADR-0015).
- **Origen:** ensayo general del ciclo C1; sale de corregir DEF-125 sobre los contratos que ya estaban cargados.
- **Caso que lo detecta:** CP-1254; regresión CP-1254 y CP-1256.
- **Severidad:** media. Con el período derivado de la fecha, reenviar el lote habría creado un ajuste nuevo por cada fecha y dejado los viejos, con el cronograma de la carga anterior.
- **Pasos para reproducir:** contrato importado antes con números de período que no corresponden a las fechas de sus ajustes; reenviar el lote.
- **Resultado esperado:** los ajustes importados pasan al período de su fecha sin duplicarse y el cronograma queda como el calendario indica.
- **Resultado obtenido:** los ajustes viejos se conservaban en el período equivocado.
- **Causa raíz:** los ajustes se emparejaban por número de período.
- **Corrección:** `misplacedImportedAdjustments` detecta los ajustes importados (nota `Imported`, no provisorios) cuya fecha figura en el historial con otro período; se quitan y se vuelven a crear en el período que corresponde.
- **Prueba de regresión:** CP-1254 en `import-batches-cronograma.e2e-spec.ts`; CP-1256 en `contract-import-rules.spec.ts`.
- **Evidencia rojo/verde:** regresión `6bb3b19` en rojo (CP-1254 falla); corrección en `aa6f561`.

## DEF-130 — La liquidación generada antes del día del ajuste sale con el alquiler anterior

- **Requisito afectado:** RF-12 (ajuste del alquiler) y la generación de liquidaciones (ADR-0010, ADR-0011).
- **Origen:** ensayo general del primer ciclo en sombra (liquidación de diciembre) sobre una copia local de la base de la inmobiliaria piloto; la regresión usa un contrato sintético (IPC trimestral desde el 1/9/2026, $100.000, rezago 2).
- **Caso que lo detecta:** CP-1260 y CP-1261.
- **Severidad:** alta. La inmobiliaria liquida alrededor del 20 del mes anterior con el ajuste que rige desde el 1; el sistema generaba ese mes con el alquiler anterior y aplicaba el ajuste recién el día 1, así que el mes del ajuste no se cobraba nunca.
- **Pasos para reproducir:** cargar el IPC de septiembre y octubre; generar diciembre (`POST /liquidaciones/generate` o el proceso diario del 21/11).
- **Resultado esperado:** diciembre con el alquiler ajustado (105.060) y el cronograma del 1/12 aplicado.
- **Resultado obtenido:** diciembre con 100.000 y el ajuste pendiente.
- **Causa raíz:** el alquiler del período sale de los ajustes ya aplicados y nadie aplicaba antes los que vencen dentro del mes que se liquida.
- **Corrección:** la generación aplica primero, cada uno en su transacción, los ajustes pendientes con fecha hasta el fin del mes (`applyDueAdjustments` con origen `generation`) y los informa en `adjustments`.
- **Prueba de regresión:** CP-1260 y CP-1261 en `apps/api/test/e2e/ajuste-del-mes-en-la-liquidacion.e2e-spec.ts`; CP-1260 en `liquidaciones-generacion.spec.ts`.
- **Evidencia rojo/verde:** regresión `af6442c` en rojo (2 pruebas fallan: diciembre sale con 100.000); corrección en `e6e4187`.

## DEF-131 — El proceso diario genera las liquidaciones antes de leer los índices y de aplicar los ajustes del día

- **Requisito afectado:** RF-12; procesos diarios.
- **Origen:** el mismo ensayo, al revisar la hora de los procesos.
- **Caso que lo detecta:** CP-1262.
- **Severidad:** media. El día en que se publica el índice la generación (06:00) corría a la par de la lectura de índices (06:00) y antes de los ajustes (07:00).
- **Pasos para reproducir:** leer la expresión `@Cron` de los tres procesos.
- **Resultado esperado:** la generación corre después de la lectura de índices y de los ajustes del día.
- **Resultado obtenido:** 06:00, la misma hora que la lectura de índices.
- **Causa raíz:** la hora se fijó sin mirar la dependencia.
- **Corrección:** la generación pasa a las 07:30 de Buenos Aires.
- **Prueba de regresión:** CP-1262 en `apps/api/src/modules/liquidaciones/liquidaciones.scheduler.spec.ts`.
- **Evidencia rojo/verde:** regresión `9e5e7ec` en rojo (1 prueba falla: 360 no es mayor que 420); corrección en `bfa318f`.

## DEF-132 — Sin el índice del ajuste, la liquidación sale con el alquiler anterior sin aviso y se puede aprobar

- **Requisito afectado:** RF-12; ADR-0011 (un dato faltante es un error visible).
- **Origen:** ensayo general del primer ciclo en sombra (liquidación de diciembre) sobre una copia local de la base de la inmobiliaria piloto; la regresión usa un contrato sintético (IPC trimestral desde el 1/9/2026, $100.000, rezago 2).
- **Caso que lo detecta:** CP-1263 a CP-1265.
- **Severidad:** alta. Con el índice todavía sin publicar el mes salía con el alquiler anterior, sin ninguna advertencia, y se podía aprobar y enviar.
- **Pasos para reproducir:** cargar solo el IPC de septiembre; generar diciembre; pasar a revisión y aprobar.
- **Resultado esperado:** la generación informa el ajuste pendiente; la liquidación lleva la advertencia bloqueante `ADJUSTMENT_PENDING` y aprobarla responde 409. Con estimado y pago a cuenta activo rige ADR-0011 (provisorio). Un ajuste a mitad de mes con `DesdePeriodoSiguiente` bloquea el mes siguiente.
- **Resultado obtenido:** sin advertencia; se aprueba.
- **Causa raíz:** ADR-0011 no definía qué hace la liquidación con un ajuste pendiente y la generación no lo miraba.
- **Corrección:** `warnings` calculadas al leer (detalle, listado y resultado de la generación, con `adjustmentPending`) por los ajustes sin aplicar que empiezan a regir en el período, y la aprobación (también en lote) bloqueada con 409 `ADJUSTMENT_PENDING`; un ajuste atrasado de meses anteriores no bloquea (`2044134`).
- **Prueba de regresión:** CP-1263 a CP-1265 en `ajuste-del-mes-en-la-liquidacion.e2e-spec.ts`; `adjustment-pending.spec.ts`; `liquidacion-detail.screen.test.tsx` y `liquidacion-list.screen.test.tsx` en la web.
- **Evidencia rojo/verde:** regresión `0f19ba5` en rojo (3 pruebas fallan: sin `warnings` ni `adjustmentPending`); corrección en `a4900de`.

## DEF-133 — Un ajuste aplicado después de generar el borrador no cambia el borrador

- **Requisito afectado:** RF-12.
- **Origen:** ensayo general del primer ciclo en sombra (liquidación de diciembre) sobre una copia local de la base de la inmobiliaria piloto; la regresión usa un contrato sintético (IPC trimestral desde el 1/9/2026, $100.000, rezago 2).
- **Caso que lo detecta:** CP-1266 a CP-1268.
- **Severidad:** alta. Después de aplicar el ajuste había que borrar y regenerar a mano cada borrador (el procedimiento del ensayo lo pedía antes del cron del 21/11).
- **Pasos para reproducir:** generar diciembre sin el IPC de octubre; cargar un cargo a mano; cargar octubre y aplicar el ajuste (Ajustes del mes, la corrida del día siguiente o calcular y aplicar desde el contrato).
- **Resultado esperado:** el borrador pasa a 105.060 de alquiler, conserva el cargo y no lleva cobro retroactivo.
- **Resultado obtenido:** sigue con 100.000.
- **Causa raíz:** aplicar un ajuste no avisaba a las liquidaciones.
- **Corrección:** `ContractAdjustmentService.onApplied`/`notifyApplied` después de confirmar el ajuste; las liquidaciones en Borrador o En Revisión desde el mes del ajuste rehacen sus renglones de alquiler, primer mes diferido y bonificación con el mismo armado de la generación y conservan los demás.
- **Prueba de regresión:** CP-1266 a CP-1268 en `ajuste-del-mes-en-la-liquidacion.e2e-spec.ts`; `liquidaciones-recalculo.spec.ts`, `contract-adjustment.service.spec.ts` y `contract-adjustment-paths.spec.ts`.
- **Evidencia rojo/verde:** regresión `34dc6f5` en rojo (3 pruebas fallan: el borrador queda en 105.000 de total); corrección en `f1c2dd6`.

## DEF-134 — Un ajuste aplicado después de emitir la liquidación del mes se pierde

- **Requisito afectado:** RF-12; ADR-0010 (convenciones pactables) y ADR-0011.
- **Origen:** ensayo general del primer ciclo en sombra (liquidación de diciembre) sobre una copia local de la base de la inmobiliaria piloto; la regresión usa un contrato sintético (IPC trimestral desde el 1/9/2026, $100.000, rezago 2). En el ensayo, tres contratos quedaban con diciembre sin ajuste y enero ajustado.
- **Caso que lo detecta:** CP-1269 a CP-1272.
- **Severidad:** alta. El mes emitido con el alquiler anterior no se recuperaba nunca.
- **Pasos para reproducir:** diciembre emitido a 100.000; aplicar el ajuste del 1/12; generar enero.
- **Resultado esperado:** con la convención `Retroactivo` (de fábrica) la diferencia de diciembre queda como cargo `AjusteRetroactivo` y entra en enero (110.120 = 105.060 + 5.060), comisionable y a favor del locador; con `SinRetroactivo` enero sale ajustado sin cargo.
- **Resultado obtenido:** ningún cargo; enero sale ajustado sin la diferencia.
- **Causa raíz:** la corrección retroactiva de ADR-0011 cubre solo provisorio contra oficial; no había regla para un ajuste aplicado tarde.
- **Corrección:** convención `lateAdjustmentBilling` (valor por defecto de la inmobiliaria, columna en la versión de reglas, migraciones `20261103193255_enums_ajuste_tardio` y `20261103193256_ajuste_tardio`); al aplicarse el ajuste, la diferencia por mes emitido (alquiler neto de bonificaciones con el ajuste menos sin él) va al centro de carga, una vez por ajuste y mes.
- **Prueba de regresión:** CP-1269 a CP-1271 en `ajuste-del-mes-en-la-liquidacion.e2e-spec.ts`; `liquidaciones-recalculo.spec.ts`, `charges.service.spec.ts`; CP-1272 en `packages/shared/src/schemas/contract-rules.schema.spec.ts`; verificación de ensayo `checks/26_ajuste_tardio.sql`.
- **Evidencia rojo/verde:** regresión `dfa7fb6` en rojo (3 pruebas fallan: no hay cargo y la convención no existe); corrección en `57a9bf2`.

## DEF-135 — La prórroga de palabra de un contrato importado crea pendientes ya cubiertos por el historial de ajustes

- **Requisito afectado:** RF-12, ajuste periódico del alquiler; prórroga de palabra (ítem 40).
- **Origen:** ensayo general del ciclo de diciembre sobre la copia de la inmobiliaria piloto.
- **Caso que lo detecta:** CP-1280.
- **Severidad:** alta. Registrar la prórroga de un contrato importado cuyo historial siguió después del fin pactado dejaba el contrato sin poder ajustarse: el lote del mes respondía 409.
- **Pasos para reproducir:** contrato activo importado con fin pactado vencido y ajustes históricos hasta después de ese fin; `POST /contracts/:id/oral-extension`; `POST /adjustments/apply-batch` del mes.
- **Resultado esperado:** los ajustes pendientes arrancan después del último ajuste efectivamente aplicado, historial incluido.
- **Resultado obtenido:** pendientes con períodos y fechas ya registrados en el historial; al aplicar, el índice único `(contractId, periodNumber, isProvisional)` rechazaba el ajuste.
- **Causa raíz:** `rebuildPendingSchedule` tomaba como ancla el último período no pendiente del cronograma y no miraba `contract_adjustments`, que en un contrato importado puede ir más allá del cronograma.
- **Corrección:** el ancla es el período más reciente entre el cronograma resuelto y el historial de ajustes.
- **Prueba de regresión:** CP-1280 (`prorroga-y-lote.e2e-spec.ts`) y CP-1286 (`contract-rules-lifecycle.spec.ts`).
- **Evidencia rojo/verde:** regresión `926b33c` en rojo (las pruebas unitarias y CP-1280 fallan: los pendientes repiten los períodos 4 a 6); corrección en `edf8482`.

## DEF-136 — `apply-batch` no aísla los errores no HTTP y un contrato corta el lote con 409 sin informe por contrato

- **Requisito afectado:** RF-12 y FB-23, aplicación masiva de los ajustes del mes.
- **Origen:** ensayo general del ciclo de diciembre sobre la copia de la inmobiliaria piloto.
- **Caso que lo detecta:** CP-1281.
- **Severidad:** media. Quien aplicaba el lote veía un error global aunque los contratos anteriores ya estuvieran aplicados (cada uno en su transacción): el resultado no decía qué se había hecho.
- **Pasos para reproducir:** `POST /adjustments/apply-batch` con varios contratos, uno de los cuales viola un índice único al aplicarse.
- **Resultado esperado:** cada contrato informa su resultado; el lote nunca oculta lo ya aplicado.
- **Resultado obtenido:** 409 `CONFLICT` para todo el lote, sin informe por contrato.
- **Causa raíz:** `AdjustmentBatchService.apply` relanzaba cualquier error que no fuera una `HttpException`.
- **Corrección:** el contrato que falla se informa con `result: error` y su código (`CONFLICT` para el índice único, `ADJUSTMENT_FAILED` para el resto) y el lote sigue con los demás; el error se registra en el log.
- **Prueba de regresión:** CP-1281 (`prorroga-y-lote.e2e-spec.ts`) y CP-1286 (`adjustment-batch.service.spec.ts`).
- **Evidencia rojo/verde:** regresión `926b33c` en rojo (el lote responde 409 y la prueba unitaria recibe el error); corrección en `42d0e6a`.

## DEF-137 — Sin cronograma aplicado, el primer ajuste acumula la inflación desde el inicio del contrato aunque el alquiler importado ya esté actualizado

- **Requisito afectado:** RF-12, ajuste periódico del alquiler; ADR-0010 y ADR-0011.
- **Origen:** ensayo general del ciclo de diciembre sobre la copia de la inmobiliaria piloto.
- **Caso que lo detecta:** CP-1282.
- **Severidad:** alta. Un contrato importado sin historial, con los períodos vencidos salteados, calculaba su primer ajuste con la inflación de dos años (más de 70 %) sobre un alquiler que la inmobiliaria ya había actualizado.
- **Pasos para reproducir:** contrato importado sin historial, todos los períodos vencidos en `Skipped`; prórroga de palabra; `POST /adjustments/preview-batch` del mes del primer pendiente.
- **Resultado esperado:** la ventana arranca en la fecha desde la que rige el alquiler vigente.
- **Resultado obtenido:** la ventana arrancaba en el inicio del contrato (veintitrés meses de índice en la prueba).
- **Causa raíz:** `resolveAdjustmentWindow` solo miraba el último cronograma `Applied`; sin él, caía al inicio del contrato, y tampoco miraba el historial de ajustes.
- **Corrección:** la ventana arranca en el último ajuste aplicado (cronograma o historial) o, sin ninguno, en el último período salteado fuera de los meses fijos iniciales. Recuperar la inflación salteada no estaba definido: se agregó la convención `skippedAdjustmentsMode` (`NoRecuperar` de fábrica, `Recuperar`), pactable por contrato y con valor por defecto de la inmobiliaria (ADR-0010).
- **Prueba de regresión:** CP-1282 a CP-1285 (`prorroga-y-lote.e2e-spec.ts`, `adjustment-window.spec.ts`).
- **Evidencia rojo/verde:** regresión `926b33c` en rojo (la prueba unitaria de la ventana y CP-1282 fallan); corrección en `f0ab144`.
## DEF-120 — Los ajustes ICL y UVA se calculan con la serie incompleta, sin aviso

- **Requisito afectado:** RF-12 y RF-13 (cálculo y aplicación de ajustes), ADR-0011.
- **Origen:** ensayo general del primer ciclo del piloto sobre una copia de los datos de la inmobiliaria piloto.
- **Caso que lo detecta:** CP-1220 y CP-1227.
- **Severidad:** alta. El alquiler se ajusta con un porcentaje sin relación con el período, y la previsualización lo muestra como «listo».
- **Pasos para reproducir:** cargar el ICL de sistema solo desde una fecha posterior al inicio de la ventana de un ajuste trimestral y previsualizar o aplicar el ajuste del mes.
- **Resultado esperado:** 400 `MISSING_INDEX_DATA` con la fecha de la ventana que no tiene valor; el cronograma sigue pendiente y el alquiler no cambia.
- **Resultado obtenido:** «listo» con un porcentaje absurdo (por ejemplo, un trimestre que ajusta una fracción de punto porcentual; una UVA con base Original que baja el alquiler más de la mitad), y la aplicación lo escribe.
- **Causa raíz:** para el ICL y la UVA el cálculo tomaba el primer y el último valor existentes dentro de la ventana, aunque no estuvieran en sus extremos (inicio y fin de la ventana). Las series mensuales ya exigían cada mes (DEF-27); las diarias solo exigían dos valores.
- **Corrección:** el valor de una fecha en las series diarias (el BCRA las publica todos los días corridos, feriados incluidos) es el de esa fecha: si falta el de la fecha de inicio o el de la fecha de fin de la ventana, el ajuste responde `MISSING_INDEX_DATA` con esas fechas, en el cálculo manual, la previsualización y la aplicación. El IPC no tenía el problema.
- **Prueba de regresión:** CP-1220 a CP-1226 en `apps/api/src/modules/index-data/contract-adjustment-rules.spec.ts`; CP-1227 y CP-1228 en `apps/api/test/e2e/ajuste-masivo.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `270541b` en rojo (7 pruebas unitarias y 1 e2e fallan: el ajuste se calcula o se aplica con la serie incompleta); corrección en `3e2d564`.

## DEF-121 — No hay carga del histórico de ICL y UVA de la serie de sistema

- **Requisito afectado:** RF-14 (índices de sistema).
- **Origen:** ensayo general del primer ciclo del piloto; la serie de sistema solo tenía los últimos días y varios contratos necesitan el histórico.
- **Caso que lo detecta:** CP-1230.
- **Severidad:** alta. Sin el histórico, los ajustes ICL y UVA de esos contratos quedan en `MISSING_INDEX_DATA` (DEF-120) y la carga manual por inmobiliaria taparía los valores futuros de la serie de sistema.
- **Pasos para reproducir:** buscar una operación que cargue el ICL o la UVA de sistema para un rango de fechas pasado: el lector diario pide siempre los últimos 60 días.
- **Resultado esperado:** una operación de administración, idempotente por (tipo, fecha), que cargue la serie de sistema para un rango y avise de los días sin dato.
- **Resultado obtenido:** no existe.
- **Corrección:** `POST /api/index-data/backfill` (solo Admin) con `indexType`, `from` y `to`: pide el rango al BCRA por tramos, inserta solo los días que faltan en la serie de sistema y devuelve cuántos insertó, cuántos ya estaban, cuántos difieren y los días que el BCRA no devolvió.
- **Prueba de regresión:** CP-1230 a CP-1239 en `index-scraper.service.spec.ts`, `index-data.controller.spec.ts` y `apps/api/test/e2e/index-data-backfill.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `4df8c34` en rojo (las pruebas del lector, del controlador y del flujo completo no compilan: la operación no existe); corrección en `9f46698`.

## DEF-170 — Las boletas de un remitente automático (no-reply) se descartan en silencio

- **Requisito afectado:** ADR-0018 (ingreso de boletas por mail).
- **Origen:** uso real de la inmobiliaria piloto: los proveedores, los municipios y las administradoras mandan la factura digital desde direcciones automáticas y la inmobiliaria puede reenviarlas con una regla.
- **Caso que lo detecta:** CP-1430 a CP-1434.
- **Severidad:** alta. La boleta no llegaba ni a la cola de revisión y nadie se enteraba.
- **Pasos para reproducir:** `POST /bills-intake/email-ingest` firmado con `from: no-reply@proveedor.test` y un PDF adjunto.
- **Resultado esperado:** el PDF entra al circuito con canal `Mail`; si el lector no reconoce proveedor y cuenta queda en revisión.
- **Resultado obtenido:** respuesta 200 con `ignored: "automatic"` y ningún documento.
- **Causa raíz:** el ingreso de boletas reusaba `NO_REPLY_LOCAL_PART`, pensado para no abrir consultas con autorrespuestas en la bandeja, donde sí corresponde.
- **Corrección:** se quitó el filtro del ingreso de boletas; la protección es que solo se procesan PDF y que la boleta se da de alta sola únicamente si el lector reconoce proveedor y cuenta. La bandeja de consultas mantiene el suyo.
- **Prueba de regresión:** CP-1430 a CP-1433 en `bill-mail.service.spec.ts`; CP-1434 en `boletas-automaticas.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `1c00276` en rojo; corrección en `dbcbcc6`.

## DEF-171 — El ingreso de boletas rechaza con 400 la marca automatic del servicio de recepción

- **Requisito afectado:** ADR-0018.
- **Origen:** revisión del defecto anterior: el esquema del ingreso es estricto y no conocía el campo `automatic` que el servicio de recepción manda con los mails automáticos (Auto-Submitted, Precedence).
- **Caso que lo detecta:** CP-1433 a CP-1435.
- **Severidad:** media. Habría tirado 400 en el mismo caso que DEF-170.
- **Resultado esperado:** `automatic` se acepta, es opcional y no descarta el mail.
- **Resultado obtenido:** 400 `Invalid inbound bill email`.
- **Corrección:** `automatic: z.boolean().optional()` en `BillMailIngestSchema`; el servicio no lo usa para descartar.
- **Prueba de regresión:** CP-1433 en `bill-mail.service.spec.ts`; CP-1435 en `bills-intake.spec.ts`; CP-1434 en el e2e.
- **Evidencia rojo/verde:** regresión `1c00276` en rojo; corrección en `dbcbcc6`.

## DEF-140 — Una boleta en otra moneda que el contrato nunca se factura y no hay ningún aviso

- **Requisito afectado:** boletas de servicios e impuestos trasladables (ADR-0008) y generación de liquidaciones.
- **Origen:** ensayo general del primer ciclo del piloto sobre una copia de los datos de la inmobiliaria piloto.
- **Caso que lo detecta:** CP-1300.
- **Severidad:** media. Una parte del reparto que la inmobiliaria tiene que cobrar o pagar quedaba sin facturar para siempre y nadie se enteraba.
- **Pasos para reproducir:** un contrato con alquiler en dólares, una regla de traslado a cargo del propietario sobre un servicio en pesos y una boleta en pesos de ese servicio. Generar la liquidación del mes.
- **Resultado esperado:** la parte no se pierde en silencio: la carga, la boleta y la generación lo avisan y la parte aparece en un reporte de pendientes sin facturar.
- **Resultado obtenido:** la liquidación sale sin la parte y sin ningún aviso; la parte queda guardada, sin facturar, y no se ve en ningún lado.
- **Causa raíz:** `pendingLines` filtra las partes por la moneda del alquiler; las demás nunca entran y nada las informa.
- **Corrección:** no se decide ninguna conversión (moneda del renglón y tipo de cambio son una regla de dinero sin definir). La parte queda guardada sin facturar y se informa: la carga masiva y `GET /service-bills/:id/allocations` devuelven `warnings` con `BILL_CURRENCY_MISMATCH` ("boleta en ARS sobre contrato en USD: no se trasladó"), `POST /liquidaciones/generate` devuelve `warnings` por contrato (`UNBILLED_BILL_CURRENCY_MISMATCH`) y `withWarnings`, y `GET /service-bills/unbilled` lista las partes sin facturar por moneda distinta.
- **Prueba de regresión:** CP-1300 y CP-1301 en `apps/api/test/e2e/boletas-y-reglas.e2e-spec.ts`; CP-1308 a CP-1312 en los unitarios de liquidaciones y boletas.
- **Evidencia rojo/verde:** regresión `ff7f527` en rojo (CP-1300 a CP-1303 fallan en e2e); corrección en `eab7b04`.

## DEF-141 — La liquidación con alquiler en cero se genera sin ninguna advertencia

- **Requisito afectado:** generación de liquidaciones.
- **Origen:** ensayo general del primer ciclo del piloto.
- **Caso que lo detecta:** CP-1302.
- **Severidad:** baja. Un contrato con el alquiler cargado en 0 (por ejemplo, a la espera del valor en pesos) sale con una liquidación de total 0 sin que la generación lo diga.
- **Pasos para reproducir:** generar el mes con un contrato activo de alquiler 0.
- **Resultado esperado:** la liquidación se crea y el resultado del contrato trae el aviso `RENT_IS_ZERO`.
- **Resultado obtenido:** se crea sin avisos.
- **Causa raíz:** el generador no mira el alquiler del mes.
- **Corrección:** el resultado de cada contrato creado lleva `warnings` (`RENT_IS_ZERO`) y el resumen cuenta `withWarnings`; la pantalla lo muestra.
- **Prueba de regresión:** CP-1302 (e2e), CP-1308 (unitario) y CP-1313 (pantalla).
- **Evidencia rojo/verde:** regresión `ff7f527` en rojo; corrección en `eab7b04`.

## DEF-142 — La carga de una boleta con reglas por consumo y sin consumo por unidad responde creada con el reparto vacío

- **Requisito afectado:** boletas trasladables con reparto por consumo (ADR-0008).
- **Origen:** ensayo general del primer ciclo del piloto: un edificio de tres unidades con reparto por consumo.
- **Caso que lo detecta:** CP-1303.
- **Severidad:** baja. La boleta quedaba guardada y no repartía nada, y solo se veía abriendo el reparto de esa boleta.
- **Pasos para reproducir:** `POST /service-bills/bulk` con una boleta de un servicio con dos reglas por consumo y sin `unitConsumptions`.
- **Resultado esperado:** la fila se guarda (`created`) con un aviso `CONSUMPTION_MISSING` por regla y la respuesta cuenta `withWarnings`; al cargar el consumo (fila `updated`) el aviso desaparece.
- **Resultado obtenido:** `created` con el reparto vacío y sin avisos.
- **Causa raíz:** el motor de reparto informaba la regla salteada (`MissingConsumption`) pero la carga masiva no lo devolvía.
- **Corrección:** cada fila de la carga masiva devuelve `warnings`; `GET /service-bills/:id/allocations` también.
- **Prueba de regresión:** CP-1303 (e2e) y CP-1311 (unitario).
- **Evidencia rojo/verde:** regresión `ff7f527` en rojo; corrección en `eab7b04`.

## DEF-143 — El importador acepta un ajuste Custom o de porcentaje fijo sin porcentaje

- **Requisito afectado:** importación de contratos (ADR-0015).
- **Origen:** ensayo general del primer ciclo del piloto: cuatro contratos con ajuste Custom y sin porcentaje.
- **Caso que lo detecta:** CP-1305.
- **Severidad:** baja. El contrato entraba al lote y el cálculo del ajuste fallaba después con `MISSING_ADJUSTMENT_PCT`, lejos del dato que lo causó.
- **Pasos para reproducir:** una fila de contrato con `terms.adjustmentType` `Custom` y sin `terms.customPct`.
- **Resultado esperado:** error de la fila con código `MISSING_ADJUSTMENT_PCT` en el campo `terms.customPct`.
- **Resultado obtenido:** la fila se importa.
- **Causa raíz:** el esquema de la fila no pedía el porcentaje, aunque el alta manual de contratos sí.
- **Corrección:** el esquema de la fila exige `customPct` para `Custom` y `FixedPercent`; el lote lo informa con el código estable `MISSING_ADJUSTMENT_PCT`.
- **Prueba de regresión:** CP-1305 y CP-1306 en `packages/shared/src/schemas/import-batch.schema.spec.ts`; CP-1307 en `import-batch.service.spec.ts`.
- **Evidencia rojo/verde:** regresión `ff7f527` en rojo; corrección en `f511099`.

## DEF-110 — Con varios locatarios, `inquilino.*` de la plantilla mezcla datos de personas distintos

- **Requisito afectado:** generación del documento del contrato (plantillas).
- **Origen:** uso real, preparación de la plantilla de la inmobiliaria piloto (M11): hay contratos de dos y tres locatarios.
- **Caso que lo detecta:** CP-1166, `apps/api/src/modules/contract-templates/contract-variable-builder.def110.spec.ts`.
- **Severidad:** media. En un documento legal una misma variable podía juntar el nombre de una persona con el CUIT o el teléfono de otra.
- **Pasos para reproducir:** contrato con dos locatarios, el primero con CUIT, teléfono y documento y el segundo sin ellos; leer `inquilino.cuit`.
- **Resultado esperado:** `inquilino.*` es el primer locatario, con sus datos.
- **Resultado obtenido:** el nombre era el del último locatario y el CUIT, el teléfono y el documento, los del primero.
- **Causa raíz:** el armador recorría las partes y volvía a escribir `inquilino.*` en cada una; solo escribía los campos que la persona tenía, así que los que faltaban conservaban el valor anterior.
- **Corrección:** `inquilino.*` se arma solo con el primer locatario, y todos quedan en la lista `inquilinos` y en `inquilinos.N.*` (ADR-0019).
- **Prueba de regresión:** CP-1166.
- **Evidencia rojo/verde:** regresión `81d396b` en rojo (2 de 3 pruebas fallan); corrección en el commit `feat(contract-templates)` del mismo pedido.

## DEF-111 — Un locador que dejó de serlo sigue figurando entre los locadores de la plantilla

- **Requisito afectado:** generación del documento del contrato (plantillas), locadores por contrato (ADR-0007).
- **Origen:** revisión del armador al agregar la lista `locadores` (M11).
- **Caso que lo detecta:** CP-1167, `contract-variable-builder.def110.spec.ts`.
- **Severidad:** media. Después de un cambio de titular, un contrato nuevo generado desde la plantilla nombraba al locador anterior.
- **Pasos para reproducir:** contrato con un locador con fin de vigencia pasado y otro vigente; leer `locadores.cantidad` y `locador.nombreCompleto`.
- **Resultado esperado:** solo figura el vigente.
- **Resultado obtenido:** figuraban los dos y `locador.*` era el primero por orden, aunque ya no fuera titular.
- **Causa raíz:** `findOne` trae todos los locadores del contrato, también los históricos, y el armador no miraba `validTo`.
- **Corrección:** se listan los locadores sin fin de vigencia o con fin futuro; si ninguno sigue vigente (contrato terminado) se listan todos.
- **Prueba de regresión:** CP-1167.
- **Evidencia rojo/verde:** regresión `81d396b` en rojo; corrección en el commit `feat(contract-templates)` del mismo pedido.

## DEF-173 — La prórroga de palabra de un contrato importado sin historial deja pendiente un período anterior a la importación

- **Requisito afectado:** RF-12 (ajustes de alquiler).
- **Origen:** segundo ensayo general del primer ciclo del piloto, sobre la copia de la inmobiliaria piloto.
- **Caso que lo detecta:** CP-1440.
- **Severidad:** media. El alquiler importado ya incluye lo vencido hasta la importación; si ese período queda pendiente, el proceso diario lo aplica además del siguiente (doble ajuste).
- **Pasos para reproducir:** importar un contrato sin historial de ajustes cuyo fin pactado ya venció (todos sus períodos quedan salteados); registrar una prórroga de palabra (`POST /contracts/:id/oral-extension`) y ejecutar el proceso diario de ajustes.
- **Resultado esperado:** sin historial ni períodos aplicados, el período anterior a la importación queda salteado, como cuando el contrato se importa con fin real, y el primer pendiente es posterior a la importación.
- **Resultado obtenido:** el período siguiente al último salteado, anterior a la importación, queda pendiente y se aplica.
- **Corrección:** `rebuildPendingSchedule` deja salteados los períodos que vencen hasta la fecha de alta de un contrato importado (con referencia externa) sin historial de ajustes ni períodos aplicados o calculados; el resto sigue pendiente.
- **Prueba de regresión:** CP-1440 a CP-1443 en `contract-rules-lifecycle.spec.ts`; CP-1444 en `apps/api/test/e2e/prorroga-y-lote.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `b06505c` en rojo (CP-1440 y CP-1444 fallan: el período anterior a la importación queda pendiente); corrección en `4aed728`.

## DEF-174 — El porcentaje de la previsualización y la aplicación del ajuste es el del índice, no el del alquiler

- **Requisito afectado:** RF-12, RF-13.
- **Origen:** segundo ensayo general del primer ciclo del piloto.
- **Caso que lo detecta:** CP-1446.
- **Severidad:** baja. La información engaña, no cambia importes.
- **Pasos para reproducir:** contrato UVA con base de ajuste Original, alquiler inicial menor que el vigente y UVA que se duplica en la ventana; previsualizar el lote.
- **Resultado esperado:** además del porcentaje del índice, la variación real sobre el alquiler vigente.
- **Resultado obtenido:** solo `percentage` (variación del índice, 100 %) aunque el alquiler baje.
- **Corrección:** la previsualización (`rentChangePct`, `rentDecrease`), la aplicación del lote y del proceso diario informan `rentChangePct`, la variación del alquiler nuevo sobre el vigente. `percentage` conserva el significado de la variación del índice.
- **Prueba de regresión:** CP-1445 a CP-1447 en `contract-adjustment.service.spec.ts` y `adjustments-run.spec.ts`; CP-1453 en `ajuste-masivo.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `6ad65e7` en rojo; corrección en `57ce355` (la misma que DEF-175).

## DEF-175 — Un ajuste puede bajar el alquiler vigente sin ningún aviso, en el lote y en el proceso diario

- **Requisito afectado:** RF-12, RF-13.
- **Origen:** segundo ensayo general del primer ciclo del piloto.
- **Caso que lo detecta:** CP-1448.
- **Severidad:** media. Es una regla de dinero: si la inmobiliaria permite que un ajuste baje el alquiler está por confirmar; mientras tanto no puede ocurrir sin que alguien lo vea.
- **Pasos para reproducir:** contrato UVA con base Original, alquiler inicial 100.000, vigente 250.000, UVA que se duplica: el lote y el proceso diario dejan el alquiler en 200.000 sin aviso.
- **Resultado esperado:** el ajuste que baja el alquiler no se aplica solo.
- **Resultado obtenido:** se aplica igual que cualquier otro.
- **Corrección:** el proceso diario y la generación de liquidaciones saltean el ajuste con el motivo `RENT_DECREASE_REQUIRES_REVIEW` (queda pendiente y la liquidación del mes se marca con `ADJUSTMENT_PENDING`); el lote lo aplica solo si el contrato figura en `confirmRentDecrease`, y la auditoría deja asentada la confirmación.
- **Prueba de regresión:** CP-1448 a CP-1452 y CP-1457 en `contract-adjustment.service.spec.ts`, `adjustments-run.spec.ts` y `ajuste-masivo.e2e-spec.ts`.
- **Evidencia rojo/verde:** regresión `6ad65e7` en rojo (el proceso diario aplica la baja y el lote no informa la variación; las pruebas del controlador no compilan: falta `confirmRentDecrease`); corrección en `57ce355`.

## DEF-176 — Ajustes del mes no advierte de los ajustes que bajan el alquiler y los selecciona con el resto

- **Requisito afectado:** RF-12.
- **Origen:** segundo ensayo general del primer ciclo del piloto.
- **Caso que lo detecta:** CP-1454.
- **Severidad:** baja.
- **Pasos para reproducir:** abrir Ajustes del mes con un ajuste que baja el alquiler y usar "Elegir todos".
- **Resultado esperado:** advertencia visible en la fila, fuera de la selección por defecto y confirmación expresa al aplicarlo.
- **Resultado obtenido:** la fila no se distingue y se elige con las demás.
- **Corrección:** la fila muestra la variación del alquiler y la advertencia "El alquiler baja"; "Elegir todos" la deja afuera; elegida a mano, la confirmación del lote la cuenta aparte y se envía como confirmada.
- **Prueba de regresión:** CP-1454 a CP-1456 en `monthly-adjustments.screen.test.tsx`.
- **Evidencia rojo/verde:** regresión `6ad65e7` en rojo (4 pruebas de pantalla fallan: sin advertencia, sin variación del alquiler y sin confirmación); corrección en `08d9cbf`.

## DEF-177 — El portal del inquilino lista y abre los reclamos de toda la propiedad, no los suyos, devuelve campos internos del ticket y los que abre no llevan contrato vigente ni plazo de atención

- **Requisito afectado:** portal del inquilino; privacidad de datos (`docs/privacidad-datos.md`).
- **Origen:** revisión del módulo del portal antes de ampliar el piloto.
- **Caso que lo detecta:** CP-1460 y CP-1461.
- **Severidad:** alta. Un inquilino veía los reclamos de los inquilinos anteriores de la misma propiedad y los cargados por el personal, con sus comentarios y las direcciones de sus adjuntos.
- **Pasos para reproducir:** dos inquilinos con contrato sobre la misma propiedad; el primero abre un reclamo; el segundo lista `GET /portal/tickets` y abre `GET /portal/tickets/:id`.
- **Resultado esperado:** el segundo no ve el reclamo y abrirlo responde 404, igual que un reclamo inexistente. Los reclamos abiertos desde el portal llevan el contrato vigente y el plazo de atención, como los del backoffice.
- **Resultado obtenido:** el listado y el detalle filtraban por propiedad: el segundo veía y abría el reclamo (y podía comentarlo). Un reclamo de otra propiedad respondía 403, que además revelaba que existía. Las consultas devolvían todas las columnas del ticket (`providerNotes`, montos estimados, costo, preautorización, proveedor). Los reclamos del portal quedaban sin `contractId` ni `slaDeadline`, y al elegir el contrato se contaba como vigente cualquiera que no estuviera rescindido (un borrador, un vencido).
- **Causa raíz:** el alcance del inquilino se calculaba como la lista de propiedades de sus contratos activos y el reclamo se comparaba solo por `propertyId`.
- **Corrección:** el inquilino ve y puede abrir, comentar y adjuntar solo los reclamos que creó o los vinculados a un contrato del que es parte; los demás responden 404. Las respuestas del portal usan una lista blanca de campos del ticket, de los comentarios y de sus autores (solo nombre, sin mail ni teléfono). El alta desde el portal guarda el contrato vigente del inquilino (activo, no rescindido, y si hay varios el que cubre hoy) y calcula `slaDeadline` con la misma función que el backoffice. Regla final de visibilidad: el inquilino ve los reclamos que creó él y, de los cargados por el personal, solo los vinculados a un contrato suyo que el personal marcó como visibles (`visibleToTenant`, desmarcado por defecto); los que creó la persona siguen visibles aunque su contrato haya terminado y los vinculados a un contrato en borrador no cuentan. El garante no ve reclamos. Los reclamos existentes abiertos desde el portal quedan visibles y los del personal, internos.
- **Prueba de regresión:** CP-1460 a CP-1462, CP-1467 y CP-1468 en `apps/api/test/e2e/portal-tickets.e2e-spec.ts`; `portal-tickets.service.spec.ts`.
- **Evidencia rojo/verde:** regresión `a7451366` en rojo contra el código anterior; corrección en `ec0d4174`.

## DEF-178 — Los comentarios del personal se muestran al inquilino: no existe la nota interna

- **Requisito afectado:** portal del inquilino; privacidad de datos.
- **Origen:** la misma revisión que DEF-177.
- **Caso que lo detecta:** CP-1463.
- **Severidad:** alta. Lo que el personal anotaba en un reclamo (por ejemplo, conversaciones con el locador o con el proveedor) lo veía el inquilino en el portal, junto con las fotos adjuntas.
- **Pasos para reproducir:** el personal comenta un reclamo con `POST /tickets/:id/comments`; el inquilino abre el detalle en el portal.
- **Resultado esperado:** el inquilino solo ve lo que el personal marcó como visible; por defecto un comentario del personal es una nota interna y no genera aviso.
- **Resultado obtenido:** todos los comentarios aparecían en el detalle del portal y cada comentario del personal generaba un mensaje al inquilino con su texto.
- **Causa raíz:** `TicketComment` no tenía una marca de visibilidad.
- **Corrección:** columnas `internalNote` en el comentario y `visibleToTenant` en el ticket (migración `20261128000500_notas_internas_de_reclamos`); los comentarios del personal ya existentes quedan como internos (no se sabe cuáles eran para el inquilino y es preferible ocultar de más) y los del inquilino siguen visibles. El portal nunca devuelve notas internas ni sus adjuntos. El aviso por mensaje solo sale con los comentarios visibles de un reclamo visible (los de estado, también solo si es visible) y llega a quien creó el reclamo y a los inquilinos del contrato vinculado, sin repetir; en un reclamo interno todo comentario queda como nota interna. La notificación al personal por un comentario del inquilino enlazaba al comentario en vez de al ticket y se corrigió. El booleano también se acepta como texto (`true` o `false`) cuando el comentario lleva un archivo y viaja como multipart. En el backoffice el personal elige "nota interna" (por defecto) o "visible para el inquilino" y cada comentario muestra cuál es.
- **Prueba de regresión:** CP-1463 a CP-1466 en `portal-tickets.e2e-spec.ts`; `tickets.service.spec.ts`, `ticket-notification.service.spec.ts` y `ticket.schema.spec.ts`; CP-1469 en las pantallas de lista, creación y detalle del ticket. La migración tiene su caso en la semilla del ensayo y la verificación `checks/29_notas_internas_de_reclamos.sql`.
- **Evidencia rojo/verde:** regresión `a7451366` en rojo contra el código anterior; corrección en `ec0d4174`.

## DEF-180 — Eliminar una persona, propiedad, lead o proveedor no lo saca de los listados

- **Requisito afectado:** gestión de personas, propiedades, leads y proveedores.
- **Origen:** revisión del profesor de la tesis: "eliminar no funciona".
- **Caso que lo detecta:** CP-1470 a CP-1473.
- **Severidad:** alta. La baja es lógica (`isActive=false`) y el listado solo excluía lo inactivo si el cliente mandaba `?isActive=true`, cosa que la web no hace: el registro eliminado seguía viéndose igual que antes.
- **Pasos para reproducir:** crear una persona (o propiedad, lead, proveedor), eliminarla y pedir el listado sin parámetros.
- **Resultado esperado:** el registro eliminado no aparece en el listado. Sigue accesible por enlace directo desde las fichas históricas y, en la API, con `isActive=false` (solo eliminados) o `isActive=all`; la vista de eliminados y la restauración son una tarea posterior.
- **Resultado obtenido:** aparece en el listado.
- **Corrección:** los filtros de personas, propiedades y leads toman `isActive=true` por defecto (y aceptan `all`); en proveedores `isActive` sigue siendo opcional y se refiere al perfil, y la persona eliminada nunca se lista. Los llamadores internos de estos listados son solo los controladores, así que no hubo que ajustar otros.
- **Prueba de regresión:** CP-1470 a CP-1473 en `eliminados.e2e-spec.ts`.
- **Evidencia rojo/verde:** las cuatro pruebas fallan sobre `4dfed8a` (el registro eliminado sigue en el listado) y pasan con la corrección.

## DEF-181 — Se puede usar lo eliminado y la baja no considera contratos ni servicios

- **Requisito afectado:** RF-12 (contratos) y la gestión de personas y propiedades.
- **Origen:** auditoría posterior a DEF-180.
- **Caso que lo detecta:** CP-1474 a CP-1478.
- **Severidad:** alta. Un contrato podía crearse con una persona o propiedad eliminada, una persona parte de un contrato Activo o en Borrador podía eliminarse, los procesos de servicios (descarga y recepción de boletas, recordatorios, panel y planilla) seguían tomando los de una propiedad eliminada y el panel y el embudo contaban lo eliminado.
- **Resultado esperado:** 409 con código propio al usar lo eliminado (`PERSON_INACTIVE`, `PROPERTY_INACTIVE`); 409 `PERSON_HAS_OPEN_CONTRACTS` con el contrato nombrado al eliminar una persona con contrato Activo o en Borrador; lo mismo para una propiedad (ahora también con Borrador); al eliminar una propiedad sus servicios conservan su estado y dejan de procesarse; el panel y el embudo no cuentan lo eliminado.
- **Resultado obtenido:** nada de eso.
- **Corrección:** verificación de actividad en contratos, locadores, ventas, tickets, leads, cargos y titularidades; bloqueo de baja en persona y propiedad; los procesos que toman servicios (descarga y recepción de boletas, recordatorios, panel y planilla del mes) excluyen los de una propiedad eliminada sin apagarlos, para poder distinguir un servicio pausado a mano de uno afectado por la baja; filtros de activos en el panel y la analítica del embudo.
- **Prueba de regresión:** CP-1474 a CP-1478 en `eliminados.e2e-spec.ts` y CP-1480 en `assert-active.spec.ts`.
- **Evidencia rojo/verde:** sin la corrección la API acepta los usos, permite las bajas y el panel cuenta lo eliminado; con ella las pruebas pasan.

## DEF-182 — La ficha de persona oculta el error al eliminar y faltan confirmaciones y permisos coherentes

- **Requisito afectado:** gestión de personas, propiedades, leads y proveedores.
- **Origen:** misma revisión.
- **Caso que lo detecta:** CP-1481 a CP-1483.
- **Severidad:** media.
- **Resultado esperado:** el error de eliminar se muestra con el aviso común; tras eliminar se refrescan los listados; quitar un rol, borrar un documento, una imagen, una tasación o un reparto o comisión pide confirmación; la web no ofrece eliminar una tasación ni un renglón de liquidación a quien la API rechaza.
- **Resultado obtenido:** el `catch` vacío descartaba el error, las acciones se ejecutaban sin preguntar y Ventas veía botones que daban 403.
- **Corrección:** aviso de error y refresco de la caché en la ficha de persona y de propiedad; diálogo de confirmación compartido en las seis acciones; acciones `valuations.delete` y `liquidaciones.lineItems` en la matriz de permisos.
- **Prueba de regresión:** CP-1481 a CP-1483 en las pruebas de pantalla de persona, tasaciones, imágenes, honorario y liquidación, y en `permissions.test.tsx`.
- **Evidencia rojo/verde:** las pruebas nuevas fallan sin la corrección (no hay aviso, no hay diálogo, el botón se ofrece) y pasan con ella.

## DEF-183 — Una violación de clave foránea responde un 500 genérico

- **Requisito afectado:** robustez de la API.
- **Origen:** misma auditoría.
- **Caso que lo detecta:** CP-1479.
- **Severidad:** media.
- **Resultado esperado:** 409 con un código claro (`FOREIGN_KEY_CONFLICT`).
- **Resultado obtenido:** 500 `INTERNAL_ERROR`.
- **Corrección:** el filtro global traduce `P2003`.
- **Prueba de regresión:** CP-1479 en `all-exceptions.filter.spec.ts`.
- **Evidencia rojo/verde:** sin la rama `P2003` el filtro responde 500; con ella, 409.

## DEF-184 — Bajas y altas que ignoraban contratos vencidos, ventas abiertas y reactivaciones

- **Requisito afectado:** RF-12 y la gestión de personas y propiedades.
- **Origen:** revisión independiente de la corrección de DEF-181.
- **Caso que lo detecta:** CP-1484, CP-1486 a CP-1489.
- **Severidad:** alta. Un contrato Vencido no impedía eliminar a sus partes ni su propiedad y la renovación o la prórroga de palabra lo reactivaban sobre ellas; una venta abierta tampoco bloqueaba; un lead sin `personId` se enganchaba a una persona eliminada (o fallaba con 409 sin salida para el usuario); la baja de un proveedor salteaba el chequeo de contratos; las importaciones, la titularidad al asignar el rol Propietario y el alta o la reactivación de un servicio aceptaban lo eliminado.
- **Resultado esperado:** 409 claro en cada caso y, para el lead, una persona nueva.
- **Resultado obtenido:** se aceptaba o fallaba sin salida.
- **Corrección:** `Vencido` y las ventas abiertas bloquean la baja de persona, proveedor y propiedad; `reactivateExpired` verifica propiedad y partes; las altas de leads buscan solo personas activas; `resolveRef` de las importaciones rechaza con `REFERENCE_INACTIVE`; el resto usa los mismos chequeos de actividad. `setParties` solo exige activas a las partes que se suman. Un cargo sobre un contrato existente no se bloquea por su propiedad eliminada.
- **Prueba de regresión:** CP-1484 (`eliminados.e2e-spec.ts`, `contract-activation.spec.ts`, `persons.soft-delete.spec.ts`, `properties.soft-delete.spec.ts`), CP-1485 (`charges.service.spec.ts`), CP-1486 (e2e y specs de baja), CP-1487 (`providers.soft-delete.spec.ts` y e2e), CP-1488 (`import-types.spec.ts` y e2e) y CP-1489 (e2e).
- **Evidencia rojo/verde:** sin la corrección esas pruebas devuelven 200/201 o 409 sin salida; con ella pasan.

## DEF-185 — Los históricos dejaban de verse y los procesos tomaban lo eliminado

- **Requisito afectado:** reportes, boletas y panel.
- **Origen:** revisión independiente.
- **Caso que lo detecta:** CP-1489.
- **Severidad:** media.
- **Resultado esperado:** los selectores de reportes siguen ofreciendo al propietario y a la propiedad eliminados (marcados "(eliminado)"); la ficha de persona resuelve el nombre del garante o la propiedad eliminados; la planilla de un mes con boleta conserva el servicio; la descarga de boletas, los recordatorios y el panel no toman servicios ni tickets de propiedades eliminadas.
- **Resultado obtenido:** desaparecían de los selectores y se mostraba `#id`; los procesos seguían corriendo sobre propiedades eliminadas.
- **Corrección:** filtro `isActive=all` en los esquemas de personas, propiedades y leads, usado por los dos selectores y la ficha; filtros de propiedad activa en los procesos y el panel; la planilla omite los servicios pausados o de una propiedad eliminada, salvo en los meses en que ya tienen boleta.
- **Prueba de regresión:** CP-1489 en `eliminados.e2e-spec.ts` y `reports-page.screen.test.tsx`.
- **Evidencia rojo/verde:** sin la corrección las pruebas no encuentran lo eliminado o lo cuentan; con ella pasan.

## DEF-186 — Un borrador no se podía descartar y Ventas veía acciones de liquidación rechazadas

- **Requisito afectado:** contratos y liquidaciones.
- **Origen:** revisión independiente.
- **Caso que lo detecta:** CP-1482, CP-1483.
- **Severidad:** media.
- **Resultado esperado:** "Descartar borrador" (a Archivado, con confirmación) para quien gestiona contratos; el aviso de una baja bloqueada nombra los contratos con enlace; `liquidaciones.act` coincide con los roles de la API (Admin, Gerente, Liquidaciones), de modo que Ventas ve la liquidación en solo lectura.
- **Resultado obtenido:** no había forma de descartar un borrador y Ventas veía botones que daban 403.
- **Corrección:** acción en el detalle del contrato, componente de aviso con enlaces en las fichas de persona y propiedad, y la matriz de permisos corregida.
- **Prueba de regresión:** CP-1482 y CP-1483 en `contract-detail.discard.test.tsx`, `blocking-contracts.test.tsx`, `liquidacion-detail.screen.test.tsx` y `permissions.test.tsx`.
- **Evidencia rojo/verde:** sin la corrección las pruebas no encuentran la acción o la encuentran para Ventas; con ella pasan.

## DEF-190 — Los filtros de los listados de personas, propiedades y contratos admiten una sola opción

- **Requisito afectado:** RF-02, RF-03, RF-04.
- **Origen:** revisión de los listados y filtros pedida por el profesor de la tesis.
- **Caso que lo detecta:** CP-1490.
- **Severidad:** media.
- **Pasos para reproducir:** abrir Personas, Propiedades o Contratos y tratar de ver a la vez, por ejemplo, propietarios e inquilinos, o contratos activos y vencidos.
- **Resultado esperado:** poder elegir varias opciones por filtro y ver lo que cumple cualquiera de ellas.
- **Resultado obtenido:** cada filtro acepta un único valor.
- **Corrección:** la API acepta el parámetro repetido, separado por comas o con un valor único (`multiValue` en `packages/shared`) y filtra con `in`; la web usa un solo componente, `MultiSelectFilter`, en los tres listados.
- **Prueba de regresión:** CP-1490, CP-1493, CP-1494 en `listados-y-filtros.e2e-spec.ts` y CP-1496 en `multi-select-filter.test.tsx`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-191 — Contratos: la fila dice «Sin locador», la búsqueda no cubre al locador ni al garante y el listado no tiene orden

- **Requisito afectado:** RF-04.
- **Origen:** revisión de los listados y filtros pedida por el profesor de la tesis.
- **Caso que lo detecta:** CP-1494.
- **Severidad:** media.
- **Pasos para reproducir:** abrir Contratos con un contrato creado por el flujo actual y buscar por el nombre de su locador.
- **Resultado esperado:** ver al locador en la fila, encontrar el contrato por inquilino, locador, garante o dirección en cualquier página y poder ordenar por fecha de creación, de inicio o vencimiento.
- **Resultado obtenido:** la fila dice «Sin locador» porque los locadores están en `ContractLessor` y el listado no los trae; la búsqueda filtra en el navegador sobre un máximo de 100 contratos; el orden es siempre la fecha de creación.
- **Corrección:** el listado incluye los locadores (solo id y nombre), `search` se resuelve en el servidor sin distinguir mayúsculas, con total y paginación correctos, y `sortBy`/`sortOrder` admiten createdAt, startDate y endDate.
- **Prueba de regresión:** CP-1494 en `listados-y-filtros.e2e-spec.ts` y CP-1501 en `contract-list.screen.test.tsx`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-192 — Personas: buscar un nombre completo no encuentra a nadie y no se busca por DNI, correo ni teléfono

- **Requisito afectado:** RF-02.
- **Origen:** revisión de los listados y filtros pedida por el profesor de la tesis.
- **Caso que lo detecta:** CP-1491.
- **Severidad:** media.
- **Pasos para reproducir:** buscar «Juan Pérez» en Personas.
- **Resultado esperado:** encontrar a la persona por nombre completo en cualquier orden, por DNI, correo o teléfono, y verlas en orden alfabético.
- **Resultado obtenido:** la búsqueda compara el nombre y el apellido por separado con el texto entero y no mira DNI, correo ni teléfono; sin orden elegido aparecen por fecha de creación.
- **Corrección:** cada palabra del texto debe estar en alguno de nombre, apellido, DNI, CUIT, correo o teléfono, sin distinguir mayúsculas; la pantalla ordena por apellido. Queda pendiente la búsqueda sin distinguir acentos, que necesita una extensión de Postgres (`unaccent`) y por eso no entra en esta corrección.
- **Prueba de regresión:** CP-1491 y CP-1492 en `listados-y-filtros.e2e-spec.ts`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-193 — Locadores: los propietarios sin movimientos faltan (sobre todo con otra moneda), sin búsqueda ni paginación, y el clic con Ctrl o central se intercepta

- **Requisito afectado:** RF-14.
- **Origen:** revisión de los listados y filtros pedida por el profesor de la tesis.
- **Caso que lo detecta:** CP-1495.
- **Severidad:** media.
- **Pasos para reproducir:** dar de alta una persona con el rol Propietario sin contratos, abrir Locadores y elegir USD; en pantalla ancha, abrir un locador con Ctrl+clic.
- **Resultado esperado:** ver a toda persona con el rol Propietario con saldo cero, buscar por nombre, paginar y abrir el enlace en otra pestaña.
- **Resultado obtenido:** solo aparecen quienes tienen movimientos o son locadores de un contrato, y solo en pesos si no tienen saldo; el listado trae todo junto y el clic de la fila siempre cambia la cuenta de al lado.
- **Corrección:** `GET /owners/balances` suma a todo propietario con saldo cero (en la moneda elegida o en pesos), con `search`, `sortBy`, `page` y `limit`, y devuelve el total a pagar de todo lo filtrado; la fila deja pasar Ctrl, Cmd, Mayús y clic central.
- **Prueba de regresión:** CP-1495 en `listados-y-filtros.e2e-spec.ts` y CP-1502 en `owner-accounts.screen.test.tsx`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-194 — Listados: los filtros se pierden al volver del detalle, llegan respuestas fuera de orden y un error de carga se ve como lista vacía

- **Requisito afectado:** RF-02, RF-03, RF-04.
- **Origen:** revisión de los listados y filtros pedida por el profesor de la tesis.
- **Caso que lo detecta:** CP-1497.
- **Severidad:** media.
- **Pasos para reproducir:** filtrar Propiedades, entrar a una ficha y volver; escribir rápido una ciudad; cortar la red y abrir Contratos.
- **Resultado esperado:** conservar filtros, búsqueda, orden y página, consultar una vez al dejar de escribir, mostrar la operación que coincide con el filtro y avisar el error con un botón para reintentar.
- **Resultado obtenido:** se vuelve a la lista sin filtros, se hace una consulta por tecla y la última en llegar pisa a la correcta, la tarjeta muestra siempre la primera operación y el error se muestra como lista vacía.
- **Corrección:** `usePaginatedList` guarda filtros y página en la URL (opción `syncUrl`), espera al dejar de escribir (`debounce`) y descarta respuestas de consultas viejas; Contratos y Propiedades lo usan; la tarjeta usa la operación que coincide con el filtro y `ErrorNotice` ofrece reintentar.
- **Prueba de regresión:** CP-1497 a CP-1500 en `use-paginated-list.test.tsx`, `property-list.screen.test.tsx`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-195 — Personas y propiedades: con valores repetidos en el orden, la paginación repite o saltea registros

- **Requisito afectado:** RF-02, RF-03.
- **Origen:** revisión independiente de los listados y filtros.
- **Caso que lo detecta:** CP-1504.
- **Severidad:** media.
- **Pasos para reproducir:** ordenar Personas por apellido con varios apellidos iguales y recorrer las páginas.
- **Resultado esperado:** cada persona aparece una sola vez a lo largo de las páginas.
- **Resultado obtenido:** el orden por un campo repetido no es estable y una persona puede aparecer en dos páginas o en ninguna.
- **Corrección:** el orden agrega desempates fijos (nombre e id en personas; id en propiedades y contratos).
- **Prueba de regresión:** CP-1504 en `listados-y-filtros.e2e-spec.ts`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-196 — Las búsquedas de los listados no tienen tope de palabras ni de largo

- **Requisito afectado:** RF-02, RF-03, RF-04, RF-14.
- **Origen:** revisión independiente de los listados y filtros.
- **Caso que lo detecta:** CP-1507.
- **Severidad:** baja.
- **Pasos para reproducir:** buscar un texto de decenas de palabras en Personas, Propiedades, Contratos o Locadores.
- **Resultado esperado:** la consulta considera un máximo razonable de palabras.
- **Resultado obtenido:** cada palabra suma una cláusula sin índice a la consulta.
- **Corrección:** el texto se recorta a 100 caracteres y solo se usan las primeras 8 palabras (`searchWords`). Los comodines `%` y `_` se tratan como texto, como lo comprueba CP-1507.
- **Prueba de regresión:** CP-1507 en `listados-y-filtros.e2e-spec.ts`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-197 — Propiedades: la búsqueda no parte el texto en palabras y no mira el número de la calle

- **Requisito afectado:** RF-03.
- **Origen:** revisión independiente de los listados y filtros.
- **Caso que lo detecta:** CP-1505.
- **Severidad:** baja.
- **Pasos para reproducir:** buscar «Belgrano 100» en Propiedades.
- **Resultado esperado:** encontrar la propiedad de Belgrano 100.
- **Resultado obtenido:** el texto entero se busca como una sola frase y no se mira el número.
- **Corrección:** cada palabra debe estar en el título, la calle, el número o la ciudad, igual que en Personas y Contratos.
- **Prueba de regresión:** CP-1505 en `listados-y-filtros.e2e-spec.ts`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-198 — La prueba de egreso de depósitos (CP-564) falla según el día del mes

- **Requisito afectado:** Depósitos y egreso.
- **Origen:** revisión independiente de los listados y filtros.
- **Caso que lo detecta:** CP-564.
- **Severidad:** baja.
- **Pasos para reproducir:** correr `depositos.e2e-spec.ts` el 28 al 31 de un mes.
- **Resultado esperado:** la prueba da el mismo resultado cualquier día.
- **Resultado obtenido:** con la fecha de hoy el prorrateo del último mes (28/30 del alquiler) más el cargo supera el depósito y el saldo a favor del inquilino deja de ser cero.
- **Corrección:** la prueba usa como fecha de egreso el primer día del mes; el código de producción no cambia.
- **Prueba de regresión:** CP-564 en `depositos.e2e-spec.ts`.
- **Evidencia rojo/verde:** sin registrar: la prueba se escribió junto con la corrección y todavía no hay ejecución de pipeline; verde en local el 28 de noviembre.

## DEF-200 — Los tickets llegan a estados con flujo propio sin cumplir sus precondiciones

- **Requisito afectado:** incidencias y reparaciones (ADR de reparaciones), flujo de tickets.
- **Origen:** revisión de la funcionalidad de tickets pedida por el profesor de la tesis.
- **Caso que lo detecta:** CP-1520, CP-1521, CP-1522 y CP-1531.
- **Severidad:** alta. Se podía dejar un ticket "Proveedor asignado" sin proveedor o "Presupuesto aprobado" sin presupuesto, y los pagos e imputaciones se apoyan en esos datos.
- **Pasos para reproducir:** `POST /tickets/:id/transition` con `ProveedorAsignado`, `PendienteAutorizacion`, `Presupuestado` o `PresupuestoAprobado` sobre un ticket recién creado.
- **Resultado esperado:** rechazo claro mientras no exista lo que ese flujo exige.
- **Resultado obtenido:** 200 y el ticket cambia de estado; la pantalla ofrecía esos estados como botones genéricos.
- **Causa raíz:** el endpoint genérico solo validaba la máquina de estados, no los datos.
- **Corrección:** la API responde 409 `TICKET_NEEDS_PROVIDER` hacia `ProveedorAsignado` sin proveedor, 409 `TICKET_NEEDS_ESTIMATE` hacia `PendienteAutorizacion` sin estimado y 409 `TICKET_USE_OWN_FLOW` hacia `Presupuestado` y `PresupuestoAprobado`, que solo se alcanzan cargando y aprobando el presupuesto. La pantalla ofrece cada estado según lo que el ticket tiene (la misma regla, `ticketTransitionBlock`, en la API y en la pantalla) y traduce el código.
- **Prueba de regresión:** CP-1520 a CP-1522 en `tickets-backoffice.e2e-spec.ts`, CP-1531 y CP-1532 en `tickets/[id]/page.screen.test.tsx` y `lib/ticket-transitions.test.ts`; CP-508 de `incidencias.e2e-spec.ts` pasó a comprobar el rechazo y cancela desde `PendienteAutorizacion` llegando por el estimado real.
- **Evidencia rojo/verde:** corrección y pruebas en `652ceba0`, `2a26e41f`, `92363401` y `095f8d40`.

## DEF-201 — El rol Soporte no ve a nadie en la lista de responsables

- **Requisito afectado:** gestión de tickets (Soporte gestiona tickets).
- **Origen:** revisión de la funcionalidad de tickets.
- **Caso que lo detecta:** CP-1523, CP-1524 y CP-1533.
- **Severidad:** media.
- **Pasos para reproducir:** entrar como Soporte al detalle de un ticket; la pantalla pedía `GET /users`, que es solo de Admin y Gerente.
- **Resultado esperado:** Soporte puede reasignar.
- **Resultado obtenido:** lista vacía y mensaje "no hay usuarios".
- **Corrección:** `GET /tickets/assignable-users` (Admin, Gerente, Soporte; id, nombre y rol de los activos que gestionan tickets); la pantalla lo usa.
- **Prueba de regresión:** CP-1523 y CP-1524 en `tickets-backoffice.e2e-spec.ts`; CP-1533 en `tickets/[id]/page.screen.test.tsx`.
- **Evidencia rojo/verde:** corrección y pruebas en `652ceba0` y `92363401`.

## DEF-202 — Reasignar un ticket no valida al responsable, no cambia el estado y no avisa

- **Requisito afectado:** gestión de tickets.
- **Origen:** revisión de la funcionalidad de tickets.
- **Caso que lo detecta:** CP-1525 a CP-1527 y CP-1547.
- **Severidad:** media.
- **Pasos para reproducir:** `PATCH /tickets/:id` con un `assignedToUserId` inexistente, inactivo o de otra inmobiliaria; o con uno válido sobre un ticket Abierto.
- **Resultado esperado:** 404/400 con código claro; el ticket Abierto pasa a Asignado como en el alta; el asignado recibe un aviso interno.
- **Resultado obtenido:** error de base de datos o asignación sin cambio de estado ni aviso.
- **Corrección:** validación `USER_NOT_FOUND`, `USER_INACTIVE` y `USER_CANNOT_MANAGE_TICKETS` (también en el alta), paso a Asignado y notificación al asignado (tipo `TicketStatusChanged`: un tipo propio exige una migración de la base; además el corte de 24 horas por usuario, tipo y ticket puede omitir una segunda asignación del mismo ticket el mismo día). El paso de `Abierto` a `Asignado` por `PATCH` avisa también al inquilino que abrió el ticket, igual que `/transition`. Quien se asigna a sí mismo no recibe aviso. Se agregaron las etiquetas de los tipos `TicketCreated`, `TicketStatusChanged` y `TicketCommentAdded` en es y en.
- **Prueba de regresión:** CP-1525 a CP-1527 en `tickets-backoffice.e2e-spec.ts`; CP-1547 en `tickets.backoffice.spec.ts`.
- **Evidencia rojo/verde:** corrección y pruebas en `652ceba0`, `095f8d40`.

## DEF-203 — El listado muestra un error de carga como "no hay tickets" y agrupa solo dentro de cada página

- **Requisito afectado:** gestión de tickets.
- **Origen:** revisión de la funcionalidad de tickets.
- **Caso que lo detecta:** CP-1528, CP-1529 y CP-1537 a CP-1540.
- **Severidad:** media.
- **Resultado esperado:** aviso con reintento ante un error; orden vencidos, abiertos y cerrados coherente al paginar; filtros por responsable ("Mis tickets"), propiedad, categoría y texto; "Nuevo ticket" solo para quien puede crear; selectores con etiqueta accesible.
- **Resultado obtenido:** lista vacía ante cualquier error; el orden se rehacía en cada página de 20; la API no tenía búsqueda por texto.
- **Corrección:** el servidor ordena y pagina sobre el orden global de grupos (cada fila trae `group` y `meta.groupTotals` el total de cada grupo), admite `q` (título y descripción); la pantalla usa ese orden, muestra el total del grupo en cada sección, filtra la propiedad con el selector con búsqueda y no pide los usuarios asignables a quien no gestiona tickets.
- **Prueba de regresión:** CP-1528 y CP-1529 en `tickets-backoffice.e2e-spec.ts`; CP-1537 a CP-1540 en `tickets/page.screen.test.tsx`.
- **Evidencia rojo/verde:** corrección y pruebas en `652ceba0`, `92363401` y `3f1c1d45`.

## DEF-204 — El alta de tickets tiene textos fijos, ignora errores de carga y solo ofrece 100 propiedades

- **Requisito afectado:** gestión de tickets, i18n.
- **Origen:** revisión de la funcionalidad de tickets.
- **Caso que lo detecta:** CP-1541 a CP-1544.
- **Severidad:** media.
- **Corrección:** textos en i18n (es y en); aviso con reintento si fallan categorías o responsables; selector de propiedad con búsqueda en servidor (`PropertyPicker`, reutilizable); responsable, contrato vinculado y fotos (cada foto se sube como comentario del ticket creado, que es lo que admite la API; si alguna falla se reintentan solo esas, sobre el ticket ya creado), y el rol, el estado del contrato y las fechas se muestran traducidos y en el idioma activo.
- **Prueba de regresión:** CP-1541 a CP-1543 en `tickets/new/page.screen.test.tsx`; CP-1544 en `property-picker.test.tsx`.
- **Evidencia rojo/verde:** corrección y pruebas en `92363401` y `3f1c1d45`.

## DEF-205 — El personal no puede adjuntar una imagen al comentar un ticket

- **Requisito afectado:** gestión de tickets.
- **Origen:** revisión de la funcionalidad de tickets.
- **Caso que lo detecta:** CP-1534.
- **Severidad:** baja.
- **Resultado obtenido:** la API acepta imagen multipart, pero el formulario enviaba solo JSON.
- **Corrección:** adjuntar imagen con vista previa, validación de tipo y tamaño (10 MB) y envío como formulario; un comentario puede ser solo la foto (con un texto por defecto traducido). Los tipos aceptados son los que el servidor procesa (JPEG, PNG, WebP, GIF, AVIF y TIFF); HEIC se rechaza en la pantalla y en la API (400 `UNSUPPORTED_IMAGE_TYPE`).
- **Prueba de regresión:** CP-1534 en `tickets/[id]/page.screen.test.tsx`.
- **Evidencia rojo/verde:** corrección y pruebas en `92363401`, `095f8d40` y `3f1c1d45`.

## DEF-206 — Las categorías de tickets no se administran desde la pantalla y recrear una dada de baja falla

- **Requisito afectado:** configuración de tickets.
- **Origen:** revisión de la funcionalidad de tickets.
- **Caso que lo detecta:** CP-1530 y CP-1545.
- **Severidad:** media.
- **Resultado obtenido:** la API tenía alta, edición y baja sin pantalla; crear una categoría con el nombre de una dada de baja devolvía `DUPLICATE_CATEGORY`.
- **Corrección:** pantalla de categorías en Configuración (Admin y Gerente edita; el resto las ve); la API reactiva la categoría dada de baja al recrearla, conservando el orden, el icono y el color que no se envían (`null` borra el icono o el color); una activa sigue dando `DUPLICATE_CATEGORY`.
- **Prueba de regresión:** CP-1530 en `tickets-backoffice.e2e-spec.ts`; CP-1545 en `ticket-categories-manager.test.tsx`.
- **Evidencia rojo/verde:** corrección y pruebas en `652ceba0`, `92363401` y `095f8d40`.

## DEF-207 — La tarjeta de proveedor del detalle muestra textos de otro contexto y los botones en curso no tienen texto accesible

- **Requisito afectado:** gestión de tickets, accesibilidad.
- **Origen:** revisión de la funcionalidad de tickets.
- **Caso que lo detecta:** CP-1535 y CP-1536.
- **Severidad:** baja.
- **Resultado obtenido:** la tarjeta decía "Asignar proveedor" aunque ya hubiera uno y usaba la cadena "sin responsable"; mientras cargaban, los botones mostraban solo "…".
- **Corrección:** título "Proveedor asignado" cuando corresponde, cadena propia sin proveedor, y texto accesible (`sr-only` y `aria-busy`) en reasignar, cambio de estado y asignar proveedor.
- **Prueba de regresión:** CP-1535 y CP-1536 en `tickets/[id]/page.screen.test.tsx`.
- **Evidencia rojo/verde:** corrección y pruebas en `92363401`.

## DEF-208 — Un ticket reabierto salta a los estados de presupuesto con los datos de la vuelta anterior

- **Requisito afectado:** incidencias y reparaciones.
- **Origen:** revisión de la corrección de DEF-200.
- **Caso que lo detecta:** CP-1548.
- **Severidad:** media. El ticket quedaba en `PresupuestoAprobado` con el proveedor y el costo anteriores sin aprobar el presupuesto nuevo.
- **Pasos para reproducir:** aprobar un presupuesto, llevar el ticket a `Resuelto` y reabrirlo; `POST /tickets/:id/transition` a `Presupuestado` y luego a `PresupuestoAprobado`.
- **Resultado esperado:** rechazo mientras no se cargue y apruebe el presupuesto nuevo.
- **Resultado obtenido:** la condición "hay un presupuesto" se cumplía con el de la vuelta anterior y el salto era posible.
- **Corrección:** el cambio de estado genérico rechaza siempre `Presupuestado` y `PresupuestoAprobado` (409 `TICKET_USE_OWN_FLOW`); solo quedan como condición `ProveedorAsignado` (exige proveedor) y `PendienteAutorizacion` (exige estimado). Al reabrir, el ticket conserva el proveedor, el costo, el estimado, el tope preautorizado y los presupuestos de la vuelta anterior (reabrir solo limpia las fechas de resolución y cierre). Queda abierto qué debería borrarse: por ejemplo, el tope preautorizado anterior sigue contando para decidir si un estimado nuevo exige autorización del locador. No se cambió porque el comportamiento correcto no está definido.
- **Prueba de regresión:** CP-1548 en `tickets-backoffice.e2e-spec.ts` y CP-1546 en `tickets.backoffice.spec.ts`.
- **Evidencia rojo/verde:** corrección y pruebas en `095f8d40`.

## DEF-209 — Un comentario con imagen que falla al subir deja el comentario sin su imagen y duplica el texto al reintentar

- **Requisito afectado:** gestión de tickets.
- **Origen:** revisión de la corrección de DEF-205.
- **Caso que lo detecta:** CP-1549.
- **Severidad:** media.
- **Pasos para reproducir:** `POST /tickets/:id/comments` con una imagen que no se puede procesar o subir; reintentar.
- **Resultado esperado:** no queda ningún comentario hasta que la imagen esté subida.
- **Resultado obtenido:** el comentario se creaba antes de procesar la imagen y, si fallaba, quedaba sin adjunto; el reintento del cliente lo duplicaba.
- **Corrección:** la imagen se procesa y se sube primero y el comentario y su adjunto se crean en una transacción; si la base falla se retira la imagen subida. Una imagen de un tipo que el servidor no procesa (HEIC) da 400 `UNSUPPORTED_IMAGE_TYPE`.
- **Prueba de regresión:** CP-1549 en `tickets.backoffice.spec.ts` y en `tickets-backoffice.e2e-spec.ts`.
- **Evidencia rojo/verde:** corrección y pruebas en `095f8d40`.

## DEF-215 — Eliminar una etapa o un embudo elimina por cascada a todos los interesados que tenía, con sus interacciones y visitas

- **Requisito afectado:** ninguno en particular: es una regla transversal de la revisión de la tesis.
- **Origen:** revisión de la tesis por el profesor (28 de noviembre): ningún dato debe perderse por una eliminación.
- **Caso que lo detecta:** CP-1590.
- **Severidad:** alta. Es pérdida de datos sin aviso: la pantalla pedía confirmar y no decía que los interesados de la etapa se iban con ella.
- **Pasos para reproducir:** crear un interesado en la primera etapa de un embudo, con una interacción y una visita; `DELETE /pipelines/:pipelineId/stages/:stageId` de esa etapa (o `DELETE /pipelines/:id` del embudo).
- **Resultado esperado:** la operación no borra interesados: la etapa con interesados exige indicar a qué etapa pasan y el embudo con interesados no se elimina.
- **Resultado obtenido:** 200, y el interesado, sus interacciones y sus visitas desaparecían (`Lead.pipeline` y `Lead.currentStage` eran `onDelete: Cascade`).
- **Corrección:** las relaciones hacia personas, propiedades, interesados, embudos, etapas, servicios, emisores y certificados de ARCA y liquidaciones, más las tres que apuntan a usuarios por historia (reclamos, comentarios y puntuaciones), pasan a `Restrict` (migración `cascadas_restrict`, con su verificación en el ensayo de migraciones). `DELETE /pipelines/:pipelineId/stages/:stageId` acepta `moveLeadsTo`; sin destino y con interesados responde 409 `STAGE_HAS_LEADS` con el conteo; con destino mueve a todos los interesados con su historial, deja la operación en la bitácora (cuántos, de qué etapa a cuál), elimina la etapa y renumera las demás, todo en una transacción. `DELETE /pipelines/:id` responde 409 `PIPELINE_HAS_LEADS` si el embudo tiene interesados. `GET /pipelines/:id` informa los interesados de cada etapa y el diálogo de la pantalla muestra el conteo y obliga a elegir la etapa de destino. El borrado de un borrador de liquidación borra sus renglones de forma explícita y, si el borrador tiene pagos o punitorios generados, responde 409 (`LIQUIDACION_HAS_PAYMENTS`, `LIQUIDACION_HAS_PENALTIES`) sin borrar nada. Además, las operaciones de etapas validan que el embudo sea de la inmobiliaria y toman un bloqueo de fila sobre el embudo.
- **Limitación conocida:** el borrado del certificado de ARCA sigue llevándose su registro de accesos, igual que antes (ahora de forma explícita, en la misma transacción); lo resuelve el PR que lo pase a eliminación lógica.
- **Prueba de regresión:** CP-1590 a CP-1599 en `pipelines-sin-perdida.e2e-spec.ts`; CP-1600 y CP-1601 en `delete-stage-dialog.test.tsx` y el `page.test.tsx` de la configuración del embudo; CP-1602 a CP-1604 y CP-1606 a CP-1608 en las pruebas unitarias de embudos, liquidaciones y certificados; CP-1609 en `liquidaciones.e2e-spec.ts`; CP-1605 en el ensayo de migraciones.
- **Evidencia rojo/verde:** CP-1590 en rojo contra el código anterior (la eliminación respondía 200 en lugar de 409 y el interesado desaparecía); en verde con la corrección, junto con el resto del catálogo de la API.

## DEF-220 — Lo que se quita de un documento no deja registro de qué era

- **Requisito afectado:** trazabilidad de la información (nada desaparece sin dejar rastro).
- **Origen:** revisión del profesor de la tesis previa a la entrega: las partes internas de un documento se quitan en firme y el registro de auditoría no decía qué se había quitado.
- **Caso que lo detecta:** CP-1615 a CP-1623.
- **Severidad:** alta. Quitar un renglón de una liquidación en borrador, un reparto de honorario, un locador, la comisión o el convenio de un contrato cambia dinero, y después no había forma de saber qué valía lo quitado ni quién lo quitó.
- **Pasos para reproducir:** `DELETE /liquidaciones/:id/line-items/:lineItemId`, `DELETE /fees/:id/shares/:shareId`, `DELETE /contracts/:id/lessors/:lessorId`, `PUT /contracts/:id/lessors`, `DELETE /contracts/:id/commission` o `DELETE /contracts/:id/agreements/:agreementId`; consultar `GET /audit-logs`.
- **Resultado esperado:** una fila de auditoría por cada quita, dentro de la misma transacción, con quién, cuándo y el contenido completo de lo quitado.
- **Resultado obtenido:** una fila genérica con la entidad y el id del documento padre y sin el contenido de lo quitado (en las quitas de repartos y comisiones del equipo, la fila del servicio no decía de qué honorario salían).
- **Corrección:** cada servicio registra la quita en la transacción que borra (`DELETE` con `before`, `operation` y `parent`); el reemplazo del conjunto de locadores deja un único `UPDATE` con el antes y el después como listas; el renglón de liquidación suma el `sourceType` y `sourceId` que libera y los renglones de excedente que caen con él; el convenio guarda sus versiones de términos. Cuando un servicio audita durante el pedido, el interceptor ya no escribe la fila genérica del documento padre (ver DEF-221).
- **Además:** el recálculo de un borrador tras un ajuste guardaba solo totales y borraba como si fueran generados los renglones de alquiler cargados a mano; ahora esos renglones llevan la marca `Manual` y no se tocan, y la auditoría del recálculo guarda los renglones quitados y los creados completos (CP-1629). Los renglones de alquiler anteriores a la marca no se distinguen de los generados (no hay forma de saberlo sin una columna nueva): siguen regenerándose, con la auditoría completa. Al cambiar el tipo de un seguimiento se conservan quién y cuándo hizo cada tarea, y la auditoría trae las tareas de antes y de después.
- **Prueba de regresión:** CP-1615 a CP-1617 en `contract-lessors.service.spec.ts` y `contract-rules.service.spec.ts`; CP-1618 a CP-1622 en los e2e `centro-de-carga`, `honorarios`, `locadores-apoderados`, `renditions` y `reglas-del-contrato`; CP-1629 en `ajuste-del-mes-en-la-liquidacion` y `vencimientos`.
- **Evidencia rojo/verde:** las pruebas nuevas fallan contra el código anterior (no había fila de auditoría de lo quitado) y pasan con la corrección, en la ejecución local de la API y de los e2e.

## DEF-221 — El registro de auditoría nombra mal la entidad y en rutas anidadas guarda la del padre

- **Requisito afectado:** trazabilidad.
- **Origen:** revisión de la auditoría para la misma observación del profesor.
- **Caso que lo detecta:** CP-1610 a CP-1614, CP-1626 a CP-1628.
- **Severidad:** media. El filtro por entidad de `GET /audit-logs` no coincidía con el nombre del modelo y los DELETE de colecciones anidadas (`DELETE /persons/:id/bank-accounts/:accountId`) quedaban como `DELETE Person` con el id del padre aunque el padre siguiera existiendo. Una migración que lea la bitácora para saber qué personas o propiedades estaban eliminadas se confundiría.
- **Pasos para reproducir:** crear una propiedad o una categoría de incidencias y mirar `entity`; quitar una cuenta bancaria de una persona y mirar `entity` y `entityId`.
- **Resultado esperado:** el nombre del modelo (`Property`, `TicketCategory`); en una colección anidada, la entidad y el id del hijo.
- **Resultado obtenido:** el segmento de la URL sin la "s" final (`Propertie`, `Ticket-categorie`) y, en rutas anidadas, la entidad y el id del padre.
- **Corrección:** (a) un mapa explícito de segmento de ruta a modelo, con test que recorre los controladores y falla si uno que modifica datos no está en el mapa ni en una lista de exclusiones justificadas; la regla anterior queda de respaldo para lo no mapeado; (b) si durante el pedido un servicio ya dejó su fila de auditoría (marca en el contexto del pedido), el interceptor no escribe la genérica; (c) en las colecciones anidadas cuyo servicio todavía no audita (roles, cuentas bancarias, documentos, poderes, imágenes y titularidades) la fila genérica es del hijo, con `metadata.route` y `metadata.parent`; (d) `GET /audit-logs?entity=` busca el nombre nuevo y el viejo; (e) `AuditOperation(operation, action?)` permite registrar un POST como UPDATE sin agregar valores al enum de acciones. Los registros históricos no se modifican.
- **Lo que no queda corregido (dato para la migración de eliminación lógica):** en los registros anteriores a este cambio un `DELETE` sobre `Person`, `Property`, `Ticket` o `Contract` con el `entityId` del padre **no se puede distinguir con certeza** de la baja del propio padre: la fila no guarda la ruta, el cuerpo de un DELETE está vacío (`changes` nulo) y la baja del padre tampoco borra la fila. Esos registros no son una fuente fiable de qué estaba eliminado; la migración debe partir del estado actual de las tablas (`isActive`) y, a lo sumo, usar el registro como indicio. Los registros posteriores sí se distinguen: `entity` es el del hijo, con `metadata.parent` y `metadata.route`. Los registros anteriores de `Propertie` (propiedades) y `Ticket-categorie` se reconocen por el nombre, y el filtro los trae junto con los nuevos.
- **Prueba de regresión:** CP-1610 a CP-1614 en `audit-entity.spec.ts` y `audit.interceptor.spec.ts`; CP-1627 y CP-1628 en los mismos y en `audit-trail.e2e-spec.ts`; CP-1626 en `audit-trail.e2e-spec.ts`.
- **Evidencia rojo/verde:** las pruebas nuevas no compilan o fallan contra el código anterior (sin mapa de entidades, sin marca de auditoría por servicio y con la entidad del padre en rutas anidadas) y pasan con la corrección.

## DEF-222 — Poner en cero el saldo inicial de una cuenta borra el movimiento de caja

- **Requisito afectado:** un movimiento de caja nunca se elimina.
- **Origen:** revisión de las eliminaciones físicas de la API.
- **Caso que lo detecta:** CP-1625.
- **Severidad:** media. El cambio se auditaba, pero la fila del libro de caja desaparecía.
- **Pasos para reproducir:** `POST /financial-accounts/:id/opening-balance` con un importe y luego con `amount: "0"`.
- **Resultado esperado:** la fila se conserva con importe cero y la auditoría registra el cambio.
- **Resultado obtenido:** la fila se borraba.
- **Corrección:** el saldo inicial en cero actualiza la fila con importe 0 (auditoría `UPDATE` con el antes, el después y el motivo); cargar un importe otra vez corrige la misma fila. El libro (`GET /cash-movements`) no lista un saldo inicial en cero; los saldos y los totales no cambian porque suma cero.
- **Prueba de regresión:** CP-1625 en `saldo-inicial-custodia.e2e-spec.ts`.
- **Evidencia rojo/verde:** la prueba falla contra el código anterior (la fila ya no existe) y pasa con la corrección.

## DEF-223 — La unión de personas borra las filas repetidas sin guardar su contenido

- **Requisito afectado:** trazabilidad.
- **Origen:** misma revisión.
- **Caso que lo detecta:** CP-1624.
- **Severidad:** media. La auditoría de la unión contaba cuántas filas se descartaban, pero no cuáles.
- **Resultado esperado:** las filas descartadas por repetidas quedan completas en la auditoría de la unión.
- **Resultado obtenido:** solo el conteo (`discarded`).
- **Corrección:** la auditoría de la unión suma `discardedRows`, con la fila completa de cada una (también las cuentas bancarias repetidas, con la cuenta que las reemplaza).
- **Prueba de regresión:** CP-1624 en `data-quality.e2e-spec.ts`.
- **Evidencia rojo/verde:** la prueba falla contra el código anterior (no hay `discardedRows`) y pasa con la corrección.

## DEF-224 — El importador de contratos reemplaza partes y locadores sin dejar rastro del lote

- **Requisito afectado:** trazabilidad de las cargas masivas.
- **Origen:** misma revisión.
- **Caso que lo detecta:** CP-1623.
- **Severidad:** media. Un lote que cambia los locadores o las partes de un contrato borraba las filas anteriores sin registro.
- **Resultado esperado:** un `UPDATE` con las filas anteriores y las nuevas y el identificador del lote.
- **Resultado obtenido:** ninguno.
- **Corrección:** `syncParties` y `syncLessors` registran el reemplazo en la transacción de la fila, con `batchId` en la auditoría; un ensayo (`dryRun`) se deshace con sus filas de auditoría.
- **Prueba de regresión:** CP-1623 en `import-batches.e2e-spec.ts`.
- **Evidencia rojo/verde:** la prueba falla contra el código anterior y pasa con la corrección.

## DEF-210 — La interfaz en inglés muestra textos sin traducir o con una traducción literal que no se entiende

- **Requisito afectado:** la interfaz completa en español y en inglés (pedido de la revisión del profesor).
- **Origen:** revisión de la interfaz por el profesor de la tesis.
- **Caso que lo detecta:** CP-1550.
- **Severidad:** alta. La entrega exige la interfaz completa en cada idioma.
- **Pasos para reproducir:** cambiar el idioma a inglés y recorrer pantallas, filtros, estados y mensajes de error.
- **Resultado esperado:** todo texto traducido, con las siglas y los nombres propios sin tocar.
- **Resultado obtenido:** 1.980 textos de `en.json` sin traducir, a medio traducir o con un término distinto del de otras pantallas, y 300 de `es.json` con mayúsculas de título, tratamiento de usted o anglicismos.
- **Causa raíz:** las claves se cargaron pantalla por pantalla sin un glosario y sin una prueba que compare el texto de los dos idiomas.
- **Corrección:** se revisaron los 7.002 textos de cada idioma contra un glosario único (`docs/glosario.md`) y se corrigieron los 1.980 del inglés y los 300 del español.
- **Prueba de regresión:** CP-1550 a CP-1552 en `apps/web/test/i18n-glosario.spec.ts`; quedan 147 textos iguales en los dos idiomas, todos legítimos (siglas, formatos, «Total») y listados con su motivo.
- **Evidencia rojo/verde:** con los mensajes anteriores a la revisión CP-1550 y CP-1553 fallan (28 nov: 8 de los 9 casos de `i18n-glosario.spec.ts` en rojo); con los mensajes corregidos pasan los 9 (28 nov).

## DEF-211 — Un mismo concepto se llama distinto según la pantalla y el idioma

- **Requisito afectado:** la interfaz completa en español y en inglés.
- **Origen:** revisión de la interfaz por el profesor de la tesis.
- **Caso que lo detecta:** CP-1553.
- **Severidad:** alta. El usuario no sabe si «Lead», «Interesado» y «Consulta» son la misma cosa.
- **Pasos para reproducir:** comparar los rótulos de una misma entidad en el menú, el listado, el detalle y los reportes.
- **Resultado esperado:** un solo término por concepto y por idioma.
- **Resultado obtenido:** convivían, por ejemplo, «Lead» e «Interesado», «Pipeline» y «Embudo», «Propietario», «Titular» y «Locador», «Mail», «Email» y «Correo», y «Personal», «Empleado» y «Equipo»; en inglés, «owner», «landlord» y «lessor» para la misma parte.
- **Causa raíz:** sin glosario, cada pantalla eligió su propio término.
- **Corrección:** `docs/glosario.md` fija el término de cada concepto, y los textos del español y del inglés, los documentos y las pruebas de pantalla se alinearon con él.
- **Prueba de regresión:** CP-1553 en `apps/web/test/i18n-glosario.spec.ts` (lista corta de variantes descartadas por idioma; excluye el vocabulario legal de plantillas y carta documento).
- **Evidencia rojo/verde:** igual que DEF-210 para CP-1553; las pruebas de pantalla que citaban los rótulos viejos pasaron a los nuevos y quedan en verde (28 nov).

## DEF-212 — Textos escritos en el código quedan en español en la interfaz en inglés

- **Requisito afectado:** la interfaz completa en español y en inglés.
- **Origen:** barrido del código de la web durante la revisión.
- **Caso que lo detecta:** CP-1555 a CP-1558 y CP-1560 a CP-1562.
- **Severidad:** media.
- **Pasos para reproducir:** en inglés, abrir la configuración fiscal, emitir una factura, entrar a Proveedores, ver las migas de navegación, el acceso o la pantalla de error.
- **Resultado esperado:** todo en inglés.
- **Resultado obtenido:** estados de la delegación, nombres de comprobantes, condiciones frente al IVA, textos de Proveedores, migas, pie del acceso, pantalla de error y descripción del sitio, en español.
- **Causa raíz:** textos y mapas de rótulos escritos en el código, en vez de salir de los mensajes, con un segundo mapa de migas que repetía los rótulos del menú.
- **Corrección:** los textos pasan a los mensajes de los dos idiomas; las migas leen los rótulos del menú; los metadatos del acceso y del sitio se generan por idioma.
- **Prueba de regresión:** CP-1555 a CP-1558 y CP-1560 a CP-1562 en los archivos de pruebas de cada componente.
- **Evidencia rojo/verde:** CP-1555 a CP-1558 y CP-1560 a CP-1562 son casos nuevos que ejercitan los textos que antes estaban en el código; verde el 28 nov.

## DEF-213 — Tipos de índice, de convenio y de notificación sin rótulo en los dos idiomas

- **Requisito afectado:** la interfaz completa en español y en inglés.
- **Origen:** comparación de los enums de `@realfy/shared` con los mensajes.
- **Caso que lo detecta:** CP-1554.
- **Severidad:** media. Sin rótulo, la pantalla muestra el valor interno del enum.
- **Resultado esperado:** cada opción tiene su texto.
- **Resultado obtenido:** faltaban `TasaActivaBNA`, las prórrogas y renovaciones como convenio y seis tipos de notificación.
- **Corrección:** se agregaron los rótulos en español y en inglés.
- **Prueba de regresión:** CP-1554 recorre los tres enums contra los dos catálogos.
- **Evidencia rojo/verde:** igual que DEF-210 para CP-1554 (los tres casos en rojo con los mensajes anteriores); verde el 28 nov.

## DEF-214 — Los importes de la confirmación del egreso salen con formato argentino aunque la interfaz esté en inglés

- **Requisito afectado:** la interfaz completa en español y en inglés.
- **Origen:** barrido del código de la web durante la revisión.
- **Caso que lo detecta:** CP-1559.
- **Severidad:** baja.
- **Resultado esperado:** punto decimal y coma de miles en inglés.
- **Resultado obtenido:** el formato `es-AR` fijo en el código daba «98.749,50».
- **Corrección:** el asistente usa `formatNumber` con el idioma activo.
- **Prueba de regresión:** CP-1559 en `move-out-wizard.idioma.test.tsx`.
- **Evidencia rojo/verde:** CP-1559 es un caso nuevo; con el formato fijo `es-AR` el importe en inglés salía «98.749,50»; verde el 28 nov.

## DEF-230 — El alta y la edición de proveedores copian el cuerpo del pedido a la base

- **Requisito afectado:** seguridad de los datos de las personas.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1652, CP-1653
- **Severidad:** alta. Quien tiene un rol de ventas podía escribir campos y relaciones anidadas de la persona (`portalCredential`, `roles`, `bankAccounts`, `id`, `isActive`, `tenantId`) y guardar un CUIT sin dígito verificador.
- **Resultado esperado:** el alta y la edición validan los datos de la persona con el esquema de `POST /persons` y los del perfil con el propio; lo que no está en la lista responde 400 y no escribe nada.
- **Resultado obtenido:** el cuerpo se pasaba tal cual a Prisma.
- **Corrección:** `CreateProviderSchema` y `UpdateProviderSchema` (estrictos) en `@realfy/shared`; el servicio pasa a Prisma solo una lista explícita de columnas (`pickPersonFields`) y acepta los datos bancarios como el alta de personas. Una prueba de política (CP-1669) falla si un archivo nuevo escribe personas sin revisarlo.
- **Prueba de regresión:** CP-1652 y CP-1653 en `altas-y-sesion-del-portal.e2e-spec.ts`; CP-1651 en `person.schema.spec.ts`; CP-1668 y CP-1669 como pruebas unitarias.
- **Evidencia rojo/verde:** las pruebas de extremo a extremo fallan contra el código anterior (el pedido con `portalCredential` responde 201 y el CUIT con dígito verificador incorrecto se guarda) y pasan con la corrección (29 nov).

## DEF-231 — El CUIT se guarda como se escribe y el mismo número con y sin guiones no choca

- **Requisito afectado:** identidad única de las personas.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1654, CP-1674, CP-1675
- **Severidad:** media. El esquema admite 91 escrituras de un mismo número (sin guiones, con uno o con dos, hasta 13 caracteres) y el índice único `(tenantId, cuit)` solo reconoce la idéntica; un repetido llegaba a la base como error interno.
- **Resultado esperado:** el mismo CUIT se guarda en una sola forma (`XX-XXXXXXXX-X`) y un repetido responde 409 `PERSON_CUIT_EXISTS`, aunque la ficha anterior lo tenga escrito distinto.
- **Resultado obtenido:** dos fichas con el mismo número, una con guiones y otra sin.
- **Corrección:** `canonicalCuit` y `cuitField` en `@realfy/shared`, aplicados en el alta y la edición de personas y proveedores y en las dos importaciones; `assertCuitAvailable` compara los 11 dígitos. Los valores ya guardados no se tocan: se normalizan en un cambio posterior con su migración.
- **Prueba de regresión:** CP-1654, CP-1655, CP-1674 y CP-1675 en `altas-y-sesion-del-portal.e2e-spec.ts`; CP-1650 en `person.schema.spec.ts`. El control corre solo si los dígitos del CUIT cambian: una ficha con un CUIT repetido de antes se puede seguir editando y su CUIT guardado no se reescribe. Las dos importaciones informan el repetido por fila con un mensaje propio (`cuit`, o `DUPLICATE_KEY` en el lote) y `validateCuit` valida los mismos dígitos que `canonicalCuit` guarda (con puntos, guiones o espacios).
- **Evidencia rojo/verde:** las pruebas fallan contra el código anterior y pasan con la corrección (29 nov).

## DEF-232 — Asignar un interesado acepta cualquier usuario

- **Requisito afectado:** integridad de la asignación de interesados.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1656, CP-1657
- **Severidad:** media. La clave foránea no mira la inmobiliaria: se podía asignar a un usuario dado de baja, de otra inmobiliaria o sin permiso para gestionar interesados.
- **Resultado esperado:** el alta y la reasignación exigen un usuario de la inmobiliaria, activo y con rol Admin, Gerente o Ventas (404 `USER_NOT_FOUND`, 400 `USER_INACTIVE`, 400 `USER_CANNOT_MANAGE_LEADS`) y no cambian nada si fallan.
- **Resultado obtenido:** se guardaba cualquier identificador.
- **Corrección:** `assertAssignable` en `LeadsService`, con el mismo criterio que los reclamos. La edición del interesado no acepta el responsable.
- **Prueba de regresión:** CP-1656 y CP-1657 en `altas-y-sesion-del-portal.e2e-spec.ts` y `leads.assign.spec.ts`.
- **Evidencia rojo/verde:** las pruebas de rechazo fallan contra el código anterior (responde 201 y 200) y pasan con la corrección (29 nov).

## DEF-233 — El correo del equipo distingue mayúsculas y espacios

- **Requisito afectado:** coherencia del ingreso del equipo.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1658, CP-1659, CP-1667, CP-1671 a CP-1673
- **Severidad:** media. Quien fue invitado como `Juan@…` no podía entrar escribiendo `juan@…`, y el registro admitía el mismo correo con otras mayúsculas.
- **Resultado esperado:** el correo se compara sin distinguir mayúsculas ni espacios de los extremos y se guarda en minúsculas en el registro, la invitación y su aceptación.
- **Resultado obtenido:** entraba solo la escritura exacta.
- **Corrección:** `normalizeLoginEmail` y `sameEmail` en `common/auth/login-email.ts`, usados en el registro, el ingreso, el pedido de restablecimiento y la invitación; las cuentas ya guardadas con mayúsculas siguen entrando sin tocar sus datos. La comparación escapa `%`, `_` y `\` (`equals` con `mode: 'insensitive'` es un `ILIKE`: `%@x.test` o `a_b@x.test` seleccionaban cuentas ajenas) y es la misma en todos los caminos (`sameEmail`). Decisión del responsable: un correo, una cuenta en todo el sistema. La invitación y su aceptación verifican la unicidad global con el cliente base y rechazan con el mismo error (`USER_ALREADY_EXISTS`) exista el correo en la propia inmobiliaria o en otra; el ingreso y el restablecimiento (y el ingreso al portal, dentro de la inmobiliaria) eligen siempre la cuenta más antigua (`createdAt`, después `id`) y dejan una advertencia sin datos personales. **Queda para un cambio posterior:** el índice único global del correo en minúsculas, con su migración y el listado de los choques que ya existan.
- **Prueba de regresión:** CP-1658, CP-1659 y CP-1671 a CP-1673 en `altas-y-sesion-del-portal.e2e-spec.ts` (contra la base real); CP-1667, CP-1671 y CP-1673 en `login-email.spec.ts`, `auth.service.login.spec.ts` y `portal-auth.service.spec.ts`.
- **Evidencia rojo/verde:** las pruebas fallan contra el código anterior y pasan con la corrección (29 nov).

## DEF-234 — La renovación de la sesión del portal nunca funciona

- **Requisito afectado:** continuidad de la sesión del inquilino.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1660, CP-1666, CP-1676
- **Severidad:** alta. La web leía `data.tokens.accessToken` y la API responde `{ accessToken, refreshToken }`: la renovación fallaba siempre y la sesión se cortaba a los 15 minutos.
- **Resultado esperado:** un 401 renueva con el token de refresco, guarda el par nuevo y repite el pedido original.
- **Resultado obtenido:** la renovación se contaba como fallida y se volvía al ingreso.
- **Corrección:** el cliente del portal lee el par sin envoltorio y trata una respuesta sin tokens como renovación fallida; el contrato queda documentado en `docs/api.md`. Renovar desde dos pestañas cerraba la sesión (la segunda usaba un token ya rotado y se tomaba por robo): el servidor rota con un reclamo atómico dentro de la transacción y, en una ventana de 10 segundos, devuelve el par vigente al token recién rotado; el cliente relee el token guardado y, si otra pestaña ya lo cambió, reintenta sin renovar. Fuera de la ventana la reutilización sigue revocando todo.
- **Prueba de regresión:** CP-1666 y CP-1676 en `clients.test.ts` (401, renovación y reintento con el token nuevo; la carrera entre pestañas); CP-1660 y CP-1676 en `altas-y-sesion-del-portal.e2e-spec.ts` (forma de la respuesta, rotación, dos renovaciones a la vez y la ventana de gracia) y `portal-auth.service.spec.ts`.
- **Evidencia rojo/verde:** CP-1666 falla contra el cliente anterior (no reintenta ni guarda el par) y pasa con la corrección (29 nov).

## DEF-235 — El portal devuelve las liquidaciones completas, con borradores

- **Requisito afectado:** privacidad del inquilino.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1661, CP-1662, CP-1663, CP-1677, CP-1678
- **Severidad:** alta. `GET /portal/liquidaciones` traía la fila entera con el contrato, la propiedad completa y los renglones con su origen, sin mirar el estado; el comprobante de una liquidación ajena respondía 403 y el de un borrador se generaba.
- **Resultado esperado:** solo las emitidas (enviadas, vencidas, pagadas y las anuladas que ya se habían enviado), con una lista cerrada de campos; el comprobante de una ajena, sin emitir o inexistente responde 404; un contrato en borrador no se muestra. El PDF de una anulada tampoco se entrega (404) aunque se siga listando como anulada, y las liquidaciones de un contrato inactivo o en borrador no se listan, igual que el contrato.
- **Resultado obtenido:** borradores y campos internos en la respuesta.
- **Corrección:** `select` cerrado y filtro de estados en `PortalService`; revisión de contrato, reclamos, categorías, ingreso y renovación con valores testigo.
- **Prueba de regresión:** CP-1661 a CP-1663 en `altas-y-sesion-del-portal.e2e-spec.ts` y `portal.service.spec.ts`.
- **Evidencia rojo/verde:** las pruebas fallan contra el código anterior y pasan con la corrección (29 nov).

## DEF-236 — El portal no revalida la credencial en cada pedido

- **Requisito afectado:** revocación del acceso.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1660, CP-1664
- **Severidad:** alta. Dar de baja el acceso de un inquilino o eliminar a la persona tardaba hasta 15 minutos, y la renovación seguía sirviendo con la credencial dada de baja.
- **Resultado esperado:** el pedido siguiente responde 401 `PORTAL_ACCESS_REVOKED` y la renovación también falla.
- **Resultado obtenido:** el token seguía valiendo hasta vencer.
- **Corrección:** la estrategia del portal lee en cada pedido que la credencial exista, esté activa y la persona no esté eliminada (una consulta por la clave única); la renovación hace la misma comprobación.
- **Prueba de regresión:** CP-1664 y CP-1660 en `altas-y-sesion-del-portal.e2e-spec.ts`; `portal-jwt.strategy.spec.ts` y `portal-auth.service.spec.ts`.
- **Evidencia rojo/verde:** las pruebas fallan contra el código anterior y pasan con la corrección (29 nov).

## DEF-237 — Definir la contraseña del portal no tiene límite de intentos

- **Requisito afectado:** protección de las credenciales.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1670
- **Severidad:** media. `set-password` era público sin límite y el ingreso tenía el suyo escrito a mano.
- **Resultado esperado:** las dos rutas usan el límite de 5 intentos por minuto de las demás rutas con credenciales.
- **Resultado obtenido:** sin límite en `set-password`.
- **Corrección:** `@Throttle(CREDENTIALS_THROTTLE)` en las dos. La renovación sigue sin el límite estricto, como la del personal.
- **Prueba de regresión:** CP-1670 en `credentials-throttle.spec.ts` (sobre la metadata, porque en las pruebas de extremo a extremo el límite está apagado).
- **Evidencia rojo/verde:** la prueba falla contra el código anterior (`set-password` sin límite) y pasa con la corrección (29 nov).

## DEF-238 — El ingreso al portal distingue mayúsculas y espacios del correo

- **Requisito afectado:** coherencia con el ingreso del equipo.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1665, CP-1667
- **Severidad:** baja.
- **Resultado esperado:** el correo se compara sin distinguir mayúsculas ni espacios de los extremos.
- **Resultado obtenido:** solo entraba la escritura exacta.
- **Corrección:** la búsqueda de la credencial compara sin distinguir mayúsculas y, si hay varias fichas con el mismo correo, gana la credencial más antigua.
- **Prueba de regresión:** CP-1665 en `altas-y-sesion-del-portal.e2e-spec.ts` y `portal-auth.service.spec.ts`.
- **Evidencia rojo/verde:** la prueba falla contra el código anterior y pasa con la corrección (29 nov).

## DEF-239 — El ingreso revela por el tiempo de respuesta si un correo tiene cuenta

- **Requisito afectado:** no revelar quién tiene acceso.
- **Origen:** revisión técnica del plan de personas y usuarios (29 nov).
- **Caso que lo detecta:** CP-1679.
- **Severidad:** baja.
- **Resultado esperado:** el ingreso con un correo sin cuenta tarda lo mismo que con una cuenta real.
- **Resultado obtenido:** sin cuenta no se comparaba la contraseña (bcrypt de costo 12), así que la respuesta salía mucho antes.
- **Corrección:** sin cuenta se compara la contraseña contra `TIMING_EQUALIZER_HASH`, un hash con formato de bcrypt de costo 12 que se arma al arrancar con bytes aleatorios (no hay un hash escrito en el código), en el ingreso del equipo y en el del portal.
- **Prueba de regresión:** CP-1679 en `auth.service.login.spec.ts` y `portal-auth.service.spec.ts`.
- **Evidencia rojo/verde:** las pruebas fallan contra el código anterior (no se llama a la comparación) y pasan con la corrección (29 nov).

## DEF-225 — La clave de un documento de persona dependía del nombre del archivo

- **Requisito afectado:** documentos de personas.
- **Origen:** revisión de seguridad de los archivos.
- **Caso que lo detecta:** CP-1630, CP-1631, CP-1641.
- **Severidad:** alta. Quien puede cargar documentos de una persona (Admin, Gerente, Ventas) podía producir una clave con el segmento `/properties/`, que la política anónima del bucket deja leer sin sesión, y exponer un documento de identidad a cualquiera con la URL. Deducido del código y reproducido a nivel de la construcción de la clave; no se probó contra un almacenamiento desplegado.
- **Pasos para reproducir:** `POST /persons/:id/documents` con un PDF cuyo nombre es `a./properties/x`.
- **Resultado esperado:** una clave formada solo por identificadores generados por el servidor y una extensión decidida por el contenido.
- **Resultado obtenido:** `<inmobiliaria>/persons/<persona>/<documento>./properties/x`.
- **Corrección:** el tipo sale de los primeros bytes (JPEG, PNG, WebP o PDF); la clave no lleva ningún texto del usuario; `S3Service.upload` valida la forma de toda clave y rechaza el segmento `properties` salvo en las fotos de propiedades, con un error de programación explícito; el nombre original se guarda saneado solo para mostrar.
- **Prueba de regresión:** CP-1630 a CP-1634 (`persons.documents.spec.ts`), CP-1635 a CP-1640 (`file-signature.spec.ts`, `object-key.spec.ts`) y CP-1641 a CP-1649 (`archivos-seguros.e2e-spec.ts`, `portal-tickets.e2e-spec.ts`).
- **Evidencia rojo/verde:** sin la corrección la clave resultante contiene `/properties/`; con ella, solo ids y `.pdf`.

## DEF-226 — Se confiaba en el tipo que declara el cliente y se procesaba la imagen tarde

- **Requisito afectado:** documentos de personas, fotos de propiedades y fotos de reclamos.
- **Origen:** revisión de seguridad de los archivos.
- **Caso que lo detecta:** CP-1632 a CP-1635, CP-1643 a CP-1649.
- **Severidad:** media.
- **Resultado esperado:** 400 `FILE_TYPE_NOT_ALLOWED` (o `HEIC_NOT_SUPPORTED`) si el contenido no es de un tipo permitido, 400 `INVALID_IMAGE` si la imagen no se puede leer y 400 `IMAGE_TOO_LARGE` si supera los 40 millones de píxeles; en todos los casos sin crear ningún registro ni subir nada.
- **Resultado obtenido:** el filtro miraba solo el tipo declarado; un PDF o HTML declarado como imagen daba 500, y en un documento de persona se guardaba el tipo declarado. La imagen se leía después de crear el reclamo o el comentario del portal, de modo que un archivo ilegible dejaba el registro creado y el reintento lo duplicaba. Una imagen chica en bytes y enorme en píxeles se decodificaba dos veces.
- **Corrección:** lista blanca por contenido en cada subida (fotos: JPEG, PNG, WebP, GIF, AVIF y TIFF; documentos de persona: JPEG, PNG, WebP, TIFF y PDF; boletas: PDF). `MediaService.processImage` valida, decodifica una sola vez con tope de píxeles, respeta la orientación EXIF y recodifica a JPEG antes de cualquier escritura en la base; la subida es un paso aparte. Los PDF se guardan con `Content-Disposition: attachment` y un nombre fijo.
- **Garantía que queda:** un archivo ilegible, enorme o de un tipo no permitido se rechaza antes de crear registros. Si la subida al almacenamiento falla después de crear el reclamo (el portal lo crea antes de subir la foto), el registro queda sin foto: eso no está cubierto.
- **Prueba de regresión:** las de DEF-225 y CP-1633 a CP-1635 (`media.service.spec.ts`, `portal-tickets.e2e-spec.ts`, `archivos-seguros.e2e-spec.ts`).
- **Evidencia rojo/verde:** sin la corrección el contenido no permitido llega a `sharp` y responde 500, y el reclamo queda creado; con ella, 400 con el código y sin registros.

## DEF-227 — La documentación afirmaba enlaces de lectura firmados

- **Requisito afectado:** documentación de despliegue y del informe.
- **Origen:** revisión de seguridad de los archivos.
- **Caso que lo detecta:** revisión documental; no hay caso automatizado.
- **Severidad:** media. Una afirmación falsa sobre cómo se protegen los archivos.
- **Resultado esperado:** la documentación describe qué se sirve con URL firmada y qué con URL directa.
- **Resultado obtenido:** `despliegue.md`, el informe final, el modelo de datos, el ADR-0004 y un comentario del código decían que las URL se firman por pedido y vencen; solo las boletas lo hacen.
- **Corrección:** textos corregidos con el estado real, la política de lectura anónima del bucket y cómo aplicarla; en los documentos históricos, una nota fechada.
- **Prueba de regresión:** no aplica (documentación).
- **Evidencia rojo/verde:** no aplica.

## DEF-240 — Los interesados de una persona eliminada siguen en el embudo

- **Requisito afectado:** lo eliminado no aparece en la operación diaria y se puede recuperar.
- **Origen:** revisión de la eliminación lógica (ADR-0020).
- **Caso que lo detecta:** CP-1744.
- **Severidad:** media. Ventas veía en el embudo, y contaba en sus reportes, interesados de alguien que ya no estaba.
- **Resultado esperado:** al eliminar a la persona caen sus interesados vivos, marcados para volver con ella.
- **Resultado obtenido:** quedaban activos.
- **Corrección:** la eliminación de una persona (también la de un proveedor) elimina sus interesados vivos con `deletedVia` = la persona, en la misma transacción. La migración aplica lo mismo a los datos existentes.
- **Prueba de regresión:** CP-1732 y CP-1744.
- **Evidencia rojo/verde:** CP-1744 es un caso nuevo; contra el código anterior el interesado seguía con `isActive` verdadero; verde el 29 nov.

## DEF-241 — Dar de alta una persona o propiedad con el CUIT o la referencia de una eliminada da un error genérico de clave única

- **Requisito afectado:** no cargar dos fichas de la misma persona.
- **Origen:** misma revisión.
- **Caso que lo detecta:** CP-1743.
- **Severidad:** media. El error no decía que el dueño del CUIT estaba eliminado ni cuál era.
- **Resultado esperado:** 409 con un código propio y el id de la eliminada, para restaurarla en lugar de duplicarla.
- **Resultado obtenido:** 409 genérico de clave única (CUIT) o `EXTERNAL_REF_TAKEN` (referencia).
- **Corrección:** ante la violación del índice único, el servicio busca al dueño entre lo eliminado y responde `PERSON_CUIT_BELONGS_TO_DELETED`, `PERSON_EXTERNAL_REF_BELONGS_TO_DELETED` o `PROPERTY_EXTERNAL_REF_BELONGS_TO_DELETED` con su id; la web muestra el texto.
- **Prueba de regresión:** CP-1740 y CP-1743.
- **Evidencia rojo/verde:** CP-1743 falla contra el código anterior (código de error distinto) y pasa con la corrección.

## DEF-242 — Eliminar un proveedor también lo pausa, y después no se distingue un proveedor pausado de uno eliminado

- **Requisito afectado:** restaurar lo eliminado tal como estaba.
- **Origen:** misma revisión.
- **Caso que lo detecta:** CP-1745.
- **Severidad:** media. Al eliminar se apagaban la persona y el perfil, así que al restaurarlo no se sabría si estaba pausado antes.
- **Resultado esperado:** eliminar el proveedor es eliminar a su persona; la pausa del perfil queda como estaba.
- **Resultado obtenido:** el perfil quedaba con `isActive` falso.
- **Corrección:** la baja del proveedor usa la misma eliminación que la persona y no toca el perfil. Los proveedores eliminados antes de este cambio quedan pausados (no hay forma de saber cómo estaban): es lo más seguro, no reciben reclamos sin que alguien lo decida.
- **Prueba de regresión:** CP-1735 y CP-1745.
- **Evidencia rojo/verde:** CP-1735 falla contra el código anterior (actualizaba el perfil) y pasa con la corrección.

## DEF-243 — El importador actualiza en silencio a una persona o propiedad eliminada con la misma referencia

- **Requisito afectado:** trazabilidad de las cargas masivas; lo eliminado no se usa.
- **Origen:** misma revisión.
- **Caso que lo detecta:** CP-1743.
- **Severidad:** media. Un lote con la referencia de una persona eliminada la modificaba y la informaba como «Actualizado», sin que volviera a verse.
- **Resultado esperado:** error de la fila, sin escribir.
- **Resultado obtenido:** la fila eliminada se actualizaba.
- **Corrección:** la búsqueda por referencia ya no encuentra lo eliminado, y antes de dar de alta se comprueba si la referencia es de una eliminada: la fila responde `EXTERNAL_REF_DELETED`.
- **Prueba de regresión:** CP-1738 y CP-1743.
- **Evidencia rojo/verde:** CP-1738 y CP-1743 son casos nuevos; contra el código anterior la fila salía «Actualizado»; verde el 29 nov.

## DEF-244 — Con la eliminación lógica, las operaciones sobre registros que ya existen dan 404 o 500 cuando su persona o propiedad se eliminó después

- **Requisito afectado:** lo eliminado sigue existiendo para su historia: se cobra, se paga, se rinde, se corrige y se muestra.
- **Origen:** revisión independiente del cambio que suma persona, propiedad e interesado a la eliminación lógica.
- **Caso que lo detecta:** CP-1753 a CP-1764.
- **Severidad:** alta. La migración convierte en eliminadas, el día del despliegue, a todas las filas históricas con `isActive = false`, así que las fallas aparecían enseguida y tocaban dinero.
- **Resultado esperado:** las lecturas y las operaciones sobre lo que ya existe incluyen lo eliminado, marcado; solo los vínculos nuevos lo rechazan, con 409 claro.
- **Resultado obtenido:** reenviar los locadores de un contrato con un locador eliminado daba 500; la cuenta corriente, el saldo inicial y el pago del locador eliminado daban 404 y su fila de saldos salía sin nombre; la compensación, el cargo al locador, la imputación de una reparación, el honorario, el depósito y la seña daban 404; la adenda omitía al garante eliminado; las fichas de un interesado o una persona eliminados no cargaban; una etapa con solo interesados eliminados no se podía borrar desde la pantalla; la unión dejaba los interesados eliminados en la persona unida.
- **Corrección:** las búsquedas de existencia por id de esos caminos usan `includeDeleted()` y las respuestas traen `deletedAt`; `assertPersonsActive`, `assertPropertyActive` y `assertNotDeleted` quedan para los vínculos nuevos y las escrituras sobre la propia fila eliminada; las etapas informan `deletedLeadCount`; la unión mueve también lo eliminado; la API repara al arrancar lo que una versión anterior eliminó solo con `isActive`.
- **Prueba de regresión:** CP-1753 a CP-1764 y CP-1508 (que ahora comprueba el nombre del locador).
- **Evidencia rojo/verde:** los casos son nuevos; contra el código anterior de la rama fallan con los códigos descritos (500, 404 o el conteo sin los eliminados); verde el 29 nov.

## DEF-245 — A una persona eliminada se le escribe, o el envío automático falla entero

- **Requisito afectado:** a una persona eliminada no se le escribe: los envíos automáticos la saltean, dejan constancia y siguen con los demás.
- **Origen:** segunda revisión independiente del cambio de eliminación lógica de personas, propiedades e interesados.
- **Caso que lo detecta:** CP-1765, CP-1766, CP-1779.
- **Severidad:** alta.
- **Resultado esperado:** a una persona eliminada no se le escribe: los envíos automáticos la saltean, dejan constancia y siguen con los demás.
- **Resultado obtenido:** la cobranza encolaba el recordatorio sin dirección y el control de la bandeja de salida respondía 409 por la inquilina eliminada: la transacción del caso se revertía todos los días, los co-inquilinos no recibían el aviso y el caso no llegaba a la carta documento. El mail de la liquidación, que pasa la dirección, sí le salía a un inquilino eliminado, y un mensaje encolado antes de la baja salía igual al despacharse.
- **Corrección:** `pickChannel` no da canal a una persona eliminada; la cobranza la saltea con una acción «sin contacto» por persona y día y sigue con el resto; el mail de la liquidación no se encola para un inquilino eliminado; el despacho cancela con `PERSON_DELETED` el mensaje pendiente de una persona eliminada.
- **Prueba de regresión:** CP-1765, CP-1766, CP-1779.
- **Evidencia rojo/verde:** los casos son nuevos y fallan contra el código anterior de la rama; verde en la pasada completa final.

## DEF-246 — Vínculos nuevos con lo eliminado que pasan sin el 409

- **Requisito afectado:** un vínculo nuevo con una persona o propiedad eliminada da 409 claro.
- **Origen:** segunda revisión independiente del cambio de eliminación lógica de personas, propiedades e interesados.
- **Caso que lo detecta:** CP-1767, CP-1768, CP-1774.
- **Severidad:** media.
- **Resultado esperado:** un vínculo nuevo con una persona o propiedad eliminada da 409 claro.
- **Resultado obtenido:** una fila existente de `PUT /contracts/:id/lessors` con otra persona eliminada la vinculaba sin control; activar un borrador solo miraba la propiedad, así que se activaba con inquilinos, garantes o locadores eliminados; el portal creaba reclamos sobre una propiedad eliminada.
- **Corrección:** `changedIds` y `assertChangedPersonsActive` validan solo lo que cambia respecto de lo guardado, en locadores, partes de venta y pagadores de honorarios; la activación informa `PARTY_INACTIVE` y `LESSOR_INACTIVE`; el reclamo del portal llama a `assertPropertyActive`.
- **Prueba de regresión:** CP-1767, CP-1768, CP-1774.
- **Evidencia rojo/verde:** los casos son nuevos y fallan contra el código anterior de la rama; verde en la pasada completa final.

## DEF-247 — Operar sobre lo que ya existe queda bloqueado por algo eliminado que es historia

- **Requisito afectado:** lo eliminado que ya estaba en el registro no impide seguir operando sobre él.
- **Origen:** segunda revisión independiente del cambio de eliminación lógica de personas, propiedades e interesados.
- **Caso que lo detecta:** CP-1769, CP-1770, CP-1771.
- **Severidad:** media.
- **Resultado esperado:** lo eliminado que ya estaba en el registro no impide seguir operando sobre él.
- **Resultado obtenido:** un locador que ya había salido (vigencia cerrada) y se eliminó bloqueaba la prórroga y la renovación del contrato vencido; el reenvío de un contrato ya cargado con una referencia eliminada daba `REFERENCE_INACTIVE`; la facturación automática de un locador eliminado no se podía apagar.
- **Corrección:** la reactivación mira solo los locadores y cobradores vigentes; el importador acepta lo eliminado que el registro ya tenía guardado y rechaza solo el vínculo nuevo; la configuración de facturación de un locador eliminado se puede apagar o achicar.
- **Prueba de regresión:** CP-1769, CP-1770, CP-1771.
- **Evidencia rojo/verde:** los casos son nuevos y fallan contra el código anterior de la rama; verde en la pasada completa final.

## DEF-248 — La unión de personas no reemplaza a la unida en los garantes de los períodos de renovación

- **Requisito afectado:** después de una unión nada apunta a la persona unida.
- **Origen:** segunda revisión independiente del cambio de eliminación lógica de personas, propiedades e interesados.
- **Caso que lo detecta:** CP-1772.
- **Severidad:** baja.
- **Resultado esperado:** después de una unión nada apunta a la persona unida.
- **Resultado obtenido:** `ContractPeriod.guarantorPersonIds` es una lista de ids, no una relación, y la unión no la tocaba.
- **Corrección:** la unión reemplaza a cada unida por la conservada en esas listas, sin repetirla, y la vista previa lo cuenta.
- **Prueba de regresión:** CP-1772.
- **Evidencia rojo/verde:** los casos son nuevos y fallan contra el código anterior de la rama; verde en la pasada completa final.

## DEF-249 — Se puede eliminar una persona o una propiedad con operación en curso, y las fichas eliminadas siguen ofreciendo acciones

- **Requisito afectado:** una baja nueva no deja colgado nada en curso; la ficha de lo eliminado es solo de consulta y los históricos lo marcan.
- **Origen:** segunda revisión independiente del cambio de eliminación lógica de personas, propiedades e interesados.
- **Caso que lo detecta:** CP-1773, CP-1775, CP-1776, CP-1777, CP-1778.
- **Severidad:** media.
- **Resultado esperado:** una baja nueva no deja colgado nada en curso; la ficha de lo eliminado es solo de consulta y los históricos lo marcan.
- **Resultado obtenido:** la baja de persona solo miraba contratos y ventas, y corría fuera de su transacción: se podía eliminar a un cobrador, a un locador con saldo, a un inquilino con deuda de un contrato cerrado, al tenedor de un depósito, a quien tiene llaves, a un proveedor con trabajo abierto, a un emisor con facturación automática o a un apoderado; la de propiedad no miraba tickets ni llaves. Una baja y un vínculo nuevo simultáneos podían quedar los dos. La ficha de propiedad mostraba «Inactiva» con sus acciones y la de proveedor «Activo»; contrato, liquidación, ticket, venta y caja no marcaban a la parte eliminada.
- **Corrección:** la baja empieza bloqueando su fila (FOR UPDATE) y los controles de vínculo nuevo dentro de una transacción la leen con FOR SHARE; `assertPersonRemovable` y `assertPropertyRemovable` corren dentro de la transacción de la baja con los bloqueos nuevos (409 con el detalle y un enlace a cada cosa, que la web muestra); rigen para las bajas nuevas, no para la migración ni la reparación al arrancar. Las fichas de propiedad y proveedor muestran el aviso y quitan las acciones; las pantallas de historia marcan «(eliminado)».
- **Prueba de regresión:** CP-1773, CP-1775, CP-1776, CP-1777, CP-1778.
- **Evidencia rojo/verde:** los casos son nuevos y fallan contra el código anterior de la rama; verde en la pasada completa final.
## DEF-360 — El micrositio es inalcanzable para una inmobiliaria registrada desde la aplicación y Configuración no deja ver ni cambiar el identificador

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2170 a CP-2172.
- **Severidad:** alta.
- **Pasos para reproducir:** registrar una inmobiliaria, publicar propiedades en el micrositio y abrir `/es/p/<identificador>`.
- **Resultado esperado:** el registro asigna un identificador único y Configuración lo muestra, lo cambia y da la dirección pública.
- **Causa raíz:** no había identificador (`slug` vacío), la API pública resuelve todo por identificador y la pantalla de Configuración no tenía el campo ni mostraba la dirección.
- **Corrección:** el registro lo arma con la raíz «mi-inmobiliaria» y un sufijo aleatorio corto (ver DEF-385); Configuración lo muestra con un enlace a la dirección pública, valida el formato, informa un identificador tomado (409 `SLUG_ALREADY_TAKEN`) y pide confirmar el cambio porque los enlaces ya compartidos dejan de funcionar.
- **Prueba de regresión:** CP-2170 y CP-2171 en `test/e2e/comercial-y-configuracion.e2e-spec.ts`; CP-2172 en `app/[locale]/(app)/configuracion/page.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-361 — La inmobiliaria registrada queda con un CUIT inventado que sale impreso en los contratos y que ninguna pantalla permite corregir

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2173 a CP-2176.
- **Severidad:** media.
- **Pasos para reproducir:** registrar una inmobiliaria y generar un contrato desde una plantilla.
- **Resultado esperado:** sin CUIT cargado, el documento avisa que falta; Configuración permite cargarlo y corregirlo con el dígito verificador validado.
- **Causa raíz:** el registro guardaba `00-<números>-0` («se actualiza durante el onboarding», que no existe), el esquema de edición lo omitía y la pantalla lo mostraba de solo lectura.
- **Corrección:** el CUIT pasa a ser opcional (migración `20261129063000_cuit_de_la_inmobiliaria_opcional`, que no toca ningún dato existente), Configuración lo carga y lo corrige, y generar un documento cuya plantilla imprime el CUIT responde 400 `TENANT_CUIT_REQUIRED` mientras falta. La migración `20261129080000_historial_de_identificadores_respuesta_retenida_y_cuit_provisorio` deja en nulo los provisorios del registro (`00-NNNNNNNN-0`) y conserva cualquier otro valor; uno ya cargado que no pasa la validación se marca para corregir y no impide guardar el resto (ver DEF-386).
- **Prueba de regresión:** CP-2173 y CP-2174 en `test/e2e/comercial-y-configuracion.e2e-spec.ts`; CP-2175 en `contract-templates/contract-templates.service.spec.ts`; CP-2176 en `configuracion/page.screen.test.tsx`; la verificación 33 del ensayo de migraciones.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-362 — El rol Ventas no puede reasignar interesados ni elegir responsable

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2177, CP-2178.
- **Severidad:** alta.
- **Pasos para reproducir:** entrar como Ventas, abrir Reasignar o el alta de un interesado.
- **Resultado esperado:** la lista de responsables trae a los usuarios que gestionan interesados.
- **Causa raíz:** la lista salía de `GET /users` (solo Admin y Gerente) y el 403 se ignoraba: la lista quedaba vacía.
- **Corrección:** nuevo `GET /leads/assignable-users` (id, nombre y rol, solo activos, solo roles comerciales) y la web lo usa en el alta, la reasignación, el filtro y la ficha.
- **Prueba de regresión:** CP-2177 y CP-2178 en `comercial-y-configuracion.e2e-spec.ts` y en `components/leads/lead-list.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-363 — Enviar correo desde un interesado no se puede usar: no hay pantalla de plantillas, el listado da 403 a Ventas, el error se traga y el envío apagado no se explica

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2179 a CP-2182, CP-2214.
- **Severidad:** alta.
- **Pasos para reproducir:** abrir un interesado con correo y tocar Enviar correo.
- **Resultado esperado:** el selector trae las plantillas activas, el error se ve y, con el envío apagado, dice que no se envió.
- **Causa raíz:** no existía la administración de plantillas de correo, `GET /email-templates` era de Admin, Gerente y Marketing, la web tragaba el error y el envío apagado respondía un error genérico; además `to` aceptaba cualquier dirección.
- **Corrección:** Configuración → Plantillas de correo (alta, edición, baja, vista previa); Ventas lee solo las activas; el envío apagado responde 409 `MESSAGING_OFF` y no registra interacción; el destinatario tiene que ser el correo del interesado.
- **Prueba de regresión:** CP-2179, CP-2180 y CP-2214 en `email-templates.service.spec.ts` y `comercial-y-configuracion.e2e-spec.ts`; CP-2181 en `components/settings/email-templates-manager.test.tsx`; CP-2182 en `leads/[id]/page.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-364 — Todas las tarjetas del embudo dicen «Sin propiedad»

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2183, CP-2184.
- **Severidad:** alta.
- **Pasos para reproducir:** crear un interesado con propiedad y abrir el embudo.
- **Resultado esperado:** la tarjeta muestra el título de la propiedad.
- **Causa raíz:** `GET /leads` no incluía la propiedad.
- **Corrección:** el listado incluye `property { id, title }`; la ficha muestra la propiedad con su enlace y las notas.
- **Prueba de regresión:** CP-2183 en `comercial-y-configuracion.e2e-spec.ts`; CP-2184 en `leads/[id]/page.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-365 — Devolver o retener una seña con importe parcial y pactar el honorario de una venta fallan si se escribe con coma decimal

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2185, CP-2186.
- **Severidad:** media.
- **Pasos para reproducir:** escribir `1500,50` como importe de una devolución o `2,5` como porcentaje del honorario.
- **Resultado esperado:** la API recibe el valor como texto con punto.
- **Causa raíz:** el diálogo validaba el valor normalizado pero enviaba el texto original.
- **Corrección:** los dos diálogos envían el valor normalizado (`parsePositiveAmount`).
- **Prueba de regresión:** CP-2185 y CP-2186 en `components/sales/sales-detail.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-366 — El tablero del embudo muestra y deja mover interesados ya convertidos o perdidos

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2187 a CP-2189.
- **Severidad:** media.
- **Pasos para reproducir:** convertir o perder un interesado y abrir el embudo.
- **Resultado esperado:** el tablero muestra solo los interesados en curso; mover uno cerrado se rechaza; un arrastre que falla vuelve con aviso.
- **Causa raíz:** el tablero pedía todos los activos y la API aceptaba mover un interesado cerrado; el arrastre leía el estado del render anterior.
- **Corrección:** el tablero pide solo `Nuevo`, `Contactado` y `Calificado` (el filtro de estado admite varios); la API responde 409 `LEAD_NOT_OPEN`; el soltar usa lo último que dejó el arrastre, se ignora si cae fuera de una etapa del embudo, y al guardar actualiza la tarjeta con lo que devuelve la API.
- **Prueba de regresión:** CP-2187 en `comercial-y-configuracion.e2e-spec.ts`; CP-2188 y CP-2189 en `components/kanban/kanban-board.drag.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-367 — Un interesado no se puede editar ni cargarle presupuesto, y la ficha no permite reasignar, convertir ni perder

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2190, CP-2191.
- **Severidad:** media.
- **Pasos para reproducir:** abrir la ficha de un interesado.
- **Resultado esperado:** la ficha edita los datos y ofrece reasignar, convertir y perder.
- **Causa raíz:** ninguna pantalla llamaba a `PATCH /leads/:id` y el alta no tenía presupuesto.
- **Corrección:** la ficha tiene *Editar datos*, *Reasignar*, *Convertir* y *Marcar como perdido*; el alta pide presupuesto y moneda; el presupuesto viaja como texto decimal y la API lo acepta así.
- **Prueba de regresión:** CP-2190 en `leads/[id]/page.screen.test.tsx`; CP-2191 en `comercial-y-configuracion.e2e-spec.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-368 — Si falla la carga de interesados la lista dice «No hay interesados»

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2192.
- **Severidad:** media.
- **Pasos para reproducir:** cortar la API y abrir Interesados.
- **Resultado esperado:** un aviso con reintento.
- **Causa raíz:** el `catch` guardaba una página vacía.
- **Corrección:** la lista muestra el error con *Reintentar*, y lo mismo la ficha, el embudo y la bandeja.
- **Prueba de regresión:** CP-2192 en `components/leads/lead-list.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-369 — Una inmobiliaria nueva no tiene plantillas de contrato y no hay botón para cargar las predeterminadas

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2193, CP-2194.
- **Severidad:** media.
- **Pasos para reproducir:** registrar una inmobiliaria e ir a Plantillas de contrato.
- **Resultado esperado:** las plantillas predeterminadas ya están, o hay un botón para cargarlas.
- **Causa raíz:** el registro solo sembraba los embudos y ninguna pantalla llamaba a `seed-defaults`.
- **Corrección:** el registro crea las plantillas y la pantalla tiene *Cargar plantillas predeterminadas* para las inmobiliarias anteriores.
- **Prueba de regresión:** CP-2193 en `comercial-y-configuracion.e2e-spec.ts`; CP-2194 en `components/settings/contract-templates-manager.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-370 — Pagos aparece en el menú de roles que reciben 403, `/import` no tiene guardia de rol y las pantallas por dirección no avisan la falta de permiso

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2195, CP-2196.
- **Severidad:** media.
- **Pasos para reproducir:** entrar como Ventas, Soporte o Marketing a Pagos, o como Ventas a `/import`.
- **Resultado esperado:** el menú no lo muestra y por dirección aparece el aviso de falta de permiso.
- **Causa raíz:** el menú y los permisos de la web no seguían los `@Roles` de la API para todas las pantallas y la protección estaba pantalla por pantalla.
- **Corrección:** nueva acción `payments.view`, una única guardia de ruta (`RouteGuard`) que usa la misma matriz que el menú y una prueba que compara cada pantalla con el registro de roles por ruta de la API.
- **Prueba de regresión:** CP-2195 en `lib/screen-access.test.ts`; CP-2196 en `components/layout/route-guard.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-371 — Responder en la bandeja con el envío apagado da por cumplido el plazo de primera respuesta

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2197, CP-2198.
- **Severidad:** media.
- **Pasos para reproducir:** responder una consulta con `MESSAGING_MODE=off`.
- **Resultado esperado:** el mensaje no cuenta como respuesta hasta que sale y la pantalla avisa que no salió.
- **Causa raíz:** la respuesta fijaba `firstResponseAt` al encolar.
- **Corrección:** se fija cuando el despacho envía el mensaje, en todos los modos; con el envío apagado la consulta guarda que el equipo respondió y que el mensaje está retenido (ver DEF-383) y la pantalla avisa.
- **Prueba de regresión:** CP-2197 en `inbox.service.spec.ts` y `outbox-dispatcher.service.spec.ts`; CP-2198 en `components/inbox/inbox.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-372 — En la bandeja el enlace al interesado lleva a la lista, la lista tiene un tope de 50 sin paginar y no ofrece reintento

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2199, CP-2200.
- **Severidad:** media.
- **Pasos para reproducir:** abrir una consulta vinculada a un interesado, o tener más de 50 consultas.
- **Resultado esperado:** el enlace abre la ficha; la lista pagina.
- **Causa raíz:** el enlace era fijo a `/leads` y la lista no usaba `totalPages`.
- **Corrección:** el enlace lleva a `/leads/<id>`, la lista pagina y ofrece reintentar.
- **Prueba de regresión:** CP-2199 y CP-2200 en `components/inbox/inbox.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-373 — No hay pantalla de auditoría aunque el permiso y la API existen

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2201, CP-2202, CP-2215, CP-2216.
- **Severidad:** alta.
- **Pasos para reproducir:** buscar el registro de auditoría en la aplicación.
- **Resultado esperado:** una pantalla de solo lectura con filtros y detalle de cada registro.
- **Causa raíz:** solo existía `GET /audit-logs` y las claves `audit.*` quedaban sin uso; la API no filtraba por acción ni persona y una fecha inválida respondía 500.
- **Corrección:** Configuración → Auditoría: lista paginada en el servidor con filtros por entidad, acción, persona y fechas, y el detalle de antes y después; `GET /audit-logs` valida y filtra y `GET /audit-logs/entities` alimenta el filtro.
- **Prueba de regresión:** CP-2201 y CP-2202 en `comercial-y-configuracion.e2e-spec.ts`; CP-2215 y CP-2216 en `components/audit/audit-log-screen.test.tsx` y `audit-diff.test.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-374 — La sesión del panel y del portal vence a los 15 minutos de inactividad aunque la renovación de 7 días siga vigente

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2203, CP-2204.
- **Severidad:** media.
- **Pasos para reproducir:** dejar el panel inactivo más de 15 minutos y cambiar de pantalla.
- **Resultado esperado:** el cliente renueva la sesión; solo se va al ingreso si no queda ninguna cookie de sesión.
- **Causa raíz:** el middleware miraba solo la cookie de acceso (15 minutos); la marca de sesión del portal también duraba 15 minutos.
- **Corrección:** el middleware deja pasar con la cookie de renovación vigente y el cliente renueva en su primer pedido; la marca de sesión del portal dura lo que la renovación. No cambia el almacenamiento de tokens ni el modelo de sesión.
- **Prueba de regresión:** CP-2203 en `middleware.test.ts`; CP-2204 en `lib/clients.test.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-375 — El ingreso informa «credenciales inválidas» ante un límite de intentos o una falla del servidor, y el ingreso del portal ignora el destino

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2205, CP-2206.
- **Severidad:** baja.
- **Pasos para reproducir:** superar el límite de intentos, o ser redirigido al ingreso del portal desde una pantalla.
- **Resultado esperado:** un mensaje propio para cada caso y la vuelta a la pantalla de origen.
- **Causa raíz:** cualquier respuesta no 2xx se trataba como credenciales inválidas y el portal siempre iba a `/portal`.
- **Corrección:** se distinguen 429 y 5xx, y el portal vuelve al destino validado.
- **Prueba de regresión:** CP-2205 en `app/[locale]/auth/login/page.test.tsx`; CP-2206 en `app/[locale]/portal/auth/login/page.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-376 — La importación recorta los errores por fila sin avisar y la subida usa `fetch` directo sin renovar la sesión

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2207, CP-2208.
- **Severidad:** baja.
- **Pasos para reproducir:** subir un CSV con más de 50 errores o con la sesión vencida.
- **Resultado esperado:** se dice cuántos errores faltan y la subida renueva la sesión.
- **Causa raíz:** la tabla cortaba en 50 sin decirlo y `step-upload` no usaba el cliente de la API ni el mensaje traducido.
- **Corrección:** aviso «Se muestran los primeros 50 errores de N», subida por el cliente de la API y errores con el aviso común.
- **Prueba de regresión:** CP-2207 en `components/import/step-upload.test.tsx`; CP-2208 en `components/import/step-validation.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-377 — El logo de la inmobiliaria no se puede quitar

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2209.
- **Severidad:** baja.
- **Pasos para reproducir:** cargar un logo y dejar el campo vacío.
- **Resultado esperado:** el logo se borra.
- **Causa raíz:** la pantalla omitía el campo vacío y el esquema no admitía borrarlo.
- **Corrección:** el campo vacío o nulo borra el logo.
- **Prueba de regresión:** CP-2174 en `comercial-y-configuracion.e2e-spec.ts`; CP-2209 en `configuracion/page.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-378 — La vista previa del correo inyecta el HTML de la plantilla en la página y no resuelve la propiedad

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2210.
- **Severidad:** baja.
- **Pasos para reproducir:** elegir una plantilla con `{{propiedad}}` o con HTML propio.
- **Resultado esperado:** la vista previa muestra la propiedad y aísla el HTML.
- **Causa raíz:** se usaba `dangerouslySetInnerHTML` y el mapa de variables no traía la propiedad.
- **Corrección:** el cuerpo se muestra en un marco aislado sin scripts; la propiedad se resuelve y `direccion` y `precio` se marcan «se completa al enviar».
- **Prueba de regresión:** CP-2210 en `leads/[id]/page.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-379 — Convertir un interesado propone siempre «Inquilino», aunque sea de un embudo de venta

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2211.
- **Severidad:** baja.
- **Pasos para reproducir:** convertir un interesado de un embudo de venta.
- **Resultado esperado:** propone Comprador.
- **Causa raíz:** el diálogo no miraba el tipo de embudo.
- **Corrección:** el rol propuesto sigue al tipo del embudo.
- **Prueba de regresión:** CP-2211 en `components/leads/lead-list.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-380 — Las interacciones y las visitas de la ficha quedan limitadas a 50 sin paginar

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2212.
- **Severidad:** baja.
- **Pasos para reproducir:** abrir un interesado con más de 50 interacciones.
- **Resultado esperado:** se pueden ver todas.
- **Causa raíz:** la ficha pedía `limit=50` fijo.
- **Corrección:** botones *Ver más interacciones* y *Ver más visitas*.
- **Prueba de regresión:** CP-2212 en `leads/[id]/page.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-381 — Los errores de la API en acciones de interesados se muestran en inglés

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2213.
- **Severidad:** baja.
- **Pasos para reproducir:** convertir un interesado ya convertido.
- **Resultado esperado:** el mensaje sale en el idioma de la interfaz.
- **Causa raíz:** la pantalla mostraba `err.message` («Lead has already been converted»).
- **Corrección:** los diálogos usan el aviso de errores con los textos por código (`errors.codes`).
- **Prueba de regresión:** CP-2213 en `components/leads/lead-list.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-382 — Con más de 100 propiedades, o de 50 señas pendientes, las siguientes son inalcanzables

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** barrido funcional de las pantallas comerciales, de configuración y de acceso durante la revisión.
- **Caso que lo detecta:** CP-2217.
- **Severidad:** media.
- **Pasos para reproducir:** crear un interesado con más de 100 propiedades cargadas, o abrir Señas pendientes con muchas señas.
- **Resultado esperado:** la propiedad se busca en el servidor y las señas pasan de página.
- **Causa raíz:** el alta ofrecía un select con las primeras 100 propiedades y la pestaña pedía `limit=100` sin paginar.
- **Corrección:** el alta usa el buscador de propiedades del servidor (el mismo de ventas) y Señas pendientes pagina de a 50.
- **Prueba de regresión:** CP-2217 en `components/sales/sales-pipeline.screen.test.tsx`, `components/properties/property-search.test.tsx` y `components/leads/lead-list.screen.test.tsx` (alta con propiedad buscada).
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-383 — La bandeja da por vencidas las consultas ya respondidas mientras el envío está apagado, y cuenta como respondida una respuesta que no sale

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2220, CP-2221.
- **Severidad:** alta.
- **Pasos para reproducir:** con `MESSAGING_MODE=off` (producción y piloto), responder una consulta y esperar el plazo.
- **Resultado esperado:** la consulta no figura vencida ni genera avisos; muestra «Respuesta retenida: el envío está apagado»; solo cuenta como respondida cuando el mensaje sale.
- **Causa raíz:** la respuesta dejaba `firstResponseAt` en nulo y la consulta en `Esperando`, que el vigilante de plazos trata como abierta: la marcaba vencida y avisaba al responsable y a la gerencia para siempre. Con el envío activo se contaba al encolar, aunque el mensaje terminara bloqueado o fallido.
- **Corrección:** la consulta guarda `replyHeldAt` cuando el envío está apagado; el vigilante, el contador de vencidas y el filtro «plazo vencido» la excluyen; `firstResponseAt` se fija solo al despachar el mensaje (`afterSent`, en todos los modos) y una respuesta que termina bloqueada o fallida libera la retención. Migración con la columna nueva.
- **Prueba de regresión:** CP-2220 en `e2e/bandeja.e2e-spec.ts`, `inbox/inbox-sla.scheduler.spec.ts` y `packages/shared/src/inbox/inbox.spec.ts`; CP-2221 en `messaging/outbox-dispatcher.service.spec.ts`; CP-2232 en `components/inbox/inbox.screen.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-384 — Un identificador de micrositio liberado lo puede tomar otra inmobiliaria y quedarse con su tráfico

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2224, CP-2225, CP-2236.
- **Severidad:** alta.
- **Pasos para reproducir:** una inmobiliaria cambia su identificador y otra pide el anterior.
- **Resultado esperado:** el anterior no se asigna a otra nunca; los enlaces y el correo entrante viejos siguen llegando a su dueña.
- **Causa raíz:** solo se comprobaba que nadie lo usara en ese momento; con él la otra recibía las consultas, las boletas (`consultas+<slug>@`, `boletas+<slug>@`) y el dominio propio de la primera.
- **Corrección:** tabla `tenant_slugs` con cada identificador que una inmobiliaria usó (única, sembrada por la migración); reclamarlo es una inserción que ignora el duplicado, de modo que ante una carrera gana la primera y la otra recibe 409 `SLUG_ALREADY_TAKEN`; la dueña original puede volver a uno suyo. El micrositio, el correo de la bandeja y de boletas y el WhatsApp configurado resuelven un identificador anterior a su dueña, y la web redirige del anterior al vigente de forma permanente (308), conservando la ruta y los parámetros y sin salir del sitio (salvo en un dominio propio o un subdominio del sitio, donde la dirección la fija el host).
- **Prueba de regresión:** CP-2224 y CP-2225 en `e2e/comercial-y-configuracion.e2e-spec.ts`, `e2e/bandeja.e2e-spec.ts` y `tenants/tenant-slug.spec.ts`; la verificación 34 del ensayo de migraciones.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-385 — Los identificadores nuevos se pueden adivinar, la respuesta pública expone el id interno y el nombre de quien se registró, y dos registros simultáneos dan un error engañoso

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2170, CP-2226.
- **Severidad:** media.
- **Pasos para reproducir:** registrar dos inmobiliarias con el mismo nombre y consultar `GET /public/:slug`.
- **Resultado esperado:** un identificador no adivinable, un perfil público sin datos internos ni de la persona y registros simultáneos que terminan bien.
- **Causa raíz:** el identificador salía de «<Nombre>'s Organization» (`juan-s-organization`, `-2`, `-3`…), que habilitaba confirmar la cuenta, mandarle consultas y meter PDF en su cola de boletas; el perfil devolvía el `id`; y una colisión daba el 409 genérico de «ya existe un registro».
- **Corrección:** la raíz es neutra («mi-inmobiliaria», también el nombre inicial) con un sufijo aleatorio de cinco caracteres de un alfabeto sin ambigüedades y reintento ante la colisión; el perfil público no devuelve el `id`.
- **Prueba de regresión:** CP-2170 y CP-2226 en `e2e/comercial-y-configuracion.e2e-spec.ts` y `tenants/tenant-slug.spec.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-386 — Los CUIT provisorios que ya existen se siguen imprimiendo, la comprobación previa solo frena un CUIT vacío y los demás documentos imprimen cualquier CUIT

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2223.
- **Severidad:** media.
- **Pasos para reproducir:** generar un contrato en una inmobiliaria registrada antes del cambio.
- **Resultado esperado:** el documento avisa en lugar de imprimir un CUIT provisorio o con el dígito verificador mal.
- **Causa raíz:** la migración anterior no tocó los datos y la comprobación solo miraba que no estuviera vacío.
- **Corrección:** la migración deja en nulo los `00-NNNNNNNN-0` (prefijo inexistente) y conserva el resto; la comprobación y la variable de la plantilla de contrato exigen formato y dígito verificador válidos. Un único helper (`common/documents/tenant-cuit.ts`) decide qué CUIT se imprime y lo usan los contratos y todos los demás documentos (recibos, cartas de cobranza, devolución de depósito, adenda de renovación, liquidaciones, rendiciones y estado de cuenta del locador): si falta o no es válido, se omite la línea. El comprobante fiscal de respaldo imprime el CUIT del emisor del comprobante (el de la inmobiliaria si no tiene otro) en el encabezado, el pie y el QR y, sin uno válido, responde 400 `FISCAL_ISSUER_CUIT_INVALID`. `PATCH /tenants/:id` valida el dígito verificador y Configuración marca un CUIT cargado inválido; `POST /tenants` ya no existe (DEF-399). Los PDF ya generados conservan el valor con que se emitieron.
- **Prueba de regresión:** CP-2223 en `contract-templates/contract-templates.service.spec.ts` y `e2e/comercial-y-configuracion.e2e-spec.ts`; CP-2249, CP-2252, CP-2253 y CP-2254 en los otros documentos, el comprobante fiscal y Configuración; la verificación 34 del ensayo de migraciones, con una inmobiliaria provisoria que pasa a nulo y otra cargada que se conserva.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-387 — Los errores de la subida de CSV salen en inglés crudo en la pantalla en español

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2219.
- **Severidad:** media.
- **Pasos para reproducir:** subir un CSV vacío.
- **Resultado esperado:** el mensaje sale en el idioma de la interfaz.
- **Causa raíz:** `NO_FILE`, `INVALID_FILE_TYPE`, `EMPTY_CSV`, `VALIDATION_ERROR` y otros códigos de la importación no tenían texto propio.
- **Corrección:** se agregan los textos de esos códigos y de `FILE_NOT_FOUND`, `INVALID_MAPPING`, `TENANT_REQUIRED` e `IMPORT_BATCH_NOT_FOUND` en español e inglés.
- **Prueba de regresión:** CP-2219 en `components/import/step-upload.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-388 — Convertir, perder o mover un interesado verifica el estado y después escribe sin condición

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2227.
- **Severidad:** baja.
- **Pasos para reproducir:** convertir y perder el mismo interesado a la vez.
- **Resultado esperado:** pasa una sola operación y el rol queda coherente con el estado.
- **Causa raíz:** se leía el estado y se escribía sin condición, y el rol se creaba fuera de la transacción.
- **Corrección:** `updateMany` con el estado en curso como condición (409 si otro pedido ya lo cerró) y el rol dentro de la misma transacción.
- **Prueba de regresión:** CP-2227 en `e2e/comercial-y-configuracion.e2e-spec.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-389 — `POST /leads/:id/send-email` acepta una plantilla inactiva y deja a Ventas reemplazar el cuerpo HTML

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2222.
- **Severidad:** baja.
- **Pasos para reproducir:** enviar con el id de una plantilla inactiva o con `body` propio como Ventas.
- **Resultado esperado:** 400 `TEMPLATE_INACTIVE` y 403 `TEMPLATE_OVERRIDE_FORBIDDEN`.
- **Causa raíz:** el filtro de activas era solo del listado.
- **Corrección:** el envío rechaza la plantilla inactiva; reemplazar el asunto o el cuerpo es de Admin, Gerente y Marketing.
- **Prueba de regresión:** CP-2222 en `email-templates/email-templates.service.spec.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-390 — `PATCH /leads/:id/assign` acepta cualquier usuario, también de otra inmobiliaria

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2228.
- **Severidad:** media.
- **Pasos para reproducir:** reasignar con el id de un usuario de otra inmobiliaria.
- **Resultado esperado:** 404 `USER_NOT_FOUND` (de otra inmobiliaria), 400 `USER_INACTIVE` o 400 `USER_CANNOT_MANAGE_LEADS`.
- **Causa raíz:** no se validaba al usuario de destino.
- **Corrección:** tiene que existir en la inmobiliaria, estar activo y tener un rol comercial; también al crear con responsable.
- **Prueba de regresión:** CP-2228 en `e2e/comercial-y-configuracion.e2e-spec.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-391 — El presupuesto de un interesado no tiene tope y un valor enorme da 500

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2229.
- **Severidad:** baja.
- **Pasos para reproducir:** cargar un presupuesto de 15 cifras.
- **Resultado esperado:** 400 con el límite.
- **Causa raíz:** `Decimal(15,2)` desbordaba.
- **Corrección:** el esquema limita a 13 enteros y 2 decimales.
- **Prueba de regresión:** CP-2229 en `e2e/comercial-y-configuracion.e2e-spec.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-392 — La marca de sesión del portal guarda una copia del token de acceso en una cookie legible durante 7 días

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2204.
- **Severidad:** media.
- **Pasos para reproducir:** iniciar sesión en el portal e inspeccionar las cookies.
- **Resultado esperado:** la marca es un indicador sin valor.
- **Causa raíz:** la cookie del middleware llevaba el token.
- **Corrección:** `portalSession=1` (7 días) reemplaza a la cookie con el token, que se borra; el middleware mira la marca nueva. La primera versión borraba la marca en la línea siguiente a crearla (DEF-396).
- **Prueba de regresión:** CP-2204 en `lib/clients.test.ts` y `lib/portal-session.test.ts`, y `middleware.test.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-393 — Al cerrar sesión la cookie de renovación sobrevive con `COOKIE_DOMAIN`, y el ingreso del portal es un destino de retorno válido

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2233, CP-2234.
- **Severidad:** baja.
- **Pasos para reproducir:** cerrar sesión con `COOKIE_DOMAIN` configurado; entrar con `?redirect=/es/portal/auth/login`.
- **Resultado esperado:** las cookies se borran y el destino se descarta.
- **Causa raíz:** se borraban sin el `domain` con que se crearon y `safeRedirectTarget` solo excluía el ingreso del panel.
- **Corrección:** `clearCookie` con el mismo `domain`; se excluye también `/portal/auth`.
- **Prueba de regresión:** CP-2233 en `lib/auth-context.test.tsx`; CP-2234 en `auth/auth.controller.spec.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-394 — La prueba de pantallas contra roles solo miraba un sentido y la guardia no cubría la configuración fiscal

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2218.
- **Severidad:** baja.
- **Pasos para reproducir:** dejar de mostrarle a un rol una pantalla cuyo dato principal la API le permite leer.
- **Resultado esperado:** la prueba falla salvo que esté en una lista de excepciones justificadas.
- **Causa raíz:** solo se comprobaba que la web no mostrara más que la API.
- **Corrección:** la prueba compara en las dos direcciones, con excepciones explícitas y justificadas que fallan si dejan de ser ciertas; `/configuracion/fiscal` entra a la guardia.
- **Prueba de regresión:** CP-2218 en `lib/screen-access.test.ts`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-395 — La ficha de un interesado eliminado ofrece acciones que la API ya no encuentra, y el tablero manda `isActive`

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** revisión independiente de la rama de comercial, configuración y acceso.
- **Caso que lo detecta:** CP-2230, CP-2231.
- **Severidad:** baja.
- **Pasos para reproducir:** abrir un interesado con `deletedAt`.
- **Resultado esperado:** la ficha se ve sin acciones.
- **Causa raíz:** la ficha no miraba `deletedAt` y el tablero pedía `isActive=true`.
- **Corrección:** la ficha oculta editar, reasignar, convertir, perder y cargar cuando el registro trae `deletedAt` (comprobación tolerante: el campo llega con la eliminación lógica); el tablero deja de mandar `isActive`.
- **Prueba de regresión:** CP-2230 en `leads/[id]/page.screen.test.tsx`; CP-2231 en `components/kanban/kanban-board.drag.test.tsx`.
- **Evidencia rojo/verde:** los casos son nuevos y ejercitan el comportamiento corregido; verde el 29 nov.

## DEF-396 — Tras iniciar sesión el portal de clientes vuelve siempre al ingreso

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** segunda revisión independiente de la rama (hallazgo N1).
- **Caso que lo detecta:** CP-2250 (y CP-2204, que no lo detectaba).
- **Severidad:** alta (bloqueante).
- **Pasos para reproducir:** ingresar al portal con un cliente y navegar a `/portal`.
- **Resultado esperado:** se entra; al cerrar la sesión se vuelve al ingreso.
- **Causa raíz:** `setPortalTokens` creaba `portalSession=1` y la línea siguiente la borraba (`max-age=0`); el middleware, que ya solo mira esa marca, mandaba siempre al ingreso. `clearPortalTokens` no la borraba. La prueba CP-2204 solo miraba la primera cookie escrita.
- **Corrección:** se quita el borrado de la marca al guardarla, se borra al cerrar la sesión y la copia vieja con el token se sigue borrando. Convive con la renovación de la sesión del portal (el token se renueva con el refresh del cliente; la marca solo le dice al middleware que hay sesión).
- **Prueba de regresión:** CP-2250 en `lib/portal-session.test.ts`: un almacén de cookies simulado y el middleware real comprueban el estado final (ingreso, `/portal` entra, renovar no la pierde, cierre vuelve al ingreso); CP-2204 en `lib/clients.test.ts`.
- **Evidencia rojo/verde:** las pruebas se escribieron junto con la corrección; no se ejecutaron en rojo antes. El defecto estaba en las versiones anteriores de la rama (DEF-392 figuraba corregido sin estarlo).

## DEF-397 — La retención de la respuesta de una consulta tenía huecos en varias transiciones del mensaje

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** segunda revisión independiente de la rama (hallazgos N2, N3 y N8).
- **Caso que lo detecta:** CP-2239 a CP-2242, CP-2251.
- **Severidad:** media.
- **Pasos para reproducir:** responder una consulta con el envío apagado y cancelar el mensaje, o reabrir la consulta, o responder cuando el proveedor del canal no está configurado.
- **Resultado esperado:** la consulta solo queda retenida mientras la respuesta espera salir; si no sale, el plazo vuelve a correr; una respuesta vieja no cumple el plazo de una consulta reabierta.
- **Causa raíz:** solo el despacho liberaba la retención (al fallar o bloquear): cancelar y el corte de un envío la dejaban para siempre, reintentar a mano no la volvía a poner, la reapertura no la limpiaba y solo se fijaba con el envío apagado, así que una respuesta que esperaba por un proveedor sin configurar vencía el plazo (las respuestas de la bandeja no pasan por el horario de silencio).
- **Corrección:** `inbox/reply-hold.ts` define la retención y su tabla de transiciones. Toda respuesta encolada retiene su consulta (en cualquier modo) hasta que sale; al salir fija `firstResponseAt`; al fallar, bloquearse, cancelarse, vencer o cortarse se libera (salvo que otra respuesta de la consulta siga esperando); reintentar a mano la vuelve a poner si la consulta sigue sin primera respuesta y no está cerrada; reabrir una consulta resuelta la limpia. La autorrespuesta ya no cuenta como primera respuesta.
- **Prueba de regresión:** CP-2239 en `inbox/reply-hold.spec.ts`; CP-2240 a CP-2242 y CP-2251 en `e2e/bandeja.e2e-spec.ts`; CP-2240 en `messaging/outbox-admin.service.spec.ts`.
- **Evidencia rojo/verde:** las pruebas se escribieron junto con la corrección; no se ejecutaron en rojo antes.

## DEF-398 — Al encender el envío salen mensajes viejos que quedaron retenidos por el envío apagado

- **Requisito afectado:** seguridad y confianza de los datos de clientes reales.
- **Origen:** segunda revisión independiente de la rama (pregunta sobre qué pasa al encender el envío).
- **Caso que lo detecta:** CP-2244.
- **Severidad:** alta.
- **Pasos para reproducir:** encolar mensajes con `MESSAGING_MODE=off`, esperar días y pasar a `live`.
- **Resultado esperado:** lo viejo no sale solo; queda a la vista para decidir.
- **Causa raíz:** el despacho tomaba todo lo pendiente sin mirar la antigüedad: salía lo de días atrás a clientes reales y los WhatsApp de más de 24 horas fallaban de golpe.
- **Corrección:** estado final `Expired` («vencido sin enviar», motivo `EXPIRED_WHILE_OFF`). El despachador comprueba, justo antes de cada envío, si el mensaje estaba retenido por el envío apagado y supera `MESSAGING_MAX_PENDING_HOURS` (24 horas por defecto): si es así no lo envía, lo pasa a `Expired`, libera la retención de su consulta y avisa a la gerencia. Se ve en Mensajería y se reenvía a mano con `retry`. Quedan afuera los mensajes con enlace de un solo uso (la invitación). Ampliado en DEF-430: el vencimiento cuenta desde la primera retención por cualquier motivo. Migración `20261129091500_mensajes_vencidos_sin_enviar_y_cambio_de_identificador` y verificación 35 del ensayo. `docs/despliegue.md` explica qué pasa al encender el envío y cómo revisar la cola antes.
- **Prueba de regresión:** CP-2237 y CP-2238 en `messaging/outbox-dispatcher.service.spec.ts` y `outbox-admin.service.spec.ts`; CP-2244 y CP-2245 en `e2e/mensajeria.e2e-spec.ts`.
- **Evidencia rojo/verde:** las pruebas se escribieron junto con la corrección; no se ejecutaron en rojo antes.

## DEF-399 — Acaparamiento de identificadores de micrositio y alta pública de inmobiliarias

- **Requisito afectado:** seguridad.
- **Origen:** segunda revisión independiente de la rama (hallazgo N4).
- **Caso que lo detecta:** CP-2243, CP-2246 a CP-2248.
- **Severidad:** media.
- **Pasos para reproducir:** `POST /tenants` sin cuenta con el identificador que se quiera; o cambiar el identificador una y otra vez.
- **Resultado esperado:** no se pueden reservar identificadores sin límite ni usar los de la plataforma.
- **Causa raíz:** `POST /tenants` era público y no lo usaba ninguna pantalla ni prueba (el registro crea la inmobiliaria por `POST /auth/register`), y el historial reserva para siempre cada identificador sin tope ni frecuencia.
- **Corrección:** se elimina `POST /tenants` y su servicio; `PATCH /tenants/:id` rechaza los nombres reservados (400 `SLUG_RESERVED`), limita a un cambio cada 24 horas (409 `SLUG_CHANGE_TOO_SOON`, fecha en `tenants."slugChangedAt"`) y a 5 identificadores anteriores por inmobiliaria (409 `SLUG_HISTORY_LIMIT`); repetir el vigente no es un cambio y volver a uno propio no suma una fila. `docs/despliegue.md` explica cómo liberar uno a mano.
- **Prueba de regresión:** CP-2243 en `tenants/tenants.controller.spec.ts` y `e2e/comercial-y-configuracion.e2e-spec.ts`; CP-2246 a CP-2248 en ese e2e.
- **Evidencia rojo/verde:** las pruebas se escribieron junto con la corrección; no se ejecutaron en rojo antes.

## DEF-430 — Un mensaje retenido por el envío apagado se saltea el vencimiento si otro motivo lo vuelve a retener

- **Requisito afectado:** seguridad y confianza de los datos de clientes reales.
- **Origen:** tercera revisión independiente de la rama.
- **Caso que lo detecta:** CP-2255, CP-2256, CP-2258.
- **Severidad:** alta.
- **Pasos para reproducir:** encolar con el envío apagado, encender el envío sin proveedor configurado (queda con `PROVIDER_NOT_CONFIGURED`) y configurar el proveedor días después.
- **Resultado esperado:** el mensaje viejo no sale solo.
- **Causa raíz:** el vencimiento miraba solo el motivo `MESSAGING_OFF`, que la retención por proveedor o por horario pisa; esos otros motivos no tenían límite de edad.
- **Corrección:** el despachador aplica una regla estricta justo antes de cada envío: vence todo mensaje pendiente con más de `MESSAGING_MAX_PENDING_HOURS` (24 horas) desde `scheduledAt` (la creación, o la hora programada si era a futuro), tenga o no marca y sea cual sea su motivo actual; la única excepción es la invitación al equipo. El motivo del vencido es `EXPIRED_WHILE_OFF` si lo frenaba el envío apagado y `EXPIRED_HELD` si no. La columna `message_outbox."firstHeldAt"` (migración `20261129111000_primera_retencion_de_los_mensajes`, verificación 36 del ensayo, con una semilla de un pendiente con motivo, uno sin motivo y uno enviado) queda como dato informativo: la primera versión contaba desde esa marca y dejaba salir pendientes sin marca, marcados «ahora» o sin motivo. El reintento a mano reinicia `scheduledAt` (de a uno, deliberado). El recupero de contraseña no pasa por la cola (se corrige la frase de `docs/despliegue.md`).
- **Prueba de regresión:** CP-2255, CP-2256 y CP-2264 en `messaging/outbox-dispatcher.service.spec.ts`; CP-2258 en `e2e/mensajeria.e2e-spec.ts`.
- **Evidencia rojo/verde:** las pruebas se escribieron junto con la corrección; no se ejecutaron en rojo antes.

## DEF-431 — Una respuesta que salió y después el proveedor informa fallida deja la consulta como respondida

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** tercera revisión independiente de la rama.
- **Caso que lo detecta:** CP-2257, CP-2259.
- **Severidad:** media.
- **Pasos para reproducir:** responder una consulta, dejar que salga y recibir el aviso de rebote o de rechazo de WhatsApp.
- **Resultado esperado:** la consulta vuelve a figurar sin responder, el plazo corre y se avisa al responsable.
- **Causa raíz:** el aviso del proveedor solo actualizaba el estado del mensaje.
- **Corrección:** `reopenAfterFailedDelivery` (`inbox/reply-hold.ts`, trece transiciones en su tabla): si era la única respuesta del equipo que salió y la consulta está abierta, se limpia `firstResponseAt` (y la consulta sigue retenida si otra respuesta del equipo espera en la cola, CP-2265), y el webhook avisa al responsable (o a la gerencia si no tiene).
- **Prueba de regresión:** CP-2257 en `inbox/reply-hold.spec.ts`; CP-2259 en `e2e/bandeja.e2e-spec.ts`.
- **Evidencia rojo/verde:** las pruebas se escribieron junto con la corrección; no se ejecutaron en rojo antes.

## DEF-432 — El límite de 24 horas del cambio de identificador y el tope de anteriores se podían cruzar

- **Requisito afectado:** seguridad.
- **Origen:** tercera revisión independiente de la rama.
- **Caso que lo detecta:** CP-2261.
- **Severidad:** media.
- **Pasos para reproducir:** dos `PATCH /tenants/:id` simultáneos con identificadores distintos.
- **Resultado esperado:** uno pasa y el otro recibe 409.
- **Causa raíz:** el límite se comprobaba antes de la transacción y el tope sin tomar ningún bloqueo.
- **Corrección:** la transacción empieza con una actualización condicional de la fila de la inmobiliaria (solo si no cambió el identificador en 24 horas; 0 filas es 409 `SLUG_CHANGE_TOO_SOON`) que además toma el bloqueo de la fila, así que los pedidos de la misma inmobiliaria se serializan y el tope de anteriores se cuenta sin cruce.
- **Prueba de regresión:** CP-2261 en `e2e/comercial-y-configuracion.e2e-spec.ts`, con pedidos simultáneos.
- **Evidencia rojo/verde:** la prueba se escribió junto con la corrección; no se ejecutó en rojo antes.

## DEF-433 — El PDF fiscal de respaldo mezcla sujetos

- **Requisito afectado:** todo botón y toda función de la aplicación funcionan.
- **Origen:** tercera revisión independiente de la rama.
- **Caso que lo detecta:** CP-2263.
- **Severidad:** media.
- **Pasos para reproducir:** generar el PDF de respaldo de un comprobante emitido por un emisor que no es la inmobiliaria.
- **Resultado esperado:** nombre, domicilio y CUIT del emisor.
- **Causa raíz:** el CUIT salía del emisor pero el nombre y el domicilio, de la inmobiliaria.
- **Corrección:** los tres datos son del emisor del comprobante; solo cuando el emisor es la inmobiliaria (sin emisor propio, marcado como propio o con el mismo CUIT) se completan con los de la inmobiliaria. Los datos obligatorios son el nombre (razón social) y un CUIT válido: sin nombre responde 400 `FISCAL_ISSUER_DATA_MISSING` y sin CUIT válido 400 `FISCAL_ISSUER_CUIT_INVALID`. El domicilio es opcional: si falta no bloquea y un emisor ajeno no toma el de la inmobiliaria.
- **Prueba de regresión:** CP-2263 en `invoices/fiscal-pdf.cuit.spec.ts`.
- **Evidencia rojo/verde:** las pruebas se escribieron junto con la corrección; no se ejecutaron en rojo antes.

## DEF-434 — Un texto mal acentuado y una frase de la documentación inexacta

- **Requisito afectado:** documentación y textos de la interfaz.
- **Origen:** tercera revisión independiente de la rama.
- **Caso que lo detecta:** revisión manual y búsqueda en las claves agregadas.
- **Severidad:** baja.
- **Corrección:** «reenvialo» sin tilde en `es.json`; se buscaron otras formas de voseo mal acentuadas en las claves agregadas (sin otras); `docs/despliegue.md` ya no dice que el recupero de contraseña pasa por la cola.
- **Prueba de regresión:** no aplica (textos y documentación).
- **Evidencia rojo/verde:** no aplica.


## DEF-250 — «Marcar como pagada» deja una liquidación saldada sin ningún cobro

- **Requisito afectado:** una liquidación solo se salda porque sus cobros cubren el total.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1800 (API) y CP-1820 (pantalla).
- **Severidad:** alta: la liquidación quedaba Pagada con el saldo igual al total, sin recibo, sin movimiento de caja y sin asiento del locador; como Pagada es terminal, el cobro real ya no se podía registrar.
- **Pasos para reproducir:** con una liquidación Enviada sin pagos, pulsar *Marcar como pagada* (o `POST /liquidaciones/:id/transition` con `Pagada`).
- **Resultado esperado:** 409 `LIQUIDACION_PAID_ONLY_BY_PAYMENTS` y la pantalla no ofrece el botón; Pagada la fija el registro del cobro que completa el total.
- **Resultado obtenido:** 200 y la liquidación Pagada sin cobros.
- **Corrección:** la transición genérica rechaza `Pagada` (`liquidaciones.service.ts`, `transition`); la pantalla usa `getManualLiquidacionTransitions` (paquete compartido), que excluye Pagada. Se revisaron la semilla del ensayo, el importador de contratos y los guiones de carga de la demo: ninguno pasa una liquidación a Pagada sin cobro (los guiones registran el cobro).
- **Prueba de regresión:** CP-1800 en `liquidaciones-y-cobros-coherentes.e2e-spec.ts`; CP-1820 en `liquidacion-detail.cobros.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-251 — Anular una liquidación con cobros registrados deja vigentes los cobros, recibos, caja y cuenta del locador

- **Requisito afectado:** contrato, liquidación emitida, pago, recibo y movimiento de caja nunca se eliminan, solo se anulan; una anulación no deja dinero huérfano.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1801 a CP-1803 (API), CP-1822 a CP-1824 (pantalla).
- **Severidad:** alta: la liquidación pasaba a Anulada y su dinero seguía en la caja y en la cuenta corriente del locador; no había forma de anular un cobro.
- **Pasos para reproducir:** registrar un pago parcial en una liquidación Enviada y pulsar *Anular* (o `DELETE /liquidaciones/:id`).
- **Resultado esperado:** 409 `LIQUIDACION_HAS_ACTIVE_PAYMENTS` con los cobros que lo impiden; cada cobro se anula aparte y después la liquidación.
- **Resultado obtenido:** la liquidación quedaba Anulada con sus cobros vigentes.
- **Corrección:** anular (transición o baja) bloquea la fila y rechaza con los cobros vigentes. Se agregó la anulación de un cobro (`POST /liquidaciones/:id/payments/:paymentId/void`, mismos roles que registrarlo, motivo obligatorio): en una transacción el cobro queda anulado y visible (`voidedAt`, `voidedById`, `voidReason`), cada movimiento de caja del cobro y de sus compensaciones recibe su contramovimiento, cada asiento del locador su contraasiento, el recibo queda anulado, los trabajos de facturación sin emitir se omiten y la liquidación Pagada vuelve a Enviada o Vencida; todo queda en la auditoría (`payment.void`). Todas las sumas de cobros (saldo, deuda, morosidad, cobranza, reportes, panel, punitorios, egreso) leen solo los cobros vigentes. La migración `20261129150207_anulacion_de_cobros` agrega las columnas, vacías, y su verificación del ensayo es `37_anulacion_de_cobros.sql`.
- **Prueba de regresión:** CP-1801 a CP-1803 en `liquidaciones-y-cobros-coherentes.e2e-spec.ts`; CP-1822 a CP-1824 en `liquidacion-detail.cobros.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-252 — Las acciones en lote informan éxito aunque fallen, y aprobar borradores falla siempre

- **Requisito afectado:** una acción en lote dice qué salió y qué no.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1805, CP-1813 (API), CP-1831 y CP-1832 (pantalla).
- **Severidad:** alta: el mensaje verde «Liquidaciones aprobadas correctamente» salía aunque no cambiara ninguna; Borrador -> Aprobada no existe en la máquina de estados.
- **Pasos para reproducir:** seleccionar borradores y pulsar *Aprobar seleccionadas*.
- **Resultado esperado:** cuántas salieron y, de las que no, cuál y por qué; aprobar toma los borradores y las que están en revisión.
- **Resultado obtenido:** éxito siempre y ningún cambio.
- **Corrección:** la máquina tiene Borrador -> Revisión -> Aprobada y la pantalla trata los dos como «para aprobar»; como aprobar en lote es de Admin y Gerente, el servidor pasa el borrador por revisión y lo aprueba (comprobando antes que no tenga un ajuste pendiente). Enviar en lote toma solo las aprobadas. La respuesta suma `failures` con el código y el motivo; la pantalla dice a cuántas de la selección se aplica cada botón, confirma y lista las que fallaron.
- **Prueba de regresión:** CP-1805 (e2e), CP-1813 en `liquidaciones-coherencia.spec.ts`, CP-1831 y CP-1832 en `liquidacion-list.lote.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-253 — «Generar mes» no informa los contratos que no se pudieron liquidar

- **Requisito afectado:** nadie se entera de un contrato que quedó sin liquidar.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1811 (API) y CP-1833 (pantalla).
- **Severidad:** alta: un contrato que fallaba quedaba sin liquidación y el aviso solo decía cuántas se generaron.
- **Pasos para reproducir:** generar un mes con un contrato que falla al armarse.
- **Resultado esperado:** la respuesta lista cada contrato con su propiedad y el motivo y la pantalla lo muestra como error, con el enlace al contrato; también los primeros meses sin liquidar y los ajustes pendientes.
- **Resultado obtenido:** solo los contadores, sin `failed` ni detalle en la pantalla.
- **Corrección:** `GenerationSummary.failures` (`contractId`, `property`, `reason`) y el aviso de la pantalla (`liquidacion-outcome.tsx`).
- **Prueba de regresión:** CP-1811 en `liquidaciones-coherencia.spec.ts`; CP-1833 en `liquidacion-list.lote.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-254 — Saldos e importes calculados en coma flotante en el navegador

- **Requisito afectado:** ningún importe se calcula con coma flotante en la web.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1806, CP-1821, CP-1840 y CP-1842.
- **Severidad:** alta: con total 250.000,30 y un pago de 100.000,10 el diálogo proponía «150000.19999999998», que la API rechaza.
- **Pasos para reproducir:** registrar un pago parcial y abrir *Registrar pago* otra vez.
- **Resultado esperado:** el saldo propuesto es 150000.20 y se manda como texto.
- **Resultado obtenido:** el saldo restado en `Number` y el monto enviado con `parseFloat`.
- **Corrección:** la API devuelve `paidAmount` y `balance` (texto con 2 decimales) en el detalle y en el listado; la pantalla usa esos valores y, donde suma, la aritmética decimal del paquete compartido (`lib/money.ts`): saldo y subtotales del detalle, totales del libro, deuda y tramos de morosidad, total de la cobranza y la proporción cobrada del depósito en el egreso. El formulario de cobro y el de conceptos mandan el importe como texto.
- **Prueba de regresión:** CP-1806 (e2e), CP-1821 en `liquidacion-detail.cobros.screen.test.tsx`, CP-1840 en `lib/money.test.ts`, CP-1842 en `payment-form.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-255 — Los totales del libro no cuentan los pagos parciales y se calculan sobre la página

- **Requisito afectado:** los totales de un mes son los del mes.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1806 y CP-1834.
- **Severidad:** media: un pago parcial no figuraba ni en *Cobrado* ni en *Pendiente* y un mes partido en dos páginas mostraba totales parciales.
- **Pasos para reproducir:** registrar un pago parcial y mirar el encabezado del mes.
- **Resultado esperado:** *Cobrado* incluye el parcial y los totales son de todo el filtro, por mes y moneda.
- **Resultado obtenido:** el total completo como pendiente y totales de la página.
- **Corrección:** `GET /liquidaciones` devuelve `summary` (por mes y moneda, sobre todo el filtro) y cada fila trae `paidAmount`, `balance` e `isOverdue`; el libro usa esos totales.
- **Prueba de regresión:** CP-1806 (e2e) y CP-1834 en `liquidacion-list.lote.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-256 — El extracto de cobros se arma con los últimos 200

- **Requisito afectado:** cualquier mes del extracto se puede consultar entero.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1808 y CP-1846.
- **Severidad:** media: los meses anteriores a los últimos 200 cobros no se alcanzaban y el mes del borde salía incompleto.
- **Pasos para reproducir:** con más de 200 cobros, ir con las flechas a un mes viejo.
- **Resultado esperado:** el mes se pide al servidor, paginado, con los totales del mes calculados en el servidor.
- **Resultado obtenido:** solo los meses que entraban en los últimos 200.
- **Corrección:** `GET /payments?month=YYYY-MM` filtra y pagina en el servidor y devuelve `totals` y `byMethod` del mes (sin los anulados) y la propiedad y el inquilino de cada cobro; la pantalla pide el mes, página a página.
- **Prueba de regresión:** CP-1808 (e2e) y CP-1846 en `pagos/page.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-257 — La deuda y la morosidad suman monedas distintas

- **Requisito afectado:** nunca se suman importes de monedas distintas.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1807, CP-1846 y CP-1849.
- **Severidad:** media: una deuda en dólares se sumaba a la de pesos y se mostraba como pesos.
- **Pasos para reproducir:** tener una liquidación vencida en pesos y otra en dólares y abrir *Pagos* o *Morosidad*.
- **Resultado esperado:** una cifra por moneda.
- **Resultado obtenido:** una sola cifra, en pesos y redondeada al peso.
- **Corrección:** `GET /payments/debt` devuelve `byCurrency` con importes exactos y `GET /penalties/delinquent-tenants` agrupa por inquilino, propiedad y moneda; las pantallas muestran un resumen por moneda.
- **Prueba de regresión:** CP-1807 (e2e), CP-1846 en `pagos/page.screen.test.tsx` y CP-1849 en `delinquency/page.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-258 — Un error al abrir una liquidación se muestra como «no existe»

- **Requisito afectado:** un error se distingue de un registro inexistente.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1826.
- **Severidad:** media: ante un corte de red la pantalla decía que la liquidación no existía.
- **Pasos para reproducir:** abrir el detalle con la API caída.
- **Resultado esperado:** «No encontramos esta liquidación» solo con 404; con otro error, el aviso y *Volver a intentar*.
- **Resultado obtenido:** siempre «no existe».
- **Corrección:** el detalle distingue 404 de los demás errores y no vacía lo que ya mostraba.
- **Prueba de regresión:** CP-1826 en `liquidacion-detail.cobros.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-259 — Selectores con tope fijo de 100 contratos o propiedades

- **Requisito afectado:** cualquier contrato o propiedad se puede elegir.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1830 y CP-1847.
- **Severidad:** media: con más de 100 contratos activos no se podía cargar un gasto, un honorario ni filtrar el libro de caja por los demás; el libro de liquidaciones buscaba los inquilinos recorriendo hasta 500 contratos.
- **Pasos para reproducir:** con más de 100 contratos, buscar el 150 en el alta de un cargo.
- **Resultado esperado:** búsqueda en el servidor.
- **Resultado obtenido:** solo los primeros 100.
- **Corrección:** selector reutilizable con búsqueda en el servidor (`contracts/contract-picker.tsx`, sobre `ui/search-picker.tsx`, que también usa `PropertyPicker`) en el alta de cargos, el alta de honorarios y el libro y los movimientos de caja; la planilla de cargos, que reconoce el contrato de cada renglón pegado por su nombre, trae todos los contratos activos página a página. El libro usa el `tenantName` que ya devuelve la API.
- **Prueba de regresión:** CP-1847 en `contract-picker.test.tsx` y CP-1830 en `liquidacion-list.lote.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-260 — Filtros y totales calculados sobre la página en el centro de carga y la cobranza

- **Requisito afectado:** un filtro y un total son de todo el listado.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1810 y CP-1850.
- **Severidad:** media: el filtro *Clase* podía decir «sin resultados» con cargos en la página 2, y el total a cobrar junto a «N casos» sumaba solo 50.
- **Pasos para reproducir:** filtrar por clase con varias páginas; mirar el total de la cola de cobranza con más de 50 casos.
- **Resultado esperado:** el filtro y el total del servidor.
- **Resultado obtenido:** los de la página.
- **Corrección:** `GET /charges` filtra por `kind` y `GET /collection-cases` devuelve `totals` por moneda de todo el filtro.
- **Prueba de regresión:** CP-1810 (e2e) y CP-1850 en `collections-center.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-261 — La fecha «de hoy» de los formularios de dinero es la UTC

- **Requisito afectado:** los días se cuentan en la zona de la inmobiliaria.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1841 y CP-1845.
- **Severidad:** media: un cobro cargado a las 22 quedaba con fecha de mañana y, con pago tardío, devengaba un día más de punitorio.
- **Pasos para reproducir:** abrir *Registrar pago* después de las 21.
- **Resultado esperado:** la fecha de hoy en Buenos Aires.
- **Resultado obtenido:** la de mañana.
- **Corrección:** un único helper (`todayIsoInAR` en el paquete compartido, `lib/today.ts` en la web) en el cobro, el cálculo para pagar hoy, la caja, el pago al locador, honorarios y comisiones, cargos y planilla, reglas de cargo y de punitorio, quién debe lo cobrado por el locador, el egreso y la cuota del depósito. La API ya usaba `todayInAR` para «vencido hoy».
- **Prueba de regresión:** CP-1841 en `lib/money.test.ts` y CP-1845 en `payment-form.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-262 — Reglas de cargo: un reintento crea otro acuerdo

- **Requisito afectado:** un reintento no duplica datos.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1851.
- **Severidad:** media: si fallaba la regla, cada «volvé a guardar» creaba otro acuerdo de cambio de cargo.
- **Pasos para reproducir:** guardar una regla en un contrato vigente con la API rechazando la regla, y volver a guardar.
- **Resultado esperado:** un solo acuerdo.
- **Resultado obtenido:** un acuerdo por intento.
- **Corrección:** el editor guarda el acuerdo creado y lo reutiliza mientras la fecha no cambie.
- **Prueba de regresión:** CP-1851 en `contract-charge-rules.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-263 — Cobrar una cuota del depósito siempre en efectivo y sin fecha

- **Requisito afectado:** un cobro se registra con su medio, su cuenta y su fecha.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1848.
- **Severidad:** media: una cuota pagada por transferencia no se podía registrar como tal y el error ocultaba el motivo.
- **Pasos para reproducir:** pulsar *Cobrar* en una cuota.
- **Resultado esperado:** un diálogo con medio, cuenta, fecha y nota.
- **Resultado obtenido:** el cobro inmediato en efectivo con fecha de hoy.
- **Corrección:** `deposits/deposit-collect-dialog.tsx`.
- **Prueba de regresión:** CP-1848 en `contract-deposit.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-264 — El egreso no se confirma cuando se exige la conformidad del locador

- **Requisito afectado:** toda opción de la API se puede usar desde la pantalla.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1852.
- **Severidad:** baja: latente, la opción no se activa desde la web.
- **Pasos para reproducir:** con `deposits.deductionsNeedLessorApproval` activo, confirmar un egreso con descuentos.
- **Resultado esperado:** la pantalla pregunta por la conformidad y confirma con ella.
- **Resultado obtenido:** 409 `LESSOR_APPROVAL_REQUIRED` sin salida.
- **Corrección:** ante ese 409 el asistente pide la conformidad y reintenta con `lessorApproved: true`.
- **Prueba de regresión:** CP-1852 en `move-out-wizard.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-265 — Avisos de lectura de una boleta con el código interno

- **Requisito afectado:** la pantalla no muestra códigos internos.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1853.
- **Severidad:** baja.
- **Pasos para reproducir:** abrir una boleta recibida con avisos de lectura.
- **Resultado esperado:** el aviso en palabras.
- **Resultado obtenido:** `NO_AMOUNT`, `NO_PERIOD`, etc.
- **Corrección:** rótulos en español y en inglés para los seis códigos.
- **Prueba de regresión:** CP-1853 en `bill-documents.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-266 — Renglones y totales en pasos separados

- **Requisito afectado:** una operación de dinero es atómica.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1809.
- **Severidad:** baja: un fallo entre el renglón y el recálculo dejaba totales viejos; una transición simultánea podía colarse entre la comprobación y la escritura.
- **Pasos para reproducir:** agregar un renglón mientras otro usuario aprueba la liquidación.
- **Resultado esperado:** el renglón y los totales juntos, con la liquidación bloqueada.
- **Resultado obtenido:** sentencias separadas y la baja recalculaba fuera de la transacción.
- **Corrección:** alta, edición y baja de un renglón corren en una transacción que bloquea la fila de la liquidación (`SELECT … FOR UPDATE`) y recalculan los totales dentro.
- **Prueba de regresión:** CP-1809 en `liquidaciones-y-cobros-coherentes.e2e-spec.ts`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-267 — Un renglón se edita desde la URL de otra liquidación

- **Requisito afectado:** cada recurso se toca desde su ruta.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1809.
- **Severidad:** baja: no se alcanzaba desde la web.
- **Pasos para reproducir:** `PATCH /liquidaciones/B/line-items/<renglón de A>`.
- **Resultado esperado:** 404.
- **Resultado obtenido:** se editaba el renglón de A.
- **Corrección:** el controlador pasa el `:id` y el servicio busca el renglón dentro de esa liquidación.
- **Prueba de regresión:** CP-1809 en `liquidaciones-y-cobros-coherentes.e2e-spec.ts`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-268 — Filtro de mes sin año y años distintos

- **Requisito afectado:** un filtro muestra lo que se espera.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1812.
- **Severidad:** baja: en enero, «diciembre» mostraba el diciembre siguiente.
- **Pasos para reproducir:** filtrar por un mes posterior al siguiente sin año.
- **Resultado esperado:** el mes más cercano a hoy (el siguiente es de este año; uno posterior, del pasado) y los mismos años en el filtro y al generar.
- **Resultado obtenido:** siempre el año en curso; el filtro ofrecía dos años atrás y uno adelante, y el diálogo de generar uno atrás y tres adelante.
- **Corrección:** `findAll` resuelve el año y la pantalla usa `ledgerYears` en los dos lugares.
- **Prueba de regresión:** CP-1812 en `liquidaciones-coherencia.spec.ts`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-269 — Enviar y las acciones en lote sin confirmación

- **Requisito afectado:** una acción que no se deshace se confirma.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1825 y CP-1831.
- **Severidad:** media: enviar numera el recibo (no se reasigna) y le escribe al inquilino.
- **Pasos para reproducir:** pulsar *Enviar* o una acción en lote.
- **Resultado esperado:** una confirmación que dice qué pasa y cuántas son.
- **Resultado obtenido:** se ejecutaba sin preguntar.
- **Corrección:** confirmación en *Enviar* del detalle y en las dos acciones en lote.
- **Prueba de regresión:** CP-1825 en `liquidacion-detail.cobros.screen.test.tsx` y CP-1831 en `liquidacion-list.lote.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-270 — Un reintento del mismo cobro registra dos cobros

- **Requisito afectado:** registrar un cobro es idempotente ante un reintento.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1804, CP-1843 y CP-1844.
- **Severidad:** media: confirmada ejecutando la sospecha de la revisión: dos envíos del mismo formulario (o un reintento tras una respuesta perdida) dejaban dos cobros, dos recibos y dos movimientos.
- **Pasos para reproducir:** mandar dos veces el mismo `POST /liquidaciones/:id/payments`.
- **Resultado esperado:** un solo cobro: el reintento devuelve el ya registrado.
- **Resultado obtenido:** dos cobros (solo los frenaba el saldo).
- **Corrección:** el formulario genera una clave por cobro (`clientRequestId`, el mismo mecanismo que la emisión de comprobantes) y la API, con la liquidación bloqueada y un índice único por inmobiliaria, devuelve el cobro ya registrado (`idempotentReplay`); el botón ya se bloqueaba y además se ignora un segundo envío antes de redibujarse.
- **Prueba de regresión:** CP-1804 (e2e) y CP-1843 y CP-1844 en `payment-form.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-271 — El menú muestra «Cobros» a roles que la API rechaza

- **Requisito afectado:** el menú ofrece lo que el rol puede usar.
- **Origen:** revisión funcional del circuito de dinero (liquidaciones, cobros y morosidad) de la revisión del profesor.
- **Caso que lo detecta:** CP-1854.
- **Severidad:** baja: Ventas, Soporte y Marketing veían la entrada y la pantalla mostraba un error.
- **Pasos para reproducir:** entrar con el rol Ventas.
- **Resultado esperado:** sin la entrada *Cobros*.
- **Resultado obtenido:** la entrada y un 403.
- **Corrección:** la entrada pide `cash.view`, los mismos roles que `GET /payments`.
- **Prueba de regresión:** CP-1854 en `sidebar.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-272 — Una liquidación enviada con el vencimiento pasado figura como abierta en el libro

- **Requisito afectado:** lo que hay que atender se ve como tal.
- **Origen:** sospecha del revisión funcional del circuito de dinero, confirmada leyendo el código y con una prueba: `OVERDUE_STATUSES` ya aclara que ningún proceso pasa una Enviada a Vencida, así que el libro, que miraba solo el estado, no la marcaba nunca.
- **Caso que lo detecta:** CP-1835.
- **Severidad:** media: la deuda vencida quedaba fuera de *Para atender* y del total *Vencido* del mes.
- **Pasos para reproducir:** enviar una liquidación y abrir el libro después de su vencimiento sin marcarla vencida.
- **Resultado esperado:** la fila se marca vencida, con los días de atraso, y cuenta en *Vencido*.
- **Resultado obtenido:** «abierta» hasta que alguien la marcara a mano.
- **Corrección:** la API devuelve `isOverdue` (el mismo criterio que la deuda y la morosidad, con la fecha de Buenos Aires) y `summary` la suma en `overdue`; el libro la usa.
- **Prueba de regresión:** CP-1835 en `liquidacion-list.lote.screen.test.tsx` y CP-1806 (e2e).
- **Evidencia:** causa confirmada leyendo el código anterior; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-273 — Anular un cobro que no es el último descuadra el reparto, y el dinero ya entregado se trata distinto según el flujo

- **Requisito afectado:** la anulación deja la caja, la cuenta del locador y el saldo como estaban antes del cobro.
- **Origen:** revisión independiente del cambio de liquidaciones y cobros, antes de integrarlo.
- **Caso que lo detecta:** CP-1855, CP-1856, CP-1861, CP-1873 y CP-1874; en la segunda revisión, CP-1878, CP-1879, CP-1884, CP-1886 y CP-1887.
- **Severidad:** alta: con «primero la inmobiliaria», anular el primero de dos cobros y volver a cobrar le daba al locador lo que era comisión; con custodia, la regla medía el saldo de la custodia y no la parte de ese cobro, y sin custodia el locador quedaba debiendo sin aviso.
- **Pasos para reproducir:** cobrar 7000 y 50000 con «primero la inmobiliaria», anular el primero y cobrar de nuevo.
- **Resultado esperado:** solo se anula el último cobro vigente; si la parte del locador ya se le entregó, la anulación pide confirmarlo y lo deja debiendo, con la misma regla en los dos flujos.
- **Resultado obtenido:** se anulaba cualquier cobro y el reparto siguiente salía mal; en custodia se rechazaba o se aceptaba según el saldo general.
- **Corrección:** 409 `PAYMENT_NOT_LAST` con el cobro a anular antes; regla única de lo entregado (custodia medida por la parte de este cobro, o estado de cuenta emitido y pagado): 409 `LESSOR_SHARE_ALREADY_DELIVERED` con los importes, y con `acknowledgeLessorDebt` el locador queda debiendo y la parte de custodia entregada sale de la caja de la inmobiliaria; las cuentas se bloquean en orden de id.
- **Segunda revisión:**
  - Lo entregado desde la custodia excluía los contramovimientos y las entradas de cobros anulados pero contaba las salidas que esas entradas habían cubierto. Con cobro, entrega parcial, anulación con confirmación, cobro nuevo y anulación, la segunda pedía confirmar y la caja ponía dos veces lo entregado, y la custodia quedaba con dinero que no existía. Ahora se mide por orden de llegada sobre todos los movimientos de la cuenta: el contramovimiento de una anulación achica la entrada del cobro que anuló y cancela las salidas de sus compensaciones.
  - Lo ya pagado sin custodia contaba cualquier pago posterior a la emisión del estado de cuenta y por la parte entera. Ahora los pagos al locador posteriores al cobro consumen primero lo que tenía a favor antes y después su parte, y se informa el mínimo; vale también para un cobro en custodia cuyo locador cobró por otra vía (`via: payout`).
  - Lo que cubre la inmobiliaria sale de la cuenta en la que entró el cobro o de su caja de esa moneda, bloqueada con las demás, sin crear cuentas (409 `AGENCY_ACCOUNT_REQUIRED`).
  - El contraasiento de un asiento que todavía no entró en un estado emitido va en su mismo período.
  - Falsos negativos documentados: un pago al locador cargado solo como movimiento de caja no se ve; la cuenta corriente cierra igual con los contraasientos.
  - Con la eliminación lógica de personas: lo ya entregado a un locador eliminado se informa con su nombre y marcado (`deleted`), leyendo las personas con las eliminadas incluidas (CP-2519).
- **Tercera revisión (simulación de la custodia):**
  - Al anular un cobro cuya compensación había salido de la custodia, la reversa devolvía a la custodia el importe completo aunque, por orden de llegada, parte de esa salida hubiera consumido un lote ya anulado que la inmobiliaria cubrió: la custodia quedaba con dinero inexistente y entregable. Ahora el cálculo de lo entregado y de a dónde vuelve cada reversa vive en una sola función pura (`custody-replay.ts`, `planCustodyVoid`): cada entrada es un lote, las salidas consumen los lotes vigentes por orden de llegada y, al anular, lo que una compensación sacó vuelve a su lote si sigue vigente o, si ya se anuló, a la cuenta que lo cubrió.
  - La cuenta que cubre es la del cobro (`accountId`) cuando es de la inmobiliaria, aunque el cobro no le haya dejado movimientos.
  - El 409 dice qué cuenta cubre lo entregado y el saldo con el que queda el locador, y el diálogo lo muestra.
- **Prueba de regresión:** CP-1855, CP-1856, CP-1861, CP-1878, CP-1879, CP-1884, CP-1886, CP-1887, CP-1895 y CP-1898 en `anulacion-de-cobros.e2e-spec.ts`; CP-1896 (propiedades: los escenarios de la revisión y 400 secuencias al azar con semilla fija de cobro, entrega, compensación desde custodia y anulación) en `custody-replay.spec.ts`; CP-1873 y CP-1874 en `liquidacion-detail.cobros.screen.test.tsx`. Casos de no regresión del mismo circuito: CP-1857 (cobro directo del locador), CP-1860 (dólares), CP-1865 (aplicación del depósito) y CP-1866 (liquidación ya anulada).
- **Evidencia:** CP-1878 y CP-1879 se corrieron con el servicio de anulación anterior y fallaron como describe la revisión (la segunda anulación respondió 409 `LESSOR_SHARE_ALREADY_DELIVERED`); con la corrección pasan (29 nov). CP-1879 extendido con la anulación de Q se corrió con el servicio anterior y falló como describe la tercera revisión (la caja quedó en −30000 y la custodia de X en +30000); con la corrección pasa. CP-1895 (un lote anterior vigente) pasó también con el servicio anterior, como predice la simulación de la revisión: ahí la compensación vuelve a un lote vigente. El resto: causa confirmada leyendo el código; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-274 — Se puede emitir un comprobante sobre un cobro anulado

- **Requisito afectado:** ningún comprobante se emite sobre un cobro anulado, por ningún camino.
- **Origen:** revisión independiente del cambio de liquidaciones y cobros, antes de integrarlo.
- **Caso que lo detecta:** CP-1862, CP-1863 y CP-1870 a CP-1872.
- **Severidad:** alta: la cola automática volvía a poner el cobro anulado (sus asientos originales siguen), un trabajo que se emitía mientras se anulaba quedaba Emitido y la factura de la inmobiliaria no miraba la anulación.
- **Pasos para reproducir:** anular un cobro de un locador con facturación automática y correr la cola.
- **Resultado esperado:** la cola deja afuera los cobros anulados; el trabajo reclamado queda «en curso» y la anulación lo respeta (409); la emisión bloquea el cobro y lo relee antes de pedir el CAE.
- **Resultado obtenido:** se facturaba el cobro anulado.
- **Corrección:** `enqueueAuto` filtra los anulados; el reclamo de un trabajo bloquea el cobro, lo relee y lo deja `EnCurso` (o `Omitido` si se anuló); `POST /invoices/emit` con `paymentId` bloquea el cobro, rechaza uno anulado (409 `PAYMENT_VOIDED`) y marca la emisión en curso; la anulación responde 409 `PAYMENT_INVOICE_IN_PROGRESS` mientras dura.
- **Segunda revisión:** la marca de emisión en curso era un solo sello en el cobro: dos emisiones a la vez se lo pisaban y, si guardar el comprobante fallaba, no se quitaba. Ahora es una fila por emisión (`payment_invoicing_claims`), se quita en un `finally` y, si ARCA autorizó y el comprobante no se pudo guardar, queda y bloquea la anulación sin vencer. Una marca abandonada vence a los 15 minutos; una emisión real tarda a lo sumo unos 150 s. El filtro de la cola en la pantalla ofrece «En curso» y el esquema acepta «Omitido».
- **Carrera encontrada en el CI (CP-1888):** la anulación respondió 200 y la emisión 201 sobre el mismo cobro. Causa: `hasInvoicingInProgress` daba por resuelta una marca autorizada si existía un comprobante con su CAE en CUALQUIER cobro; el simulador de ARCA devuelve siempre el mismo CAE y otro cobro de la inmobiliaria ya estaba facturado, así que, entre la respuesta de ARCA y el guardado del comprobante, la anulación pasaba y el comprobante se guardaba después sobre el cobro anulado. Ahora el comprobante que resuelve la marca es siempre el de ese cobro; además la anulación lee los comprobantes después de mirar las marcas, con la fila del cobro bloqueada, y la emisión quita su marca con la misma fila bloqueada. CP-1885 fuerza con barreras cada entrelazado (la emisión detenida en ARCA, con la respuesta antes de guardar y con el comprobante guardado antes de quitar la marca; la anulación libre o detenida después de leer el cobro; con y sin otro cobro facturado con el mismo CAE): con el código anterior fallaron tres entrelazados (cobro anulado con una factura vigente); con la corrección pasan los doce.
- **Tercera revisión:** no había salida del estado «ARCA autorizó y el comprobante no se pudo guardar». Ahora la marca pasa a autorizada antes de guardar el comprobante, con el CAE, el tipo, el punto de venta y el número de esa emisión; deja de bloquear solo cuando existe el comprobante de ESA emisión (con cualquier comprobante del cobro, una factura anterior anulada con su nota de crédito dejaba pasar la anulación con otra factura viva en ARCA); un Admin la libera con motivo y auditoría, que guarda el CAE y el número, y la anulación del cobro deja constancia de esa liberación (desde la integración, `POST /invoices/emission-attempts/:id/release`, documentado en el manual de operación); los errores al escribir o quitar la marca se registran. La suite de CP-1888 activa el simulador de ARCA en su `beforeAll`, como las demás de facturación: el job de e2e del CI no define `ARCA_MOCK`.
- **Prueba de regresión:** CP-1862, CP-1863, CP-1888, CP-1897, CP-1899 y CP-1885 (e2e, con `POST /invoices/emit`, una carrera real de emisión contra anulación y la liberación de la marca), CP-1870 y CP-1871 en `lessor-invoicing.service.spec.ts`, CP-1872, CP-1882 y CP-1899 en `payment-invoice-guard.spec.ts`, CP-1897 en `anulacion-de-cobros.e2e-spec.ts` (sobre intentos de emisión desde la integración).
- **Evidencia:** causa confirmada leyendo el código; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-275 — Anular un cobro con punitorios deja el renglón y los punitorios cobrados

- **Requisito afectado:** la anulación revierte todo lo que el cobro hizo.
- **Origen:** revisión independiente del cambio de liquidaciones y cobros, antes de integrarlo.
- **Caso que lo detecta:** CP-1859.
- **Severidad:** media: la liquidación quedaba con el total del cobro con punitorios y sin forma de quitar el renglón.
- **Pasos para reproducir:** cobrar con punitorios y anular el cobro.
- **Resultado esperado:** el renglón sale, los punitorios vuelven a pendientes y el total vuelve a ser el de antes; el devengo sigue como si no se hubiera pagado.
- **Resultado obtenido:** el renglón y los punitorios marcados como cobrados quedaban.
- **Corrección:** el cobro guarda el renglón que agregó y los punitorios que saldó; la anulación los revierte y recalcula el total.
- **Prueba de regresión:** CP-1859 en `anulacion-de-cobros.e2e-spec.ts`.
- **Evidencia:** causa confirmada leyendo el código; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-276 — Operaciones simultáneas con una anulación o un cobro

- **Requisito afectado:** dos operaciones sobre la misma liquidación no se pisan.
- **Origen:** revisión independiente del cambio de liquidaciones y cobros, antes de integrarlo.
- **Caso que lo detecta:** CP-1858, CP-1864 y CP-1876.
- **Severidad:** media: una compensación confirmada justo después de la anulación quedaba sin revertir y las compensaciones de un cobro anulado se veían vigentes; una transición manual a la vez que el cobro que salda podía pisar Pagada.
- **Pasos para reproducir:** confirmar una compensación mientras se anula el cobro.
- **Resultado esperado:** la compensación ve el cobro anulado (409) y las del cobro anulado quedan anuladas; la transición valida el estado con la fila bloqueada.
- **Resultado obtenido:** leían sin bloquear.
- **Corrección:** la compensación bloquea la liquidación antes de comprobar; las compensaciones de un cobro anulado quedan con `voidedAt` y se muestran anuladas; `transition` bloquea la fila con `lockLiquidacion` y la anulación usa `annulInTx` y `assertNoActivePaymentsInTx` dentro de la transacción de quien llama.
- **Prueba de regresión:** CP-1858 y CP-1864 en `anulacion-de-cobros.e2e-spec.ts`, CP-1876 en `liquidacion-detail.cobros.screen.test.tsx`.
- **Evidencia:** causa confirmada leyendo el código; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-277 — Documentos con cobros anulados

- **Requisito afectado:** un documento no muestra ni manda dinero que ya no cuenta.
- **Origen:** revisión independiente del cambio de liquidaciones y cobros, antes de integrarlo.
- **Caso que lo detecta:** CP-1869 y CP-1877.
- **Severidad:** media.
- **Pasos para reproducir:** anular un cobro y bajar el PDF de la liquidación o enviar su recibo.
- **Resultado esperado:** el PDF lista solo los cobros vigentes y el recibo anulado no se envía.
- **Resultado obtenido:** el PDF los listaba sin marca y el recibo se enviaba.
- **Corrección:** el comprobante de la liquidación (también el del portal) usa los cobros vigentes; enviar un recibo anulado responde 409 `RECEIPT_VOIDED`.
- **Prueba de regresión:** CP-1869 en `anulacion-de-cobros.e2e-spec.ts` y CP-1877 en `liquidaciones-recibo.spec.ts`.
- **Evidencia:** causa confirmada leyendo el código; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-278 — Bordes del cobro

- **Requisito afectado:** un cobro tiene importe, fecha y clave coherentes, y toda liquidación tiene forma de cerrarse.
- **Origen:** revisión independiente del cambio de liquidaciones y cobros, antes de integrarlo.
- **Caso que lo detecta:** CP-1867, CP-1868 y CP-1875; en la segunda revisión, CP-1880, CP-1881, CP-1883 y CP-1889 a CP-1892; después, CP-1893 y CP-1894.
- **Severidad:** baja.
- **Pasos para reproducir:** reintentar un cobro con la misma clave y otro importe; cobrar $0; mandar `paidAt` a las 22 de Buenos Aires; liquidar un mes con bonificación total.
- **Resultado esperado:** 409 `IDEMPOTENCY_KEY_REUSED`; importe mayor que cero y con tope; el día de Argentina; «Cerrar sin cobro»; aprobar en lote atómico por liquidación; renglones releídos tras el bloqueo; en la pantalla, un importe inválido es un error y el mes en curso es el de Buenos Aires.
- **Resultado obtenido:** se devolvía el primer cobro, se aceptaba $0, el día se tomaba en UTC y una liquidación de total cero no tenía forma de llegar a pagada.
- **Corrección:** comparación de importe, medio, día y punitorios en la clave; esquema con importe positivo de hasta 13 enteros; `paymentDayOf`; `POST /liquidaciones/:id/close-without-payment`; vuelta a Borrador si un borrador no llega a Aprobada; relectura del renglón; `InvalidAmountError`, `currentMonthKey` y `toCents` con el decimal compartido.
- **Segunda revisión:**
  - La clave comparaba solo importe, medio, día y si hubo renglón de punitorios: un reintento idéntico que pedía punitorios sin nada devengado daba 409, y uno a otra cuenta o a custodia devolvía el primero. Ahora el cobro guarda la huella del pedido normalizado y compara contra ella.
  - `paymentDayOf` miraba el instante: `…T21:00-03:00` caía en el día siguiente. Ahora mira el texto.
  - «Cerrar sin cobro» solo desde Enviada y Vencida, por la transición de la máquina con su propio motivo, marcada (`closedWithoutPaymentAt`, sin `paidAt`), sin contar como pago puntual ni tardío; con algo devengado para la inmobiliaria o los entes (gastos administrativos fijos) se rechaza. El total nunca es negativo: los descuentos que superan el subtotal se avisan en el borrador y al aprobar, y quedan en la auditoría de la aprobación.
  - Aprobar en lote hace Borrador → Revisión → Aprobada en una transacción por liquidación.
  - El último cobro se elige con el mismo desempate en la API y en la pantalla (creación y, a igualdad, id).
  - Un reintento con la clave de un cobro que después se anuló devolvía el cobro anulado como si fuera un éxito: ahora responde 409 `PAYMENT_VOIDED` y la pantalla arma una clave nueva para registrarlo de nuevo.
  - Aprobar en lote no aprueba una liquidación con excedente de descuentos: va a `failures` con `BULK_DISCOUNT_EXCESS` y se aprueba desde el detalle, con su confirmación.
- **Prueba de regresión:** CP-1867, CP-1868, CP-1880, CP-1881, CP-1883, CP-1893 y CP-1894 en `anulacion-de-cobros.e2e-spec.ts`; CP-1883 y CP-1894 también en `liquidaciones-coherencia.spec.ts`; CP-1893 también en `payment-form.test.tsx`; CP-1875 y CP-1889 a CP-1892 en `liquidacion-detail.cobros.screen.test.tsx`; `lib/money.test.ts` y `payments/statement.test.ts`.
- **Evidencia:** causa confirmada leyendo el código; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-279 — Reportes y totales con cobros anulados

- **Requisito afectado:** el criterio de un cobro anulado es uno y está escrito.
- **Origen:** revisión independiente del cambio de liquidaciones y cobros, antes de integrarlo.
- **Caso que lo detecta:** CP-1869.
- **Severidad:** media: no estaba decidido si un cobro anulado deja de contar en su mes, el extracto no permitía verlos aparte y el total de la cobranza recalculaba caso por caso.
- **Pasos para reproducir:** anular un cobro de un mes cerrado y mirar el reporte de flujo de caja, la caja y el extracto.
- **Resultado esperado:** reportes y panel cuentan solo cobros vigentes (el anulado deja de contar en su mes); caja y cuenta corriente muestran la reversión en la fecha de la anulación; el extracto lista los anulados a pedido, marcados; el total de la cobranza sale de consultas agregadas.
- **Resultado obtenido:** sin criterio escrito, extracto mezclado y total caso por caso.
- **Corrección:** criterio en `docs/api.md` y en el manual; `GET /payments?includeVoided=true`; `payoffTotals` con dos consultas para todo el filtro. En la segunda revisión, el mensaje de la aplicación del depósito decía que se revertía desde la liquidación de egreso, y esa reversión no existe: ahora dice que no se anula y que, mientras exista, los cobros anteriores tampoco; queda como limitación conocida en el manual.
- **Prueba de regresión:** CP-1869 en `anulacion-de-cobros.e2e-spec.ts` y CP-1808 en `liquidaciones-y-cobros-coherentes.e2e-spec.ts`.
- **Evidencia:** causa confirmada leyendo el código; la prueba nueva pasa con la corrección (29 nov). No se corrió contra el código anterior.

## DEF-435 — Guardar el comprobante de un cobro no volvía a leer si se anuló

- **Requisito afectado:** nunca un cobro anulado con un comprobante vigente que no esté marcado «requiere nota de crédito».
- **Origen:** verificación independiente del cambio de liquidaciones y cobros (17 entrelazados de emisión y anulación).
- **Caso que lo detecta:** CP-2500, CP-2508, CP-2513.
- **Severidad:** alta.
- **Pasos para reproducir:** una emisión llega a guardar su comprobante después de que el cobro se anuló (por ejemplo, porque la marca venció).
- **Resultado esperado:** el comprobante se guarda (el CAE existe en ARCA) marcado «requiere nota de crédito», queda en la auditoría, se avisa a la gerencia y la emisión responde un error claro.
- **Resultado obtenido:** se guardaba como un comprobante vigente más, sin aviso.
- **Corrección:** el guardado va en una transacción que bloquea la fila del cobro y relee `voidedAt` (`storePaymentComprobante`); con el cobro vigente guarda y quita la marca en esa misma transacción; con el cobro anulado guarda con `requiresCreditNote`, deja la marca `CobroAnulado`, audita `comprobante.requires-credit-note`, avisa a Admin y Gerente y responde 409 `PAYMENT_VOIDED_DURING_INVOICING`. La pantalla de comprobantes lo muestra en el listado y en el detalle.
- **Después:** la nota de crédito que anula por completo el comprobante apaga la marca «requiere nota de crédito» (y la insignia); la auditoría de la marca lleva el usuario que disparó la emisión; un comprobante autorizado que no se pudo guardar se recupera por el camino que revisa el cobro (`POST /payments/:id/invoicing-claims/recover`), nunca por SQL directo.
- **Prueba de regresión:** CP-2500 y CP-2517 en `payment-invoice-guard.spec.ts`; CP-2508, CP-2517 y CP-2518 en `anulacion-y-emision-en-carrera.e2e-spec.ts`; CP-2513 en `invoice-list.screen.test.tsx` e `invoice-detail.screen.test.tsx`.
- **Evidencia:** CP-2508 se corrió con los servicios de 1aee8114 y falló (la emisión respondió 201 sobre el cobro anulado); con la corrección pasa.

## DEF-436 — La marca de una emisión podía vencer con la emisión viva

- **Requisito afectado:** una marca no vence mientras su emisión sigue viva.
- **Origen:** verificación independiente del cambio de liquidaciones y cobros (17 entrelazados de emisión y anulación).
- **Caso que lo detecta:** CP-2501, CP-2508.
- **Severidad:** alta.
- **Pasos para reproducir:** ARCA tarda más que la vigencia de la marca: la anulación la da por abandonada.
- **Resultado esperado:** la llamada completa a ARCA tiene un plazo total menor que la vigencia de la marca; sin margen no se pide el CAE; si ARCA no responde en el plazo, la marca queda «desconocido» y sigue bloqueando.
- **Resultado obtenido:** solo había plazos por inactividad del socket.
- **Corrección:** `runArcaWithinClaim`: plazo total de 3 minutos (la marca vale 15), aborto antes de pedir el CAE si no queda el plazo más un minuto, y marca `Desconocido` si se cumple. El trabajo por cuenta del locador renueva su «en curso» antes de cada emisión (latido); cada emisión dura menos que su vencimiento.
- **Revisión siguiente (H1, H2):** el plazo total se había hecho con una carrera de promesas que no cancelaba la llamada: la llamada seguía de fondo, un CAE tardío se descartaba sin guardarlo ni registrarlo y, como el vencimiento escribía el fin de la marca, un Admin podía liberarla enseguida y anular el cobro con una factura en ARCA que nadie registró. Ahora la llamada nunca se abandona: el fin se escribe solo cuando termina de verdad; un CAE tardío se guarda con el guardado protegido y se avisa; un rechazo cierra la marca como `Rechazado`; el CAE se pide solo si el plazo no venció; la llamada solo empieza dentro del minuto siguiente a la marca y una emisión cuenta como viva durante toda su vida posible. Una marca «desconocido» tiene su propio código en la anulación y, si ya no puede resolverse sola, se avisa a la gerencia una vez.
- **Prueba de regresión:** CP-2501, CP-2515 y CP-2516 en `payment-invoice-guard.spec.ts`; CP-2508, CP-2514 y CP-2516 en `anulacion-y-emision-en-carrera.e2e-spec.ts`.
- **Evidencia:** CP-2508 se corrió con los servicios de 1aee8114 y falló; con la corrección pasa. CP-2514 se corrió con los servicios de f48c54bc (con el plazo total acortado a 400 ms) y falló: la liberación manual entre el vencimiento y la respuesta respondió 200; con la corrección responde 409 y el CAE tardío queda guardado. CP-2501, CP-2515 y CP-2516: causa confirmada leyendo el código; pruebas nuevas en verde.

## DEF-437 — Liberar a mano una marca cuya emisión no terminó; fallo al marcar la autorización

- **Requisito afectado:** una marca solo se libera cuando su emisión terminó, y el fallo al marcar la autorización no pasa en silencio.
- **Origen:** verificación independiente del cambio de liquidaciones y cobros (17 entrelazados de emisión y anulación).
- **Caso que lo detecta:** CP-2502, CP-2505, CP-2507, CP-2509.
- **Severidad:** media.
- **Pasos para reproducir:** ARCA autorizó y el comprobante todavía no se guardó: un Admin libera la marca y se anula el cobro.
- **Resultado esperado:** la liberación responde 409 mientras la emisión pueda seguir viva; el fallo al marcar se reintenta y se registra con el CAE.
- **Resultado obtenido:** la liberación se aceptaba; el fallo al marcar se registraba una sola vez.
- **Corrección:** la marca registra su fin (`finishedAt`) y su resultado (`outcome`); sin fin y con menos antigüedad que el plazo total, la liberación responde 409; `markPaymentInvoicingAuthorized` reintenta tres veces y, si no puede, lo registra con el CAE (el guardado protegido cubre el resto).
- **Prueba de regresión:** CP-2502 y CP-2505 en `payment-invoice-guard.spec.ts` y `emission.cobros.spec.ts` (sobre intentos de emisión desde la integración); CP-2507 y CP-2509 en `anulacion-y-emision-en-carrera.e2e-spec.ts`.
- **Evidencia:** CP-2509 se corrió con los servicios de 1aee8114 y falló (la liberación respondió 200); con la corrección pasa. CP-2507 falló solo porque el código anterior no registraba el resultado de la marca.

## DEF-438 — Dos emisiones a la vez; clave de emisión con otro cobro

- **Requisito afectado:** una emisión por cobro a la vez, y una clave no devuelve un comprobante ajeno.
- **Origen:** verificación independiente del cambio de liquidaciones y cobros (17 entrelazados de emisión y anulación).
- **Caso que lo detecta:** CP-2504, CP-2510.
- **Severidad:** media.
- **Pasos para reproducir:** dos emisiones simultáneas sobre el mismo cobro con claves distintas; o la misma clave con otro cobro.
- **Resultado esperado:** la segunda responde 409 mientras la primera siga; la clave con otro cobro responde 409.
- **Resultado obtenido:** se emitían dos comprobantes; la clave devolvía el de otro cobro como reintento.
- **Corrección:** `beginPaymentInvoicing` rechaza con 409 `PAYMENT_INVOICE_IN_PROGRESS` si hay otra marca vigente para el cobro; `emitFromDto` responde 409 `IDEMPOTENCY_KEY_REUSED` si la clave ya se usó con otro cobro.
- **Prueba de regresión:** CP-2504 en `payment-invoice-guard.spec.ts`; CP-2510 en `anulacion-y-emision-en-carrera.e2e-spec.ts`.
- **Evidencia:** CP-2510 se corrió con los servicios de 1aee8114 y falló (la segunda emisión respondió 201); con la corrección pasa.

## DEF-439 — Una factura anterior del cobro resolvía la marca de la nueva

- **Requisito afectado:** una marca autorizada solo se resuelve con el comprobante de su emisión.
- **Origen:** verificación independiente del cambio de liquidaciones y cobros (17 entrelazados de emisión y anulación).
- **Caso que lo detecta:** CP-2503, CP-2512.
- **Severidad:** media.
- **Pasos para reproducir:** con el simulador de ARCA (que repite el CAE), F1 del cobro anulada por su nota de crédito y F2 autorizada sin guardar: se anula el cobro.
- **Resultado esperado:** la anulación responde 409 hasta que F2 esté guardada.
- **Resultado obtenido:** la anulación pasaba: F1 tenía el mismo CAE.
- **Corrección:** si la marca tiene CAE, tipo, punto de venta y número, el comprobante que la resuelve tiene que coincidir en todos y ser de ese cobro.
- **Prueba de regresión:** CP-2503 en `payment-invoice-guard.spec.ts`; CP-2512 en `anulacion-y-emision-en-carrera.e2e-spec.ts`.
- **Evidencia:** CP-2512 se corrió con los servicios de 1aee8114 y falló (la anulación respondió 200); con la corrección pasa.

## DEF-460 — El proceso que muere con el CAE pedido deja la marca como abandonada

- **Requisito afectado:** una emisión que llegó a pedir el CAE nunca se da por abandonada.
- **Origen:** verificación independiente de la marca de emisión (proceso que muere y menores).
- **Caso que lo detecta:** CP-2630, CP-2631, CP-2632, CP-2635.
- **Severidad:** alta.
- **Pasos para reproducir:** la emisión pide el CAE y el proceso se reinicia antes de recibir la respuesta; pasan 15 minutos y se anula el cobro.
- **Resultado esperado:** la anulación responde 409 `PAYMENT_INVOICE_RESULT_UNKNOWN`, otra emisión se rechaza y, al arrancar, la emisión se resuelve sola con lo que ARCA tiene.
- **Resultado obtenido:** la marca vencía, la anulación pasaba y otra emisión podía empezar.
- **Corrección:** antes de pedir el CAE, la marca registra que se pide (`caeRequestedAt`, esperando la escritura; si no se puede escribir, el CAE no se pide) con el emisor, la serie, el número previsto y los datos del comprobante. Una marca así y sin fin está en curso mientras la emisión puede seguir viva y, después, cuenta como resultado desconocido: frena la anulación y otras emisiones, «trabada» con aviso único tras la vida máxima. Al arrancar la API y cada 30 minutos (`PaymentInvoicingRecoveryService`), las que ya no pueden estar vivas se consultan en ARCA por serie y número: si el comprobante existe se guarda con el guardado protegido; si ARCA confirma que no existe se cierran como `NoEmitido`; si no se puede saber, siguen trabadas. En modo simulado se resuelven contra la base (el registro de los pedidos a ARCA).
- **Prueba de regresión:** CP-2630, CP-2631 y CP-2632 en `payment-invoice-guard.spec.ts`; CP-2635 en `anulacion-y-emision-en-carrera.e2e-spec.ts`.
- **Evidencia:** CP-2635 se corrió con los servicios de 4d1ea74b y falló (la anulación respondió 200 pasados los 15 minutos); con la corrección pasa. Las unitarias: causa confirmada leyendo el código; pruebas nuevas en verde.

## DEF-461 — Segunda recuperación manual

- **Requisito afectado:** recuperar dos veces lo mismo responde un error claro.
- **Origen:** verificación independiente de la marca de emisión (proceso que muere y menores).
- **Caso que lo detecta:** CP-2518.
- **Severidad:** baja.
- **Pasos para reproducir:** recuperar un comprobante ya recuperado.
- **Resultado esperado:** 409 `ALREADY_RECOVERED`.
- **Resultado obtenido:** 500 por la clave repetida del comprobante; la auditoría se escribía aparte.
- **Corrección:** antes de guardar se busca el comprobante de esa emisión sobre el cobro; la auditoría de la recuperación va dentro de la transacción del guardado protegido.
- **Prueba de regresión:** CP-2518 en `anulacion-y-emision-en-carrera.e2e-spec.ts` (la segunda recuperación responde 409).
- **Evidencia:** causa confirmada leyendo el código; prueba nueva en verde.

## DEF-462 — Aviso del CAE tardío y nota de crédito parcial

- **Requisito afectado:** el resultado de la marca no depende del aviso, y la marca «requiere nota de crédito» refleja el total anulado.
- **Origen:** verificación independiente de la marca de emisión (proceso que muere y menores).
- **Caso que lo detecta:** CP-2633, CP-2634.
- **Severidad:** baja.
- **Pasos para reproducir:** el aviso a la gerencia falla después de guardar el CAE tardío; o el comprobante se anula con dos notas de crédito parciales.
- **Resultado esperado:** la marca queda resuelta igual; con las notas que suman el total, la marca se apaga.
- **Resultado obtenido:** un fallo del aviso marcaba la emisión como autorizada sin guardar; solo una nota total apagaba la marca.
- **Corrección:** el aviso va fuera del `try` del guardado; `clearRequiresCreditNote` suma las notas de crédito emitidas del comprobante.
- **Prueba de regresión:** CP-2633 y CP-2634 en `payment-invoice-guard.spec.ts`.
- **Evidencia:** causa confirmada leyendo el código; pruebas nuevas en verde.

## DEF-330 — Cambiar el estado de una operación de la propiedad responde 400 siempre

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de las pantallas de operación.
- **Caso que lo detecta:** CP-2073 (API) y CP-2096 (pantalla).
- **Severidad:** alta.
- **Resultado esperado:** la transición del estado de una operación se aplica y la ficha lo refleja.
- **Resultado obtenido:** la pantalla mandaba `{ state }` y el esquema compartido exige `toState`: la API respondía 400 `Invalid state transition data` ante cualquier botón de transición. La prueba de pantalla simulaba la llamada y fijaba el cuerpo equivocado, por eso nadie lo vio.
- **Corrección:** la ficha y el formulario mandan `{ toState }` tipado con `TransitionOperationBody` del paquete compartido, y la prueba de pantalla valida el cuerpo real contra `TransitionPropertyStateSchema` (CP-2096). La ficha vuelve a pedir el listado de propiedades tras el cambio (CP-2108).
- **Prueba de regresión:** CP-2073 en `fichas-propiedad-persona.e2e-spec.ts`; CP-2096 y CP-2108 en `properties/[id]/page.screen.test.tsx`; el caso de la operación en `property-form.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2096 (el cuerpo era `{ state }`) y CP-2108; verde el 29 nov.

## DEF-331 — Editar una persona que solo tiene cuenta en dólares crea una cuenta en pesos con el CBU de la de dólares

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de la ficha de persona.
- **Caso que lo detecta:** CP-2077 y CP-2078 (API), CP-2100 (formulario).
- **Severidad:** alta.
- **Resultado esperado:** guardar la ficha de una persona no crea, duplica ni pisa una cuenta bancaria; las cuentas solo cambian desde su sección.
- **Resultado obtenido:** el formulario llenaba banco, CBU y alias con la cuenta predeterminada (la de dólares) y los reenviaba en cada guardado; `applyShortcut` no hallaba cuenta en pesos y creaba una con esos datos. Corrompía el dato que alimenta el cobro al locador.
- **Corrección:** el atajo de cuenta (`bankName`, `cbu`, `bankAlias`) vale solo en el alta de la persona; `PATCH /persons/:id` lo rechaza con 400 `BANK_FIELDS_NOT_ON_UPDATE` y se retiró `applyShortcut`. El formulario de edición no muestra ni manda esos campos.
- **Prueba de regresión:** CP-2077, CP-2078 y CP-2079 en `fichas-propiedad-persona.e2e-spec.ts` (el CP-112 existente se ajustó); CP-2100 y CP-2102 en `person-form.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2078 (la API aceptaba el atajo al editar) y CP-2100 (el formulario mostraba y mandaba el banco, el CBU y el alias); CP-2077 y CP-2079 pasan antes y después y fijan lo que no debe romperse; verde el 29 nov.

## DEF-332 — Proveedores: la ficha es de solo lectura, sin forma de editar, pausar ni dar de baja

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de proveedores.
- **Caso que lo detecta:** CP-2111 a CP-2115 (ficha y formulario) y CP-2116 (listado).
- **Severidad:** alta.
- **Resultado esperado:** la ficha permite editar contacto, rubros, zonas y notas, pausar y reanudar, y eliminar con confirmación y bloqueo, con los permisos de la API.
- **Resultado obtenido:** la ficha no tenía ningún botón aunque el listado muestra «Inactivo» y el filtro «Solo activos»; cargar mal un rubro obligaba a crear otro proveedor. El listado mostraba «Nuevo proveedor» a roles sin permiso y no ofrecía reintentar ante un error.
- **Corrección:** nuevo formulario compartido `ProviderForm` (alta y edición; al editar, vaciar un dato manda `null`), botones Editar y Pausar o Reanudar (Admin, Gerente, Ventas) y Eliminar con el diálogo de confirmación (Admin y Gerente) que muestra y enlaza los contratos que bloquean la baja. El listado oculta el alta a quien no puede, reintenta y descarta las respuestas fuera de orden.
- **Prueba de regresión:** CP-2110 a CP-2115 en `providers/[id]/page.screen.test.tsx` y `providers/provider-form.test.tsx`; CP-2116 en `providers/page.screen.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2110 a CP-2114 y CP-2116 (la ficha no tenía acciones ni reintento y el listado ofrecía el alta a todos los roles); CP-2115 prueba el formulario nuevo; verde el 29 nov.

## DEF-333 — El código postal de la propiedad nunca se guarda

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional del alta y la edición de propiedades.
- **Caso que lo detecta:** CP-2090 y CP-2094.
- **Severidad:** media.
- **Resultado esperado:** el código postal cargado queda guardado y se muestra en la ficha.
- **Resultado obtenido:** la pantalla mandaba `postalCode` y la API valida `zipCode`: el dato se descartaba en silencio.
- **Corrección:** el formulario manda `zipCode`; la prueba valida el cuerpo contra `CreatePropertySchema` y `UpdatePropertySchema`.
- **Prueba de regresión:** CP-2090 y CP-2094 en `property-form.test.tsx`; el alta de CP-2070 verifica `zipCode` en la API.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2090 y CP-2094 (el cuerpo llevaba `postalCode`); verde el 29 nov.

## DEF-334 — Al editar una propiedad o una persona no se pueden vaciar campos opcionales ni desmarcar la última comodidad

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de las ediciones.
- **Caso que lo detecta:** CP-2093 y CP-2101 (pantalla), CP-2074 a CP-2076 (API), CP-2150 (capa común).
- **Severidad:** media.
- **Resultado esperado:** un campo vaciado se borra al guardar y se puede quitar la última comodidad.
- **Resultado obtenido:** el cliente omitía los valores vacíos en lugar de mandar `null` o `[]`, así que el valor viejo quedaba; el esquema de actualización de la propiedad tampoco aceptaba `null` en los campos numéricos ni en el resto de los opcionales.
- **Corrección:** capa común `lib/form-body.ts` (`optionalText`, `optionalNumber`, `optionalList`): al crear omite lo vacío y al editar manda `null` o `[]`. `UpdatePropertySchema` acepta `null` en todos los opcionales (no en título, tipo, país ni moneda) y vaciar el precio no deja un renglón de historial sin importe.
- **Prueba de regresión:** CP-2093 en `property-form.test.tsx`; CP-2101 en `person-form.test.tsx`; CP-2074 a CP-2076 en `fichas-propiedad-persona.e2e-spec.ts`; CP-2150 en `lib/form-body.test.ts`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2093, CP-2101 y CP-2074 (el esquema de la propiedad rechazaba `null`); CP-2075 y CP-2076 pasan antes y después y fijan lo que no se puede vaciar y lo que la persona ya aceptaba; CP-2150 prueba la capa nueva; verde el 29 nov.

## DEF-335 — Los documentos de la persona muestran «NaN MB · —»

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de la ficha de persona.
- **Caso que lo detecta:** CP-2105 (pantalla) y CP-2080 (API).
- **Severidad:** media.
- **Resultado esperado:** cada documento muestra su tamaño y su fecha de carga.
- **Resultado obtenido:** la pantalla leía `fileSize` y `createdAt`; la API devuelve `sizeBytes` y `uploadedAt`.
- **Corrección:** la ficha lee `sizeBytes` y `uploadedAt`; un documento sin tamaño guardado muestra un guion.
- **Prueba de regresión:** CP-2105 en `persons/[id]/page.screen.test.tsx`; CP-2080 fija en la API los nombres que la pantalla lee.
- **Evidencia rojo/verde:** con el código anterior falla CP-2105 en sus dos casos («NaN MB»); CP-2080 pasa antes y después porque el defecto era de la pantalla; verde el 29 nov.

## DEF-336 — «Imagen principal» no persiste, una portada eliminada no tiene reemplazo y no hay reordenamiento sin mouse

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de la galería de la propiedad.
- **Caso que lo detecta:** CP-2081 a CP-2084 (API), CP-2120 a CP-2122 (pantalla).
- **Severidad:** media.
- **Resultado esperado:** la portada elegida se guarda y se ve después de recargar; si se borra la portada, la siguiente pasa a serlo.
- **Resultado obtenido:** la pantalla cambiaba `isPrimary` solo en su estado y mandaba un reordenamiento que únicamente guardaba `sortOrder`; la portada solo se fijaba al subir la primera imagen. El listado, el micrositio y los avisos usan `isPrimary`, así que al recargar volvía la portada original.
- **Corrección:** `reorderMedia` renumera todas las imágenes y deja como portada a la primera de la lista; `deleteMedia` promueve la siguiente cuando se borra la portada; la subida solo marca portada si todavía no hay una. La pantalla guarda el orden, se queda con la respuesta del servidor, revierte y avisa si falla, y suma los botones «Mover antes» y «Mover después» (el arrastre no sirve con teclado ni en el celular).
- **Prueba de regresión:** CP-2081 a CP-2084 en `properties.media.spec.ts`; CP-2120 a CP-2122 en `property-media-upload.screen.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2081, CP-2082, CP-2083 y CP-2122 (CP-2084 pasa antes y después); verde el 29 nov.

## DEF-337 — Subir varias fotos juntas muestra solo una

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de la galería de la propiedad.
- **Caso que lo detecta:** CP-2123.
- **Severidad:** media.
- **Resultado esperado:** todas las fotos elegidas aparecen y la primera es la portada.
- **Resultado obtenido:** cada subida terminaba con `onMediaChange([...media, nueva])` sobre la lista que había al elegir los archivos, así que cada una pisaba a la anterior; en el servidor quedaban todas y en pantalla solo la última hasta recargar.
- **Corrección:** las fotos se suben de a una y cada una se agrega con la forma funcional del estado.
- **Prueba de regresión:** CP-2123 en `property-media-upload.screen.test.tsx` (tres fotos, nunca dos subidas a la vez, una sola portada).
- **Evidencia rojo/verde:** con el código anterior fallan los dos casos de CP-2123; verde el 29 nov.

## DEF-338 — Selectores con tope fijo dejan elementos inalcanzables (roles de persona, poderes, locaciones, tasaciones)

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de las fichas.
- **Caso que lo detecta:** CP-2103, CP-2130, CP-2140, CP-2141 y CP-2142.
- **Severidad:** media.
- **Resultado esperado:** cualquier propiedad o titular se puede elegir y ninguna lista se corta en silencio.
- **Resultado obtenido:** las propiedades y titulares de los roles y de los poderes se pedían con `limit=100`; las locaciones de la persona con `limit=50` contratos; las tasaciones con `limit=50`, de modo que la primera tasación y la variación se calculaban sobre las 50 más nuevas. Los nombres de lo ya asignado quedaban como `#12345678` fuera de las primeras 100.
- **Corrección:** los roles y los poderes usan los selectores con búsqueda en el servidor (`PropertyPicker`, `PersonPicker` con filtro de rol y aviso si la búsqueda falla); los nombres de lo ya asignado se piden por id; las locaciones y las tasaciones recorren todas las páginas.
- **Prueba de regresión:** CP-2103 en `persons/[id]/page.screen.test.tsx`; CP-2130 en `property-valuations.screen.test.tsx`; CP-2140 en `person-powers.test.tsx`; CP-2141 en `person-lessorships.test.tsx`; CP-2142 en `person-picker.test.tsx` y `contract-parties.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2103 (dos casos), CP-2130, CP-2140, CP-2141 y CP-2142 (dos casos); verde el 29 nov.

## DEF-339 — El alta de propiedad deja crear una operación en cualquier estado y guarda la propiedad y la operación en dos pasos que pueden quedar a medias

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional del alta de propiedades.
- **Caso que lo detecta:** CP-2070 a CP-2072 (API) y CP-2090 a CP-2092 (pantalla).
- **Severidad:** media.
- **Resultado esperado:** una operación solo nace en un estado inicial y el alta es atómica.
- **Resultado obtenido:** el selector ofrecía todos los estados y `addOperation` los aceptaba, de modo que se podía crear un alquiler «Alquilado» o «Vendido» sin contrato (que además cuenta como ocupado en el panel). La propiedad y la operación se creaban con dos pedidos: si el segundo fallaba la propiedad ya existía y reintentar la duplicaba.
- **Corrección:** `POST /properties` acepta `initialOperation` y crea la propiedad, su primer precio y la operación en una transacción; el estado inicial solo puede ser `Borrador` o `Disponible` (`INITIAL_OPERATION_STATES`, también en `POST /properties/:id/operations`). El formulario manda un solo pedido y solo ofrece esos dos estados.
- **Prueba de regresión:** CP-2070 a CP-2072 en `fichas-propiedad-persona.e2e-spec.ts` (el e2e CP-1493 se ajustó); CP-2090 a CP-2092 en `property-form.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2070, CP-2071, CP-2072, CP-2090 y CP-2091 (CP-2092 pasa antes y después); verde el 29 nov.

## DEF-340 — Las fichas de persona, propiedad y proveedor dicen «no existe» ante cualquier error, y agregar o quitar un rol falla en silencio

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de las fichas.
- **Caso que lo detecta:** CP-2106 (persona), CP-2107 (propiedad), CP-2110 (proveedor), CP-2109 (roles).
- **Severidad:** media.
- **Resultado esperado:** la ficha distingue no encontrado, sin permiso y error de carga con reintento; toda acción que falla lo avisa.
- **Resultado obtenido:** solo el 404 se marcaba; un 500, un 403 o una caída de red dejaban el registro en `null` y se mostraba el mensaje de «no existe». Agregar o quitar un rol ignoraba los errores que no eran de la API. La baja de una persona o una propiedad usaba un aviso propio en lugar del diálogo compartido.
- **Corrección:** componente `LoadFailure` (no encontrado, sin permiso y error de carga con «Reintentar») en las tres fichas; los errores de roles se muestran siempre; la baja de persona y de propiedad usa el diálogo de confirmación compartido y muestra, con enlace, los contratos que la bloquean.
- **Prueba de regresión:** CP-2106 en `persons/[id]/page.screen.test.tsx` y `ui/load-failure.test.tsx`; CP-2107 en `properties/[id]/page.screen.test.tsx`; CP-2110 en `providers/[id]/page.screen.test.tsx`; CP-2109 en la ficha de persona; CP-2117 (baja de la propiedad con el diálogo compartido).
- **Evidencia rojo/verde:** con el código anterior fallan CP-2106 (dos casos), CP-2107 (dos casos), CP-2110 (dos casos), CP-2109 y CP-2117; verde el 29 nov.

## DEF-341 — Comparables de la tasación sin superficie, con textos fijos y variaciones entre monedas; la ficha escribe «Piso» y «Depto.» fijos

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de tasaciones y del historial de precios.
- **Caso que lo detecta:** CP-2131, CP-2135 y CP-2136.
- **Severidad:** baja.
- **Resultado esperado:** la superficie del comparable se muestra, los textos salen en el idioma activo y no se compara un precio en pesos con uno en dólares.
- **Resultado obtenido:** la pantalla leía `totalArea` y la API devuelve `area`; «amb.» estaba escrito en el código, el tipo se mostraba sin traducir y la ficha escribía «Piso» y «Depto.». El historial de precios y las tasaciones calculaban la variación entre importes de monedas distintas.
- **Corrección:** se lee `area`, los ambientes y el tipo salen de los mensajes, la línea de la dirección usa los textos de la ficha y la variación y la tendencia solo comparan importes de la misma moneda.
- **Prueba de regresión:** CP-2131 y CP-2136 en `property-valuations.screen.test.tsx`; CP-2135 en `price-history.test.tsx`; la línea de la dirección en la prueba de la ficha de propiedad.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2131, CP-2135 y CP-2136; verde el 29 nov.

## DEF-342 — La fecha «de hoy» de las tasaciones y de las llaves se calcula en UTC: de 21:00 a 24:00 propone el día siguiente

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de fechas por defecto.
- **Caso que lo detecta:** CP-2132, CP-2137 y CP-2151.
- **Severidad:** baja.
- **Resultado esperado:** la fecha propuesta es el día de Buenos Aires.
- **Resultado obtenido:** `new Date().toISOString().slice(0, 10)` da el día de mañana a la noche; en llaves la API rechaza esa fecha con `DATE_IN_FUTURE`.
- **Corrección:** `todayInArgentina()` (zona `America/Argentina/Buenos_Aires`) en el alta de tasaciones y en los diálogos de llaves.
- **Prueba de regresión:** CP-2151 en `lib/today.test.ts`; CP-2132 en `property-valuations.screen.test.tsx`; CP-2137 en `keys.screen.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2132 y CP-2137; CP-2151 prueba la función nueva; verde el 29 nov.

## DEF-343 — Las subidas de fotos y de documentos de persona no renuevan la sesión y pierden el motivo del rechazo

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de las subidas de archivos.
- **Caso que lo detecta:** CP-2104 y CP-2123.
- **Severidad:** baja.
- **Resultado esperado:** la subida usa el cliente de la API: renueva la sesión vencida y muestra el motivo real.
- **Resultado obtenido:** `fetch` y `XMLHttpRequest` directos: una sesión vencida fallaba y la causa real (formato, tamaño) se reemplazaba por «no se pudo subir».
- **Corrección:** las dos subidas usan `apiClient` con `FormData`; la barra de avance real se reemplazó por un indicador de subida en curso.
- **Prueba de regresión:** CP-2104 en `persons/[id]/page.screen.test.tsx`; CP-2123 en `property-media-upload.screen.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2104 y el rechazo de CP-2123; verde el 29 nov.

## DEF-344 — Un juego de llaves no se puede editar ni dar de baja desde la ficha

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de llaves.
- **Caso que lo detecta:** CP-2133 y CP-2134.
- **Severidad:** baja.
- **Resultado esperado:** la tarjeta de llaves permite editar un juego y darlo de baja o reactivarlo, con los permisos de la API.
- **Resultado obtenido:** la tarjeta muestra la marca «Dado de baja» y la API soporta `PATCH /keys/:id`, pero ningún botón lo usaba.
- **Corrección:** botones Editar, Dar de baja (con confirmación) y Reactivar; la API sigue exigiendo que el juego esté en la oficina para darlo de baja.
- **Prueba de regresión:** CP-2133 y CP-2134 en `keys.screen.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2133 y CP-2134; verde el 29 nov.

## DEF-345 — La propiedad no tiene campos para el catastro, las coordenadas ni el edificio al que pertenece una unidad

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional del alta de propiedades.
- **Caso que lo detecta:** CP-2094 y CP-2095.
- **Severidad:** baja.
- **Resultado esperado:** la nomenclatura catastral, la latitud y la longitud y el edificio se cargan y se editan.
- **Resultado obtenido:** la API los acepta pero el formulario no los mostraba; la ficha solo mostraba coordenadas si ya venían cargadas.
- **Corrección:** campos de catastro, latitud, longitud y selector de edificio con búsqueda (se puede quitar con `null`).
- **Prueba de regresión:** CP-2094 y CP-2095 en `property-form.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2094 y CP-2095; verde el 29 nov.

## DEF-346 — La tarjeta de publicación de la propiedad queda con el estado viejo tras cambiar una operación y no ofrece reintentar si no carga

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión funcional de la publicación en portales.
- **Caso que lo detecta:** CP-2118 y CP-2119.
- **Severidad:** baja.
- **Resultado esperado:** toda acción refresca lo que cambió y un error de carga se puede reintentar.
- **Resultado obtenido:** la tarjeta pedía sus avisos una sola vez: después de mover una operación de estado seguía mostrando el estado anterior hasta recargar la página, y un error de carga solo mostraba el aviso.
- **Corrección:** la tarjeta se vuelve a montar (y a pedir sus avisos) cuando cambia el estado de una operación y el aviso de error ofrece «Reintentar».
- **Prueba de regresión:** CP-2118 en `properties/[id]/page.screen.test.tsx`; CP-2119 en `listings/listings.screen.test.tsx`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2118 y CP-2119; verde el 29 nov.

## DEF-347 — Los cambios de estado de una operación no miran los contratos ni las ventas y no se auditan

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión del cambio de estado de la operación (A-1, DEF-330) por otra persona del equipo.
- **Caso que lo detecta:** CP-2157 a CP-2161.
- **Severidad:** alta.
- **Resultado esperado:** un cambio manual respeta lo que dicen los contratos y las ventas, y queda auditado.
- **Resultado obtenido:** con `{ toState }` ya funcionando, se podía archivar o liberar una propiedad con un contrato activo, pasar a Alquilado sin contrato o a Vendido sin venta, y el cambio solo quedaba en el registro de texto.
- **Corrección:** `transitionState` corre en una transacción y rechaza con 409 `ARCHIVE_WITH_ACTIVE_CONTRACT`, `STATE_HELD_BY_ACTIVE_CONTRACT`, `STATE_NEEDS_ACTIVE_CONTRACT` y `STATE_NEEDS_CLOSED_SALE` (después de la máquina de estados); cada cambio deja una fila `UPDATE` con el estado de antes y el de después. La web ya no ofrece a mano Alquilado, Ocupado ni Vendido.
- **Prueba de regresión:** CP-2157 a CP-2161 en `fichas-estados-y-fotos.e2e-spec.ts`.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2157 a CP-2161 (el cambio se aplicaba sin control y sin fila de auditoría; el segundo caso de CP-2161, el 400 de la máquina de estados, pasa antes y después); verde el 29 nov.

## DEF-348 — Dar de baja un proveedor apaga a la persona entera, ignora los trabajos abiertos y no deja registro

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión de la baja de proveedores.
- **Caso que lo detecta:** CP-2152, CP-2153.
- **Severidad:** alta.
- **Resultado esperado:** la baja se bloquea con trabajos abiertos, no apaga a una persona que tiene otros roles y queda auditada.
- **Resultado obtenido:** la baja ponía `isActive=false` en la persona aunque fuera además titular o garante, solo miraba contratos y ventas (no tickets ni presupuestos en curso), no auditaba y la pantalla decía «No se puede deshacer» siendo una baja lógica.
- **Corrección:** 409 `PROVIDER_HAS_OPEN_WORK` con la lista de tickets y presupuestos pendientes (y enlaces en la ficha); con otros roles el perfil de proveedor recibe su propia baja lógica (`deletedAt`) y la persona sigue activa; la baja se audita en la misma transacción; el texto aclara que queda en Eliminados y se puede restaurar.
- **Prueba de regresión:** CP-2152 y CP-2153 (e2e, unitarios y pantalla).
- **Evidencia rojo/verde:** con el código anterior fallan los casos de CP-2152 y CP-2153 (e2e, unitarios y pantalla); verde el 29 nov.

## DEF-349 — La edición de un proveedor acepta el atajo bancario mientras la persona lo rechaza

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión de la edición de proveedores.
- **Caso que lo detecta:** CP-2154.
- **Severidad:** media.
- **Resultado esperado:** una sola regla: el atajo bancario vale solo en el alta, para personas y proveedores.
- **Resultado obtenido:** `PATCH /providers/:id` pasaba los campos bancarios a la persona sin controlarlos (error de base o dato sucio).
- **Corrección:** 400 `BANK_FIELDS_NOT_ON_UPDATE` también en proveedores.
- **Prueba de regresión:** CP-2154 (e2e y unitario).
- **Evidencia rojo/verde:** con el código anterior falla CP-2154; verde el 29 nov.

## DEF-350 — Las fotos de una propiedad tienen carreras: dos portadas, ninguna portada, posiciones repetidas y 500 al reordenar

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión de la galería.
- **Caso que lo detecta:** CP-2155, CP-2156, CP-2162 a CP-2165.
- **Severidad:** media.
- **Resultado esperado:** con pedidos simultáneos la portada es siempre la primera y es única, las posiciones son contiguas y ningún pedido responde 500.
- **Resultado obtenido:** subir, borrar y reordenar leían fuera de la transacción: dos subidas a la vez dejaban dos portadas, borrar la portada con una subida en vuelo dejaba la galería sin portada, la posición era la cantidad (se repetía tras un borrado), reordenar con una foto borrada daba 500, el archivo se borraba antes que la fila y el borrado no se auditaba.
- **Corrección:** subir, borrar y reordenar corren en una transacción con bloqueo por propiedad; la posición es el máximo más uno; `updateMany` con `id` y `propertyId`; se normaliza la galería (primera = portada única); se borra primero la base y después el archivo; el borrado se audita.
- **Prueba de regresión:** CP-2155 y CP-2156 (unitarios), CP-2162 a CP-2165 (e2e con pedidos concurrentes).
- **Evidencia rojo/verde:** con el código anterior fallan CP-2155 y CP-2156 (los unitarios ya no compilan contra el servicio anterior) y CP-2162 a CP-2165 (las carreras se prueban con pedidos simultáneos y se verifican las condiciones finales); verde el 29 nov.

## DEF-351 — Un número que no se puede interpretar se manda como null y borra el dato

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión de los formularios con números.
- **Caso que lo detecta:** CP-2166.
- **Severidad:** media.
- **Resultado esperado:** un texto ilegible nunca borra el dato; «65,5» funciona igual en todos los navegadores.
- **Resultado obtenido:** el campo numérico del navegador devuelve vacío ante «65,5» en Firefox y el formulario lo mandaba como `null` al editar.
- **Corrección:** los campos numéricos son de texto con teclado decimal, el esquema del formulario acepta coma o punto (hasta 6 decimales, sin separador de miles) y marca lo ilegible, y `optionalNumber` falla en voz alta en lugar de mandar `null`; solo un campo vacío manda `null`. Lo mismo en el valor de la tasación.
- **Prueba de regresión:** CP-2166.
- **Evidencia rojo/verde:** con el código anterior fallan los casos de coma y de texto ilegible de CP-2166 (propiedad, tasación y capa común); verde el 29 nov.

## DEF-352 — Los avisos de error muestran el texto en inglés de la API, y se ofrece dar de baja un juego de llaves que está prestado

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión de los avisos de las fichas.
- **Caso que lo detecta:** CP-2167, CP-2168.
- **Severidad:** baja.
- **Resultado esperado:** el aviso traduce por código y la baja de un juego prestado no se ofrece.
- **Resultado obtenido:** las fotos, las tasaciones y las llaves mostraban `err.message`; `KEY_SET_OUT` y los códigos de las subidas no tenían traducción.
- **Corrección:** `useErrorText` (código traducido, texto de la API como segunda opción y respaldo al final), códigos nuevos en `errors.codes` y botón de baja solo con el juego en la oficina.
- **Prueba de regresión:** CP-2167 y CP-2168.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2167 y CP-2168; verde el 29 nov.

## DEF-353 — Los nombres de lo vinculado a un rol no se reintentan si el pedido falla

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** revisión de la ficha de persona.
- **Caso que lo detecta:** CP-2169.
- **Severidad:** baja.
- **Resultado esperado:** si un nombre no carga se avisa y se puede reintentar.
- **Resultado obtenido:** un pedido fallido quedaba marcado como hecho y el nombre se mostraba como `#id` sin salida.
- **Corrección:** el pedido sale a una función propia (`role-target-name.ts`), un fallo se puede reintentar con un botón y el aviso lo dice.
- **Prueba de regresión:** CP-2169.
- **Evidencia rojo/verde:** con el código anterior falla CP-2169; verde el 29 nov.

## DEF-354 — «1.500» se guarda como 1,5 y «150.000» como 150 en el precio, la superficie y la tasación

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** segunda revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2450 a CP-2452, CP-2166.
- **Severidad:** alta.
- **Resultado esperado:** el punto separa los miles en español y «65.5» se rechaza con un aviso; en inglés al revés.
- **Resultado obtenido:** el esquema del formulario y `toDecimalString` leían el punto como decimal: un precio de «150.000» quedaba en 150. «1.500,25» se rechazaba. Los ambientes admitían decimales y la superficie y el precio, cero.
- **Corrección:** lector único `readUserNumber` en el paquete compartido (idioma de la interfaz, miles bien formados, texto decimal canónico sin coma flotante), usado por el esquema del formulario de propiedad, el cuerpo del formulario, la tasación y las copias de un juego de llaves; coordenadas con punto siempre y sin tope de decimales; los valores guardados se muestran en el formato del idioma; la API responde `INTEGER_REQUIRED` y `MUST_BE_POSITIVE` (con el campo). `toDecimalString` no cambia: sigue en caja, honorarios, cargos, boletas, cuenta corriente e índices (ver la lista de llamadores por migrar).
- **Prueba de regresión:** CP-2450 a CP-2452 (compartido), CP-2166 (propiedad, tasación, llaves, capa común) y CP-2451.
- **Evidencia rojo/verde:** con el código anterior fallan en la pantalla todos los casos nuevos de CP-2166 (propiedad, tasación y llaves: «1.500», «150.000», «65.5», enteros, cero, coordenadas, inglés), CP-2150 y CP-2451 de la capa común; el lector compartido (CP-2450 a CP-2452) es código nuevo y se prueba con su tabla en los dos idiomas; verde el 29 nov.

## DEF-355 — Vendido y Ocupado no se pueden alcanzar de ninguna forma

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** segunda revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2457, CP-2460.
- **Severidad:** media.
- **Resultado esperado:** la venta escriturada fija Vendido, el alquiler temporario fija Ocupado y los mensajes dicen lo que el sistema hace.
- **Resultado obtenido:** la web dejó de ofrecerlos y ninguna parte del sistema los fijaba: después de escriturar la operación quedaba en Reservado y el micrositio seguía ofreciendo una propiedad vendida; el contrato temporario no tocaba su operación.
- **Corrección:** escriturar pasa la operación de venta a Vendido en la misma transacción (con la fila de la propiedad bloqueada, la auditoría y los avisos publicados en Pausado); el contrato de alquiler temporario ocupa y libera la operación temporaria igual que el de alquiler ocupa la de alquiler (con su superposición de fechas por tipo). Escriturada es un estado final: no hay reversión que deshacer.
- **Prueba de regresión:** CP-2457 y CP-2460 (e2e del recorrido completo de una venta hasta que el micrositio deja de ofrecerla; unitarios).
- **Evidencia rojo/verde:** con el código anterior fallan los dos e2e de CP-2457 (la venta escriturada dejaba la operación sin Vendido y el micrositio la seguía ofreciendo), los tres unitarios de CP-2457, CP-2460 (unitario y e2e) y el unitario CP-2461; verde el 29 nov.

## DEF-356 — Quitar el perfil de proveedor se bloquea por los contratos de la persona, el rol se puede quitar sin controles, la asignación no exige un proveedor vigente y el alta duplica a la persona

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** segunda revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2152 a CP-2154, CP-2453, CP-2454, CP-2462, CP-2463.
- **Severidad:** media.
- **Resultado esperado:** la baja es una sola con los controles dentro de la transacción; solo bloquean los contratos si se da de baja la persona entera; asignar exige un proveedor vigente; el alta reutiliza a la persona.
- **Resultado obtenido:** `assertPersonRemovable` corría antes de saber si se daba de baja la persona; quitar el rol desde la ficha de la persona no controlaba nada ni auditaba; los tickets y los presupuestos aceptaban proveedores pausados, sin rol o dados de baja; `POST /providers` con el CUIT de una persona existente daba 409 o la duplicaba; los controles estaban fuera de la transacción.
- **Corrección:** `removeProvider` única (la usan `DELETE /providers/:id` y quitar el rol): persona bloqueada, trabajos abiertos y, si solo es proveedor, la baja normal de la persona; con otros roles el perfil de proveedor recibe su propia marca de eliminación lógica (`deletedAt` y `deletedById`, con su migración y su ensayo) y se quita el rol, con la auditoría completa de antes y después; el alta por CUIT lo reactiva. `CURRENT_PROVIDER` (persona activa, rol y perfil sin pausar ni eliminar) en tickets, presupuestos y la búsqueda para un ticket. El alta reutiliza a la persona por CUIT. El texto de confirmación solo promete lo que existe.
- **Prueba de regresión:** CP-2152 a CP-2154, CP-2453, CP-2454, CP-2462 y CP-2463.
- **Evidencia rojo/verde:** con el código anterior fallan los unitarios de CP-1487, CP-2153, CP-2453 y CP-2454 y los e2e de CP-2454, CP-2462 y CP-2463; verde el 29 nov.

## DEF-357 — Archivar mira cualquier contrato de la propiedad y un cambio a mano puede pisar la activación de un contrato

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** segunda revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2456, CP-2459 a CP-2461.
- **Severidad:** media.
- **Resultado esperado:** archivar solo lo retiene el contrato que ocupa esa operación y un cambio a mano nunca pisa un cambio concurrente.
- **Resultado obtenido:** una propiedad alquilada y en venta no podía archivar su venta; un contrato de venta bloqueaba archivar el alquiler; la escritura del estado era incondicional y los contratos no bloqueaban la fila de la propiedad.
- **Corrección:** `ARCHIVE_WITH_ACTIVE_CONTRACT` filtra por el tipo de contrato de esa operación; la escritura es condicional (`OPERATION_STATE_CHANGED`) y activar y liberar un contrato bloquean la misma fila.
- **Prueba de regresión:** CP-2456, CP-2459, CP-2460 y CP-2461.
- **Evidencia rojo/verde:** con el código anterior fallan CP-2456 (los dos casos de escritura condicional), CP-2459 (e2e) y CP-2461; verde el 29 nov.

## DEF-358 — Los errores de la subida de fotos salen en inglés y la lista de tipos del aviso no es la que acepta el servidor

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** segunda revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2167, CP-2455.
- **Severidad:** media.
- **Resultado esperado:** el aviso traduce por código y, sin traducción, muestra el respaldo en español; el servidor da código al tipo no permitido y al tamaño excedido.
- **Resultado obtenido:** los rechazos de multer llegaban sin código («Only image files are allowed», 413) y la pantalla mostraba el texto en inglés; el aviso decía «JPG, PNG o WebP» cuando se aceptan también GIF, AVIF y TIFF.
- **Corrección:** `FILE_TYPE_NOT_ALLOWED` y `FILE_TOO_LARGE` en el servidor, con su traducción; en la subida la pantalla nunca muestra el texto de la API.
- **Prueba de regresión:** CP-2167 (pantalla) y CP-2455 (filtro de errores).
- **Evidencia rojo/verde:** con el código anterior fallan CP-2455 (el 413 sin código) y los casos de CP-2167 y CP-2123 de la pantalla (mostraba el texto de la API); verde el 29 nov.

## DEF-359 — Archivos huérfanos sin registro, pruebas de concurrencia que no fuerzan el cruce y pruebas con códigos que el endpoint no emite

- **Requisito afectado:** que cada botón y cada función de las fichas de propiedad, persona y proveedor funcione.
- **Origen:** segunda revisión de la rama de las fichas.
- **Caso que lo detecta:** CP-2162 a CP-2164, CP-2155, CP-2156, CP-2167.
- **Severidad:** baja.
- **Resultado esperado:** un archivo huérfano deja registrada su clave, las pruebas de concurrencia fallan sin el bloqueo y usan los códigos reales.
- **Resultado obtenido:** si fallaba la base al subir o el almacenamiento al borrar el archivo quedaba sin rastro; las pruebas lanzaban los pedidos con `Promise.all` sin garantizar que se crucen; usaban `DATE_IN_FUTURE` y `UNSUPPORTED_IMAGE_TYPE`, que esos endpoints no emiten.
- **Corrección:** los dos fallos se registran con la clave (sin datos personales); las pruebas e2e de fotos usan una barrera que cruza los pedidos y fallan si se quita el bloqueo; las pruebas usan `PROPERTY_NOT_FOUND` y `FILE_TYPE_NOT_ALLOWED`.
- **Prueba de regresión:** CP-2155, CP-2156 (huérfanos), CP-2162 a CP-2164 (barrera) y CP-2167.
- **Evidencia rojo/verde:** sin el bloqueo por propiedad fallan CP-2162, CP-2163 y CP-2164 (con la barrera que cruza los pedidos; el registro queda en el log de la corrida «barrera-sin-bloqueo»); con el código anterior fallan los dos casos de archivos huérfanos de CP-2155 y CP-2156; verde el 29 nov.
## DEF-280 — El asistente de Nueva factura es rechazado siempre por la API: manda otros nombres, otras fechas y los importes como números

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la web contra los esquemas de la API.
- **Caso que lo detecta:** CP-1901.
- **Severidad:** alta.
- **Pasos para reproducir:** abrir `/invoices/new`, completar los cuatro pasos y pulsar *Previsualizar* y *Emitir*.
- **Resultado esperado:** la vista previa y la emisión aceptan lo que arma el asistente.
- **Resultado obtenido:** 400 `VALIDATION_ERROR` en las dos llamadas: la web mandaba `pdvId`, `cbteFch` y las fechas de servicio como `AAAAMMDD`, `razonSocial`, `condicionIvaReceptorId`, `impIva`, los importes como números y `items`; el esquema exige `ptoVta` (el número), fechas `AAAA-MM-DD`, `businessName`, `fiscalCondition`, `condicionIVAReceptorId`, `impIVA`, los importes como texto y `description`.
- **Causa raíz:** el asistente definió su propio contrato en lugar de usar el de `@realfy/shared`, y nada comparaba los dos lados.
- **Corrección:** el asistente construye su cuerpo con el tipo de entrada del esquema compartido (`EmitInvoiceBody`, `EmitCreditNoteBody`), así que un campo renombrado deja de compilar; los importes salen de `computeInvoiceAmounts` en decimales exactos; las notas de crédito van a `/invoices/emit-nc`. El esquema se endureció (importes en texto con dos decimales, suma exacta, desglose de IVA, tributos, fechas reales y en orden, documento según su tipo, condición del receptor entre los códigos de ARCA, comprobante asociado de la misma letra) y la vista previa acepta también notas de crédito.
- **Prueba de regresión:** CP-1900 y CP-1904 en `new-invoice/invoice-wizard-state.test.ts` y `new-invoice-form.screen.test.tsx`; CP-1901 a CP-1903 en `e2e/facturacion-de-punta-a-punta.e2e-spec.ts` (el mismo fixture `test/fixtures/asistente-factura.json` lo leen la web y la API); CP-1903 en `packages/shared/src/dto/invoices.spec.ts`.
- **Evidencia rojo/verde:** CP-1902 manda a la API el cuerpo que armaba el asistente anterior y recibe el 400 (igual contra main y contra la rama: es el contrato que la web incumplía). Como el asistente se reescribió no hay una prueba anterior que ejecutar; CP-1900 y CP-1901 son casos nuevos y pasan a verde el 29 nov con los seis cuerpos del fixture (facturas A, B y C, nota de crédito y de débito asociadas, y una factura con tributo y dato opcional).

## DEF-281 — La vista previa, el padrón y los catálogos de ARCA del asistente leen una respuesta distinta de la que manda la API

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** lectura de las respuestas de `/invoices/preview`, `/invoices/padron/:cuit` y `/invoices/param-cache/:type` contra los tipos de la web.
- **Caso que lo detecta:** CP-1904.
- **Severidad:** media.
- **Pasos para reproducir:** llegar a la vista previa; consultar un CUIT en el padrón; abrir la lista de condiciones frente al IVA en español.
- **Resultado esperado:** la vista previa muestra el punto de venta y el número; el padrón completa razón social, domicilio y condición; la lista muestra la descripción oficial de ARCA.
- **Resultado obtenido:** la vista previa leía `nextNumber`, `puntoDeVenta` e `impTotal` y la API devuelve `{ nextNumero, payload, warnings }`; el padrón se pedía sin `issuerId` (422 siempre) y se leían `razonSocial` y `domicilio` en lugar de `businessName` y `address`; los catálogos llegan como `{ type, issuerId, data: [{ Id, Desc }] }` y la web esperaba una lista de `{ id, desc }`, así que siempre caía a la lista fija.
- **Causa raíz:** tipos de respuesta escritos a mano, sin contraste con la API.
- **Corrección:** los tipos de respuesta se corrigieron, `loadCatalog` desenvuelve y normaliza el catálogo, el padrón manda el emisor y completa también la condición, y la vista previa muestra los avisos de la API.
- **Prueba de regresión:** CP-1904 en `lib/invoices.test.ts` y `new-invoice/new-invoice-form.screen.test.tsx`, y CP-1557 en `steps-idioma.screen.test.tsx`.
- **Evidencia rojo/verde:** CP-1904 es un caso nuevo; no se ejecutó contra el componente anterior porque se reescribió: por la lectura de los tipos, la vista previa mostraba «undefined-undefined» y los catálogos caían siempre a la lista fija. Verde el 29 nov.

## DEF-282 — Los importes se calculan en coma flotante y la API informa a ARCA importes que el cliente no mandó

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** lectura de los pasos del asistente, de la nota de crédito y de `buildVoucherData`.
- **Caso que lo detecta:** CP-1907.
- **Severidad:** alta.
- **Pasos para reproducir:** cargar renglones con cantidades y precios decimales; cargar un no gravado, un exento o un tributo; emitir con una fecha distinta de hoy.
- **Resultado esperado:** los totales son exactos al centavo y lo que se emite es lo que se cargó.
- **Resultado obtenido:** el asistente, la nota de crédito y el total del listado sumaban con `Number` (1,1 × 3 daba 3,3000000000000003); el esquema toleraba un centavo de diferencia; el servicio ponía `ImpTotConc`, `ImpOpEx` e `ImpTrib` en 0, ignoraba los tributos, los opcionales y el período asociado, usaba siempre la fecha de hoy aunque se eligiera otra, y deducía el IVA con 21 % si no venía el desglose; no guardaba las fechas de servicio.
- **Causa raíz:** los tres montos se recalculaban a partir del total en lugar de informar lo que mandó el cliente.
- **Corrección:** `computeInvoiceAmounts` (decimales exactos, IVA por alícuota, no gravado y exento en su importe) en el asistente, la nota de crédito y el total del listado; el servicio informa a ARCA los importes, la fecha, los tributos, los opcionales y el período tal como llegaron, guarda las fechas de servicio, y `resolveIvaBreakdown` deduce una sola alícuota o exige el desglose.
- **Prueba de regresión:** CP-1907 en `packages/shared/src/comprobante-engine/invoice-amounts.spec.ts`; CP-1908 en `invoices.service.emision.spec.ts` y `arca/arca.service.importes.spec.ts`; CP-1912 en `nc-invoice/credit-note-payload.test.ts`; CP-1941 en `invoices/voucher.test.ts`.
- **Evidencia rojo/verde:** CP-1907 y CP-1941 son casos nuevos con operaciones que en coma flotante dan residuos (1,1 × 3 = 3,3000000000000003; 0,1 + 0,2 = 0,30000000000000004); CP-1908 describe lo que el servicio anterior no informaba (`ImpTotConc`, `ImpOpEx`, `ImpTrib`, tributos, fecha elegida). Verde el 29 nov.

## DEF-283 — Una nota de crédito emitida desde su formulario no queda vinculada al comprobante ni tiene tope

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** lectura de `emitNotaCreditoFromDto` y de `creditableAmount` de la web.
- **Caso que lo detecta:** CP-1910.
- **Severidad:** alta.
- **Pasos para reproducir:** acreditar 600 de una factura de 1.000 desde *Emitir nota de crédito*; abrir otra vez el formulario y acreditar 600 más.
- **Resultado esperado:** la segunda nota se rechaza: solo quedan 400 por acreditar.
- **Resultado obtenido:** las dos notas se emitían (sumaban 1.200 sobre 1.000): solo `POST /invoices/:id/void` vinculaba la nota con el original, así que el formulario nunca veía lo ya acreditado.
- **Causa raíz:** el vínculo `originalComprobanteId` se escribía en la anulación y no al emitir la nota.
- **Corrección:** `emit-nc` busca el comprobante de `cbtesAsoc`, vincula la nota y rechaza con 409 `CREDIT_NOTE_EXCEEDS_ORIGINAL` lo que supera lo que queda (con `remaining`); anular rechaza una nota de crédito (`CANNOT_VOID_CREDIT_NOTE`) y repite desglose y tributos; la nota y el comprobante tienen que ser de la misma moneda.
- **Prueba de regresión:** CP-1910 y CP-1911 en `e2e/facturacion-de-punta-a-punta.e2e-spec.ts` y `invoices.service.emision.spec.ts`; CP-1912 en `nc-invoice/credit-note-payload.test.ts`.
- **Evidencia rojo/verde:** CP-1910 y CP-1911 en rojo contra main (29 nov): la segunda nota daba 201 en lugar de 409 y la nota de una anulación volvía con `originalComprobanteId` en nulo; verde con el cambio.

## DEF-284 — Un reintento o un doble clic puede emitir dos comprobantes iguales

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** caso a confirmar de la revisión (doble envío) y lectura de `emitFromDto`.
- **Caso que lo detecta:** CP-1914.
- **Severidad:** alta.
- **Pasos para reproducir:** mandar a la vez dos pedidos de emisión con la misma `clientRequestId` (doble clic o reintento mientras el primero sigue en curso).
- **Resultado esperado:** un solo comprobante; el segundo pedido devuelve el mismo.
- **Resultado obtenido:** la verificación de la clave y la emisión no eran atómicas: los dos pedidos pedían número a ARCA, el segundo recibía un CAE que la restricción de unicidad impedía guardar y el comprobante autorizado quedaba perdido. La misma clave con otro importe devolvía el primer comprobante sin avisar. En la web, la nota de crédito no bloqueaba el segundo clic hasta que React deshabilitaba el botón.
- **Causa raíz:** la clave de idempotencia se consultaba sin ningún candado y sin comparar lo que se pedía.
- **Corrección:** la emisión corre bajo un candado de PostgreSQL por serie de numeración (emisor, punto de venta y tipo): el segundo pedido espera y ve el comprobante del primero, y tampoco se repite un número; la misma clave para otro comprobante da 409 `IDEMPOTENCY_KEY_REUSED`; el asistente y el formulario de la nota de crédito bloquean el segundo clic y reintentan con la misma clave.
- **Prueba de regresión:** CP-1913 a CP-1915 en `e2e/facturacion-de-punta-a-punta.e2e-spec.ts` y `invoices.service.emision.spec.ts`; CP-1914 y CP-1916 en `new-invoice-form.screen.test.tsx` y `nc-invoice-form.test.tsx`.
- **Evidencia rojo/verde:** CP-1914 en rojo contra main (29 nov): de tres pedidos simultáneos con la misma clave uno respondía 500 (ARCA ya había autorizado el CAE y la fila no se podía guardar) y dos pedidos sin clave también daban un 500; CP-1915 daba 201 en lugar de 409. Verde el 29 nov con una sola fila y dos respuestas marcadas como reintento.

## DEF-285 — La API acepta tipos de comprobante que el emisor no puede emitir, recibos que guarda como factura B y fechas fuera del plazo de ARCA

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** lectura de `mapCbteTipoToEnum`, `resolveletra` y de los tipos que ofrecía el asistente (incluía recibos y facturas M).
- **Caso que lo detecta:** CP-1909.
- **Severidad:** media.
- **Pasos para reproducir:** emitir con un emisor monotributista un tipo 1 o 6; emitir un tipo 4 (recibo A); emitir con una fecha de hace dos meses.
- **Resultado esperado:** rechazo claro antes de llamar a ARCA.
- **Resultado obtenido:** se llamaba a ARCA: el recibo se guardaba como factura B (`mapCbteTipoToEnum` caía a `FacturaB`) y la fecha elegida se ignoraba y se informaba la de hoy.
- **Causa raíz:** ninguna regla del emisor ni de fechas en el servicio; el asistente ofrecía códigos sin tipo propio.
- **Corrección:** el esquema solo admite los nueve tipos que la plataforma conoce; el servicio rechaza (400) `VOUCHER_TYPE_NOT_ALLOWED` si el emisor no puede emitir ese tipo (responsable inscripto: A y B; monotributista y exento: C) e `INVALID_CBTE_DATE` fuera de 5 días (productos) o 10 (servicios); el asistente ofrece solo los tipos de la condición del emisor y limita la fecha.
- **Prueba de regresión:** CP-1909 en `e2e/facturacion-de-punta-a-punta.e2e-spec.ts` y `invoices.service.emision.spec.ts`; CP-1905 en `steps-idioma.screen.test.tsx` y `new-invoice-form.screen.test.tsx`.
- **Evidencia rojo/verde:** CP-1909 en rojo contra main (29 nov): 201 con un monotributista emitiendo un tipo B; verde con el cambio.

## DEF-286 — «Desactivar» un emisor llama a una ruta que no existe y el error queda tragado; un emisor dado de baja no se puede volver a dar de alta

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la pantalla.
- **Caso que lo detecta:** CP-1920.
- **Severidad:** alta.
- **Pasos para reproducir:** en *Configuración → Fiscal → Emisores*, pulsar *Desactivar*; después cargar el mismo CUIT.
- **Resultado esperado:** el emisor se da de baja con confirmación, o el error se muestra; el mismo CUIT se puede dar de alta otra vez.
- **Resultado obtenido:** la web llamaba a `PATCH /invoices/issuers/:id/deactivate` (404) y un `catch` vacío ocultaba el error; sin confirmación. La alta del mismo CUIT daba 409 `ISSUER_CUIT_DUPLICATE` aunque el emisor estuviera dado de baja. La API validaba el dígito verificador del CUIT con una regla distinta de la de la web.
- **Causa raíz:** la web inventó una ruta en lugar de usar `DELETE /invoices/issuers/:id` (la baja lógica); la alta no contemplaba la fila dada de baja.
- **Corrección:** la baja es `DELETE` con confirmación, muestra el motivo si falla (`ISSUER_HAS_COMPROBANTES`) y refresca; dar de alta otra vez el mismo CUIT reactiva la misma fila (los emisores delegados de un locador siguen su propio camino); el verificador sigue el algoritmo de ARCA (resto 1 → 9).
- **Prueba de regresión:** CP-1920 en `fiscal/fiscal-actions.test.tsx` y `e2e/facturacion-de-punta-a-punta.e2e-spec.ts`; CP-1921 y CP-1923 en `issuers.service.spec.ts` y el e2e; CP-1922 en el e2e.
- **Evidencia rojo/verde:** CP-1921 y CP-1923 en rojo contra main (29 nov): 409 al volver a dar de alta el CUIT y 400 para el verificador 9. CP-1920 es un caso nuevo de la pantalla: la web anterior llamaba a `/deactivate` y no mostraba el error (por lectura). Verde el 29 nov.

## DEF-287 — Verificar la delegación y sincronizar los puntos de venta tragan los errores, y un punto de venta no se puede dar de baja desde la pantalla

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la pantalla.
- **Caso que lo detecta:** CP-1924.
- **Severidad:** media.
- **Pasos para reproducir:** pulsar *Verificar delegación* o *Sincronizar PdV* con ARCA caído; intentar quitar un punto de venta.
- **Resultado esperado:** un aviso con el motivo; una baja con confirmación.
- **Resultado obtenido:** el botón parecía haber funcionado (el error se descartaba y un `{ ok: false }` de ARCA se tomaba por éxito); la baja del punto de venta existía en la API y no en la pantalla; el diálogo de alta tenía «Cancelar» sin traducir y un texto de ejemplo fijo.
- **Causa raíz:** `catch { /* silent */ }` y rótulos escritos en el código.
- **Corrección:** cada acción muestra su éxito o su error con el código localizado; se agrega *Dar de baja* con confirmación; los textos pasan a los mensajes.
- **Prueba de regresión:** CP-1924 y CP-1925 en `fiscal/fiscal-actions.test.tsx`.
- **Evidencia rojo/verde:** CP-1924 y CP-1925 son casos nuevos: la pantalla anterior no avisaba ni tenía el botón (por lectura). Verde el 29 nov.

## DEF-288 — El ambiente del certificado (homologación o producción) no se puede elegir ni cambiar desde la web

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la pantalla.
- **Caso que lo detecta:** CP-1926.
- **Severidad:** alta.
- **Pasos para reproducir:** subir un certificado; pulsar el interruptor *Producción*.
- **Resultado esperado:** el ambiente se elige al subir y se cambia con una acción explícita, solo Admin, con confirmación y registro.
- **Resultado obtenido:** la subida nunca mandaba `isProduction` y el interruptor llamaba a `PATCH /invoices/certificate/production` (404) con un `catch` vacío: producción era inalcanzable. El aviso de homologación solo lo veía el Admin y la pantalla no decía que la facturación corre en modo simulado.
- **Causa raíz:** ruta inexistente y estado del servidor sin exponer.
- **Corrección:** `PATCH /invoices/certificate/environment` (solo Admin; producción exige `confirmProduction: true`; descarta el cliente y el ticket de acceso en caché; deja el registro de accesos y la auditoría); `POST /invoices/certificate` recibe el ambiente y exige la misma confirmación; `GET /invoices/environment` informa `simulated` (ARCA_MOCK), `hasCertificate` e `isProduction` sin datos del certificado; la pantalla pide una confirmación que explica la consecuencia y dice con claridad que, en modo simulado, el cambio no tiene efecto.
- **Prueba de regresión:** CP-1926 a CP-1928 en `e2e/facturacion-de-punta-a-punta.e2e-spec.ts`, `certificate.service.environment.spec.ts`, `fiscal/certificate-section.test.tsx` y las pantallas de facturación.
- **Evidencia rojo/verde:** CP-1926 a CP-1928 en rojo contra main (29 nov): 404 en `/invoices/environment` y 201 al subir en producción sin confirmarlo; verde con el cambio.

## DEF-289 — «Renovar» el certificado solo recarga los datos y la subida no valida que la clave corresponda, que esté vigente ni que sea del emisor

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la pantalla y lectura de `uploadCertificate`.
- **Caso que lo detecta:** CP-1929.
- **Severidad:** alta.
- **Pasos para reproducir:** con un certificado cargado pulsar *Renovar certificado*; subir una clave de otro certificado o un certificado vencido.
- **Resultado esperado:** se abre el reemplazo, se valida, se muestra el vencimiento nuevo y queda registro.
- **Resultado obtenido:** el botón solo volvía a pedir los datos; la API guardaba cualquier par PEM, aunque la clave no fuera la del certificado, el certificado estuviera vencido o fuera de otro CUIT, y no dejaba registro del reemplazo.
- **Causa raíz:** la subida solo comprobaba el formato.
- **Corrección:** el botón abre el formulario de reemplazo con el ambiente actual; la API valida que la clave corresponda al certificado, la vigencia y el CUIT del titular contra el del emisor propio; el reemplazo reutiliza la fila, descarta el cliente y el ticket anteriores y deja el registro de accesos y la auditoría.
- **Prueba de regresión:** CP-1929 y CP-1930 en `e2e/facturacion-de-punta-a-punta.e2e-spec.ts`, `certificate.service.environment.spec.ts` y `fiscal/certificate-section.test.tsx`.
- **Evidencia rojo/verde:** CP-1929 en rojo contra main (29 nov): 201 con una clave que no corresponde al certificado y con un certificado de otro CUIT; verde con el cambio.

## DEF-290 — La bitácora de auditoría guarda la clave privada del certificado en el cuerpo del pedido

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** lectura del interceptor de auditoría al revisar la subida del certificado.
- **Caso que lo detecta:** CP-1931.
- **Severidad:** alta.
- **Pasos para reproducir:** subir un certificado y leer la bitácora del pedido.
- **Resultado esperado:** ni el certificado ni la clave quedan en la bitácora.
- **Resultado obtenido:** el interceptor guardaba el cuerpo del pedido tal cual: `keyPem` y `certPem` solo no estaban en la lista de campos que se tapan.
- **Causa raíz:** la lista de campos sensibles no incluía los del certificado.
- **Corrección:** `keyPem` y `certPem` se tapan, el servicio deja su propia fila sin material del certificado y la ruta se registra como `ArcaCertificate`.
- **Prueba de regresión:** CP-1931 en `common/audit/audit.service.spec.ts` y `e2e/facturacion-de-punta-a-punta.e2e-spec.ts`.
- **Evidencia rojo/verde:** CP-1931 es un caso nuevo sobre `sanitizeChanges` y sobre la bitácora de una subida: con la lista de campos anterior `keyPem` salía entero (por lectura). Verde el 29 nov. Las filas ya escritas con la clave hay que depurarlas en cada ambiente.

## DEF-291 — El menú y las pantallas de facturación se muestran a roles a los que la API responde 403, y el certificado a quien no puede leerlo

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la pantalla.
- **Caso que lo detecta:** CP-1932.
- **Severidad:** media.
- **Pasos para reproducir:** entrar como Marketing (menú Facturas) o como Gerente (pestaña Certificado) y como cualquier rol por la dirección.
- **Resultado esperado:** lo que un rol no puede usar no se le muestra y, por la dirección, ve un aviso de falta de permiso.
- **Resultado obtenido:** Marketing veía Facturas y la pantalla fallaba; el Gerente veía «no hay certificado» y un formulario de subida que daba 403; la configuración fiscal quedaba cerrada a Liquidaciones, que la API sí deja administrar; las pantallas de comprobantes se abrían por la dirección a roles sin permiso.
- **Causa raíz:** la matriz de la web no se había contrastado con los `@Roles` de cada ruta.
- **Corrección:** acciones `invoices.view`, `fiscal.configure` (Admin, Gerente y Liquidaciones) y `fiscal.certificate` (Admin); la pestaña del certificado solo existe para Admin y no se pide a la API a los demás; `ActionGate` protege cada pantalla de facturación; una prueba compara los roles de cada ruta del controlador (archivo dorado) con los de la web.
- **Prueba de regresión:** CP-1932 en `lib/invoices-roles.test.ts`; CP-1933 en `fiscal/fiscal-settings.test.tsx`, `ui/action-gate.test.tsx` y `lib/permissions.test.tsx`.
- **Evidencia rojo/verde:** CP-1932 y CP-1933 son casos nuevos: la matriz anterior no tenía `invoices.view` ni `fiscal.certificate` y daba `fiscal.configure` a Admin y Gerente, así que la comparación con el archivo dorado no pasaba con ella. Verde el 29 nov.

## DEF-292 — El Libro IVA Ventas se genera pero no tiene pantalla ni descarga, no se puede regenerar y suma las notas de crédito

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la pantalla.
- **Caso que lo detecta:** CP-1934.
- **Severidad:** alta.
- **Pasos para reproducir:** esperar el primer día del mes (o generarlo) y buscar el libro en la web; generar dos veces el mismo período.
- **Resultado esperado:** un listado por período con su descarga y la acción de generar o regenerar; las notas de crédito restan.
- **Resultado obtenido:** no había controlador ni pantalla; el proceso mensual guardaba la fila con `create` y, con la restricción de un libro por período, una segunda corrida fallaba; las notas de crédito se sumaban; «No gravado» salía siempre en cero (leía `impExento`); el período se armaba con los límites de UTC y el filtro usaba la fecha de creación de la fila.
- **Causa raíz:** el libro nunca llegó a la interfaz y su cálculo no tenía pruebas de contenido.
- **Corrección:** `GET /invoices/libro-iva`, `POST /invoices/libro-iva/:period/generate` y `GET /invoices/libro-iva/:period/download` (Admin, Gerente y Liquidaciones; la descarga es autenticada, con nombre fijo y auditada); la generación hace `upsert`; las notas de crédito restan; No gravado y Exento salen de sus importes; el período es el mes de Buenos Aires por fecha de emisión; pestaña *Libro IVA* con listado, generar o regenerar y descargar.
- **Prueba de regresión:** CP-1934 y CP-1935 en `e2e/facturacion-de-punta-a-punta.e2e-spec.ts` y `libro-iva.service.spec.ts`; CP-1936 en `__spec__/fiscal.scheduler.libro-iva.spec.ts`; CP-1938 en `fiscal/libro-iva-section.test.tsx`.
- **Evidencia rojo/verde:** CP-1934 a CP-1936 en rojo contra main (29 nov): 404 en `/invoices/libro-iva` y en `/generate`; el contenido (notas de crédito, No gravado, período) son casos nuevos sobre lo que se lee en el código. Verde el 29 nov.

## DEF-293 — El aviso mensual del Libro IVA trae un enlace directo al almacenamiento, que responde 403 a propósito

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** lectura del proceso mensual.
- **Caso que lo detecta:** CP-1937.
- **Severidad:** media.
- **Pasos para reproducir:** abrir el aviso «Libro IVA Ventas generado» y seguir el enlace.
- **Resultado esperado:** el aviso lleva a la pantalla donde se descarga.
- **Resultado obtenido:** el mensaje llevaba la dirección directa del archivo en el almacenamiento.
- **Causa raíz:** el libro se pensó para bajarse desde el almacenamiento.
- **Corrección:** el aviso indica la pantalla fiscal con el período (`/configuracion/fiscal?tab=libroIva&period=AAAA-MM`) y la fila ya no guarda un enlace.
- **Prueba de regresión:** CP-1937 en `__spec__/fiscal.scheduler.libro-iva.spec.ts`.
- **Evidencia rojo/verde:** CP-1937 es un caso nuevo: por lectura, el mensaje llevaba `fileUrl`. Verde el 29 nov.

## DEF-294 — Un error de red o un 500 se muestra como «no existe» en el detalle de un comprobante y en la nota de crédito

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** revisión funcional de la pantalla.
- **Caso que lo detecta:** CP-1939.
- **Severidad:** media.
- **Pasos para reproducir:** abrir un comprobante con la API caída.
- **Resultado esperado:** un aviso del error con *Reintentar*.
- **Resultado obtenido:** «No encontramos ese comprobante».
- **Causa raíz:** cualquier excepción vaciaba los datos.
- **Corrección:** solo un 404 muestra «no existe»; los demás errores se muestran con el aviso de errores y un botón para reintentar.
- **Prueba de regresión:** CP-1939 en `invoice-detail.screen.test.tsx` y `nc-invoice/nc-invoice-form.test.tsx`.
- **Evidencia rojo/verde:** CP-1939 es un caso nuevo: con el componente anterior un 500 mostraba «No encontramos ese comprobante» (por lectura). Verde el 29 nov.

## DEF-295 — Un comprobante ya acreditado por completo sigue ofreciendo emitir otra nota de crédito

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** caso a confirmar de la revisión (nota de crédito sobre una factura ya acreditada), confirmado al ejecutar.
- **Caso que lo detecta:** CP-1940.
- **Severidad:** baja.
- **Pasos para reproducir:** abrir el detalle de una factura con notas de crédito que suman su total.
- **Resultado esperado:** no se ofrece otra nota.
- **Resultado obtenido:** el botón *Emitir nota de crédito* seguía visible y abría un formulario con importe 0.
- **Causa raíz:** la pantalla no comparaba lo acreditado con el total.
- **Corrección:** `fullyCredited` (suma exacta) oculta el botón; la API ya rechaza el excedente.
- **Prueba de regresión:** CP-1940 en `invoice-detail.screen.test.tsx` y `invoices/voucher.test.ts`.
- **Evidencia rojo/verde:** CP-1940 es un caso nuevo; verde el 29 nov.

## DEF-296 — El aviso de homologación solo lo ve el Admin y ninguna pantalla dice que la facturación está en modo simulado

- **Requisito afectado:** facturación electrónica (revisión de la web).
- **Origen:** lectura de `useArcaEnvironment` y de la configuración del piloto.
- **Caso que lo detecta:** CP-1928.
- **Severidad:** media.
- **Pasos para reproducir:** abrir un comprobante como Gerente con `ARCA_MOCK=1`.
- **Resultado esperado:** un aviso claro de que lo emitido no llega a ARCA.
- **Resultado obtenido:** sin aviso: el ambiente se leía de `/invoices/certificate`, que es solo del Admin.
- **Causa raíz:** el estado se leía de un recurso restringido.
- **Corrección:** `GET /invoices/environment` (lectura de facturación) y los avisos de modo simulado y de homologación en el asistente, el listado, el detalle, la nota de crédito y la pantalla fiscal.
- **Prueba de regresión:** CP-1928 en `invoice-detail.screen.test.tsx`, `new-invoice-form.screen.test.tsx` y `fiscal/certificate-section.test.tsx`.
- **Evidencia rojo/verde:** CP-1928 es un caso nuevo; verde el 29 nov.


## DEF-297 — La emisión no reserva el número ni compara la numeración y un corte deja comprobantes perdidos o duplicados

- **Requisito afectado:** facturación electrónica (segunda revisión del pedido de incorporación).
- **Origen:** revisión independiente del pedido: la emisión mantenía una transacción abierta durante la llamada a ARCA, la huella de la clave de idempotencia comparaba solo cuatro campos, el simulador numeraba en memoria y los cachés no distinguían ambiente.
- **Casos que lo detectan:** CP-1953 a CP-1958, CP-1963 y CP-1964.
- **Severidad:** alta.
- **Pasos para reproducir:** emitir con un corte de red después de que ARCA autoriza, o con la base caída en el momento de guardar; reintentar con la misma clave. Emitir dos veces la misma clave en dos puntos de venta a la vez.
- **Resultado esperado:** un solo comprobante por pedido y una numeración sin saltos ni repetidos.
- **Resultado obtenido:** el reintento volvía a pedir un CAE (número duplicado) o el comprobante autorizado no quedaba guardado; la misma clave en otra serie emitía dos comprobantes; el simulador reiniciaba la numeración.
- **Causa raíz:** el número se leía de ARCA y se usaba en la misma llamada, con un candado de la base tomado durante toda la comunicación y sin un registro de lo que quedó a medias.
- **Corrección:** intentos de emisión (`EmissionAttempt`) con número reservado y huella canónica del pedido; la llamada se hace sin transacción abierta; el reintento consulta a ARCA con `FECompConsultar` antes de emitir; se compara la numeración de ARCA con la del sistema (`ARCA_DESYNC`); un proceso cada cinco minutos concilia lo viejo; el ambiente, la fecha del certificado y la clave de la caché se leen antes de emitir; el simulador numera desde la base y puede fallar a pedido (ADR-0022).
- **Prueba de regresión:** los casos CP-1953 a CP-1958, CP-1963 y CP-1964 en `invoices.service.emision.spec.ts` y `e2e/facturacion-con-reserva.e2e-spec.ts`.
- **Evidencia rojo/verde:** son casos nuevos sobre un comportamiento que no existía; verdes el 29 nov.

## DEF-298 — Datos fiscales del comprobante, certificado, PDF, Libro IVA y notas de crédito

- **Requisito afectado:** facturación electrónica (segunda revisión del pedido de incorporación).
- **Origen:** la misma revisión: el certificado cifraba la clave privada con una clave de datos que no se guardaba; el comprobante no guardaba ambiente, fecha informada ni emisor; el PDF podía generarse con un servicio de terceros; el libro era uno por inmobiliaria con el nombre del emisor, sin pesos ni versiones; la nota de crédito aceptaba originales ajenos y no se bloqueaba bajo concurrencia.
- **Casos que lo detectan:** CP-1944 a CP-1952, CP-1959 a CP-1962 y CP-1966 a CP-1969.
- **Severidad:** alta.
- **Pasos para reproducir:** subir un certificado y pedir un ticket a ARCA; editar un emisor y volver a bajar el PDF de un comprobante viejo; generar el libro de un mes con dos emisores; emitir dos notas de crédito a la vez.
- **Resultado esperado:** el certificado se puede usar, el PDF y el libro reflejan lo que se emitió y la nota de crédito no supera el original.
- **Resultado obtenido:** el certificado no se podía descifrar al pedir el ticket, el PDF cambiaba con el emisor, el libro mezclaba emisores y listaba al emisor en lugar del receptor, y dos notas simultáneas superaban el original.
- **Causa raíz:** faltaban columnas (clave de datos de la clave privada, ambiente, fecha, copia del emisor, renglones, versión y emisor del libro) y reglas (original propio, bloqueo de su fila, tope por alícuota).
- **Corrección:** migración con esas columnas y el relleno de lo existente (el ambiente de un comprobante viejo es simulado si su CAE es el del simulador y, si no, el del certificado vigente de su inmobiliaria); la clave privada con su propia clave de datos y detección de los certificados guardados sin ella; PDF solo con el generador propio y la copia del emisor; Libro IVA por emisor, con el receptor, en pesos, con versiones y libro presentado; nota de crédito con original propio, mismo receptor y letra, tope por total y por alícuota con el original bloqueado y anulación por el saldo; reemplazar el certificado conserva el ambiente y producción exige el CUIT del titular.
- **Prueba de regresión:** los casos CP-1944 a CP-1952, CP-1959 a CP-1962 y CP-1966 a CP-1969.
- **Evidencia rojo/verde:** casos nuevos; verdes el 29 nov. La comprobación de la migración sobre datos sintéticos es `33_emision_con_reserva_ambiente_y_libro_iva_por_emisor.sql`.

## DEF-299 — El servidor acepta IVA y letras mal calculados y el XML de WSFEv1 no sigue el orden del WSDL

- **Requisito afectado:** facturación electrónica (segunda revisión del pedido de incorporación).
- **Origen:** la misma revisión: el esquema compartido solo sumaba las partes, la matriz de letras mandaba un monotributista a la factura B y el cliente de WSFEv1 armaba el XML sin el orden del WSDL.
- **Casos que lo detectan:** CP-1943 y CP-1965.
- **Severidad:** media.
- **Pasos para reproducir:** mandar una factura con `iva` cuyo importe no es base por tasa pero suma el total; emitir una nota de crédito en dólares.
- **Resultado esperado:** el servidor rechaza lo que no cuadra y el XML cumple el esquema de ARCA.
- **Resultado obtenido:** se aceptaba y se mandaba a ARCA, que lo rechazaba, o aceptaba un comprobante con la letra equivocada.
- **Causa raíz:** validación incompleta en el servidor y elementos del XML en otro orden, sin `CanMisMonExt` ni el CUIT y la fecha del comprobante asociado.
- **Corrección:** el esquema recalcula cada alícuota, exige la clase C sin no gravado ni exento, el dígito del CUIT, la condición del receptor según su código y la letra según la condición; un responsable inscripto factura A a un monotributista; el XML sale en el orden del WSDL (manual del desarrollador RG 4291 v4.0, revisión del 17/03/2025) con una prueba contra la lista tomada del WSDL.
- **Prueba de regresión:** CP-1943 en `packages/shared/src/dto/invoices.spec.ts` y CP-1965 en `arca/wsfev1-client.xml-order.spec.ts`.
- **Evidencia rojo/verde:** casos nuevos; verdes el 29 nov.

## DEF-400 — La respuesta de `FECompConsultar` se leía con expresiones sobre el texto: `FchVtoPago` se confundía con `FchVto` y una forma inesperada (página de mantenimiento, 500/501, SOAP Fault) se tomaba como «el número no existe» y liberaba números autorizados (N1, N3 y bajos)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N1, N3 y los bajos).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2300, CP-2301, CP-2302.
- **Severidad:** alta.
- **Causa raíz:** las respuestas se leían con expresiones regulares y toda forma desconocida se trataba como ausencia.
- **Corrección:** parser de XML con validación de cada campo; resultado desconocido salvo el 602 explícito; el comprobante recuperado se compara con el intento; dos 602 separados por el margen para liberar un número.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-401 — Un cobro, liquidación o cuota inexistente o ajena hacía fallar el guardado después de autorizar y dejaba la serie bloqueada (N2, N9)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N2 y N9).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2303, CP-2305, CP-2330.
- **Severidad:** alta.
- **Causa raíz:** las referencias se validaban recién al guardar, después de que ARCA autorizó.
- **Corrección:** se validan en la reserva (con el cobro bloqueado); el CAE se guarda en el intento (`SinGuardar`) y el comprobante se guarda desde ahí; los errores se atrapan por intento.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-402 — Los cambios de estado de un intento no controlaban el estado anterior, el plazo de abandono era corto y varias instancias conciliaban a la vez (N4)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N4).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2303, CP-2304.
- **Severidad:** alta.
- **Causa raíz:** actualizaciones por id sin condición de estado y sin exclusión.
- **Corrección:** `updateMany` con el estado esperado y control de filas, plazo por intento y arrendamiento condicional atómico que vence (ADR-0022).
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-403 — El desfase de numeración (`ARCA_DESYNC`) bloqueaba la serie sin salida y no había pantalla de emisiones sin resolver (N5, N10)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N5 y N10).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2307, CP-2331, CP-2332, CP-2360.
- **Severidad:** alta.
- **Causa raíz:** no existía una acción para resolver lo trabado.
- **Corrección:** pantalla y endpoints de emisiones sin resolver con reintento, y sincronización de la numeración solo Admin, con confirmación, auditoría y comprobantes externos.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-404 — La clave de idempotencia cambiaba con el día, ignoraba el ambiente y la web la conservaba tras un rechazo (N6)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N6).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2306, CP-2340.
- **Severidad:** alta.
- **Causa raíz:** el hash incluía fechas del día, el estado se evaluaba después del hash y la clave no incluía el ambiente.
- **Corrección:** la huella excluye las fechas, el estado se evalúa primero, la clave es por ambiente y la web renueva la clave tras un rechazo definitivo o al cambiar los datos.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-405 — Simulado y real se mezclaban en listados, informes, tablero y facturación del locador, y se podía cambiar el ambiente con intentos sin resolver (N7)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N7).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2308, CP-2320, CP-2321, CP-2333.
- **Severidad:** alta.
- **Causa raíz:** las consultas no filtraban por ambiente.
- **Corrección:** filtro de ambiente en listados, informes, tablero y facturación del locador; el conciliador recorre todos los ambientes; `emit` verifica el ambiente esperado; el cambio de ambiente se rechaza con intentos sin resolver.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-406 — El ticket de acceso de WSAA vivía solo en memoria (N8)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N8).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2322.
- **Severidad:** alta.
- **Causa raíz:** el ticket solo estaba en memoria de cada proceso.
- **Corrección:** ticket cifrado en la base por inmobiliaria, servicio y ambiente.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-407 — La migración rellenaba el ambiente sin documentar sus límites, no tenía reversión y los comprobantes externos llevaban un receptor inventado (N11)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N11).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** verificaciones 33 y 34 del ensayo.
- **Severidad:** media.
- **Causa raíz:** relleno sin criterio documentado y receptor obligatorio.
- **Corrección:** criterio y límites del relleno, marca «anterior al cambio» en los libros, SQL de reversión probado y receptor anulable para el origen externo (`docs/despliegue.md`).
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-408 — La nota parcial de la web se rechazaba en el servidor, el esquema lanzaba con texto no numérico y aceptaba bases negativas, alícuotas repetidas y `cbtesAsoc` en una factura; en la factura B los renglones no sumaban el total y el Libro redondeaba por separado (N12, N13, N14)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N12, N13 y N14).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** CP-2310, CP-2311, CP-2350, CP-2351.
- **Severidad:** media.
- **Causa raíz:** redondeos distintos en la web y el servidor, validación incompleta y totales del PDF con otra base.
- **Corrección:** función de reparto compartida, esquema endurecido, precios finales en la factura B con período y vencimiento, redondeo por fila y reintento de la versión del libro.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-409 — La documentación afirmaba que un comprobante «no puede perderse» y marcaba en verde casos sin CI; la emisión real no tenía candado (N15)

- **Requisito afectado:** facturación electrónica (tercera revisión del pedido de incorporación, hallazgos N15).
- **Origen:** la segunda revisión independiente de la rama.
- **Casos que lo detectan:** esta lista y CP-2320.
- **Severidad:** media.
- **Causa raíz:** documentación sin respaldo ejecutado y sin candado para la emisión real.
- **Corrección:** la ADR y el manual describen garantías reales y casos con acción de un administrador, los estados de calidad dicen qué se ejecutó, `ARCA_PRODUCTION_ENABLED` bloquea producción y `docs/homologacion-arca.md` lista lo pendiente.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-440 — Un intento simulado sin resolver trababa el paso a homologación y a producción, y el candado de producción solo controlaba escrituras (M1, M4)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2522, CP-2524.
- **Severidad:** alta.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-441 — Un intento propio podía registrarse como externo por una ventana de cien intentos, y la misma clave con otro importe devolvía el comprobante anterior (M2, M3)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2523, CP-2525.
- **Severidad:** alta.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-442 — Los comprobantes externos se imprimían y acreditaban como propios y contaban en el panel (M5, B12)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2526, CP-2565.
- **Severidad:** media.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-443 — Un autorizado sin guardar frenaba la serie sin salida y avisaba cada cinco minutos; una fecha anterior a la última dejaba la serie esperando (D1, M6)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2527, CP-2528.
- **Severidad:** alta.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-444 — La sincronización no tomaba el candado de la serie, no guardaba las alícuotas y recorría todo en un pedido (M7)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2529, CP-2543.
- **Severidad:** media.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-445 — La última nota parcial a veces no entraba por el tope de una alícuota, y la factura B no informaba el IVA contenido (M9, M10)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2521, CP-2531, CP-2566.
- **Severidad:** media.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-446 — Un 602 con otros errores, DOCTYPE y entidades, y un aprobado con errores adjuntos se interpretaban como «no existe» o rechazo (B5, B6, B7)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2520.
- **Severidad:** media.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-447 — El arrendamiento lo liberaba quien no lo tenía, el CAE no se condicionaba al número, los errores previos al envío dejaban el intento indeterminado y el margen podía ser 0 (B8, B9, B10, B11)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2532, CP-2533.
- **Severidad:** media.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-448 — La web cambiaba la clave sin avisar tras un resultado desconocido (B13)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2564.
- **Severidad:** baja.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-449 — Las carreras del intento solo se probaban con Promise.all en memoria y la reversión dejaba externos como propios (pruebas y reversión)

- **Requisito afectado:** facturación electrónica (cuarta revisión del pedido de incorporación).
- **Origen:** la tercera revisión independiente de la rama.
- **Casos que lo detectan:** CP-2540 a CP-2543.
- **Severidad:** media.
- **Corrección:** ver ADR-0022 (puntos 9, 12, 13 y 14) y `docs/despliegue.md`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía. Las cuatro carreras tienen su control negativo (la prueba falla si se quita la condición o el candado que la protege).

## DEF-470 — El tope de la nota de crédito sumaba una tolerancia de un centavo por nota y permitía acreditar de más una alícuota compensándola con otra

- **Requisito afectado:** facturación electrónica (quinta revisión del pedido de incorporación).
- **Origen:** la cuarta revisión independiente de la rama.
- **Casos que lo detectan:** CP-2567, CP-2568.
- **Severidad:** alta.
- **Corrección:** ver ADR-0022 (puntos 11, 15 y 16).
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-471 — Una llamada a ARCA o a WSAA sin respuesta, o un candado de la base, podían dejar una serie esperando sin plazo total

- **Requisito afectado:** facturación electrónica (quinta revisión del pedido de incorporación).
- **Origen:** la cuarta revisión independiente de la rama.
- **Casos que lo detectan:** CP-2641.
- **Severidad:** alta.
- **Corrección:** ver ADR-0022 (puntos 11, 15 y 16).
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-472 — La fecha del comprobante no consideraba los comprobantes autorizados sin guardar

- **Requisito afectado:** facturación electrónica (quinta revisión del pedido de incorporación).
- **Origen:** la cuarta revisión independiente de la rama.
- **Casos que lo detectan:** CP-2640.
- **Severidad:** baja.
- **Corrección:** ver ADR-0022 (puntos 11, 15 y 16).
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-473 — La carrera de dos pedidos de la misma serie no se probaba por HTTP con la cola en memoria activa

- **Requisito afectado:** facturación electrónica (quinta revisión del pedido de incorporación).
- **Origen:** la cuarta revisión independiente de la rama.
- **Casos que lo detectan:** CP-2644.
- **Severidad:** media.
- **Corrección:** ver ADR-0022 (puntos 11, 15 y 16).
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-474 — Las pruebas de carrera con barreras podían dejar pedidos colgados si una aserción fallaba antes de soltar la barrera

- **Requisito afectado:** facturación electrónica (quinta revisión del pedido de incorporación).
- **Origen:** la cuarta revisión independiente de la rama.
- **Casos que lo detectan:** CP-2540 a CP-2544.
- **Severidad:** baja.
- **Corrección:** ver ADR-0022 (puntos 11, 15 y 16).
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-495 — Reintentar con la misma clave más de 60 s después de un rechazo siempre fallaba

- **Requisito afectado:** facturación electrónica (integración con liquidaciones y cobros).
- **Origen:** la revisión del resultado integrado.
- **Casos que lo detectan:** CP-2770 y CP-2771.
- **Severidad:** alta.
- **Corrección:** la ventana de inicio y la vida de una emisión se medían desde `createdAt`, que no se renueva al reutilizar una fila liberada; ahora desde `reservedAt` (y desde `sentAt` cuando existe); ver ADR-0022.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-496 — Algunas facturas no se podían acreditar por completo, ni con «Anular»

- **Requisito afectado:** facturación electrónica (integración con liquidaciones y cobros).
- **Origen:** la revisión del resultado integrado.
- **Casos que lo detectan:** CP-2772 y CP-2781 (el tope acumulado también es por componente: neto, IVA, no gravado, exento y tributos).
- **Severidad:** media.
- **Corrección:** el reparto de las notas parciales y su verificación se formulan sobre el acumulado por alícuota; ver ADR-0022.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-497 — La sincronización se caía con intentos heredados y un heredado con CAE no tenía cómo registrarse

- **Requisito afectado:** facturación electrónica (integración con liquidaciones y cobros).
- **Origen:** la revisión del resultado integrado.
- **Casos que lo detectan:** CP-2773 y CP-2782 (un heredado sin CAE no se adueña del comprobante de otra emisión).
- **Severidad:** media.
- **Corrección:** los candidatos sin pedido se saltean y un heredado se registra por el camino protegido con lo que devuelve ARCA; ver ADR-0022.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-498 — La migración que retira las marcas frenaba la serie, descartaba en silencio y no se ensayaba

- **Requisito afectado:** facturación electrónica (integración con liquidaciones y cobros).
- **Origen:** la revisión del resultado integrado.
- **Casos que lo detectan:** CP-2774.
- **Severidad:** media.
- **Corrección:** el heredado bloquea solo su cobro, ninguna marca se pierde (auditoría y número conservado) y el ensayo 43 siembra una marca de cada resultado; ver ADR-0022.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-499 — Un comprobante simulado frenaba la anulación en un servidor real; el arranque esperaba la conciliación

- **Requisito afectado:** facturación electrónica (integración con liquidaciones y cobros).
- **Origen:** la revisión del resultado integrado.
- **Casos que lo detectan:** CP-2775, CP-2776 y CP-2783 (ninguna transacción de facturación o de anulación usa el cliente global).
- **Severidad:** media.
- **Corrección:** solo cuentan los comprobantes del ambiente actual; la conciliación al arrancar se lanza sin esperar y protegida; ver ADR-0022.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.
## DEF-300 — La ficha del contrato lee los ajustes con campos que la API no devuelve: historial vacío, «Aplicar ajuste» que no aparece y fechas en blanco

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-1970, CP-1985, CP-1989.
- **Severidad:** alta.
- **Pasos para reproducir:** Contrato activo con un ajuste calculado o aplicado; mirar la pestaña Ajustes, la línea de tiempo y la cabecera.
- **Resultado esperado:** El historial lista los ajustes con su fecha y variación, un ajuste calculado se aplica desde la ficha y se ve su detalle de cálculo.
- **Resultado obtenido:** El historial salía siempre vacío, no había forma de aplicar un ajuste calculado y las fechas y variaciones quedaban en blanco.
- **Causa raíz:** La web modelaba las filas con `status`, `scheduledDate`, `adjustmentType` y `percentageChange`; la API devuelve `appliedAt`, `adjustmentDate`, `indexType`, `percentage` y, en el cronograma, `nextAdjustmentDate`. Las pruebas de pantalla fijaban la forma equivocada (los mismos nombres que leía el código), por eso nunca fallaron.
- **Corrección:** Los tipos salen de `ContractAdjustmentViewSchema` y `AdjustmentScheduleViewSchema` de `@realfy/shared`; la pestaña y la línea de tiempo leen esos campos, muestran el detalle del cálculo, aplican con confirmación y la ficha se refresca sin desmontarse. El e2e valida la respuesta real contra los mismos esquemas.
- **Prueba de regresión:** CP-1970, CP-1985, CP-1989.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-1970, CP-1985, CP-1989) y quedan en verde el 29 nov.

## DEF-301 — Un contrato no se puede corregir después de creado, ni siquiera en Borrador

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-1971 a CP-1979, CP-1997 a CP-2007.
- **Severidad:** alta.
- **Pasos para reproducir:** Crear un borrador con una fecha, un importe, un inquilino o una garantía equivocados, o uno que al activar devuelve `OVERLAPPING_CONTRACT` o `MISSING_INQUILINO`.
- **Resultado esperado:** El borrador se corrige entero desde la ficha y cada motivo de una activación fallida lleva a corregirlo.
- **Resultado obtenido:** Solo quedaba descartar el borrador y empezar de cero.
- **Causa raíz:** La web solo llamaba a `PATCH /contracts/:id` para archivar; inquilino, garantes y garantías solo se cargaban en el alta y una activación fallida (superposición, falta de inquilino) solo dejaba descartar. No existía pantalla de edición ni rutas para sumar o quitar inquilino, garantes y garantías; `PATCH` no admitía propiedad, tipo ni inicio.
- **Corrección:** Pantalla `Editar` (`/contracts/:id/edit`); `PATCH` admite propiedad, tipo, inicio, alquiler y moneda solo en Borrador (409 `CONTRACT_NOT_DRAFT` en curso) y mantiene a la par el primer período, las reglas, los locadores, la cuota inicial del depósito y el cronograma; rutas `persons` y `guarantees` con `@Roles`, auditoría y clasificación de los `DELETE`. En curso se corrigen notas, fin pactado, ajuste, garantes y garantías (se cancelan, no se borran); el inquilino cambia con una renovación. Cada motivo de la activación fallida lleva con «Corregir» a su sección.
- **Prueba de regresión:** CP-1971 a CP-1979, CP-1997 a CP-2007.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-1971 a CP-1979, CP-1997 a CP-2007) y quedan en verde el 29 nov.

## DEF-302 — Asistente de alta: la propiedad queda «seleccionada» al volver a escribir, respuestas fuera de orden, un error de red se lee como «sin resultados», tope de cinco y se pierde lo cargado al salir

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-1990 a CP-1994.
- **Severidad:** media.
- **Pasos para reproducir:** Elegir una propiedad, escribir otra cosa y avanzar; cortar la red al buscar; salir a cargar una persona y volver.
- **Resultado esperado:** La selección se fija hasta cambiarla, una respuesta tardía no pisa a la actual, un error se avisa y lo cargado se conserva.
- **Resultado obtenido:** Avanzaba con la propiedad anterior, mostraba «No hay resultados» ante una falla y no avisaba que había más de cinco o de ocho resultados.
- **Causa raíz:** La búsqueda del asistente no limpiaba la selección al editar el texto, no guardaba el orden de las respuestas y su `catch` dejaba la lista vacía; el estado vivía solo en el componente. Búsqueda propia sin guarda de pedido ni estado de error; sin persistencia del borrador.
- **Corrección:** El asistente usa `PropertyPicker` y `PersonPicker` (ahora sobre un selector común con guarda de orden, aviso de error y de «hay más»), guarda lo cargado en la sesión del navegador y lo recupera con «Empezar de cero».
- **Prueba de regresión:** CP-1990 a CP-1994.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-1990 a CP-1994) y quedan en verde el 29 nov.

## DEF-303 — Asistente: la venta deja seguir sin partes y el alta devuelve un 400 genérico; garantías sin tipo se descartan en silencio e importes con tres decimales fallan sin explicación

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-1995, CP-1996.
- **Severidad:** media.
- **Pasos para reproducir:** Crear una venta sin partes; cargar una garantía con importe y sin tipo; escribir 12,345.
- **Resultado esperado:** Cada problema se marca antes de enviar y los importes viajan como texto decimal.
- **Resultado obtenido:** 400 genérico, garantías perdidas sin aviso y la moneda de la garantía siempre la del alquiler.
- **Causa raíz:** La web no exigía personas en una venta pero el esquema pide al menos una; descartaba las garantías sin tipo, mandaba importes como números y no tenía moneda de la garantía. Validación del asistente desalineada de `CreateContractSchema` y conversión a `Number`.
- **Corrección:** La venta pide al menos una persona con un mensaje claro (qué es un contrato de venta queda como decisión de producto), la garantía lleva su moneda y se marca si le falta el tipo o el importe, y los importes viajan como texto. UVA se ofrece al crear, como en la renovación, porque el motor ya la calcula.
- **Prueba de regresión:** CP-1995, CP-1996.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-1995, CP-1996) y quedan en verde el 29 nov.

## DEF-304 — Pestaña Ajustes: error «prohibido» para Ventas y un contrato no activo se muestra como «sin configuración de ajuste»

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-1986 a CP-1988.
- **Severidad:** media.
- **Pasos para reproducir:** Abrir Ajustes con rol Ventas, o con un contrato en Borrador.
- **Resultado esperado:** La vista previa se pide solo a quien puede y con el contrato activo; un error se avisa con reintento.
- **Resultado obtenido:** Un 403 mostrado como error y un aviso falso sobre la configuración.
- **Causa raíz:** La pestaña pedía la vista previa (solo Admin y Gerente) al abrirse para cualquier rol y estado, y trataba como «sin configuración» cualquier 404 o 422. Llamada incondicional a una ruta restringida.
- **Corrección:** La vista previa solo la pide Admin o Gerente con el contrato activo; los demás casos tienen su texto y un error real ofrece reintentar.
- **Prueba de regresión:** CP-1986 a CP-1988.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-1986 a CP-1988) y quedan en verde el 29 nov.

## DEF-305 — El reporte programado «Estado de cuenta del locador» nunca se envía, los fallos son invisibles y el cronograma avanza aunque el correo falle

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-1982 a CP-1984, CP-2023 a CP-2026.
- **Severidad:** alta.
- **Pasos para reproducir:** Programar un estado de cuenta; esperar la corrida de las 09:00; con el correo apagado, mirar la lista.
- **Resultado esperado:** La programación pide el locador, un envío que no salió queda registrado con su motivo y no avanza.
- **Resultado obtenido:** Nada llegaba y nadie lo veía.
- **Causa raíz:** La web no mandaba `filters` (el estado de cuenta exige `ownerId`), el envío fallaba en cada corrida sin avisar, y con el correo caído igual se avanzaba `nextRunAt`; la lista tragaba los errores. Programación sin parámetros por tipo; el programador no registraba el resultado.
- **Corrección:** Las programaciones piden y validan los filtros de cada tipo (`REPORT_FILTERS_INVALID`); el envío guarda `lastAttemptAt`, `lastStatus` y `lastError` (migración), no avanza si no llegó a nadie, marca parcial si llegó a algunos, y la lista los muestra con el motivo; los errores de carga y de guardado se muestran tal cual.
- **Prueba de regresión:** CP-1982 a CP-1984, CP-2023 a CP-2026.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-1982 a CP-1984, CP-2023 a CP-2026) y quedan en verde el 29 nov.

## DEF-306 — Los reportes suman importes de monedas distintas y los rotulan todos con «$»

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2011.
- **Severidad:** alta.
- **Pasos para reproducir:** Generar flujo de caja, rentabilidad, comisiones o estado de cuenta con contratos en pesos y en dólares.
- **Resultado esperado:** Un renglón y un total por moneda, con su símbolo.
- **Resultado obtenido:** Una sola cifra que mezclaba pesos y dólares.
- **Causa raíz:** Los métodos del servicio de reportes no agrupaban por moneda y la web anteponía `$` a toda columna de dinero. Falta de la dimensión moneda en las consultas, el Excel, el PDF y la pantalla.
- **Corrección:** Cada fila lleva `moneda`, `totals` es una lista por moneda, los gráficos son uno por moneda y el Excel y el PDF llevan un total por moneda.
- **Prueba de regresión:** CP-2011.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2011) y quedan en verde el 29 nov.

## DEF-307 — Selectores con tope fijo de cien dejan locadores, propiedades y contratos inalcanzables en los reportes

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2012, CP-1489.
- **Severidad:** media.
- **Pasos para reproducir:** Una inmobiliaria con más de cien locadores: el estado de cuenta de los más antiguos no se podía emitir.
- **Resultado esperado:** Búsqueda en el servidor, sin tope.
- **Resultado obtenido:** Opciones faltantes sin aviso.
- **Causa raíz:** Los filtros de los reportes cargaban `limit=100` de personas, propiedades y contratos. Listas completas cargadas de una vez.
- **Corrección:** Los reportes usan `PersonPicker`, `PropertyPicker` y un `ContractPicker` nuevo con búsqueda en el servidor (incluidos los dados de baja).
- **Prueba de regresión:** CP-2012, CP-1489.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2012, CP-1489) y quedan en verde el 29 nov.

## DEF-308 — El resumen de cierre puede decir «contrato abierto» tras rescindir por una caché de cinco minutos

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-1980.
- **Severidad:** media.
- **Pasos para reproducir:** Abrir la ficha de un contrato activo, rescindirlo y volver a mirar el resumen antes de que termine la redacción.
- **Resultado esperado:** Tras rescindir, la lectura ve el contrato cerrado.
- **Resultado obtenido:** «Contrato abierto» hasta cinco minutos después.
- **Causa raíz:** El servicio cacheaba cualquier lectura cinco minutos y solo la regeneración la invalidaba, en segundo plano. Caché de lo transitorio (contrato abierto o sin resumen) y sin invalidación al cambiar el estado.
- **Corrección:** Solo se cachea lo definitivo (cerrado y con resumen); rescindir descarta la caché antes de responder y un fallo de la generación también.
- **Prueba de regresión:** CP-1980.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-1980) y quedan en verde el 29 nov.

## DEF-309 — La ficha del contrato muestra un error de carga como «error» sin reintento y se vacía por completo tras cada acción

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2004, CP-2008, CP-2009.
- **Severidad:** media.
- **Pasos para reproducir:** Cortar la red al abrir la ficha; activar, calcular o aplicar un ajuste.
- **Resultado esperado:** El error se distingue de «no existe», tiene reintento y la ficha se refresca sin desmontarse.
- **Resultado obtenido:** Aviso sin reintento y la ficha parpadeaba, perdiendo diálogos y posición.
- **Causa raíz:** Cualquier fallo de la lectura dejaba el contrato en `null` y cada acción desmontaba la ficha con un indicador de carga. Un único estado `loading` y un `catch` que descartaba el error.
- **Corrección:** Solo el 404 dice que no existe; los demás errores se avisan con reintento y, si ya había ficha, se conserva. Solo la primera carga muestra el indicador.
- **Prueba de regresión:** CP-2004, CP-2008, CP-2009.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2004, CP-2008, CP-2009) y quedan en verde el 29 nov.

## DEF-310 — Notificaciones: tope de cincuenta, contador parcial, campana sin contador y varios tipos sin enlace

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2016 a CP-2018, CP-2027.
- **Severidad:** media.
- **Pasos para reproducir:** Tener más de cincuenta avisos; mirar la campana; abrir un aviso de interesado, cobranza, consulta o servicio.
- **Resultado esperado:** Paginación, contador del servidor en la campana y un enlace por tipo emitido.
- **Resultado obtenido:** Los avisos más viejos eran inalcanzables y varios no llevaban a ninguna parte.
- **Causa raíz:** La pantalla pedía `limit=50` sin paginar y contaba lo cargado; `unread-count` no lo usaba nadie; el mapa de entidades solo conocía cinco tipos. Sin paginación ni contador compartido; mapa incompleto.
- **Corrección:** Lista paginada con «Ver más avisos», filtro `isRead` en el servidor, contador en la campana (`GET /notifications/unread-count`) y enlaces para liquidación (su ficha), interesado, caso de cobranza, bandeja y mensajería; el aviso de un servicio por vencer lleva a su propiedad.
- **Prueba de regresión:** CP-2016 a CP-2018, CP-2027.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2016 a CP-2018, CP-2027) y quedan en verde el 29 nov.

## DEF-311 — Panel: los números no coinciden con la pantalla a la que enlazan y las agendas cuentan hasta cinco

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2019, CP-2020, CP-2035.
- **Severidad:** media.
- **Pasos para reproducir:** Tener más de cinco contratos por vencer, liquidaciones por cobrar o tickets abiertos; seguir cada enlace.
- **Resultado esperado:** Cada indicador usa la definición de su pantalla y el enlace lleva el filtro.
- **Resultado obtenido:** El número del panel y el total del listado no coincidían.
- **Causa raíz:** Los tickets abiertos del panel excluían propiedades dadas de baja y estados que la lista sí mostraba, la ocupación incluía propiedades de solo venta, la agenda traía cinco filas y se contaba esa cantidad, y los enlaces iban sin filtro. Definiciones distintas en dos módulos y falta de filtros por dirección.
- **Corrección:** `/tickets?open=true` define «abierto» para el panel y la lista, `agenda.totals` trae los totales reales, la ocupación se mide sobre la cartera de alquiler, el listado de contratos filtra por fin efectivo, el de liquidaciones admite varios estados y el de tickets y el de liquidaciones leen el filtro de la dirección.
- **Prueba de regresión:** CP-2019, CP-2020, CP-2035.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2019, CP-2020, CP-2035) y quedan en verde el 29 nov.

## DEF-312 — Las descargas de reportes usan los filtros del formulario y no los del reporte que se ve; «Limpiar» deja el reporte anterior

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2013 a CP-2015.
- **Severidad:** media.
- **Pasos para reproducir:** Cambiar las fechas sin generar y descargar; restablecer en un estado de cuenta.
- **Resultado esperado:** El archivo es el del reporte que se ve y restablecer regenera o limpia.
- **Resultado obtenido:** Una tabla con un rango y un archivo con otro; descargas que respondían 400.
- **Causa raíz:** Excel y PDF se armaban con el estado de los filtros; restablecer los borraba pero dejaba el reporte en pantalla. Filtros compartidos entre lo mostrado y lo descargable.
- **Corrección:** Las descargas usan los filtros del último reporte generado (en el idioma de la interfaz), la pantalla avisa que los filtros cambiaron y restablecer regenera o saca el reporte.
- **Prueba de regresión:** CP-2013 a CP-2015.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2013 a CP-2015) y quedan en verde el 29 nov.

## DEF-313 — El aviso de error de la comisión del contrato aparece en cada contrato sin comisión

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2010.
- **Severidad:** media.
- **Pasos para reproducir:** Abrir la ficha de un contrato sin comisión cargada.
- **Resultado esperado:** Se ofrece cargarla, sin aviso.
- **Resultado obtenido:** El cliente lanzaba un error de sintaxis y la web mostraba «no se pudo cargar».
- **Causa raíz:** `GET /contracts/:id/commission` responde 200 sin cuerpo cuando no hay comisión y el cliente de la API lo leía como JSON. El cliente asumía siempre un cuerpo JSON.
- **Corrección:** Una respuesta 200 vacía se lee como «no hay» (`null`); un cuerpo que no es JSON sigue siendo un error.
- **Prueba de regresión:** CP-2010.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2010) y quedan en verde el 29 nov.

## DEF-314 — La fecha de hoy de las reglas del contrato se calcula en UTC: de 21:00 a 24:00 propone el día siguiente

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2028.
- **Severidad:** baja.
- **Pasos para reproducir:** Cargar una regla «desde hoy» de noche.
- **Resultado esperado:** La fecha propuesta es el día de Buenos Aires.
- **Resultado obtenido:** Regía desde mañana.
- **Causa raíz:** `new Date().toISOString().slice(0, 10)` en las reglas de cargos, punitorios, locador que cobra directo y poderes del editor de locadores. Fecha UTC en lugar del calendario de la inmobiliaria.
- **Corrección:** Un solo `todayIso()` con el calendario de Buenos Aires, usado también por los reportes y los enlaces del panel.
- **Prueba de regresión:** CP-2028.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2028) y quedan en verde el 29 nov.

## DEF-315 — Etiquetas de gráficos, reportes y descargas en castellano en la interfaz en inglés

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2013, CP-2022.
- **Severidad:** baja.
- **Pasos para reproducir:** Usar la interfaz en inglés.
- **Resultado esperado:** Meses, encabezados y títulos en el idioma de la interfaz.
- **Resultado obtenido:** Mezcla de idiomas.
- **Causa raíz:** Los meses del gráfico del panel venían de la API en castellano, el Excel y el PDF salían con encabezados fijos y el prefijo del eje se recortaba con una expresión solo castellana. Textos de presentación fijados en el servidor.
- **Corrección:** El panel escribe el mes desde `period`, los reportes mandan `mesKey` y las descargas aceptan `lang`, con encabezados y títulos en inglés; el eje del gráfico ya no recorta prefijos.
- **Prueba de regresión:** CP-2013, CP-2022.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2013, CP-2022) y quedan en verde el 29 nov.

## DEF-316 — El panel enlaza a pantallas prohibidas para el rol

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2021.
- **Severidad:** baja.
- **Pasos para reproducir:** Entrar al panel con Ventas, Soporte o Lectura.
- **Resultado esperado:** El indicador se ve sin enlace.
- **Resultado obtenido:** El usuario aterrizaba en «sin acceso».
- **Causa raíz:** «Saldo vencido» enlazaba a morosidad (Admin y Gerente) para todos los roles. Enlaces fijos sin considerar el permiso.
- **Corrección:** El enlace de morosidad solo se ofrece con `delinquency.view`.
- **Prueba de regresión:** CP-2021.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2021) y quedan en verde el 29 nov.

## DEF-317 — Los acuerdos del contrato (convenios) no tienen pantalla: no se pueden cargar, corregir ni quitar

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2030 a CP-2034.
- **Severidad:** media.
- **Pasos para reproducir:** Intentar registrar una rebaja o un cambio de reglas desde la ficha.
- **Resultado esperado:** Admin y Gerente cargan, corrigen y quitan convenios desde las reglas del contrato.
- **Resultado obtenido:** La acción solo existía por la API.
- **Causa raíz:** La sección decía que los acuerdos se cargaban desde otra pantalla que no existe; solo existía la API. Falta de interfaz sobre `POST`, `PATCH` y `DELETE` de convenios.
- **Corrección:** Diálogo para cargar un convenio (con solo lo que cambia) y para corregir su fin, documento y notas, y quitar con confirmación; los rechazos de la API (por ejemplo, una versión posterior que depende de él) se muestran.
- **Prueba de regresión:** CP-2030 a CP-2034.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2030 a CP-2034) y quedan en verde el 29 nov.

## DEF-318 — La carga masiva de índices no es todo o nada aunque la pantalla lo promete

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione.
- **Origen:** revisión funcional de las pantallas de contratos, reportes, panel, vencimientos y avisos.
- **Caso que lo detecta:** CP-2029.
- **Severidad:** baja.
- **Pasos para reproducir:** Pegar varias líneas donde una es un estimado sobre un valor oficial.
- **Resultado esperado:** No se guarda ninguna.
- **Resultado obtenido:** Quedaban guardadas las anteriores a la que falló.
- **Causa raíz:** `createBulk` guardaba renglón por renglón sin transacción. Escrituras independientes.
- **Corrección:** La carga corre en una sola transacción (también la auditoría del reemplazo de un estimado).
- **Prueba de regresión:** CP-2029.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo la pantalla y la API; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2029) y quedan en verde el 29 nov.

## DEF-319 — La edición de un contrato corre sin bloqueo: dos ediciones, o una edición y la activación a la vez, dejan piezas desincronizadas

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2039, CP-2040.
- **Severidad:** alta.
- **Resultado obtenido:** Dos PATCH a la vez, o un PATCH con la activación, leían el mismo estado y escribían por separado: contrato, período, reglas, cronograma y propiedad ocupada podían quedar de a pares distintos.
- **Causa raíz:** La lectura del estado y todo lo derivado iban en pasos separados, fuera de una transacción con bloqueo de la fila.
- **Corrección:** El PATCH, la activación, la rescisión y las partes y locadores bloquean la fila del contrato (`SELECT … FOR UPDATE`) dentro de una transacción; el cronograma, el seguimiento y las piezas derivadas se recalculan en esa misma transacción.
- **Prueba de regresión:** CP-2039, CP-2040.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2039, CP-2040) y quedan en verde el 29 nov.

## DEF-320 — Un contrato Rescindido o Archivado se podía editar y se le rehacía el cronograma

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2041, CP-2064.
- **Severidad:** media.
- **Resultado obtenido:** Cualquier PATCH sobre un contrato cerrado cambiaba fechas, alquiler o reglas y volvía a armar su cronograma de ajustes.
- **Causa raíz:** La lista de campos editables dependía de «borrador sí, el resto no» y no distinguía los estados cerrados.
- **Corrección:** Una tabla explícita de campos editables por estado (con una prueba que exige clasificar cada campo del esquema); un contrato cerrado solo acepta notas y estado, con 409 `CONTRACT_CLOSED`, y nunca se rehace su cronograma.
- **Prueba de regresión:** CP-2041, CP-2064.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2041, CP-2064) y quedan en verde el 29 nov.

## DEF-321 — El fin pactado de un contrato en curso se podía adelantar por debajo de lo ya liquidado

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2042, CP-2043.
- **Severidad:** media.
- **Resultado obtenido:** Acortar el fin de un contrato activo dejaba períodos liquidados o ajustes calculados fuera del plazo y un seguimiento de renovación en la fecha vieja.
- **Causa raíz:** La edición del fin no tenía piso.
- **Corrección:** El fin no baja de hoy, del último período liquidado ni del último ajuste (409 `END_DATE_TOO_EARLY`, que indica rescindir); los ajustes calculados fuera del plazo se quitan y el seguimiento de renovación abierto se mueve a la fecha nueva.
- **Prueba de regresión:** CP-2042, CP-2043.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2042, CP-2043) y quedan en verde el 29 nov.

## DEF-322 — Cambiar la propiedad, la moneda o el inicio de un borrador dejaba piezas derivadas inconsistentes

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2036, CP-2037, CP-2038, CP-2051.
- **Severidad:** media.
- **Resultado obtenido:** Quedaban reglas de cargos de servicios de otra propiedad, depósito y comisión en la moneda vieja, cuotas del depósito con las fechas viejas, una versión de reglas con el mismo inicio y locadores que no eran titulares de la propiedad nueva.
- **Causa raíz:** La edición del borrador actualizaba el contrato, el período y la versión inicial, pero no las piezas que se crearon junto con él.
- **Corrección:** El cambio de propiedad con reglas de cargos da 409; la moneda se lleva al depósito, su regla de devolución y la comisión; el inicio mueve las cuotas derivadas y da 409 si choca con otra versión; propiedad y moneda no cambian con honorarios, cuotas cobradas o cargos; un locador que no es titular de la propiedad impide activar.
- **Prueba de regresión:** CP-2036, CP-2037, CP-2038, CP-2051.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2036, CP-2037, CP-2038, CP-2051) y quedan en verde el 29 nov.

## DEF-323 — La modalidad de ajuste de un contrato en curso cambiaba por PATCH, sin convenio, y el porcentaje obligatorio solo lo exigía la pantalla

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2046, CP-2047, CP-2005.
- **Severidad:** media.
- **Resultado obtenido:** Con el contrato en curso se podía cambiar el índice o la periodicidad sin dejar historia de reglas; porcentaje fijo o personalizado sin porcentaje solo lo frenaba el formulario.
- **Causa raíz:** La corrección de la modalidad se había permitido en contratos en curso y la validación estaba solo en la web.
- **Corrección:** En un contrato en curso la modalidad se cambia con un convenio (la pantalla de edición enlaza a cargarlo); el servidor exige el porcentaje para porcentaje fijo y personalizado.
- **Prueba de regresión:** CP-2046, CP-2047, CP-2005.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2046, CP-2047, CP-2005) y quedan en verde el 29 nov.

## DEF-324 — La edición del contrato no dejaba el antes y el después en la auditoría

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2044.
- **Severidad:** baja.
- **Resultado obtenido:** La auditoría guardaba que hubo una edición, pero no qué valores cambiaron.
- **Causa raíz:** El PATCH no registraba el estado anterior.
- **Corrección:** Cada edición deja una fila con el antes y el después de los campos que cambiaron y qué piezas derivadas tocó.
- **Prueba de regresión:** CP-2044.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2044) y quedan en verde el 29 nov.

## DEF-325 — La importación por lotes cambiaba alquiler, moneda, propiedad o inquilinos de contratos en curso

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2062.
- **Severidad:** media.
- **Resultado obtenido:** Volver a cargar una planilla con otro alquiler o inquilino modificaba un contrato ya activo y movía liquidaciones emitidas.
- **Causa raíz:** El importador actualizaba cualquier campo distinto sin mirar el estado del contrato.
- **Corrección:** Un contrato que ya no es borrador rechaza esos cambios como error de esa fila (`CONTRACT_NOT_DRAFT`): van por ajuste, convenio, prórroga o renovación.
- **Prueba de regresión:** CP-2062.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2062) y quedan en verde el 29 nov.

## DEF-326 — Los envíos programados con el envío frenado por el ambiente se reintentaban a diario, guardaban correos en el error y el alta no validaba al locador

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2054, CP-2055.
- **Severidad:** media.
- **Resultado obtenido:** Con `MESSAGING_MODE` apagado cada corrida generaba el archivo para nada y el envío quedaba fallido todos los días; el motivo guardado incluía direcciones de correo y mensajes crudos; editar desde la web borraba los filtros puestos por la API; un locador dado de baja no se detectaba.
- **Causa raíz:** El envío se intentaba siempre y la falta de envío se trataba como un fallo.
- **Corrección:** Estado «retenido»: se comprueba el modo antes de generar, no se arma el archivo y el cronograma avanza; el motivo es un código con un dato corto sin direcciones; el locador tiene que estar activo y figurar como propietario; la edición conserva los filtros ocultos.
- **Prueba de regresión:** CP-2054, CP-2055.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2054, CP-2055) y quedan en verde el 29 nov.

## DEF-327 — «Facturado» se sumaba en la moneda del pago y el panel sumaba monedas distintas

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2052, CP-2059, CP-2063.
- **Severidad:** media.
- **Resultado obtenido:** «Facturado» de los reportes sumaba el total de cada comprobante en la moneda del pago, y el panel sumaba alquileres, cobranzas y deudas de pesos y dólares como si fueran la misma moneda.
- **Causa raíz:** Se agrupaba por la moneda del pago y no por la del comprobante, y el panel no separaba por moneda.
- **Corrección:** «Facturado» va a la moneda del comprobante; el panel muestra en pesos sus cifras y un bloque por cada otra moneda, y la agenda de cobranzas muestra la moneda de cada deuda.
- **Prueba de regresión:** CP-2052, CP-2059, CP-2063.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2052, CP-2059, CP-2063) y quedan en verde el 29 nov.

## DEF-328 — Un listado filtrado mostraba la respuesta tardía sin filtro, y «Cargar más» de avisos se salteaba avisos

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2053, CP-2056, CP-2057, CP-2058.
- **Severidad:** media.
- **Resultado obtenido:** En liquidaciones y tickets la respuesta sin filtro podía llegar después de la filtrada y pisarla, con el desplegable diciendo otra cosa; en avisos sin leer, marcar leídos durante la carga corría la página siguiente.
- **Causa raíz:** Las respuestas no se comparaban con la última petición hecha y los avisos se paginaban por número de página.
- **Corrección:** Cada listado descarta la respuesta de una petición que ya no es la última; los avisos se paginan por cursor (fecha e id del último visto).
- **Prueba de regresión:** CP-2053, CP-2056, CP-2057, CP-2058.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2053, CP-2056, CP-2057, CP-2058) y quedan en verde el 29 nov.

## DEF-329 — Detalles de la revisión: borrador del asistente, garante del período, tope de carga masiva y textos

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2048, CP-2049, CP-2050, CP-2060, CP-2061, CP-2065, CP-2066, CP-2067.
- **Severidad:** baja.
- **Resultado obtenido:** El borrador del asistente de contratos quedaba en el navegador sin usuario ni inmobiliaria y sobrevivía al cerrar sesión; quitar un garante no lo sacaba de los garantes del período; la carga masiva de índices no tenía tope; una garantía podía terminar antes de empezar; los avisos de ARCA y Libro IVA no tenían enlace; el selector de contratos mostraba el estado sin traducir; los selectores de reportes no marcaban a los eliminados; el PDF imprimía «NaN» en período y vencimiento; el gráfico en dólares decía «En pesos».
- **Causa raíz:** Cada uno por separado: claves sin usuario, falta de actualización de una copia derivada, falta de validación y textos fijos.
- **Corrección:** La clave del borrador lleva usuario e inmobiliaria y la salida de sesión la borra; el garante se saca del período; tope de 200 filas (API y pantalla); inicio ≤ fin en garantías; enlaces de ARCA y Libro IVA; estado traducido; marca «(eliminado)»; el PDF solo da formato de importe a números; el gráfico dice la moneda real.
- **Prueba de regresión:** CP-2048, CP-2049, CP-2050, CP-2060, CP-2061, CP-2065, CP-2066, CP-2067.
- **Evidencia (sin ejecución previa en rojo):** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida (CP-2048, CP-2049, CP-2050, CP-2060, CP-2061, CP-2065, CP-2066, CP-2067) y quedan en verde el 29 nov.

## DEF-410 — El PATCH del contrato cambiaba el estado y saltaba `terminate`: Ventas rescindía y Renovado se fijaba sin renovación

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2701, CP-2352.
- **Severidad:** alta.
- **Resultado obtenido:** Un PATCH a Rescindido no ponía el contrato inactivo ni salteaba el cronograma pendiente, y quedaba facturando y a la vista del portal; Ventas rescindía un contrato activo; Renovado se fijaba a mano.
- **Causa raíz:** El cambio de estado por PATCH era un atajo con el rol de edición y sin los efectos de la acción propia.
- **Corrección:** El PATCH solo acepta el paso a Archivado (deja el contrato inactivo, con fecha de cierre, sin cronograma pendiente y sin seguimientos abiertos); rescindir es solo `terminate` (gerencia), que además cierra los seguimientos abiertos; Renovado lo fija la renovación y Vencido no tiene cierre manual.
- **Prueba de regresión:** CP-2701, CP-2352.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-411 — La prórroga de palabra se cargaba por PATCH, sin los controles de su acción

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2353, CP-2354.
- **Severidad:** alta.
- **Resultado obtenido:** Ventas fijaba `actualEndDate` por PATCH: sin convenio, sin controlar la superposición (tampoco la de un vencido) y sin pasar por el piso de la fecha de fin.
- **Causa raíz:** `actualEndDate` estaba en la clase de campos editables en curso.
- **Corrección:** `actualEndDate` sale del PATCH (400 `USE_DEDICATED_ENDPOINT`); la prórroga va solo por `/oral-extension` (gerencia), que toma el bloqueo, revalida el estado, controla la superposición también para un vencido y rehace el cronograma en la misma transacción.
- **Prueba de regresión:** CP-2353, CP-2354.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-412 — El importador saltaba la tabla de campos por estado y la máquina de estados

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2370.
- **Severidad:** media.
- **Resultado obtenido:** Una recarga podía reabrir un contrato rescindido, cambiar la modalidad de ajuste de uno activo, reescribir los ajustes ya aplicados o cambiar el alquiler con cualquier entrada nueva del historial.
- **Causa raíz:** El importador escribía sus propios campos sin consultar el estado.
- **Corrección:** El importador aplica la misma tabla de campos por estado y la máquina de estados, toma el bloqueo del contrato y no reabre un cerrado; el alquiler solo cambia con una entrada nueva del historial posterior al último ajuste aplicado y al último período liquidado, sin tocar las anteriores.
- **Prueba de regresión:** CP-2370.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-413 — Convenios, prórroga, renovación, depósito, ajustes y locadores escribían sin bloqueo ni control de estado, con riesgo de interbloqueo

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2356 a CP-2359, CP-2702 a CP-2704 y CP-2363.
- **Severidad:** alta.
- **Resultado obtenido:** Una rescisión a la vez dejaba una prórroga grabada sobre un rescindido; un convenio en paralelo con un PATCH de reglas perdía su versión; el depósito y el PATCH de inicio escribían en orden inverso (interbloqueo); un contrato cerrado aceptaba locadores, convenios y depósito.
- **Causa raíz:** Solo el PATCH, la activación, la rescisión y las partes tomaban el bloqueo del contrato.
- **Corrección:** El bloqueo del contrato es el primer paso de toda transacción que lo escribe o escribe sus piezas (convenios, prórroga, renovación, depósito, cálculo y aplicación de ajustes, locadores, garantías, importador, ajuste masivo y corrección de provisorios), con el estado revalidado sobre la lectura bloqueada y un orden único (primero el contrato); un interbloqueo o un tiempo de espera se responde 409 `CONTRACT_BUSY`.
- **Prueba de regresión:** CP-2356 a CP-2359, CP-2702 a CP-2704 y CP-2363.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-414 — Acortar el fin dejaba liquidaciones en borrador, seguimientos de devolución y avisos de vencimiento sin acompañar

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2364, CP-2365, CP-2366, CP-2374.
- **Severidad:** media.
- **Resultado obtenido:** Una liquidación en borrador del mes posterior quedaba lista para emitir; un seguimiento pasado a devolución abría otro; el aviso de 30, 15 y 7 días no volvía a salir con el fin nuevo.
- **Causa raíz:** El piso no miraba los borradores, solo se movía el seguimiento de renovación y el aviso se deduplicaba por umbral.
- **Corrección:** 409 `CONTRACT_HAS_DRAFT_SETTLEMENTS` con la lista; se mueven los seguimientos abiertos de cualquier tipo; el aviso se deduplica por umbral y fecha de fin.
- **Prueba de regresión:** CP-2364, CP-2365, CP-2366, CP-2374.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-415 — Moneda, honorarios y reglas de cargos del borrador quedaban incoherentes

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2367, CP-2368, CP-2369.
- **Severidad:** media.
- **Resultado obtenido:** Un depósito en dólares pactado aparte se renombraba al cambiar la moneda del alquiler; los honorarios sobre el total del contrato no seguían al alquiler, al inicio ni al fin; las reglas de cargos no seguían al inicio.
- **Causa raíz:** La moneda se propagaba siempre y las demás piezas no se revisaban.
- **Corrección:** La moneda acompaña al depósito y a la comisión solo si coincidían con la anterior; con honorarios del contrato cargados no se cambian alquiler, inicio ni fin (409 `CONTRACT_HAS_MOVEMENTS`: no se recalculan solos); las reglas de cargos que arrancaban con el contrato siguen al inicio.
- **Prueba de regresión:** CP-2367, CP-2368, CP-2369.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-416 — El PATCH escribía todo lo recibido y la prueba de exhaustividad no exigía comprobador de cambio

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2064, CP-2700.
- **Severidad:** media.
- **Resultado obtenido:** Un campo nuevo clasificado como solo de borrador y sin comprobador no contaba como cambiado y se escribía en cualquier estado.
- **Causa raíz:** El servidor escribía `{ ...validated }` y el mapa de cambios era aparte de la clasificación.
- **Corrección:** Una sola tabla por campo con su clase, su comprobador y su dato a escribir; el servidor escribe solo los campos que cambiaron y que el estado permite, y la prueba exige la entrada de cada campo del esquema.
- **Prueba de regresión:** CP-2064, CP-2700.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-417 — Rentabilidad, flujo de caja, valor de la cartera, comisión fija e importes fiscales del panel sumaban monedas; los avisos mostraban respuestas tardías

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2371, CP-2372, CP-2373, CP-2376, CP-2063.
- **Severidad:** media.
- **Resultado obtenido:** `/dashboard/profitability` mostraba 800 USD más 500.000 ARS como un solo importe; el flujo de caja y los importes por emisor sumaban monedas; la comisión fija de un reporte se sumaba en la moneda del cobro; al cambiar de filtro en avisos una respuesta tardía pisaba la lista.
- **Causa raíz:** Se agrupaba por propiedad, período o emisor sin la moneda, y la pantalla de avisos no descartaba respuestas viejas.
- **Corrección:** Un renglón por propiedad y moneda, por período y moneda y por emisor y moneda; la comisión fija va a la moneda de la comisión; un gráfico por moneda en la pantalla; los avisos descartan la respuesta de una carga que ya no es la última.
- **Prueba de regresión:** CP-2371, CP-2372, CP-2373, CP-2376, CP-2063.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-418 — Envíos programados sin correo configurado se regeneraban a diario, y los viejos mostraban correos

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2375, CP-2355.
- **Severidad:** baja.
- **Resultado obtenido:** Sin correo configurado el envío fallaba y regeneraba el archivo cada día; el estado retenido se veía como error; las filas viejas mostraban direcciones; la referencia externa de un contrato en curso se podía cambiar y después el importador no lo encontraba.
- **Causa raíz:** Solo el modo del ambiente se trataba como retenido.
- **Corrección:** Sin correo configurado también queda retenido y avanza; color propio para retenido; la API oculta las direcciones de los motivos viejos; la referencia externa no se edita en un contrato en curso.
- **Prueba de regresión:** CP-2375, CP-2355.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-419 — Los casos de la primera corrección describían más de lo que sus pruebas fijaban y no había evidencia de corrida

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** segunda revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2039, CP-2040, CP-2042, CP-2068.
- **Severidad:** baja.
- **Resultado obtenido:** CP-2039 y CP-2040 pasaban sin el bloqueo; CP-2042 decía tres pisos y probaba uno; CP-2068 apuntaba a otro caso; todo figuraba verde sin haberse corrido tras la última edición.
- **Causa raíz:** El cruce de transacciones no se forzaba y los textos se escribieron antes que las pruebas.
- **Corrección:** Las pruebas de concurrencia retienen el `FOR UPDATE` desde otra conexión, lanzan los pedidos, comprueban que esperan y liberan; cada caso dice lo que su prueba comprueba y apunta a una prueba con su identificador; ningún estado figura verde sin una corrida posterior a la última edición.
- **Prueba de regresión:** CP-2039, CP-2040, CP-2042, CP-2068.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior; los casos nuevos fijan la conducta corregida y su resultado es el de la corrida posterior a la última edición (ver el estado de cada caso).

## DEF-450 — Con el plazo cumplido no había forma de registrar la entrega: el flujo de «fin real» que promete el manual no tenía camino

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** tercera revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2570 a CP-2572, CP-2588 a CP-2590.
- **Severidad:** media.
- **Resultado obtenido:** Con `actualEndDate` fuera del PATCH, el cierre normal de un contrato cuyo inquilino se fue solo podía hacerse rescindiendo (con la etiqueta equivocada y sin prorratear el último mes), una prórroga cargada por error no se podía corregir y cuatro pruebas fabricaban el fin real en la base.
- **Causa raíz:** La prórroga de palabra reemplazó al PATCH, pero nada reemplazó la carga del fin real a una fecha de entrega.
- **Corrección:** La acción «Registrar entrega» (gerencia, con bloqueo): la fecha queda como fin real, el contrato pasa a Vencido, inactivo y con fecha de cierre, se saltea el cronograma, se cierran los seguimientos como devueltos, se libera la propiedad y se pide el resumen; la generación sigue liquidando el último mes hasta la entrega. «Deshacer la prórroga» revierte el fin real y anula su convenio. Las pruebas usan la acción y el manual dice cuándo usar cada cierre.
- **Prueba de regresión:** CP-2570 a CP-2572, CP-2588 a CP-2590.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior (los cruces con barrera sí se corrieron sin el bloqueo y fallan); el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-451 — El PATCH del contrato nunca respondía `CONTRACT_BUSY`: el código que lo arma no se ejecutaba

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** tercera revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2573.
- **Severidad:** media.
- **Resultado obtenido:** Un interbloqueo o un tiempo de espera del bloqueo en el PATCH salía como 500, y el tiempo de la transacción tampoco se reconocía.
- **Causa raíz:** La conversión de la referencia externa relanzaba siempre el error antes de llegar a la de contención.
- **Corrección:** La contención se evalúa primero (también el tiempo de la transacción) y el tiempo máximo de espera es configurable para poder probarlo.
- **Prueba de regresión:** CP-2573.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior (los cruces con barrera sí se corrieron sin el bloqueo y fallan); el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-452 — El importador rescindía y vencía contratos por atajo, sin los efectos del cierre

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** tercera revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2574, CP-2575.
- **Severidad:** media.
- **Resultado obtenido:** Recargar un contrato Activo como Rescindido lo dejaba activo, con cronograma pendiente y sin resumen; un contrato histórico ya cerrado entraba activo.
- **Causa raíz:** La máquina de estados permitía la transición y el importador no aplicaba sus efectos.
- **Corrección:** Sobre un contrato existente el lote solo archiva; un contrato histórico cerrado se crea inactivo, con fecha de cierre, sin cronograma pendiente y sin ocupar la propiedad.
- **Prueba de regresión:** CP-2574, CP-2575.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior (los cruces con barrera sí se corrieron sin el bloqueo y fallan); el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-453 — Reglas de cargos, honorarios, cargos, comisión, liquidaciones y seguimientos escribían sin el bloqueo del contrato

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** tercera revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2579 a CP-2587.
- **Severidad:** media.
- **Resultado obtenido:** Una regla de cargos de la propiedad anterior, un honorario o un cargo podían entrar mientras un PATCH validaba lo contrario; una generación podía crear la liquidación posterior a una entrega.
- **Causa raíz:** El bloqueo solo lo tomaban el PATCH, la activación, la rescisión y las partes.
- **Corrección:** El bloqueo es el primer paso también en esos caminos, con el estado releído, y cada cruce tiene una prueba con barrera.
- **Prueba de regresión:** CP-2579 a CP-2587.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior (los cruces con barrera sí se corrieron sin el bloqueo y fallan); el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-454 — Aplicar un ajuste y corregir un provisorio no releían el estado después del bloqueo

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** tercera revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2577, CP-2578.
- **Severidad:** media.
- **Resultado obtenido:** Una rescisión que ganaba el bloqueo no impedía que el barrido aplicara el ajuste con la fila leída antes, y esos caminos usaban un tiempo de transacción menor que el del bloqueo.
- **Causa raíz:** Se tomaba el bloqueo pero se seguía con lo leído antes.
- **Corrección:** Después del bloqueo se relee el contrato y el cronograma (un contrato cerrado o un ajuste salteado no se aplican) y corren con el mismo envoltorio y tiempo que el resto.
- **Prueba de regresión:** CP-2577, CP-2578.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior (los cruces con barrera sí se corrieron sin el bloqueo y fallan); el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-455 — Un ajuste provisorio guardado se podía duplicar con una entrada oficial del lote

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** tercera revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2576.
- **Severidad:** baja.
- **Resultado obtenido:** La clave única incluye si es provisorio, así que una entrada del historial para un período con provisorio aplicado creaba un oficial con importes a elección.
- **Causa raíz:** Solo los ajustes oficiales contaban como guardados.
- **Corrección:** Todo ajuste guardado es inmutable para el importador.
- **Prueba de regresión:** CP-2576.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior (los cruces con barrera sí se corrieron sin el bloqueo y fallan); el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-456 — Detalles de la tercera revisión

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** tercera revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2587, CP-2005, CP-2068.
- **Severidad:** baja.
- **Resultado obtenido:** Mover el inicio de un borrador a un día donde el mismo servicio ya tenía regla daba 500; archivar un borrador pedía el resumen de cierre; la guía de casos apuntaba CP-2005 y CP-2068 al test del otro y el comentario de CP-2354 hablaba de un proceso que no existe.
- **Causa raíz:** Faltaban un control, un criterio y la corrección de textos.
- **Corrección:** 409 `CHARGE_RULE_EXISTS`; archivar un borrador no pide resumen; casos y comentarios corregidos.
- **Prueba de regresión:** CP-2587, CP-2005, CP-2068.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; no se corrió una prueba en rojo contra el código anterior (los cruces con barrera sí se corrieron sin el bloqueo y fallan); el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-475 — El prorrateo del último mes solo funcionaba si ese mes no tenía liquidación

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2662, CP-2663.
- **Severidad:** alta.
- **Resultado obtenido:** La entrega rechazaba (409) cualquier fecha anterior al fin del último período emitido (el caso habitual: se emite alrededor del 20 del mes anterior), no veía el borrador del propio mes de la entrega y una generación que había leído el contrato antes de la entrega creaba el mes entero.
- **Causa raíz:** El piso de la fecha era el fin del último período emitido, la consulta de borradores miraba solo los posteriores a la fecha y la generación no comparaba lo leído con lo que había tras el bloqueo.
- **Corrección:** La fecha real manda: el piso pasa a ser el comienzo del último período emitido; el borrador del mes de la entrega se recalcula en la misma transacción; el mes ya emitido por el mes completo no se toca y se informa (respuesta, pantalla y auditoría); la generación relee el fin real y el estado tras el bloqueo y rearma lo que armó.
- **Prueba de regresión:** CP-2662, CP-2663.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-476 — Una entrega cargada por error no se podía corregir

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2664.
- **Severidad:** alta.
- **Resultado obtenido:** No había forma de revertir la entrega, y el único atajo (una prórroga sobre el vencido) lo reactivaba con el cronograma de ajustes tomando como ancla los períodos que la entrega había salteado.
- **Causa raíz:** La entrega no guardaba lo que salteaba ni lo que cerraba.
- **Corrección:** «Deshacer la entrega» (gerencia, con bloqueo, auditada): la entrega guarda en su auditoría los ids del cronograma salteado y de los seguimientos cerrados y el estado anterior; deshacerla restaura todo, vuelve a ocupar la propiedad con control de superposición y rechaza si hay liquidaciones generadas después.
- **Prueba de regresión:** CP-2664.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-477 — El portal dejaba de mostrar el contrato y sus liquidaciones al cerrarse

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2661.
- **Severidad:** media.
- **Resultado obtenido:** El último mes prorrateado se genera después de la entrega y el inquilino no lo veía ni lo podía pagar desde el portal (tampoco lo impago anterior).
- **Causa raíz:** La visibilidad dependía solo de que el contrato estuviera activo.
- **Corrección:** El portal muestra los contratos no borrador que siguen activos o tienen liquidaciones sin pagar o emitidas en los últimos 60 días.
- **Prueba de regresión:** CP-2661.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-478 — Deshacer la prórroga de un contrato que ella había reactivado lo dejaba incoherente

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2665.
- **Severidad:** media.
- **Resultado obtenido:** Quedaba activo con el fin en el pasado, la propiedad ocupada, sin fecha de cierre y con el seguimiento cerrado como prorrogado: salía del radar de Vencimientos.
- **Causa raíz:** Deshacer solo devolvía el fin real y no la reactivación ni lo que la prórroga había cerrado.
- **Corrección:** La prórroga guarda en su auditoría si reactivó, el estado anterior y los seguimientos que cerró; deshacerla devuelve a Vencido con su fecha de cierre, libera la propiedad y reabre el seguimiento.
- **Prueba de regresión:** CP-2665.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-479 — Los Vencidos importados entraban cerrados y salían de Vencimientos

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2667, CP-2575.
- **Severidad:** media.
- **Resultado obtenido:** Un contrato Vencido heredado entraba inactivo y con fecha de cierre: no aparecía en Vencimientos ni en «Vencidos sin decisión», contra lo que dice el manual.
- **Causa raíz:** El importador trataba el Vencido como un estado cerrado más.
- **Corrección:** Un Vencido heredado entra sin decisión (activo, sin fecha de cierre) y también se entrega; Rescindido, Renovado y Archivado entran cerrados del todo.
- **Prueba de regresión:** CP-2667, CP-2575.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-480 — El egreso, el cargo de una reparación y el proceso de seguimientos escribían sin el bloqueo del contrato

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2668, CP-2669, CP-2670, CP-2671, CP-2672, CP-2676.
- **Severidad:** media.
- **Resultado obtenido:** El egreso marcaba el depósito y los cargos sin bloquear; la imputación de una reparación creaba el cargo en su propia transacción (una contención salía como 500) y el proceso de seguimientos podía abrir uno para un contrato que una entrega acababa de cerrar. Además cualquier P2028 se informaba como contrato ocupado.
- **Causa raíz:** Faltaba el bloqueo como primer paso y el envoltorio común, y el proceso de seguimientos no comprobaba que el contrato siguiera activo.
- **Corrección:** El egreso y la imputación toman el bloqueo primero y con el envoltorio común (409 `CONTRACT_BUSY`); el proceso relee tras el bloqueo y exige contrato activo y sin fecha de cierre; solo la contención real es `CONTRACT_BUSY`, los demás P2028 responden 503 `TRANSACTION_UNAVAILABLE`.
- **Prueba de regresión:** CP-2668, CP-2669, CP-2670, CP-2671, CP-2672, CP-2676.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-481 — El panel y la lista de tickets abiertos no coincidían en la documentación ni en el enlace

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2675.
- **Severidad:** baja.
- **Resultado obtenido:** El panel excluye los tickets de propiedades eliminadas (regla de main) pero la documentación y la lista decían que eran los mismos de `/tickets?open=true`.
- **Causa raíz:** La lista de abiertos no aplicaba el filtro de propiedades eliminadas.
- **Corrección:** `/tickets?open=true` excluye los tickets de propiedades eliminadas y el panel enlaza a esa lista, así que los números coinciden; documentación y caso alineados.
- **Prueba de regresión:** CP-2675.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-482 — Detalles de la cuarta revisión

- **Requisito afectado:** que todo botón y toda función de la aplicación funcione y que los datos no queden inconsistentes.
- **Origen:** cuarta revisión independiente de la rama de corrección de contratos, reportes, panel y avisos.
- **Caso que lo detecta:** CP-2660, CP-2673, CP-2674, CP-2666.
- **Severidad:** baja.
- **Resultado obtenido:** Los códigos de error nuevos se mostraban en inglés, «Deshacer prórroga» mostraba un error genérico, un envío programado para un locador eliminado se podía crear y fallaba siempre, y la entrega no recordaba el depósito por devolver.
- **Causa raíz:** Faltaban las traducciones, el motivo real, la validación al crear y el aviso del depósito.
- **Corrección:** Todos los códigos del módulo están en `errors.codes` (es y en) con una prueba que lo exige; el motivo real se muestra al deshacer; el envío para un locador eliminado se rechaza al crearlo o se desactiva con el motivo; la entrega informa el depósito por devolver con enlace al depósito.
- **Prueba de regresión:** CP-2660, CP-2673, CP-2674, CP-2666.
- **Evidencia:** la causa se confirmó leyendo el código y el informe de la revisión; los cruces con barrera se corrieron sin el bloqueo (y la imputación sin su cambio) y fallan; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-483 — El estado de cuenta del locador y el resumen de comisiones contaban un cobro anulado

- **Requisito afectado:** que los números del panel y de los reportes sean los que existen en la base.
- **Origen:** integración de la rama de corrección de contratos con la de liquidaciones y cobros.
- **Caso que lo detecta:** CP-2680.
- **Severidad:** media.
- **Resultado obtenido:** Al anular un cobro, la cuenta corriente del locador conserva el renglón original y su contrarrenglón; el estado de cuenta mostraba el cobro como cobrado y su anulación como deducción, y el resumen de comisiones seguía mostrando la comisión del cobro anulado. El panel contaba como cobrada una liquidación cerrada sin cobro.
- **Causa raíz:** Los reportes sumaban los renglones de la cuenta corriente sin distinguir los que una anulación contrarresta.
- **Corrección:** Los dos reportes descartan juntos el renglón de un cobro anulado y su contrarrenglón (`PaymentVoid`), y el panel no cuenta como cobrada una liquidación cerrada sin cobro.
- **Prueba de regresión:** CP-2680.
- **Evidencia:** la prueba que registra y anula un cobro falló sobre el estado de cuenta y las comisiones antes de la corrección; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-484 — Deshacer la entrega tomaba la propiedad con FOR SHARE antes de ocuparla con FOR UPDATE

- **Requisito afectado:** que dos operaciones a la vez sobre la misma propiedad terminen bien o con un aviso claro, nunca con un error del servidor.
- **Origen:** integración de la rama de corrección de contratos con la de fichas de propiedad (bloqueo de la propiedad).
- **Caso que lo detecta:** CP-2690, CP-2691.
- **Severidad:** baja.
- **Resultado obtenido:** Dos pedidos sobre la misma propiedad podían interbloquearse (uno lee la propiedad con FOR SHARE y después la bloquea para ocuparla) y la contención se informaba con dos códigos según quién la detectara.
- **Causa raíz:** La entrega y su deshacer no seguían el orden de bloqueos del módulo (contrato, propiedad, personas, liquidación) y la conversión de errores de bloqueo estaba repartida.
- **Corrección:** Deshacer la entrega, la prórroga, la edición del fin y la renovación toman la propiedad (`lockRentalProperty`) antes de cualquier lectura compartida; `CONTRACT_BUSY` es la contención del contrato y `LOCK_CONFLICT` la de cualquier otro recurso, con una sola conversión.
- **Prueba de regresión:** CP-2690, CP-2691.
- **Evidencia:** la causa se confirmó leyendo el orden de bloqueos contra el de la rama de fichas; el estado de cada caso (verde o pendiente de CI) figura en 05-casos-de-prueba.md.

## DEF-523 — El PDF de una liquidación sin cobros se titulaba «RECIBO Nº 00000001» y afirmaba un cobro

- **Requisito afectado:** liquidaciones y cobros (documentos al inquilino).
- **Origen:** la verificación de la demo y la revisión independiente del PR.
- **Casos que lo detectan:** CP-2830 a CP-2832, CP-2837 a CP-2842, CP-2853 a CP-2857.
- **Severidad:** media (un documento sin cobro se presentaba como constancia de cobro).
- **Resultado obtenido:** una liquidación enviada o vencida sin ningún cobro vigente salía titulada «RECIBO Nº» con el número de la liquidación (que se asigna al aprobar), con «Son: …» y «Cobrado por cuenta y orden de …»; con un cobro parcial seguía siendo «recibo» por el total; la pantalla ofrecía «Imprimir recibo» y bajaba `recibo-<número>.pdf`; el portal bajaba `factura-<id>.pdf`.
- **Decisión de producto y corrección:** el PDF de la liquidación nunca es un recibo. Se titula siempre «LIQUIDACIÓN», con «Liquidación Nº» (si tiene número) y su estado, y «Total:» con el importe en letras. Sin cobros vigentes dice «A cobrar por cuenta y orden de …»; con cobros vigentes agrega «Cobros registrados» (fecha, medio con su nombre legible —la aplicación de depósito es «Aplicación del depósito»—, importe y número del recibo de cada cobro) y «Saldo pendiente», y dice «Cobrado por cuenta y orden de …» solo con saldo cero; cerrada sin cobro lo dice y no afirma ningún cobro. El único recibo es el de cada cobro (serie propia, sin cambios). La pantalla muestra «Liquidación Nº» y ofrece siempre «Descargar liquidación» (`liquidacion-<id>.pdf`); el portal baja `liquidacion-<id>.pdf`; el texto de confirmar el envío ya no habla de numerar un recibo.
- **Seguimiento:** el número de la liquidación se asigna al aprobar; las anuladas y las cerradas sin cobro gastan números que no se imprimen como recibo, así que ya no hay saltos en una serie de recibos. La serie conserva el nombre técnico `RECIBO_LIQUIDACION`.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-524 — Al eliminar una persona con rol Proveedor su perfil de proveedor no recibía `deletedAt`

- **Requisito afectado:** eliminación lógica de personas y proveedores (ADR-0020).
- **Origen:** la verificación de la demo y la revisión independiente del PR.
- **Casos que lo detectan:** CP-2833, CP-2834, CP-2843, CP-2844, CP-2847, CP-2848, CP-2850, CP-2851, CP-2867, CP-2868 y el ensayo de migraciones CP-2849.
- **Severidad:** media.
- **Resultado obtenido:** la persona quedaba eliminada y su perfil seguía vivo (`deletedAt` nulo) colgando de ella.
- **Corrección:** la baja de la persona marca en la misma transacción su perfil vivo con la misma fecha y el mismo autor, sin tocar la pausa, y lo audita con el antes y el después (`person-delete-cascade`); la auditoría vive en `softDeletePerson`, así que vale para `DELETE /persons/:id` y `DELETE /providers/:id`. Un perfil que ya estaba dado de baja conserva su fecha. La unión de personas aplica la misma cascada a la absorbida (el perfil vivo que deja al reactivar el de la conservada ya no queda colgando). Las lecturas de proveedores muestran al de perfil vivo o a la persona eliminada con su perfil; una persona viva con el perfil dado de baja y el rol vuelto a agregar no figura como proveedor, no se le asigna un ticket ni se le pide un presupuesto (404 `PROVIDER_NOT_FOUND`) y editarla responde 409 `PROVIDER_PROFILE_DELETED`. En esta versión no existe restaurar una persona; la regla queda anotada para cuando exista. La migración `20261129195041_baja_en_cascada_de_perfil_y_credenciales_de_personas_eliminadas` corrige las filas existentes y la reparación del arranque (`repairSoftDeleteCoherence`) las que deje una versión anterior.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-525 — Las credenciales del portal de una persona eliminada quedaban activas

- **Requisito afectado:** acceso al portal de inquilinos y eliminación lógica de personas.
- **Origen:** la verificación de la demo y la revisión independiente del PR.
- **Casos que lo detectan:** CP-2835, CP-2836, CP-2845, CP-2846, CP-2847, CP-2864, CP-2866, CP-2867 y CP-2849.
- **Severidad:** baja (el acceso ya estaba bloqueado; el dato afirmaba lo contrario).
- **Resultado obtenido:** `InquilinoCredential.isActive` seguía en `true` tras eliminar a la persona.
- **Corrección:** la baja de la persona deja la credencial inactiva, revoca sus sesiones, vence sus invitaciones pendientes y lo audita (sin la clave ni el token), en la misma transacción; restaurar a la persona no reactiva nada solo (hay que volver a invitarla). Aceptar una invitación bloquea y mira a la persona dentro de su transacción (`assertPersonsActive`), así que una baja simultánea no deja una credencial activa. La misma migración corrige las credenciales y las invitaciones de las personas ya eliminadas.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-526 — Con el perfil dado de baja y el rol vuelto a agregar, la persona figuraba como proveedor

- **Requisito afectado:** proveedores y tickets (asignación y presupuestos).
- **Origen:** la revisión independiente del PR (una regresión de la primera versión de este cambio, que dejó de exigir el perfil vivo).
- **Casos que lo detectan:** CP-2463 (ampliado), CP-2850, CP-2851.
- **Severidad:** alta (se podía asignar un ticket o pedir un presupuesto a quien tenía el perfil dado de baja).
- **Corrección:** `PROVIDER_ROLE_AND_PROFILE` vuelve a exigir el perfil vivo y activo; la ficha y las listas lo reconocen vivo o como persona eliminada con su perfil; la edición con el perfil dado de baja es un 409 claro.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-527 — Aceptar una invitación del portal en carrera con la baja podía dejar una credencial activa

- **Requisito afectado:** acceso al portal de inquilinos.
- **Origen:** la revisión independiente del PR.
- **Casos que lo detectan:** CP-2864.
- **Severidad:** baja (el acceso seguía bloqueado por la persona eliminada).
- **Corrección:** ver DEF-525: la persona se bloquea y se mira dentro de la transacción de la invitación.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-528 — Las invitaciones pendientes seguían vigentes y la auditoría de la cascada no cubría la baja de proveedores

- **Requisito afectado:** eliminación lógica de personas y proveedores; auditoría.
- **Origen:** la revisión independiente del PR.
- **Casos que lo detectan:** CP-2866, CP-2867, CP-2849.
- **Severidad:** baja.
- **Corrección:** la baja vence las invitaciones pendientes (la migración y la reparación del arranque, las de personas ya eliminadas) y la auditoría de la cascada vive en `softDeletePerson`, con el antes y el después.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.

## DEF-529 — La unión de personas dejaba vivo el perfil de proveedor de la persona absorbida; una vuelta atrás de versión dejaba filas incoherentes

- **Requisito afectado:** calidad de datos (unión de personas) y eliminación lógica.
- **Origen:** la revisión independiente del PR.
- **Casos que lo detectan:** CP-2868, CP-2869.
- **Severidad:** baja.
- **Corrección:** la unión aplica a la absorbida la misma cascada (perfil vivo, credencial, invitaciones y sesiones); `repairSoftDeleteCoherence` repara al arrancar lo que deje una versión anterior.
- **Evidencia rojo/verde:** casos nuevos; ejecutados en local el 29 nov, sin CI sobre esta rama todavía.
## DEF-530 — Se podía anular un cobro con su factura acreditada solo en parte

- **Requisito afectado:** que ningún cobro quede anulado con un comprobante fiscal vigente sin acreditar.
- **Origen:** despliegue en el ambiente de demostración, prueba por HTTP en modo simulado.
- **Caso que lo detecta:** CP-2880.
- **Severidad:** alta (dinero y fiscal).
- **Resultado obtenido:** Con una factura de 10000 y una nota de crédito de 3000, la anulación del cobro respondía 200: el cobro quedaba anulado con 7000 de la factura vigentes y sin la marca «requiere nota de crédito».
- **Causa raíz:** La anulación daba la factura por no vigente apenas tenía UNA nota de crédito emitida, sin mirar el importe; la facturación por cuenta del locador y la marca «requiere nota de crédito» usaban criterios propios (alguna nota, la suma del total).
- **Corrección:** Una sola regla (`invoices/payment-fiscal-status.ts`): una factura o una nota de débito sigue vigente mientras lo acreditado por sus notas emitidas sea menor que el original, con la misma cuenta por componente del tope (`outstandingCredit`). La usan la anulación (409 `PAYMENT_HAS_INVOICE` con lo pendiente de cada comprobante), el guardado protegido de la emisión, del conciliador y de la sincronización (una nota de crédito nunca queda «requiere nota de crédito»), el apagado de esa marca, la facturación del locador, el panel y los reportes. La pantalla de anulación ofrece «Anular comprobante» por lo pendiente.
- **Prueba de regresión:** CP-2880 a CP-2883, CP-2888 a CP-2891, CP-2895, CP-2896, CP-2903.
- **Evidencia:** CP-2880 falló sin la corrección (200 en lugar de 409); CP-2890 y CP-2895 también. En la revisión, «Anular» fallaba siempre con dos o más tributos (todo lo pendiente iba al primero y el tope por tributo lo rechazaba): ahora lo pendiente se arma tributo por tributo con la cuenta del tope; CP-2903 falló con dos y tres tributos antes de corregirlo.

## DEF-531 — Un certificado cargado antes de la migración queda inutilizable sin aviso en el panel

- **Requisito afectado:** que el despliegue no deje la facturación real sin poder emitir sin que se sepa.
- **Origen:** despliegue en el ambiente de demostración.
- **Caso que lo detecta:** CP-2897, CP-2899.
- **Severidad:** media (importante para un ambiente con facturación real).
- **Resultado obtenido:** Después de migrar, el certificado cargado antes informaba `keyReadable: false` y pedir un ticket daba 422 `CERT_KEY_UNREADABLE`; solo lo decía la configuración fiscal, no el panel ni la sección de despliegue.
- **Causa raíz:** Antes, la clave privada se cifraba con una clave de datos propia que no se guardaba (solo se guardaba la del certificado): no hay con qué leerla, ni con `ARCA_MASTER_KEY` ni con nada que tenga el servidor (CP-1951 lo comprueba con el cifrado real). La migración agrega `keyDekWrapped` vacía.
- **Corrección:** No se puede recuperar: `GET /invoices/environment` y `GET /dashboard/fiscal` informan `keyReadable`, el panel avisa que hay que volver a subir el certificado (con el enlace para el Admin) y `docs/despliegue.md` dice cómo comprobarlo antes y después (consultas de solo lectura y la llamada HTTP). Como en esa época la auditoría no tapaba la clave privada, el documento pide primero buscarla en `audit_logs`: si aparece la de un certificado emitido por ARCA, se revoca y se sube uno nuevo (no el mismo); cómo distinguirlo mirando solo emisor y sujeto.
- **Prueba de regresión:** CP-2897, CP-2899, CP-1951.
- **Evidencia:** la causa se confirmó leyendo el código de subida anterior (`da65fc2a`) y con CP-1951.

## DEF-532 — El SQL de reversión de la facturación nombraba migraciones que no existen

- **Requisito afectado:** que el procedimiento de vuelta atrás documentado funcione.
- **Origen:** despliegue en el ambiente de demostración (lectura del documento).
- **Caso que lo detecta:** revisión del despliegue (sin caso automático).
- **Severidad:** media.
- **Resultado obtenido:** El SQL borraba de `_prisma_migrations` nombres inexistentes, no contemplaba dos de las cuatro migraciones y no recreaba `payment_invoicing_claims`.
- **Causa raíz:** El documento quedó de una versión anterior de las migraciones.
- **Corrección:** Se quitó el SQL: la única vuelta atrás soportada es restaurar la copia previa, solo si no se autorizó ningún comprobante real después del despliegue (consulta incluida). Se documentó el despliegue ensayado en demo: `railway down` del servicio desde un directorio enlazado y verificado con `railway status`, `railway up` desde la copia limpia y el corte de unos 2 minutos.
- **Prueba de regresión:** ninguna automática (documento).
- **Evidencia:** informe del despliegue en demo.

## DEF-533 — «Anular» repetido con la misma clave respondía 409

- **Requisito afectado:** idempotencia de la emisión.
- **Origen:** despliegue en el ambiente de demostración.
- **Caso que lo detecta:** CP-2884.
- **Severidad:** baja.
- **Resultado obtenido:** Un segundo «Anular» con la misma `clientRequestId` respondía 409 `ALREADY_FULLY_CREDITED` en lugar de devolver la nota ya emitida.
- **Causa raíz:** Se calculaba lo pendiente antes de mirar la clave.
- **Corrección:** Con la clave de una nota de ese comprobante, se repite el pedido guardado en el intento (misma lectura previa de la emisión) y responde la misma nota con `X-Idempotent-Replay: true`; con otra clave sigue el 409. «Anular» de una nota de débito emite la nota de crédito de su letra. El reintento se busca antes de controlar el tipo y la fecha: repetido días después devuelve la nota y no `INVALID_CBTE_DATE`.
- **Prueba de regresión:** CP-2884, CP-2882, CP-2909.
- **Evidencia:** CP-2884 falló sin la corrección.

## DEF-534 — La vista previa de una nota de crédito por más de lo pendiente respondía 201

- **Requisito afectado:** que la pantalla avise antes de emitir.
- **Origen:** despliegue en el ambiente de demostración.
- **Caso que lo detecta:** CP-2885.
- **Severidad:** baja.
- **Resultado obtenido:** Solo la emisión rechazaba la nota.
- **Causa raíz:** La vista previa no aplicaba el tope.
- **Corrección:** La vista previa aplica el mismo tope (notas emitidas y en curso, misma función) y responde el mismo error.
- **Prueba de regresión:** CP-2885.
- **Evidencia:** CP-2885 falló sin la corrección.

## DEF-535 — El reintento idempotente de una factura dejaba otra fila de alta en la auditoría

- **Requisito afectado:** que la auditoría diga lo que pasó.
- **Origen:** despliegue en el ambiente de demostración.
- **Caso que lo detecta:** CP-2886.
- **Severidad:** baja.
- **Resultado obtenido:** Dos filas `CREATE Comprobante` para el mismo comprobante.
- **Causa raíz:** El interceptor de auditoría registraba cada POST, también la respuesta de un reintento.
- **Corrección:** Con `X-Idempotent-Replay: true` el interceptor no escribe la fila, y el alta del comprobante se audita donde se guarda (`persistFromAttempt`, y el registro de externos de la sincronización), una vez y en su transacción: también cuando lo guarda un reintento después de un error al guardar.
- **Prueba de regresión:** CP-2886, CP-2894, CP-2904.
- **Evidencia:** CP-2886 falló sin la corrección (dos filas).

## DEF-536 — El panel fiscal y los reportes sumaban las notas de crédito en positivo

- **Requisito afectado:** que los números del panel y de los reportes sean los fiscales.
- **Origen:** despliegue en el ambiente de demostración (ya venía de main).
- **Caso que lo detecta:** CP-2887.
- **Severidad:** media.
- **Resultado obtenido:** 20000 facturados por una factura de 10000 ya anulada; los reportes no restaban las notas de crédito (que no llevan el cobro).
- **Causa raíz:** Se sumaba `impTotal` de todo comprobante sin signo.
- **Corrección:** El panel da una fila por emisor, moneda y ambiente con lo facturado, lo acreditado y el neto; los reportes suman lo facturado neto del cobro (sus comprobantes y las notas de crédito de cada uno) en la moneda de cada comprobante, como el Libro IVA.
- **Prueba de regresión:** CP-2887, CP-2892.
- **Evidencia:** CP-2887 falló sin la corrección.

## DEF-537 — Una nota de débito sobre la factura de un cobro no quedaba en el cobro

- **Requisito afectado:** que un comprobante que deja saldo sobre un cobro impida anularlo.
- **Origen:** caso de la nota de débito del pedido de corrección de DEF-530.
- **Caso que lo detecta:** CP-2882.
- **Severidad:** media.
- **Resultado obtenido:** La nota de débito se guardaba sin `paymentId`, así que no bloqueaba la anulación ni pasaba por el bloqueo del cobro; anularla emitía una nota de crédito B sea cual fuera su letra.
- **Causa raíz:** La nota de débito solo llevaba el cobro si el pedido lo traía, y la tabla de tipos de «Anular» solo tenía facturas.
- **Corrección:** La nota de débito sobre un comprobante de un cobro hereda su `paymentId` (uno distinto es 400 `DEBIT_NOTE_PAYMENT_MISMATCH`); «Anular» usa la nota de crédito de la letra de la nota de débito; una nota de crédito no toma el cobro (acreditar el comprobante de un cobro anulado funciona); el detalle de una nota de débito ofrece su nota de crédito y la facturación del locador también la acredita. Las notas de débito anteriores sin cobro se completan con la migración `20261129224300` cuando apuntan sin ambigüedad; las demás se listan con la consulta de `docs/despliegue.md`.
- **Prueba de regresión:** CP-2882, CP-2888, CP-2906 a CP-2908, CP-2910, CP-2912.
- **Evidencia:** CP-2882 falló sin la corrección (`paymentId` nulo).

## DEF-538 — La unión de dos personas con acceso al portal daba un 409 genérico en inglés

- **Requisito afectado:** que cada error diga qué hacer.
- **Origen:** revisión del núcleo (pendiente menor).
- **Caso que lo detecta:** CP-2900, CP-2902.
- **Severidad:** baja.
- **Resultado obtenido:** 409 `MERGE_CONFLICT` «The persons have records that cannot be combined», y no había forma de desactivar un acceso para destrabarla (uno desactivado también chocaba).
- **Causa raíz:** El acceso al portal era una regla de choque más, sin código ni salida.
- **Corrección:** 409 `MERGE_PORTAL_CREDENTIALS` con el mensaje traducido; `GET` y `POST /persons/:id/portal-access/deactivate` (Admin y Gerente, audita y revoca las sesiones) y en la ficha de la persona la sección del acceso con «Desactivar acceso»; un acceso desactivado de una persona unida no choca y queda con ella, y si la conservada tiene el suyo desactivado recibe el único activo de la unida.
- **Prueba de regresión:** CP-2900 a CP-2902, CP-2905, CP-2911.
- **Evidencia:** CP-2900 falló sin la corrección.

## DEF-539 — Un archivo versionado quedaba fuera del despliegue por un `.gitignore` global

- **Requisito afectado:** que lo desplegado sea exactamente el commit.
- **Origen:** despliegue en el ambiente de demostración.
- **Caso que lo detecta:** CP-2898.
- **Severidad:** baja.
- **Resultado obtenido:** `apps/api/src/common/crypto/fixtures/test-cert.pem` caía en un `*.pem` del `.gitignore` global de la máquina que despliega y hubo que usar `railway up --no-gitignore`.
- **Causa raíz:** El certificado de prueba tenía la extensión que esos patrones ignoran.
- **Corrección:** Se renombró a `test-cert.pem.txt`; `git ls-files -ci --exclude-standard` ya no lista ningún archivo.
- **Prueba de regresión:** CP-2898.
- **Evidencia:** informe del despliegue y la consulta de git.

## DEF-541 — El orden sin comparador y el azar de `Math.random()` solo se detectaban en SonarCloud

- **Requisito afectado:** que un orden no dependa del motor ni del texto de los valores, y que un identificador no salga de un generador predecible.
- **Origen:** la puerta de calidad de SonarCloud rechazó tres ramas por `typescript:S2871` (`.sort()` o `.toSorted()` sin función de comparación) y una por `typescript:S2245` (`Math.random()` en código de producción).
- **Caso que lo detecta:** CP-2920 a CP-2929.
- **Severidad:** baja (defecto de proceso: el aviso llegaba unos 40 minutos después de abrir el PR).
- **Resultado obtenido:** el lint local y el trabajo «Lint» del CI no decían nada; recién el análisis de SonarCloud rechazaba el cambio.
- **Causa raíz:** ninguna regla de ESLint de los tres paquetes cubría esos dos patrones.
- **Corrección:** `no-restricted-syntax` como error en `apps/api`, `packages/shared` y `apps/web` (llamadas a `sort`/`toSorted` sin argumentos y `Math.random`), con mensajes que indican qué usar; sin dependencias nuevas ni lint con información de tipos. Los archivos de prueba quedan fuera. En la web, las cuatro apariciones de `Math.random()` pasaron a `crypto.getRandomValues` (uuid v4 de la clave de idempotencia) y a `newRequestId` (identificador temporal de una subida); la API y el paquete compartido no tenían infracciones.
- **Prueba de regresión:** CP-2920 a CP-2929.
- **Evidencia:** ejecutado en local: el lint de cada paquete sale en rojo con una infracción introducida a mano en un archivo real (revertida) y en verde sin ella. Sin CI sobre esta rama todavía.

## DEF-542 — Dos pruebas calculaban «hoy» en UTC y fallaban entre las 21:00 y las 24:00 de Buenos Aires

- **Requisito afectado:** que las pruebas no dependan de la hora a la que corren.
- **Origen:** el CI de todas las ramas se puso en rojo entre las 00:00 y las 03:00 UTC.
- **Caso que lo detecta:** CP-3020 y CP-3021.
- **Severidad:** media (frena todas las integraciones durante tres horas por día).
- **Resultado obtenido:** `move-out-wizard.test.tsx` esperaba `/move-out/preview?date=` con la fecha UTC de hoy, pero el componente pide la de Buenos Aires (`lib/today.ts`); y el e2e de la auditoría filtraba `from`/`to` con la fecha UTC cuando el servicio interpreta esos días en Buenos Aires (UTC-3).
- **Causa raíz:** el valor esperado se calculaba con `new Date().toISOString().slice(0, 10)`, que adelanta un día a partir de las 21:00 de Buenos Aires.
- **Corrección:** la prueba web fija el reloj en 2026-12-01T01:30Z (todavía 30/11 en Buenos Aires) y comprueba que se pide el 30/11 y no el 1/12; el e2e usa `todayIsoInAR()`. Se revisaron las demás pruebas con el patrón: el resto compara contra datos fijos, contra `todayInAR()` o usa la fecha como dato de entrada dentro de la ventana que el servicio tolera.
- **Prueba de regresión:** CP-3020 y CP-3021.
- **Evidencia:** ambas fallaron en local a las 00:2x UTC antes de la corrección (`expected +0 to be 1` y `Expected: 2 Received: 0`) y pasan después. Sin CI sobre esta rama todavía.
## DEF-560 — `reduce()` sin valor inicial solo se detectaba en SonarCloud

- **Requisito afectado:** que una reducción de un arreglo vacío no lance `TypeError`.
- **Origen:** la puerta de calidad de SonarCloud rechazó una rama por `typescript:S6959` («Add an initial value to this reduce() call»), unos 40 minutos después de abrir el PR.
- **Caso que lo detecta:** CP-3070 a CP-3072, CP-3076, CP-3078 y CP-3085.
- **Severidad:** baja (defecto de proceso).
- **Resultado obtenido:** el lint local y el trabajo «Lint» del CI no decían nada.
- **Causa raíz:** la regla de DEF-541 cubría solo `sort`, `toSorted` y `Math.random`.
- **Corrección:** `no-restricted-syntax` como error en los tres paquetes para `reduce`/`reduceRight` con un solo argumento, también en las pruebas (no tenían infracciones). Un único sitio existente, en `liquidaciones.service.ts` (fecha del último pago de una liquidación saldada): el arreglo no puede llegar vacío (siempre incluye el cobro recién creado), así que el valor inicial es esa fecha y el resultado no cambia.
- **Prueba de regresión:** CP-3070 a CP-3072, CP-3076, CP-3078 y CP-3085.
- **Evidencia:** ejecutado en local: el lint falla con una infracción introducida a mano en cada paquete (revertida) y pasa sin ella. Sin CI sobre esta rama todavía.

## DEF-561 — El «hoy» de negocio de cinco sitios de la API se calculaba en UTC

- **Requisito afectado:** las fechas que ve el usuario son las de Buenos Aires.
- **Origen:** revisión de `new Date().toISOString().slice(0, 10)` en el código de producción.
- **Caso que lo detecta:** CP-3073, CP-3077, CP-3079 y CP-3080 a CP-3084.
- **Severidad:** baja.
- **Resultado obtenido:** entre las 21:00 y las 24:00 de Buenos Aires el nombre de un archivo exportado o de un reporte (descargado o programado) y la nota «Unida con … el AAAA-MM-DD» llevaban la fecha del día siguiente; la clave de deduplicación de la alerta de mensajes vencidos (`expired-<fecha>`) cambiaba a las 21:00 en vez de a medianoche.
- **Causa raíz:** el día se sacaba de `toISOString()`, que es UTC.
- **Corrección:** los cinco sitios (cuatro en la exportación, el reporte descargado, el programado, la unión de personas y la alerta de vencidos) usan `todayIsoInAR`; la regla de lint de DEF-560 rechaza el patrón literal `new Date().toISOString().slice(0, 10)` y `.split('T')[0]` en código de producción (no ve un `Date` ya guardado en una variable, como el `now` de la alerta). Los demás usos de `toISOString().slice(0, 10)` operan sobre una fecha ya dada y se dejan. Al desplegar, la alerta de vencidos puede repetirse una sola vez si ya se había enviado entre las 21:00 y las 24:00 de Buenos Aires con la clave vieja y no hubo otra con la nueva en las 24 horas anteriores; no se agregó compatibilidad.
- **Prueba de regresión:** CP-3080 a CP-3084 y, para el ayudante de reloj fijo que las usa, CP-3086.
- **Evidencia rojo/verde:** ejecutado en local: las cinco pruebas con el reloj en 2026-12-01T01:30Z fallaron contra la versión anterior (fecha 2026-12-01, clave del 3 de noviembre) y pasan con la corrección.

## DEF-426 — Tras un ajuste, un borrador con un renglón de alquiler cargado a mano no se regenera y puede emitirse con un total incorrecto

- **Requisito afectado:** el alquiler de una liquidación es el que rige; ninguna liquidación sale con un alquiler contado dos veces, o con un importe que no es el del contrato, sin que alguien lo decida.
- **Origen:** decisión del responsable del producto sobre la corrección de DEF-220: con un renglón de alquiler manual, el recálculo tras un ajuste dejaba el borrador intacto y solo escribía una fila de auditoría. Las dos primeras correcciones marcaban renglones (`ManualRentEdit`, `ManualExtra`) y bloqueaban mientras convivieran un alquiler manual y uno generado, con resoluciones por renglón; dos revisiones encontraron caminos para esquivarlo, porque el estado de la regla vivía en marcas que cualquier edición cambia.
- **Caso que lo detecta:** CP-1629, CP-1780 a CP-1785, CP-1787 a CP-1799.
- **Severidad:** alta. El borrador quedaba con el alquiler viejo o con dos alquileres y podía aprobarse y enviarse con un importe incorrecto.
- **Pasos para reproducir:** generar diciembre sin el índice de octubre, agregar a mano un renglón de alquiler de 7.000, aplicar el ajuste del contrato y editar solo la descripción del alquiler regenerado (o cambiarle el tipo al de 7.000); pasar a En Revisión y aprobar. Variantes: editar la descripción de un tramo de un mes partido; agregar un renglón mientras se aprueba; dos ajustes salteados con el último sin cambio de alquiler y la operación de mantenimiento.
- **Resultado esperado:** el borrador no se aprueba ni se envía mientras su alquiler y sus bonificaciones no coincidan con lo que corresponde por contrato, salvo que alguien lo restablezca o confirme esos importes con un motivo; editar una descripción no cambia nada; ningún renglón entra a una liquidación aprobada; el mantenimiento deja el alquiler que rige.
- **Resultado obtenido:** con la segunda corrección se aprobaban 112.060 (105.060 regenerado más 7.000 a mano) tras editar la descripción del regenerado o cambiarle el tipo al de 7.000; editar la descripción de un tramo bloqueaba en falso; una alta simultánea dejaba una aprobada de 107.000 con dos renglones; y con dos ajustes salteados el mantenimiento dejaba el borrador en 100.000.
- **Corrección:** la regla es un invariante sobre el estado completo. Lo que corresponde por contrato son los renglones que dependen del alquiler que el generador armaría hoy (la misma función, sin efectos); lo que hay son los renglones del borrador que son alquiler o bonificación por su naturaleza, guardada en `rentOrigin` al generarse o cargarse, que ninguna edición cambia. Se comparan como multiconjunto de tipo, mes, importe y moneda. Si no coinciden, la transición hacia Aprobada (individual y en lote) responde 409 `RENT_LINES_NOT_CONFORMING`, salvo una confirmación vigente: motivo, quién, cuándo y la huella de los dos lados, que vale mientras la huella del estado actual sea esa. Las salidas son `POST …/rent-lines/restore` y `POST …/rent-lines/confirm`, auditadas. Alta, edición y quita de renglones, restablecer, confirmar, el recálculo y la transición bloquean la fila (`SELECT … FOR UPDATE`) y releen adentro; al aprobar queda la huella de los renglones y al enviar se comprueba (409 `LINES_CHANGED_AFTER_APPROVAL`). El recálculo tras un ajuste compara con la huella de lo que corresponde guardada al armar los renglones y, si cambió, reemplaza solo los que armó el generador y nadie tocó. El mantenimiento `POST /liquidaciones/maintenance/recalculate-drafts` (Admin, idempotente) recalcula cada borrador contra el contrato actual (`despliegue.md`). Se retiraron las marcas y las resoluciones por renglón. Tras la tercera revisión: la tabla de qué es alquiler, bonificación o cargo ajeno es explícita y exhaustiva (un `Ajuste` o `AjusteRetroactivo` cargado a mano cuenta como alquiler); un borrador que coincide con el contrato nunca cambia en un recálculo y un alquiler puesto a mano ocupa su lugar (no se agrega otro al lado); el mantenimiento es una prueba por defecto (`dryRun`), informa las Aprobadas y Enviadas que no coinciden sin tocarlas, y una Aprobada anterior a la huella se compara al enviarse; la corrección de un ajuste provisorio solo cobra los meses que salieron con el provisorio; una moneda distinta en el contrato responde 409 `CONTRACT_CURRENCY_CHANGED`; el listado no cae si un contrato hace fallar el cálculo (la fila queda sin comprobar y su aprobación da 409 `RENT_CHECK_FAILED`); confirmar es de Admin y Gerente y su auditoría guarda lo que corresponde y lo que hay completos.
- **Prueba de regresión:** CP-1780 a CP-1785 y CP-1787 a CP-1791, CP-1796 en `liquidaciones-alquiler.spec.ts`; la comparación y la huella en `rent-lines.spec.ts`; CP-1629 en el e2e `ajuste-del-mes-en-la-liquidacion`; CP-1780 a CP-1799 en el e2e `alquiler-conforme-al-contrato`; CP-1784, CP-1785 y CP-1798 en las pantallas de detalle y de listado.
- **Evidencia rojo/verde:** los cinco caminos (CP-1799 y el de dos ajustes salteados de CP-1791) se corrieron en una prueba con las mismas rutas contra la versión con marcas por renglón: los cinco en rojo (aprobaba 112.060 dos veces, bloqueaba en falso el tramo, aprobaba 107.000 con dos renglones y dejaba 100.000 tras el mantenimiento); con la corrección, los cinco en verde, junto con las unitarias y los e2e de la API y las pruebas de la web en la ejecución local del 29 nov. La tercera revisión encontró cinco caminos más (un `Ajuste` a mano, la corrección de un provisorio cobrada dos veces, el ajuste tardío cobrado sobre una aprobada ya ajustada, el mantenimiento sobre borradores que coincidían o ya corregidos a mano, y las aprobadas anteriores sin control al enviarse) y tres bordes (moneda, listado, rol de quien confirma); las doce pruebas del bloque «los bordes de la regla» del e2e `alquiler-conforme-al-contrato` se corrieron contra la versión anterior y fallaron las doce (aprobaba 120.000, enero traía 510 de diferencia, dejaba un cargo de 5.060, rehacía el borrador conforme a 190.000 y duplicaba 105.060, el mantenimiento escribía sin prueba, enviaba la aprobada sin comparar, Liquidaciones confirmaba, el cambio de moneda daba otro código y el listado respondía 500); con la corrección pasan, en la ejecución local del 29 nov.

## DEF-427 — «Guardando...» de la ficha de interesado está escrito en el código

- **Requisito afectado:** la interfaz completa en español y en inglés.
- **Origen:** barrido de textos escritos en el código tras los últimos cambios.
- **Caso que lo detecta:** CP-1786.
- **Severidad:** baja.
- **Resultado esperado:** el texto del botón mientras se guarda sale en el idioma activo.
- **Resultado obtenido:** tres botones de la ficha (registrar una interacción, programar una visita y actualizarla) mostraban «Guardando...» en español en la interfaz en inglés.
- **Corrección:** la clave `common.saving` en los dos idiomas.
- **Prueba de regresión:** la paridad de mensajes (`i18n-parity.spec.ts`) y el glosario (`i18n-glosario.spec.ts`).
- **Evidencia rojo/verde:** el barrido de textos visibles en `apps/web/src` no encontró otros textos fijos en tickets, categorías, listados ni etapas del embudo.

## DEF-428 — La tabla de suites de integración de `pruebas.md` omite cuatro suites

- **Requisito afectado:** documentación de pruebas veraz.
- **Origen:** integración de diez cambios en paralelo.
- **Caso que lo detecta:** ninguno automático; se comparó la tabla con `apps/api/test/**/*.e2e-spec.ts`.
- **Severidad:** baja.
- **Resultado esperado:** cada archivo `*.e2e-spec.ts` figura en la tabla y la cuenta de archivos coincide.
- **Resultado obtenido:** faltaban `tickets-backoffice`, `listados-y-filtros`, `eliminados` y `eliminacion-logica-mecanismo`, y el documento decía 68 archivos (4 en la raíz y 64 en `e2e`).
- **Corrección:** se agregaron las cuatro filas, la cuenta pasó a 72 archivos (4 y 68) y se aclaró que los tipos de la API se verifican con `tsconfig.typecheck.json`, que incluye `test/`.
- **Prueba de regresión:** `test/unit/docs-integrity.spec.ts` (sin marcas de conflicto ni ids repetidos).

## DEF-429 — Documentación de uso atrás de las pantallas y con términos descartados

- **Requisito afectado:** documentación de usuario veraz; un término por concepto (`docs/glosario.md`).
- **Origen:** integración de diez cambios en paralelo.
- **Caso que lo detecta:** ninguno automático; se repasó el manual contra las pantallas.
- **Severidad:** media.
- **Resultado esperado:** el manual describe la búsqueda y los filtros múltiples de personas, propiedades y contratos, la búsqueda de Locadores, las bajas bloqueadas y *Descartar borrador*, los tickets (visibilidad, notas internas, transiciones, categorías y fotos), el portal tal como está, y todos los documentos de uso usan los términos del glosario.
- **Resultado obtenido:** el manual decía que Personas se busca por nombre, apellido o CUIT, no describía las bajas ni los filtros, atribuía al portal comentarios y adjuntos que la pantalla no ofrece, nombraba mal las columnas de Llaves y omitía la pantalla de categorías de tickets; la API, la demo y la privacidad usaban «lead», «mail», «personal» (por el equipo), «incidencia» y «checklist».
- **Corrección:** se reescribieron esas secciones y se unificaron los términos fuera de los nombres de modelos, campos, rutas y valores de la API.
- **Prueba de regresión:** `test/unit/docs-integrity.spec.ts`.

## DEF-485 — Un ajuste que se aplica mientras se aprueba un borrador ya recalculado se cobra dos veces

- **Requisito afectado:** un ajuste se cobra una sola vez.
- **Origen:** tercera revisión del cambio de DEF-426; el comportamiento ya estaba en la versión anterior.
- **Caso que lo detecta:** CP-1795.
- **Severidad:** media.
- **Pasos para reproducir:** con la convención retroactiva, aplicar el ajuste de diciembre (el borrador se recalcula a 105.060), aprobar diciembre y que después corra el cobro de la diferencia de los meses emitidos.
- **Resultado esperado:** diciembre ya salió con el alquiler ajustado: no queda cargo de diferencia.
- **Resultado obtenido:** quedaba un cargo `AjusteRetroactivo` de 5.060 para el mes siguiente, además del alquiler ajustado.
- **Corrección:** el cobro de la diferencia lee cada liquidación emitida con su fila bloqueada y la saltea si ya salió con lo que corresponde por contrato con el ajuste (misma huella o renglones que coinciden).
- **Prueba de regresión:** CP-1795 en el e2e `alquiler-conforme-al-contrato` y en `liquidaciones-recalculo.spec.ts`.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (dejaba un cargo) y pasa con la corrección (29 nov).

## DEF-420 — La corrección de un ajuste provisorio cobra dos veces o pierde la diferencia

- **Requisito afectado:** cada mes se cobra el alquiler definitivo una sola vez.
- **Origen:** cuarta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2400, CP-2401, CP-2407.
- **Severidad:** alta.
- **Pasos para reproducir:** diciembre generado con el provisorio (104.550), el oficial lo corrige a 105.060; según la secuencia: editar a mano el alquiler al definitivo y emitir; generar enero con diciembre en borrador, confirmar y emitir; borrar diciembre, generar enero y volver a generar diciembre; aplicar tarde el provisorio sobre un mes emitido.
- **Resultado esperado:** diciembre se cobra en total 105.060 (o nada si no tiene liquidación vigente).
- **Resultado obtenido:** 105.570, 104.550, 105.570 o 510 según la secuencia, y 104.550 con el provisorio aplicado tarde.
- **Corrección:** la diferencia se lleva mes por mes con una función pura (`rent-differences.ts`): lo que corresponde por el definitivo menos lo emitido como alquiler en la liquidación emitida y vigente del mes menos lo ya cobrado como diferencia de ese mes (renglones con `forPeriod` en liquidaciones no anuladas y cargos pendientes de ese mes). Se cobra o se acredita en la primera liquidación que se genere después, un renglón por mes; anular la que la traía o quitar el renglón la deja pendiente otra vez; un mes sin liquidación emitida espera hasta emitirse o hasta que Admin o Gerente la dé por saldada (`POST /liquidaciones/rent-differences/settle`). Ya no se usan la marca `isProvisional` ni el sello `trueUpBilledAt` para decidirlo.
- **Prueba de regresión:** CP-2400 a CP-2401 en el e2e `alquiler-conforme-al-contrato`; la prueba de propiedades de `rent-differences.spec.ts`; CP-2400 y CP-2407 en `liquidaciones-alquiler.spec.ts`; CP-337, CP-338 y CP-2407 en el e2e `generador-de-liquidaciones`.
- **Evidencia rojo/verde:** las secuencias se corrieron contra la versión anterior: fallaron las de editar al definitivo, confirmar con enero ya generado (antes y después de generarlo), borrar y volver a generar, diciembre nunca regenerado, confirmar otro importe y provisorio aplicado tarde (la de dos meses provisorios también falló, pero por cómo la prueba atribuía la corrección agrupada de la versión anterior); con la corrección pasan todas, en la ejecución local del 29 nov.

## DEF-421 — Un ajuste retroactivo cargado a mano queda fuera de la comparación del alquiler

- **Requisito afectado:** el alquiler de una liquidación es el del contrato salvo decisión explícita.
- **Origen:** cuarta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2402.
- **Severidad:** alta.
- **Resultado obtenido:** el centro de carga aceptaba la clase *Ajuste retroactivo* (y un `sourceType` del cliente); el renglón salía como de otro módulo y el borrador quedaba conforme con 120.000.
- **Corrección:** la clase no se carga a mano (alta, planilla y web; solo la crea el sistema), el alta no acepta `sourceType`/`sourceId`, el importe de un cargo del sistema no se corrige y el mantenimiento informa los que ya existan.
- **Prueba de regresión:** CP-2402 y CP-2406 en el e2e `alquiler-conforme-al-contrato`.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (201) y pasa con la corrección (29 nov).

## DEF-422 — Editar un renglón de otro módulo cambia el total sin pasar por la comparación

- **Requisito afectado:** el alquiler de una liquidación es el del contrato salvo decisión explícita.
- **Origen:** cuarta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2403.
- **Severidad:** alta.
- **Resultado obtenido:** un cargo, un punitorio o una corrección editados en tipo o importe quedaban fuera de la comparación (por ejemplo, un cargo pasado a `Ajuste` de 10.000).
- **Corrección:** esos renglones no se editan en tipo ni en importe (409 `LINE_ITEM_FROM_OTHER_MODULE`), solo se quitan, y la pantalla no ofrece editarlos; la naturaleza de un renglón cargado a mano se evalúa sobre cómo queda.
- **Prueba de regresión:** CP-2403 en el e2e, en `liquidaciones-alquiler.spec.ts` y en la pantalla del detalle.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (200) y pasa con la corrección (29 nov).

## DEF-423 — Un borrador que falla al recalcularse corta el proceso

- **Requisito afectado:** un ajuste se refleja en todos los borradores y en lo emitido.
- **Origen:** cuarta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2404.
- **Severidad:** media.
- **Resultado obtenido:** con el recálculo de un borrador fallando, no se cobraba la diferencia de diciembre ya emitido.
- **Corrección:** el recálculo, el cobro tardío y el mantenimiento tratan cada borrador o liquidación por su lado, informan los fallidos (resultado y auditoría) y el cobro tardío corre aunque falle el recálculo.
- **Prueba de regresión:** CP-2404 en el e2e, en `liquidaciones-alquiler.spec.ts` y en `liquidaciones-recalculo.spec.ts`.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (sin cargo) y pasa con la corrección (29 nov).

## DEF-424 — El aviso pide volver a generar una liquidación aprobada

- **Requisito afectado:** los textos indican acciones posibles.
- **Origen:** cuarta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2405.
- **Severidad:** baja.
- **Resultado obtenido:** «anulala y volvé a generarla», imposible porque hay una liquidación por contrato y mes.
- **Corrección:** el 409, la pantalla, el manual y `despliegue.md` ofrecen confirmar (Admin o Gerente) o anular, con el período sin liquidación y lo que corresponda resuelto aparte.
- **Prueba de regresión:** CP-2405 en el e2e.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección (29 nov).

## DEF-425 — El mantenimiento no informa Vencidas ni ajustes retroactivos cargados a mano

- **Requisito afectado:** revisión completa antes de desplegar en el ambiente con clientes.
- **Origen:** cuarta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2406.
- **Severidad:** baja.
- **Corrección:** `emittedNotConforming` incluye las Vencidas, y la respuesta trae `manualRentCharges` y `failed`.
- **Prueba de regresión:** CP-2406 en el e2e.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (sin las Vencidas) y pasa con la corrección (29 nov).

## DEF-486 — Con una bonificación porcentual, la corrección de un provisorio cobra de más

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes el alquiler que corresponde, con sus bonificaciones.
- **Origen:** integración del cambio de DEF-426 con la rama principal; la diferencia de cada mes comparaba solo los renglones de alquiler.
- **Caso que lo detecta:** CP-2408.
- **Severidad:** media.
- **Descripción:** con una bonificación del 10 %, un mes emitido con el provisorio (104.550 − 10.455) se corregía cobrando 510, la diferencia del alquiler, cuando la del alquiler neto es 459: el mes sumaba 94.605 en lugar de 94.554. Con el provisorio aplicado tarde, el cargo tardío ya era neto (4.095) y la corrección del mes volvía a cobrar la parte bonificada (965 en lugar de 459).
- **Corrección:** lo que corresponde y lo emitido de cada mes se miden netos de las bonificaciones que dependen del alquiler (las de las reglas, o las cargadas a mano como bonificación), en la misma unidad que el cargo del ajuste tardío. La cuenta del contrato informa netos lo que corresponde y la base del mes (`expected` y `base`; ver DEF-489).
- **Prueba de regresión:** CP-2408 en el e2e y en la prueba de propiedades, que recorre bonificaciones porcentuales y fijas con y sin el cargo del ajuste tardío.
- **Evidencia rojo/verde:** con la medida anterior (solo el alquiler) el e2e da 94.605 y 95.060 en lugar de 94.554 y la prueba de propiedades falla; con la corrección pasan (29 nov).

## DEF-487 — Al desplegar, las correcciones de provisorios ya cobradas con el mecanismo anterior y los cargos tardíos viejos se vuelven a cobrar

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** despliegue de la cuenta mes por mes sobre datos reales.
- **Caso que lo detecta:** CP-2733, CP-2734.
- **Severidad:** alta.
- **Descripción:** el mecanismo anterior cobraba toda la corrección en un solo renglón sin mes y sellaba el definitivo (`trueUpBilledAt`); los cargos de un ajuste tardío no decían de qué mes eran. La cuenta nueva solo reconoce lo cobrado con mes, así que la primera generación después del despliegue volvía a cobrar cada mes (con una corrección de 12.000, otros 12.000).
- **Corrección:** la migración `20261129165910_diferencias_cobradas_antes_del_cambio` (idempotente) salda cada mes que cubrió aquel renglón en una liquidación no anulada, con el motivo «cobrada antes del cambio en la liquidación <id>»; completa el mes de los cargos viejos que lo dicen en la descripción (y de su renglón) y, si no, salda los meses que pudo cubrir. La prueba del mantenimiento devuelve `nextDifferences`, lo que la próxima generación cobraría, y `despliegue.md` pide revisarla antes de generar.
- **Prueba de regresión:** CP-2733 y CP-2734 en el e2e; la verificación 45 del ensayo, con una semilla del mecanismo anterior.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (sin la migración ni `nextDifferences`) y el ensayo falló sin el relleno (meses sin saldar y cargos sin mes); con la corrección pasan (29 nov).
- **Actualización (29 nov):** por la decisión de alcance de DEF-515, la migración de relleno se quitó: los meses aprobados antes del cambio quedan fuera de la cuenta automática (no se vuelven a cobrar porque la cuenta no los toca) y se revisan a mano; CP-2733 se reemplazó por CP-2800.

## DEF-488 — La cuenta de la corrección no tiene fin: cobra como corrección cualquier diferencia de meses que el provisorio ya no cubre

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** quinta revisión del cambio de DEF-426 (S1).
- **Caso que lo detecta:** CP-2720, CP-2721.
- **Severidad:** alta.
- **Descripción:** la cuenta revisaba todos los meses desde el primer definitivo, para siempre: una rebaja confirmada en julio, después de otro ajuste, volvía en agosto como «Corrección del ajuste provisorio» (7.600 en el ejemplo del revisor; 11.490,51 en el e2e).
- **Corrección:** cada definitivo cubre solo los meses entre la fecha de su ajuste y el siguiente cambio de alquiler (otro ajuste aplicado o un convenio que fija el alquiler); un convenio cargado después de aprobar un mes no cambia lo que corresponde para ese mes.
- **Prueba de regresión:** CP-2721 y CP-2740 (convenio retroactivo) en el e2e; CP-2720 en la prueba de propiedades.
- **Evidencia rojo/verde:** el e2e y la prueba de propiedades fallaron con las reglas anteriores (3.234 roturas en 40.000 secuencias) y pasan con la corrección (29 nov).

## DEF-489 — Una bonificación o un importe que Admin o Gerente confirmó se revierte al mes siguiente

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** quinta revisión del cambio de DEF-426 (punto 4).
- **Caso que lo detecta:** CP-2722, CP-2727, CP-2728, CP-2737.
- **Severidad:** media.
- **Descripción:** la diferencia de un mes se medía contra lo emitido: una bonificación confirmada con motivo volvía como cargo, y confirmar un provisorio corregido siempre dejaba la diferencia pendiente.
- **Corrección:** al aprobar, la liquidación guarda lo que correspondía por contrato (`approvedRentNet`, neto) y la diferencia se mide contra eso. Al confirmar un provisorio corregido, una casilla explícita, desmarcada, con el importe a la vista, decide si la diferencia con el definitivo se cobra en la próxima (`collectDifference`; la base es entonces el importe confirmado). Fuera de ese caso la casilla responde 400.
- **Prueba de regresión:** CP-2722, CP-2727 y CP-2728 en el e2e; CP-2737 en la pantalla.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (3.000 y 510 cobrados de vuelta, la casilla aceptada sin efecto) y pasa con la corrección; la prueba de la pantalla es nueva y pasa (29 nov).

## DEF-490 — Sin cobro retroactivo de lo emitido, la corrección cobra igual lo anterior a la aplicación

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** quinta revisión del cambio de DEF-426 (S2 y S3).
- **Caso que lo detecta:** CP-2723, CP-2724.
- **Severidad:** media.
- **Descripción:** con la convención `SinRetroactivo`, un ajuste aplicado tarde (5.600 en el ejemplo; 6.430,51 en el e2e) o el ajuste entero de un provisorio aplicado tarde (5.060) se cobraba por la cuenta de la corrección.
- **Corrección:** el ajuste siguiente termina la cobertura; un mes aprobado antes de que se aplicara el provisorio no se corrige sin cobro retroactivo.
- **Prueba de regresión:** CP-2723 y CP-2724 en el e2e; la prueba de propiedades.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección (29 nov).

## DEF-491 — Un cargo de diferencia cancelado se vuelve a cobrar, y uno cobrado por adelantado se cobra dos veces

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** quinta revisión del cambio de DEF-426 (S4).
- **Caso que lo detecta:** CP-2725.
- **Severidad:** media.
- **Descripción:** la cuenta solo sumaba los cargos pendientes: cancelar el cargo de un ajuste tardío o marcarlo cobrado por adelantado dejaba la diferencia entera para la próxima liquidación (5.060).
- **Corrección:** un cargo de ese mes cobrado por adelantado cuenta como cobrado; uno anulado deja el mes saldado (alguien decidió no cobrarlo).
- **Prueba de regresión:** CP-2725 en el e2e; la prueba de propiedades.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección (29 nov).

## DEF-492 — Dos generaciones simultáneas cobran la misma diferencia, y un saldo se cruza con el cobro

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** quinta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2731, CP-2732.
- **Severidad:** media.
- **Descripción:** la diferencia se contaba fuera de la transacción que crea la liquidación: el cron y una generación manual de dos meses distintos cobraban la misma diferencia (1.020 en lugar de 510), y saldar mientras se generaba dejaba el mes saldado y cobrado.
- **Corrección:** la generación bloquea primero la fila del contrato (`SELECT … FOR UPDATE` con la inmobiliaria) y cuenta y escribe las diferencias adentro; saldar, deshacer el saldo y convertir en cargo toman el mismo bloqueo.
- **Prueba de regresión:** CP-2731 y CP-2732 en el e2e, con una barrera que cruza los pedidos.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (cobrado dos veces; saldado y cobrado) y pasa con la corrección (29 nov).

## DEF-493 — Una diferencia pendiente sin próxima liquidación queda en silencio

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** quinta revisión del cambio de DEF-426 (S5).
- **Caso que lo detecta:** CP-2729, CP-2739.
- **Severidad:** media.
- **Descripción:** si el contrato terminaba, se rescindía o se entregaba, la diferencia quedaba pendiente sin que nadie la viera (solo en la pestaña de ajustes), y con el contrato terminado ni siquiera figuraba.
- **Corrección:** el informe dice si queda una próxima liquidación (`nextBillable`) y cuenta los meses emitidos aunque el contrato haya terminado; la ficha del contrato cerrado, el diálogo de rescisión y el egreso la muestran; Admin o Gerente la convierte en un cargo al inquilino (creado por el sistema, con su mes) o la da por saldada, con motivo.
- **Prueba de regresión:** CP-2729 en el e2e; CP-2739 en la pantalla.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección; la prueba de la pantalla es nueva y pasa (29 nov).

## DEF-494 — Bajas de la quinta revisión: crédito por el centro de carga sin control, informe incompleto y documentación del sello anterior

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** quinta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2726, CP-2730, CP-2735, CP-2736, CP-2738.
- **Severidad:** baja.
- **Descripción:** un importe negativo de cualquier clase bajaba la liquidación sin confirmación; el informe listaba en espera meses posteriores al fin del contrato, no distinguía un mes anulado después de cobrarse, se cortaba en el mes saldado y un saldo no se podía deshacer; las emitidas de un provisorio corregido aparecían como no conformes; ADR-0011, ADR-0010, el modelo de datos y CP-395 describían el sello anterior; una prueba tenía espacios no separables escritos tal cual.
- **Corrección:** un crédito al inquilino fuera de una devolución pide motivo y Admin o Gerente; el informe trae los meses anulados y saldados (con quién, cuándo y por qué), se devuelve completo y Admin deshace un saldo con motivo; dos saldos a la vez dan 409; `emittedNotConforming` deja afuera lo que resuelve la corrección; la documentación describe la cuenta mes por mes; los espacios se escriben con escapes.
- **Prueba de regresión:** CP-2726, CP-2730, CP-2735 y CP-2736 en el e2e; CP-2738 en la pantalla.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección; la prueba de la pantalla es nueva y pasa (29 nov).

## DEF-505 — El egreso vuelve a dejar pendiente una diferencia ya cobrada

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2741.
- **Severidad:** alta.
- **Descripción:** el egreso pasa los cargos pendientes a imputados sin escribir un renglón, y la cuenta solo contaba los cargos pendientes o cobrados por adelantado: convertida en cargo y cobrada en el egreso, la diferencia (8.000 en el ejemplo del revisor) volvía a figurar pendiente y la ficha ofrecía convertirla otra vez; lo mismo con el cargo tardío de un provisorio.
- **Corrección:** la cuenta toma como cobrado un cargo de ese mes pendiente, cobrado por adelantado o imputado (en una liquidación o en el egreso) y, como renglones, solo los de una corrección (origen `ContractAdjustment`).
- **Prueba de regresión:** CP-2741.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (la diferencia volvía a pendiente) y pasa con la corrección (29 nov).

## DEF-506 — Una corrección vieja en un borrador se pierde si el borrador se borra o se vuelve a generar

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2744, CP-2753.
- **Severidad:** media.
- **Descripción:** el relleno saldaba los meses de una corrección que estaba en un borrador: borrado o vuelto a generar, esos meses quedaban saldados y la diferencia (6.000 en el ejemplo) se perdía.
- **Corrección:** en un borrador o en revisión, el renglón se parte en uno por mes con su mes, por la diferencia mensual; si el importe se editó y no se puede repartir, se deja, se saldan los meses con un motivo de revisión y la prueba del mantenimiento lo lista.
- **Prueba de regresión:** CP-2744, CP-2753.
- **Evidencia rojo/verde:** el e2e y el ensayo fallaron con el relleno anterior y pasan con el nuevo (29 nov).
- **Actualización (29 nov):** la corrección vieja ya no se reparte (DEF-515): se cobra por su documento, como antes, y el mes se revisa a mano; CP-2744 se reemplazó por CP-2800.

## DEF-507 — Un ajuste aplicado tarde corta el tramo y el resultado depende del orden

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2743, CP-2751.
- **Severidad:** media.
- **Descripción:** el ajuste siguiente cortaba el tramo de un definitivo para todos los meses: aplicado tarde, un mes emitido con el provisorio perdía su corrección y cobraba 110.980,51 en lugar de 111.490,51.
- **Corrección:** un ajuste (o un convenio) corta el tramo solo para los meses aprobados después de aplicarse; con cobro retroactivo lo que corresponde es el contrato de hoy y el cargo tardío del ajuste se descuenta como cobrado, así que el mes cobra el alquiler del ajuste en cualquier orden.
- **Prueba de regresión:** CP-2743, CP-2751.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior en los dos órdenes y pasa con la corrección; la prueba de propiedades también (29 nov).

## DEF-508 — La casilla de cobrar la diferencia toma todo lo que tiene el borrador, con el signo cambiado

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2742, CP-2751.
- **Severidad:** media.
- **Descripción:** con la casilla, la base era lo emitido: una rebaja confirmada en el mismo borrador se revertía (marzo sumaba 96.030 en lugar de 91.030 en el ejemplo) y la casilla mostraba el importe con el signo opuesto; además se ofrecía cuando lo que cambió el alquiler era un convenio.
- **Corrección:** la casilla se ofrece solo si la liquidación salió con un provisorio y el mes está en el tramo de su definitivo; muestra el definitivo menos el provisorio, netos, con su signo; la base es lo que correspondía con el provisorio.
- **Prueba de regresión:** CP-2742, CP-2751.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección (29 nov).

## DEF-509 — Las liquidaciones aprobadas antes del cambio toman como base lo emitido, editado a mano

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2745.
- **Severidad:** media.
- **Descripción:** sin `approvedRentNet`, la base era lo emitido: una rebaja manual anterior al despliegue volvía como corrección (5.000 en el ejemplo).
- **Corrección:** para esas filas, la base es lo que generó el sistema: el provisorio si salieron con él; si no, la cuenta no las corrige. La prueba del mantenimiento las lista si tienen importes editados a mano.
- **Prueba de regresión:** CP-2745.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (5.060 en lugar de 510) y pasa con la corrección (29 nov).
- **Actualización (29 nov):** una liquidación aprobada antes del cambio ya no toma una base: queda fuera de la cuenta y se revisa a mano (DEF-515).

## DEF-510 — Liquidaciones salda un mes sin motivo anulando el cargo de su diferencia, y no se puede deshacer

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2746.
- **Severidad:** media.
- **Descripción:** anular un cargo estaba abierto a Liquidaciones sin motivo, y un cargo de diferencia anulado saldaba el mes para siempre.
- **Corrección:** el cargo de una diferencia lo anula Admin o Gerente, con motivo, y queda como saldo del mes con el cargo nombrado; deshacerlo es un borrado lógico con su historial y el mes vuelve a la cuenta.
- **Prueba de regresión:** CP-2746.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección; la prueba de la pantalla es nueva y pasa (29 nov).

## DEF-511 — El relleno de la migración adivina meses de los cargos viejos, no corta en el ajuste siguiente y aborta con un mes inválido

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2753.
- **Severidad:** baja.
- **Descripción:** el paso de los cargos sin mes saldaba de la fecha del ajuste al mes anterior al alta (de más o de menos), la serie de la corrección no se cortaba en el ajuste siguiente, y una descripción con «2026-13» abortaba la migración.
- **Corrección:** se toma la descripción con que el cargo se dio de alta (de la auditoría); si el mes no se deduce o es inválido, no se adivina ni se salda: la prueba del mantenimiento lo lista; la serie se corta en el ajuste siguiente.
- **Prueba de regresión:** CP-2753.
- **Evidencia rojo/verde:** el ensayo falló con el relleno anterior (abortó con el mes inválido; sin él, meses de más y cargos sin mes) y pasa con el nuevo (29 nov).
- **Actualización (29 nov):** la migración de relleno se quitó (DEF-515); CP-2753 se reemplazó por CP-2808.

## DEF-512 — Un convenio del mismo mes que el provisorio no corta el tramo, y la prueba del mantenimiento no es la de la generación

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2747, CP-2751.
- **Severidad:** baja.
- **Descripción:** el corte usaba «después del mes» y un convenio que fija el alquiler desde el mismo mes del provisorio no lo pisaba; `nextDifferences` listaba contratos que ya no se generan y no aplicaba antes el ajuste vencido.
- **Corrección:** un convenio desde el mismo mes corta el tramo; la prueba aplica en prueba el ajuste vencido del mes (con su cargo tardío), solo lista lo que se genera y suma la lista para revisar a mano.
- **Prueba de regresión:** CP-2747, CP-2751.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección; la prueba de propiedades cubre el convenio del mismo mes (29 nov).

## DEF-513 — El motivo de un crédito se pierde al editar, y una aprobada antes del cambio sin retroactivo cobra al enviarse

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2748, CP-2749.
- **Severidad:** baja.
- **Descripción:** el motivo de un crédito vivía en las notas y editar el importe lo pedía de nuevo (o se podía borrar); una Aprobada antes del despliegue y enviada después tomaba el envío como aprobación y, sin retroactivo, cobraba la corrección entera.
- **Corrección:** el motivo tiene su columna y se conserva; una liquidación aprobada antes del cambio que no salió con el provisorio no se corrige por esta vía.
- **Prueba de regresión:** CP-2748, CP-2749.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección (29 nov).

## DEF-514 — El cargo tardío de un ajuste cambia con un convenio retroactivo cargado después

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** sexta revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2750, CP-2751.
- **Severidad:** baja.
- **Descripción:** el cargo tardío se calculaba con las reglas de hoy: una bonificación del 10 % cargada después de emitir el mes lo bajaba a 4.095 (o le podía invertir el signo).
- **Corrección:** el cargo tardío se calcula con las reglas con que se aprobó el mes.
- **Prueba de regresión:** CP-2750, CP-2751.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior y pasa con la corrección (29 nov).

## DEF-515 — Los meses aprobados antes del cambio se corrigen solos con una base supuesta, y el relleno de la migración deduce meses leyendo descripciones

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** séptima revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2800, CP-2803.
- **Severidad:** alta.
- **Descripción:** para un mes aprobado antes del despliegue (sin la base guardada al aprobar), la cuenta suponía como base lo que generaba el sistema y lo corregía sola; un provisorio aplicado tarde le dejaba un cargo, y la migración de relleno saldaba meses, repartía renglones y deducía el mes de los cargos viejos leyendo descripciones (con una fila de auditoría que el sistema nunca escribe en la semilla del ensayo). Cualquier error de esas suposiciones se cobraba o acreditaba sin que nadie lo viera.
- **Corrección:** esos meses quedan fuera de la cuenta automática: ni la generación ni un cargo de ajuste tardío los tocan. Se listan «a revisar a mano» (la ficha del contrato y `toReview`) con el contrato, el mes, lo emitido, el provisorio y el definitivo, lo generado entonces y lo de hoy, los renglones y cargos que ya existen y una diferencia sugerida, marcada como sugerencia; Admin o Gerente los convierte en un cargo (importe editable, motivo) o los da por saldados, con quién, cuándo y por qué. La migración de relleno se quitó (solo existió en esta rama) y la semilla ya no inventa auditoría; los datos viejos quedan como están.
- **Prueba de regresión:** CP-2800, CP-2803, CP-2807, CP-2808, CP-2745 y la prueba de propiedades CP-2751.
- **Evidencia rojo/verde:** los e2e fallaron contra la versión anterior (diferencias listadas y cobradas por meses anteriores, sin la lista para revisar) y el ensayo falló con la migración anterior (verificaciones 02, 39, 40 y 48); la prueba de propiedades dio 5.845 y 5.765 roturas con el modelo anterior; con la corrección pasan (29 nov).

## DEF-516 — Sin retroactivo, un provisorio aplicado después de aprobar un mes entra en lo que le corresponde o lo saca de su tramo

- **Requisito afectado:** liquidación mensual; sin cobro retroactivo, un ajuste aplicado después de emitir un mes no lo cambia.
- **Origen:** séptima revisión del cambio de DEF-426 (R1, escenario N1).
- **Caso que lo detecta:** CP-2801, CP-2806.
- **Severidad:** media.
- **Descripción:** sin retroactivo, los ajustes visibles para un mes incluían cualquier provisorio, también uno aplicado después de aprobarlo: marzo cobraba 6.430,51 por un provisorio que no le tocaba. Y un provisorio corregido aplicado después cortaba el tramo del anterior: marzo dejaba de cobrar los 510 de diciembre (o cobraba 6.399,30).
- **Corrección:** sin retroactivo, a un mes le corresponden solo los ajustes aplicados hasta su aprobación y la cadena de su tramo (su provisorio y su definitivo); un provisorio aplicado después no lo cubre y el mes sigue en el tramo anterior.
- **Prueba de regresión:** CP-2801, CP-2806 y CP-2751.
- **Evidencia rojo/verde:** los e2e fallaron contra la versión anterior (6.430,51 y 6.399,30 en lugar de 0 y 510) y pasan con la corrección; la prueba de propiedades encontró el segundo caso (29 nov).

## DEF-517 — Un mes puede tener dos saldos vigentes, y anular un cargo de diferencia no toma el bloqueo del contrato

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** séptima revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2802.
- **Severidad:** media.
- **Descripción:** anular dos cargos de diferencia del mismo mes (el tardío y el de la diferencia), o saldar y después anular, dejaba dos saldos vigentes; deshacer revocaba uno solo. Anular no tomaba el bloqueo del contrato.
- **Corrección:** índice único sobre (contrato, mes, `active`), con `active` nulo al deshacer; anular un cargo de diferencia toma el bloqueo del contrato y, si el mes ya tiene un saldo vigente, responde 409 `MONTH_ALREADY_SETTLED`; la pantalla dice dónde deshacer el saldo.
- **Prueba de regresión:** CP-2802, CP-2808.
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (el segundo anular respondía 200) y pasa con la corrección; la prueba de la pantalla falló sin el aviso y pasa (29 nov).

## DEF-518 — Deshacer el saldo de un cargo de diferencia anulado no lo vuelve a cobrar, y fuera de un tramo no se ve para deshacerlo

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** séptima revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2805.
- **Severidad:** media.
- **Descripción:** deshacer el saldo que dejó anular un cargo de diferencia no reactivaba el cargo: fuera de un tramo (un cargo tardío) el mes quedaba por debajo de lo que corresponde, y ese saldo ni siquiera se veía en la ficha para deshacerlo.
- **Corrección:** deshacer un saldo que nació de anular un cargo vuelve el cargo a pendiente (el mes queda como antes de anularlo), dentro o fuera de un tramo; el informe del contrato muestra como saldados también los de fuera de un tramo, con el ajuste que dejó el cargo.
- **Prueba de regresión:** CP-2805, CP-2802 y CP-2746 (ahora el mes vuelve con el cargo: pendiente solo la corrección).
- **Evidencia rojo/verde:** el e2e falló contra la versión anterior (el cargo seguía anulado) y pasa con la corrección (29 nov).

## DEF-519 — La prueba del mantenimiento ensaya un solo ajuste vencido y lista contratos inactivos

- **Requisito afectado:** despliegue; lo que se revisa antes de generar es lo que la generación hace.
- **Origen:** séptima revisión del cambio de DEF-426 (B4).
- **Caso que lo detecta:** CP-2804.
- **Severidad:** baja.
- **Descripción:** `nextDifferences` ensayaba solo el primer ajuste vencido (la generación aplica todos) y listaba contratos inactivos cuyo armado no se salteaba.
- **Corrección:** la prueba calcula en orden todos los ajustes vencidos hasta el mes que se generaría, cada uno desde el alquiler que dejó el anterior, con sus cargos tardíos, y solo lista los contratos activos, como la generación.
- **Prueba de regresión:** CP-2804, CP-2747.
- **Evidencia rojo/verde:** la prueba unitaria falló contra la versión anterior (no existía el cálculo de todos los vencidos) y pasa con la corrección (29 nov).

## DEF-520 — La sugerencia de un mes a revisar no descuenta lo cobrado por el mecanismo anterior y la pantalla la pone ya cargada

- **Requisito afectado:** liquidación mensual; el inquilino paga por cada mes lo que corresponde, una sola vez.
- **Origen:** octava revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2810, CP-2803.
- **Severidad:** media.
- **Descripción:** la diferencia sugerida restaba solo lo cobrado con mes, y el diálogo de cargo la traía cargada. Con un renglón viejo de 6.000 (marzo a mayo) en la Enviada de junio, cada mes sugería 2.000 y aceptar las tres volvía a cobrar 6.000; con un cargo tardío viejo de 10.000 sugería 12.000 en lugar de 2.000. «Ya hay» repetía todo el contrato en cada mes.
- **Corrección:** lo del mecanismo anterior se atribuye al mes que le corresponde (el renglón de la corrección, a los meses entre la fecha del ajuste y el mes anterior al de su liquidación no anulada, a razón de definitivo − provisorio, si su importe coincide; el cargo tardío, al mes que dice su descripción) y se descuenta, mostrado por mes como «probablemente ya cobrado por <documento>»; lo que no se puede atribuir queda como posible. Si hay algo viejo atribuido o posible, el diálogo no trae el importe: muestra el cálculo y exige escribirlo. Los meses sin nada que revisar no se listan; los que lo anterior cubre se saldan en 0 de a varios con un motivo común.
- **Prueba de regresión:** CP-2800, CP-2803, CP-2810, CP-2815, CP-2816.
- **Evidencia rojo/verde:** los e2e y las pruebas de la pantalla fallaron contra la versión anterior (sugerencias de 510 y 5.060, importe cargado) y pasan con la corrección (29 nov).

## DEF-521 — La prueba del mantenimiento no lista la última liquidación de un contrato que termina ni saltea como la generación un ajuste sin índices

- **Requisito afectado:** despliegue; lo que se revisa antes de generar es lo que la generación hace.
- **Origen:** octava revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2811, CP-2809.
- **Severidad:** baja.
- **Descripción:** la prueba solo miraba contratos activos (la generación también liquida los que terminan, hasta su fin real), y si un ajuste vencido no se podía calcular no ensayaba ninguno, mientras la generación saltea ese y aplica los demás.
- **Corrección:** la prueba usa el mismo filtro de contratos que la generación (una sola función) y, como `applyDueAdjustments`, saltea el ajuste sin índices (o que bajaría el alquiler) y sigue con los demás; solo ensaya ajustes en un contrato activo.
- **Prueba de regresión:** CP-2809, CP-2811.
- **Evidencia rojo/verde:** la prueba unitaria y el e2e fallaron contra la versión anterior y pasan con la corrección (29 nov).

## DEF-522 — Un cargo de diferencia creado o reactivado después del egreso queda sin dónde cobrarse, sin aviso de meses a revisar y con la lista abierta a cualquiera

- **Requisito afectado:** liquidación mensual y egreso; nada queda dado por cobrado sin cobrarse.
- **Origen:** octava revisión del cambio de DEF-426 (N6 y bajos).
- **Caso que lo detecta:** CP-2812, CP-2813, CP-2814.
- **Severidad:** baja.
- **Descripción:** convertir un mes en cargo, o deshacer un saldo que reactiva un cargo, con el contrato sin próxima liquidación y el egreso confirmado dejaba un cargo pendiente que nadie cobraría y que la cuenta daba por cobrado. Aplicar un ajuste o generar no avisaba los meses anteriores al cambio que quedaban para revisar. La lista a revisar no tenía roles y, sin `contractId`, tomaba el primer contrato.
- **Corrección:** en ese caso responde 409 `NO_PLACE_TO_COLLECT` con qué hacer (registrar el cobro por fuera y saldarlo con motivo); aplicar ajustes y generar devuelven `legacyToReview` y las pantallas lo avisan con el enlace al contrato; la lista tiene los roles de liquidaciones (con Lectura) y valida el contrato (400 o 404).
- **Prueba de regresión:** CP-2812, CP-2813, CP-2814 y, para la corrección automática (novena revisión), CP-2821: su resultado trae `legacyToReview` y avisa a Admin y Gerente.
- **Evidencia rojo/verde:** los e2e y las pruebas de pantalla fallaron contra la versión anterior y pasan con la corrección (29 nov).

## DEF-540 — El mes de la entrega, emitido por el mes entero, se mide contra el mes prorrateado y propone un crédito por los días no ocupados

- **Requisito afectado:** liquidación mensual; la entrega deja como estaba una liquidación ya emitida y la corrección de un provisorio mide solo el índice.
- **Origen:** novena revisión del cambio de DEF-426.
- **Caso que lo detecta:** CP-2817, CP-2818, CP-2820.
- **Severidad:** media.
- **Descripción:** con la entrega registrada después de aprobar el mes de la entrega, la cuenta armaba lo que corresponde con el fin real actual: un mes del tramo de un definitivo aprobado por 112.000 quedaba con −74.667 pendientes «a favor del inquilino», y el cierre ofrecía convertirlo en cargo. Lo mismo pasaba en la sugerencia de un mes anterior al cambio y en el cargo de un ajuste tardío.
- **Corrección:** un mes ya emitido se arma con el fin que tenía al aprobarlo: si la entrega (fin real dentro de ese mes) se registró después de aprobarlo, por el mes entero; si se registró antes, prorrateado con esa fecha. Vale para la cuenta, la lista a revisar y el cargo de un ajuste tardío.
- **Prueba de regresión:** CP-2817 a CP-2820.
- **Evidencia rojo/verde:** los e2e de la entrega posterior fallaron contra la versión anterior (−70.659,68 y −71.169,68; sugerencia prorrateada) y pasan con la corrección; el de la entrega anterior (CP-2819) ya pasaba y queda como guarda (29 nov).


## DEF-545 — Un importe escrito con punto de miles en español se leía como decimal

- **Requisito afectado:** que lo escrito en un campo de importe sea lo que se guarda.
- **Origen:** revisión de las fichas de propiedad, persona y proveedor.
- **Caso que lo detecta:** CP-2930.
- **Severidad:** alta.
- **Resultado obtenido:** según la familia de formularios. Los índices (formulario y pegado), los honorarios, las partes de locadores y de ventas, los porcentajes de titularidad y los valores por defecto leían «1.500» como 1,5 sin aviso. La caja, las cuentas de locadores, las boletas, los depósitos, las renovaciones y el alquiler de un contrato rechazaban «1.500» (más de 2 decimales), leían «1.50» como 1,5 y no aceptaban separador de miles.
- **Causa raíz:** `toDecimalString` reemplaza la primera coma por punto y no distingue el idioma.
- **Corrección:** todos esos formularios usan `readUserNumber` (vía `lib/amount-input`); el envío es siempre un decimal en texto con punto. En los campos que no son dinero un único grupo de tres cifras («25.123» en español) se rechaza por ambiguo, y cada perfil se prueba contra el esquema de la API.
- **Prueba de regresión:** CP-2930, CP-2931, CP-2932, CP-2933, CP-2952, CP-3032, CP-3033.
- **Evidencia:** vitest de la web en local.

## DEF-546 — «65.5» en español se aceptaba como 65,5 en porcentajes y honorarios

- **Requisito afectado:** rechazar lo ambiguo en vez de adivinar.
- **Origen:** revisión de las fichas.
- **Caso que lo detecta:** CP-2940.
- **Severidad:** media.
- **Resultado obtenido:** porcentajes de comisión, de locadores, de honorarios y reglas de punitorios aceptaban «65.5» en español; algunos campos de número lo leían como 655.
- **Causa raíz:** cada formulario normalizaba con su propio `replace(',', '.')`.
- **Corrección:** el lector rechaza el valor ambiguo con un mensaje que trae el ejemplo del idioma activo.
- **Prueba de regresión:** CP-2940, CP-2941, CP-2942, CP-2944.
- **Evidencia:** vitest de la web en local.

## DEF-547 — Los campos numéricos del navegador leían «1.500» como 1,5

- **Requisito afectado:** igual al anterior, en los campos `type="number"`.
- **Origen:** revisión de las fichas.
- **Caso que lo detecta:** CP-2940, CP-2960.
- **Severidad:** media.
- **Resultado obtenido:** comisión del contrato, depósito (cuotas y días), porcentaje de ajuste, garantías y el filtro de precios del sitio público dependían de cómo el navegador interpreta un campo de número.
- **Causa raíz:** `<input type="number">` para dinero y porcentajes.
- **Corrección:** campo de texto con el lector de números; la prueba CP-2960 impide volver a ponerlos.
- **Prueba de regresión:** CP-2940, CP-2960.
- **Evidencia:** vitest de la web en local.

## DEF-548 — Importes enviados a la API como número de coma flotante

- **Requisito afectado:** importes sin pérdida de precisión.
- **Origen:** revisión de las fichas.
- **Caso que lo detecta:** CP-2940.
- **Severidad:** baja.
- **Resultado obtenido:** el monto fijo y los gastos de administración de la comisión, el reparto de partes de una venta (suma con `Math.round(Number(...) * 10000)`) y los centavos del arqueo pasaban por `Number`.
- **Causa raíz:** conversiones a número en el formulario.
- **Corrección:** texto decimal exacto de punta a punta; los centavos salen de las cifras. El alta de un servicio de la propiedad sigue mandando un número porque su esquema en la API lo exige (anotado, no cambiado en esta rama).
- **Prueba de regresión:** CP-2933, CP-2940.
- **Evidencia:** vitest de la web en local.

## DEF-549 — Un valor guardado se mostraba en un formato que el lector rechaza

- **Requisito afectado:** ida y vuelta exacta al editar.
- **Origen:** pruebas de esta corrección.
- **Caso que lo detecta:** CP-2962, CP-2952.
- **Severidad:** media.
- **Resultado obtenido:** el pago propuesto al locador, la entrega de custodia y la propuesta de honorarios cargaban `46000.00` en el campo; en español el lector lo rechaza y no se podía enviar sin retocarlo.
- **Causa raíz:** el valor de la API se ponía tal cual en el campo.
- **Corrección:** `editableAmount` muestra el valor guardado en el idioma y se lee igual; guardar sin tocar no cambia el valor.
- **Prueba de regresión:** CP-2952, CP-2962.
- **Evidencia:** vitest de la web en local.
## DEF-550 — Rescindir no se ocupaba de los meses posteriores: el borrador del mes siguiente quedaba vivo y aprobable

- **Requisito afectado:** liquidaciones y cierre del contrato (dinero).
- **Origen:** despliegue de `61f0e86a` en el ambiente de demostración, prueba por HTTP (D1); en demo ya había un caso real.
- **Casos que lo detectan:** CP-2970 a CP-2983.
- **Severidad:** alta (se podía emitir y cobrar un mes entero posterior al fin del contrato).
- **Resultado obtenido:** `POST /contracts/:id/terminate` dejaba el contrato Rescindido sin fecha, sin motivo y sin fin real (`actualEndDate` nulo), no prorrateaba el mes y no miraba las liquidaciones: el borrador de diciembre de un contrato rescindido en noviembre seguía en 90 000 y pasaba a Revisión y Aprobada con 200. Un rescindido tampoco liquidaba el mes de la rescisión si no estaba generado, y se podía rescindir un Vencido ya cerrado por la entrega.
- **Causa raíz:** la rescisión era un cambio de estado; las reglas del fin real (piso del último período emitido, borradores posteriores, prorrateo del mes) vivían solo en la entrega.
- **Corrección** (con la regla final de DEF-556): la rescisión y la entrega comparten la evaluación del fin (`contracts/contract-end.ts`). La rescisión pide fecha efectiva (hoy por defecto, nunca futura) y motivo, los guarda (`terminationDate`, `terminationReason`) y fija el fin real; responde 409 `TERMINATION_TOO_EARLY` (con el mínimo y la liquidación que lo fija) o `CONTRACT_HAS_DRAFT_SETTLEMENTS` (con la lista), recalcula prorrateado el borrador del mes (`recalculateDraftRent`), informa el mes ya emitido y el alquiler cargado a mano, y audita (`termination`). Vale desde Activo o Vencido sin decisión. La generación liquida el último mes de un rescindido hasta su fin real. La rescisión fija el fin de la facturación; las llaves se registran en el mismo diálogo o después con la entrega, que no lo mueve (ADR-0023, ver DEF-556). `GET /contracts/:id/terminate/preview` dice antes qué pasa con cada liquidación, y el diálogo de la web lo muestra. Datos de antes: la migración `20261130002519` fecha los rescindidos cuya auditoría del pedido lo respalda y sin liquidaciones que lo contradigan; los demás se listan con la consulta de `docs/despliegue.md`, la ficha avisa de sus borradores posteriores con «Anular», y un borrador posterior al fin de un contrato cerrado no pasa a Revisión, Aprobada ni Enviada (409 `SETTLEMENT_AFTER_CONTRACT_END`).
- **Prueba de regresión:** CP-2970 a CP-2984; verificación de ensayo 51.
- **Evidencia:** CP-2970 a CP-2982 fallaron sin la corrección (la rescisión respondía 201 y dejaba el borrador de diciembre en 90 000).

## DEF-551 — Una invitación al portal anterior seguía sirviendo después de aceptar una más nueva

- **Requisito afectado:** acceso al portal del inquilino (seguridad).
- **Origen:** despliegue en el ambiente de demostración (D3).
- **Casos que lo detectan:** CP-2985 a CP-2989.
- **Severidad:** baja.
- **Resultado obtenido:** con dos invitaciones a la misma persona, definir la contraseña con la segunda y después con la primera respondía 200 y cambiaba la contraseña. Lo mismo pasaba con dos enlaces de contraseña del equipo emitidos a la vez, y una invitación del equipo a un correo que ya se había usado en otra inmobiliaria seguía pendiente.
- **Causa raíz:** cada invitación o enlace se reclamaba solo; nada vencía a los demás pendientes de la misma persona o correo.
- **Corrección:** emitir una invitación al portal vence las pendientes de la persona (con la persona bloqueada); aceptarla vence las demás y cierra las sesiones anteriores del portal en la misma transacción; usar un enlace de contraseña vence los demás de esa persona; aceptar la invitación de un correo vence las demás pendientes de ese correo. Ninguna se reclama ya vencida. El portal no tiene enlace de restablecer contraseña: se vuelve a invitar.
- **Prueba de regresión:** CP-2985 a CP-2989.
- **Evidencia:** CP-2985 a CP-2989 fallaron sin la corrección.

## DEF-552 — Los dos validadores del CUIT no coincidían con resto 1

- **Requisito afectado:** datos fiscales de personas, inmobiliaria, emisores y receptores.
- **Origen:** lectura del código durante el despliegue en demo.
- **Casos que lo detectan:** CP-2997, CP-2998.
- **Severidad:** baja.
- **Resultado obtenido:** `isValidCuit` (facturación) aceptaba 9 como verificador con resto 1 y `validateCuit` (personas, inmobiliaria, importadores) lo rechazaba; la web de emisores tenía una tercera copia.
- **Causa raíz:** dos implementaciones del mismo algoritmo con distinto caso especial.
- **Corrección:** una sola función, `isValidCuit` en `packages/shared/src/cuit.ts`, la estricta: con resto 1 el número no es válido (ARCA cambia el prefijo, y con el prefijo nuevo el resto ya no es 1). Ni el repo ni la bibliografía de la tesis citan una fuente oficial del caso especial, así que se adoptó la regla que no acepta un número dudoso. La usan la API, la web y los importadores; `validateCuit` ya no existe. Los CUIT de prueba de la facturación que solo validaban con la regla anterior pasaron a números válidos; ningún CUIT de las semillas ni de los datos de ensayo cambia de resultado.
- **Decisión pendiente:** CP-1923 (DEF-286) había fijado «resto 1 lleva 9, como informa ARCA» sin citar la fuente. Si se confirma con ARCA que emite números con resto 1 y verificador 9, se cambia la regla única en un solo lugar.
- **Prueba de regresión:** CP-2997, CP-2998, CP-1923.
- **Evidencia:** CP-2997 falló sin la corrección (resto 1 con 9 validaba y `validateCuit` existía).

## DEF-553 — No se podía eliminar a una persona de un contrato Vencido ya cerrado por la entrega

- **Requisito afectado:** eliminación lógica de personas (ADR-0020).
- **Origen:** despliegue en el ambiente de demostración (anomalía al limpiar los datos de prueba).
- **Casos que lo detectan:** CP-2990 a CP-2995.
- **Severidad:** media.
- **Resultado obtenido:** 409 `PERSON_HAS_OPEN_CONTRACTS` para el inquilino y el locador de un contrato entregado, sin nada pendiente; lo mismo para su propiedad (`PROPERTY_HAS_ACTIVE_CONTRACTS`).
- **Causa raíz:** el bloqueo tomaba todo contrato Vencido como abierto; el plan de la eliminación lógica (§15) no dice que un Vencido cerrado bloquee, y el estado «Vencido con fecha de cierre» (la entrega) no se había considerado.
- **Corrección:** un contrato abierto es Activo, Borrador o Vencido sin cerrar (sigue activo o sin fecha de cierre). Un contrato cerrado no bloquea por sí solo; siguen bloqueando las liquidaciones impagas, el saldo, las llaves y, nuevo, el depósito sin devolver al inquilino (409 `PERSON_HAS_PENDING_DEPOSIT`). La persona eliminada sigue visible en el contrato.
- **Prueba de regresión:** CP-2990 a CP-2995.
- **Evidencia:** CP-2990 y CP-2992 a CP-2994 fallaron sin la corrección (`PERSON_HAS_OPEN_CONTRACTS`).

## DEF-554 — El envío programado de un estado de cuenta sin locador respondía VALIDATION_ERROR

- **Requisito afectado:** envíos programados de reportes.
- **Origen:** despliegue en el ambiente de demostración.
- **Caso que lo detecta:** CP-2996.
- **Severidad:** baja.
- **Resultado obtenido:** 400 `VALIDATION_ERROR` genérico; `docs/api.md` documenta 400 `REPORT_FILTERS_INVALID` con `fields`, que es lo que da la edición.
- **Causa raíz:** el esquema del alta valida los filtros que exige cada reporte y el controlador convertía todo error del esquema en `VALIDATION_ERROR`.
- **Corrección:** si lo único que falla son los filtros del reporte, el alta responde `REPORT_FILTERS_INVALID` con los campos; cualquier otro dato mal escrito sigue siendo `VALIDATION_ERROR`.
- **Prueba de regresión:** CP-2996.
- **Evidencia:** CP-2996 falló sin la corrección.

## DEF-555 — Un rescindido de antes con prórroga de palabra se liquidaba todos los meses hasta la prórroga

- **Requisito afectado:** liquidaciones (dinero).
- **Origen:** revisión independiente del cambio de la rescisión (R1).
- **Casos que lo detectan:** CP-3004, CP-3010.
- **Severidad:** alta.
- **Resultado obtenido:** con la generación nueva de los rescindidos, un contrato prorrogado de palabra hasta 2028 y rescindido con la rescisión anterior (que no tocaba el fin real) generaba cada mes una liquidación por el mes entero, y el control de las transiciones la dejaba aprobar.
- **Causa raíz:** el fin que se factura de un rescindido sin fecha de rescisión era su fin real, que podía ser una prórroga futura.
- **Corrección:** una sola función (`billingEndDate`) decide el fin que se factura: para un rescindido sin `terminationDate`, el menor entre su fin real y el día de su cierre en Buenos Aires; la usan la generación, el recálculo, el control de las transiciones y la cuenta de diferencias de alquiler (`endAsApproved`: un mes emitido antes de la rescisión se compara por el mes entero, como el de la entrega; CP-3011, CP-3012). La migración fecha también a estos contratos con la misma evidencia de auditoría, baja el fin real a ese día y guarda el anterior en la auditoría.
- **Prueba de regresión:** CP-3004, CP-3010, `contract-end.spec.ts`.
- **Evidencia:** CP-3004 y la verificación 51 fallaron sin la corrección (la generación creaba diciembre y enero; el prorrogado no bajaba su fin).

## DEF-556 — La entrega posterior a la rescisión dejaba días sin cobrar o facturados dos veces

- **Requisito afectado:** liquidaciones y ocupación de la propiedad (dinero).
- **Origen:** revisión independiente del cambio de la rescisión (R2 y R3).
- **Casos que lo detectan:** CP-2977, CP-2978, CP-2999 a CP-3002.
- **Severidad:** media.
- **Resultado obtenido:** la primera versión corría el fin real a la entrega: con el mes de la rescisión ya emitido los días hasta la entrega no se cobraban (una sola liquidación por mes) y nadie lo veía; y como la rescisión liberaba la propiedad sin las llaves, se podía activar otro alquiler y los mismos días quedaban facturados a dos inquilinos.
- **Causa raíz:** dos fechas (rescisión y entrega) para un solo fin, y la propiedad liberada antes de que volvieran las llaves.
- **Decisión y corrección (ADR-0023, reescrito):** la rescisión fija el fin de la facturación. El diálogo pregunta si las llaves volvieron: si sí, guarda la entrega y libera la propiedad; si no, el contrato queda pendiente de entrega, la propiedad sigue ocupada (no se activa otro alquiler) y cuenta como abierto para las bajas. «Registrar entrega» de un rescindido libera la propiedad sin tocar el fin ni las liquidaciones e informa los días de ocupación posteriores con un importe sugerido; Admin o Gerente pueden crear el cargo al inquilino (importe editable y motivo), que toma el egreso; con el egreso confirmado se rechaza con qué hacer. Deshacer la entrega vuelve a ocupar la propiedad con control de superposición. La migración completa la entrega de los rescindidos de antes solo si de hecho se entregaron. Después de la revisión: deshacer la entrega responde 409 `POST_TERMINATION_CHARGE_PENDING` mientras viva el cargo por ocupación calculado con ella (se anula primero), y el importador en lote usa la misma regla de superposición que la API (`occupyingRentalsWhere`), que incluye al rescindido pendiente de entrega.
- **Prueba de regresión:** CP-2977, CP-2978, CP-2999 a CP-3002, CP-3009, CP-3010, CP-3013, CP-3014.
- **Evidencia:** CP-2977, CP-2978 y CP-2999 a CP-3002 fallaron sin la corrección.

## DEF-557 — Una aprobación simultánea dejaba el mes de la rescisión por el mes entero

- **Requisito afectado:** liquidaciones (dinero).
- **Origen:** revisión independiente del cambio de la rescisión (R4).
- **Caso que lo detecta:** CP-3003.
- **Severidad:** media.
- **Resultado obtenido:** si la aprobación de noviembre ganaba el bloqueo de esa liquidación mientras se rescindía el 10/11, la rescisión respondía 201 con noviembre aprobado por 90 000 (solo lo listaba en `keptPeriods`), aunque la vista previa había dicho «se prorratea».
- **Causa raíz:** el recálculo dejaba como estaba una liquidación que había dejado de ser editable, y la rescisión seguía.
- **Corrección:** si el borrador del mes que la evaluación daba por prorrateado dejó de ser editable, la rescisión se deshace con 409 `TERMINATION_SETTLEMENT_CHANGED` y la liquidación. Uno con el alquiler cargado a mano, o que el armado ya no prorratea, sigue y la pantalla lo informa.
- **Prueba de regresión:** CP-3003; CP-2981 dejó de ser un `Promise.all` sin barrera.
- **Evidencia:** CP-3003 falló sin la corrección (201).

## DEF-558 — La gracia del refresco del portal entregaba la sesión nueva a un token revocado en bloque

- **Requisito afectado:** acceso al portal (seguridad).
- **Origen:** revisión independiente del cambio (R5).
- **Caso que lo detecta:** CP-3005.
- **Severidad:** media.
- **Resultado obtenido:** con un token robado, si la persona definía otra contraseña y el atacante refrescaba dentro de los 10 s, recibía un token de acceso y la sesión nueva de la persona.
- **Causa raíz:** la gracia aceptaba como sucesor cualquier token vivo de la persona creado después del presentado, aunque el presentado hubiera sido revocado en bloque.
- **Corrección:** toda revocación en bloque de sesiones del portal (definir o cambiar la contraseña, aceptar una invitación, la baja de la persona, desactivar el acceso, salir y la reutilización) revoca las vivas y vence todas, también las ya rotadas (`revokePortalSessions`); la gracia exige que el token presentado no haya vencido, y uno vencido responde 401 sin cortar la sesión nueva. Un token rotado normalmente conserva su vencimiento y su gracia. El refresco del equipo no tiene gracia: un token ya rotado revoca todos los de la persona, así que no tenía el mismo hueco.
- **Prueba de regresión:** CP-3005.
- **Evidencia:** CP-3005 falló sin la corrección (200 con la sesión nueva).

## DEF-559 — Aceptaciones simultáneas de invitaciones, la invitación vencida sin motivo y la baja con un rescindido sin entrega

- **Requisito afectado:** acceso, equipo y eliminación lógica.
- **Origen:** revisión independiente del cambio (hallazgos bajos).
- **Casos que lo detectan:** CP-3006 a CP-3008, CP-2995.
- **Severidad:** baja.
- **Resultado obtenido:** dos aceptaciones a la vez de invitaciones distintas de la misma persona (o del mismo correo) se interbloqueaban y una respondía 409 `LOCK_CONFLICT`; la inmobiliaria cuya invitación vencía porque el correo aceptó otra la veía vencida sin explicación; un rescindido sin las llaves no bloqueaba la baja de sus personas ni de la propiedad.
- **Corrección:** aceptar una invitación al portal bloquea primero a la persona; aceptar una del equipo bloquea primero, ordenadas por id, todas las pendientes del correo; una vencida por eso aparece con `invitationExpiredReason: EMAIL_REGISTERED`; un rescindido pendiente de entrega cuenta como contrato abierto y como propiedad ocupada en la tendencia del panel (CP-3015). La vista previa de la rescisión no puede saber si el armado salteará el mes: si pasa, la pantalla lo informa después («No se recalculó»).
- **Prueba de regresión:** CP-3006 a CP-3009, CP-2995.
- **Evidencia:** CP-3006, CP-3007 (409 `LOCK_CONFLICT`) y CP-2989 con el motivo fallaron sin la corrección.


## DEF-580 — El trabajo de integración de la API corría todas las suites en serie y superó su tiempo máximo

- **Requisito afectado:** integración continua de cada cambio con todos sus chequeos obligatorios (OE-4); meta de duración del pipeline (`09-metricas.md`).
- **Origen:** dos corridas simultáneas del 30 de noviembre de 2026 superaron los 40 minutos del trabajo «API E2E Tests» y se cancelaron, una de ellas la de `main`.
- **Caso que lo detecta:** CP-3209.
- **Severidad:** media (defecto de proceso: no afecta al producto, pero deja commits sin resultado y cada vuelta de CI tardaba unos 42 minutos).
- **Resultado obtenido:** las 92 suites e2e corrían en un solo trabajo, en serie, contra un PostgreSQL de servicio: 2.088 s de pruebas en la corrida de `d97ce7d` (35,6 minutos el trabajo) frente a un tope de 40. Cada suite nueva lo acercaba al tope. Además, un merge a `main` cancelaba la corrida del commit anterior de `main`, que quedaba sin resultado.
- **Causa raíz:** el trabajo de integración no estaba repartido (la deuda ya anotada en las mediciones de noviembre de `09-metricas.md`), y el grupo de concurrencia era el mismo para todos los commits de `main`.
- **Corrección:** el e2e corre en tres tandas en paralelo («API E2E (tanda n de 3)»), cada una con su base y los mismos pasos de preparación, con `jest --shard=n/3`; un trabajo final con el nombre exacto del chequeo obligatorio, «API E2E Tests», falla si alguna tanda no terminó bien y se saltea, como antes, si fallan las unitarias. Cada tanda sube su cobertura y el trabajo de Sonar las une. En `main` cada commit tiene su propio grupo de concurrencia; en los pedidos se sigue cancelando la corrida anterior de la misma rama (`docs/pruebas.md`, «Integración continua»).
- **Prueba de regresión:** CP-3200 a CP-3209.
- **Evidencia:** reparto, tiempos estimados con la corrida de `d97ce7d`, YAML validado y una tanda completa en local (CP-3200 a CP-3204); en GitHub, la corrida del pedido #278 sobre `c061bcae`: tres tandas y «API E2E Tests» en verde, tandas de 16,4, 11,4 y 10 minutos, pipeline de 29 minutos hasta el trabajo final y la misma cobertura en el análisis de calidad (CP-3205, CP-3208, CP-3209). Pendientes: una tanda en rojo, las unitarias en rojo y la concurrencia en `main` (CP-3206, CP-3207, CP-3209).

## DEF-575 — El cobro, los renglones manuales y las compensaciones de una liquidación leían el importe sin idioma

- **Requisito afectado:** los importes se leen como se escriben en el idioma de la pantalla.
- **Origen:** revisión de lo que había quedado con la función vieja.
- **Caso que lo detecta:** CP-3150, CP-3153.
- **Severidad:** alta (es el cobro de un alquiler).
- **Resultado obtenido:** el monto del cobro era un `<input type="number">` y el importe de un renglón o de una compensación pasaba por `toDecimalString`: en español «1.500» terminaba como 1,5 o se rechazaba, y el saldo propuesto se cargaba en el formato de la API.
- **Causa raíz:** lectura sin idioma y valores de la API puestos tal cual en el campo.
- **Corrección:** `AmountInput` con el perfil de dinero y la moneda de la liquidación; `editableAmount` para lo propuesto; un solo aviso por error.
- **Prueba de regresión:** CP-3150 a CP-3154, CP-3159.
- **Evidencia:** los casos CP-3150 y CP-3153 fallaron en local contra el código anterior y pasan después (vitest de la web).

## DEF-576 — El alta rápida y la carga masiva de cargos leían el importe sin idioma

- **Requisito afectado:** los importes se leen como se escriben en el idioma de la pantalla; la planilla pegada con «1.500,00» da 1500.00.
- **Origen:** revisión de lo que había quedado con la función vieja.
- **Caso que lo detecta:** CP-3155, CP-3156.
- **Severidad:** alta.
- **Resultado obtenido:** `parseChargeAmount` pasaba por `toDecimalString`: «1.500,00» pegado desde una planilla se rechazaba y «1,5» valía en cualquier idioma; la grilla sin `spec` conservaba esa lectura.
- **Causa raíz:** lectura sin idioma y columna decimal sin perfil.
- **Corrección:** `readChargeAmount` y `chargeAmountIssue` con el perfil de dinero con signo; la columna de importe declara su perfil; lo pegado no se reinterpreta. Cero sigue rechazado y los créditos siguen las reglas de `main`.
- **Prueba de regresión:** CP-3155, CP-3156, CP-3162, CP-3163.
- **Evidencia:** CP-3155 y CP-3156 fallaron en local contra el código anterior y pasan después (vitest de la web).

## DEF-577 — La diferencia de alquiler se convertía en cargo con el texto del importe sin leer

- **Requisito afectado:** el importe del cargo es el decimal canónico; la sugerencia se edita y vuelve igual.
- **Origen:** revisión de lo que había quedado con la función vieja.
- **Caso que lo detecta:** CP-3157, CP-3158.
- **Severidad:** media.
- **Resultado obtenido:** el diálogo mandaba el texto escrito sin leerlo («1.500,50» llegaba tal cual a la API) y precargaba la sugerencia en el formato de la API.
- **Causa raíz:** campo de texto sin lector y valor de la API puesto tal cual.
- **Corrección:** `AmountInput` con el perfil del cargo, `readChargeAmount` al enviar y `editableAmount` en la sugerencia. No cambia qué diferencia se cobra ni cuándo: solo cómo se lee y se muestra el número.
- **Prueba de regresión:** CP-3157, CP-3158.
- **Evidencia:** ambos fallaron en local contra el código anterior y pasan después (vitest de la web).

## DEF-578 — Compensación, pago de reparaciones y renovación no sabían la moneda del campo

- **Requisito afectado:** un símbolo de moneda se acepta solo si el campo conoce su moneda y es el suyo.
- **Origen:** pendiente de la corrección anterior de símbolos de moneda.
- **Caso que lo detecta:** CP-3159, CP-3152.
- **Severidad:** baja.
- **Resultado obtenido:** esos formularios rechazaban todo símbolo, incluso el de su propia moneda.
- **Causa raíz:** el esquema no recibía la moneda.
- **Corrección:** `useZodForm` pasa la moneda al esquema (una por campo en la renovación: la del contrato para el alquiler y la elegida para el honorario).
- **Prueba de regresión:** CP-3159.
- **Evidencia:** vitest de la web en local.

## DEF-579 — Quedaban funciones obsoletas que se saltaban el lector

- **Requisito afectado:** un único lector de números en toda la web.
- **Origen:** la prueba estática CP-2960 listaba pendientes.
- **Caso que lo detecta:** CP-3161.
- **Severidad:** baja.
- **Resultado obtenido:** `parsePositiveAmount`, `parseChargeAmount`, `toDecimalString` y la rama sin `spec` de la grilla seguían disponibles para quien las usara.
- **Causa raíz:** estaban reservadas por otra rama.
- **Corrección:** se eliminaron con sus pruebas; `parseRate` y `convertedAmount` piden siempre el idioma; la prueba estática ya no admite pendientes.
- **Prueba de regresión:** CP-3161, CP-3162.
- **Evidencia:** vitest de la web en local.

## DEF-565 — Lo eliminado no se puede restaurar: una persona, propiedad, interesado o proveedor eliminado por error hay que cargarlo otra vez

- **Requisito afectado:** eliminación lógica recuperable (revisión del profesor); ADR-0020.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3090, CP-3095, CP-3097, CP-3100.
- **Severidad:** alta.
- **Descripción:** la baja lógica dejaba el registro con `deletedAt`, pero no había ninguna ruta ni pantalla para deshacerla: la única salida era dar de alta otra ficha, que el propio sistema bloquea por CUIT o referencia.
- **Corrección:** `POST /persons|properties|leads|providers/:id/restore`, con los roles que eliminan, en una transacción con el bloqueo de fila de la baja, auditoría `UPDATE` (`<entidad>.restore`) y 409 claro ante algo vivo.
- **Prueba de regresión:** CP-3090, CP-3095, CP-3097, CP-3100.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-566 — Restaurar una persona sin más devolvería lo que no cayó con ella o dejaría afuera lo que sí

- **Requisito afectado:** restaurar devuelve exactamente lo que cayó con el registro.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3091, CP-3092.
- **Severidad:** media.
- **Descripción:** el perfil de proveedor y los interesados caen con la persona con su misma fecha o con `deletedVia`, pero un perfil o un interesado dados de baja antes, por separado, no deben volver.
- **Corrección:** vuelve el perfil con la misma `deletedAt` y los interesados con `deletedVia` = la persona; el resto se informa (`leadsNotRestored`). Revisión independiente: el resumen solo informa el perfil si la persona tiene el rol Proveedor, y la restauración de un proveedor no devuelve el perfil ni el rol a quien se lo había quitado antes (CP-3116, CP-3118); el perfil y cada aviso pausado dejan su fila de auditoría (CP-3119).
- **Prueba de regresión:** CP-3091, CP-3092.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-567 — Una propiedad publicada volvería al micrositio al restaurarla

- **Requisito afectado:** la publicación es una decisión explícita.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3098.
- **Severidad:** media.
- **Descripción:** la baja no toca los avisos: quedan Publicados y el micrositio los oculta solo porque la propiedad está eliminada. Restaurarla la habría republicado sola.
- **Corrección:** la restauración pasa a Pausado los avisos publicados y lo informa (`listingsPaused`).
- **Prueba de regresión:** CP-3098.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-568 — El alta con el DNI de una persona eliminada carga un duplicado

- **Requisito afectado:** decisión del responsable de producto: el CUIT o el DNI de una eliminada se bloquea y se ofrece restaurar.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3101.
- **Severidad:** media.
- **Descripción:** solo el CUIT y la referencia se comparaban con lo eliminado; con el DNI se creaba otra ficha de la misma persona.
- **Corrección:** 409 `PERSON_DNI_BELONGS_TO_DELETED` con su `personId` en el alta y el cambio de persona y proveedor y en las importaciones; el DNI sigue sin ser único entre vivas. Revisión independiente: la actualización de una fila del lote aplica el mismo control, con el mensaje en español y el id de la eliminada, y la unión no copia a la conservada un DNI o CUIT que ya es de otra persona (CP-3120, CP-3121). Segunda vuelta de la revisión: el control de la unión contaba a las personas ya unidas como «otra persona» y, en una unión en cadena, dejaba a la conservada sin el DNI; ahora las excluye y, con el criterio del alta, copia un DNI que también tiene otra viva (lo informa en `fillShared`) y solo saltea el CUIT que choca o el DNI de una eliminada (CP-3129).
- **Prueba de regresión:** CP-3101.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-569 — Restaurar una persona cuyo CUIT o DNI ya usa otra viva dejaría dos fichas activas de la misma persona

- **Requisito afectado:** nunca dos personas vivas con el mismo CUIT en la inmobiliaria.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3094, CP-3102.
- **Severidad:** media.
- **Descripción:** una ficha cargada antes de que el alta mirara lo eliminado (o con el número escrito de otra forma) puede tener el CUIT o el DNI de la eliminada.
- **Corrección:** 409 `PERSON_RESTORE_CONFLICT` con el campo y la persona, sin restaurar nada; la carrera con un alta simultánea está probada con barrera.
- **Prueba de regresión:** CP-3094, CP-3102.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-570 — La web no ofrece restaurar: los listados no tienen vista de eliminados y el alta que choca con una eliminada solo muestra un error

- **Requisito afectado:** lo eliminado se encuentra y se restaura desde la interfaz.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3105, CP-3106, CP-3108, CP-3109.
- **Severidad:** media.
- **Descripción:** la API ya listaba con `deleted=only`, pero ninguna pantalla lo pedía; el 409 del alta decía que no se podía cargar sin ofrecer la salida.
- **Corrección:** selector Activos / Eliminados en los cuatro listados, Restaurar con confirmación en cada fila y en cada ficha, y en el alta el aviso con el nombre y Restaurar (o a quién pedírselo). Revisión independiente: la fila de un interesado con la persona eliminada enlaza a la persona en lugar de ofrecer Restaurar, y el aviso de éxito tiene el género de cada entidad (CP-3126, CP-3127). Las rutas de restauración y las lecturas de interesados y proveedores enmascaran DNI, CUIT y CBU según la política de lectura, y el 409 del alta no lleva el id de la eliminada a quien no puede leer documentos (CP-3122, CP-3123); los formularios no borran al editar los documentos que llegaron ocultos (CP-3128). Segunda vuelta: la API ignora un DNI o un CUIT vacío o nulo que manda un rol al que la política se los oculta (no los borra a ciegas; puede escribir uno nuevo), la web no deja guardar hasta saber qué puede leer el rol, y para ese rol la búsqueda de personas no busca por DNI ni CUIT y Calidad de datos no muestra el número repetido (CP-3130, CP-3131, CP-3132).
- **Prueba de regresión:** CP-3105, CP-3106, CP-3108, CP-3109.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-571 — La ficha de una persona unida no dice con quién se unió

- **Requisito afectado:** una persona unida no se restaura y se explica por qué.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3093, CP-3106, CP-3110.
- **Severidad:** baja.
- **Descripción:** la respuesta traía `mergedIntoId` sin el nombre, y la ficha no lo mostraba.
- **Corrección:** listado de eliminados y ficha traen `mergedInto { id, name }`; la web muestra «Unida con …» sin la acción.
- **Prueba de regresión:** CP-3093, CP-3106, CP-3110.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-572 — La marca «(eliminado)» de los históricos no lleva a la ficha

- **Requisito afectado:** desde un histórico se llega a lo eliminado para restaurarlo.
- **Origen:** revisión del profesor (eliminación lógica y recuperable) y plan técnico de la eliminación lógica, PR 4.
- **Caso que lo detecta:** CP-3107.
- **Severidad:** baja.
- **Descripción:** en la liquidación, el ticket, el contrato y la venta la marca era texto suelto.
- **Corrección:** la marca enlaza a la ficha de la persona, la propiedad o el proveedor.
- **Prueba de regresión:** CP-3107.
- **Evidencia rojo/verde:** los e2e fallaron contra `main` (404 en las rutas de restauración; 201 en el alta con el DNI de una eliminada) y pasan con la corrección; las pruebas de pantalla pasan con la corrección. Ejecutado en local (30 nov); DEF-573 y DEF-574 quedan libres.

## DEF-573 — Restaurar se bloquea por un DNI repetido o de relleno, y el aviso propone unir a una eliminada

- **Requisito afectado:** el DNI no es único (el alta permite dos vivas con el mismo) y un DNI de relleno no identifica a nadie.
- **Origen:** revisión independiente del cambio de la restauración (PR #277).
- **Caso que lo detecta:** CP-3094, CP-3127.
- **Severidad:** media.
- **Descripción:** la restauración rechazaba con 409 a una persona cuyo DNI tenía otra viva, también con un DNI de relleno («0», «1»), y el mensaje decía «uní las fichas», que la unión no permite con una eliminada.
- **Corrección:** el DNI ya no bloquea: se restaura y se informa `dniTwin` (desde seis dígitos). El CUIT sigue bloqueando, con un mensaje que propone el camino real: corregir el CUIT que esté mal o, si es la misma persona, quitárselo a la viva, restaurar y unir.
- **Prueba de regresión:** CP-3094, CP-3127.
- **Evidencia rojo/verde:** los e2e fallaron contra la versión anterior (CP-3094 con 409 por el DNI; CP-3102, CP-3117 y CP-3124 sin esperar el bloqueo) y pasan con la corrección. Ejecutado en local (30 nov).

## DEF-574 — Carreras de la restauración: dos fichas eliminadas con el mismo CUIT, un interesado movido por una unión y la entrega sobre una propiedad eliminada

- **Requisito afectado:** nunca dos personas vivas con el mismo CUIT; la persona que se comprueba es la que está bloqueada.
- **Origen:** revisión independiente del cambio de la restauración (PR #277).
- **Caso que lo detecta:** CP-3102, CP-3117, CP-3124.
- **Severidad:** media.
- **Descripción:** dos restauraciones simultáneas de dos fichas eliminadas con el mismo CUIT escrito distinto bloqueaban cada una su fila y quedaban las dos vivas; la restauración de un interesado bloqueaba a la persona leída antes del bloqueo aunque una unión lo hubiera movido; y la liberación de la operación al registrar una entrega no bloqueaba la fila de una propiedad eliminada, así que dos entregas podían verse ocupando la una a la otra.
- **Corrección:** bloqueo de aviso por inmobiliaria y dígitos del CUIT dentro de la restauración, antes de buscar a la gemela (el alta no lo necesita: compara contra las eliminadas y el índice único cubre la forma única); el interesado vuelve a mirar su persona después de bloquearla y reintenta una vez (o 409 `LEAD_CHANGED`); la entrega bloquea también la fila de una propiedad eliminada. Segunda vuelta: el bloqueo de aviso usa la forma de dos claves con una primera clave propia, para no compartir espacio con los de la caja y la emisión (forma de una clave) (CP-3102).
- **Prueba de regresión:** CP-3102, CP-3117, CP-3124.
- **Evidencia rojo/verde:** los e2e fallaron contra la versión anterior (CP-3094 con 409 por el DNI; CP-3102, CP-3117 y CP-3124 sin esperar el bloqueo) y pasan con la corrección. Ejecutado en local (30 nov).


## DEF-581 — El documento pedía revisar los meses anteriores al cambio «antes de la primera generación», pero la generación corre sola y nada avisaba los pendientes

- **Requisito afectado:** liquidación mensual sin cobros de más ni de menos sin explicación; despliegue controlado (`docs/despliegue.md`).
- **Origen:** ensayo general del procedimiento en el ambiente de demostración (30 de noviembre de 2026).
- **Casos que lo detectan:** CP-3210, CP-3211.
- **Severidad:** alta (con clientes reales, una revisión que nunca se hace es dinero que no se cobra).
- **Resultado obtenido:** el documento exigía la revisión «antes de la primera generación» como si la generación pudiera cobrar algo que la revisión cambiaría. Pero la generación automática de las 07:30 genera sola el mes siguiente cuando faltan `leadDays` días, y el proceso de las 07:00 crea los definitivos y cambia `nextDifferences` de un día para otro. Nada avisaba que quedaban meses sin resolver.
- **Causa raíz:** el documento describía un riesgo que el diseño ya evita (un mes anterior al cambio nunca entra solo en una liquidación) y no el que existe: un mes que nadie resuelve no se cobra nunca, y después del egreso ya no hay dónde cobrarlo. Los avisos solo salían en el momento en que un ajuste o una generación dejaban un mes nuevo para revisar, no mientras seguían pendientes.
- **Corrección:** CP-3210 muestra con importes que la generación automática, con meses pendientes y un definitivo recién creado, cobra solo lo de los meses posteriores al cambio, que la revisión no cambia. Por eso no se agregó ninguna retención. El proceso diario de las 07:00 suma en su resultado los meses sin resolver (`legacyPending`) y avisa a Admin y Gerente una vez por día mientras queden. `GET /liquidaciones/rent-differences/pending-review` los lista, y el diálogo *Generar mes* los muestra con el enlace a cada contrato. El documento explica qué hace el sistema solo, el riesgo real y cuándo resolverlos.
- **Corrección (revisión del pedido #280):** contar los meses no recorre todo el historial cada vez que se abre *Generar mes*: una consulta elige los contratos que pueden tener algo (un mes emitido sin la base con un definitivo o con un ajuste aplicado después de emitirlo), el proceso diario guarda el conteo con su fecha (`tenants.legacyReviewPending`, migración `20261130065010_meses_a_revisar_guardados`, verificación 53) y la pantalla lo sirve, con *Recalcular* a pedido; resolver un mes actualiza lo guardado de ese contrato. Lo que cambia la lista desde otro módulo durante el día (anular en el centro de carga la conversión de un mes o un cargo viejo; aplicar un ajuste tarde, por lote o individual) marca el contrato como viejo con una escritura directa sobre la columna, sin depender del módulo de liquidaciones, y la lectura siguiente lo vuelve a contar antes de mostrar nada; una marca que llega mientras se cuenta no se pierde.
- **Prueba de regresión:** CP-3210, CP-3211, CP-3213, CP-3214, CP-3237.
- **Evidencia:** CP-3210 en verde también antes de cualquier cambio de código de esta rama (documenta el comportamiento de diseño); CP-3211, CP-3213 y CP-3214 no existían antes de la corrección (el endpoint, el campo del resultado y el aviso son nuevos).

## DEF-582 — El mantenimiento se corría por inmobiliaria con un token de Admin, sin forma de listar las inmobiliarias ni de correrlo en todas

- **Requisito afectado:** despliegue controlado (`docs/despliegue.md`).
- **Origen:** ensayo general en demostración: en dos inmobiliarias sin credenciales no se pudo correr la prueba del mantenimiento.
- **Casos que lo detectan:** CP-3215, CP-3220.
- **Severidad:** alta (en un ambiente con varias inmobiliarias, quien despliega no tiene la clave de cada Admin).
- **Resultado obtenido:** `POST /liquidaciones/maintenance/recalculate-drafts` exige un Admin de cada inmobiliaria, y el documento no decía cómo listarlas.
- **Corrección:** comando de operación `node apps/api/dist/main.js mantenimiento-alquileres`, en el mismo paquete de la API. Crea un contexto propio, sin servidor HTTP ni procesos programados, y corre el mismo `recalculateDrafts` del endpoint para todas las inmobiliarias activas o para una (`--inmobiliaria`). También lista las inmobiliarias (`--listar`) y escribe un informe legible (o `--json`) con contrato, dirección, mes, importes y de dónde salen, más los totales. No incluye datos de las personas. Por defecto es una prueba; aplicar exige `--aplicar`.
- **Corrección (revisión del pedido #280):** «sin `--aplicar` nunca escribe» no era exacto: el módulo del comando arrastraba la reparación de la eliminación lógica del arranque, que escribe. Ahora esa reparación vive en su propio módulo, que solo registra la aplicación; al armar el contexto del comando solo corren la conexión a la base y el registro de quién hace la cuenta de las diferencias; en prueba la sesión de la base es de solo lectura (cualquier escritura falla) y la prueba del mantenimiento no bloquea filas. El comando dice a qué base se conectó y qué versión ve, aplicar exige `--base` con el nombre de esa base, no lee ningún `.env` y lo aplicado anota su origen en la auditoría.
- **Prueba de regresión:** CP-3215 a CP-3220, CP-3234 a CP-3236, CP-3238.
- **Evidencia:** sobre una copia local de la base de demostración da, en la inmobiliaria revisada en el ensayo, los mismos meses y el mismo total que la prueba por la API, y en las dos sin credenciales muestra lo que el ensayo no pudo ver, sin escribir nada (CP-3220).

## DEF-583 — La salida del mantenimiento no decía por qué omitía un borrador ni cuándo se emitió y se ajustó cada mes a revisar

- **Requisito afectado:** revisión a mano de los meses anteriores al cambio.
- **Origen:** ensayo general en demostración (un borrador `skipped` sin motivo; la decisión de cada mes exigía cruzar liquidaciones y ajustes a mano).
- **Caso que lo detecta:** CP-3212.
- **Severidad:** media.
- **Resultado obtenido:** `skipped` era solo un número, y un `LEGACY_MONTH` no traía la fecha en que se emitió la liquidación.
- **Corrección:** cada borrador omitido figura en `skippedDrafts` y en `results` con su motivo (`NOT_BILLED`, `CURRENCY_MISMATCH`, `NOT_EDITABLE`) y una explicación. Cada `LEGACY_MONTH` (en el mantenimiento y en `GET /liquidaciones/rent-differences/review`) trae `issuedAt` (y de dónde sale), `provisionalAppliedAt` y `officialAppliedAt`, además de las fechas de los ajustes tardíos.
- **Prueba de regresión:** CP-3212, CP-3219.
- **Evidencia:** CP-3212 no podía pasar antes de la corrección: los campos no existían.

## DEF-584 — El ensayo de migraciones contra la base equivocada decía «nada que ensayar» y salía bien

- **Requisito afectado:** ensayo de las migraciones antes de desplegar (`operacion-piloto.md`, `despliegue.md`).
- **Origen:** ensayo general en demostración: `migration-rehearsal.sh origin/main`, con `main` igual al commit a desplegar, terminó con 0 sin ensayar nada.
- **Casos que lo detectan:** CP-3222, CP-3224.
- **Severidad:** alta (alguien que no conoce el código lo da por pasado).
- **Resultado obtenido:** salida 0 con «nada que ensayar». La base de ensayo tenía un nombre fijo (`realfy_ensayo`) que choca en una máquina compartida, y una copia sin dependencias fallaba sin explicar por qué.
- **Corrección:** con `--despliegue <commit que corre hoy>` el script falla con código 3 y un mensaje claro si la base no agrega migraciones o tiene migraciones que el árbol no tiene. Sin la opción (la integración continua) sigue saliendo bien, con «NO SE ENSAYÓ NADA». Con `REHEARSAL_DB` crea su propia base y la borra al terminar; antes de empezar comprueba que corre en una copia del repositorio con git, con las dependencias instaladas y sobre una base vacía.
- **Prueba de regresión:** CP-3221 a CP-3224.
- **Evidencia:** las corridas en local (30 nov): pasa con la base correcta (49 verificaciones, y 50 con la migración de los meses guardados), código 3 con la base igual al destino, 0 en el modo de la integración continua y 2 con una base ocupada o no vacía.

## DEF-585 — La sección del despliegue no se podía seguir al pie de la letra

- **Requisito afectado:** despliegue controlado (`docs/despliegue.md`).
- **Origen:** ensayo general en demostración.
- **Casos que lo detectan:** CP-3225, CP-3226.
- **Severidad:** media.
- **Resultado obtenido:** las comprobaciones decían «en este orden», pero la 5 daba `column "forPeriod" does not exist` porque solo corre después de migrar. El documento no decía cómo llegar a la base del ambiente, y `pg_restore` iba sin `--no-owner`. Tampoco explicaba cómo sacar el token sin dejarlo en el historial ni que vence a los 15 minutos. Faltaba un `jq` para cada mes a revisar, el significado de `adopted` y `skipped` y que un `nextDifferences` vacío es válido. No decía que la prueba vale para el día en que se corre ni que un estimado propio no reemplaza al índice oficial del sistema.
- **Corrección:** la sección se reescribió en pasos: antes de desplegar (solo lo que corre con el esquema viejo), ensayo, copia migrada (con las consultas que usan columnas nuevas y la prueba del comando sobre la copia), despliegue, prueba en el ambiente, aplicar y lo que queda a mano. Cada paso dice el comando real, lo esperado y qué hacer si no. `GET /liquidaciones/rent-differences/review` sin `contractId` ya respondía 400 (CP-2814).
- **Además, el despliegue no detenía la API:** el monitor vio dos respuestas 502 de salud (unos 3 a 6 segundos sin servicio) y, en esa ventana, una aprobación de la versión anterior deja un mes sin la base para siempre. El documento pide detenerla (`railway down`) y repetir la consulta de aprobadas sin enviar justo antes, con el procedimiento de la facturación electrónica (corte esperado de unos 2 minutos). También se agregó el orden correcto (anular los cargos viejos antes de resolver cada mes) y la consulta de los contratos que terminan en los próximos 60 días con meses que pueden estar para revisar.
- **Prueba de regresión:** CP-3225, CP-3226, CP-3239; CP-3227, CP-3228 y CP-3229 quedan pendientes de un ambiente.
- **Evidencia:** sobre la copia de demostración tomada antes del despliegue, las consultas del paso 1 corren y las del paso 3 fallan antes de migrar y corren después (CP-3225); los `jq` corren sobre la salida real del comando (CP-3226).

## DEF-586 — Anular el cargo del mecanismo anterior después de resolver el mes dejaba el mes corto sin aviso

- **Requisito afectado:** liquidación mensual sin cobros de más ni de menos sin explicación; revisión a mano de los meses anteriores al cambio.
- **Origen:** revisión del pedido #280.
- **Casos que lo detectan:** CP-3230, CP-3231, CP-3232.
- **Severidad:** media (dinero).
- **Resultado obtenido:** con diciembre emitido por 100.000, un cargo viejo de 4.550 sin mes y un definitivo de 105.060, la sugerencia es 510 porque descuenta el cargo viejo. Si el mes se daba por saldado y después alguien anulaba el cargo viejo, diciembre quedaba en 100.000 contra 104.550: se perdían 4.550 sin aviso; si se había convertido en un cargo de 510, quedaba en 100.510. Anular ese cargo no pedía rol ni motivo.
- **Causa raíz:** el cargo viejo no tiene mes, así que su anulación seguía el camino de cualquier cargo; nada lo relacionaba con la revisión que lo había descontado.
- **Corrección:** anular un cargo del mecanismo anterior es de Admin o Gerente, con motivo, con el contrato bloqueado. Si un mes que lo cuenta (el que dice su descripción, o los posibles desde el mes de su ajuste) ya se resolvió, responde 409 `OLD_CHARGE_MONTH_RESOLVED` con los meses y qué deshacer. Para que deshacer sea posible, anular el cargo de la diferencia de un mes anterior al cambio deshace la conversión (el mes vuelve a la lista) en lugar de saldarlo. La web pide el motivo y explica el 409; el documento pone los cargos viejos antes de resolver cada mes.
- **Prueba de regresión:** CP-3230 a CP-3233.
- **Evidencia:** CP-3230 a CP-3232 en rojo antes de la corrección (la anulación respondía 200 y el mes quedaba corto) y en verde después; en los dos órdenes posibles la cuenta de diciembre termina en 105.060.


## DEF-587 — La exportación de personas entregaba CUIT y cuenta bancaria a roles que no pueden leerlos

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3241, CP-3260.
- **Severidad:** alta.
- **Resultado obtenido:** `GET /persons/export/csv` y `/excel`, abiertas a Ventas, traían el CUIT y la cuenta predeterminada (banco, CBU, alias) de todas las personas aunque la política de lectura se los ocultara en pantalla.
- **Causa raíz:** las exportaciones no pasaban por la política: escriben el archivo con `@Res` y el enmascarado solo tocaba respuestas JSON de las rutas con `@MaskReads`.
- **Corrección:** las columnas llevan el recurso que las protege; las que el rol no lee se quitan del archivo y una línea al pie (CSV) o la hoja «Información» (Excel) dice cuáles, sin valores; con la política sin cargar se omiten; si no quedara ninguna columna, 403. La web avisa antes de descargar.
- **Prueba de regresión:** CP-3248 a CP-3251, CP-3258, CP-3260, CP-3265.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3241, CP-3260; con la corrección, verde (30 nov, local).
- **Segunda revisión:** la nota al pie del CSV se volvía una fila con error al reimportar el archivo. Ahora es una línea de comentario `# Realfy: …` que el lector de CSV saltea (CP-3275, CP-3279).


## DEF-588 — El alta de un proveedor con el CUIT de otra persona confirmaba de quién era

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3245.
- **Severidad:** alta.
- **Resultado obtenido:** con un CUIT supuesto, un rol sin lectura de documentos recibía 201 con la ficha completa de quien lo tenía (nombre, DNI, CUIT, contacto) y la persona quedaba como proveedor.
- **Causa raíz:** la reutilización por CUIT devolvía la persona sin mirar la política de lectura.
- **Corrección:** para un rol que no lee documentos no se reutiliza: el control del CUIT responde 409 sin identificar a nadie; quien sí lee sigue reutilizando.
- **Prueba de regresión:** CP-3245, CP-3255, CP-3259.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3245; con la corrección, verde (30 nov, local).


## DEF-589 — El 409 por el CUIT de otra persona viva traía su id a cualquier rol

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3246.
- **Severidad:** media.
- **Resultado obtenido:** `PERSON_CUIT_EXISTS` (alta y edición de personas y proveedores) llevaba el `personId` de la otra persona y `PROVIDER_ALREADY_EXISTS` el `providerId`: con el listado, alcanzaban para saber de quién era el CUIT.
- **Causa raíz:** los errores de duplicado no pasaban por la política de lectura.
- **Corrección:** el ayudante que ya envuelve el alta y el cambio de personas y proveedores para el CUIT o el DNI de una persona eliminada (`hideDocumentOwnerUnlessReadable`) saca también este id del 409 a quien no lee documentos y deja el aviso de pedírselo a un Admin o a un Gerente. El DNI, el correo y el teléfono no identifican a nadie en sus avisos; el CUIT y el DNI de una persona eliminada los resuelve DEF-565 y siguientes (restauración).
- **Prueba de regresión:** CP-3246, CP-3255, CP-3259.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3246; con la corrección, verde (30 nov, local).
- **Segunda revisión:** también `PERSON_RESTORE_CONFLICT` (restaurar con el CUIT de otra viva: nombraba a esa persona) y el aviso `dniTwin` de la restauración pasan por el mismo ayudante para un rol sin lectura de documentos, con el aviso de que lo resuelva un Admin o un Gerente (CP-3255, CP-3274, CP-3276).


## DEF-590 — Documentos y cuentas de personas anidados en respuestas sin enmascarar

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3241.
- **Severidad:** alta.
- **Resultado obtenido:** interesados, liquidación, rendiciones, poderes, titularidades de una propiedad, proveedores (también los de un ticket) y la configuración de facturación del locador devolvían el DNI y el CUIT de las personas anidadas a los roles sin lectura.
- **Causa raíz:** el enmascarado se pedía ruta por ruta con `@MaskReads` y solo lo tenían personas y contratos.
- **Corrección:** a toda respuesta JSON del personal se le aplican por defecto `persons.document` y `persons.bankAccounts`; una ruta que los entrega por diseño lo declara con `@UnmaskedReads(motivo)` y la prueba de barrido exige que figure en su lista de excepciones.
- **Prueba de regresión:** CP-3241, CP-3244, CP-3252 a CP-3254, CP-3261.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3241; con la corrección, verde (30 nov, local).
- **Segunda revisión:** cuatro rutas con `@UnmaskedReads` (emisores, Libro IVA y su descarga, panel fiscal) no tenían `@ReadResource('invoices')`: con documentos y facturas restringidos, un rol seguía leyendo el CUIT de cada locador emisor. Ahora todo lo fiscal, de lectura y de escritura, lleva `@ReadResource('invoices')` y `@UnmaskedReads` (también la configuración de facturación del locador, que la primera corrección tapaba como una pantalla de la persona), y una prueba estática lo exige (CP-3267, CP-3268, CP-3277); eso también quita los falsos positivos de un rol que sí lee facturas (el CUIT del emisor en `null` en los intentos de emisión y en el alta y la edición de un emisor, CP-3264). Además: el Admin no se enmascara ni consulta la política (CP-3269; CP-264 se ajustó: con la política guardada inválida, el Admin lee la ficha de una persona y Ventas recibe 403, y las rutas con `@ReadResource` siguen en 403 también para el Admin); con la política sin cargar, 403 en lugar de un enmascarado silencioso (CP-3254, CP-3271); un `@MaskReads` se suma a lo de por defecto (CP-3270); el recorrido tiene un límite de profundidad y corta los ciclos (CP-3273). El barrido dice lo que no alcanza (lista congelada de cuatro rutas, CP-3240), cubre las escrituras que devuelven fichas (CP-3272) y controla las excepciones de todos los métodos (CP-3244).
- **Tercera revisión:** (1) la excepción de las rutas `@NotPersonData` aceptaba un CUIT, que solo podía ser el de una persona en una ruta mal marcada: ahora no aceptan ningún centinela (CP-3280). (2) Con todo lo fiscal bajo `@ReadResource`, una política guardada que no validara dejaba sin facturación también al Admin, y un recurso nuevo en `READ_RESOURCES` habría invalidado todas las políticas guardadas: la lectura de lo guardado es tolerante (completa con el valor por defecto lo que falta e ignora lo que ya no existe) y la guarda deja pasar al Admin sin consultar la política (CP-3281 a CP-3284; CP-264 se ajustó: el Admin también entra a `/persons/:id/bank-accounts`). (3) La ficha pública de un aviso entra al barrido con una propiedad publicada cuyos titulares llevan los centinelas; la lista congelada de rutas sin alcanzar queda en tres. La consulta para revisar las políticas guardadas antes de desplegar está en `docs/despliegue.md`.


## DEF-591 — El alias de la cuenta del locador salía en el contrato

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3241.
- **Severidad:** media.
- **Resultado obtenido:** en `GET /contracts/:id` y `/contracts/:id/lessors`, con `@MaskReads`, la cuenta elegida del locador perdía el CBU y el banco pero conservaba el alias y el titular.
- **Causa raíz:** los campos protegidos por `persons.bankAccounts` eran los nombres de la ficha de la persona (`bankAlias`), no los de la fila de la cuenta (`alias`, `holder`).
- **Corrección:** la cuenta elegida (`bankAccount`) sale entera en `null` y `alias` se suma a los campos protegidos; `bankAccountId` sigue. La web la muestra como oculta y no como «Sin cuenta».
- **Prueba de regresión:** CP-3252, CP-3261, CP-3266.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3241; con la corrección, verde (30 nov, local).
- **Segunda revisión:** `alias` y `holder` ya no se tapan en cualquier lugar: solo dentro de una fila de cuenta bancaria (un objeto con `cbu`), para no tapar el alias de un bloque de plantilla o quién tiene unas llaves (CP-3273).


## DEF-592 — La vista previa del documento del contrato traía los documentos de las partes

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3241.
- **Severidad:** media.
- **Resultado obtenido:** `GET /contracts/:id/template-variables` (Ventas) devolvía el CUIT y el DNI de inquilinos, locadores y garantes, también dentro de los textos de las listas.
- **Causa raíz:** las variables se arman como texto plano, fuera del enmascarado por nombre de campo.
- **Corrección:** para un rol que no lee documentos ni cuentas las variables se arman con esos datos vacíos. El documento generado sí los lleva (legítimo por diseño, ver `docs/api.md`).
- **Prueba de regresión:** CP-3262.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3241; con la corrección, verde (30 nov, local).


## DEF-593 — El PDF del estado de cuenta del locador traía su CUIT a roles sin lectura de documentos

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3263.
- **Severidad:** media.
- **Resultado obtenido:** Lectura y Liquidaciones, con la política que les oculta los documentos, veían en la pantalla y en el PDF del estado de cuenta el CUIT o el DNI del locador.
- **Causa raíz:** el PDF no pasaba por la política.
- **Corrección:** la pantalla sale enmascarada por defecto y el PDF que descarga el personal se arma sin lo que el rol no lee; el que se adjunta al mensaje para el propio locador no cambia.
- **Prueba de regresión:** CP-3263.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3263; con la corrección, verde (30 nov, local).


## DEF-594 — Los hallazgos de calidad de datos traían el DNI o el CBU repetido a un Gerente restringido

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** revisión de la restauración de eliminados (pedido #277) y barrido de todas las rutas de la API.
- **Caso que lo detecta:** CP-3247.
- **Severidad:** media.
- **Resultado obtenido:** con documentos y cuentas solo para Admin, `GET /data-quality/duplicate-dni` y `duplicate-cbu` mostraban al Gerente el valor repetido en `details.value` y en el `id` del hallazgo.
- **Causa raíz:** el hallazgo guarda el valor como texto, fuera de los campos que se enmascaran por nombre.
- **Corrección:** la corrige la restauración de eliminados (pedido #277), que quita el valor del hallazgo para el rol que no lo lee; la prueba de barrido la vigila.
- **Prueba de regresión:** CP-3247.
- **Evidencia:** la prueba de barrido contra el código anterior (30 nov, local) falló en CP-3247; rebasada sobre `main` con el pedido #277, verde (30 nov, local).
## DEF-595 — Después de una entrega tardía se activaba otro alquiler sobre los mismos días

- **Requisito afectado:** ocupación de la propiedad y cierre del contrato (dinero).
- **Origen:** despliegue de `a022fa71` en el ambiente de demostración, prueba por HTTP (sección 8 del informe del despliegue).
- **Casos que lo detectan:** CP-3290, CP-3292 a CP-3299.
- **Severidad:** media (los mismos días quedaban cobrados a dos inquilinos).
- **Resultado obtenido:** con C1 rescindido al 20/11 sin llaves, la entrega registrada el 30/11 y el cargo por la ocupación del 21 al 30/11, activar C2 desde el 25/11 respondía 201: del 25 al 30/11 se le cobraba al inquilino anterior (cargo) y al nuevo (alquiler). Lo mismo con un activo entregado después de su fin pactado (la entrega deja el fin real en ese día y el último mes se liquida hasta él): un contrato que empezaba antes de la entrega se creaba. Además, la renovación de un contrato activo no controlaba la superposición, y la entrega tardía de un activo cuyo fin pactado ya había pasado se registraba aunque otro alquiler hubiera empezado entretanto.
- **Causa raíz:** la regla de qué ocupa la propiedad (`occupyingRentalsWhere`) solo miraba los activos por su fin efectivo y los rescindidos sin entrega; un rescindido entregado y un vencido dejaban de ocuparla aunque sus últimos días se le cobraran al inquilino anterior. Contradecía el ADR-0023.
- **Corrección:** una sola regla (`occupiedUntil` y `occupyingRentalsWhere` en `contracts/contract-end.ts`, ADR-0023 punto 4): un rescindido con la rescisión nueva ocupa la propiedad sin fin mientras no hay entrega y, entregado, hasta la posterior entre su fin real y su entrega; un vencido, hasta la posterior entre su fin real y su entrega (la entrega de un vencido deja el fin real en ese día). La usan crear activo, activar, reactivar, extender por PATCH, prorrogar, renovar (la de un activo ahora la controla), deshacer una entrega y el importador. El problema `OVERLAPPING_CONTRACT` trae hasta cuándo ocupa el otro. La entrega posterior a lo que el contrato ocupaba bloquea la propiedad y responde 409 `HANDOVER_OVERLAPS_CONTRACT` (con el contrato y `latestHandover`) si pisaría a otro alquiler; el cargo por la ocupación posterior responde 409 `POST_TERMINATION_OVERLAPS_CONTRACT` si sus días son de otro contrato.
- **Prueba de regresión:** CP-3290 a CP-3300.
- **Evidencia rojo/verde:** CP-3290, CP-3292 a CP-3297 y el primer caso de CP-3298 fallaron contra el código anterior (201 o 200 donde se espera 400 o 409), y también CP-3299 (201 donde se espera 409); CP-3291 y el segundo caso de CP-3298 pasaron ya entonces (con un rescindido pendiente de entrega no hay otro activo que pisar). Pasan con la corrección. Ejecutado en local (30 nov).

## DEF-596 — Buscar una persona por un CUIT sin guiones no la encontraba

- **Requisito afectado:** búsqueda de personas.
- **Origen:** observación del despliegue de `a022fa71` en demostración (ya pasaba en `d97ce7d7`).
- **Casos que lo detectan:** CP-3301.
- **Severidad:** menor.
- **Resultado obtenido:** `GET /persons?search=20123456786` no encontraba a una persona con el CUIT guardado `20-12345678-6`, ni siquiera como Admin; tampoco un CUIT guardado sin guiones escrito con ellos, ni un DNI con puntos escrito sin ellos.
- **Causa raíz:** la búsqueda compara el texto escrito con el texto guardado (`contains`), y el CUIT se guarda en su forma única con guiones (o solo con dígitos, los de antes) y el DNI como vino.
- **Corrección:** para quien puede leer documentos, cada palabra que es un número de documento se compara además contra las formas guardadas (`persons/document-search.ts`): un CUIT completo por igualdad con sus dos formas (usa el índice único) y un fragmento con cada forma en que puede aparecer; un DNI sin puntos y con los de los miles. No quita los separadores fila por fila. Para el rol que no puede leer documentos no cambia nada: la búsqueda sigue sin mirarlos.
- **Prueba de regresión:** CP-3301, CP-3302, CP-3131.
- **Evidencia rojo/verde:** CP-3301 falló contra el código anterior (`20123456786` no encontraba a nadie) y pasa con la corrección; CP-3131 sigue pasando. Ejecutado en local (30 nov).

## DEF-597 — El precio de una operación de la propiedad solo se aceptaba como número JSON

- **Requisito afectado:** API de propiedades (importes).
- **Origen:** observación del despliegue de `a022fa71` en demostración.
- **Casos que lo detectan:** CP-3303.
- **Severidad:** menor (inconsistencia; un número JSON con decimales puede no ser exacto).
- **Resultado obtenido:** `POST /properties/:id/operations` rechazaba `price: "150000.50"` con 400, mientras el resto de la API toma los importes como texto decimal; el esquema aceptaba un número con más de 2 decimales.
- **Causa raíz:** el esquema de la operación (`PropertyOperationInputSchema`) declaraba `price` como `z.number()`.
- **Corrección:** `price` es texto decimal con hasta 13 enteros y 2 decimales, mayor que cero (`operationPriceSchema`); un número JSON se sigue aceptando si su texto cabe en esa forma (clientes de antes) y el que tiene más decimales se rechaza. La web no manda el precio de la operación, así que no cambió. El precio de la propiedad (`price` del alta y la edición) sigue como número: queda fuera de este cambio.
- **Prueba de regresión:** CP-3303.
- **Evidencia rojo/verde:** CP-3303 falló contra el código anterior (400 con el texto decimal) y pasa con la corrección. Ejecutado en local (30 nov).

## DEF-625 — Varios pasos del procedimiento de despliegue de los alquileres no se podían copiar y pegar

- **Requisito afectado:** operación del despliegue (mantenimiento de alquileres).
- **Origen:** despliegue de `40912845` en el ambiente de demostración siguiendo `docs/despliegue.md` al pie de la letra.
- **Casos que lo detectan:** CP-3470, CP-3475.
- **Severidad:** menor (no cambia datos; hace creer que algo salió bien o mal sin que lo haya hecho).
- **Resultado obtenido:** (1) `pnpm --filter @realfy/api build` sobre una copia recién instalada fallaba (TS2307, no encuentra `@realfy/shared`) y dejaba un `dist/main.js` a medias; (2) el ensayo esperaba la 40 y la 48 en `ok` y daban `omite`; (3) `railway ssh` no devuelve el código de salida (un 2 llegaba como 1) y el comando no imprimía una línea final de resultado; (4) el primer `jq` sobre el JSON del comando imprimía «nextDifferences vacío» sin mirar nada (la ruta es `.tenants[].result`); (5) el corte de la API se estimaba en 2 minutos y se midieron 72 s; (6) `GET /liquidaciones/rent-differences/pending-review` guarda el conteo en la base sin que el documento lo dijera, y `GET /invoices/environment` responde a un rol sin `invoices` sin estar nombrada como excepción.
- **Causa raíz:** el documento se escribió y se ensayó sobre una copia ya compilada y con el JSON de `curl`, no sobre una copia nueva ni con el comando por `railway ssh`.
- **Corrección:** la secuencia del `Dockerfile.api` (`prisma generate`, `shared`, API) en el documento; cómo leer `ok`, `omite` y `FALLA` y qué verificación corresponde a cada migración nueva; el comando termina todo texto con `RESULTADO: …` y el JSON trae `resultado`; los `jq` con la forma real del JSON (y una inmobiliaria sin informe no se da por vacía); la cifra del corte; las dos excepciones en `docs/api.md`.
- **Prueba de regresión:** CP-3470 (unitaria) y CP-3475 (los comandos del documento, ejecutados).
- **Evidencia rojo/verde:** CP-3470 no compilaba contra el código anterior (sin `resultLine`) y pasa; CP-3475: el build sin el paso previo dio 373 errores TS2307 y con la secuencia compiló; el `jq` anterior imprimió «vacío» sobre un JSON con una diferencia y los nuevos listan la fila. Ejecutado en local (30 nov).

## DEF-626 — Un índice mensual cargado a mano aceptaba el nivel del índice como si fuera la variación

- **Requisito afectado:** RF-14 (índices) y RF-12 (ajustes de alquiler), dinero.
- **Origen:** observación del despliegue de `40912845` en demostración: una inmobiliaria tenía el IPC cargado como nivel (117,44 a 155,58) y el mantenimiento llevaba un borrador de 533.000 a 208 291 864,72.
- **Casos que lo detectan:** CP-3471 a CP-3474.
- **Severidad:** alta en un ambiente con clientes reales (un ajuste de +2693 % sin aviso); en la demo, con datos sintéticos, media.
- **Resultado obtenido:** `POST /index-data` y `/index-data/bulk` guardaban cualquier decimal para IPC, CVS y CER, y la pantalla de carga no avisaba nada.
- **Causa raíz:** `CreateIndexDataSchema` valida el formato (hasta 6 decimales), no la unidad: no había ningún rango razonable por índice.
- **Corrección:** IPC, CVS y CER (variación mensual en %) se aceptan de -10 a 60 (`indexValueOutOfRange`, ADR-0011, addendum del 30 de noviembre): 400 `INDEX_VALUE_OUT_OF_RANGE` con un mensaje que dice qué se espera, en el servidor y como aviso en el formulario y el pegado masivo. Ni los valores de la fuente oficial ni lo ya guardado se tocan; una consulta de solo lectura en `docs/despliegue.md` lista lo guardado fuera de rango.
- **Prueba de regresión:** CP-3471 a CP-3474.
- **Evidencia rojo/verde:** CP-3471 no compilaba (sin la función), CP-3472 y CP-3473 devolvían 201 donde se espera 400 y CP-3474 no mostraba ningún aviso contra el código anterior; pasan con la corrección. Ejecutado en local (30 nov).

## DEF-603 — La política de lectura tenía un único valor por defecto para todos los recursos

- **Requisito afectado:** política de lectura por rol (datos sensibles de las personas).
- **Origen:** plan de protección de documentos (revisión de la tesis), al agregar el recurso de los archivos.
- **Casos que lo detectan:** CP-3350, CP-3351.
- **Severidad:** media (no había forma de agregar un recurso restringido de fábrica).
- **Resultado obtenido:** el valor por defecto era «todos los roles» para todo recurso; un recurso nuevo que tenía que nacer restringido (abrir el DNI de una persona: Admin y Gerente) habría quedado abierto a todos, también en las inmobiliarias con una política guardada.
- **Causa raíz:** `DEFAULT_READ_POLICY` se armaba con la misma lista de roles para cada recurso.
- **Corrección:** valor por defecto por recurso (`persons.files`: Admin y Gerente; el resto, todos). La lectura de una política guardada, ya tolerante, completa con ese valor el recurso que falta; al guardar sigue siendo estricta.
- **Prueba de regresión:** CP-3350, CP-3351, CP-258.
- **Evidencia rojo/verde:** CP-3350 y CP-3351 fallaron contra el código anterior (el recurso no existía) y pasan con la corrección. Ejecutado en local (30 nov).

## DEF-604 — Retirar una versión de la clave maestra que todavía envuelve archivos no se detectaba

- **Requisito afectado:** clave maestra de datos (ADR-0021): perder una versión es perder los archivos.
- **Origen:** plan de protección de documentos, al conectar el almacén de archivos.
- **Casos que lo detectan:** CP-3377.
- **Severidad:** alta una vez que haya archivos cifrados (hoy no hay ninguno en los ambientes).
- **Resultado obtenido:** con archivos envueltos por la versión 1, una API configurada solo con la versión 2 quedaba `ready` y respondía 200 en la salud: la rotación podía quitar la versión 1 antes de tiempo y dejar los archivos ilegibles.
- **Causa raíz:** la comprobación de versiones en uso estaba escrita en `KeyringService`, pero nadie proveía `KEY_VERSIONS_IN_USE`.
- **Corrección:** un módulo global que depende solo de Prisma lo provee, leyendo la versión de la cabecera de cada sobre de `stored_files`, también de los eliminados.
- **Prueba de regresión:** CP-3377.
- **Evidencia rojo/verde:** CP-3377 con el módulo quitado falló (`ready` donde se espera `key-missing`) y pasa con él. Ejecutado en local (30 nov).

## DEF-605 — La firma de PDF se aceptaba en cualquier lugar de los primeros 1024 bytes

- **Requisito afectado:** tipo de archivo por contenido (documentos de persona, boletas).
- **Origen:** plan de protección de documentos, al escribir la lista blanca del almacén.
- **Casos que lo detectan:** CP-3353.
- **Severidad:** menor (el archivo se guarda y se sirve como `application/pdf`, así que un navegador no lo interpreta como HTML).
- **Resultado obtenido:** `detectFileType` (`common/media/file-signature.ts`) toma por PDF un contenido que menciona `%PDF-` en sus primeros 1024 bytes, como un HTML que lo escribe en el cuerpo.
- **Causa raíz:** imita la tolerancia de los lectores de PDF, que aceptan basura antes de la firma.
- **Corrección:** en el almacén nuevo (`common/files/sniff.ts`) la firma tiene que estar en el primer byte y, además, se rechazan los PDF activos o cifrados. **Abierto** en los flujos actuales (documentos de persona y boletas), que siguen usando `detectFileType` hasta que se muden al almacén.
- **Prueba de regresión:** CP-3353 (el almacén).
- **Evidencia:** CP-3353 pasa con el almacén (30 nov, local). El comportamiento de `detectFileType` se verificó leyendo el código, no con una prueba.


## DEF-606 — Un PDF armado bloqueaba el proceso durante minutos u horas

- **Requisito afectado:** disponibilidad de la API (almacén de archivos).
- **Origen:** revisión de seguridad del pedido #284 (H1).
- **Casos que lo detectan:** CP-3382.
- **Severidad:** alta (cuando un flujo guarde en el almacén; hoy ninguno lo hace).
- **Resultado obtenido:** `sniffFile` sobre `stream`/`endstream` repetidos sin ningún `obj` tardaba 25 s por MB al cuadrado (unas 1,5 horas para 15 MB) en el hilo principal, y aceptaba el archivo.
- **Causa raíz:** por cada flujo se buscaba `obj` hacia atrás y se recorría el prefijo entero.
- **Corrección:** escaneo de una sola pasada, con el diccionario tomado por `<<…>>` balanceado en una ventana de 4 KB y topes de flujos y de bytes descomprimidos (pasarlos es `PDF_UNVERIFIABLE`).
- **Prueba de regresión:** CP-3382.
- **Evidencia rojo/verde:** con el arnés del revisor sobre el código anterior, 0,125 / 0,25 / 0,5 / 1 MB tardaron 0,44 / 1,6 / 6 / 25 s; con la corrección, 2 MB se resuelven en 33 ms. Ejecutado en local (30 nov).
- **Segunda pasada de la revisión (N3):** 15 MB de escapes `#41` tardaban 3,6 s y unos 744 MB según la medición del revisor (el escaneo pasaba el archivo entero a texto y deshacía los escapes). Corrección: en el hilo del pedido queda una barrera que busca en los bytes sin copiarlos; lo demás lo hace la revisión de la estructura en un hilo aparte, sin copias del archivo y con topes de símbolos, de largo, de profundidad, de flujos y de bytes descomprimidos. Tope de PDF por propósito (10 MB un documento de persona). Casos: CP-3408, CP-3411, CP-3418. Rojo: con el arnés del revisor, 5 MB tardaban 1 s y 436 MB. Verde: 15 MB, 3 ms en la barrera y 30 ms en el hilo. Ejecutado en local (30 nov).

## DEF-607 — El detector de contenido activo en PDF se esquivaba de cuatro formas

- **Requisito afectado:** protección de quien abre un documento guardado.
- **Origen:** revisión de seguridad del pedido #284 (H2).
- **Casos que lo detectan:** CP-3383, CP-3385, CP-3386.
- **Severidad:** alta.
- **Resultado obtenido:** un catálogo con `/OpenAction` JavaScript dentro de un flujo de objetos se aceptaba si el diccionario tenía una clave con `obj`, si `stream` iba seguido solo de CR, sin `/Type /ObjStm` o con predictor PNG; pdf.js los lee con la acción intacta. El ADR afirmaba lo contrario.
- **Causa raíz:** un escaneo de bytes que dependía de la forma del diccionario y solo descomprimía los flujos marcados como de objetos, sin predictor.
- **Corrección:** (a) el escaneo acepta CR, toma el diccionario balanceado, descomprime todo flujo `FlateDecode` que no sea una imagen y deshace el predictor PNG; (b) segunda capa con pdf.js en un hilo aparte, con tiempo y memoria máximos, que rechaza acciones, adjuntos, XFA y lo que no puede abrir. Regla de PDF por propósito y mensaje con la causa. El ADR dice qué no se garantiza (un lector propietario).
- **Prueba de regresión:** CP-3383 a CP-3386.
- **Evidencia rojo/verde:** con el arnés del revisor, las cuatro variantes se aceptaban; CP-3386 guardaba la variante de filtros encadenados. Pasan con la corrección. Ejecutado en local (30 nov).
- **Segunda pasada de la revisión (N1, N2):** (N1) la segunda capa nunca veía adjuntos: `getAttachments()` devuelve un `Map` y se contaba con `Object.keys`. (N2) el escaneo se esquivaba con `/Subtype /Image` en el flujo de objetos o un comentario entre `>>` y `stream`, y con eso pasaban por las dos capas un `Launch`, un `GoToR` o un `SubmitForm` en `/OpenAction`, las acciones de página que no son JavaScript, un botón con `SubmitForm` y los adjuntos: pdf.js no expone esas acciones. Corrección: decide una revisión de la estructura que recorre todos los objetos (también los de los flujos de objetos, sin importar `/Subtype` ni lo que haya antes de `stream`, y los de las actualizaciones) y rechaza toda acción que no sea `GoTo` o un enlace http(s); pdf.js queda como segunda opinión con los tipos verificados ejecutándolos; el escaneo de bytes queda como barrera barata. Después, un hallazgo propio: pdf.js puede leer un objeto escondido en los datos de un flujo, en un comentario, en un texto o dentro de otro objeto de un flujo de objetos (al reparar el archivo o porque una posición de la tabla apunta ahí), y un `Launch` escrito con escapes pasaba las dos capas; la revisión imita las reglas con que pdf.js encuentra los objetos y no verifica lo que cae fuera (la tercera pasada mostró que esa imitación no era completa: DEF-613 y DEF-614). También se rechazan las anotaciones multimedia. El ADR dice el residual exacto y que la descarga no protege a un lector de escritorio. Casos: CP-3405 a CP-3407, CP-3409, CP-3410, CP-3417, CP-3419. Rojo: con el arnés del revisor sobre el código anterior y con los casos propios, cada uno pasaba. Verde: ninguno pasa; de 80 archivos PDF reales, los 13 rechazados lo son solo por enlaces que no son http(s). Ejecutado en local (30 nov).

## DEF-608 — La memoria de las descargas no estaba acotada y una lectura colgada retenía el semáforo

- **Requisito afectado:** disponibilidad de la API.
- **Origen:** revisión de seguridad del pedido #284 (M1).
- **Casos que lo detectan:** CP-3387 a CP-3389.
- **Severidad:** media.
- **Resultado obtenido:** el semáforo de 4 descifrados se liberaba antes de enviar la respuesta (el búfer seguía en memoria), el cliente S3 no tenía tiempos máximos, la cola no tenía tope y las miniaturas esperaban detrás de documentos grandes.
- **Corrección:** memoria tomada por bytes (cifrado más descifrado) en dos carriles (64 MB originales, 16 MB miniaturas), devuelta al terminar o cortarse la respuesta; cola con tope y espera de 10 s (503 `FILES_BUSY` con `Retry-After`); tiempo máximo de cada operación del almacenamiento.
- **Prueba de regresión:** CP-3387 a CP-3389.
- **Evidencia rojo/verde:** CP-3389 quedaba colgado contra el código anterior y CP-3387/CP-3388 no compilaban (no existía el semáforo por bytes); pasan con la corrección. Ejecutado en local (30 nov).
- **Segunda pasada de la revisión (N4, B-15):** la cola de pdf.js no tenía tope ni espera máxima, el tiempo máximo era de 10 s, no había límite de PDF por usuario, nada comprobaba que el hilo arrancara desde el build, y un cliente que leía de a pocos bytes retenía su lugar en el carril de memoria sin límite. Corrección: grupo de dos hilos persistentes con cola de 8 y 10 s de espera (503 `FILES_BUSY`), 5 s de tiempo máximo y 200 páginas (medido con escaneos y documentos de texto legítimos), 20 PDF por minuto por usuario y 60 por inmobiliaria (429), el trabajador como punto de entrada propio del build y la salud con el campo `pdf`; el envío de una descarga tiene tiempo máximo. Casos: CP-3410 a CP-3414. Rojo: no existían (el build dejaba solo `main.js`). Verde: pasan, y el servidor compilado responde `pdf: ready` (y 503 sin el trabajador). Ejecutado en local (30 nov).

## DEF-609 — La pantalla de permisos y el manual prometían ocultar los documentos que todavía no están en el almacén

- **Requisito afectado:** documentación y textos de la interfaz.
- **Origen:** revisión de seguridad del pedido #284 (M2).
- **Casos que lo detectan:** CP-3381.
- **Severidad:** media (un Admin podía creer que Ventas no ve los DNI ya cargados, y los ve).
- **Corrección:** la fila, el manual, el ADR, la referencia de la API y el despliegue dicen que `persons.files` rige hoy solo para el almacén cifrado y que los documentos ya cargados pasan a él en la próxima versión.
- **Prueba de regresión:** CP-3381.
- **Evidencia rojo/verde:** CP-3381 falló con el texto anterior y pasa con el nuevo. Ejecutado en local (30 nov).

## DEF-610 — La IP del registro de accesos y de la auditoría la elegía el cliente

- **Requisito afectado:** trazabilidad (registro de accesos, auditoría).
- **Origen:** revisión de seguridad del pedido #284 (M3).
- **Casos que lo detectan:** CP-3401.
- **Severidad:** media.
- **Resultado obtenido:** se guardaba el primer valor de `X-Forwarded-For`, que escribe el cliente, sin validar ni acotar.
- **Corrección:** `req.ip` (con `trust proxy` en 1, el mismo criterio del limitador), validada como IP y de a lo sumo 64 caracteres.
- **Prueba de regresión:** CP-3401.
- **Evidencia rojo/verde:** CP-3401 falló contra el código anterior y pasa con la corrección. Ejecutado en local (30 nov).
- **Segunda pasada de la revisión (nota de M3):** los saltos de confianza se fijan con `TRUST_PROXY_HOPS` (1 por defecto, 0 a 5; otro valor no arranca) y `docs/despliegue.md` dice cómo comprobarlo con una IP conocida. Caso: CP-3416. Rojo: no existía. Verde: pasa. Ejecutado en local (30 nov); la comprobación contra el ambiente desplegado queda para el despliegue.

## DEF-611 — Orden, atomicidad y alcance del registro de la apertura

- **Requisito afectado:** autorización y registro de los archivos.
- **Origen:** revisión de seguridad del pedido #284 (B1, B2, B6, B8, B10, B12).
- **Casos que lo detectan:** CP-3390, CP-3391, CP-3392, CP-3395, CP-3396, CP-3397.
- **Severidad:** baja.
- **Resultado obtenido:** `/meta` no registraba rechazos ni la entrega del nombre; pedidos simultáneos pasaban el tope de volumen; con `?variant=thumb` la miniatura se buscaba antes de la política; un PDF podía pedirse en línea (el visor de Chromium no corre con la CSP `sandbox`); un micrositio podía hacer pedidos con la cookie del personal; cada 404 por un id inventado agregaba una fila sin tope; la fila `Granted` se escribía después de leer el objeto.
- **Corrección:** `/meta` registra (acción `Meta`); la fila `Granted` se escribe antes de leer, en una transacción con bloqueo por usuario que cuenta el volumen; la política va antes de la miniatura; un PDF se descarga siempre; `Sec-Fetch-Site: cross-site` y un `Referer` ajeno a la web dan 403 `FILE_ORIGIN_FORBIDDEN`; los 404 por ids inexistentes se registran hasta 20 por usuario y hora.
- **Prueba de regresión:** CP-3390 a CP-3397.
- **Evidencia rojo/verde:** CP-3390, CP-3391, CP-3392, CP-3395, CP-3396 y CP-3397 fallaron contra el código anterior (CP-3393 ya pasaba); pasan con la corrección. Ejecutado en local (30 nov).
- **Segunda pasada de la revisión (B-16):** cada 503 `FILES_BUSY` escribía una fila, justo con el servicio saturado. Corrección: una fila por usuario e inmobiliaria por minuto; los demás se cuentan y salen en el registro de la API. Caso: CP-3415. Rojo: no existía. Verde: pasa. Ejecutado en local (30 nov).

## DEF-612 — Integridad del almacén que dependía de no tener escritura en la base

- **Requisito afectado:** almacén de archivos, clave maestra y política de lectura.
- **Origen:** revisión de seguridad del pedido #284 (B3, B4, B5, B7, B11, B14).
- **Casos que lo detectan:** CP-3398, CP-3399, CP-3400, CP-3402, CP-3404.
- **Severidad:** baja.
- **Resultado obtenido:** la base aceptaba un documento marcado de clase B (salía del control de volumen) y un dueño que no correspondía al propósito; el nombre cifrado se abría con otro propósito o variante; un sustituto UTF-16 suelto hacía lanzar a `Content-Disposition`; una versión de clave en uso sin testigo se aceptaba y el proveedor de versiones en uso era opcional; la verificación 55 miraba las restricciones solo por su nombre; una web anterior al recurso nuevo recibía 400 al guardar la política.
- **Corrección:** restricciones de la base (clase y dueño por propósito, miniatura con original y única) y la clase tomada del propósito en el código; propósito y variante en los datos asociados del nombre; nombres bien formados y cortados por puntos de código; versión en uso sin testigo en `key-mismatch` y proveedor obligatorio fuera de pruebas; verificación 55 por comportamiento; `persons.files` faltante al guardar conserva su valor.
- **Prueba de regresión:** CP-3398 a CP-3400, CP-3402, CP-3404.
- **Evidencia rojo/verde:** cada caso falló contra el código anterior y pasa con la corrección; la verificación 55 nueva devolvió filas con restricciones cambiadas a propósito dentro de una transacción. Ejecutado en local (30 nov).
- **Segunda pasada de la revisión (nota sobre B3):** la restricción de propósito y dueño daba NULL (y pasaba) para un propósito que se sumara al tipo sin su dueño; ahora es falsa. Sin caso nuevo (no se puede sumar un valor al tipo dentro de la verificación); la verificación 55 y el ensayo de migraciones siguen pasando. Ejecutado en local (30 nov).

## DEF-613 — La cabecera de un flujo de objetos se leía distinto que en pdf.js

- **Requisito afectado:** protección de quien abre un documento guardado.
- **Origen:** tercera pasada de la revisión de seguridad del pedido #284 (T1).
- **Casos que lo detectan:** CP-3420, CP-3425.
- **Severidad:** alta (cuando un flujo guarde PDF en el almacén; hoy ninguno lo hace).
- **Resultado obtenido:** la cabecera se leía con una expresión regular que no salteaba comentarios; con `4 0 %5 0\n5 K`, pdf.js leía el objeto 5 desde dentro de un texto, y un `Launch` o un JavaScript de enlace pasaban las dos capas.
- **Causa raíz:** el analizador imitaba la lectura de pdf.js con otra herramienta, y leía el flujo de corrido en lugar de cada objeto en su tramo.
- **Corrección:** la cabecera se lee con el mismo análisis léxico, exactamente N pares de enteros con posiciones que no bajan, y cada objeto en su tramo; además, la comparación en ejecución con pdf.js (DEF-617) detecta por sí sola esta diferencia.
- **Prueba de regresión:** CP-3420, CP-3425.
- **Evidencia rojo/verde:** con el arnés del revisor y con CP-3420 contra el código anterior, los casos pasaban; ahora no pasan, y con la lectura vieja simulada la comparación los detecta. Ejecutado en local (30 nov).

## DEF-614 — Un /DecodeParms por referencia hacía que el analizador no deshiciera el predictor

- **Requisito afectado:** protección de quien abre un documento guardado.
- **Origen:** tercera pasada de la revisión (T2).
- **Casos que lo detectan:** CP-3421, CP-3425.
- **Severidad:** alta (cuando un flujo guarde PDF en el almacén).
- **Resultado obtenido:** con el predictor ignorado, el analizador veía un NUL cada 4 bytes y no reconocía `/Launch` ni `/JavaScript`; pdf.js resolvía la referencia y los leía.
- **Corrección:** el flujo de objetos se lee al terminar el recorrido y se resuelven sus entradas indirectas (`/Length`, `/N`, `/First`, `/Filter`, `/DecodeParms`); lo que no se resuelve sin ambigüedad no se puede verificar; en un flujo de referencias, una entrada indirecta no se puede verificar.
- **Prueba de regresión:** CP-3421, CP-3425.
- **Evidencia rojo/verde:** los casos pasaban la estructura; ahora se rechazan, y con la lectura vieja simulada la comparación los detecta. Ejecutado en local (30 nov).

## DEF-615 — Una clave repetida en un diccionario se resolvía como la última

- **Requisito afectado:** protección de quien abre un documento guardado.
- **Origen:** tercera pasada de la revisión (T3).
- **Casos que lo detectan:** CP-3422.
- **Severidad:** media.
- **Resultado obtenido:** `<< /S /Launch … /S /GoTo … >>` pasaba las dos capas; un lector que se quede con la primera ejecutaría `Launch`.
- **Corrección:** una clave repetida donde pesa (una acción, una anotación, el catálogo, un flujo o una clave que la revisión mira) no se puede verificar. Un diccionario de nombres a destinos con nombres repetidos se lee como pdf.js, porque Google Docs los genera (5 de los 80 PDF reales).
- **Prueba de regresión:** CP-3422.
- **Evidencia rojo/verde:** el caso del revisor pasaba y ahora no se puede verificar; los PDF de Google Docs pasan. Ejecutado en local (30 nov).

## DEF-616 — La lista de acciones no era blanca fuera de los disparadores

- **Requisito afectado:** protección de quien abre un documento guardado.
- **Origen:** tercera pasada de la revisión (T4).
- **Casos que lo detectan:** CP-3423.
- **Severidad:** media.
- **Resultado obtenido:** un `/S` desconocido (`/Launch#00`, `/Foo`) en un `/A`, en un `/Next` o por referencia se admitía; un disparador por referencia a un diccionario con `/S` desconocido se resumía como «otro» y pasaba.
- **Corrección:** un nombre con un byte de control no se puede verificar; en todo lugar donde va una acción (`/A`, `/PA`, el `/Next` de una acción, `/Type /Action`, `/OpenAction`, `/AA`), en línea o por referencia, solo `GoTo` y `URI` (este, solo en enlaces); todo diccionario con `/S` se resume como acción.
- **Prueba de regresión:** CP-3423.
- **Evidencia rojo/verde:** los casos se admitían y ahora se rechazan; la primera versión rechazaba el `/Next` de los marcadores (51 de los 80 PDF reales), corregido. Ejecutado en local (30 nov).

## DEF-617 — La revisión imitaba a pdf.js sin comprobarlo, y el ADR lo daba por garantizado

- **Requisito afectado:** protección de quien abre un documento guardado; exactitud de la documentación.
- **Origen:** tercera pasada de la revisión (pedido 1 y recomendación de fondo).
- **Casos que lo detectan:** CP-3424, CP-3425.
- **Severidad:** alta.
- **Resultado obtenido:** la regla «todo lugar desde donde pdf.js lee un objeto es uno que el analizador leyó» era una imitación a mano de las reglas de pdf.js; T1 y T2 mostraron dos diferencias, y el ADR la afirmaba como garantía.
- **Corrección:** el hilo carga el mismo pdf.js con un enganche en el constructor de su tabla de referencias (si el lugar del enganche no está exactamente una vez, el hilo no arranca y la salud lo dice) y, después de abrir el documento, compara cada objeto de esa tabla con lo que leyó el analizador: mismo lugar y misma forma, o no se puede verificar. El ADR describe la revisión como reducción de riesgo, dice qué compara la comprobación y qué no (los valores) y lista las condiciones previas a conectar una subida (normalizar, lectores de escritorio, prueba diferencial ampliada).
- **Prueba de regresión:** CP-3424, CP-3425.
- **Evidencia rojo/verde:** CP-3425 no compilaba (no existía la comparación); pasa, detecta T1 y T2 con la lectura vieja simulada y no da diferencias en 67 PDF reales. Ejecutado en local (30 nov).

## DEF-618 — Dos inmobiliarias podían ocupar todo el grupo de hilos

- **Requisito afectado:** disponibilidad de la API.
- **Origen:** tercera pasada de la revisión (T5).
- **Casos que lo detectan:** CP-3426.
- **Severidad:** baja.
- **Resultado obtenido:** el grupo de dos hilos era común; con PDF que agotan los 5 s, dos usuarios de dos inmobiliarias dejaban a las demás con 503.
- **Corrección:** una inmobiliaria no ocupa más que `poolSize - 1` hilos a la vez (uno, con dos) ni más de la mitad de la cola; la cola se reparte salteando a quien ya ocupa su cupo.
- **Prueba de regresión:** CP-3426.
- **Evidencia rojo/verde:** CP-3426 no compilaba (no existía el cupo); pasa. Ejecutado en local (30 nov).

## DEF-619 — En producción el grupo podía arrancar el trabajador desde el fuente

- **Requisito afectado:** disponibilidad y memoria de la API.
- **Origen:** tercera pasada de la revisión (matiz del pedido 4).
- **Casos que lo detectan:** CP-3427.
- **Severidad:** baja.
- **Resultado obtenido:** si faltaba `dist/pdf-inspector.worker.js` pero estaban `src/` y ts-node, el grupo arrancaba con ts-node y 512 MB por hilo y la salud decía `ready`.
- **Corrección:** con `NODE_ENV=production`, solo el trabajador compilado; sin él, la revisión no está disponible y la salud responde 503.
- **Prueba de regresión:** CP-3427.
- **Evidencia rojo/verde:** el arranque con ts-node lo mostró la revisión leyendo el código; CP-3427 no compilaba antes de la corrección y pasa con ella. Ejecutado en local (30 nov).

## DEF-628 — Cuarta pasada: símbolos sueltos, marcadores, miles de diccionarios y pruebas de rendimiento por reloj

- **Requisito afectado:** protección de quien abre un documento guardado; disponibilidad del hilo de revisión; estabilidad de la CI.
- **Origen:** cuarta pasada de la revisión de seguridad del pedido #284 (U1, U2, U3) y la CI de ese pedido.
- **Casos que lo detectan:** CP-3382, CP-3408, CP-3418, CP-3428 a CP-3431.
- **Severidad:** alta U1 (cuando un flujo guarde PDF en el almacén); media U2; baja U3 y las pruebas.
- **Resultado obtenido:**
  - U1: el analizador salteaba un `{`, `}`, `)` o `>` suelto y pdf.js lo toma como un valor; con `/S /GoTo … /Z { /S /Launch …` en un flujo de objetos, el analizador veía `GoTo` y pdf.js `Launch`, y pasaba toda la revisión: la comparación solo miraba la forma del objeto de primer nivel.
  - U2: la opinión de pdf.js no miraba los marcadores, donde `getOutline()` mostraba ese `Launch`.
  - U3: 99 000 diccionarios de 16 claves llevaban el análisis a unos 300 MB y el hilo terminaba.
  - La prueba CP-3408 medía milisegundos y falló en un corredor compartido de la CI.
- **Corrección:** un símbolo suelto o un cierre que no corresponde no se pueden verificar; la forma que se compara con pdf.js incluye los diccionarios de acciones anidados (`/A`, `/OpenAction`, `/AA`, `/Next`, `/PA`); la opinión de pdf.js recorre los marcadores; topes de un millón de claves y 150 000 objetos, y menos valores guardados; el analizador cuenta sus pasos y las pruebas de rendimiento miden pasos y búsquedas, con el reloj solo como red holgada.
- **Prueba de regresión:** CP-3382, CP-3408, CP-3418, CP-3428 a CP-3431.
- **Evidencia rojo/verde:** las pruebas nuevas no compilaban antes de la corrección (no había contador ni simulación); los casos del revisor pasaban. Con la corrección pasan, las de rendimiento 40 veces seguidas (20 en serie y 20 con dos procesos, a la vez, con la máquina cargada) y los 80 PDF reales con el build siguen dando 67 aceptados. Ejecutado en local (30 nov).

## DEF-646 — Eliminar una plantilla de contrato, una plantilla de correo o un envío programado los borra en duro

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020.
- **Origen:** revisión del profesor y plan técnico de la eliminación lógica, PR 5 (catálogos y configuración), primera parte.
- **Casos que lo detectan:** CP-3580, CP-3583, CP-3584, CP-3585.
- **Severidad:** media (no hay dinero en juego, pero se pierde la historia de quién eliminó qué y no hay forma de recuperarlo).
- **Resultado obtenido:** `DELETE /contract-templates/:id`, `/email-templates/:id` y `/report-schedules/:id` borraban la fila con `delete`; la auditoría guardaba solo el id. La política de borrado los tenía como pendientes (`pending`, PR 5).
- **Causa raíz:** los tres modelos no estaban en la lista de eliminación lógica (`SOFT_DELETE_MODELS`) ni tenían columnas.
- **Corrección:** `deletedAt` y `deletedById` en las tres tablas (migración `20261130220843_eliminacion_logica_plantillas_y_envios_programados`), los modelos en la lista y sus rutas en `soft`; eliminar escribe `softDeleteData(usuario)`. El único de nombre de las plantillas pasa a parcial (solo entre las vivas) con el mismo nombre, para que una eliminada no bloquee crear otra y el 400 `TEMPLATE_NAME_EXISTS` siga igual (ADR-0020, «Índices únicos»). `isActive` conserva su sentido de pausa. Sin restauración en la interfaz (decisión de producto).
- **Prueba de regresión:** CP-3580 a CP-3586.
- **Evidencia rojo/verde:** los 6 casos e2e fallaron contra `main` (la fila no existía después del `DELETE`; el `delete` desde `baseClient` se resolvía) y pasan con la corrección; el ensayo de migraciones pasa con la verificación 59. Ejecutado en local (30 nov).

## DEF-647 — Las confirmaciones de eliminar una plantilla no dicen qué deja de pasar

- **Requisito afectado:** textos de la interfaz (glosario: confirmación con la consecuencia, sin «¿Estás seguro…?»).
- **Origen:** el mismo cambio que DEF-646: con la eliminación lógica, «Esta acción no se puede deshacer» deja de ser lo importante; lo que cambia para el usuario es que la plantilla deja de ofrecerse y su nombre queda libre.
- **Casos que lo detectan:** revisión de textos (CP-3581 y CP-3583 fijan el comportamiento que los textos describen).
- **Severidad:** baja.
- **Resultado obtenido:** «¿Estás seguro de que querés eliminar esta plantilla? Esta acción no se puede deshacer.» (correo), «… Esta acción no se puede deshacer.» (contrato) y «¿Eliminar esta programación?» sin consecuencia (envío).
- **Corrección:** las tres confirmaciones dicen qué deja de pasar y qué no cambia, en español y en inglés.
- **Prueba de regresión:** la prueba del glosario de la web (`test/i18n-glosario.spec.ts`) y las de pantalla de configuración y reportes siguen en verde.
- **Evidencia:** vitest de la web en local (30 nov).

## DEF-598 — Dos contratos de la misma propiedad podían compartir un día y se facturaba dos veces

- **Requisito afectado:** ocupación de la propiedad y facturación (dinero).
- **Origen:** revisión independiente de la ocupación hasta la entrega (DEF-595); ya estaba en `main`.
- **Casos que lo detectan:** CP-3310 a CP-3316, CP-3323, CP-3324.
- **Severidad:** media (el día compartido entraba en el alquiler o el cargo del anterior y en el alquiler del nuevo).
- **Resultado obtenido:** con un contrato hasta el 31/12 se aceptaba otro desde el 31/12 por cualquier camino (crear, activar, PATCH, prórroga, renovación, importador); la entrega tardía y el cargo por la ocupación posterior aceptaban el día en que empezaba otro alquiler.
- **Causa raíz:** la facturación cuenta los dos extremos (del día de inicio al del fin real, ambos incluidos; el cargo, hasta el día de la entrega inclusive) y el control de superposición era estricto (`fin > inicio`).
- **Corrección:** `occupyingRentalsWhere` y `rentalOccupyingBetween` (`contracts/contract-end.ts`) cuentan los dos extremos: otro alquiler empieza, como mínimo, el día siguiente al último día ocupado. `OVERLAPPING_CONTRACT` trae `occupiedUntil` y `availableFrom`, y la pantalla y el importador lo dicen («ocupa hasta el ... inclusive: este puede empezar el ...»); `latestHandover` es el día anterior al inicio del otro. Extender, prorrogar o renovar controlan solo los días que agregan, así que un par de antes que ya comparte un día no queda bloqueado; los pares existentes se listan con una consulta de solo lectura de `docs/despliegue.md` y no se tocan.
- **Prueba de regresión:** CP-3310 a CP-3317, CP-3323, CP-3324, CP-3326.
- **Evidencia rojo/verde:** CP-3310 a CP-3316 y CP-3323 fallaron contra el código anterior (201 o 200 donde se espera 400 o 409); CP-3324 falló en el borde (un contrato que empieza el último día facturado no se superponía). Pasan con la corrección. Ejecutado en local (30 nov).

## DEF-599 — Un contrato sin final decidido no ocupaba la propiedad todo lo que se le factura: el activo sin fin real y el vencido sin decisión

- **Requisito afectado:** ocupación de la propiedad y facturación (dinero).
- **Origen:** revisión independiente de la ocupación hasta la entrega (DEF-595); ya estaba en `main`.
- **Casos que lo detectan:** CP-3318, CP-3319, CP-3324, CP-3329 a CP-3336, CP-3338 a CP-3344.
- **Severidad:** media (del 15 al 30/11 se cobraba dos veces y la entrega posterior del primero se rechazaba).
- **Resultado obtenido:** C1 con fin pactado el 31/10, sin prórroga ni entrega, seguía Activo y se liquidaba en noviembre por el mes entero; se aceptaba un C2 desde el 15/11, que también se liquidaba; después la entrega de C1 el 30/11 respondía `HANDOVER_OVERLAPS_CONTRACT`.
- **Causa raíz:** la ocupación de un activo terminaba en su fin pactado, mientras que la facturación lo sigue liquidando hasta que se cierre (decisión vigente).
- **Corrección:** un activo sin fin real cuyo fin pactado ya pasó (contra el día de Buenos Aires) ocupa sin fin hasta que se registre su entrega o se rescinda, también como candidato (`activeOccupancyEnd`). La regla «un contrato ocupa la propiedad todos los días que el sistema le puede facturar» queda en un solo lugar (`occupiedUntil`) y una prueba de propiedades la compara con la facturación real. Las propiedades que hoy tienen un activo así y otro contrato posterior se listan con una consulta de solo lectura de `docs/despliegue.md`; se resuelven registrando la entrega del anterior.
- **Prueba de regresión:** CP-1974, CP-3318 a CP-3320, CP-3324, CP-3329 a CP-3345.
- **Evidencia rojo/verde:** CP-3318 y CP-3319 fallaron contra el código anterior (201 donde se espera 400) y CP-3325 también (el fin pactado pasado seguía acotando la ocupación). Pasan con la corrección; CP-3320 (el propio contrato) pasa antes y después. Ejecutado en local (30 nov).
- **El vencido sin decisión** (sigue activo, sin cierre, sin fin real ni entrega; así entran los vencidos de una cartera importada) tampoco ocupaba la propiedad aunque el inquilino puede seguir adentro, y contaba como contrato abierto para las bajas. Hacerlo ocupar sin fin a secas habría rechazado al reenviar el lote los activos de las propiedades que también tienen un vencido así. **Corrección:** ocupa sin fin; la migración `20261130222327_entrega_de_vencidos_sin_decision` le completa la entrega al que tiene un contrato posterior (el menor entre su fin pactado y el día anterior a ese contrato), con auditoría y sin tocar estados ni liquidaciones; el importador hace la misma deducción y la informa en la fila; y crear o activar otro contrato sobre esa propiedad responde 409 `PREVIOUS_CONTRACT_UNDECIDED` con la entrega sugerida y acepta `closePrevious` para registrarla en la misma transacción con el código de «Registrar entrega», con la confirmación en pantalla. **Evidencia rojo/verde:** CP-3330 a CP-3334 y CP-3336 fallaron contra el código anterior (201 donde se espera 409 o 400; el vencido del lote quedaba sin entrega) y la verificación 60, sin la migración, devolvía los dos vencidos sin deducir; pasan con la corrección. CP-3335 pasa antes y después. Ejecutado en local (30 nov).

- **Revisión independiente de la corrección:** la primera versión hacía ocupar sin fin solo al activo cuyo fin pactado ya había pasado; mientras no llegaba, ocupaba hasta ese fin, pero el generador lo sigue liquidando también después (decisión vigente: hasta que alguien decide su final). Cargado con anticipación el contrato siguiente desde el día posterior al fin pactado, ese mes se facturaba a los dos y la entrega del anterior quedaba trabada; la prueba de propiedades lo excluía como excepción. Además, extender, prorrogar o renovar un activo con el fin pactado vencido controlaba la superposición desde un fin abierto (no controlaba nada), la migración y el importador contaban un archivado (un borrador descartado) como contrato posterior, el alta con `closePrevious` usaba el tiempo de transacción por defecto sin convertir los errores de bloqueo, y `closePrevious` en un borrador se ignoraba. **Corrección:** un activo sin fin real ocupa sin fin, siempre, también como candidato; el alta y la activación sobre él responden 409 `PREVIOUS_CONTRACT_OPEN` con el fin sugerido y `closePrevious.endsOn` fija su fin real en la misma transacción (con auditoría, el cronograma rehecho y rechazo con la lista si hay liquidaciones que cubren días posteriores); desde el día siguiente no se liquida. Extender controla desde el día siguiente al último día acordado. El posterior que cuenta es uno que estuvo vigente (Activo, Vencido, Rescindido o Renovado), en la migración (corregida en su misma carpeta) y en el importador, que además rechaza una fila activa sobre otro activo sin fin real con el motivo. El alta usa el tiempo y la conversión de errores de la entrega; `closePrevious` en un borrador responde 400. **Evidencia rojo/verde:** CP-3324 sin la excepción falló contra la corrección anterior (meses facturados fuera de la ocupación); CP-3338 a CP-3344 fallaron (201 donde se espera 409 o 400, `VALIDATION_ERROR` por el campo nuevo, el vencido deducido de un archivado) y la verificación 60 con el archivado posterior devolvió el vencido deducido sin poder; pasan con la corrección. Pruebas existentes ajustadas por la regla: CP-1974, CP-2694 y CP-1460 a CP-1462 (cargaban el contrato siguiente sin decidir el final del activo anterior; ahora lo deciden en el mismo pedido o el activo tiene su fin real). Ejecutado en local (30 nov).
## DEF-600 — Un rescindido de antes facturaba días que no ocupaba

- **Requisito afectado:** ocupación de la propiedad y facturación (dinero).
- **Origen:** la prueba de propiedades de esta corrección (CP-3324).
- **Casos que lo detectan:** CP-3324.
- **Severidad:** menor (solo afecta a un contrato nuevo que empiece antes del día de cierre de un rescindido de antes).
- **Resultado obtenido:** un rescindido sin fecha de rescisión (la rescisión anterior) se factura hasta el menor entre su fin real y el día de su cierre, pero no ocupaba la propiedad ningún día: se podía crear otro alquiler sobre esos días.
- **Causa raíz:** la regla de ocupación lo excluía porque la rescisión anterior liberaba la propiedad, sin mirar lo que se le factura.
- **Corrección:** ocupa hasta el fin que se le factura (`billingEndDate`), con el día de cierre en Buenos Aires.
- **Prueba de regresión:** CP-3324, CP-3300.
- **Evidencia rojo/verde:** CP-3324 falla sin la cláusula del rescindido de antes y pasa con ella. Ejecutado en local (30 nov).

## DEF-601 — El cargo por la ocupación posterior leía los otros alquileres sin bloquear la propiedad

- **Requisito afectado:** concurrencia del cierre del contrato.
- **Origen:** revisión independiente de la ocupación hasta la entrega.
- **Casos que lo detectan:** CP-3322.
- **Severidad:** menor.
- **Resultado obtenido:** con otra transacción reteniendo la fila de la propiedad y dejando activo un alquiler sobre esos días, el cargo leía el estado anterior y se creaba.
- **Causa raíz:** el control de los días del cargo se hacía con el contrato bloqueado, pero sin el bloqueo de la propiedad que toman los caminos que la ocupan.
- **Corrección:** el cargo toma el bloqueo de la propiedad (orden contrato → propiedad) antes de leer los otros alquileres.
- **Prueba de regresión:** CP-3322.
- **Evidencia rojo/verde:** CP-3322 falló contra el código anterior (201 donde se espera 409) y pasa con la corrección. Ejecutado en local (30 nov).

## DEF-602 — Una entrega adelantada por un dato viejo perdía la fecha real

- **Requisito afectado:** cierre del contrato (entrega de la propiedad).
- **Origen:** revisión independiente de la ocupación hasta la entrega.
- **Casos que lo detectan:** CP-3321, CP-3327.
- **Severidad:** menor.
- **Resultado obtenido:** cuando otro alquiler de antes ya ocupaba la propiedad, la entrega solo se podía registrar en `latestHandover`; la pantalla no lo explicaba y la fecha real que conocía la persona no quedaba en ningún lado (el pedido rechazaba un campo para guardarla).
- **Causa raíz:** el 409 `HANDOVER_OVERLAPS_CONTRACT` no tenía una salida guiada ni un lugar para la fecha real.
- **Corrección:** la entrega acepta `reportedDeliveredAt` (posterior a la registrada y no futura), lo devuelve con el contrato que obligó a adelantarla y lo guarda en la auditoría; el diálogo explica el caso, enlaza al otro contrato y ofrece «Registrar la entrega el ... y guardar la fecha real».
- **Prueba de regresión:** CP-3321, CP-3327.
- **Evidencia rojo/verde:** CP-3321 falló contra el código anterior (la entrega adelantada no aceptaba la fecha real y `latestHandover` era el día de inicio del otro) y pasa con la corrección. Ejecutado en local (30 nov).

## DEF-620 — Rescindir el anterior después de su fin fijado lo volvía a hacer ocupar y facturar encima del siguiente

- **Requisito afectado:** ocupación de la propiedad y facturación (dinero).
- **Origen:** segunda revisión independiente de la ocupación (DEF-599).
- **Casos que lo detectan:** CP-3346.
- **Severidad:** alta (los días del siguiente se le volvían a facturar al anterior y quedaba ocupando sin fin).
- **Resultado obtenido:** con C1 con el fin fijado el 31/10 al cargar C2 desde el 01/11, rescindir C1 con la fecha por defecto (hoy) se aceptaba: C1 quedaba pendiente de entrega (sin fin) encima de C2, y su último mes se facturaba hasta hoy.
- **Causa raíz:** la rescisión no controlaba a otros alquileres cuando su fecha, su entrega o quedar pendiente de entrega agrandaba lo que el contrato ocupaba; la entrega sí.
- **Corrección:** la rescisión toma el bloqueo de la propiedad y responde 409 `TERMINATION_OVERLAPS_CONTRACT` (con el contrato, `latestDate` y `needsDelivery`) si la ocupación que resulta pasa de la que ya tenía y pisa a otro contrato; la pantalla propone el fin real ya decidido y pasado, no hoy.
- **Prueba de regresión:** CP-3346, CP-3455.
- **Evidencia rojo/verde:** CP-3346 falló contra el código anterior (201 donde se espera 409) y pasa con la corrección. Ejecutado en local (30 nov).

## DEF-621 — Deshacer la prórroga del anterior lo dejaba sin fin real encima del siguiente

- **Requisito afectado:** ocupación de la propiedad y facturación (dinero).
- **Origen:** segunda revisión independiente de la ocupación.
- **Casos que lo detectan:** CP-3347.
- **Severidad:** media.
- **Resultado obtenido:** deshacer la primera prórroga dejaba el fin real nulo, que con la regla de ocupación es «sin fin», aunque la propiedad ya tuviera un contrato posterior.
- **Causa raíz:** el fin real nulo antes significaba «hasta el fin pactado».
- **Corrección:** con un contrato posterior en la propiedad, el fin real vuelve al fin pactado (nunca nulo) y, si eso también pisa al posterior, 409 `EXTENSION_UNDO_OVERLAPS_CONTRACT`.
- **Prueba de regresión:** CP-3347.
- **Evidencia rojo/verde:** CP-3347 falló contra el código anterior (el fin real quedaba nulo) y pasa con la corrección. Ejecutado en local (30 nov).

## DEF-622 — Un activo con el fin real pasado seguía activo para siempre

- **Requisito afectado:** vencimientos y cierre del contrato.
- **Origen:** segunda revisión independiente de la ocupación.
- **Casos que lo detectan:** CP-3348, CP-3451.
- **Severidad:** media (producto: quedaba «abierto» a la vista y la acción natural, rescindir, llevaba a DEF-620).
- **Resultado obtenido:** ningún proceso pasaba a Vencido a un activo cuyo fin real (una prórroga terminada o el fin fijado) ya había pasado.
- **Corrección:** el proceso diario de vencimientos lo pasa a Vencido (solo si tiene en la propiedad un contrato posterior ya vigente, CP-3456; DEF-624 y DEF-630), inactivo y sin fecha de cierre (su final está decidido), sin cambiar lo que se factura ni lo que ocupa, con auditoría; una prórroga vigente no cambia. Ya no se rescinde; «Registrar entrega» propone su fin real, guarda la entrega y lo cierra sin mover el fin ni tocar liquidaciones, y una entrega posterior al inicio del siguiente se registra en ese fin con la fecha real informada.
- **Prueba de regresión:** CP-3348, CP-3451, CP-3454.
- **Evidencia rojo/verde:** CP-3348 y CP-3451 fallaron contra el código anterior (el contrato seguía Activo) y pasan con la corrección. Ejecutado en local (30 nov).

## DEF-623 — Fijar el fin del anterior dejaba sus ajustes posteriores

- **Requisito afectado:** ajustes del alquiler.
- **Origen:** segunda revisión independiente de la ocupación.
- **Casos que lo detectan:** CP-3349.
- **Severidad:** baja (sin efecto en la facturación: ya no hay meses).
- **Resultado obtenido:** un ajuste calculado con fecha posterior al fin fijado quedaba aplicable.
- **Corrección:** al fijar el fin se quitan los ajustes calculados y programados posteriores (el mismo criterio que acortar el fin), y la auditoría guarda cuáles.
- **Prueba de regresión:** CP-3349.
- **Evidencia rojo/verde:** CP-3349 falló contra el código anterior (el ajuste seguía) y pasa con la corrección. Ejecutado en local (30 nov).

## DEF-624 — El paso a Vencido salteaba el ajuste atrasado de un mes ya facturado

- **Requisito afectado:** RF-12 (ajustes de alquiler), dinero.
- **Origen:** tercera revisión independiente de la ocupación (DEF-622).
- **Casos que lo detectan:** CP-3457, CP-3458.
- **Severidad:** alta (corría solo y a todos los contratos con el fin real pasado en la primera corrida).
- **Resultado obtenido:** con una prórroga hasta el 31/10 y el ajuste del 01/10 esperando el índice, el proceso diario lo pasaba a Vencido y marcaba ese ajuste como salteado: cuando llegaba el índice, el barrido no lo calculaba nunca y la diferencia de octubre no aparecía en ningún lado.
- **Causa raíz:** el paso a Vencido salteaba todos los cronogramas pendientes; además, el barrido de ajustes, el ajuste en lote y el aviso de ajuste pendiente solo miran contratos activos.
- **Corrección:** el paso a Vencido saltea solo los ajustes fechados después del fin real; con un ajuste hasta el fin real pendiente o calculado sin aplicar, el contrato espera Activo (el barrido lo calcula, la generación recalcula el borrador) y pasa en una corrida siguiente. No se abrió el barrido a los vencidos: tocaría los vencidos importados con ajustes atrasados. Fijar el fin del anterior (`dropAdjustmentsBeyond`) ya quitaba solo lo posterior al fin: queda probado.
- **Prueba de regresión:** CP-3457, CP-3458.
- **Evidencia rojo/verde:** CP-3457 falló contra el código anterior (el contrato pasaba a Vencido con el ajuste salteado) y pasa con la corrección; CP-3458 pasaba ya (guarda). Ejecutado en local (30 nov).

## DEF-629 — Una fila importada Vencida o Rescindida con fin real no pasaba por el control de ocupación

- **Requisito afectado:** importación de la cartera, ocupación y facturación (dinero).
- **Origen:** tercera revisión independiente de la ocupación (inventario de escrituras).
- **Casos que lo detectan:** CP-3459.
- **Severidad:** media (doble cobro de los meses superpuestos).
- **Resultado obtenido:** con C2 Activo desde el 01/01/2025, una fila nueva Vencida de la misma propiedad con fin real el 31/03/2025 entraba sin error y se facturaba encima de C2; también entraba un Vencido con fin real futuro.
- **Causa raíz:** el control de superposición del importador solo miraba filas Activas.
- **Corrección:** una fila nueva Vencida o Rescindida con fin real o entrega pasa por el mismo control con su ocupación según `occupiedUntil`, y un Vencido o Rescindido no acepta un fin real ni una entrega futuros (`INVALID_DATES`).
- **Prueba de regresión:** CP-3459.
- **Evidencia rojo/verde:** CP-3459 falló contra el código anterior (la fila entraba sin error) y pasa con la corrección. Ejecutado en local (30 nov).

## DEF-630 — El paso a Vencido cambiaba contratos sin posterior y les quitaba dos correcciones

- **Requisito afectado:** vencimientos, entrega y prórroga de palabra.
- **Origen:** tercera revisión independiente de la ocupación (DEF-622).
- **Casos que lo detectan:** CP-3456, CP-3460 a CP-3463.
- **Severidad:** media.
- **Resultado obtenido:** (1) toda prórroga vencida pasaba a Vencido en la primera corrida, aunque ningún contrato posterior lo motivara; (2) ya Vencido, la entrega con fecha anterior al fin real no prorrateaba el último mes (octubre quedaba en 100.000 y no en 48.387,10) y la prórroga cargada por error ya no se podía deshacer; (3) sus seguimientos abiertos quedaban abiertos sin que nada los administrara.
- **Causa raíz:** el alcance del paso a Vencido no exigía un contrato posterior; la entrega y deshacer la prórroga solo aceptaban un activo o lo trataban como cerrado.
- **Corrección:** solo pasa a Vencido con un contrato posterior ya vigente que empezó después del fin real; la entrega anterior a su fin real sigue las reglas de la entrega de un activo (con su deshacer) y deshacer la prórroga lo acepta (sigue Vencido con el fin anterior); al pasar se cierran sus seguimientos abiertos sin resultado, como en la rescisión. El portal lo muestra con el criterio de cualquier contrato inactivo (liquidaciones impagas o de los últimos 60 días).
- **Prueba de regresión:** CP-3456, CP-3460 a CP-3463.
- **Evidencia rojo/verde:** CP-3456, CP-3460, CP-3461, CP-3462 y CP-3463 fallaron contra el código anterior y pasan con la corrección. Ejecutado en local (30 nov).

## DEF-648 — Eliminar una etapa o un embudo los borra en duro

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020.
- **Origen:** plan técnico de la eliminación lógica, PR 5 (catálogos y configuración), segunda parte.
- **Casos que lo detectan:** CP-3588, CP-3590, CP-3593.
- **Severidad:** media (se pierde la historia de la configuración del embudo; ningún interesado se perdía, porque la baja exigía moverlos).
- **Resultado obtenido:** `DELETE /pipelines/:id` y `DELETE /pipelines/:pipelineId/stages/:stageId` borraban las filas con `delete`/`deleteMany`; la política de borrado los tenía como pendientes (PR 5).
- **Causa raíz:** los dos modelos no estaban en la lista de eliminación lógica ni tenían columnas.
- **Corrección:** `deletedAt` y `deletedById` en las dos tablas, `deletedVia` en las etapas (migración `20261130222923_eliminacion_logica_embudos_y_etapas`); los únicos de tipo y de orden pasan a parciales con el mismo nombre. La etapa se marca después de mover a sus interesados; el embudo arrastra a sus etapas vivas con `deletedVia` y deja su auditoría con `stageIds`. Como la clave foránea de un interesado ya no frena un alta o un cambio de etapa simultáneo, la eliminación toma el embudo con `FOR UPDATE` y el alta, el cambio de etapa, la restauración y la consulta del micrositio lo toman vivo con `FOR SHARE` (`pipeline-lock.ts`); la eliminación vuelve a contar a los interesados con el embudo tomado.
- **Prueba de regresión:** CP-3588 a CP-3598.
- **Evidencia rojo/verde:** los 6 casos e2e fallaron contra la rama anterior (la fila no existía después del `DELETE`; las columnas no existían) y pasan con la corrección; el ensayo de migraciones pasa con la verificación 64. Ejecutado en local (30 nov).

## DEF-649 — Un embudo con un interesado eliminado no se puede eliminar nunca

- **Requisito afectado:** eliminación lógica (ADR-0020), plan §3.1.
- **Origen:** el mismo cambio que DEF-648: con la eliminación lógica los interesados eliminados no desaparecen nunca, así que la regla «ningún interesado, activo o eliminado» bloqueaba para siempre la baja de un embudo que alguna vez tuvo uno.
- **Casos que lo detectan:** CP-3590 y CP-1597 (`::CP-1597b`, cambiado).
- **Severidad:** baja (había una salida: desactivarlo).
- **Resultado obtenido:** 409 `PIPELINE_HAS_LEADS` contando también los eliminados, con el mensaje «activos o eliminados».
- **Corrección:** solo los interesados sin eliminar impiden la baja; los eliminados quedan en el embudo eliminado y restaurarlos responde 409 `LEAD_PIPELINE_DELETED`. El mensaje y el aviso de la web (es/en) dicen «sin eliminar».
- **Prueba de regresión:** CP-3590, CP-1597.
- **Evidencia rojo/verde:** CP-3590 respondía 409 con 2 (vivo y eliminado) contra la rama anterior; con la corrección, 409 con 1 y, sin el vivo, 200. Ejecutado en local (30 nov).

## DEF-652 — Restaurar una persona o un proveedor revive a sus interesados dentro de un embudo eliminado

- **Requisito afectado:** eliminación lógica de embudos (ADR-0020): nunca queda un interesado vivo en un embudo o una etapa eliminados.
- **Origen:** revisión independiente del pedido #288 (bloqueo B1).
- **Casos que lo detectan:** CP-3613, CP-3614.
- **Severidad:** media (el interesado quedaba vivo, fuera del tablero y sin poder moverse; ningún dato se perdía).
- **Resultado obtenido:** con la persona eliminada y después su embudo (que ya no cuenta a los interesados eliminados), `POST /persons/:id/restore` y `POST /providers/:id/restore` devolvían el interesado en `leadsRestored`, vivo con su embudo y su etapa eliminados; `PATCH /leads/:id/stage` respondía siempre 400.
- **Causa raíz:** `restorePersonInTx` revivía a los interesados arrastrados sin mirar su embudo ni su etapa y sin tomar el embudo; la restauración de un interesado sí lo hacía (409 `LEAD_PIPELINE_DELETED`).
- **Corrección:** después de bloquear a la persona toma vivo (FOR SHARE, en orden de id) cada embudo de los arrastrados: los de un embudo eliminado siguen eliminados y se informan con `reason: "pipeline-deleted"`; los de una etapa eliminada de un embudo vivo vuelven en la etapa por defecto (`stageChanged`). El resumen de la web los cuenta aparte. De paso (observaciones menores): el bloqueo del embudo filtra la inmobiliaria, agregar una etapa toma el embudo en una transacción y editar una etapa o un embudo eliminados en el medio responde 404 (CP-3616).
- **Prueba de regresión:** CP-3613 a CP-3616.
- **Evidencia rojo/verde:** CP-3613 y CP-3614 fallaron contra la rama revisada (el interesado volvía en `leadsRestored`) y pasan con la corrección. Ejecutado en local (30 nov).

## DEF-650 — Eliminar un índice cargado a mano lo borra en duro

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020; RF-14 (índices).
- **Origen:** plan técnico de la eliminación lógica, PR 5 (catálogos y configuración), tercera parte.
- **Casos que lo detectan:** CP-3599, CP-3601, CP-3602.
- **Severidad:** media (el valor movía ajustes de alquiler y no quedaba ni la fila ni quién la eliminó).
- **Resultado obtenido:** `DELETE /index-data/:id` borraba la fila con `delete`: no quedaba el valor que se había usado ni quién lo eliminó.
- **Causa raíz:** `IndexData` no estaba en la lista de eliminación lógica ni tenía columnas.
- **Corrección:** `deletedAt` y `deletedById` (migración `20261130224413_eliminacion_logica_indices_cargados_a_mano`); el modelo en la lista y su ruta en `soft`; el SQL directo del listado y del último valor filtra `deletedAt`; el `upsert` de la carga manual reactiva la fila del período (el único sigue completo) y el del lector del sistema nombra `deletedAt`. El cálculo de ajustes no cambia: lee por la extensión y vuelve al valor del sistema.
- **Prueba de regresión:** CP-3599 a CP-3604.
- **Evidencia rojo/verde:** CP-3599, CP-3601 y CP-3602 fallaron contra la rama anterior y pasan con la corrección; CP-3600 pasa antes y después; el ensayo pasa con la verificación 62. Ejecutado en local (30 nov).

## DEF-651 — Eliminar un punto de venta o el certificado ARCA los borra en duro, y la baja de un emisor no guarda quién ni cuándo

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020; facturación electrónica.
- **Origen:** plan técnico de la eliminación lógica, PR 5 (catálogos y configuración), cuarta parte.
- **Casos que lo detectan:** CP-3605, CP-3607, CP-3608, CP-3609.
- **Severidad:** media (no se perdía ningún comprobante, pero sí el registro de accesos al certificado y quién eliminó cada cosa).
- **Resultado obtenido:** `DELETE /invoices/pdv/:id` y `DELETE /invoices/certificate` borraban la fila (el certificado, también su registro de accesos); la baja del emisor solo ponía `isActive = false`.
- **Causa raíz:** los tres modelos no estaban en la lista de eliminación lógica ni tenían columnas.
- **Corrección:** `deletedAt` y `deletedById` en las tres tablas (migración `20261130225206_eliminacion_logica_emisor_punto_de_venta_y_certificado`, con el relleno de los emisores dados de baja desde su estado); los modelos en la lista y sus rutas en `soft`. El emisor mantiene `isActive` por la escritura doble y la reparación al arrancar; las búsquedas de un emisor para emitir, consultar o recuperar lo ya emitido lo encuentran también dado de baja y la emisión responde `ISSUER_INACTIVE`; los altas reactivan la fila (emisor, emisor delegado, punto de venta, sincronización con ARCA, certificado). Emitir con un punto de venta eliminado responde 400 `PDV_DELETED`. El certificado eliminado vacía su material cifrado y conserva su registro de accesos (`certificate:deleted`). La excepción de borrado del registro de accesos sale de la política.
- **Prueba de regresión:** CP-3605 a CP-3612.
- **Evidencia rojo/verde:** los 5 casos e2e fallaron contra la rama anterior (las filas no existían o no tenían las columnas; el borrado físico desde `baseClient` se resolvía) y pasan con la corrección. Ejecutado en local (30 nov).

## DEF-654 — Eliminar un punto de venta impide anular o acreditar lo emitido con él

- **Requisito afectado:** facturación electrónica: lo emitido se puede anular siempre; ADR-0020.
- **Origen:** revisión independiente de la eliminación lógica de ARCA (bloqueo B1).
- **Casos que lo detectan:** CP-3623, CP-3624, CP-3625.
- **Severidad:** alta (una factura de un cobro anulado quedaba viva sin poder acreditarse).
- **Resultado obtenido:** con el punto de venta eliminado, «Anular», la nota de crédito parcial y la nota automática del locador respondían 400 `PDV_DELETED`, y el reintento de algo ya autorizado también (el control iba antes de buscar el reintento).
- **Corrección:** el emisor y el punto de venta se controlan después de buscar el reintento; una nota de crédito no controla `PDV_DELETED` (sale en el punto del comprobante que acredita). De paso: la baja de un emisor espera sus emisiones sin resolver (409 `ISSUER_HAS_PENDING_EMISSIONS`), la sincronización no revive un punto eliminado a mano, la falta de certificado tiene código propio (409 `ARCA_CERTIFICATE_MISSING`, es/en), el tablero nombra a los emisores históricos y la reparación al arrancar cubre la reactivación de la versión anterior.
- **Prueba de regresión:** CP-3623 a CP-3626.
- **Evidencia rojo/verde:** CP-3623 a CP-3625 fallaron contra la rama revisada (400 `PDV_DELETED`; el trabajo del locador quedaba Fallido) y pasan con la corrección. Ejecutado en local (1 dic).

## DEF-653 — «Dar de baja» un servicio o una categoría y eliminarlos son lo mismo

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020.
- **Origen:** plan técnico de la eliminación lógica, PR 5 (servicios y categorías de reclamo).
- **Casos que lo detectan:** CP-3617, CP-3618, CP-3619.
- **Severidad:** media.
- **Resultado obtenido:** `DELETE /services/:id` y `DELETE /ticket-categories/:id` solo ponían `isActive = false`, igual que una pausa; la pantalla lo llamaba «Dar de baja» y ofrecía reactivar. No había forma de eliminar, ni quedaba quién ni cuándo.
- **Causa raíz:** los modelos no estaban en la lista de eliminación lógica y el mismo campo servía para las dos cosas.
- **Corrección:** `deletedAt` y `deletedById` (migración `20261130233946_eliminacion_logica_servicios_y_categorias_de_reclamo`, sin relleno: todo lo apagado antes queda vivo y pausado, y una consulta de solo lectura en `docs/despliegue.md` lista lo que la auditoría habría dado por eliminado); `DELETE` elimina (con escritura doble en `isActive`) y `PATCH isActive` pausa y reactiva; la web separa *Dar de baja* de *Eliminar*; el nombre de categoría pasa a único parcial; la importación no recrea un servicio eliminado.
- **Prueba de regresión:** CP-3617 a CP-3622.
- **Evidencia rojo/verde:** los 3 casos e2e fallaron contra la rama anterior (la fila no tenía las columnas; el borrado físico desde `baseClient` se resolvía) y pasan con la corrección. Ejecutado en local (1 dic).
## DEF-656 — La renovación de la sesión del portal no tenía un límite de intentos propio
## DEF-655 — El alta de un interesado desde el embudo se vinculaba en silencio a otra persona con el mismo correo o teléfono

- **Requisito afectado:** RF-02 (personas) y gestión de interesados; integridad de los datos de clientes.
- **Origen:** plan de personas y usuarios (§0 y §1.5), a partir de la observación del profesor sobre los duplicados.
- **Casos que lo detectan:** CP-3648, CP-3651.
- **Severidad:** media: un familiar que comparte el teléfono quedaba como el interesado de otra persona, sin aviso.
- **Resultado obtenido:** `POST /leads` sin `personId` buscaba la primera persona con el mismo correo o teléfono exactos (sin normalizar) y le colgaba el interesado.
- **Causa raíz:** `_findOrCreatePerson` decidía por su cuenta en lugar de preguntar.
- **Corrección:** el alta usa el control de duplicados (ADR-0026): con coincidencias responde 409 `PERSON_POSSIBLE_DUPLICATE` y la pantalla ofrece *Usar esta persona* (manda `personId`) o *Es otra persona* (manda la confirmación).
- **Prueba de regresión:** CP-3648, CP-3651.
- **Evidencia rojo/verde:** las pruebas se escribieron antes del código; la e2e esperaba 409 y la API vinculaba con 201. Pasan con la corrección. Ejecutado en local (30 nov).

- **Requisito afectado:** seguridad del portal del inquilino.
- **Origen:** plan de personas y usuarios (§0.6).
- **Casos que lo detectan:** CP-3653.
- **Severidad:** baja: el token de refresco no se puede adivinar (256 bits), pero la ruta pública solo tenía el límite general de 600 pedidos por minuto.
- **Resultado obtenido:** `POST /portal/auth/refresh` no declaraba `@Throttle`.
- **Causa raíz:** al poner el límite de credenciales en el ingreso y en la definición de contraseña del portal quedó afuera la renovación, que no prueba contraseñas.
- **Corrección:** límite propio de 20 por minuto (`REFRESH_THROTTLE`), más holgado que el de las credenciales porque cada pestaña abierta renueva por su cuenta.
- **Prueba de regresión:** CP-3653.
- **Evidencia rojo/verde:** la prueba se escribió antes del código (no compilaba sin `REFRESH_THROTTLE`) y pasa con la corrección. Ejecutado en local (1 dic).
## DEF-637 — Dos Admin que se quitaban el rol uno al otro a la vez dejaban a la inmobiliaria sin Admin

- **Requisito afectado:** gestión del equipo (usuarios y roles), seguridad.
- **Origen:** plan de personas y usuarios (§3.7), al revisar la regla del último Admin para los roles múltiples.
- **Casos que lo detectan:** CP-3530.
- **Severidad:** media: la inmobiliaria queda sin quien configure, invite o restablezca contraseñas, y solo se recupera desde la base. Requiere dos acciones simultáneas de dos Admin.
- **Resultado obtenido:** `PATCH /users/:id` y `POST /users/:id/deactivate` contaban los demás Admin activos y escribían por separado. Dos pedidos a la vez contaban cada uno un Admin restante y los dos se aplicaban.
- **Causa raíz:** la comprobación y la escritura no estaban en una transacción serializada por inmobiliaria.
- **Corrección:** las dos operaciones corren en una transacción que primero toma `pg_advisory_xact_lock(hashtext('realfy:admins:' || tenantId))` y recién después relee al usuario, cuenta a los activos con Admin entre sus `roles` y escribe (ADR-0025). El segundo pedido ve que ya no queda otro Admin y responde 409 `LAST_ADMIN`.
- **Prueba de regresión:** CP-3530 (unitaria: el cerrojo se toma antes de contar; e2e: dos quitas a la vez dejan un Admin).
- **Evidencia rojo/verde:** la unitaria falla contra el código anterior (no hay transacción ni cerrojo) y pasa con la corrección. La e2e de la carrera depende del orden en que llegan los pedidos: con el cerrojo pasa siempre; sin él puede pasar por casualidad, así que no se toma como evidencia del rojo. Ejecutado en local (30 nov).

## DEF-638 — Una espera larga del cerrojo de los Admin terminaba en 500

- **Requisito afectado:** gestión del equipo (usuarios y roles).
- **Origen:** revisión independiente del PR de roles múltiples (m3).
- **Casos que lo detectan:** CP-3547.
- **Severidad:** baja: hace falta que otra operación del equipo retenga el cerrojo de la misma inmobiliaria más de 5 segundos.
- **Resultado obtenido:** la transacción del cerrojo usaba los plazos por defecto de Prisma; una espera larga la vencía (P2028) y la API respondía 500.
- **Causa raíz:** sin tope para la espera del cerrojo ni traducción del vencimiento a un error de negocio.
- **Corrección:** `SET LOCAL lock_timeout = '5s'` antes de pedir el cerrojo, plazos explícitos (`maxWait` 5 s, `timeout` 15 s) y 409 `TEAM_CHANGE_BUSY` ante un 55P03 o un P2028 (ADR-0025).
- **Prueba de regresión:** CP-3547.
- **Evidencia rojo/verde:** las pruebas se escribieron antes del código; la unitaria no puede pasar sin el `SET LOCAL` y los plazos explícitos, y la e2e, sin `lock_timeout`, queda a merced del plazo por defecto de la transacción (P2028, 500). Pasan con la corrección. Ejecutado en local (30 nov).

## DEF-665 — Quitar una cuenta, un poder o un rol los borra en duro

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020.
- **Origen:** plan técnico de la eliminación lógica, PR 6 (datos de persona).
- **Casos que lo detectan:** CP-3700, CP-3703, CP-3704, CP-3707, CP-3708.
- **Severidad:** media.
- **Resultado obtenido:** `DELETE /persons/:id/bank-accounts/:accountId`, `/powers/:powerId` y `/roles/:roleId`, la baja del perfil de proveedor (rol Proveedor) y la unión de personas (roles y cuentas repetidos) borraban la fila. No quedaba quién ni cuándo, y un rol quitado y vuelto a asignar era otra fila.
- **Causa raíz:** los modelos no estaban en la lista de eliminación lógica.
- **Corrección:** `deletedAt` y `deletedById` (migración `20261201001408_eliminacion_logica_cuentas_poderes_y_roles`, sin relleno); los tres modelos en la lista y sus rutas en `soft`; `ensureRole` reactiva el rol quitado con su `upsert`; la unión marca los repetidos y sus reglas de repetidos leen también las filas eliminadas (un rol quitado de la conservada vuelve con los datos del vivo de la unida).
- **Prueba de regresión:** CP-3700 a CP-3710.
- **Evidencia rojo/verde:** 8 de los 9 casos e2e fallaron contra la rama anterior (la fila no existía o no tenía las columnas; el borrado físico desde `baseClient` se resolvía) y pasan con la corrección; CP-3705 pasaba antes y fija que los contratos no cambian. Ejecutado en local (1 dic).

## DEF-666 — Quitar la cuenta de cobro de un locador de un contrato abierto lo dejaba sin cuenta

- **Requisito afectado:** pago al locador; ADR-0020.
- **Origen:** plan técnico de la eliminación lógica, PR 6 (datos de persona).
- **Casos que lo detectan:** CP-3701.
- **Severidad:** alta (dinero).
- **Resultado obtenido:** la cuenta se borraba y la clave foránea (`onDelete: SetNull`) dejaba al locador del contrato vigente sin cuenta de cobro, sin aviso; con la eliminación lógica sin control, el locador seguiría cobrando en una cuenta quitada.
- **Causa raíz:** quitar una cuenta no miraba si era la cuenta de cobro de un locador vigente.
- **Corrección:** 409 `BANK_ACCOUNT_IN_USE` (con los contratos en `items`) si un locador vigente (sin fin o con fin futuro) de un contrato abierto cobra en ella; con el contrato cerrado se quita y el locador la sigue mostrando marcada. Una cuenta quitada no se puede elegir para un locador.
- **Prueba de regresión:** CP-3701, CP-3709.
- **Evidencia rojo/verde:** CP-3701 falló contra la rama anterior (la quita respondía 200) y pasa con la corrección. Ejecutado en local (1 dic).

## DEF-696 — La cuenta quitada de un locador ya terminado trababa la edición de los locadores

- **Requisito afectado:** reparto y cobro de los locadores; ADR-0020.
- **Origen:** revisión de la parte 6a de la eliminación lógica.
- **Casos que lo detectan:** CP-3825, CP-3826.
- **Severidad:** alta (el operador no podía guardar los locadores de un contrato abierto).
- **Resultado obtenido:** con la cuenta de un locador ya terminado quitada, cualquier `PUT /contracts/:id/lessors` o `PATCH` de esa fila daba 400 «La cuenta elegida no pertenece al locador», y el editor mostraba «Sin cuenta» en la fila.
- **Causa raíz:** `assertLessorRefs` buscaba la cuenta filtrada (solo viva) aunque la fila no la cambiara.
- **Corrección:** la cuenta se exige viva solo si es nueva o cambia respecto de la guardada; elegir una quitada responde 400 `BANK_ACCOUNT_DELETED`. El editor muestra la cuenta quitada de la fila como *(eliminada)*.
- **Prueba de regresión:** CP-3825, CP-3826, CP-3833, CP-3836.
- **Evidencia rojo/verde:** el PUT y el PATCH de CP-3825 daban 400 sobre la rama anterior; pasan con la corrección. Ejecutado en local (1 dic).

## DEF-697 — Reabrir un contrato cerrado dejaba al locador cobrando en una cuenta quitada

- **Requisito afectado:** pago al locador; ADR-0020.
- **Origen:** revisión de la parte 6a.
- **Casos que lo detectan:** CP-3827, CP-3828, CP-3832.
- **Severidad:** alta (dinero).
- **Resultado obtenido:** con la cuenta quitada mientras el contrato estaba cerrado, la prórroga de palabra, la renovación de un vencido y deshacer la entrega lo dejaban abierto con un locador vigente sobre esa cuenta.
- **Causa raíz:** ninguno de los flujos miraba las cuentas de los locadores vigentes.
- **Corrección:** 409 `LESSOR_BANK_ACCOUNT_DELETED` (con `params.count` y los locadores en `items`, traducido) en `reactivateExpired` y en `undoHandover`; hay que cambiar la cuenta del locador antes.
- **Prueba de regresión:** CP-3827, CP-3828, CP-3832, CP-3837.
- **Evidencia rojo/verde:** la prórroga y deshacer la entrega de CP-3828 respondían 2xx sobre la rama anterior; ahora 409. Ejecutado en local (1 dic).

## DEF-698 — Quitar una cuenta y asignarla a un locador a la vez

- **Requisito afectado:** pago al locador; ADR-0020.
- **Origen:** revisión de la parte 6a.
- **Casos que lo detectan:** CP-3833, CP-3834, CP-3835.
- **Severidad:** media.
- **Resultado obtenido:** sin cerrojo, una asignación en curso y la baja de la misma cuenta podían confirmarse las dos.
- **Causa raíz:** ni la baja ni la asignación (ni la unión de personas) bloqueaban la fila de la cuenta.
- **Corrección:** quitar toma la cuenta con `FOR UPDATE` (con la inmobiliaria) y comprueba dentro de la transacción; asignarla la toma `FOR SHARE`, y el alta del contrato valida sus locadores dentro de su transacción; la unión toma las cuentas repetidas y las que quedan, en orden, y responde 409 si una se quitó.
- **Prueba de regresión:** CP-3833 a CP-3835.
- **Evidencia rojo/verde:** pruebas unitarias del cerrojo (rojas antes: no había consulta de bloqueo). La carrera real no se reproduce de forma determinista. Ejecutado en local (1 dic).

## DEF-699 — Cuenta quitada predeterminada, vista previa de la unión y escritura de `ensureRole`

- **Requisito afectado:** consistencia de las cuentas; ADR-0020.
- **Origen:** revisión de la parte 6a.
- **Casos que lo detectan:** CP-3829, CP-3830, CP-3835.
- **Severidad:** baja.
- **Resultado obtenido:** la cuenta quitada conservaba `isDefault`; la vista previa de la unión contaba las cuentas y poderes quitados como filas que pasan; `ensureRole` hacía un `UPDATE` en cada alta aunque el rol ya existiera.
- **Causa raíz:** la baja no tocaba `isDefault`; la regla de repunte cuenta también lo quitado; el `upsert` siempre actualiza.
- **Corrección:** la baja y la unión dejan `isDefault` en falso; la vista previa cuenta solo lo vivo; `ensureRole` lee primero y escribe solo si falta o está quitado.
- **Prueba de regresión:** CP-3829, CP-3830, CP-3835.
- **Evidencia rojo/verde:** CP-3829 y CP-3830 fallan sobre la rama anterior. Ejecutado en local (1 dic).


### DEF-631 - En inglés las fechas salían como `11/30/2026`

- **Síntoma:** en la interfaz en inglés las fechas numéricas salían con el mes antes del día (`11/30/2026`), que un lector argentino lee al revés, y los formatos del índice usaban un idioma fijo.
- **Causa raíz:** el estilo numérico dependía del locale `en-US`, y los formatos del índice se armaban a mano con `toLocaleDateString`.
- **Corrección:** `lib/format.ts` escribe en inglés el día antes del mes y el mes con letras (`30 Nov 2026`); los formatos del índice pasan por los mismos ayudantes; una prueba estática impide volver a formatear con un idioma fijo.
- **Prueba de regresión:** CP-3488 y CP-3491.
- **Evidencia rojo/verde:** CP-3488 devolvía `11/30/2026` contra el código anterior; pasa con la corrección. Ejecutado en local (30 nov).

### DEF-632 - En inglés el peso argentino se escribía `ARS 1,234.50`

- **Síntoma:** al cambiar a inglés, los importes en pesos cambiaban de símbolo (`ARS`) y los dólares quedaban como `$`, igual que los pesos en español.
- **Causa raíz:** el formateo de importes delegaba el símbolo en el locale `en-US`.
- **Corrección:** en inglés cambian los separadores y no la moneda (`$1,234.50`, `US$1,234.50`); el lector de importes toma el símbolo del mismo lugar que el formateador, así que lo copiado de la pantalla sigue pegándose bien.
- **Prueba de regresión:** CP-3489 y la tabla de símbolos de CP-3035.
- **Evidencia rojo/verde:** CP-3489 devolvía `ARS 1,234,567.50` contra el código anterior; pasa con la corrección. Ejecutado en local (30 nov).

### DEF-633 - Los formatos que no recibían el idioma salían siempre en argentino

- **Síntoma:** unas 180 llamadas a los ayudantes de formato no pasaban el idioma y mostraban fechas e importes con el formato argentino aun con la pantalla en inglés.
- **Causa raíz:** sin locale, `intlLocale` devolvía `es-AR` fijo.
- **Corrección:** sin locale rige el idioma de la pantalla (`<html lang>`), que ya fija el idioma de cada ruta.
- **Prueba de regresión:** CP-3488.
- **Evidencia rojo/verde:** contra el código anterior `formatDate` sin locale con la pantalla en inglés devolvía `30/11/2026`; pasa con la corrección. Ejecutado en local (30 nov).

### DEF-634 - 183 códigos de error de la API sin traducir

- **Síntoma:** al fallar una operación, la pantalla mostraba el mensaje crudo del servidor para 183 de los 551 códigos que la API puede devolver, en el idioma que tuviera cada mensaje.
- **Causa raíz:** la lista de `errors.codes` se armó a mano y una sola prueba cubría tres módulos.
- **Corrección:** los 183 códigos tienen su texto en los dos idiomas, con el glosario; una prueba genera la lista desde el código fuente de la API y falla si aparece un código sin traducción.
- **Prueba de regresión:** CP-3490.
- **Evidencia rojo/verde:** CP-3490 listaba 183 códigos faltantes contra las traducciones anteriores; pasa con la corrección. Ejecutado en local (30 nov).

### DEF-635 - Treinta pantallas mostraban el mensaje crudo de la API en vez del texto de su código

- **Síntoma:** liquidaciones, cargos, comisiones, diferencias de alquiler, índices, tickets, puntaje y otras pantallas mostraban el mensaje de la API sin pasar por la traducción del código.
- **Causa raíz:** cada pantalla resolvía el mensaje por su cuenta con `err instanceof ApiRequestError ? err.message : ...`.
- **Corrección:** esas pantallas usan `useErrorText`, que muestra el texto del código en el idioma de la pantalla y, solo si no hay, el mensaje de la API; una prueba estática impide el patrón anterior.
- **Datos que no se pierden:** 90 códigos cuyo mensaje se arma con datos (un mes, un importe, una lista, un estado) los mandan ahora en `params` y su traducción los interpola con el formato del idioma; el texto libre de un tercero (el motivo de ARCA, la fuente de un índice, el error de una plantilla) viaja en `detail` y se muestra tal cual debajo del texto traducido. Donde un mismo código se lanza en otro lugar sin datos, el código tiene su texto sin datos (`errors.codesFallback`).
- **Prueba de regresión:** CP-3492, CP-3496 y CP-3497.
- **Evidencia rojo/verde:** CP-3492 marcaba 30 pantallas contra el código anterior; CP-3496 fallaba en 6 casos (el motivo de ARCA, la lista de documentos, un importe, un mes, una fecha y una variante) y CP-3497 marcaba 17 lugares sin datos; pasan con la corrección. Ejecutado en local (30 nov).
- **Pendiente (sin número libre: la banda DEF-631 a DEF-636 está usada, se anota acá):**
  - Los errores de la importación de CSV (`step-validation`, filas sin código) se muestran con el mensaje del servidor; los de la importación por lote están en DEF-675.
  - Los estados (Pendiente, Activo) que viajan en `params` se muestran como los guarda la API (en español).
  - Quedan sin datos, por ser identificadores internos o errores que la web no puede provocar: los «no se encontró» (un id), `INVALID_MAPPING`, `INVALID_PARAM_TYPE`, `UNKNOWN_CHECK`, `INTEGER_REQUIRED`, `MUST_BE_POSITIVE`, `INVALID_STAGE_ID`; y los bloqueos de baja con lista de entidades (`PERSON_HAS_OPEN_CONTRACTS`, `PROPERTY_HAS_ACTIVE_CONTRACTS`), cuya lista ya viaja estructurada en `entities`.

### DEF-636 - Marcadores de posición escritos en español dentro de componentes

- **Síntoma:** los campos de correo del ingreso, del registro y del portal, y el de la dirección del sitio público mostraban un ejemplo en español (`nombre@inmobiliaria.com`, `mi-inmobiliaria`) también con la pantalla en inglés.
- **Causa raíz:** textos escritos directamente en el componente.
- **Corrección:** pasan por `placeholders.*` en los dos idiomas; una prueba estática de heurística impide textos visibles en español fuera de las traducciones.
- **Prueba de regresión:** CP-3492.
- **Evidencia rojo/verde:** CP-3492 marcaba los cuatro marcadores contra el código anterior; pasa con la corrección. Ejecutado en local (30 nov).

### DEF-675 - Los errores por fila de la importación por lote se mostraban con el mensaje del servidor

- **Síntoma:** el detalle de un lote mostraba, por cada fila rechazada, el código y el mensaje del servidor (en inglés, o en español con la referencia escrita adentro), sin traducción: la importación quedaba a medias en inglés.
- **Causa raíz:** el error de una fila (`ImportRowError`) solo llevaba `code`, `message` y `field`: la referencia, el período o los importes estaban escritos dentro del mensaje, y el mismo código se usa para varias situaciones.
- **Corrección:** el error de fila lleva `params` con la situación (`kind`) y sus datos; los 21 códigos tienen su traducción en `errors.rowCodes` (es y en) con una opción por situación, y el detalle del lote los interpola. Una fila sin situación (un error de esquema o una guardada antes del cambio) muestra el texto general y debajo el mensaje original.
- **Prueba de regresión:** CP-3499.
- **Evidencia rojo/verde:** el detalle de un lote mostraba el mensaje crudo de la API en las 25 situaciones que manda el importador; con la corrección cada una sale traducida y con sus datos. Las pruebas de fila se escribieron junto con el código (no se corrieron en rojo por separado). Ejecutado en local (30 nov).

### DEF-680 - Las operaciones en lote perdían `params` y `detail` y en inglés el error volvía en español

- **Síntoma:** al aprobar o enviar liquidaciones en lote con la pantalla en inglés, el motivo de `BULK_DISCOUNT_EXCESS` y `SETTLEMENT_AFTER_CONTRACT_END` salía en español (el mensaje del servidor); lo mismo podía pasar con las filas rechazadas de la carga masiva de cargos y de boletas.
- **Causa raíz:** los tres lugares que reenvían el error de cada fila (`processBulk`, `ChargesService.bulk`, `toRowError`) copiaban solo el código y el mensaje; la traducción pedía datos (`{excessMoney}`, `{endDate}`) que la falla no traía, y la pantalla caía al mensaje del servidor.
- **Corrección:** cada falla copia `params` y `detail` del error original. Además, la prueba de códigos incluye los de `packages/shared` (se tradujeron los seis `SETTLEMENT_*`), la prueba de huecos ya no da por enviado un dato que solo aparece en el texto del mensaje, y una prueba estática detecta los reenvíos que descartan `params`.
- **Prueba de regresión:** CP-3500 a CP-3505.
- **Evidencia rojo/verde:** 4 pruebas de API y 3 de web en rojo antes de la corrección; verde después. Ejecutado en local (1 dic).
## DEF-657 — El control de duplicados de personas tenía cuatro fallas: un oráculo de DNI, una ficha repetida que no se podía guardar, un bloqueo sin salida y documentos con letras mal comparados

- **Requisito afectado:** RF-02 (personas); integridad de los datos de clientes y protección de documentos.
- **Origen:** revisión de la rama de duplicados de personas (ADR-0026).
- **Casos que lo detectan:** CP-3662 a CP-3668.
- **Severidad:** alta (la primera, que revelaba de quién es un DNI a quien no puede leer documentos) y media (las otras).
- **Resultado obtenido:** (1) `POST /persons/match` con un `excludeId` elegido por quien consulta confirmaba, por la diferencia de respuesta, de quién era un DNI o un CUIT a un rol sin lectura de documentos; (2) la edición de una ficha con un DNI, CUIT, correo o teléfono repetido de antes consultaba los valores guardados y quedaba bloqueada o pedía confirmar; (3) un varón y una mujer con el mismo número de libreta y CUIL distintos no tenían forma de darse de alta; (4) los pasaportes se comparaban por sus dígitos (dos extranjeros con `AAB123456` y `AAC123456` chocaban, y una CI uruguaya con el DNI argentino de las mismas cifras) y el umbral era de 6 dígitos, no de 7 a 8 como la calidad de datos.
- **Causa raíz:** `match` usaba `excludeId` sin mirar si el rol lee documentos; la web mandaba todos los campos y no solo los que cambian; la coincidencia por DNI no miraba el CUIL; la clave descartaba las letras.
- **Corrección:** a quien no lee documentos se le ignora `excludeId` en el bloqueo; en la edición la web consulta solo lo que cambió y la casilla dice «guardar igual»; con CUIL distintos la coincidencia por DNI solo advierte; un documento con letras se compara completo y el DNI numérico cuenta con 7 u 8 dígitos (ADR-0026).
- **Prueba de regresión:** CP-3662 a CP-3668.
- **Evidencia rojo/verde:** las pruebas se escribieron antes del arreglo y fallaron contra el código anterior; pasan con la corrección. Ejecutado en local (1 dic).

## DEF-716 — A quien no lee documentos, el aviso por «mismo DNI con otro CUIL» no se podía confirmar y servía para probar ids

- **Requisito afectado:** RF-02 (personas); protección de documentos.
- **Origen:** segunda pasada de la revisión de la rama de duplicados (ADR-0026).
- **Casos que lo detectan:** CP-3668 (Ventas), CP-3943.
- **Severidad:** alta.
- **Resultado obtenido:** el aviso llegaba sin id a un rol sin lectura de documentos, así que no podía confirmarlo y el alta quedaba imposible; además `acknowledgeDuplicates` con hasta 50 ids por pedido respondía 409 o 201 según el dueño del DNI estuviera o no entre ellos.
- **Causa raíz:** la coincidencia por DNI con CUIL distinto se separaba como advertencia sin mirar si el rol lee documentos.
- **Corrección:** a quien no lee documentos el DNI repetido bloquea siempre (`PERSON_DNI_EXISTS` sin id), en el alta y la edición de personas y proveedores y en `/persons/match`.
- **Prueba de regresión:** CP-3668, CP-3943.
- **Evidencia rojo/verde:** las pruebas se escribieron antes del arreglo y fallaron; pasan con la corrección. Ejecutado en local (1 dic).

## DEF-717 — El DNI con guiones o prefijo no coincidía y la edición mostraba un bloqueo donde la API solo advertía

- **Requisito afectado:** RF-02 (personas).
- **Origen:** segunda pasada de la revisión de la rama de duplicados (ADR-0026).
- **Casos que lo detectan:** CP-3940 a CP-3945.
- **Severidad:** media.
- **Resultado obtenido:** `12-345-678` y `DNI 12.345.678` se tomaban por documentos extranjeros y dejaban de coincidir con `12345678`; al editar solo el DNI de quien tiene CUIL la pantalla bloqueaba aunque la API iba a advertir; un cambio de documento con letras no se reconsultaba.
- **Causa raíz:** la clave del DNI no ignoraba guiones ni prefijo; la web no mandaba el CUIL guardado y comparaba solo dígitos.
- **Corrección:** se normaliza igual que la calidad de datos (prefijo, separadores, NFKC), el guion final de un carácter queda como verificador extranjero, `match` acepta `ownCuit` y la web lo manda cuando solo cambia el DNI y compara el documento completo.
- **Prueba de regresión:** CP-3940 a CP-3945.
- **Evidencia rojo/verde:** las pruebas se escribieron antes del arreglo y fallaron; pasan con la corrección. Ejecutado en local (1 dic).
## DEF-725 — Generar liquidaciones es secuencial por contrato

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño).
- **Origen:** prueba de estrés del 1 de diciembre (`../prueba-de-estres.md`).
- **Casos que lo detectan:** CP-3991, CP-3988 (prueba de estrés); CP-4090, CP-4091, CP-4098.
- **Severidad:** alta.
- **Resultado obtenido:** 27 s para crear las 110 liquidaciones de la inmobiliaria mayor y 0,8 a 1,4 s para un mes ya generado.
- **Causa raíz:** `generateForPeriod` recorría los contratos de a uno y, por cada uno, consultaba alquiler, boletas, punitorios y cargos antes de ver si la liquidación del mes ya existía.
- **Corrección:** una consulta trae las liquidaciones ya generadas del mes y esos contratos se saltean sin leer nada más; el resto se procesa de a `max(1, min(4, connection_limit / 4))` a la vez (3 con el `connection_limit=15` de `docs/despliegue.md`, para no dejar sin conexiones a los cobros), cada contrato en su transacción y con su cerrojo (mismo orden de bloqueos), y los resultados conservan el orden de los contratos. Los importes no cambian.
- **Prueba de regresión:** CP-4090, CP-4091, CP-4098 (caracterización escrita antes del cambio y verde antes y después).
- **Evidencia:** 60 contratos con la base a 8 ms de ida y vuelta (proxy local con latencia): generar tardaba 8,7 s y ahora 2,9 s; sin latencia, 0,80 s y 0,75 s. Ejecutado en local (1 dic).
- **Verificación en la segunda prueba de estrés (2 dic, Railway efímero, `../prueba-de-estres.md#segunda-corrida-después-de-las-mejoras`):** el mes ya generado responde con mediana de 240 a 380 ms (antes 0,8 a 1,4 s), pero crear el mes de la inmobiliaria mayor tardó 18,6 s (antes 27,4 s) y con 25 usuarios un `generate` de 21 agotó los 30 s: mejora parcial, el pedido sigue siendo sincrónico y no se implementó la respuesta 202 con proceso en segundo plano (CP-4526). **Estado: corregido con residuo.**
- **Pendiente que quedó y se resolvió (DEF-812):** la segunda corrida de la prueba de estrés midió 18,6 s para la inmobiliaria mayor, y con 25 usuarios una generación llegó al tiempo máximo de 30 s, porque seguía dentro del pedido HTTP. Ahora el pedido solo encola y responde 202; ver DEF-812.

## DEF-726 — Registrar un cobro serializa por inmobiliaria y responde 500 bajo carga

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño).
- **Origen:** prueba de estrés del 1 de diciembre (`../prueba-de-estres.md`).
- **Casos que lo detectan:** CP-3992, CP-3988 (prueba de estrés); CP-4092 a CP-4102.
- **Severidad:** alta (el reintento es seguro por `clientRequestId`).
- **Resultado obtenido:** 91 respuestas 500 en la rampa por transacciones vencidas a los 5 s.
- **Causa raíz:** cada cobro tomaba el cerrojo consultivo de la inmobiliaria para resolver la caja o el banco por defecto aunque ya existiera, y reservaba el número de recibo (fila del contador bloqueada hasta el commit) antes de asentar la cuenta corriente de los locadores y la auditoría, con lo que todos los cobros de una inmobiliaria hacían fila.
- **Corrección:** la cuenta por defecto y la custodia se buscan sin cerrojo y el cerrojo solo se toma para crearlas o reactivarlas (con nueva lectura adentro); la cuenta corriente de los locadores se asienta antes de numerar el recibo, pero el contador sigue bloqueado hasta el commit: después de numerar todavía se crean el recibo, el pago con su cuenta y la auditoría, y fuera de `applyPaymentInTx` el devengo de punitorios y el cambio de estado de la liquidación, así que la espera se acorta y no desaparece (con 60 cobros simultáneos con latencia, entre 16 y 22 siguen respondiendo 503). La numeración sigue siendo correlativa sin huecos ni duplicados (un `UPSERT` en la misma transacción) y los saldos no cambian. Si la transacción vence, no hay conexión libre en el pool (P2024, también en las lecturas previas) o la base corta la espera, la API responde 503 `PAYMENT_BUSY` (reutiliza `isLockConflict`: un cobro que pierde un abrazo mortal responde 503 y no 409) con `Retry-After` y la pantalla pide reintentar (traducido es/en); la clave del formulario evita duplicar.
- **Prueba de regresión:** CP-4092 a CP-4102.
- **Evidencia:** 60 cobros simultáneos de una inmobiliaria con la base a 8 ms de ida y vuelta (proxy local con latencia): antes 14 respuestas 200 y 46 respuestas 500; ahora 38 a 44 respuestas 200 y el resto 503 `PAYMENT_BUSY`, y con el reintento de la misma clave los 60 quedan registrados con recibos 1 a 60. Ejecutado en local (1 dic).
- **Verificación en la segunda prueba de estrés (2 dic, Railway efímero, `../prueba-de-estres.md#segunda-corrida-después-de-las-mejoras`):** cero respuestas 500 en la rampa de 10 a 150 usuarios (antes, 91); un solo 503 `PAYMENT_BUSY` a los 150 usuarios, reintentable y sin registrar nada. El p95 con 25 usuarios es 1,85 s (antes 3,43 s), por encima de la meta de 1 s (CP-4527).

## DEF-700 — Quitar un titular borra la fila

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020.
- **Origen:** plan técnico de la eliminación lógica, PR 6 (titularidades).
- **Casos que lo detectan:** CP-3846, CP-3848, CP-3850.
- **Severidad:** media.
- **Resultado obtenido:** `DELETE /properties/:id/ownerships/:ownershipId` borraba la fila en duro; solo quedaba la fila genérica de auditoría.
- **Causa raíz:** el modelo no estaba en la lista de eliminación lógica.
- **Corrección:** `deletedAt` y `deletedById` (migración `20261202012257_eliminacion_logica_titularidades_y_tasaciones`, sin relleno); la fila marcada sale de la ficha, de los controles de calidad y del cálculo de a quién se le carga lo que no tiene contrato.
- **Prueba de regresión:** CP-3846, CP-3848 a CP-3850.
- **Evidencia rojo/verde:** verde en local (1 dic); el código anterior no tiene las columnas ni la protección contra el borrado físico, que son lo que los casos comprueban.

## DEF-701 — Eliminar una tasación borra la fila y se audita sobre la propiedad

- **Requisito afectado:** eliminación lógica y recuperable; ADR-0020.
- **Origen:** plan técnico de la eliminación lógica, PR 6 (tasaciones).
- **Casos que lo detectan:** CP-3845, CP-3850, CP-3851, CP-3854.
- **Severidad:** media.
- **Resultado obtenido:** la tasación se borraba en duro y la fila de auditoría decía `Property` con el id de la propiedad.
- **Causa raíz:** el modelo no estaba en la lista de eliminación lógica y la ruta de tasaciones no figuraba entre las colecciones anidadas de la auditoría.
- **Corrección:** `deletedAt` y `deletedById`; `valuations` pasa al mapa de colecciones anidadas, así la baja queda sobre `PropertyValuation` con la propiedad como padre; la última tasación y el historial ignoran la eliminada.
- **Prueba de regresión:** CP-3845, CP-3850, CP-3851, CP-3854.
- **Evidencia rojo/verde:** verde en local (1 dic); antes la fila de auditoría de la baja nombraba a la propiedad, no a la tasación.

## DEF-702 — El importador reemplaza los titulares borrándolos

- **Requisito afectado:** eliminación lógica y recuperable; importación de propiedades.
- **Origen:** plan técnico de la eliminación lógica, PR 6 (importadores).
- **Casos que lo detectan:** CP-3847, CP-3853.
- **Severidad:** media.
- **Resultado obtenido:** un lote que cambiaba el conjunto de titulares los borraba y los volvía a crear, sin dejar qué había antes.
- **Causa raíz:** `deleteMany` sobre `PropertyOwnership` en el importador.
- **Corrección:** las titularidades reemplazadas se marcan con `updateMany` y el lote deja un `UPDATE` con `before`, `after` y `batchId`.
- **Prueba de regresión:** CP-3847, CP-3853.
- **Evidencia rojo/verde:** verde en local (1 dic); antes las filas anteriores se borraban sin marca ni rastro del lote.

## DEF-676 — Entre las 0 y las 3 UTC del día 1 el panel ya muestra el mes siguiente

- **Requisito afectado:** panel (ocupación y morosidad de los últimos meses).
- **Origen:** el rojo del pipeline del 1 de diciembre (DEF-678): con la prueba del contrato que todavía no empezó arreglada, seguía fallando a las 0:25 UTC.
- **Casos que lo detectan:** CP-3760, CP-3761, CP-3762; e2e `dashboard.e2e-spec.ts` («no cuenta un contrato que todavia no habia empezado»).
- **Severidad:** baja (tres horas por mes, solo lectura).
- **Resultado obtenido:** a las 0:25 UTC del 1 de diciembre (21:25 del 30 de noviembre en Buenos Aires) la serie terminaba en diciembre y contaba como ocupado un contrato que empieza el 1 de diciembre.
- **Causa raíz:** `buildMonthRange` tomaba el mes con `getUTCMonth()` del instante, no del día de Buenos Aires.
- **Corrección:** el mes actual sale de `todayInAR` (el mismo día que usan las tarjetas de vencimientos y cobranza del panel). Los instantes de la ocupación (el cierre del contrato y el alta de la operación) se comparan con el fin del mes en Buenos Aires (medianoche UTC-3) y no con el de UTC: con solo el mes corregido, un contrato entregado y cerrado el 30/11 a las 22 seguía ocupando noviembre (CP-3015 falló así en el pipeline a las 0 UTC del 1 de diciembre).
- **Prueba de regresión:** CP-3760 a CP-3762, CP-3766 y CP-3015.
- **Evidencia rojo/verde:** CP-3760 y CP-3762 fallaron contra el código anterior y pasan con la corrección; la e2e del contrato que todavía no empezó, con la prueba ya corregida, falló a las 0:25 UTC contra el código anterior y pasa con la corrección. CP-3015 con `Date` fijo en 2026-12-01T01:00Z falló (100 en lugar de 0) con solo el mes corregido y pasa con el cierre en Buenos Aires; CP-3766 no compilaba sin `eomInstant`. Las diez suites e2e que consultan el panel pasan con ese reloj y a las 0:57 UTC reales. Ejecutado en local (1 dic).

## DEF-677 — Sin fecha, las reglas vigentes de un contrato se leen al instante UTC

- **Requisito afectado:** reglas versionadas y convenios del contrato (pantalla de reglas).
- **Origen:** el rojo del pipeline del 1 de diciembre (DEF-678): CP-396, con el convenio a partir del mes siguiente, seguía fallando a las 0:25 UTC.
- **Casos que lo detectan:** CP-3763, CP-3764, CP-396.
- **Severidad:** baja (solo la lectura sin `at`; la facturación y el centro de carga piden las reglas a la fecha del hecho).
- **Resultado obtenido:** entre las 21 y las 24 de Buenos Aires, `GET /contracts/:id/terms` mostraba vigente un convenio que rige desde el día siguiente.
- **Causa raíz:** sin `at`, `listTerms` usaba `new Date()`; las vigencias son días sin hora guardados a medianoche UTC.
- **Corrección:** sin `at` usa `todayInAR()`.
- **Prueba de regresión:** CP-3763, CP-3764, CP-396.
- **Evidencia rojo/verde:** CP-3763 y CP-3764 fallaron contra el código anterior y pasan con la corrección; CP-396, con la prueba ya corregida, falló a las 0:25 UTC contra el código anterior. Ejecutado en local (1 dic).

## DEF-678 — Tres pruebas e2e dependían de la fecha y dejaron en rojo el pipeline de `main`

- **Requisito afectado:** proceso de pruebas (pipeline de integración continua).
- **Origen:** ejecución 46540010777 del pipeline de `main` (1 dic, 0:09 UTC).
- **Casos que lo detectan:** CP-396; e2e `dashboard.e2e-spec.ts` («collection aggregation correct…» y «no cuenta un contrato que todavia no habia empezado»).
- **Severidad:** media (bloquea todos los merges).
- **Resultado obtenido:** (1) CP-396 cargaba un convenio desde el 01/12/2026 y esperaba que todavía no rigiera; (2) la prueba de cobranza generaba la liquidación del mes de la máquina (UTC), y a las 0 UTC del día 1 el panel, que cuenta el mes de Buenos Aires, no la veía; (3) la del contrato que todavía no empezó lo hacía empezar dentro de 30 días, que el día 1 de un mes de 31 caen en el mismo mes.
- **Causa raíz:** fechas fijas dadas por futuras y fechas armadas con la hora de la máquina en lugar del día de Buenos Aires.
- **Corrección:** las tres pruebas arman sus fechas desde `todayInAR()`: el convenio y el contrato empiezan el 1 del mes siguiente y la liquidación es la del mes de hoy en Buenos Aires.
- **Prueba de regresión:** las mismas pruebas.
- **Evidencia rojo/verde:** rojo en la ejecución 46540010777; verde en local a las 0:20 UTC del 1 de diciembre, dentro de la franja en que fallaban (1 dic).

## DEF-679 — Un reporte programado creado de noche saltea un día, una semana o un mes

- **Requisito afectado:** reportes programados.
- **Origen:** barrido del «hoy» en UTC en la API tras DEF-678.
- **Casos que lo detectan:** CP-3765.
- **Severidad:** baja (el proceso diario corre a las 9 de Buenos Aires; afecta el alta y la edición de un envío de 21 a 24).
- **Resultado obtenido:** un envío mensual creado el 30/11 a las 22 quedaba para el 1/1 (salteaba diciembre); el diario, para pasado mañana.
- **Causa raíz:** `computeNextRunAt` contaba «mañana», «el lunes» y «el mes siguiente» desde el día UTC del instante.
- **Corrección:** cuenta desde `todayInAR(now)`.
- **Prueba de regresión:** CP-3765.
- **Evidencia rojo/verde:** CP-3765 falló contra el código anterior (mensual el 2027-01-01) y pasa con la corrección. Ejecutado en local (1 dic).

### Barrido de pruebas que dependen de la fecha (1 dic)

Las suites unitarias de la API y las de la web se corrieron con `Date` fijo (solo `Date`; los temporizadores, reales) en el 01/01/2027 01:00 UTC y el 01/02/2027 01:00 UTC, y las sospechosas además el 15/12 y el 21/12. Se corrigieron las que iban a romper antes de fin de enero, todas por la prueba y no por el código:

- `emission.legacy.spec.ts` (CP-2773): el comprobante de ARCA del 29/11 quedaba fuera de la ventana de 10 días desde el 10/12; ahora su fecha es la de hoy.
- `contract-renewal.spec.ts` y `liquidaciones-alquiler.spec.ts` (CP-2407): desde el 01/01/2027 la renovación ya rige y el informe suma enero; el reloj queda fijo en diciembre.
- `ajuste-del-mes-en-la-liquidacion.e2e-spec.ts` (CP-1269, CP-1270) y `alquiler-conforme-al-contrato.e2e-spec.ts` (CP-2401, CP-2408, CP-2404): la emitida de diciembre vencía el 10/12 y desde el 16/12 enero llevaba su multa; ahora vence dentro de 30 días.
- `ajuste-masivo.e2e-spec.ts` (CP-291, CP-1201): desde el 01/01/2027 vence un cuarto ajuste, y de 0 a 3 UTC del día 1 la prueba contaba los vencidos al instante; ahora los cuenta hasta el fin del día de Buenos Aires, como el barrido.
- `ocupacion-operaciones.e2e-spec.ts` (CP-3456): el contrato siguiente «por empezar» empezaba el 15/01/2027; ahora, dentro de 45 días.

Las fallas de `tra-signer`, `wsaa.service`, `reloj-fijo.testing` y de seis pruebas de la web (que fijan su propio reloj o esperan temporizadores) aparecen también con la fecha de hoy: son del reloj falso del barrido, no de la fecha.

## DEF-730 — Un PDF chico que se descomprime a miles de MB agota la memoria de la API

- **Requisito afectado:** obtención automática de boletas (correo y subida) y almacén de archivos.
- **Origen:** revisión del almacén de archivos y del Libro IVA (hallazgo H1).
- **Casos que lo detectan:** CP-3995, CP-3996, CP-3997, CP-3998, CP-3999.
- **Severidad:** alta (cualquiera que pueda mandar un PDF a la casilla de boletas podía reiniciar la API de todas las inmobiliarias).
- **Resultado obtenido:** la lectura del texto descomprimía el contenido de las páginas entero en el proceso de la API, con memoria lineal a lo que expande el archivo.
- **Causa raíz:** ningún camino que lee PDF de terceros acotaba los bytes descomprimidos; el analizador del almacén no descomprime el contenido de las páginas.
- **Corrección:** tope de 128 MB descomprimidos por documento, medido en streaming y con corte al pasarlo, antes de la revisión del almacén y de la lectura de texto. La boleta queda en revisión con `FILE_TOO_LARGE_UNCOMPRESSED`; el almacén responde 400 con el mismo código; el registro no lleva datos personales.
- **Prueba de regresión:** CP-3995 a CP-3999.
- **Evidencia rojo/verde:** sin el tope, la lectura de la bomba de CP-3995 no termina de forma acotada; con la corrección las pruebas pasan. Ejecutado en local (1 dic).


## DEF-723 — El panel lee toda la historia de la inmobiliaria en cada pedido

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño).
- **Origen:** prueba de estrés del 1 de diciembre (`../prueba-de-estres.md`).
- **Casos que lo detectan:** CP-3989, CP-3987.
- **Severidad:** alta (es lo primero que abre cada usuario).
- **Resultado obtenido:** con 25 usuarios `GET /dashboard/stats` tiene p50 de 2,85 s y p95 de 28,0 s; en la rampa agota los 30 s en 72 pedidos.
- **Causa raíz:** `DashboardService.getStats` trae con `findMany` todas las propiedades, los contratos activos, todas las liquidaciones con sus cobros y los reclamos abiertos y suma en memoria; a diferencia de las otras vistas del panel no usa `DashboardCacheService`.
- **Corrección propuesta:** contar y sumar en SQL (`count`, `sum`, `groupBy`) y usar el caché con la misma invalidación; objetivo p95 < 300 ms.
- **Estado:** abierto (no se corrige en el cambio que lo registra).
- **Corrección:** las liquidaciones ya no se leen enteras: las que esperan cobro (con sus cobros vigentes) se leen fila por fila, y lo cobrado, lo esperado de los últimos seis meses, la cuenta del mes y las monedas salen de cuatro `groupBy` en la base. La agenda toma las cinco más antiguas ya ordenadas por vencimiento y, a igual vencimiento, por alta. Sin caché nuevo.
- **Prueba de regresión:** CP-4070, CP-4085, CP-4086.
- **Evidencia rojo/verde:** CP-4070 se escribió y pasó contra el código anterior y sigue verde. Medido en local sobre 7.200 liquidaciones, 6.705 cobros y 200 contratos: 325 ms antes y 71 ms después con un pedido, y de 2.008 ms a 319 ms con ocho a la vez. Ejecutado en local (1 dic).
- **Estado:** corregido (1 dic).
- **Verificación en la segunda prueba de estrés (2 dic, Railway efímero, `../prueba-de-estres.md#segunda-corrida-después-de-las-mejoras`):** `GET /dashboard/stats` con 25 usuarios: p50 de 2,85 s a 436 ms y p95 de 28,0 s a 1,90 s; ya no escala con la historia, pero no llega a la meta de p95 < 1 s (CP-4524).

## DEF-724 — Los reportes cargan todos los cobros con relaciones anidadas

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño).
- **Origen:** prueba de estrés del 1 de diciembre (`../prueba-de-estres.md`).
- **Casos que lo detectan:** CP-3990, CP-3988.
- **Severidad:** alta.
- **Resultado obtenido:** `propertyProfitability` tarda 1,2 s solo, 17 a 22 s con 8 simultáneos y p95 de 11,3 s con 25 usuarios; en la rampa llega a 44 % de errores con 80 usuarios. La consulta de cobros dura 8,7 ms en reposo y 2.000 ms de media bajo carga (el tiempo es de la API).
- **Causa raíz:** `ReportsService` hace `findMany` de todos los cobros del rango con `include` de liquidación, contrato, propiedad, comisión y comprobantes y agrega con `Decimal` en JavaScript; falta un índice por `(tenantId, paidAt)`.
- **Corrección propuesta:** agregar en SQL, índice parcial `payments(tenantId, paidAt) WHERE voidedAt IS NULL`, límite de reportes simultáneos por inmobiliaria.
- **Estado:** corregido (1 dic, #310); confirmado con datos de volumen el 2 dic.
- **Verificación en la segunda prueba de estrés (2 dic, Railway efímero, `../prueba-de-estres.md#segunda-corrida-después-de-las-mejoras`):** con 25 usuarios, `propertyProfitability` pasó de p95 11,3 s a 257 ms, `commissionSummary` de 11,1 s a 1,40 s, `morosidad` de 9,67 s a 1,33 s y `cashFlow` de 8,18 s a 643 ms; la consulta de cobros ya no figura entre las lentas (CP-4525).

## DEF-727 — No hay protección contra la saturación: los pedidos cuelgan 30 s y el rendimiento cae

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño).
- **Origen:** prueba de estrés del 1 de diciembre (`../prueba-de-estres.md`).
- **Casos que lo detectan:** CP-3993, CP-3988.
- **Severidad:** alta.
- **Resultado obtenido:** pasado el máximo de 7,0 pedidos/s el rendimiento baja a unos 3, el p50 sube de 0,2 a 8 s, 222 pedidos quedan sin respuesta a los 30 s y hay 502 en el inicio de sesión; una inmobiliaria que pide reportes degrada a todas.
- **Causa raíz:** una réplica, sin tiempo máximo de pedido ni límite de concurrencia por inmobiliaria o por tipo de endpoint, y sin `connection_limit` explícito en Prisma (pico de 66 conexiones de 100; con una segunda réplica podrían superar el máximo).
- **Corrección propuesta:** `connection_limit` explícito por réplica, 2 réplicas, tiempo máximo de pedido de 15 s con 503 y `Retry-After`, cola de trabajos pesados con concurrencia por inmobiliaria.
- **Estado:** abierto (no se corrige en el cambio que lo registra).
- **Causa raíz:** una réplica, sin tiempo máximo de pedido ni límite de concurrencia, y sin `connection_limit` explícito en Prisma (pico de 66 conexiones de 100; con una segunda réplica podrían superar el máximo).
- **Corrección:** límite de concurrencia con cola acotada (503 `SERVER_BUSY` con `Retry-After` antes de empezar el pedido), tiempo máximo de 25 s por lectura (503 `REQUEST_TIMEOUT` sobre la respuesta, sin matar el trabajo ni cortar escrituras), salud siempre exenta, valores configurables por variable de entorno, `connection_limit` y `pool_timeout` documentados y la web con el mensaje de reintentar en español e inglés. Queda fuera, como trabajo de DEF-723 a DEF-726, el costo de los pedidos pesados y la concurrencia por inmobiliaria.
- **Prueba de regresión:** CP-4110 a CP-4123.
- **Estado:** corregido (1 dic).
- **Verificación en la segunda prueba de estrés (2 dic, Railway efímero, `../prueba-de-estres.md#segunda-corrida-después-de-las-mejoras`):** la rampa ya no colapsa: el rendimiento se mantiene entre 13 y 19 pedidos/s (antes caía de 7 a 3), no hubo pedidos colgados hasta los 30 s y el p99 máximo fue de 7,2 s. Los 503 `SERVER_BUSY` y `REQUEST_TIMEOUT` no se dispararon (no se llenó el límite con 150 usuarios), así que su comportamiento bajo saturación real no quedó medido (CP-4528).

## DEF-728 — El inicio de sesión se encola en el grupo de 4 hilos de libuv

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño).
- **Origen:** prueba de estrés del 1 de diciembre (`../prueba-de-estres.md`).
- **Casos que lo detectan:** CP-3987.
- **Severidad:** media.
- **Resultado obtenido:** `POST /auth/login` tiene p50 de 654 ms con 10 usuarios y de 1,31 s con 25 (red incluida); 12 inicios simultáneos se resuelven en tres tandas; 3 respuestas 502 en la rampa.
- **Causa raíz:** bcrypt de costo 12 en el grupo de hilos por defecto de Node (4): unos 11 inicios por segundo por réplica.
- **Corrección propuesta:** `UV_THREADPOOL_SIZE=8` y medir, y que el cliente reutilice el token de refresco en lugar de iniciar sesión de nuevo.
- **Estado:** abierto (no se corrige en el cambio que lo registra).
- **Corrección:** la rentabilidad por propiedad, el flujo de caja y el resumen de comisiones suman en la base (SQL con la inmobiliaria explícita, importes `numeric` exactos y la comisión por porcentaje redondeada cobro por cobro, como antes), con los comprobantes y sus notas de crédito contados una vez por cobro; las filas salen en el orden de alta de los cobros. Los pagos al locador se agrupan por día y moneda y la morosidad lee solo los campos que usa. Índice `payments("tenantId", "paidAt")`: con 275.000 cobros de 40 inmobiliarias, un mes de una inmobiliaria pasó de recorrer sus 6.705 cobros (1,2 ms) a leer 77 filas (0,07 ms). No se limitó la concurrencia de reportes: queda para el límite por inmobiliaria de DEF-727.
- **Prueba de regresión:** CP-4073 a CP-4085, CP-4087, CP-4089.
- **Evidencia rojo/verde:** las salidas de CP-4073 a CP-4084 se fijaron contra el código anterior y siguen verdes; sobre los datos medianos las salidas completas de los ocho pedidos son iguales (salvo el orden de las filas empatadas, que antes no estaba definido). Medido en local (un pedido / ocho a la vez): rentabilidad 1.405 ms / 6.402 ms antes y 40 ms / 125 ms después; flujo de caja 525 / 2.655 y 53 / 175; comisiones 2.065 / 10.506 y 550 / 3.658; morosidad 200 / 1.335 y 103 / 750. Ejecutado en local (1 dic).
- **Estado:** corregido (1 dic).
- **Verificación en la segunda prueba de estrés (2 dic, Railway efímero, `../prueba-de-estres.md#segunda-corrida-después-de-las-mejoras`):** con 10 usuarios la mediana del inicio de sesión bajó de 654 a 391 ms, pero con 25 simultáneos no mejoró (p50 de 1,31 s a 1,48 s; p95 2,0 s; 15 pedidos): el costo es de CPU y los hilos extra se turnan los mismos núcleos. **Estado: corregido con residuo** (falta que el cliente reutilice el token de refresco) (CP-4522).

## DEF-729 — La deuda y la morosidad leen o cuentan de más

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño).
- **Origen:** prueba de estrés del 1 de diciembre (`../prueba-de-estres.md`).
- **Casos que lo detectan:** CP-3987, CP-3988.
- **Severidad:** media.
- **Resultado obtenido:** `GET /payments/debt` tiene p95 de 1,84 s con 25 usuarios y 6,26 s con 80.
- **Causa raíz:** `debtSummary` trae todas las liquidaciones por cobrar con sus cobros y suma en memoria; `getDelinquencyRate` lanza 26 consultas `count` por pedido (2 más 24 de la tendencia de 12 meses).
- **Corrección propuesta:** un `groupBy` por estado y moneda para la deuda y una sola consulta con `FILTER` por mes para la tendencia.
- **Estado:** corregido (1 dic, #310); confirmado con datos de volumen el 2 dic.
- **Verificación en la segunda prueba de estrés (2 dic, Railway efímero, `../prueba-de-estres.md#segunda-corrida-después-de-las-mejoras`):** `GET /payments/debt` con 25 usuarios: p95 de 1,84 s a 682 ms; `getDelinquencyRate`, p95 de 535 ms (CP-4522).

## DEF-734 — Invitar a un correo con cuenta en otra inmobiliaria revelaba que la tenía

- **Requisito afectado:** gestión del equipo, privacidad entre inmobiliarias.
- **Origen:** plan de personas y usuarios (§8.1, enumeración de cuentas).
- **Casos que lo detectan:** CP-4029, CP-1672.
- **Severidad:** media: un Admin podía comprobar qué correos tienen cuenta en cualquier otra inmobiliaria.
- **Resultado obtenido:** `POST /users/invite` miraba todas las inmobiliarias y respondía 400 `USER_ALREADY_EXISTS` si el correo existía en cualquiera.
- **Causa raíz:** el control de correo ocupado estaba en el momento de invitar, que ve quien invita.
- **Corrección:** invitar solo controla la propia inmobiliaria; el control global (`EMAIL_IN_USE`) pasa a aceptar, que solo ve quien tiene el token. **Cobertura parcial:** quien tiene el token, incluido el Admin que lo copió con «Copiar enlace», sí ve si el correo está ocupado; desde DEF-736 cada prueba gasta la invitación (queda revocada), así que cuesta una invitación nueva y choca con los topes de DEF-737. Que el dueño del correo lo verifique antes de crear la cuenta es una decisión de diseño pendiente.
- **Prueba de regresión:** CP-4029, CP-4021, CP-1672.
- **Evidencia rojo/verde:** CP-4029 y CP-1672 fallaban con el código anterior (400 en lugar de 201). Ejecutado en local (1 dic).

## DEF-735 — El listado del equipo revelaba si el correo de una invitación vencida tenía cuenta en otra inmobiliaria

- **Requisito afectado:** gestión del equipo, privacidad entre inmobiliarias.
- **Origen:** revisión del paso A1 (§8.1).
- **Casos que lo detectan:** CP-4030.
- **Severidad:** baja: hacía falta que la invitación estuviera vencida.
- **Resultado obtenido:** `GET /users` buscaba los correos de las invitaciones vencidas con el cliente de todas las inmobiliarias y marcaba `EMAIL_REGISTERED` también si la cuenta era de otra.
- **Causa raíz:** el motivo se calculaba sin acotar a la inmobiliaria del pedido.
- **Corrección:** se busca solo entre los usuarios de la propia inmobiliaria. **Cobertura parcial:** cubre el motivo `EMAIL_REGISTERED` del listado; el vencimiento anticipado de las invitaciones abiertas de otras inmobiliarias que dejaba ver `invitationExpiresAt` se eliminó en DEF-736 (CP-4129).
- **Prueba de regresión:** CP-4030.
- **Evidencia rojo/verde:** CP-4030 falla contra la consulta anterior (se hacía con el cliente base). Ejecutado en local (1 dic).

## DEF-736 — Un enlace con un correo ocupado se podía repetir gratis y su activación vencía invitaciones de otras inmobiliarias

- **Requisito afectado:** gestión del equipo, privacidad entre inmobiliarias.
- **Origen:** revisión de seguridad del paso A1 (R2, R3, R4, R5 y R6).
- **Casos que lo detectan:** CP-4128, CP-4129, CP-4130, CP-4131, CP-4132, CP-4134, CP-4135.
- **Severidad:** media.
- **Resultado obtenido:** `EMAIL_IN_USE` revertía la transacción y el enlace no se gastaba: quien lo tenía (también el Admin con «Copiar enlace») probaba cuantos correos quisiera. Activar una invitación vencía las abiertas del mismo correo en otras inmobiliarias (se veía en `invitationExpiresAt`). El reclamo no exigía el token vigente, dar de baja a quien invitó dejaba sus enlaces vivos, `complete` aceptaba un formulario de otro sitio y el registro no tomaba el cerrojo por correo.
- **Causa raíz:** el reclamo se hacía por `id`; el control de correo ocupado y la baja no tocaban el enlace; `complete` no miraba el tipo de contenido ni el origen.
- **Corrección:** `EMAIL_IN_USE` revoca el enlace (fuera de la transacción); se quitó el vencimiento cruzado; el reclamo exige `tokenHash`; la baja o la pérdida del rol Admin revocan lo que invitó; `complete` exige JSON y rechaza pedidos de otro sitio; el registro toma el cerrojo por correo.
- **Prueba de regresión:** CP-4128 a CP-4135.
- **Evidencia rojo/verde:** las pruebas no existían antes y fallan contra el código anterior (el enlace seguía abierto, `invitationExpiresAt` cambiaba, el formulario creaba la cuenta). Ejecutado en local (1 dic).

## DEF-737 — La invitación por correo no tenía tope y sale aunque el envío esté apagado

- **Requisito afectado:** reputación del dominio de correo y abuso por registro abierto.
- **Origen:** revisión de seguridad del paso A1 (R1).
- **Casos que lo detectan:** CP-4125, CP-4126, CP-4127, CP-4136, CP-4137.
- **Severidad:** alta (bloqueante del piloto).
- **Resultado obtenido:** cualquiera que se registrara podía invitar a direcciones ajenas o reenviar en bucle, y el correo salía por `notificaciones@` aunque `MESSAGING_MODE=off`. Además, las invitaciones retenidas antes del despliegue salían en la primera pasada del despacho.
- **Causa raíz:** sin límite propio en `invite`/`resend`/`link`, sin tope por enlace ni por inmobiliaria.
- **Corrección:** límite de 10 por minuto, 5 envíos por enlace (`ACCESS_LINK_SEND_LIMIT`) y 50 por inmobiliaria cada 24 horas (`ACCESS_DAILY_SEND_LIMIT`, configurable); la migración cancela la cola vieja de invitaciones y el despacho solo manda las de un `AccessLink`.
- **Prueba de regresión:** CP-4125, CP-4126, CP-4127, CP-4136, CP-4137.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (1 dic).

## DEF-766 — Los topes de invitaciones por correo se multiplicaban con el registro público y se podían superar en paralelo

- **Requisito afectado:** reputación del dominio de correo y abuso por registro abierto.
- **Origen:** segunda pasada de la revisión de seguridad del paso A1 (N1, N2 y N3).
- **Casos que lo detectan:** CP-4141, CP-4142, CP-4143, CP-4144.
- **Severidad:** alta (bloqueante del piloto).
- **Resultado obtenido:** el tope de 50 por día era por inmobiliaria y cualquiera puede registrar inmobiliarias nuevas, así que un atacante llegaba a decenas de miles de correos por día desde una IP. Pedidos simultáneos veían el mismo conteo y pasaban todos. Sin servicio de correo el conteo nunca subía.
- **Causa raíz:** el conteo salía de la bandeja de mensajes de la inmobiliaria, se hacía fuera de toda transacción y no había tope global ni para inmobiliarias recién creadas.
- **Corrección:** tabla `access_link_sends` (un registro por envío reservado); tope global de 300 por día (`ACCESS_LINK_GLOBAL_DAILY_CAP`, 429 `ACCESS_GLOBAL_SEND_LIMIT`); 10 por día para inmobiliarias de menos de 7 días (`ACCESS_LINK_NEW_AGENCY_DAILY_CAP`); comprobar y anotar en una transacción con `pg_advisory_xact_lock` (global y por inmobiliaria), que también suma el `sendCount` del enlace.
- **Prueba de regresión:** CP-4141 a CP-4144.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (1 dic).
## DEF-705 — Dos reglas distintas normalizan el DNI y el CBU: la calidad de datos y el alta no coinciden

- **Requisito afectado:** reconocimiento de personas repetidas (revisión del profesor); ADR-0027.
- **Origen:** revisión del plan de identidad y cifrado, menor 3.
- **Casos que lo detectan:** CP-3874, CP-3876, CP-3878.
- **Severidad:** baja.
- **Resultado obtenido:** la calidad de datos comparaba el DNI con 7 u 8 dígitos y descartaba todo carácter que no fuera un dígito, y el alta usaba 6 dígitos como mínimo y trataba un documento con letras o guiones por separado. Un mismo dato daba clave en un lado y no en el otro.
- **Causa raíz:** la regla estaba escrita en dos lugares.
- **Corrección:** una sola regla en `common/pii/identity-keys.ts` (DNI de 7 u 8 dígitos, `T:` para documentos con letras o guiones, DNI del CUIL solo de personas físicas, sin claves de DNI para una persona jurídica); `data-quality/normalize.ts` delega en ella.
- **Prueba de regresión:** CP-3874, CP-3876 y CP-3878.
- **Evidencia rojo/verde:** no se corrió en rojo: la regla del alta todavía no está en `main`, así que no hay una ejecución anterior que la distinga.
- **Estado:** abierto. Se cierra cuando el alta (`persons/person-write.ts`, `person-restore.ts` y la comparación SQL) use `identity-keys` en la rama de duplicados; hasta entonces el alta conserva su regla de 6 dígitos y las dos siguen separadas. Diferencia con la rama de duplicados: su `normalizeDni` descartaba todo no-dígito (`1.234.567-8` daba `12345678`); al delegar en `identity-keys` esa entrada da `T:12345678` y deja de chocar con un DNI argentino.

## DEF-706 — El sellado de la auditoría tomaba por ya sellado cualquier objeto con la forma `{"$sealed": …}`

- **Requisito afectado:** auditoría sellada de valores sensibles (ADR-0027); revisión del PR de núcleo, hallazgo M1.
- **Casos que lo detectan:** CP-3920, CP-3923.
- **Severidad:** media.
- **Resultado obtenido:** una entrada con `{"dni": {"$sealed": "texto"}}` quedaba guardada sin sellar, y con basura bajo una clave no sensible hacía fallar la apertura de todo el documento (una página de `GET /audit-logs` ilegible). Además un sellado copiado a otro registro o posición abría.
- **Causa raíz:** se confiaba en la forma de la entrada para decidir que algo ya estaba sellado, y los datos asociados no llevaban el registro ni la ruta.
- **Corrección:** todo objeto de la entrada con claves que empiezan con `$` se escapa al sellar; los datos asociados llevan el id del registro y la ruta del valor; un sellado que no abre queda como `{"$unreadable": true}` y el resto del documento se lee. Núcleo, aún sin consumidores.
- **Prueba de regresión:** CP-3920 y CP-3923.
- **Evidencia rojo/verde:** el núcleo todavía no está en `main`; verde en local (1 dic).

## DEF-707 — La normalización del DNI se eludía con otras formas de escribir el mismo número

- **Requisito afectado:** reconocimiento de personas repetidas; ADR-0027; revisión del PR de núcleo, hallazgo M5.
- **Casos que lo detectan:** CP-3924.
- **Severidad:** media.
- **Resultado obtenido:** `12-345-678`, `DNI 12345678` y los dígitos de ancho completo daban la clave `T:` y no coincidían con el DNI numérico, así que el índice único de DNI se podía eludir escribiéndolo distinto.
- **Causa raíz:** la regla solo ignoraba espacios y puntos, y no normalizaba Unicode.
- **Corrección:** NFKC antes de todo; se quitan el prefijo `DNI`, `LE` o `LC` y los espacios, puntos y guiones entre dígitos; lo mismo para CUIT, CBU y alias.
- **Prueba de regresión:** CP-3924.
- **Evidencia rojo/verde:** el núcleo todavía no está en `main`; verde en local (1 dic).

## DEF-765 — La web no enviaba ninguna política de contenido ni encabezados de seguridad

- **Requisito afectado:** endurecimiento de la web ante inyección de scripts, clickjacking y filtración de direcciones.
- **Origen:** revisión de seguridad de documentos, punto H4.
- **Casos que lo detectan:** CP-4320, CP-4323, CP-4325, CP-4327, CP-4328.
- **Severidad:** media.
- **Resultado obtenido:** las respuestas de la web no llevaban `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy` ni `Permissions-Policy`, y cualquier sitio podía enmarcarla.
- **Causa raíz:** el middleware solo resolvía idioma y sesión, y `next.config.ts` no declaraba encabezados.
- **Corrección:** el middleware agrega `Content-Security-Policy-Report-Only` con un nonce por pedido (`CSP_MODE=enforce` la pone en vigor) y `/csp-report` recibe y registra las violaciones; `next.config.ts` fija los tres encabezados restantes.
- **Prueba de regresión:** CP-4320 a CP-4329.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (1 dic), con `next build` y un servidor de producción local que respondió los encabezados y el nonce en los scripts.

## DEF-760 — Con la política por defecto cualquier rol del personal leía el DNI y el CUIT de todas las personas

- **Requisito afectado:** protección de datos personales (plan de identidad y cifrado, PR4).
- **Origen:** decisión del responsable de producto: el DNI y el CUIT los leen solo Admin y Gerente.
- **Casos que lo detectan:** CP-4300, CP-4302, CP-4305, CP-4306, CP-3130.
- **Severidad:** media.
- **Resultado obtenido:** sin política guardada, Ventas, Liquidaciones, Marketing, Soporte y Lectura recibían `dni` y `cuit` en las fichas, los contratos, los interesados y la exportación. Además, un rol sin lectura podía mandar un DNI distinto en una edición y el cambio quedaba guardado sin que pudiera ver el original.
- **Causa raíz:** `persons.document` tenía como valor por defecto todos los roles, y la edición ignoraba los vacíos pero aceptaba cualquier valor sobre un documento ya cargado.
- **Corrección:** `persons.document` por defecto es Admin y Gerente (una política guardada se respeta); la regla 22 devuelve 403 `DOCUMENT_READ_REQUIRED` a quien no lee y quiere vaciar o cambiar un documento ya cargado; la web muestra «Oculto por la política» y no manda los campos ocultos.
- **Prueba de regresión:** CP-4300 a CP-4312.
- **Evidencia rojo/verde:** el valor por defecto anterior hacía fallar CP-4300, CP-4302 y CP-4305. Ejecutado en local (1 dic).

## DEF-761 — La regla 22 servía de oráculo del DNI y del CUIT ocultos

- **Requisito afectado:** protección de datos personales (plan de identidad y cifrado, PR4, regla 22).
- **Origen:** revisión de la regla 22 contra el plan: quien no lee documentos solo puede cargarlos en una ficha que no los tiene.
- **Casos que lo detectan:** CP-4313, CP-4309, CP-3130.
- **Severidad:** media.
- **Resultado obtenido:** un rol sin lectura que mandaba `dni` o `cuit` recibía 200 si coincidía con el guardado (en cualquier formato) y 403 si no, así que podía comprobar valores hasta acertar el documento oculto.
- **Causa raíz:** la guarda comparaba el valor enviado con el guardado.
- **Corrección:** si la ficha ya tiene el documento y el pedido trae el campo, con cualquier valor, responde 403 `DOCUMENT_READ_REQUIRED` sin comparar; sin el campo se conserva.
- **Prueba de regresión:** CP-4313.
- **Evidencia rojo/verde:** con la comparación anterior, CP-4313 recibía 200 con el valor igual. Ejecutado en local (1 dic).

## DEF-762 — La facturación por cuenta del locador entregaba el CUIT de cualquier persona

- **Requisito afectado:** protección de datos personales (plan de identidad y cifrado, PR4).
- **Origen:** revisión del PR de la política de lectura.
- **Casos que lo detectan:** CP-4314.
- **Severidad:** alta.
- **Resultado obtenido:** Liquidaciones y Lectura, pidiendo `GET /persons/:id/invoicing-settings` con el id de cualquier persona, obtenían su CUIT o CUIL aunque no leyeran documentos.
- **Causa raíz:** la ruta es una excepción fiscal por diseño (`@UnmaskedReads`) y devolvía el CUIT de la ficha, que no es un dato fiscal.
- **Corrección:** `person.cuit` solo viaja a quien lee `persons.document`; el CUIT del emisor sigue siendo fiscal. La ruta sale de las excepciones del barrido de datos sensibles.
- **Prueba de regresión:** CP-4314.
- **Evidencia rojo/verde:** antes del cambio, CP-4314 recibía el CUIT. Ejecutado en local (1 dic).

## DEF-763 — Las cuentas bancarias de las personas las leían todos los roles por defecto

- **Requisito afectado:** protección de datos personales (plan de identidad y cifrado, PR4, decisión D2).
- **Origen:** revisión del PR de la política de lectura.
- **Casos que lo detectan:** CP-258, CP-4315, CP-4316.
- **Severidad:** media.
- **Resultado obtenido:** sin política guardada, Ventas, Soporte, Marketing y Lectura veían CBU, alias y banco.
- **Causa raíz:** `persons.bankAccounts` no tenía valor por defecto propio.
- **Corrección:** por defecto lo leen Admin, Gerente y Liquidaciones; una política guardada se respeta tal cual. La ficha de la web muestra «Oculto por la política».
- **Prueba de regresión:** CP-258, CP-4315, CP-4316.
- **Evidencia rojo/verde:** antes del cambio, CP-258 recibía 200 en las cuentas de todos los roles. Ejecutado en local (1 dic).

## DEF-764 — Un rol que no lee las cuentas podía cambiarlas sin verlas

- **Requisito afectado:** protección de datos personales (plan de identidad y cifrado, PR4, regla 22).
- **Origen:** revisión del PR de la política de lectura.
- **Casos que lo detectan:** CP-4315, CP-4319.
- **Severidad:** media.
- **Resultado obtenido:** Ventas, sin ver las cuentas, podía pisar o quitar un CBU oculto o cambiar la predeterminada.
- **Causa raíz:** las rutas de escritura de cuentas solo miraban el rol, no la política de lectura.
- **Corrección:** alta, edición y baja responden 403 `BANK_ACCOUNTS_READ_REQUIRED` a quien no lee `persons.bankAccounts` (unión de roles), sin escribir.
- **Prueba de regresión:** CP-4315, CP-4319.
- **Evidencia rojo/verde:** antes del cambio, CP-4315 recibía 200. Ejecutado en local (1 dic).
## DEF-768 — Los documentos de una persona se guardaban en claro y con un enlace directo y permanente

- **Requisito afectado:** protección de los documentos de personas (plan de seguridad de documentos, S3; ADR-0024).
- **Origen:** revisión de seguridad de documentos.
- **Casos que lo detectan:** CP-4330, CP-4340, CP-4343, CP-4352.
- **Severidad:** alta.
- **Resultado obtenido:** Subir un DNI o un recibo dejaba el archivo sin cifrar en el almacenamiento, con una dirección permanente guardada en la base y devuelta a todo rol que ve la ficha; quien tuviera la dirección, o la base, lo leía sin sesión.
- **Causa raíz:** `PersonDocument` guardaba `url` y la subida escribía directo en el bucket general; el rol `persons.files` no alcanzaba ese camino.
- **Corrección:** los documentos nuevos se guardan cifrados en el almacén (clave de datos propia, sin miniatura), se descargan solo por `GET /files/:id` con rol, política y registro de accesos, y la fila no guarda dirección; las filas anteriores solo muestran su `url` a quien puede abrir los archivos.
- **Prueba de regresión:** CP-4330, CP-4340, CP-4343, CP-4352.
- **Evidencia rojo/verde:** CP-4330 a CP-4352 y CP-4353 a CP-4359; antes del cambio la subida respondía con `url` y no existía descarga autenticada. Verde en local (1 dic).

## DEF-769 — El nombre original del documento quedaba en claro en la fila y en la respuesta, y no había tipo de documento

- **Requisito afectado:** protección de los documentos de personas (plan de seguridad de documentos, S3; ADR-0024).
- **Origen:** revisión de seguridad de documentos.
- **Casos que lo detectan:** CP-4331, CP-4343, CP-4352.
- **Severidad:** media.
- **Resultado obtenido:** El nombre que subía el usuario ("DNI Juan Pérez.pdf") se guardaba en `person_documents.fileName` y salía en la ficha para todo rol, y el documento no decía qué era.
- **Causa raíz:** `PersonDocument` solo tenía `fileName` y `url`.
- **Corrección:** se agrega `kind` obligatorio al subir; la fila deja `fileName` vacío y el nombre original queda cifrado en el archivo, visible solo como nombre de la descarga y para quien puede abrir.
- **Prueba de regresión:** CP-4331, CP-4343, CP-4352.
- **Evidencia rojo/verde:** CP-4331, CP-4343 y CP-4352. Verde en local (1 dic).

## DEF-770 — La lista de audiencias de un documento rechazaba una lista con repetidos aunque tuviera solo valores válidos

- **Requisito afectado:** protección de los documentos de personas (plan de seguridad de documentos, S3; ADR-0024).
- **Origen:** revisión de seguridad de documentos.
- **Casos que lo detectan:** CP-4331.
- **Severidad:** baja.
- **Resultado obtenido:** `sharedWith` con `Inquilino, Propietario, Inquilino` daba un error de tamaño máximo en lugar de quedar con las dos audiencias.
- **Causa raíz:** el tope de largo se aplicaba antes de quitar los repetidos.
- **Corrección:** el tope es de 10 elementos antes de deduplicar; el resultado es la lista sin repetidos.
- **Prueba de regresión:** CP-4331.
- **Evidencia rojo/verde:** `person-document.schema.spec.ts::CP-4331` falló con `too_big` antes de la corrección y pasa después. Verde en local (1 dic).
## DEF-738 — Sin la clave, las escrituras de identidad fallaban con 503 y no se reintentaba la verificación

- **Requisito afectado:** escritura doble del cifrado de datos personales; ADR-0027; revisión del PR 2, hallazgo M1.
- **Casos que lo detectan:** CP-4067, CP-4068.
- **Severidad:** media.
- **Resultado obtenido:** sin `DATA_MASTER_KEY_*`, o con la verificación aún sin hacer al arrancar con la base lenta, toda alta o edición de persona, proveedor, cuenta o fila de importación daba 503 hasta que alguien consultara la salud.
- **Causa raíz:** `PiiService` sellaba con el registro vacío (falla cerrada) y no volvía a verificar la clave como hacen los archivos.
- **Corrección:** con el registro vacío reintenta `KeyringService.verify()`; si sigue sin clave guarda el texto en claro con el cifrado y los índices en `NULL` (fila pendiente), avisa una vez y lo cuenta; el relleno la completa. `PII_WRITE_WITHOUT_KEY=fail` devuelve el 503; pasa a ser el valor por defecto en PR3, cuando los índices decidan duplicados.
- **Prueba de regresión:** CP-4067, CP-4068.
- **Evidencia rojo/verde:** el PR 2 todavía no está en `main`; verde en local (1 dic).

## DEF-739 — El disparador de transición vaciaba el cifrado todo o nada

- **Requisito afectado:** disparadores de transición de la migración `datos_personales_cifrados`; revisión del PR 2, hallazgo M2.
- **Casos que lo detectan:** CP-4069 (y la sonda de la verificación 75).
- **Severidad:** media.
- **Resultado obtenido:** si un escritor cambiaba el texto de una columna y el cifrado de otra, el disparador no actuaba y el cifrado de la primera describía el valor viejo, sin quedar pendiente.
- **Causa raíz:** solo vaciaba si todos los cifrados de la fila habían quedado iguales.
- **Corrección:** decide columna por columna: el texto cambió y su cifrado no, se vacía ese cifrado (y los índices que dependen de él; un cambio de solo el tipo de persona vacía todo, como antes).
- **Prueba de regresión:** CP-4069; verificación 75.
- **Evidencia rojo/verde:** el PR 2 todavía no está en `main`; verde en local (1 dic).

## DEF-740 — Una edición parcial de identidad podía perder una corrección hecha al mismo tiempo

- **Requisito afectado:** escritura doble del cifrado; revisión del PR 2, hallazgo B1.
- **Casos que lo detectan:** CP-4145.
- **Severidad:** baja.
- **Resultado obtenido:** el lote de importación que cambiaba solo el DNI volvía a escribir el CUIT que había leído antes, pisando la corrección que otra persona hizo en la ficha.
- **Causa raíz:** la ficha se leía fuera de la transacción y sin bloqueo, y la escritura volvía a sellar los tres valores con esa lectura.
- **Corrección:** `PiiService.lockedIdentity` lee CUIT, DNI y tipo con `FOR NO KEY UPDATE` dentro de la transacción de quien escribe (ficha, proveedor, importador, unión).
- **Prueba de regresión:** CP-4145.
- **Evidencia rojo/verde:** el PR 2 todavía no está en `main`; verde en local (1 dic).

## DEF-741 — La salud pública informaba el total de datos personales pendientes de cifrar de toda la plataforma

- **Requisito afectado:** `/api/health`; revisión del PR 2, hallazgo B4.
- **Casos que lo detectan:** CP-4148.
- **Severidad:** baja.
- **Resultado obtenido:** `piiPending` mostraba, sin sesión, cuántas personas y cuentas hay entre todas las inmobiliarias.
- **Causa raíz:** el contador se agregó a la ruta pública.
- **Corrección:** la salud trae solo `pii` (`ok` o `pending`); el número lo da `cifrar-datos-personales --verificar`. Un error al contar también se recuerda 30 segundos.
- **Prueba de regresión:** CP-4148.
- **Evidencia rojo/verde:** el PR 2 todavía no está en `main`; verde en local (1 dic).

## DEF-780 — Las exportaciones de personas no dejaban registro

- **Requisito afectado:** protección de datos personales (plan de protección de documentos, etapa H2).
- **Casos que lo detectan:** CP-4410, CP-4415, CP-4417.
- **Severidad:** media (el archivo ya salía sin las columnas protegidas, pero nadie sabía quién se llevó la lista de personas).
- **Resultado obtenido:** `GET /persons/export/csv` y `/excel` entregaban el archivo sin dejar ninguna fila en el registro de accesos.
- **Causa raíz:** el registro de accesos cubría solo archivos.
- **Corrección:** cada exportación escribe una fila `persons.export` (acción `Export`, cantidad de filas, usuario y roles) antes de entregar; un rechazo por la política también queda.
- **Prueba de regresión:** CP-4410, CP-4415.
- **Evidencia rojo/verde:** antes del cambio, el registro quedaba vacío tras exportar. Ejecutado en local (1 dic).

## DEF-781 — Los PDF y las exportaciones generados no declaraban `no-store`

- **Requisito afectado:** protección de datos personales.
- **Casos que lo detectan:** CP-4411, CP-4416.
- **Severidad:** baja (respuestas autenticadas, pero un proxy o el navegador podían guardarlas).
- **Resultado obtenido:** las descargas generadas al vuelo salían sin `Cache-Control`.
- **Causa raíz:** cada controlador armaba sus cabeceras; ninguno lo pedía.
- **Corrección:** un middleware agrega `Cache-Control: no-store` a PDF, CSV y Excel que no declaran su propia política.
- **Prueba de regresión:** CP-4411, CP-4416.
- **Evidencia rojo/verde:** antes del cambio, las respuestas no traían la cabecera. Ejecutado en local (1 dic).

## DEF-782 — Un reporte programado se podía enviar a cualquier dirección

- **Requisito afectado:** protección de datos de la inmobiliaria.
- **Casos que lo detectan:** CP-4412, CP-4413, CP-4419, CP-4420.
- **Severidad:** media (un reporte con datos de la inmobiliaria podía salir a un correo externo, o a alguien ya dado de baja).
- **Resultado obtenido:** `recipients` aceptaba cualquier correo válido y el envío diario no volvía a comprobarlo.
- **Causa raíz:** el esquema valida el formato, no la pertenencia.
- **Corrección:** el alta y el cambio exigen usuarios activos de la inmobiliaria (400 `REPORT_RECIPIENT_NOT_ALLOWED`) y el envío diario desactiva el cronograma con `RECIPIENT_NOT_ALLOWED` si alguno dejó de serlo.
- **Prueba de regresión:** CP-4412, CP-4413, CP-4419.
- **Evidencia rojo/verde:** antes del cambio, CP-4419 recibía 201 con una dirección externa. Ejecutado en local (1 dic).

## DEF-783 — La lectura de las cuentas bancarias de una persona no quedaba registrada

- **Requisito afectado:** protección de datos personales.
- **Casos que lo detectan:** CP-4414, CP-4418.
- **Severidad:** baja.
- **Resultado obtenido:** `GET /persons/:id/bank-accounts` entregaba CBU y alias sin dejar rastro.
- **Causa raíz:** el registro de accesos no cubría esa lectura.
- **Corrección:** la lectura sin máscara deja una fila `View` (`persons.bankAccounts`, la persona como sujeto). No se registra cada `GET /persons/:id`: la máscara por rol ya decide qué se ve.
- **Prueba de regresión:** CP-4414, CP-4418.
- **Evidencia rojo/verde:** antes del cambio, el registro quedaba vacío. Ejecutado en local (1 dic).

## DEF-776 — Las fotos de propiedades sin publicar se podían leer con su dirección directa

- **Requisito afectado:** protección de datos de las viviendas (plan de seguridad de documentos, S6).
- **Origen:** revisión de seguridad de documentos, fotos de propiedades.
- **Casos que lo detectan:** CP-4386, CP-4387, CP-4391.
- **Severidad:** alta.
- **Resultado obtenido:** la política anónima del bucket dejaba leer todo `*/properties/*`: las fotos de interiores de una propiedad, publicada o no, alquilada o no, se leían con una dirección directa y permanente guardada en la base y entregada a cualquier rol.
- **Causa raíz:** las fotos se guardaban en claro en un único bucket cuya política anónima no distinguía lo publicado.
- **Corrección:** el original y la miniatura se guardan cifrados en el bucket privado y se leen solo por `GET /files/:id` con la sesión; el bucket público solo tiene la copia en claro, con una clave al azar, de las fotos de propiedades publicadas (`PublicMediaService`).
- **Prueba de regresión:** CP-4386, CP-4387, CP-4391.
- **Evidencia rojo/verde:** antes del cambio la respuesta de subida traía la dirección directa y no había forma de que una foto no publicada dejara de leerse. Ejecutado en local (1 dic).

## DEF-777 — Una foto de propiedad seguía abierta después de dejar de estar publicada

- **Requisito afectado:** protección de datos de las viviendas (plan de seguridad de documentos, S6).
- **Origen:** revisión de seguridad de documentos, fotos de propiedades.
- **Casos que lo detectan:** CP-4393, CP-4395, CP-4396, CP-4397, CP-4399, CP-4400.
- **Severidad:** alta.
- **Resultado obtenido:** al pausar o vencer el aviso, alquilar o suspender la operación o eliminar la propiedad, las fotos seguían legibles con su dirección, porque la lectura nunca dependía del estado de la publicación.
- **Causa raíz:** no existía el concepto de «publicada» para las fotos; solo lo evaluaba el micrositio al armar su listado.
- **Corrección:** `listings/publication-state.ts` fija la regla (un aviso vigente de una operación disponible, de cualquier portal) y `PublicMediaService.syncProperty` retira las copias públicas al cambiar los avisos, el estado de la operación, las fotos o la propiedad, y una pasada cada 15 minutos cubre los vencimientos y los cambios que no pasan por la propiedad. Cada publicación nueva genera claves nuevas.
- **Prueba de regresión:** CP-4393, CP-4395, CP-4396, CP-4397, CP-4399, CP-4400.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (1 dic).

## DEF-778 — Quedaban copias públicas de fotos no publicadas

- **Requisito afectado:** protección de datos de las viviendas (plan de seguridad de documentos, S6).
- **Origen:** revisión del PR de fotos de propiedades (M1, M2, L1, L3).
- **Casos que lo detectan:** CP-4381, CP-4397.
- **Severidad:** media.
- **Resultado obtenido:** una pausa o baja entre la subida y el reclamo de la clave dejaba la copia hasta la pasada siguiente; si el reclamo fallaba quedaba un objeto sin fila; una inmobiliaria dada de baja nunca perdía sus copias; pasadas largas se solapaban.
- **Corrección:** tras reclamar se relee el estado y se retiran las copias sobrantes; el objeto subido se borra si el reclamo falla; la pasada recorre también las inmobiliarias dadas de baja, solo para retirar; por pedido se copian a lo sumo 30 fotos y un cerrojo de la base evita pasadas solapadas.
- **Prueba de regresión:** CP-4381, CP-4397.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (2 dic).

## DEF-779 — La foto borrada podía seguir abierta

- **Requisito afectado:** protección de datos de las viviendas (plan de seguridad de documentos, S6).
- **Origen:** revisión del PR de fotos de propiedades (L2).
- **Casos que lo detectan:** CP-4398.
- **Severidad:** baja.
- **Resultado obtenido:** si fallaba la baja del archivo después de borrar la fila de la foto, el archivo seguía vivo y se entregaba a cualquier rol del personal.
- **Corrección:** la fila y el archivo se dan de baja en una sola transacción (`FileService.remove` acepta la transacción de quien llama) y `GET /files/:id` exige una foto viva que apunte al archivo.
- **Prueba de regresión:** CP-4398.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (2 dic).
## DEF-773 — Dar de alta a un locador, inquilino o titular obligaba a salir de la pantalla en la que se estaba

- **Requisito afectado:** carga de contratos y de titulares de una propiedad.
- **Origen:** revisión del profesor, observación sobre el flujo de partes del contrato.
- **Casos que lo detectan:** CP-4371, CP-4372, CP-4373.
- **Severidad:** baja.
- **Resultado obtenido:** si la persona no estaba cargada, el paso de partes enviaba a `/persons/new` y el buscador de titulares no ofrecía alta; había que crearla, volver y buscarla, y para sumarla como inquilino o garante tenía que tener ya ese rol.
- **Causa raíz:** el buscador de personas no tenía alta propia y el formulario de persona era una pantalla completa.
- **Corrección:** `PersonQuickCreateDialog` (alta con los roles obligatorios, aviso de duplicados y *Usar esta persona* que agrega el rol faltante) abierto desde `PersonPicker` con `onCreateNew`; el formulario completo y el diálogo comparten `PersonFields` y `usePersonDuplicates`.
- **Prueba de regresión:** CP-4360 a CP-4374.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (1 dic), con `next build` sin errores de prerender.

## DEF-784 — Un cambio de correo pendiente sobrevivía al cambio de contraseña, al restablecimiento y al cierre de sesiones

- **Requisito afectado:** control de la cuenta por su dueño.
- **Origen:** revisión de seguridad del paso U4.
- **Casos que lo detectan:** CP-4432, CP-4433.
- **Severidad:** alta.
- **Resultado obtenido:** quien tenía la contraseña de una cuenta pedía un cambio de correo a una dirección suya; el dueño cambiaba o restablecía la contraseña y el pedido seguía vivo 24 horas, así que el atacante lo confirmaba, cerraba las sesiones del dueño y se quedaba con la cuenta. El dueño tampoco podía cancelarlo.
- **Causa raíz:** el cambio y el restablecimiento de contraseña y el cierre de sesiones solo tocaban los tokens de renovación, no los enlaces `StaffEmailChange`.
- **Corrección:** las cuatro operaciones revocan los cambios abiertos en la misma transacción y cancelan el correo en cola; nueva ruta `POST /users/me/email-change/revoke` y botón en *Perfil*.
- **Prueba de regresión:** CP-4432, CP-4433.
- **Evidencia rojo/verde:** antes del cambio, el paso de confirmar después de cada operación respondía 200. Ejecutado en local (2 dic).

## DEF-785 — Confirmar el correo nuevo dejaba servir los enlaces de restablecimiento pendientes

- **Requisito afectado:** control de la cuenta por su dueño.
- **Origen:** revisión de seguridad del paso U4.
- **Casos que lo detectan:** CP-4435.
- **Severidad:** media.
- **Resultado obtenido:** un enlace de restablecimiento pedido desde la casilla vieja (o entregado por el Admin y sin usar) seguía sirviendo hasta una hora después de confirmar el correo nuevo.
- **Causa raíz:** la confirmación revocaba los tokens de renovación y los demás cambios de correo, pero no los tokens de restablecimiento.
- **Corrección:** la confirmación marca como usados los restablecimientos pendientes del usuario en la misma transacción.
- **Prueba de regresión:** CP-4435.
- **Evidencia rojo/verde:** antes del cambio, el restablecimiento posterior respondía 204. Ejecutado en local (2 dic).

## DEF-786 — Un Admin podía cambiarle el correo a otro Admin sin reautenticarse, y los pedidos con cookie no rechazaban un formulario de otro sitio

- **Requisito afectado:** control de la cuenta de los Admin; defensa contra pedidos forzados desde otro sitio.
- **Origen:** revisión de seguridad del paso U4.
- **Casos que lo detectan:** CP-4437, CP-4439, CP-4443.
- **Severidad:** media.
- **Resultado obtenido:** con una sesión de Admin robada se podía mudar la cuenta de otro Admin; un formulario del mismo sitio (otro subdominio) podía disparar los pedidos nuevos; cualquier usuario podía gastar el tope diario de envíos de su inmobiliaria con pedidos de cambio del propio correo.
- **Causa raíz:** el pedido del Admin no pedía contraseña, los pedidos nuevos no usaban `assertSameSiteJson` y el autoservicio no tenía tope propio.
- **Corrección:** cambiarle el correo a quien tiene rol Admin pide la contraseña actual de quien lo hace (403 `ADMIN_PASSWORD_REQUIRED`); `assertSameSiteJson` en los pedidos nuevos; tope de 3 pedidos por usuario cada 24 horas (429 `EMAIL_CHANGE_USER_LIMIT`). La auditoría guarda si el enlace se entregó al Admin y la IP y el agente de quien confirma.
- **Prueba de regresión:** CP-4437, CP-4439, CP-4443.
- **Evidencia rojo/verde:** las pruebas no existían antes. Ejecutado en local (2 dic).


## DEF-787 — Cualquier persona invitada al portal entraba a las rutas del inquilino

- **Requisito afectado:** acceso al portal solo a lo que corresponde a cada persona (plan de personas y usuarios, A2).
- **Origen:** revisión del plan del portal de titulares.
- **Casos que lo detectan:** CP-4464, CP-4461.
- **Severidad:** media.
- **Resultado obtenido:** una persona con acceso al portal que no era inquilina (por ejemplo, una titular) recibía 200 con una lista vacía en `/portal/contract`, `/portal/liquidaciones` y `/portal/tickets`, y podía abrir un reclamo.
- **Causa raíz:** las rutas solo exigían una sesión del portal; ninguna comprobaba a qué portal accede la persona.
- **Corrección:** `@PortalAccess('inquilino')` en cada ruta del inquilino responde 403 `PORTAL_ACCESS_DENIED` a quien no lo es, y `GET /portal/me` dice a qué secciones accede; la web arma el menú con eso.
- **Prueba de regresión:** CP-4464, CP-4461.
- **Evidencia rojo/verde:** antes del cambio, la titular recibía 200 en `/portal/contract`. Ejecutado en local (2 dic).

## DEF-788 — El ingreso al portal buscaba por el correo de la ficha

- **Requisito afectado:** una cuenta, un correo; el acceso no cambia por un dato que el personal corrige.
- **Origen:** revisión del plan de personas y usuarios.
- **Casos que lo detectan:** CP-4451, CP-4465, CP-4463.
- **Severidad:** media.
- **Resultado obtenido:** con dos credenciales y el mismo correo en las fichas entraba siempre la más antigua; corregir el correo de una ficha cambiaba con qué entraba la persona.
- **Causa raíz:** la credencial no tenía correo propio y el ingreso comparaba con `persons.email`, que no es único.
- **Corrección:** `PortalCredential.loginEmail` (único en toda la base, en minúsculas), fijado al activar la invitación; el ingreso busca por ahí. La migración lo rellena y deja en `NULL` a las credenciales que chocan, que tienen que ser invitadas de nuevo.
- **Prueba de regresión:** CP-4451, CP-4465 y la verificación 79 del ensayo de migraciones.
- **Evidencia rojo/verde:** antes del cambio, corregir la ficha dejaba entrar con el correo nuevo y no con el original. Ejecutado en local (2 dic).

## DEF-789 — La invitación al portal guardaba el token en claro y no salía por correo

- **Requisito afectado:** secretos fuera de la base; invitación al portal por correo.
- **Origen:** revisión del plan de personas y usuarios.
- **Casos que lo detectan:** CP-4465, CP-4469, CP-4470.
- **Severidad:** media.
- **Resultado obtenido:** `portal_invitations.token` quedaba en claro y la inmobiliaria tenía que copiar el token de la respuesta y mandarlo a mano, sin saber si llegó.
- **Causa raíz:** el modelo anterior guardaba el valor y no tenía envío ni estado de entrega.
- **Corrección:** la invitación es un enlace de acceso (solo el hash), sale por correo transaccional aunque el envío esté apagado, y el panel muestra el estado. La migración copia las pendientes con su hash y reemplaza todos los tokens viejos por `migrado:<id>`.
- **Prueba de regresión:** CP-4465, CP-4469, CP-4470 y la verificación 79.
- **Evidencia rojo/verde:** antes del cambio, la fila guardaba el token tal cual. Ejecutado en local (2 dic).

## DEF-790 — Un mensaje con enlace bloqueado conservaba el enlace en la bandeja

- **Requisito afectado:** el enlace de un solo uso se borra al enviarse, fallar, cancelarse o bloquearse.
- **Origen:** revisión del despacho para las invitaciones del portal.
- **Casos que lo detectan:** CP-4470.
- **Severidad:** baja.
- **Resultado obtenido:** un mensaje bloqueado (por ejemplo, `OPTED_OUT`) quedaba con `vars.link` visible en la bandeja.
- **Causa raíz:** el despacho solo ocultaba las variables secretas al enviar, fallar o cancelar.
- **Corrección:** al bloquear también se ocultan.
- **Prueba de regresión:** CP-4470.
- **Evidencia rojo/verde:** antes del cambio, el mensaje bloqueado conservaba el enlace. Ejecutado en local (2 dic).

## DEF-791 — El pedido público de contraseña nueva gastaba los topes de las invitaciones y bloqueaba a la persona

- **Requisito afectado:** un pedido anónimo no debe dejar sin cupo a la inmobiliaria ni sin salida a la persona.
- **Origen:** revisión de seguridad de la invitación al portal por correo.
- **Casos que lo detectan:** CP-4472, CP-4473, CP-4474.
- **Severidad:** media.
- **Resultado obtenido:** cinco pedidos anónimos con el correo de acceso agotaban el tope por enlace para siempre y cada pedido rotaba el enlace de la víctima; los pedidos contaban en el tope diario de la inmobiliaria y en el global junto con las invitaciones.
- **Causa raíz:** el restablecimiento público reutilizaba el enlace abierto (aunque venciera) y compartía el presupuesto de envíos.
- **Corrección:** presupuesto propio (`access_link_sends.kind`), reemplazo del enlace vencido, enfriamiento de 5 minutos por persona y, para el personal, enviar o copiar el enlace desde el panel.
- **Prueba de regresión:** CP-4472, CP-4473, CP-4474, CP-4476.
- **Evidencia rojo/verde:** antes del cambio, el sexto pedido no salía nunca más y el tope diario de invitaciones se agotaba con pedidos anónimos. Ejecutado en local (2 dic).

## DEF-792 — El correo de acceso al portal no se liberaba con la credencial desactivada ni se pasaba al unir

- **Requisito afectado:** el correo de acceso es único y pertenece a quien lo usa; una persona eliminada no lo ocupa.
- **Origen:** revisión de seguridad de la invitación al portal por correo.
- **Casos que lo detectan:** CP-4477, CP-4478.
- **Severidad:** media.
- **Resultado obtenido:** al eliminar a una persona con el acceso desactivado, el correo seguía tomado hasta el próximo arranque; al unir, la conservada recibía la contraseña de la unida sin su correo y la persona no podía entrar con el suyo.
- **Causa raíz:** la baja solo buscaba credenciales activas y la transferencia de la unión copiaba el hash sin el correo.
- **Corrección:** la baja libera siempre el correo; la unión lo libera en la unida y se lo pasa a la conservada en la misma transacción.
- **Prueba de regresión:** CP-4477, CP-4478.
- **Evidencia rojo/verde:** antes del cambio, reinvitar con ese correo daba `PORTAL_EMAIL_IN_USE` y el ingreso con el correo de la unida daba 401. Ejecutado en local (2 dic).

## DEF-708 — Eliminar un borrador de liquidación lo borra en duro

- **Requisito afectado:** eliminación lógica y recuperable (revisión del profesor); ADR-0020.
- **Origen:** plan técnico de la eliminación lógica, PR 7 (borradores de liquidación).
- **Casos que lo detectan:** CP-3885, CP-3886, CP-3889, CP-3892, CP-3893.
- **Severidad:** media.
- **Resultado obtenido:** `DELETE /liquidaciones/:id` borraba la fila y sus renglones; quedaba solo la auditoría.
- **Causa raíz:** `Liquidacion` no estaba en la lista de eliminación lógica.
- **Corrección:** `deletedAt` y `deletedById` (migración `20261202065818_eliminacion_logica_borradores_de_liquidacion`, sin relleno); el borrador y sus renglones quedan con la marca, bajo el bloqueo de la fila y con la auditoría de siempre; el estado se vuelve a comprobar bajo el bloqueo (409 `LIQUIDACION_NOT_DRAFT`).
- **Prueba de regresión:** CP-3885 a CP-3895.
- **Evidencia rojo/verde:** los casos e2e fallaron contra la rama anterior (la fila no tenía las columnas ni la marca) y pasan con la corrección. Ejecutado en local (1 dic).

## DEF-709 — El único por contrato y período dejaría ocupado el mes eliminado

- **Requisito afectado:** eliminación lógica y recuperable; el mes eliminado se regenera.
- **Origen:** plan técnico de la eliminación lógica, §4 (índices parciales).
- **Casos que lo detectan:** CP-3887, CP-3888, CP-3896.
- **Severidad:** alta (bloquea la generación mensual).
- **Resultado obtenido:** con la fila eliminada todavía en `liquidaciones_contractId_period_key`, generar el mes daba P2002 y el contrato quedaba sin liquidación.
- **Causa raíz:** el único era completo.
- **Corrección:** el índice pasa a único parcial (`WHERE "deletedAt" IS NULL`) con el mismo nombre; el `@@unique` sale del esquema con un comentario que apunta a la migración.
- **Prueba de regresión:** CP-3887, CP-3888 y la verificación 70 del ensayo.
- **Evidencia rojo/verde:** CP-3888 acepta el segundo borrador vivo solo con el índice completo: falla con él y pasa con el parcial. Ejecutado en local (1 dic).

## DEF-710 — Los renglones de un borrador eliminado seguirían contando

- **Requisito afectado:** dinero: nada eliminado cuenta en un total.
- **Origen:** revisión de las consultas sobre liquidaciones y renglones del PR 7.
- **Casos que lo detectan:** CP-3897 (diferencias de alquiler con el borrador eliminado) y CP-3898 (ninguna lectura de renglones sin acotar).
- **Severidad:** alta (cambia importes de las diferencias de alquiler).
- **Resultado obtenido:** dos consultas de diferencias de alquiler leen renglones por la relación a-uno `liquidacion` (que la extensión no filtra) y habrían contado los de un borrador eliminado.
- **Causa raíz:** la extensión solo filtra relaciones a-muchos y lecturas directas del modelo.
- **Corrección:** esas consultas piden `liquidacion: { deletedAt: null }` y el SQL directo de candidatos a revisión (que ya excluía Borrador y En Revisión, donde siempre está lo eliminado) agrega `"deletedAt" IS NULL` por defensa; no cambia su resultado. El resto de las lecturas de renglones pasa por una liquidación viva (a-muchos o por id bloqueado).
- **Prueba de regresión:** CP-3897 y CP-3898; CP-3886 queda como humo de las consultas en el motor real.
- **Evidencia rojo/verde:** CP-3897 da rojo al quitar `deletedAt: null` de la consulta de diferencias de alquiler (se esperaba 1 renglón pendiente y no vuelve ninguno) y verde con el filtro. Ejecutado en local (1 dic).
## DEF-718 — Los buscadores distinguían acentos

- **Requisito afectado:** búsqueda en personas, propiedades, interesados y proveedores (listados y selectores).
- **Origen:** revisión previa a la presentación.
- **Casos que lo detectan:** CP-3950, CP-3953, CP-3954, CP-3955, CP-3958.
- **Severidad:** media (el nombre existe y la búsqueda no lo encuentra).
- **Resultado obtenido:** «Gomez» no encontraba a «Gómez» ni «nunez» a «Núñez».
- **Causa raíz:** la búsqueda era `ILIKE` sobre el nombre o la dirección tal cual se guardó.
- **Corrección:** columna `searchText` (nombre, o título y dirección, sin acentos ni mayúsculas y con los espacios simplificados) que mantiene un disparador de la base, con relleno de las filas existentes; la búsqueda normaliza cada palabra con la misma tabla. No lleva DNI, CUIT ni CBU.
- **Prueba de regresión:** CP-3950 a CP-3958.
- **Evidencia:** verde en local (1 dic), con el ensayo de migraciones sobre la semilla.

## DEF-719 — La búsqueda de interesados y proveedores trataba `%` y `_` como comodines

- **Requisito afectado:** búsqueda en interesados y proveedores.
- **Origen:** hallado al unificar los buscadores (DEF-718).
- **Casos que lo detectan:** CP-3956.
- **Severidad:** baja.
- **Resultado obtenido:** buscar `%` devolvía todos los registros.
- **Causa raíz:** el texto se pasaba a `contains` sin escapar.
- **Corrección:** se escapa como en personas y propiedades.
- **Prueba de regresión:** CP-3956.
- **Evidencia:** verde en local (1 dic).
## DEF-711 — La foto de un reclamo quedaba abierta por su dirección y sin cifrar

- **Requisito afectado:** protección de las fotos de reclamos (clase B del almacén de archivos, ADR-0024).
- **Origen:** plan de protección de documentos, paso S5.
- **Casos que lo detectan:** CP-3903, CP-3904.
- **Severidad:** alta.
- **Resultado obtenido:** el original y la miniatura se subían en claro y la API devolvía su dirección (`url`, `thumbnailUrl`); quien la tuviera abría la foto sin sesión y sin que quedara registro.
- **Corrección:** las fotos del backoffice y del portal pasan por `FileService`: se recodifican, se cifran y quedan en `StoredFile`; el adjunto guarda `fileId` y `thumbFileId`, y `url` queda en `null`. Se leen por `GET /files/:id` (personal) y `GET /portal/files/:id` (inquilino), con registro de accesos.
- **Prueba de regresión:** CP-3903, CP-3904.
- **Salvedad:** los adjuntos anteriores a este cambio conservan su `url` pública y siguen abiertos sin sesión hasta que la migración de lo existente (S8) los pase al almacén (CP-3909).
- **Evidencia rojo/verde:** antes la respuesta traía `url` y el objeto era la imagen; ahora `url` es `null`, el objeto no empieza con la firma de una imagen y la foto solo se abre con sesión. Ejecutado en local (1 dic).

## DEF-712 — La foto de una nota interna o de un reclamo no visible no tenía regla de lectura

- **Requisito afectado:** separación entre lo interno del personal y lo que ve el inquilino.
- **Origen:** plan de protección de documentos, paso S5.
- **Casos que lo detectan:** CP-3905, CP-3906, CP-3908.
- **Severidad:** alta.
- **Resultado obtenido:** el portal no mostraba esas fotos, pero la regla era solo no listarlas: con la dirección se abrían.
- **Corrección:** `GET /portal/files/:id` aplica `FileAccessPolicy`: el reclamo tiene que serle visible a la persona y el comentario no puede ser una nota interna; toda negativa es el 404 de un archivo inexistente y queda su fila `Denied` en el registro.
- **Prueba de regresión:** CP-3905, CP-3906, CP-3908.
- **Evidencia rojo/verde:** la ruta no existía; con ella, la matriz (personal, otra inmobiliaria, inquilino dueño, otro inquilino, nota interna, reclamo interno) pasa. Ejecutado en local (1 dic).

## DEF-713 — Una foto ilegible sobre un reclamo ajeno daba 400 y no 404

- **Requisito afectado:** un reclamo ajeno responde igual que uno inexistente (CP-1461).
- **Origen:** la corrida de e2e de este mismo cambio, antes de integrar.
- **Casos que lo detectan:** CP-1461, CP-3910.
- **Severidad:** baja.
- **Resultado obtenido:** al validar el contenido en el controlador del portal, el comentario con una foto que no sirve sobre un reclamo ajeno respondía 400 antes de mirar la pertenencia.
- **Corrección:** el comentario del portal no valida en el controlador: primero la pertenencia (404) y después el contenido. El alta del reclamo sí valida antes, porque no hay reclamo previo que proteger.
- **Prueba de regresión:** CP-1461.
- **Evidencia rojo/verde:** rojo en la primera corrida (400); verde con la corrección. Ejecutado en local (1 dic).

## DEF-714 — La foto del portal quedaba en la caché del navegador una hora

- **Requisito afectado:** revocación del acceso a las fotos de reclamos (ADR-0024).
- **Origen:** revisión del PR #300.
- **Casos que lo detectan:** CP-3904, CP-3930.
- **Severidad:** media.
- **Resultado obtenido:** la respuesta del portal llevaba `private, max-age=3600, immutable`: si el personal pasaba el reclamo a interno, el inquilino que ya había abierto la foto la seguía viendo hasta una hora, sin pedido ni registro.
- **Corrección:** `GET /portal/files/:id` responde `Cache-Control: no-store`.
- **Prueba de regresión:** CP-3930.

## DEF-715 — El portal abría cualquier propósito compartido y el 403 por origen delataba la existencia

- **Requisito afectado:** `GET /portal/files/:id` solo sirve fotos de reclamos hasta la pantalla de documentos (S4).
- **Origen:** revisión del PR #300.
- **Casos que lo detectan:** CP-3931, CP-3932.
- **Severidad:** media.
- **Resultado obtenido:** un archivo que no era foto de reclamo, pero estaba compartido con el inquilino, se decidía solo por la regla general sin la fila de negocio ni el tope de volumen. Además, un pedido de otro sitio recibía 403 si el id existía y 404 si no.
- **Corrección:** el portal abre únicamente `TicketPhoto` (lista cerrada); la pertenencia se decide antes del origen y de la clave maestra, así que quien no es dueño siempre recibe el mismo 404.
- **Prueba de regresión:** CP-3931, CP-3932.
## DEF-685 — Los registros del servidor escriben datos personales

- **Requisito afectado:** privacidad de datos personales (Ley 25.326).
- **Origen:** revisión de seguridad de documentos y registros.
- **Casos que lo detectan:** CP-3790 a CP-3796.
- **Severidad:** media.
- **Resultado obtenido:** los registros escribían la dirección de correo de cada envío (enviado, retenido o fallido), el CUIT de los emisores al crearlos, reactivarlos o consultar el padrón, y el nombre del archivo de la importación.
- **Causa raíz:** no había un auxiliar común y cada servicio escribía el valor tal cual.
- **Corrección:** `common/logger/redact.ts` (`maskEmail`, `maskCuit`, `maskDni`, `maskCbu`, `maskPhone`, `redactText`) y se enmascaran o se quitan esos valores. Un test recorre `src/` y falla si una llamada a `logger.*` nombra un dato personal sin enmascararlo.
- **Prueba de regresión:** CP-3790 a CP-3796.
- **Evidencia rojo/verde:** rojo al correr el recorrido contra el código anterior (encontró los valores); verde en local (1 dic).

## DEF-686 — La importación por archivo no limita el tamaño

- **Requisito afectado:** seguridad (disponibilidad).
- **Origen:** revisión de seguridad de documentos.
- **Casos que lo detectan:** CP-3797, CP-3798.
- **Severidad:** media.
- **Resultado obtenido:** `POST /import/upload` aceptaba un archivo de cualquier tamaño y lo guardaba en memoria.
- **Causa raíz:** el interceptor de archivos no definía `limits`.
- **Corrección:** límite de 25 MB, igual al del cuerpo JSON; un archivo mayor responde 413.
- **Prueba de regresión:** CP-3797 y CP-3798.
- **Evidencia rojo/verde:** verde en local (1 dic).

## DEF-687 — Los documentos generados al vuelo no llevan `Cache-Control: no-store`

- **Requisito afectado:** privacidad de datos personales.
- **Origen:** revisión de seguridad de documentos.
- **Casos que lo detectan:** CP-3799, CP-3800, CP-3801.
- **Severidad:** media.
- **Resultado obtenido:** las liquidaciones, rendiciones, recibos, depósitos, estados de cuenta, cartas de cobranza, reportes, contratos por plantilla, comprobantes y las exportaciones de personas y propiedades salían sin la cabecera.
- **Causa raíz:** solo el Libro IVA y la descarga de archivos la mandaban.
- **Corrección:** todas las respuestas con `Content-Disposition` mandan `Cache-Control: no-store`.
- **Prueba de regresión:** CP-3799 a CP-3801.
- **Evidencia rojo/verde:** verde en local (1 dic).
## DEF-720 — El rol de solo lectura podía abrir el Libro IVA por su id de archivo

- **Requisito afectado:** acceso al Libro IVA (solo roles de facturación) y almacén de archivos (ADR-0024).
- **Origen:** conectar el Libro IVA al almacén (S7).
- **Casos que lo detectan:** CP-3973, CP-3982.
- **Severidad:** media (el libro lista a los receptores y sus importes; Lectura no puede listarlo ni bajarlo por su ruta).
- **Resultado obtenido:** la regla del propósito `LibroIva` incluía a Lectura (`BILLING_READ_ROLES`) mientras que `GET /invoices/libro-iva` y su descarga son de Admin, Gerente y Liquidaciones: con el id del archivo, Lectura lo habría abierto por `GET /files/:id`.
- **Causa raíz:** la regla del propósito se escribió antes de que ningún flujo usara el almacén y copió la de las boletas.
- **Corrección:** `LibroIva` usa `BILLING_ROLES`; la boleta conserva a Lectura, como su cola de revisión.
- **Prueba de regresión:** CP-3973 y CP-3982.
- **Evidencia rojo/verde:** la matriz de `file-access.policy.spec.ts` esperaba a Lectura en el libro y pasó a esperarla afuera; el e2e de CP-3982 da 403 a Lectura por las dos rutas (1 dic, local).

## DEF-721 — Las boletas recibidas por correo se guardaban y se leían sin revisar el PDF

- **Requisito afectado:** boletas que llegan por correo de remitentes externos (ADR-0018, ADR-0024).
- **Origen:** revisión del PR #284 (condición previa a S7).
- **Casos que lo detectan:** CP-3970, CP-3974 a CP-3976.
- **Severidad:** alta (cualquiera que escriba a la casilla de boletas hacía que el servidor leyera y guardara su PDF; quien lo abriera con un lector de escritorio recibía un archivo no revisado).
- **Resultado obtenido:** el PDF se guardaba en claro con solo comprobar la firma y se le extraía el texto antes de cualquier revisión; un PDF cifrado, con acciones o con adjuntos entraba igual.
- **Causa raíz:** el circuito de boletas escribía en el almacenamiento anterior y no pasaba por `FileService`.
- **Corrección:** el PDF entra por `FileService` (propósito `BillPdf`: revisión de la estructura y de pdf.js, tope de 5 MB, límite por minuto) antes de leerlo; lo que no pasa queda en revisión sin archivo (`FILE_REJECTED`) y sin extraer texto. Los pies de boleta con `mailto:` se admiten solo en un enlace y con parámetros seguros, para no dejar afuera boletas legítimas.
- **Prueba de regresión:** CP-3970, CP-3971, CP-3974 a CP-3976.
- **Evidencia rojo/verde:** el circuito anterior no tenía revisión que pudiera fallar, así que no hay un rojo ejecutable de antes; los casos nuevos pasan (1 dic, local): un PDF con `/JavaScript` por correo queda en revisión sin archivo ni texto leído.

## DEF-722 — El aviso del Libro IVA llevaba a «Facturas» y no al libro

- **Requisito afectado:** aviso del libro generado el primer día del mes.
- **Origen:** conectar el Libro IVA al almacén (S7).
- **Casos que lo detectan:** CP-3979.
- **Severidad:** baja.
- **Resultado obtenido:** el botón «Ver» del aviso abría `/invoices`, donde no se baja el libro; el texto del aviso nombraba la pantalla correcta pero sin enlace.
- **Causa raíz:** el mapa de pantallas de los avisos apuntaba el tipo `LibroIvaExport` a una pantalla vieja.
- **Corrección:** lleva a `/configuracion/fiscal?tab=libroIva&period=AAAA-MM` (el aviso trae el período como identificador).
- **Prueba de regresión:** CP-3979.
- **Evidencia rojo/verde:** el caso esperaba `/invoices` y pasó a esperar la pantalla fiscal (1 dic, local).

## DEF-731 — Una boleta rechazada por una causa pasajera quedaba rechazada para siempre

- **Requisito afectado:** boletas por correo con revisión del PDF (ADR-0018, ADR-0024).
- **Origen:** revisión de seguridad de S7 (H3).
- **Casos que lo detectan:** CP-4000 a CP-4003, CP-4005, CP-4006, CP-4009.
- **Severidad:** media.
- **Resultado obtenido:** una boleta legítima que llegaba durante un despliegue (apagado, hilo que no arranca o que terminó) quedaba `FILE_REJECTED` sin PDF, y reenviarla o subirla a mano devolvía el documento rechazado como duplicado: el PDF no entraba nunca.
- **Causa raíz:** el hilo de revisión resolvía todo fallo como «no verificable» (400) y el documento existente por `sha256` se devolvía siempre como duplicado.
- **Corrección:** el apagado, el hilo que no arranca y el que terminó dan 503 `PDF_REVIEW_UNAVAILABLE`, que deshace el documento y el correo reintenta. Un documento `FILE_REJECTED` sin archivo y sin un motivo del contenido (cifrado, contenido activo, tamaño, tipo) se reprocesa al reenviar. El borrado del documento recién creado se acota a uno sin archivo ni boletas y `Recibida`.
- **Prueba de regresión:** CP-4000 a CP-4003, CP-4005, CP-4006, CP-4009.
- **Evidencia rojo/verde:** antes, el reenvío devolvía `duplicate: true` con el documento rechazado y la revisión apagada daba 400; ahora se reprocesa y da 503 (1 dic, local).

## DEF-732 — El PDF de un remitente externo descontaba del cupo de subida del personal

- **Requisito afectado:** límite de PDF por minuto (ADR-0024).
- **Origen:** revisión de seguridad de S7 (H2).
- **Casos que lo detectan:** CP-4004, CP-4006.
- **Severidad:** media.
- **Resultado obtenido:** el correo no tiene usuario y contaba como `system`, dentro del cupo de 60 por minuto de la inmobiliaria compartido con el personal: quien mandaba correos con muchos PDF hacía que el personal recibiera 429 al subir boletas.
- **Causa raíz:** una sola clave para el correo, el conector y el sistema, con un tope por inmobiliaria común.
- **Corrección:** el PDF del correo usa la clave `mail`, con un cupo propio por inmobiliaria (20 por minuto) que no descuenta del del personal.
- **Prueba de regresión:** CP-4004, CP-4006.
- **Evidencia rojo/verde:** el caso agota el cupo del correo y el personal sigue subiendo; antes compartían el tope de la inmobiliaria (1 dic, local).

## DEF-733 — La dirección de un `mailto:` no se validaba

- **Requisito afectado:** enlaces `mailto:` de las boletas (ADR-0024).
- **Origen:** revisión de seguridad de S7 (H5) y de la pantalla (H4).
- **Casos que lo detectan:** CP-4007, CP-4008.
- **Severidad:** baja.
- **Resultado obtenido:** solo se miraban los parámetros: `mailto:"--foo"@x`, direcciones con espacios o comillas y `;` pasaban, y algunos clientes de correo viejos tuvieron inyección de argumentos por la dirección. Además, «Abrir el PDF en otra pestaña» descargaba el archivo.
- **Causa raíz:** el análisis del `mailto:` se limitaba a los parámetros; el enlace de la pantalla pedía una disposición que el almacén fuerza a descarga.
- **Corrección:** antes del `?` se exige cero o más direcciones simples separadas por coma y se rechaza `;` en la consulta; la pantalla deja un solo enlace «Descargar el PDF» con la recomendación de abrirlo con el navegador.
- **Prueba de regresión:** CP-4007, CP-4008.
- **Evidencia rojo/verde:** los casos nuevos de `pdf-links.spec.ts` eran aceptados antes y ahora se rechazan (1 dic, local).
## DEF-690 — Enviar la copia por `railway ssh` con entrada estándar deja el archivo vacío

- **Requisito afectado:** recuperación ante desastres (RTO), `politica-de-backups.md`.
- **Origen:** ensayo de restauración del 1 dic.
- **Casos que lo detectan:** CP-3810.
- **Severidad:** media (el paso documentado no funciona y retrasa la recuperación).
- **Resultado obtenido:** `railway ssh ... 'cat > f' < copia` crea un archivo de 0 bytes y tarda casi 2 minutos.
- **Causa raíz:** `railway ssh` no reenvía la entrada estándar al comando remoto.
- **Corrección:** el procedimiento envía la copia en base64, en trozos como argumento, la decodifica en destino y compara el `sha256` antes de restaurar.
- **Prueba de regresión:** el ensayo repetido (pendiente).
- **Evidencia rojo/verde:** rojo: archivo vacío; verde: `sha256` idéntico en destino y restauración en 3 s (1 dic).

## DEF-691 — El servicio `api` de un proyecto nuevo no construye con el Dockerfile

- **Requisito afectado:** recuperación ante desastres (RTO), `despliegue.md`.
- **Origen:** ensayo de restauración del 1 dic.
- **Casos que lo detectan:** CP-3812.
- **Severidad:** media (dos despliegues fallidos antes de poder levantar la API).
- **Resultado obtenido:** la construcción falla con «No start command detected».
- **Causa raíz:** el `railway.json` está en `apps/api/` y Railway no lo lee desde la raíz, así que usa el constructor automático en vez de `Dockerfile.api`; el procedimiento no lo mencionaba.
- **Corrección:** el procedimiento pide cargar `RAILWAY_DOCKERFILE_PATH=Dockerfile.api` en el servicio nuevo.
- **Prueba de regresión:** el ensayo repetido (pendiente).
- **Evidencia rojo/verde:** rojo: dos despliegues FAILED; verde: despliegue SUCCESS con la variable (1 dic).

## DEF-692 — La recuperación con otra clave maestra deja `/api/health` en 503 sin que el procedimiento lo avise

- **Requisito afectado:** recuperación ante desastres (RTO), cifrado de archivos (ADR-0021).
- **Origen:** ensayo de restauración del 1 dic.
- **Casos que lo detectan:** CP-3812, CP-3813.
- **Severidad:** baja (comportamiento esperado, procedimiento incompleto).
- **Resultado obtenido:** `/api/health` responde 503 con `files: "unavailable"` aunque la base está conectada y el resto de la API funciona.
- **Causa raíz:** el testigo de la clave viaja con la base y la clave nueva del ensayo no lo abre; el procedimiento no pedía tener la clave del ambiente a mano.
- **Corrección:** el procedimiento exige tener `DATA_MASTER_KEY_V<n>` en custodia antes de empezar y explica el síntoma.
- **Prueba de regresión:** el ensayo repetido con la clave de custodia (pendiente).
- **Evidencia rojo/verde:** rojo: 503 con clave nueva; el resto de las rutas responde 200 (1 dic).
- **Corrección:** la deuda lee las liquidaciones por cobrar sin sus cobros y la suma cobrada de cada una sale de un `groupBy` por liquidación; la morosidad hace dos `groupBy` (activas por período y estado, vencidas por vencimiento) y arma la serie de 12 meses sumando los grupos. Las filas empatadas por período salen en orden de alta.
- **Prueba de regresión:** CP-4071, CP-4072, CP-4088.
- **Evidencia rojo/verde:** CP-4071 y CP-4072 se fijaron contra el código anterior y siguen verdes. Medido en local (un pedido / ocho a la vez): deuda 34 ms / 195 ms antes y 26 ms / 161 ms después (la salida lista cada deuda, así que su tamaño sigue creciendo con lo que se debe); morosidad 20 ms / 24 ms y 7 ms / 21 ms (de 26 consultas a 2: con la base en otra máquina la diferencia es la de 24 viajes de ida y vuelta). Ejecutado en local (1 dic).
- **Estado:** corregido (1 dic).
- **Corrección:** `UV_THREADPOOL_SIZE=8` en `Dockerfile.api`, documentado en `despliegue.md`; el costo de bcrypt se revisó y se mantiene en 12 (piso admitido: 10). La medición con la prueba de estrés queda pendiente del próximo despliegue.
- **Prueba de regresión:** CP-4124 (la imagen fija el tamaño del grupo).
- **Estado:** corregido (1 dic).

## DEF-745 a DEF-749 — La interfaz y los errores completos en español e inglés

- **Requisito afectado:** interfaz en español e inglés sin mezclas (revisión del profesor).
- **Origen:** barrido de textos, de códigos de error y de datos de errores con una prueba que recorre el código.
- **Casos que lo detectan:** CP-4161 a CP-4168.
- **Severidad:** media (con la pantalla en inglés quedaban frases en español o en inglés crudo del servidor).
- **Resultado obtenido:** ocho códigos sin texto traducido; estados y roles dentro de un error sin traducir; errores de celda del CSV sin código; fallos por elemento sin datos; cuatro textos sueltos en componentes.
- **Causa raíz:** la prueba de cobertura solo reconocía los códigos escritos como literal en un conjunto fijo de funciones, y nada impedía escribir texto en el JSX.
- **Corrección:** traducciones nuevas con sus datos (`params`) en los dos idiomas; los valores de enum se traducen con `errors.enumValues`; los errores de celda del CSV llevan código `CSV_*` y datos; `failureOf` conserva `params` y `detail`; los textos sueltos pasan por `t()`; la prueba de cobertura detecta todo código que lanza la API y otra prueba falla ante texto literal en el JSX.
- **Prueba de regresión:** CP-4161 a CP-4168.
- **Evidencia rojo/verde:** con la prueba ampliada y sin las traducciones, la cobertura de códigos fallaba con 31 faltantes; con la corrección pasa. Ejecutado en local (1 dic).
## DEF-802 — Los tokens de renovación se guardaban en claro

- **Requisito afectado:** seguridad de las sesiones (ADR-0028, adenda).
- **Origen:** revisión de seguridad del plan de personas y usuarios (§8.5).
- **Casos que lo detectan:** CP-4554, CP-4555, CP-4565, CP-4567.
- **Severidad:** alta.
- **Resultado obtenido:** `refresh_tokens.token` y `portal_refresh_tokens.token` guardaban el valor que el cliente usa para renovar: una copia de la base, un respaldo o un volcado alcanzaba para abrir sesiones.
- **Causa raíz:** el token se persistía tal cual lo recibía el cliente y se buscaba por igualdad.
- **Corrección:** se guarda el SHA-256 y cada búsqueda hashea el valor recibido; la migración `tokens_de_sesion_hasheados` hashea los existentes en el lugar, así nadie pierde la sesión. La gracia de la renovación del portal entrega un par nuevo, porque el token del sucesor ya no se puede devolver.
- **Prueba de regresión:** CP-4554, CP-4555, CP-4565, CP-4567 y la verificación 83 del ensayo de migraciones.
- **Evidencia rojo/verde:** rojo: la base devolvía el valor entregado; verde: solo hay hashes de 64 caracteres y el valor en claro se renueva igual (2 dic, local).
- **Estado:** corregido (2 dic).

## DEF-803 — La sesión del portal era legible por JavaScript

- **Requisito afectado:** seguridad del portal de clientes y de titulares (ADR-0028, adenda).
- **Origen:** revisión de seguridad del plan de personas y usuarios (§8.5).
- **Casos que lo detectan:** CP-4550, CP-4561, CP-4563, CP-4564.
- **Severidad:** alta.
- **Resultado obtenido:** el token de acceso y el de renovación del portal estaban en `localStorage`, y una versión anterior dejaba una copia en una cookie sin `HttpOnly` ni `Secure`.
- **Causa raíz:** el portal se hizo con tokens manejados por la web, distinto de la sesión del personal.
- **Corrección:** cookies `HttpOnly` con los mismos dominio y marcas que las del personal; la web no maneja tokens; control de origen para los pedidos que cambian datos con la cookie.
- **Prueba de regresión:** CP-4550, CP-4561, CP-4563, CP-4564.
- **Evidencia rojo/verde:** rojo: el ingreso devolvía los tokens en el cuerpo y no ponía cookies; verde: las cookies llevan `HttpOnly` y el cuerpo solo la persona (2 dic, local).
- **Estado:** corregido (2 dic).

## DEF-804 — Gracia de la renovación sin tope y escrituras con cookie sin origen

- **Requisito afectado:** seguridad de las sesiones del portal (ADR-0028, adenda).
- **Origen:** revisión de seguridad del PR de sesiones en cookies (observaciones 1, 2, 3 y 5).
- **Casos que lo detectan:** CP-4557, CP-4569.
- **Severidad:** baja.
- **Resultado obtenido:** un mismo token rotado podía generar varios pares dentro de la gracia, medida desde el primer token vivo de la persona y no desde su propia rotación; una escritura con la cookie y sin `Origin` ni `Sec-Fetch-Site` pasaba; un `COOKIE_DOMAIN=.realfy.app` habría compartido las cookies con los micrositios.
- **Causa raíz:** la fila rotada no guardaba cuándo se rotó ni si ya había usado la gracia; el control de origen aceptaba la ausencia de ambos encabezados.
- **Corrección:** `rotatedAt` y `graceUsedAt` en el token del portal, con un reclamo atómico: la gracia dura 10 s desde la rotación de ese token y se concede una vez, la segunda presentación revoca la familia; la guarda del portal exige `Origin` o `Sec-Fetch-Site` en las escrituras con cookie; el arranque rechaza un `COOKIE_DOMAIN` que comparta cookies con los micrositios.
- **Prueba de regresión:** CP-4557, CP-4569 y la verificación 83.
- **Estado:** corregido (2 dic).

## DEF-808 — La cuenta corriente del portal del titular cortaba por fecha y mostraba asientos que ningún estado emitido había visto, con un cierre distinto al del estado

- **Requisito afectado:** el portal del titular muestra lo propio, sin datos ajenos ni internos (plan de personas, §6).
- **Origen:** revisión del PR del portal de titulares.
- **Casos que lo detectan:** CP-4622.
- **Severidad:** media.
- **Causa raíz:** El corte por fecha no coincide con el bloqueo de asientos de la emisión: un cobro cargado después de emitir con fecha dentro del período cerrado entraba al portal y el cierre dejaba de ser el del estado.
- **Corrección:** Los asientos del portal son los bloqueados en estados emitidos, el cierre sale del estado y lo asentado después va aparte en `afterLastStatement`.
- **Prueba de regresión:** CP-4622.
- **Estado:** corregido (2 dic).

## DEF-809 — El PDF del estado de cuenta que bajaba el titular o se adjuntaba al correo nombraba al otro cotitular, la cuenta de la inmobiliaria y la nota del pago

- **Requisito afectado:** el portal del titular muestra lo propio, sin datos ajenos ni internos (plan de personas, §6).
- **Origen:** revisión del PR del portal de titulares.
- **Casos que lo detectan:** CP-4623, CP-4629.
- **Severidad:** media.
- **Causa raíz:** El PDF imprimía la descripción cruda de cada asiento (compensación con el nombre del cotitular, «Transferencia desde {cuenta} — {nota}»).
- **Corrección:** `OwnerStatementsService.pdf` recibe `audience: 'owner'` y reemplaza esos textos; lo usan el portal y el adjunto del mensaje. El PDF del personal no cambia.
- **Prueba de regresión:** CP-4623, CP-4629.
- **Estado:** corregido (2 dic).

## DEF-810 — El PDF de la rendición que bajaba el titular imprimía las notas internas, y se veían rendiciones aprobadas sin enviar

- **Requisito afectado:** el portal del titular muestra lo propio, sin datos ajenos ni internos (plan de personas, §6).
- **Origen:** revisión del PR del portal de titulares.
- **Casos que lo detectan:** CP-4624, CP-4628.
- **Severidad:** baja.
- **Causa raíz:** El PDF imprimía `notes`, y el filtro dejaba pasar todo lo que no era borrador.
- **Corrección:** El PDF del portal omite las notas y el portal solo muestra rendiciones enviadas o depositadas.
- **Prueba de regresión:** CP-4624, CP-4628.
- **Estado:** corregido (2 dic).

## DEF-811 — Una titularidad con fecha de inicio futura contaba como vigente en el portal del titular

- **Requisito afectado:** el portal del titular muestra lo propio, sin datos ajenos ni internos (plan de personas, §6).
- **Origen:** revisión del PR del portal de titulares.
- **Casos que lo detectan:** CP-4625, CP-4626, CP-4627.
- **Severidad:** baja.
- **Causa raíz:** Los filtros de titularidad vigente ignoraban `since`; además las descargas de PDF del titular no quedaban registradas y no tenían límite propio.
- **Corrección:** Los tres filtros exigen `since` nulo o pasado; las descargas se registran con la persona y el id y tienen límite de 30 por minuto.
- **Prueba de regresión:** CP-4625, CP-4626, CP-4627.
- **Estado:** corregido (2 dic).

## DEF-812 — La generación del mes corría dentro del pedido HTTP

- **Requisito afectado:** RNF de desempeño y capacidad (ISO 25010, eficiencia de desempeño); residual de DEF-725.
- **Origen:** segunda corrida de la prueba de estrés (2 de diciembre).
- **Casos que lo detectan:** CP-4640 a CP-4649; CP-4090, CP-4091 y CP-4098 siguen verdes.
- **Severidad:** alta.
- **Resultado obtenido:** 18,6 s para generar el mes de la inmobiliaria mayor y, con 25 usuarios, una generación llegó al tiempo máximo de 30 s: el pedido quedaba abierto, con su conexión, durante todo el cálculo.
- **Causa raíz:** `POST /liquidaciones/generate` ejecutaba `generateForPeriod` dentro del pedido; el tiempo de respuesta crecía con la cantidad de contratos y con la carga.
- **Corrección:** el pedido valida y encola una tarea (`liquidacion_generation_jobs`, una activa por inmobiliaria y mes con un bloqueo de asesoría en la misma transacción) y responde 202; un proceso del servidor la toma con un reclamo atómico y corre el mismo cálculo sin cambios, informando el avance y renovando un latido; `GET /liquidaciones/generate/:jobId` devuelve estado, avance, resultado y error. Si el servidor se reinicia, otro proceso retoma la tarea sin latido (a los 3 intentos se da por fallida). La web muestra el avance y el resultado y recarga el listado. Se audita el pedido y el resultado.
- **Prueba de regresión:** CP-4640 a CP-4649.
- **Evidencia:** el pedido responde 202 sin esperar el cálculo (los resultados son idénticos a los de la generación dentro del pedido, CP-4641). Ejecutado en local (2 dic).

## DEF-813 a DEF-815 — Supresión de una persona: lo que quedaba identificable

- **Requisito afectado:** derecho de supresión (Ley 25.326, art. 16) y plan de seguridad de documentos, punto D1.
- **Origen:** revisión del PR del comando `ops:erase-person`.
- **Casos que lo detectan:** CP-4651, CP-4652, CP-4654, CP-4660, CP-4669.
- **Severidad:** alta (DEF-813, DEF-814) y media (DEF-815).
- **Resultado obtenido:** la auditoría de un interesado creado por `POST /leads`, de su credencial del portal, de sus llaves, de sus documentos y de lo que hizo en el portal conservaba nombre, correo, teléfono, IP y navegador; la baja guardada como hash no se consultaba, así que una dirección que volvía a registrarse recibía mensajes; la supresión pasaba por encima de contratos vigentes, saldos, depósitos y llaves, se podía restaurar la ficha suprimida (y el CUIT repetido proponía hacerlo), quedaban conversaciones por interesado, mensajes de la misma dirección y avisos pendientes en la cola, y una caída entre la confirmación y el borrado de los objetos no dejaba nada para reintentar.
- **Causa raíz:** la redacción solo alcanzaba las entidades `Person`, `PersonBankAccount` y `PersonDocument`; la consulta de consentimiento buscaba solo la dirección en claro; el comando no reutilizaba `assertPersonRemovable`; la ficha conservada no llevaba marca de supresión; los objetos pendientes no se anotaban.
- **Corrección:** se redacta toda fila de auditoría con el id de una fila ligada a la persona, con su id en `personId`, `parent` o `metadata`, con su correo o teléfono en el contenido o hecha por ella en el portal (el interceptor y `AuditService` ahora anotan `actorPersonId`), y se vacían IP y navegador; la baja se guarda como HMAC (`hmac:<versión>:<hex>`) de la dirección normalizada con la clave de índice ciego de la inmobiliaria y la política consulta la dirección y el HMAC; las protecciones de la baja normal son bloqueos del informe salvo `--force-retain`; `persons.erasedAt` impide restaurar (`PERSON_ERASED`) y vuelve neutro el aviso de CUIT o DNI repetido (`PERSON_IDENTITY_ERASED`); se borran conversaciones por interesado y se informan y redactan los mensajes sin vínculo de la misma dirección; los avisos pendientes se cancelan; los objetos se anotan en `erasure_purge_intents` dentro de la transacción y volver a correr el comando los reintenta; el informe y la fila de la supresión llevan `retainUntil` (10 años desde el último registro conservado).
- **Prueba de regresión:** CP-4651, CP-4652, CP-4654, CP-4660, CP-4669.
- **Evidencia rojo/verde:** las pruebas nuevas fallan contra el comando anterior (la auditoría de `POST /leads` seguía con el correo, la dirección registrada de nuevo no quedaba de baja, `POST /persons/:id/restore` devolvía 200); con la corrección pasan. Ejecutado en local (2 dic).

## DEF-805 — Una revisión reabierta dentro de las 24 horas no avisaba al equipo

- **Requisito afectado:** acceso al portal tras el fin del contrato (la inmobiliaria decide).
- **Origen:** la prueba e2e del paso del 2 de diciembre, escrita antes de integrar la revisión.
- **Casos que lo detectan:** CP-4586 (e2e `verificacion-de-correo.e2e-spec.ts`).
- **Severidad:** media (el acceso quedaba sin que nadie se enterara de que había que decidir).
- **Resultado obtenido:** una persona con la decisión «Mantener acceso» que recuperaba un contrato y lo perdía otra vez el mismo día abría su revisión nueva, pero ningún Admin ni Gerente recibía la notificación.
- **Causa raíz:** la revisión creaba el aviso con `createNotification`, que descarta un aviso del mismo tipo y entidad para el mismo usuario si hubo uno en las últimas 24 horas.
- **Corrección:** la revisión abierta (una por persona, índice único parcial) ya es la deduplicación: el aviso se crea directo, sin el corte de 24 horas.
- **Prueba de regresión:** CP-4586.
- **Evidencia rojo/verde:** el e2e falló (una notificación en lugar de dos) y pasa con la corrección; verde en local (2 dic).
- **Estado:** corregido (2 dic).

## DEF-806 — Cuentas verificadas con una dirección que nadie probó (cambio de correo del Admin y unión de personas)

- **Requisito afectado:** el dueño del correo prueba que lo controla antes de que una cuenta ingrese.
- **Origen:** revisión de seguridad del PR de verificación de correo (2 dic).
- **Casos que lo detectan:** CP-4580 y CP-4584 (e2e `verificacion-de-correo.e2e-spec.ts` y `data-quality.e2e-spec.ts`).
- **Severidad:** alta (una cuenta activa con un correo que nadie probó).
- **Resultado obtenido:** el Admin invitaba con «Copiar enlace» (cuenta pendiente), pedía el cambio de correo con el servicio de correo caído y abría él mismo el enlace devuelto: la cuenta quedaba activa y verificada. Unir una persona con acceso pendiente a una con el acceso desactivado dejaba a la conservada activa y verificada con el correo de la otra.
- **Causa raíz:** el envío del cambio de correo no anotaba la entrega y su confirmación siempre verificaba; la unión copiaba el correo de acceso y la contraseña pero no su estado de verificación.
- **Corrección:** el envío del cambio de correo anota la entrega; confirmar un enlace que no salió por correo aplica el cambio, deja la cuenta pendiente y manda la verificación a la dirección nueva; la unión copia también el estado de verificación.
- **Prueba de regresión:** CP-4580 y CP-4584.
- **Estado:** corregido (2 dic).

## DEF-807 — Registro público sin verificar, reenvío que rotaba antes de reservar y otras bajas

- **Requisito afectado:** verificación del correo y revisión del acceso al portal.
- **Origen:** revisión de seguridad del PR de verificación de correo (2 dic) y decisión del dueño del producto: el dueño del correo verifica siempre.
- **Casos que lo detectan:** CP-4572, CP-4575, CP-4576, CP-4587 y CP-4589.
- **Severidad:** media.
- **Resultado obtenido:** el registro público abría sesión con un correo sin probar y lo reservaba para siempre; un pedido sin cupo de envío rotaba el enlace de la persona y no mandaba otro (repetible sin tope); dos reenvíos simultáneos pasaban el tope por cuenta; completar una verificación no exigía que el enlace hubiera llegado por correo; la migración daba por verificados a los usuarios dados de baja; «Quitar acceso» podía desactivar el acceso y quedar la revisión mantenida; un fallo a mitad del aviso dejaba una revisión abierta sin avisar.
- **Causa raíz:** el registro quedó fuera de la regla; el cupo se reservaba después de rotar el token y en otra transacción; los pasos de «Quitar acceso» y del proceso diario no eran atómicos.
- **Corrección:** el registro crea la cuenta pendiente, manda la verificación y no abre sesión (un registro sin verificar de más de 7 días no reserva la dirección); el cupo se reserva en la misma transacción que rota el token (sin cupo, no cambia nada); completar exige la entrega por correo; la migración marca verificadas solo las cuentas activas y reactivar una nunca verificada la deja pendiente; «Quitar acceso» reclama la revisión y desactiva el acceso en una transacción; la revisión y sus avisos se escriben juntos.
- **Prueba de regresión:** CP-4572, CP-4575, CP-4576, CP-4587 y CP-4589.
## DEF-816 — La migración de archivos dejaba filas sin migrar y sin informar

- **Requisito afectado:** almacén cifrado de documentos (ADR-0024), migración de los archivos anteriores.
- **Origen:** revisión del PR de migración de archivos (M1, M2, M3 y M5).
- **Casos que lo detectan:** CP-4682, CP-4686, CP-4688, CP-4689.
- **Severidad:** media.
- **Resultado obtenido:** las filas de una persona o propiedad dada de baja salían como «sin dueño» sin id y la corrida terminaba en 0; una clave anterior con extensión en mayúsculas, sin extensión o larga nunca se migraba; una copia pública que fallaba contaba como sincronizada y se hacía al final de todo; la miniatura `thumb.jpg` de un documento de persona que era imagen no tenía columna y quedaba en claro cuando se borraba el original.
- **Causa raíz:** el dueño se comprobaba con el cliente que oculta lo eliminado; la clave anterior se validaba con la forma de las subidas nuevas; el resultado de `syncProperty` se ignoraba; la miniatura implícita no se modelaba.
- **Corrección:** el dueño eliminado (restaurable) también se migra y sus ids se listan; solo un dueño inexistente cuenta como pendiente y la salida es 1; la clave se valida por contenido (sin segmentos vacíos ni `..`, de la inmobiliaria de la fila); `failed > 0` es un error con el id de la propiedad y la copia se sincroniza al terminar cada lote; la miniatura hermana se borra junto con el original.
- **Prueba de regresión:** CP-4682, CP-4686, CP-4688, CP-4689 y pruebas unitarias de claves.
- **Estado:** corregido (2 dic).

## DEF-817 — El borrado de originales en claro sin salvaguardas

- **Requisito afectado:** almacén cifrado de documentos (ADR-0024), borrado de los objetos en claro.
- **Origen:** revisión del PR de migración de archivos (M4, L2, L3 y L4).
- **Casos que lo detectan:** CP-4689, CP-4690, CP-4692.
- **Severidad:** media.
- **Resultado obtenido:** borrar el original de una fila dejaba sin archivo a otra fila sin migrar que apuntaba al mismo objeto; el seco sincronizaba copias públicas; la fila `Purge` se escribía después de borrar y una por fila de negocio; bastaba `--base` y `--operator` justo después de migrar.
- **Causa raíz:** las direcciones no son únicas en el esquema y el borrado no las contaba; el seco reutilizaba la comprobación que escribe; el registro iba al final.
- **Corrección:** antes de borrar cada clave se cuentan las filas sin migrar que la usan (`LEGACY_OBJECT_SHARED`); el seco solo mira; el `Purge` de intención se escribe antes de borrar y, si el borrado falla, queda otro rechazado; `--confirm <cantidad>` igual a las filas verificadas del seco y edad mínima de 7 días (`--min-age`).
- **Prueba de regresión:** CP-4689, CP-4690, CP-4692.
- **Estado:** corregido (2 dic).

## DEF-818 — Lectura sin tope, base ambigua y recuperación a cualquier ruta

- **Requisito afectado:** operación del piloto (ADR-0024).
- **Origen:** revisión del PR de migración de archivos (M6, L5 y L6).
- **Casos que lo detectan:** CP-4683, CP-4694 y pruebas unitarias de `readLegacy`.
- **Severidad:** baja.
- **Resultado obtenido:** un objeto grande del bucket anterior se cargaba entero en la memoria del contenedor que atiende el tráfico; `--base` comparaba solo el nombre (en Railway todas se llaman `railway`) y el error lo imprimía; `ops:decrypt-file` escribía el contenido descifrado donde se le pidiera.
- **Causa raíz:** `readLegacy` leía todo el cuerpo antes de validar; no había otra señal de la base; el destino no se restringía.
- **Corrección:** se mira `ContentLength` y se corta la lectura al superar el tope (`LEGACY_TOO_LARGE`); `--base` se acompaña de `--huella-base` (resumen de las inmobiliarias de la base) y el error no imprime lo esperado; el destino tiene que ser un archivo directo de `FILES_RECOVERY_DIR` (por defecto `/tmp/realfy-recuperacion`, 0700).
- **Prueba de regresión:** CP-4683, CP-4694 y `s3.service.read-legacy.spec.ts`.
- **Estado:** corregido (2 dic).
| DEF-819 | La consulta del formulario público se colgaba de cualquier persona con el mismo correo o teléfono exactos: contaminaba fichas de titulares o inquilinos y vinculaba a la persona equivocada por un teléfono compartido | Alta | seguridad | CP-4700, CP-4701, CP-4702, CP-4703 | — | Corregido (2 dic) |
| DEF-820 | Las filas de las importaciones no controlaban el DNI de otra persona viva ni avisaban por correo o teléfono, y no había forma de adoptar a la persona ya cargada | Media | funcional | CP-4706, CP-4708, CP-4709, CP-4711, CP-4713 a CP-4721 | — | Corregido (2 dic) |
| DEF-821 | El interesado nuevo se creaba antes de su transacción: si el embudo fallaba quedaba una persona suelta, y la persona y su rol se escribían por separado | Baja | integridad | CP-4704 | — | Corregido (2 dic) |
| DEF-822 | La unión dejaba el DNI en la persona unida, que seguía figurando como dueña de ese documento | Media | integridad | CP-4712, CP-4724 | — | Corregido (2 dic) |
| DEF-823 | El correo del formulario público y del mail entrante se comparaba con `ILIKE` sin escapar: `_` valía como comodín y vinculaba la consulta a la ficha de otra persona (por ejemplo `____@gmail.com`) | Alta | seguridad | CP-4725, CP-4726 | — | Corregido (2 dic) |
| DEF-824 | La persona del formulario público se creaba en su propia transacción, antes de la del interesado: si el embudo desaparecía o el alta fallaba quedaba una persona suelta | Media | integridad | CP-4729 | — | Corregido (2 dic) |
| DEF-825 | Al vincular por correo se perdían el nombre y el teléfono enviados; la adopción por identidad de la importación no bloqueaba la fila ni exigía que siguiera sin referencia; los avisos de duplicado no se guardaban ni se veían | Baja | funcional | CP-4727, CP-4728 | — | Corregido (2 dic) |
## DEF-835 — Primer arranque con cifrado sin datos cifrados: la clave quedaba bloqueada

- **Requisito afectado:** clave maestra de datos y verificación al arrancar (ADR-0021).
- **Origen:** despliegue del piloto, una base que pasó de antes del cifrado a la versión con cifrado de una vez.
- **Casos que lo detectan:** CP-4790 y CP-4791.
- **Severidad:** alta.
- **Resultado obtenido:** la migración deja `piiIndexKeyVersion = 1` en cada inmobiliaria; esa versión figuraba «en uso» sin testigo (la tabla `encryption_key_checks` estaba vacía), el arranque la trataba como clave equivocada y la salud respondía 503 con los archivos deshabilitados y el relleno de datos cifrados detenido.
- **Resultado esperado:** sin ningún dato cifrado no hay nada que la clave haya envuelto: el arranque sella el testigo como en una instalación nueva. Con datos cifrados y sin testigo (o con un testigo que no abre) sigue cerrado.
- **Causa raíz:** la lista de versiones en uso sumaba siempre la versión de índice ciego de las inmobiliarias, aunque no hubiera ningún valor ni archivo cifrado.
- **Corrección:** la versión de índice ciego solo cuenta cuando hay algún dato cifrado, valores de índice ciego en personas o bajas con dirección `hmac:` (con otra clave dejarían de coincidir).
- **Prueba de regresión:** CP-4790 a CP-4794 (CP-4792 a CP-4794 verifican que el cierre con datos cifrados se mantiene).
## DEF-826 — Quitar una foto o un documento los borraba

- **Requisito afectado:** eliminación lógica uniforme (ADR-0020) y supresión a pedido del titular.
- **Origen:** cierre del plan de eliminación lógica (PR 6, adjuntos).
- **Casos que lo detectan:** CP-4730, CP-4732, CP-4734, CP-4736 y CP-4737.
- **Severidad:** media.
- **Resultado obtenido:** eliminar una foto de propiedad o un documento de persona borraba la fila y, en las filas anteriores al almacén cifrado, el objeto en claro; no quedaba quién lo quitó ni cuándo.
- **Causa raíz:** `PropertyMedia` y `PersonDocument` seguían fuera de `SOFT_DELETE_MODELS`; la baja escribía `delete` y limpiaba el almacenamiento. Al conservar el objeto de un documento eliminado, el cálculo de objetos en claro del borrado a pedido (`erase-person`) debía incluir las filas eliminadas.
- **Corrección:** las dos tablas llevan `deletedAt` y `deletedById`, la baja las marca y da de baja el archivo en la misma transacción sin borrar ningún objeto, y el SQL de la supresión incluye las filas eliminadas.
- **Prueba de regresión:** CP-4730, CP-4732, CP-4734, CP-4736 y CP-4737.
- **Estado:** corregido (3 dic).
## DEF-829 — El smoke del despliegue no cubría la generación en segundo plano ni la regla de destinatarios

- **Requisito afectado:** verificación de despliegue (CP-60); DEF-812 y la regla de destinatarios de reportes.
- **Origen:** revisión del despliegue (3 de diciembre).
- **Casos que lo detectan:** CP-4758.
- **Severidad:** baja.
- **Resultado obtenido:** el smoke no generaba liquidaciones: tras DEF-812 el pedido responde 202 con una tarea, y una verificación que esperara el 201 anterior daba una falla falsa; tampoco comprobaba que un reporte programado solo pueda ir al personal activo.
- **Corrección:** el smoke genera el mes, acepta 202 (o 201 en la salida de emergencia) y consulta `GET /liquidaciones/generate/:jobId` hasta `Terminada`; y programa un reporte con un destinatario ajeno (400 `REPORT_RECIPIENT_NOT_ALLOWED`) y con el del propio personal (201).
- **Prueba de regresión:** CP-4758.
- **Evidencia:** corre en el CI sobre el despliegue efímero.

## DEF-830 — Sin versión visible en la salud, despliegue desde una computadora personal y guía de buckets con `mc`

- **Requisito afectado:** RNF de operabilidad (ISO 25010, mantenibilidad).
- **Origen:** revisión de seguridad de documentos, ítem O1 (3 de diciembre).
- **Casos que lo detectan:** CP-4750 a CP-4757 y CP-4759.
- **Severidad:** baja.
- **Resultado obtenido:** `/api/health` no decía qué commit corría; el despliegue se hacía con `railway up` desde la computadora de una persona; la guía para crear los buckets pedía `mc`, que ya no se descarga.
- **Corrección:** `BUILD_SHA` como argumento de construcción y campo `buildSha` en la salud; flujo manual «Deploy» con `railway up`, confirmación para piloto y espera de la salud con el commit; control diario programado; alternativa con `aws` y `boto3` en `docs/despliegue.md`, y `connection_limit` documentado en `DATABASE_URL`.
- **Prueba de regresión:** CP-4750 a CP-4757 y CP-4759.
- **Evidencia:** ejecutado en local (3 dic).

## DEF-793 — La búsqueda por un fragmento de documento deja de encontrar

- **Requisito afectado:** búsqueda de personas; protección de datos personales (ADR-0027, decisión 12).
- **Casos que lo detectan:** CP-3301, CP-3302, CP-4502.
- **Severidad:** baja (decisión de diseño aceptada).
- **Resultado obtenido:** buscar «5678» encontraba a la persona con ese DNI o CUIT.
- **Causa raíz:** el documento está cifrado: buscar por parte de un dato cifrado exige guardar fragmentos que lo vuelven a abrir.
- **Corrección:** la búsqueda por documento es por igualdad exacta con el índice ciego (DNI de 7 u 8 dígitos, CUIT o CUIL de 11, documento con letras completo); un fragmento sigue encontrando por nombre, correo o teléfono. Si se pide, se puede sumar un índice de los últimos 4 dígitos.
- **Prueba de regresión:** CP-3301, CP-3302, CP-4502, CP-4519.
- **Evidencia rojo/verde:** antes del cambio los casos fallaban o no existían. Ejecutado en local (2 dic).

## DEF-794 — La persona unida conservaba su DNI

- **Requisito afectado:** unión de personas; unicidad del DNI.
- **Casos que lo detectan:** CP-4499, CP-4056.
- **Severidad:** media (con los únicos del DNI, el valor de la unida impedía cargar o copiar ese DNI).
- **Resultado obtenido:** la unida quedaba sin CUIT pero con su DNI y sus índices.
- **Causa raíz:** la unión solo liberaba el CUIT.
- **Corrección:** la unida pierde CUIT, DNI, cifrado e índices (los valores quedan en el `before` de la auditoría); la migración hace lo mismo con las unidas anteriores.
- **Prueba de regresión:** CP-4499, CP-4056, CP-4509.
- **Evidencia rojo/verde:** antes del cambio los casos fallaban o no existían. Ejecutado en local (2 dic).

## DEF-795 — Dos altas simultáneas con el mismo DNI o con el mismo CUIT escrito distinto podían crear duplicados

- **Requisito afectado:** duplicados de personas (ADR-0026).
- **Casos que lo detectan:** CP-4494, CP-4495, CP-4496, CP-4514.
- **Severidad:** media.
- **Resultado obtenido:** el control previo no era atómico y el DNI no tenía único: dos pedidos a la vez creaban dos fichas; la importación aceptaba el DNI de otra persona viva.
- **Causa raíz:** la identidad se comparaba al consultar, sin una restricción de la base que la respaldara.
- **Corrección:** dos únicos parciales sobre los índices ciegos; el error de la base se traduce al mismo 409 del control previo (nunca 500) y la importación omite la fila con error de DNI.
- **Prueba de regresión:** CP-4494, CP-4495, CP-4496, CP-4498, CP-4514.
- **Evidencia rojo/verde:** antes del cambio los casos fallaban o no existían. Ejecutado en local (2 dic).

## DEF-796 — Sin la clave maestra, el alta con documento quedaba pendiente y fuera de los controles de duplicados

- **Requisito afectado:** escritura de datos personales cifrados (ADR-0027).
- **Casos que lo detectan:** CP-4068, CP-4510.
- **Severidad:** media.
- **Resultado obtenido:** la ficha se guardaba con el texto en claro y sin índices: no entraba en los únicos ni en las coincidencias.
- **Causa raíz:** en la etapa anterior fallar cerrado no protegía nada porque las lecturas usaban el texto en claro.
- **Corrección:** `PII_WRITE_WITHOUT_KEY` pasa a `fail` por defecto: 503 `DATA_KEY_UNAVAILABLE` y no se escribe nada; `pending` solo afecta a las cuentas bancarias: el CUIT y el DNI sin clave dan 503 en el control previo por índice ciego con cualquier valor, y las filas ya selladas no se leen sin clave.
- **Prueba de regresión:** CP-4068, CP-4510.
- **Evidencia rojo/verde:** antes del cambio los casos fallaban o no existían. Ejecutado en local (2 dic).

## DEF-797 — Al unir, la ficha conservada seguía marcada como conflicto de identidad

- **Requisito afectado:** unión de personas; únicos de identidad (ADR-0027).
- **Casos que lo detectan:** CP-4517.
- **Severidad:** media.
- **Resultado obtenido:** al conservar la ficha marcada y unir la original, la conservada quedaba `identityConflict` sin otra persona con quien resolverla: fuera de los únicos y sin acción posible en Calidad de datos.
- **Causa raíz:** la unión solo ponía la marca, nunca la recalculaba.
- **Corrección:** con las unidas ya sin documento, la conservada recalcula `identityConflict` y `dniShared` bajo el mismo bloqueo de la fila: la pierde si nadie más tiene su CUIT ni su DNI y la conserva si todavía lo comparte con otra persona.
- **Prueba de regresión:** CP-4517.
- **Evidencia rojo/verde:** antes del cambio el caso fallaba. Ejecutado en local (2 dic).

## DEF-798 — Marcas de identidad y errores de carrera inexactos en la edición y en la importación

- **Requisito afectado:** únicos de identidad (ADR-0027).
- **Casos que lo detectan:** CP-4517, CP-4494, CP-4495.
- **Severidad:** baja.
- **Resultado obtenido:** una carrera por el DNI al editar podía responder el código del CUIT que no cambió; quitar el CUIT de una ficha `dniShared` dejaba un DNI repetido fuera del único y sin marca; la importación antigua mostraba el texto crudo del índice en una carrera.
- **Corrección:** la edición vuelve a controlar solo el documento que cambia; sin CUIT, `dniShared` se recalcula y un DNI repetido pasa a `identityConflict`; la importación traduce el error del índice al mensaje del DNI o del CUIT.
- **Prueba de regresión:** CP-4517, CP-4494, CP-4495.
- **Evidencia rojo/verde:** ejecutado en local (2 dic).

## DEF-831 — La importación que corregía una cuenta existente escribía el alias y el titular en claro

- **Requisito afectado:** retiro del texto en claro de los datos personales (ADR-0027).
- **Casos que lo detectan:** CP-4764, CP-4055.
- **Severidad:** alta.
- **Resultado obtenido:** al corregir una cuenta ya cargada, el lote de importación pasaba el alias y el titular nuevos junto con su cifrado; sin las columnas en claro, la fila de la importación terminaba en `INTERNAL_ERROR` y el valor no se guardaba.
- **Causa raíz:** la escritura doble copiaba los campos cambiados tal cual y solo agregaba el cifrado.
- **Corrección:** el cambio lleva solo las columnas que no son datos personales más el cifrado del alias y del titular, y la cuenta en memoria toma el valor nuevo para las filas siguientes del mismo lote.
- **Prueba de regresión:** CP-4764, CP-4055.
- **Evidencia rojo/verde:** antes del cambio el caso fallaba. Ejecutado en local (3 dic).

## DEF-832 — La lectura bloqueada de la identidad leía el texto en claro

- **Requisito afectado:** edición parcial de personas y regla 22 (ADR-0027).
- **Casos que lo detectan:** CP-4145, CP-4051, CP-4775.
- **Severidad:** alta.
- **Resultado obtenido:** con el texto en claro vacío, una edición que solo cambiaba el DNI leía el CUIT de la fila bloqueada como `null` y volvía a sellar la identidad sin él: el CUIT se perdía en silencio.
- **Causa raíz:** `lockedIdentity` leía `cuit` y `dni` de la tabla.
- **Corrección:** lee los cifrados de la fila bloqueada y los abre con el id y la inmobiliaria de esa fila; sin clave responde 503.
- **Prueba de regresión:** CP-4145, CP-4051, CP-4775.
- **Evidencia rojo/verde:** antes del cambio los casos fallaban. Ejecutado en local (3 dic).

## DEF-833 — Un valor sellado de la auditoría bajado a texto se mostraba como si fuera legítimo

- **Requisito afectado:** auditoría sellada (ADR-0027, requisito N1).
- **Casos que lo detectan:** CP-4777.
- **Severidad:** media.
- **Resultado obtenido:** quien escribía la base podía reemplazar un `{"$sealed": …}` por el texto y la pantalla lo mostraba sin dejar rastro.
- **Causa raíz:** abrir solo reconocía lo sellado; un texto en claro bajo una clave sensible pasaba tal cual.
- **Corrección:** en una fila ya sellada (`piiKeyVersion` no nulo) ese texto se trata como ilegible, no se muestra y queda en el registro de accesos sensibles (`audit.sealed`, `DECRYPT_FAILED`).
- **Prueba de regresión:** CP-4777.
- **Evidencia rojo/verde:** antes del cambio el caso fallaba. Ejecutado en local (3 dic).

## DEF-834 — Consultas de la unión de personas sin la nota «incluye eliminados»

- **Requisito afectado:** política de borrado (ADR-0020); unión de personas.
- **Casos que lo detectan:** CP-1575.
- **Severidad:** baja.
- **Resultado obtenido:** dos consultas directas de la unión (lectura y marcado de la ficha conservada) nombraban `persons` sin filtrar `deletedAt` ni explicar por qué incluyen eliminadas; la prueba de política de borrado fallaba.
- **Causa raíz:** las consultas se agregaron con el recálculo de marcas de identidad sin el comentario que la política exige.
- **Corrección:** cada consulta lleva `-- incluye eliminados: <motivo>`; el comportamiento no cambia.
- **Prueba de regresión:** CP-1575.

## DEF-836 — Después de rotar la clave, la consulta de bajas de comunicaciones no encontraba las bajas de otra versión

- **Requisito afectado:** rotación de la clave maestra de datos; consentimiento de mensajes (Ley 25.326, art. 16).
- **Casos que lo detectan:** CP-4806, CP-4811.
- **Severidad:** alta (una baja dejaba de respetarse).
- **Resultado obtenido:** la baja de una persona suprimida guarda solo el HMAC de la dirección con la versión de la clave de la inmobiliaria; al pasar la inmobiliaria a la versión nueva, la consulta calculaba solo ese HMAC y no encontraba las bajas guardadas con la versión vieja, que no se pueden volver a calcular sin la dirección.
- **Causa raíz:** el diseño suponía que todo valor derivado de la clave se podía volver a calcular al rotar.
- **Corrección:** el comando reescribe las bajas cuya dirección todavía existe en una ficha y la consulta prueba el HMAC de todas las versiones configuradas.
- **Prueba de regresión:** CP-4806, CP-4811.
- **Evidencia rojo/verde:** antes del cambio los casos fallaban o no existían. Ejecutado en local (3 dic).

## DEF-837 — La versión de la clave de las bajas de comunicaciones no contaba como versión en uso

- **Requisito afectado:** retiro de una versión de la clave maestra (ADR-0021, ADR-0027).
- **Casos que lo detectan:** CP-4806.
- **Severidad:** media.
- **Resultado obtenido:** se podía retirar `DATA_MASTER_KEY_V<n>` mientras quedaban bajas guardadas como `hmac:<n>:…`, que dejaban de respetarse sin ningún aviso.
- **Causa raíz:** `KEY_VERSIONS_IN_USE` no leía la versión de esos HMAC.
- **Corrección:** `KEY_VERSIONS_IN_USE` suma la versión de las bajas `hmac:`; con una baja sin dirección conocida la salud da 503 (`key-missing`) si falta esa versión, y el informe del comando la cuenta.
- **Prueba de regresión:** CP-4806.
- **Evidencia rojo/verde:** antes del cambio el caso fallaba. Ejecutado en local (3 dic).

## DEF-838 — Una ficha escrita con el índice de la versión vieja mientras se rotaba no tenía arreglo

- **Requisito afectado:** rotación de la clave maestra de datos; identidad de personas por índice ciego (ADR-0027).
- **Casos que lo detectan:** CP-4814, CP-4817.
- **Severidad:** media.
- **Resultado obtenido:** la importación por archivo leía la versión del índice de la inmobiliaria fuera de la transacción de la alta; si la rotación terminaba entre la lectura y el `INSERT`, la ficha quedaba con el índice de la versión vieja en una inmobiliaria ya rotada. `--aplicar` salteaba esa inmobiliaria y ninguna herramienta lo corregía, aunque el procedimiento decía que la segunda verificación lo hacía.
- **Causa raíz:** la corrección dependía de que el escritor leyera la versión dentro de su transacción; la importación por archivo no lo hacía, y la rotación no revisaba las inmobiliarias ya marcadas como rotadas.
- **Corrección:** la importación lee la versión y guarda la ficha en una sola transacción; `--aplicar` busca en las inmobiliarias ya rotadas las fichas con un índice distinto del que les corresponde y las corrige con la fila de la inmobiliaria tomada; `--verificar` las nombra y dice con qué comando se corrigen.
- **Prueba de regresión:** CP-4814, CP-4817.
- **Evidencia rojo/verde:** antes del cambio la verificación seguía en 1 después de volver a aplicar. Ejecutado en local (3 dic).

## DEF-839 — Una fila mal formada de las bajas de comunicaciones dejaba la API sin versión de clave

- **Requisito afectado:** retiro de una versión de la clave maestra (ADR-0021, ADR-0027).
- **Casos que lo detectan:** CP-4815, CP-4818.
- **Severidad:** media.
- **Resultado obtenido:** una dirección como `hmac:9:a@b.co` se contaba como versión 9 en uso; sin esa clave la salud daba 503 `key-missing` en todas las inmobiliarias.
- **Causa raíz:** `KEY_VERSIONS_IN_USE` y la rotación aceptaban cualquier dirección que empezara con `hmac:<n>:` y no el formato completo `hmac:<n>:<32 hexadecimales>`.
- **Corrección:** los tres lugares usan el formato completo (`OPT_OUT_HASH_PATTERN`); las filas mal formadas se ignoran y el informe las cuenta.
- **Prueba de regresión:** CP-4815, CP-4818.
- **Evidencia rojo/verde:** antes del cambio la API quedaba con 503. Ejecutado en local (3 dic).

## DEF-845 — Con la política de contenido en vigor, las páginas prerenderizadas quedaban sin scripts

- **Requisito afectado:** pasar la política de contenido de solo reporte a vigor sin romper la web (DEF-765).
- **Origen:** registro de la web en el demo y en el piloto con la política en modo de reporte (2 a 4 de diciembre).
- **Casos que lo detectan:** CP-4870, CP-4871, CP-4872.
- **Severidad:** alta para el paso a vigor (el ingreso dejaba de funcionar); sin efecto mientras la política solo reporta.
- **Resultado obtenido:** el reporte registró `script-src-elem` en todos los scripts de `/es/auth/login` y `/en/auth/login` (archivos de `_next/static` y scripts en línea) e `img-src` para `images.unsplash.com`. Las páginas de ingreso, registro, recuperación de clave, activación, invitación y del portal se servían prerenderizadas (`x-nextjs-prerender: 1`) sin nonce en ningún script.
- **Causa raíz:** el marco de idioma declaraba `generateStaticParams` y ninguna de esas páginas leía datos del pedido, así que Next las armaba en la compilación, antes de que exista el nonce; la imagen del costado del ingreso apuntaba a Unsplash.
- **Corrección:** el marco de idioma llama a `connection()` y ya no declara `generateStaticParams`, de modo que toda página se arma por pedido con el nonce; la imagen se sirve desde `public/images/acceso.jpg`.
- **Prueba de regresión:** CP-4870 a CP-4872.
- **Evidencia rojo/verde:** con el código anterior las tres pruebas fallan y con el cambio pasan. Ejecutado en local (4 dic), con `next build` y un servidor de producción local con `CSP_MODE=enforce`.

## DEF-846 — El pedido de ticket a WSAA se firmaba sin el TRA adentro

- **Requisito afectado:** emisión de comprobantes ante ARCA (OE-3); sin ticket de acceso no se emite ni se consulta nada.
- **Origen:** primer intento de homologación con un certificado real (7 de diciembre de 2026).
- **Casos que lo detectan:** CP-4910.
- **Severidad:** crítica para la emisión real; sin efecto con el simulador, que no verifica la firma.
- **Resultado obtenido:** WSAA de homologación respondió `cms.sign.invalid` («Firma inválida o algoritmo no soportado») a los tres pedidos.
- **Causa raíz:** `tra-signer.ts` firmaba con `p7.sign({ detached: true })`, que deja el TRA fuera del CMS; WSAA lee el TRA desde adentro del mensaje firmado. La prueba existente solo verificaba que el resultado fuera un PKCS#7 con el certificado.
- **Corrección:** `p7.sign({ detached: false })`.
- **Prueba de regresión:** CP-4910.
- **Evidencia rojo/verde:** con `detached: true` CP-4910 falla y con el cambio pasa (7 dic, local). Con el certificado de homologación, el CMS con el TRA adentro verifica con OpenSSL; el separado no tiene contenido.

## DEF-847 — El error de WSAA se cortaba antes del motivo

- **Requisito afectado:** diagnóstico de la emisión y reutilización del ticket vigente (CP-2533).
- **Origen:** el mismo intento de homologación.
- **Casos que lo detectan:** CP-4912, CP-4913.
- **Severidad:** media: el registro mostraba un 500 sin causa, y el control de «ya posee un TA válido» no podía coincidir nunca con una respuesta real.
- **Resultado obtenido:** el mensaje llevaba los primeros 200 caracteres de la respuesta, que alcanzan solo para el comienzo del sobre SOAP.
- **Causa raíz:** `wsaa.service.ts` cortaba el texto de la respuesta en lugar de extraer el Fault.
- **Corrección:** `describeSoapFault` extrae `faultcode` y `faultstring`; sin Fault, los primeros 500 caracteres.
- **Prueba de regresión:** CP-4912, CP-4913.
- **Evidencia rojo/verde:** las pruebas se escribieron sobre la función nueva; la respuesta real capturada en homologación figura en la evidencia del procedimiento.

## DEF-848 — Las fechas del TRA podían salir tres horas adelantadas

- **Requisito afectado:** pedido de ticket a WSAA.
- **Origen:** revisión del código durante la homologación (7 de diciembre de 2026).
- **Casos que lo detectan:** CP-4911.
- **Severidad:** baja (alrededor de uno de cada mil pedidos), pero el pedido afectado se rechaza por fecha.
- **Resultado obtenido:** con milisegundos en cero, la hora UTC se etiquetaba como `-03:00`, tres horas en el futuro; con otros milisegundos salía en UTC.
- **Causa raíz:** `toISOString().replace('.000Z', '-03:00')` solo reemplaza cuando los milisegundos son cero, y en ese caso no convierte la hora.
- **Corrección:** `toAfipIso` convierte a la hora de Argentina (UTC−3, sin horario de verano) y siempre agrega `-03:00`.
- **Prueba de regresión:** CP-4911.
- **Evidencia rojo/verde:** con la función anterior CP-4911 falla (da `20:00:00-03:00`) y con el cambio pasa.

## DEF-860 — El portal del inquilino mostraba la clave en lugar del estado del reclamo

- **Requisito afectado:** consulta de sus reclamos en el portal.
- **Origen:** recorrido de la demo.
- **Casos que lo detectan:** CP-4950.
- **Severidad:** media.
- **Resultado obtenido:** un reclamo en «Presupuesto aprobado» se veía como `portal.claims.statuses.PresupuestoAprobado`, en español y en inglés; lo mismo «Presupuestado» y «Pendiente de autorización».
- **Causa raíz:** `portal.claims.statuses` y `portal.claims.next` no tenían los tres estados que sumó el circuito de reparaciones, y la clave se arma con el valor del enum, sin que el compilador la controle.
- **Corrección:** textos de los tres estados en los dos idiomas; los demás enums que traducen los portales de inquilino y titular estaban completos y quedan cubiertos por la misma prueba.
- **Prueba de regresión:** CP-4950.

## DEF-861 — Una venta en dólares se publicaba con el signo de pesos

- **Requisito afectado:** precio publicado en el micrositio y mostrado en el panel.
- **Origen:** recorrido de la demo.
- **Casos que lo detectan:** CP-4951, CP-4952.
- **Severidad:** alta: el importe publicado se lee en otra moneda.
- **Resultado obtenido:** el micrositio, el listado y la ficha de propiedades mostraban con «$» un precio cargado en dólares.
- **Causa raíz:** el precio y la moneda se elegían por separado: con una operación sin precio propio se tomaba el precio de la ficha y la moneda de la operación, que nace en pesos.
- **Corrección:** `displayPrice` toma importe y moneda del mismo lugar (la operación con precio, o la ficha).
- **Prueba de regresión:** CP-4951, CP-4952.

## DEF-862 — Error de hidratación en el micrositio

- **Requisito afectado:** carga del micrositio.
- **Origen:** recorrido de la demo.
- **Casos que lo detectan:** CP-4953.
- **Severidad:** baja: React vuelve a dibujar la grilla y deja el error #418 en la consola.
- **Resultado obtenido:** `/en/p/<identificador>` registraba el error #418.
- **Causa raíz:** la grilla formateaba el precio sin idioma: el servidor lo hacía en español y el navegador en el de la pantalla.
- **Corrección:** el idioma de la pantalla se pasa al formato, también en la ficha pública.
- **Prueba de regresión:** CP-4953.

## DEF-863 — La ficha de una persona sin puntaje dejaba un 404 en la consola

- **Requisito afectado:** ficha de persona.
- **Origen:** recorrido de la demo.
- **Casos que lo detectan:** CP-4954, CP-4955.
- **Severidad:** baja.
- **Resultado obtenido:** `GET /api/scoring/persons/:id` respondía 404 para toda persona sin puntuar.
- **Causa raíz:** no tener puntaje, que es el estado inicial, se informaba como error.
- **Corrección:** la consulta responde 200 con `{ score }`, `null` si no hay.
- **Prueba de regresión:** CP-4954, CP-4955.

## DEF-864 — Auditoría sin traducir en la miga y el título de la pestaña

- **Requisito afectado:** navegación en los dos idiomas.
- **Origen:** recorrido de la demo.
- **Casos que lo detectan:** CP-4957.
- **Severidad:** baja.
- **Resultado obtenido:** el encabezado decía «Auditoria», sin tilde y sin traducir en inglés.
- **Causa raíz:** el segmento `auditoria` de la ruta no tenía rótulo y se mostraba el nombre de la dirección; lo mismo `plantillas-de-correo` y `edit`.
- **Corrección:** se agregan los tres rótulos y la prueba recorre las rutas del panel.
- **Prueba de regresión:** CP-4957.

## DEF-865 — Un contrato rescindido seguía con la renovación abierta en Vencimientos

- **Requisito afectado:** seguimiento de vencimientos.
- **Origen:** recorrido de la demo.
- **Casos que lo detectan:** CP-4956.
- **Severidad:** media.
- **Resultado obtenido:** el seguimiento de un contrato rescindido seguía listado como abierto.
- **Causa raíz:** la rescisión cierra los seguimientos desde el 30 de noviembre de 2026, pero los de contratos rescindidos antes quedaron abiertos en la base y el listado no miraba el estado del contrato.
- **Corrección:** el listado deja afuera los seguimientos abiertos de contratos rescindidos, sin migración ni cambios en los datos.
- **Prueba de regresión:** CP-4956.

## DEF-866 — El filtro de precio del micrositio no encontraba las operaciones sin precio propio

- **Requisito afectado:** micrositio público.
- **Origen:** revisión del arreglo de DEF-861.
- **Casos que lo detectan:** CP-4958.
- **Severidad:** baja.
- **Resultado obtenido:** al filtrar por precio desaparecían las propiedades cuya operación toma el precio de la ficha.
- **Causa raíz:** el filtro miraba solo el precio de la operación, y la pantalla muestra el de la ficha cuando la operación no tiene uno.
- **Corrección:** sin precio en la operación, el filtro usa el de la ficha.
- **Prueba de regresión:** CP-4958.
