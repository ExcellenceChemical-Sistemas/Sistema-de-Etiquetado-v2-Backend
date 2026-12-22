-- Registro de actividad de documentos de KPIs/ISO: quién subió, abrió, descargó,
-- eliminó o pasó a Obsoleto cada documento, y cuándo.
CREATE TABLE "registro_actividad_documentos" (
    "id" SERIAL NOT NULL,
    "accion" TEXT NOT NULL,
    "archivoId" INTEGER,
    "archivoNombre" TEXT NOT NULL,
    "tipoArchivo" TEXT,
    "modulo" TEXT NOT NULL,
    "carpetaId" INTEGER,
    "carpetaRuta" TEXT NOT NULL,
    "usuarioId" INTEGER,
    "usuarioNombre" TEXT NOT NULL,
    "detalle" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registro_actividad_documentos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "registro_actividad_documentos_createdAt_idx" ON "registro_actividad_documentos"("createdAt");
CREATE INDEX "registro_actividad_documentos_archivoId_idx" ON "registro_actividad_documentos"("archivoId");
CREATE INDEX "registro_actividad_documentos_usuarioId_idx" ON "registro_actividad_documentos"("usuarioId");

-- Como todas las tablas: Supabase expone `public` por HTTP con la anon key.
ALTER TABLE "registro_actividad_documentos" ENABLE ROW LEVEL SECURITY;
