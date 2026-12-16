-- Lotes con fecha de muestreo en vez de fabricación y sin vencimiento (ej. agua destilada).
ALTER TABLE "lotes" ADD COLUMN "fechaEsMuestreo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "lotes" ADD COLUMN "sinVencimiento" BOOLEAN NOT NULL DEFAULT false;
