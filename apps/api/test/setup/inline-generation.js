// Las pruebas de integración generan las liquidaciones dentro del pedido (como antes de la generación en segundo
// plano) para poder leer el resultado en la misma respuesta. La prueba de la generación en segundo plano lo apaga.
process.env.GENERATION_JOBS_INLINE = '1';
