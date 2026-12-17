-- Pasar documentos de ISO a Obsoleto: motivo, quién y cuándo.
CREATE TYPE "MotivoObsoleto" AS ENUM ('NUEVA_VERSION', 'ELIMINADO', 'FUSIONADO', 'CAMBIO_CODIGO', 'OTRO');

ALTER TABLE "archivos" ADD COLUMN "obsoletoEn" TIMESTAMP(3);
ALTER TABLE "archivos" ADD COLUMN "motivoObsoleto" "MotivoObsoleto";
ALTER TABLE "archivos" ADD COLUMN "detalleObsoleto" TEXT;
ALTER TABLE "archivos" ADD COLUMN "obsoletoPorId" INTEGER;
ALTER TABLE "archivos" ADD COLUMN "obsoletoPorNombre" TEXT;
