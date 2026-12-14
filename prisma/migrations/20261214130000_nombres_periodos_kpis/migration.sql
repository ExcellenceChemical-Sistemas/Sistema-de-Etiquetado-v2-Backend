-- Nombres definitivos de los períodos trimestrales y semestrales de KPIs (antes
-- eran provisorios). Solo renombra: los archivos guardan carpetaId, no el nombre,
-- así que nada se mueve en Storage. Sin efecto si no hay carpetas con esos nombres.
UPDATE "carpetas"
SET "nombre" = CASE "nombre"
  WHEN '1er Trimestre' THEN '1.TRIMESTRE (ENE-MAR)'
  WHEN '2do Trimestre' THEN '2.TRIMESTRE (ABR-JUN)'
  WHEN '3er Trimestre' THEN '3.TRIMESTRE (JUL-SEP)'
  WHEN '4to Trimestre' THEN '4.TRIMESTRE (OCT-DIC)'
  WHEN '1er Semestre' THEN '1.SEMESTRE (ENE-JUN)'
  WHEN '2do Semestre' THEN '2.SEMESTRE (JUL-DIC)'
END
WHERE "modulo" = 'KPIS'
  AND "nombre" IN ('1er Trimestre', '2do Trimestre', '3er Trimestre', '4to Trimestre', '1er Semestre', '2do Semestre');
