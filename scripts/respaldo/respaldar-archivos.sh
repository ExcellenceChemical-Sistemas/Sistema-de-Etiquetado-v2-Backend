#!/usr/bin/env bash
# Respaldo diario de los buckets de Supabase Storage a Backblaze B2 (lo corre
# .github/workflows/respaldo.yml).
#
# rclone sync deja en B2 una copia espejo de cada bucket en archivos/<bucket>/. Lo que se borra
# o reemplaza en Supabase NO se pierde en B2: el bucket de B2 guarda las versiones anteriores
# (regla de ciclo de vida "Keep prior versions", ver docs/respaldo-b2.md). Así un borrado por
# error se puede recuperar aunque la sincronización ya haya corrido.
#
# Variables:
#   B2_BUCKET            (obligatoria) bucket de destino
#   RESPALDO_BUCKETS     buckets a copiar, separados por espacio (documentos-gestion coas)
#   RESPALDO_MAX_BORRADOS  tope de archivos que una corrida puede borrar del espejo (200)
#   remotes "supabase:" y "b2:"  los configura rclone por variables RCLONE_CONFIG_* (workflow)
#   RESPALDO_HOY         solo para pruebas
set -euo pipefail

# Toda la configuración de rclone llega por variables RCLONE_CONFIG_<REMOTE>_*; sin esto
# avisa en cada comando que no encontró rclone.conf.
export RCLONE_CONFIG="${RCLONE_CONFIG:-/dev/null}"

: "${B2_BUCKET:?Falta B2_BUCKET}"
BUCKETS="${RESPALDO_BUCKETS:-documentos-gestion coas}"
MAX_BORRADOS="${RESPALDO_MAX_BORRADOS:-200}"
HOY="${RESPALDO_HOY:-$(TZ=America/Lima date +%F)}"
HORA="$(TZ=America/Lima date +%H%M)"
DESTINO="b2:$B2_BUCKET"

registrar() { echo "[$(TZ=America/Lima date '+%F %T')] $*"; }
fallar() {
  registrar "ERROR: $*"
  exit 1
}

# Cantidad de archivos y bytes de un remote, en una sola línea "N B".
contar() {
  rclone size --json "$1" 2>/dev/null |
    sed -E 's/.*"count":([0-9]+).*"bytes":([0-9]+).*/\1 \2/' || echo "0 0"
}

RESUMEN=()
for bucket in $BUCKETS; do
  origen="supabase:$bucket"
  espejo="$DESTINO/archivos/$bucket"

  # Seguro contra credenciales o bucket equivocado: un origen vacío con un espejo lleno
  # haría que sync borre todo el espejo. Mejor fallar y que alguien lo mire.
  read -r n_origen bytes_origen <<<"$(contar "$origen")"
  read -r n_espejo _ <<<"$(contar "$espejo")"
  if ((n_origen == 0 && n_espejo > 0)); then
    fallar "$bucket aparece vacío en Supabase pero el espejo tiene $n_espejo archivos; no se sincroniza."
  fi

  registrar "Sincronizando $bucket ($n_origen archivos, $((bytes_origen / 1024 / 1024)) MB)..."
  # --max-delete: segundo seguro, por si el origen devuelve una lista incompleta.
  rclone sync "$origen" "$espejo" --max-delete "$MAX_BORRADOS" --stats-one-line --stats 0 ||
    fallar "rclone sync falló para $bucket."

  read -r n_final bytes_final <<<"$(contar "$espejo")"
  ((n_final == n_origen)) ||
    fallar "$bucket: el espejo quedó con $n_final archivos y el origen tiene $n_origen."
  registrar "OK $bucket: $n_final archivos, $((bytes_final / 1024 / 1024)) MB en B2."
  RESUMEN+=("$bucket=$n_final archivos/$bytes_final bytes")
done

echo "$HOY $HORA archivos OK ${RESUMEN[*]}" | rclone rcat "$DESTINO/registro/$HOY-$HORA-archivos.txt"

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "### Archivos"
    for linea in "${RESUMEN[@]}"; do echo "- $linea"; done
  } >>"$GITHUB_STEP_SUMMARY"
fi
registrar "Respaldo de archivos terminado."
