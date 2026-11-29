-- Testigo de la clave maestra de datos (ADR-0021): una fila por versión, con un valor
-- conocido cifrado con esa versión. Tabla nueva y vacía: el código anterior no la usa,
-- así que la migración es compatible con él aunque corra antes del chequeo de salud.
-- CreateTable
CREATE TABLE "encryption_key_checks" (
    "version" INTEGER NOT NULL,
    "canary" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "encryption_key_checks_pkey" PRIMARY KEY ("version")
);
