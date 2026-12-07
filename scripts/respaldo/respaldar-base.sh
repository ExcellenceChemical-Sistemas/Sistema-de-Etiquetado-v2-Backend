#!/usr/bin/env bash
# Respaldo diario de la base de Supabase a Backblaze B2 (lo corre .github/workflows/respaldo.yml).
#
# Misma receta que scripts/respaldar-base.ps1 (el respaldo manual en Windows): pg_dump de los
# esquemas public (tablas de la app), auth (usuarios) y storage (registro de archivos), formato
# custom, sin dueños ni permisos. Los archivos en sí van aparte, en respaldar-archivos.sh.
#
# Pasos: pg_dump -> verificación de lectura (pg_restore --list) -> subida a B2 -> rotación.
# Si algo falla, sale con código distinto de 0 y NO rota: nunca se borra una copia vieja
# mientras no haya una nueva buena.
#
# Organización en el bucket:
#   base/diario/   una copia por día, se conservan RESPALDO_DIAS_DIARIO días (7)
#   base/semanal/  la del domingo, se conservan RESPALDO_DIAS_SEMANAL días (35, unas 5)
#   base/mensual/  la del día 1, se conservan RESPALDO_DIAS_MENSUAL días (366, unas 12)
#   registro/      una línea de evidencia por corrida (no se rota)
#
# Variables:
#   RESPALDO_DATABASE_URL  (obligatoria) cadena del Session pooler de Supabase, puerto 5432
#   B2_BUCKET              (obligatoria) bucket de destino
#   remote "b2:"           lo configura rclone por variables RCLONE_CONFIG_B2_* (ver el workflow)
#   PG_BIN                 carpeta de pg_dump/pg_restore (si no, los del PATH)
#   RESPALDO_HOY           solo para pruebas: fecha AAAA-MM-DD a usar en vez de hoy (UTC-5)
set -euo pipefail

# Toda la configuración de rclone llega por variables RCLONE_CONFIG_<REMOTE>_*; sin esto
# avisa en cada comando que no encontró rclone.conf.
export RCLONE_CONFIG="${RCLONE_CONFIG:-/dev/null}"

: "${RESPALDO_DATABASE_URL:?Falta RESPALDO_DATABASE_URL}"
: "${B2_BUCKET:?Falta B2_BUCKET}"
DIAS_DIARIO="${RESPALDO_DIAS_DIARIO:-7}"
DIAS_SEMANAL="${RESPALDO_DIAS_SEMANAL:-35}"
DIAS_MENSUAL="${RESPALDO_DIAS_MENSUAL:-366}"
PG_DUMP="${PG_BIN:+$PG_BIN/}pg_dump"
PG_RESTORE="${PG_BIN:+$PG_BIN/}pg_restore"

# Fechas en hora de Perú (UTC-5, sin horario de verano), no en la del runner (UTC): así la
# copia de las 2am del 1 de mes cuenta como del día 1 y no del último día del mes anterior.
HOY="${RESPALDO_HOY:-$(TZ=America/Lima date +%F)}"
HORA="$(TZ=America/Lima date +%H%M)"
DIA_SEMANA="$(date -d "$HOY" +%u)" # 7 = domingo
DIA_MES="$(date -d "$HOY" +%d)"

DESTINO="b2:$B2_BUCKET"
NOMBRE="respaldo-base-$HOY-$HORA.dump"
TRABAJO="$(mktemp -d)"
trap 'rm -rf "$TRABAJO"' EXIT
COPIA="$TRABAJO/$NOMBRE"

registrar() { echo "[$(TZ=America/Lima date '+%F %T')] $*"; }
fallar() {
  registrar "ERROR: $*"
  exit 1
}

registrar "Versión de pg_dump: $("$PG_DUMP" --version)"
registrar "Volcando la base (public, auth, storage)..."
# Sin -v: el detalle de cada tabla no aporta y los errores igual salen por stderr.
"$PG_DUMP" "$RESPALDO_DATABASE_URL" \
  --schema=public --schema=auth --schema=storage \
  --no-owner --no-privileges -Fc -f "$COPIA" ||
  fallar "pg_dump falló (si dice 'server version mismatch', subir PG_VERSION en el workflow)"

# Una copia que no se puede leer no es una copia.
TAMANO="$(stat -c %s "$COPIA")"
((TAMANO >= 10240)) || fallar "La copia pesa solo $TAMANO bytes; se descarta."
LISTA="$("$PG_RESTORE" --list "$COPIA")" || fallar "pg_restore --list no pudo leer la copia."
TABLAS="$(grep -c 'TABLE DATA' <<<"$LISTA" || true)"
TABLAS_PUBLIC="$(grep -c 'TABLE DATA public ' <<<"$LISTA" || true)"
((TABLAS_PUBLIC > 0)) || fallar "La copia no tiene datos del esquema public; se descarta."
registrar "Copia verificada: $NOMBRE, $((TAMANO / 1024)) KB, $TABLAS tablas ($TABLAS_PUBLIC de public)."

subir() {
  # copyto verifica el hash al subir; además se compara el tamaño de lo que quedó en B2.
  rclone copyto "$COPIA" "$DESTINO/$1/$NOMBRE"
  local remoto
  remoto="$(rclone size --json "$DESTINO/$1/$NOMBRE" | sed -E 's/.*"bytes":([0-9]+).*/\1/')"
  [[ "$remoto" == "$TAMANO" ]] || fallar "En B2 quedó $remoto bytes en $1/$NOMBRE, se esperaban $TAMANO."
  registrar "Subida OK: $1/$NOMBRE"
}

DESTINOS=(diario)
[[ "$DIA_SEMANA" == 7 ]] && DESTINOS+=(semanal)
[[ "$DIA_MES" == 01 ]] && DESTINOS+=(mensual)
for carpeta in "${DESTINOS[@]}"; do subir "base/$carpeta"; done

# Rotación, solo después de una subida buena. --b2-hard-delete: estas copias se borran de
# verdad (si no, B2 las "oculta" y siguen ocupando espacio hasta la regla de ciclo de vida).
rotar() {
  # Las primeras semanas todavía no existen semanal/ ni mensual/: no hay nada que rotar.
  if ! rclone lsf "$DESTINO/$1" >/dev/null 2>&1; then return 0; fi
  registrar "Rotación de $1: se borran las copias de más de $2 días."
  rclone delete "$DESTINO/$1" --min-age "${2}d" --b2-hard-delete
}
rotar base/diario "$DIAS_DIARIO"
rotar base/semanal "$DIAS_SEMANAL"
rotar base/mensual "$DIAS_MENSUAL"

# Evidencia (para la auditoría ISO): una línea por corrida, en el mismo bucket.
LINEA="$HOY $HORA base OK $NOMBRE bytes=$TAMANO tablas=$TABLAS destinos=${DESTINOS[*]}"
echo "$LINEA" | rclone rcat "$DESTINO/registro/$HOY-$HORA-base.txt"

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "### Base de datos"
    echo "- Copia: \`$NOMBRE\` ($((TAMANO / 1024)) KB, $TABLAS tablas)"
    echo "- Guardada en: ${DESTINOS[*]}"
  } >>"$GITHUB_STEP_SUMMARY"
fi
registrar "Respaldo de base terminado."
