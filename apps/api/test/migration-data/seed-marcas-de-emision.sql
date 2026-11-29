-- Tercera semilla: marcas de emisión sobre cobros, una de cada resultado, para ensayar su retiro. La tabla existe hasta la
-- migración que la retira, así que el ensayo aplica las migraciones hasta esta ancla y recién ahí carga estos datos.
-- esquema: 20261129150207_anulacion_de_cobros

BEGIN;
INSERT INTO "payment_invoicing_claims"
  ("id", "tenantId", "paymentId", "startedAt", "authorizedAt", "cae", "cbteTipo", "puntoDeVenta", "numero", "caeRequestedAt", "issuerId", "draft", "outcome") VALUES
  -- Autorizada y sin guardar: pasa a «sin guardar» con su número y su CAE.
  ('m-autorizada', 'tenant-a', 'pay-1', now() - interval '3 hours', now() - interval '3 hours', 'CAE-H-1', 11, 1, 5, now() - interval '3 hours', 'iss-a', '{"impTotal": "100000.00"}', NULL),
  -- Con el CAE pedido y sin respuesta: pasa a «en curso» sin número (lo conserva en payload.legacy) para no frenar la serie.
  ('m-pedida', 'tenant-a', 'pay-1', now() - interval '2 hours', NULL, NULL, 11, 1, 6, now() - interval '2 hours', 'iss-a', '{"impTotal": "100000.00"}', NULL),
  -- Con el CAE del simulador: el ambiente es simulado aunque la inmobiliaria tenga un certificado de homologación.
  ('m-simulador', 'tenant-a', 'pay-2', now() - interval '3 hours', now() - interval '3 hours', '12345678901234', 11, 1, 7, now() - interval '3 hours', 'iss-a', '{"impTotal": "50000.00"}', NULL),
  -- Nunca pidió el CAE: no se migra y queda descartada en la auditoría, con su motivo.
  ('m-sin-pedir', 'tenant-a', 'pay-2', now() - interval '1 hour', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  -- Su número choca con el de la autorizada: el intento se crea igual, sin número, y queda anotado.
  ('m-choque', 'tenant-a', 'pay-2', now() - interval '2 hours', now() - interval '2 hours', 'CAE-H-2', 11, 1, 5, now() - interval '2 hours', 'iss-a', '{"impTotal": "50000.00"}', NULL),
  -- Ya resueltas: no se migran.
  ('m-rechazada', 'tenant-a', 'pay-1', now() - interval '4 hours', NULL, NULL, 11, 1, 8, now() - interval '4 hours', 'iss-a', NULL, 'Rechazado'),
  ('m-no-emitida', 'tenant-a', 'pay-1', now() - interval '4 hours', NULL, NULL, 11, 1, 9, now() - interval '4 hours', 'iss-a', NULL, 'NoEmitido'),
  ('m-anulada', 'tenant-a', 'pay-2', now() - interval '4 hours', NULL, NULL, 11, 1, 10, now() - interval '4 hours', 'iss-a', NULL, 'CobroAnulado');
COMMIT;
