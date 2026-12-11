#!/usr/bin/env bash
# Copia organizada de los documentos de KPIs/ISO en Backblaze B2 (lo corre
# .github/workflows/respaldo.yml, después de respaldar-archivos.sh).
#
# El espejo de respaldar-archivos.sh (archivos/documentos-gestion/) guarda las rutas técnicas de
# Storage (iso/carpeta-191/1765...-uuid-Manual.pdf): sirve para restaurar el sistema tal cual, pero
# una persona no sabe qué es "carpeta-191". Esta copia pone cada documento con la estructura de
# carpetas que se ve en el sistema y su nombre original:
#
#   documentos-organizados/ISO-SGC-2026/Manual de calidad.pdf
#   documentos-organizados/ISO-SGC-2026/Obsoleto/...
#   documentos-organizados/2026/INDICADORES/1. INDICADOR-COMERCIAL-MENSUAL/1.ENERO/RI/...
#
# Las rutas salen de la base (tablas carpetas y archivos). Copia dentro de B2 desde el espejo
# (copia del lado del servidor: no baja ni sube nada por el runner) y solo lo que cambió; lo que
# ya no existe o cambió de carpeta o de nombre se borra de acá, y B2 guarda la versión anterior
# 90 días (misma regla del bucket que el espejo).
#
# Variables:
#   RESPALDO_DATABASE_URL  (obligatoria) cadena del Session pooler de Supabase
#   B2_BUCKET              (obligatoria) bucket de destino
#   RESPALDO_MAX_BORRADOS  tope de archivos que una corrida puede borrar (200)
#   PG_BIN                 carpeta de psql (si no, el del PATH)
#   remote "b2:"           lo configura rclone por variables RCLONE_CONFIG_B2_* (ver el workflow)
#   RESPALDO_HOY           solo para pruebas
set -euo pipefail

export RCLONE_CONFIG="${RCLONE_CONFIG:-/dev/null}"

: "${RESPALDO_DATABASE_URL:?Falta RESPALDO_DATABASE_URL}"
: "${B2_BUCKET:?Falta B2_BUCKET}"
MAX_BORRADOS="${RESPALDO_MAX_BORRADOS:-200}"
PSQL="${PG_BIN:+$PG_BIN/}psql"
HOY="${RESPALDO_HOY:-$(TZ=America/Lima date +%F)}"
HORA="$(TZ=America/Lima date +%H%M)"
DESTINO="b2:$B2_BUCKET"
ESPEJO="$DESTINO/archivos/documentos-gestion"
ORGANIZADO="$DESTINO/documentos-organizados"
AQUI="$(cd "$(dirname "$0")" && pwd)"
TRABAJO="$(mktemp -d)"
trap 'rm -rf "$TRABAJO"' EXIT

registrar() { echo "[$(TZ=America/Lima date '+%F %T')] $*"; }
fallar() {
  registrar "ERROR: $*"
  exit 1
}

# Ruta completa de cada carpeta como lista de nombres (desde la raíz del año), en JSON: así un
# nombre con "/" o con tabulaciones no rompe nada; el saneo de nombres lo hace el planificador.
registrar "Leyendo de la base la carpeta de cada documento..."
"$PSQL" "$RESPALDO_DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 >"$TRABAJO/archivos.json" <<'SQL' ||
WITH RECURSIVE ruta AS (
  SELECT id, ARRAY[nombre] AS segmentos FROM carpetas WHERE "carpetaPadreId" IS NULL
  UNION ALL
  SELECT c.id, r.segmentos || c.nombre FROM carpetas c JOIN ruta r ON c."carpetaPadreId" = r.id
)
SELECT coalesce(json_agg(json_build_object(
  'id', a.id, 'storagePath', a."storagePath", 'carpeta', r.segmentos, 'nombre', a.nombre
) ORDER BY a.id), '[]')
FROM archivos a JOIN ruta r ON r.id = a."carpetaId";
SQL
  fallar "No se pudo leer la lista de documentos de la base."

rclone lsjson -R --files-only --hash --hash-type sha1 "$ESPEJO" >"$TRABAJO/espejo.json" ||
  fallar "No se pudo listar el espejo $ESPEJO."
# La primera vez la carpeta no existe todavía: eso es una copia vacía, no un error.
rclone lsjson -R --files-only --hash --hash-type sha1 "$ORGANIZADO" >"$TRABAJO/organizado.json" 2>/dev/null ||
  echo "[]" >"$TRABAJO/organizado.json"

CUENTAS="$(python3 "$AQUI/plan_organizado.py" "$TRABAJO/archivos.json" "$TRABAJO/espejo.json" \
  "$TRABAJO/organizado.json" "$TRABAJO/plan.tsv" "$MAX_BORRADOS")" ||
  fallar "No se pudo armar el plan de la copia organizada."
registrar "Plan: $CUENTAS"

# Copia del lado del servidor (mismo remote): B2 duplica el archivo sin pasar por el runner.
copiados=0
borrados=0
while IFS=$'\t' read -r accion uno dos; do
  case "$accion" in
  COPIAR)
    rclone copyto "$ESPEJO/$uno" "$ORGANIZADO/$dos" || fallar "No se pudo copiar $dos."
    copiados=$((copiados + 1))
    ;;
  BORRAR)
    # Sin --b2-hard-delete: B2 lo oculta y guarda la versión anterior según la regla del bucket.
    rclone deletefile "$ORGANIZADO/$uno" || fallar "No se pudo borrar $uno."
    borrados=$((borrados + 1))
    ;;
  esac
done <"$TRABAJO/plan.tsv"

FALTAN="$(sed -E 's/.*faltan=([0-9]+).*/\1/' <<<"$CUENTAS")"
REGISTRADOS="$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$TRABAJO/archivos.json")"
TOTAL=$((REGISTRADOS - FALTAN)) # los que quedaron en la copia organizada
if ((FALTAN > 0)); then
  # Un documento registrado en la base cuyo archivo no está en Storage: no frena el respaldo
  # (los demás se copian igual), pero queda a la vista en el resumen para revisarlo.
  echo "::warning::$FALTAN documento(s) de la base no están en Storage; ver el log de este paso."
fi

echo "$HOY $HORA organizado OK documentos=$TOTAL copiados=$copiados borrados=$borrados faltan=$FALTAN" |
  rclone rcat "$DESTINO/registro/$HOY-$HORA-organizado.txt"

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "### Copia organizada (KPIs/ISO)"
    echo "- En \`documentos-organizados/\`: $TOTAL documentos con su carpeta y nombre del sistema"
    echo "- Esta corrida: $copiados copiados, $borrados quitados (B2 guarda la versión anterior 90 días)"
    ((FALTAN == 0)) || echo "- **Atención:** $FALTAN documento(s) de la base no están en Storage"
  } >>"$GITHUB_STEP_SUMMARY"
fi
registrar "Copia organizada terminada: $TOTAL documentos, $copiados copiados, $borrados quitados."
