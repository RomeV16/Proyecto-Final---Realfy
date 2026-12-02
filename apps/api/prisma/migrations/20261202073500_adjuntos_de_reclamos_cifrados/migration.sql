-- Adjuntos de reclamos en el almacén cifrado (ADR-0024): el adjunto apunta al archivo cifrado de su original y de su
-- miniatura. La dirección anterior pasa a ser opcional: los adjuntos nuevos no la tienen y los viejos la conservan
-- hasta que se migren.
ALTER TABLE "ticket_attachments" ALTER COLUMN "url" DROP NOT NULL;
ALTER TABLE "ticket_attachments" ADD COLUMN "fileId" TEXT;
ALTER TABLE "ticket_attachments" ADD COLUMN "thumbFileId" TEXT;
CREATE UNIQUE INDEX "ticket_attachments_fileId_key" ON "ticket_attachments"("fileId");
CREATE UNIQUE INDEX "ticket_attachments_thumbFileId_key" ON "ticket_attachments"("thumbFileId");
