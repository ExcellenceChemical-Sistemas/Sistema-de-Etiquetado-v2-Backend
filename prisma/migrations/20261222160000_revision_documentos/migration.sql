-- Revisión anual de los documentos vigentes de ISO.
ALTER TABLE "archivos" ADD COLUMN "ultimaRevisionEn" TIMESTAMP(3),
ADD COLUMN "ultimaRevisionPorId" INTEGER,
ADD COLUMN "ultimaRevisionPorNombre" TEXT;

-- Aviso semanal de documentos con la revisión vencida o por vencer.
ALTER TYPE "TipoNotificacion" ADD VALUE 'REVISION_DOCUMENTOS';
