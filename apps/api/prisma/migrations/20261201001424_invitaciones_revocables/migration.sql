-- Invitaciones del equipo revocables: un Admin puede revocar una invitación pendiente. La columna nace vacía en todas
-- las invitaciones existentes (ninguna estaba revocada).

-- AlterTable
ALTER TABLE "user_invitations" ADD COLUMN     "revokedAt" TIMESTAMP(3);
