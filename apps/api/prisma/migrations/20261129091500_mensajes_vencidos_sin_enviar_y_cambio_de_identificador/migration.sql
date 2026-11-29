-- Estado final de los mensajes que vencieron sin enviarse y fecha del último cambio de identificador.
--
-- Un mensaje retenido por el envío apagado que supera la antigüedad máxima al encender el envío no sale nunca solo:
-- pasa a «Expired». Y la inmobiliaria guarda cuándo cambió su identificador de micrositio, para limitar los cambios
-- a uno cada 24 horas.

-- AlterEnum
ALTER TYPE "MessageStatus" ADD VALUE 'Expired';

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "slugChangedAt" TIMESTAMP(3);
