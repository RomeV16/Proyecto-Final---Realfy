# Verificación en homologación de ARCA

Estado: **parcial**. El 7 de diciembre de 2026 ARCA autorizó en homologación una factura C a consumidor final y la
nota de crédito C que la anula. No se probaron las clases A y B, ni la moneda extranjera, ni la emisión por cuenta
del locador con emisor delegado, y los criterios fiscales siguen sin la confirmación de un contador. La emisión real
continúa bloqueada: `ARCA_PRODUCTION_ENABLED` queda vacío (ver `docs/despliegue.md`). El resto del código y de las
pruebas se escribió contra el manual del desarrollador de WSFEv1 (RG 4291, versión 4.0) y contra respuestas armadas a
mano.

## Qué se hizo el 7 de diciembre de 2026

Con un certificado de homologación de un CUIT de un integrante del equipo, servicio `wsfe` autorizado en WSASS, y la
API local sin `ARCA_MOCK` ni `ARCA_PRODUCTION_ENABLED`. Todas las llamadas fueron a homologación.

1. **Primer intento.** WSAA rechazó el pedido de ticket con `cms.sign.invalid` porque el TRA se firmaba como firma
   separada (DEF-846). El mismo intento mostró que el error de WSAA se cortaba antes del motivo (DEF-847) y una falla
   latente en las fechas del TRA (DEF-848). No se emitió nada.
2. **Segundo intento, con los tres defectos corregidos.** WSAA otorgó el ticket; el emisor propio (monotributista)
   emitió la factura C 00001-00000001 por $ 1.000 como concepto de servicios y su nota de crédito C, las dos con
   resultado `A` y CAE, sin observaciones. `FECompConsultar` devolvió ambas y respondió 602 para un número
   inexistente; la numeración local coincidió con la de ARCA.

El simulador (`ARCA_MOCK=1`) no valida la firma, por eso ninguna prueba automatizada había detectado DEF-846.

## Cómo se hace lo que falta

Con un certificado de homologación cargado en un ambiente de desarrollo (sin `ARCA_MOCK`), un emisor y un punto de
venta de homologación. Cada punto se anota con fecha, quién lo hizo y la respuesta cruda de ARCA (sin certificados ni
claves). Si un punto no se comporta como el código supone, se corrige el código o la tabla y se agrega la prueba con la
respuesta capturada. Las respuestas del 7/12 todavía no se incorporaron como casos de las pruebas.

| # | Qué se comprueba | Cómo | Qué está en juego | Resultado |
|---|---|---|---|---|
| 1 | Orden de los elementos de la respuesta de `FECompConsultar` (`FchVto` y `FchVtoPago`), código 602 para un número inexistente y formato de `FchVto` | Consultar un comprobante de servicios autorizado y un número inexistente; guardar las respuestas como casos de `wsfev1-client.respuestas.spec.ts` | La recuperación de un comprobante de servicios y la liberación de números | **Probado** (7/12): orden de los elementos, `FchVto` en `AAAAMMDD` y 602 como único error para un número inexistente. No se probó con un receptor con DNI ni un 602 junto a otros errores |
| 2 | Que el servicio valide la secuencia del XML y acepte `CbteAsoc` con `Cuit` y `CbteFch` | Emitir una nota de crédito sobre una factura de homologación | Orden del XML y notas de crédito | **Probado** (7/12): la nota de crédito con `CbtesAsoc` (`Tipo`, `PtoVta`, `Nro`, `Cuit`, `CbteFch`) fue autorizada y `FECompConsultar` la devuelve igual |
| 3 | Cómo responde WSAA a un pedido de ticket con uno todavía válido | Pedir dos tickets seguidos con el mismo certificado desde dos procesos | El ticket guardado y reutilizado (si WSAA responde «ya posee un TA válido», el ticket guardado es indispensable) | **Parcial**: un segundo proceso reutilizó el ticket guardado sin llamar a WSAA; no se observó qué responde WSAA a un segundo pedido con un ticket vigente |
| 4 | Si un pedido con tiempo de espera vencido se sigue procesando y cuánto tarda en verse en `FECompConsultar` | Cortar la conexión justo después de enviar una emisión y consultar cada minuto | El margen de 5 minutos (`ARCA_RECONCILE_MARGIN_MS`) | No probado |
| 5 | La tabla de letras (`ClaseCmp`) y la tolerancia real de IVA por alícuota | Emitir una factura de cada tipo con cada condición del emisor y del receptor; probar importes con diferencias de un centavo | `voucher-types.ts` (filas marcadas «a verificar en homologación») y `ivaAmountMatches` | **Parcial**: solo factura y nota de crédito C de un monotributista a consumidor final. Faltan A, B y la tolerancia de IVA |
| 6 | Duplicados y bases negativas en `Iva`; 3 decimales | Enviar cada caso y anotar el rechazo | El esquema compartido rechaza lo que ARCA rechazaría | No probado (la clase C no lleva `Iva`) |
| 7 | `CanMisMonExt` con `S` y con `N`, y el rango aceptado de `MonCotiz` | Emitir en dólares con cada valor | Facturas en moneda extranjera | No probado (solo pesos) |
| 8 | `FchVtoPago` en notas de crédito de servicios | Emitir una nota de crédito sobre una factura de servicios con y sin la fecha | Notas de crédito de servicios | **Parcial**: la nota de crédito de servicios con `FchVtoPago` fue aceptada; falta probarla sin la fecha |
| 9 | Qué devuelve ARCA ante errores 500 y 501 y ante un SOAP Fault | Provocarlos con un pedido mal armado | Hoy se toman como «resultado desconocido» | **Parcial**: se vio un SOAP Fault de WSAA (HTTP 500, firma inválida) y errores de negocio de WSFEv1 con HTTP 200; falta un 500 o 501 de WSFEv1 |
| 10 | El tope de identificación del consumidor final | Emitir una factura B a consumidor final con importes crecientes | Validación del receptor | No probado (la factura fue de $ 1.000) |
| 11 | Que un certificado de homologación no sirva en producción | Intentar usar el certificado de homologación contra el servicio de producción | El cambio de ambiente solo cambia una marca en el sistema: hay que saber qué pasa si se equivoca | No probado (no se llamó a producción) |
| 12 | La leyenda del régimen de transparencia fiscal al consumidor (Ley 27.743 y su reglamentación de ARCA, RG 5614) en la factura B a consumidor final: el texto habitual («Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)» y «IVA contenido: $ X») | **Confirmar con un contador** el texto exacto, **si la leyenda debe incluir además «otros impuestos nacionales indirectos»** (hoy solo lleva el IVA contenido) y a qué comprobantes aplica | El PDF de la factura B (`fiscal-pdf.service.ts`) | No probado: falta la consulta al contador |

Puntos agregados por la tercera revisión (se verifican dentro de los de arriba; salvo lo que la tabla marca como probado, siguen pendientes):
- (1) además del orden de los elementos, cómo viene `DocNro` con un DNI o un consumidor final y el formato de `ImpTotal`: un falso «no coincide» liberaría un comprobante propio y la sincronización lo registraría como externo.
- (2) que el 602 sea la única respuesta para un número inexistente y si puede venir junto con otros errores (el código ya lo trata como «desconocido»).
- (3) si el 10016 también cubre una fecha anterior a la del último comprobante autorizado (el sistema ya valida esa fecha antes de reservar); en qué casos ARCA devuelve 500 o 501 y si pudo haber autorizado igual.
- (4) cómo responde WSAA con un ticket todavía vigente: dentro del margen de renovación de 15 minutos y con dos instancias que renuevan a la vez.
- (5) la tabla de letras con `ClaseCmp` A, B y C y el mapeo de los códigos 7, 8, 9, 10 y 15.
- (6) la tolerancia de IVA por alícuota en notas de un centavo (por ejemplo base 0,02 con IVA 0,01), `CanMisMonExt` y el rango de `MonCotiz`.
- (7) `FchVtoPago` en notas de crédito de servicios y el tope de identificación del consumidor final.

## Limitaciones conocidas que mostró la corrida

Siguen presentes en el código:

- **Sincronizar puntos de venta falla si ARCA no tiene ninguno.** `FEParamGetPtosVenta` responde 602 («Sin
  Resultados») y la API lo convierte en un 500 genérico en lugar de una lista vacía o un mensaje claro. Se puede seguir
  con el alta manual del punto de venta.
- **El PDF no muestra la descripción cargada.** Sin renglones, el detalle sale como «Servicios de alquiler»: la
  descripción viaja en el pedido pero el comprobante no la guarda.
- **El PDF de la nota de crédito no menciona el comprobante asociado.** La asociación está bien en la base y en ARCA.
  Falta confirmar con el contador si es obligatorio imprimirla.
- **Aviso de delegación en un emisor propio.** La previsualización advierte que la delegación está pendiente aunque el
  emisor sea la propia inmobiliaria, que no la necesita.

Al completar los doce puntos: anotar los resultados acá, actualizar `docs/calidad/07-integracion-externa.md` y recién
entonces pedir la aprobación escrita para encender `ARCA_PRODUCTION_ENABLED` en cada ambiente.
