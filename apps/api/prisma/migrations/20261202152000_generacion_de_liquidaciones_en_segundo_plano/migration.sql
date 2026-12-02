-- Generación de las liquidaciones del mes en segundo plano (DEF-725, residual).
--
-- Cada pedido de generar el mes deja una fila con su progreso y su resultado; la tabla es nueva y no toca datos
-- existentes. Una sola generación activa (Pendiente o EnCurso) por inmobiliaria y mes: lo garantiza el servicio con
-- un bloqueo en la misma transacción que la crea.

-- CreateEnum
CREATE TYPE "LiquidacionGenerationStatus" AS ENUM ('Pendiente', 'EnCurso', 'Terminada', 'Fallida');

-- CreateTable
CREATE TABLE "liquidacion_generation_jobs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "status" "LiquidacionGenerationStatus" NOT NULL DEFAULT 'Pendiente',
    "total" INTEGER,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "requestedBy" TEXT,
    "result" JSONB,
    "error" TEXT,
    "heartbeatAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "liquidacion_generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "liquidacion_generation_jobs_tenantId_year_month_status_idx" ON "liquidacion_generation_jobs"("tenantId", "year", "month", "status");

-- CreateIndex
CREATE INDEX "liquidacion_generation_jobs_status_heartbeatAt_idx" ON "liquidacion_generation_jobs"("status", "heartbeatAt");
