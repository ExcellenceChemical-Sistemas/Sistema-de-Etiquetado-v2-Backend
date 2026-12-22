-- Confirmación de lectura de los documentos vigentes de ISO: quién lo leyó y cuándo.
CREATE TABLE "confirmaciones_lectura" (
    "id" SERIAL NOT NULL,
    "archivoId" INTEGER NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "usuarioNombre" TEXT NOT NULL,
    "leidoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "confirmaciones_lectura_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "confirmaciones_lectura_usuarioId_idx" ON "confirmaciones_lectura"("usuarioId");
CREATE UNIQUE INDEX "confirmaciones_lectura_archivoId_usuarioId_key" ON "confirmaciones_lectura"("archivoId", "usuarioId");

ALTER TABLE "confirmaciones_lectura" ADD CONSTRAINT "confirmaciones_lectura_archivoId_fkey" FOREIGN KEY ("archivoId") REFERENCES "archivos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Como todas las tablas: Supabase expone `public` por HTTP con la anon key.
ALTER TABLE "confirmaciones_lectura" ENABLE ROW LEVEL SECURITY;

-- Aviso semanal a cada persona con documentos pendientes de leer.
ALTER TYPE "TipoNotificacion" ADD VALUE 'LECTURA_PENDIENTE';
