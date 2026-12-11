#!/usr/bin/env python3
"""Arma el plan de la copia organizada de los documentos de KPIs/ISO (respaldar-organizado.sh).

En Storage los documentos viven con rutas técnicas (iso/carpeta-191/<timestamp>-<uuid>-nombre.pdf);
la copia organizada los pone con la misma estructura de carpetas que se ve en el sistema
(ISO-SGC-2026/Manual de calidad.pdf). Este script no toca nada: compara lo que debería haber con
lo que ya hay y escribe qué copiar y qué borrar. Lo ejecuta el .sh con rclone.

Uso: plan_organizado.py ARCHIVOS_JSON ESPEJO_JSON ORGANIZADO_JSON PLAN_SALIDA MAX_BORRADOS
  ARCHIVOS_JSON    lista de la base: [{id, storagePath, carpeta: [segmentos], nombre}]
  ESPEJO_JSON      rclone lsjson -R --files-only --hash del espejo del bucket documentos-gestion
  ORGANIZADO_JSON  rclone lsjson -R --files-only --hash de la copia organizada (puede estar vacía)
  PLAN_SALIDA      se escriben líneas "COPIAR<TAB>origen<TAB>destino" y "BORRAR<TAB>destino"
Imprime una línea "copiar=N borrar=N iguales=N faltan=N"; los archivos de la base que no están
en el espejo se listan en stderr (no se pueden copiar, pero no frenan al resto).
"""
import json
import os
import re
import sys
import unicodedata

# Caracteres que Windows no acepta en un nombre: la copia tiene que poder bajarse a una PC.
PROHIBIDOS = re.compile(r'[\\/:*?"<>|\x00-\x1f\x7f]')


def sanear(segmento: str) -> str:
    limpio = PROHIBIDOS.sub("_", unicodedata.normalize("NFC", segmento)).strip()
    # Windows tampoco acepta un nombre que termine en punto o espacio.
    limpio = limpio.rstrip(". ")
    return limpio or "_"


def con_sufijo(nombre: str, archivo_id: int) -> str:
    base, ext = os.path.splitext(nombre)
    return f"{base} (id {archivo_id}){ext}"


def rutas_deseadas(archivos: list) -> dict:
    """destino -> registro de la base. Dos archivos con el mismo nombre en la misma carpeta
    (se permite subirlos) no se pisan: desde el segundo, por id, llevan " (id N)"."""
    deseado = {}
    usadas = set()  # en minúsculas: en Windows Manual.pdf y manual.pdf son el mismo archivo
    for a in sorted(archivos, key=lambda a: a["id"]):
        carpeta = "/".join(sanear(s) for s in a["carpeta"])
        nombre = sanear(a["nombre"])
        destino = f"{carpeta}/{nombre}"
        if destino.lower() in usadas:
            destino = f"{carpeta}/{con_sufijo(nombre, a['id'])}"
        usadas.add(destino.lower())
        deseado[destino] = a
    return deseado


def iguales(origen: dict, copia: dict) -> bool:
    if origen.get("Size") != copia.get("Size"):
        return False
    h1 = (origen.get("Hashes") or {}).get("sha1")
    h2 = (copia.get("Hashes") or {}).get("sha1")
    if h1 and h2:
        return h1 == h2
    return origen.get("ModTime") == copia.get("ModTime")


def armar_plan(archivos: list, espejo: list, organizado: list, max_borrados: int):
    por_ruta_espejo = {e["Path"]: e for e in espejo}
    por_ruta_org = {e["Path"]: e for e in organizado}
    deseado = rutas_deseadas(archivos)

    if not deseado and por_ruta_org:
        # Misma lógica que el espejo: una lista vacía de la base con una copia llena huele a
        # error de conexión o de consulta, no a que se borró todo. Mejor fallar y mirarlo.
        raise SystemExit(
            f"La base no devolvió documentos pero la copia organizada tiene {len(por_ruta_org)}; no se toca."
        )

    copiar, faltan, n_iguales = [], [], 0
    for destino, a in deseado.items():
        origen = por_ruta_espejo.get(a["storagePath"])
        if origen is None:
            faltan.append(f"id {a['id']}: {a['storagePath']} ({destino})")
            continue
        actual = por_ruta_org.get(destino)
        if actual is not None and iguales(origen, actual):
            n_iguales += 1
        else:
            copiar.append((a["storagePath"], destino))

    # Un archivo que falta en el espejo no se borra de la copia organizada: si ya estaba, es la
    # única copia legible que queda y conviene conservarla hasta que alguien lo revise.
    conservar = {d for d, a in deseado.items() if a["storagePath"] not in por_ruta_espejo}
    borrar = sorted(p for p in por_ruta_org if p not in deseado and p not in conservar)
    if len(borrar) > max_borrados:
        raise SystemExit(
            f"La copia organizada borraría {len(borrar)} archivos (tope {max_borrados}); no se toca."
        )
    return copiar, borrar, n_iguales, faltan


def leer_json(ruta: str) -> list:
    with open(ruta, encoding="utf-8") as f:
        texto = f.read().strip()
    return json.loads(texto) if texto else []


def main(argv: list) -> None:
    if len(argv) != 6:
        raise SystemExit(__doc__)
    archivos, espejo, organizado = (leer_json(r) for r in argv[1:4])
    copiar, borrar, n_iguales, faltan = armar_plan(archivos, espejo, organizado, int(argv[5]))
    with open(argv[4], "w", encoding="utf-8") as plan:
        for origen, destino in copiar:
            plan.write(f"COPIAR\t{origen}\t{destino}\n")
        for destino in borrar:
            plan.write(f"BORRAR\t{destino}\n")
    for f in faltan:
        print(f"Falta en el espejo: {f}", file=sys.stderr)
    print(f"copiar={len(copiar)} borrar={len(borrar)} iguales={n_iguales} faltan={len(faltan)}")


if __name__ == "__main__":
    main(sys.argv)
