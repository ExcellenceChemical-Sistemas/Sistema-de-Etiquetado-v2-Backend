// src/carpetas/lectura-documentos.ts
//
// Confirmación de lectura (ISO 9001 7.3, toma de conciencia): quién tiene que leer
// cada documento vigente de ISO y quién ya dijo "lo leí". Lógica pura, con tests.

/** Quien tiene acceso para ver ISO (`AccesoISO.puedeVer`) y una cuenta activa. */
export interface Lector {
  id: number;
  nombre: string;
  /** Word/Excel/PowerPoint de ISO solo los ve quien además tiene `puedeEditar`. */
  puedeEditar: boolean;
}

export interface Confirmacion {
  usuarioId: number;
  usuarioNombre: string;
  leidoEn: Date;
}

export interface EstadoLectura {
  /** Cuántos lo tienen que leer (los que hoy lo pueden ver). */
  requeridos: number;
  /** De esos, cuántos confirmaron. */
  confirmados: number;
  /** Quiénes todavía no, por nombre. */
  pendientes: { id: number; nombre: string }[];
  /** Todas las confirmaciones, más nueva primero (incluye a quien ya no tiene acceso). */
  confirmaciones: Confirmacion[];
}

/**
 * ¿Le toca leerlo? Misma regla que ver el archivo (puedeVerArchivo): el PDF lo ve
 * cualquiera con `puedeVer` en ISO; Word/Excel/PowerPoint, solo quien además edita.
 */
export function debeLeer(lector: Lector, tipo: string): boolean {
  return tipo === 'PDF' || lector.puedeEditar;
}

export function estadoLectura(
  tipo: string,
  lectores: Lector[],
  confirmaciones: Confirmacion[],
): EstadoLectura {
  const leyeron = new Set(confirmaciones.map((c) => c.usuarioId));
  const requeridos = lectores.filter((l) => debeLeer(l, tipo));
  const pendientes = requeridos
    .filter((l) => !leyeron.has(l.id))
    .map((l) => ({ id: l.id, nombre: l.nombre }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return {
    requeridos: requeridos.length,
    confirmados: requeridos.length - pendientes.length,
    pendientes,
    confirmaciones: [...confirmaciones].sort(
      (a, b) => b.leidoEn.getTime() - a.leidoEn.getTime(),
    ),
  };
}

/** Texto del aviso semanal a una persona, o null si no tiene nada pendiente. */
export function mensajeAvisoLectura(pendientes: number): string | null {
  if (pendientes <= 0) return null;
  const docs =
    pendientes === 1 ? '1 documento ISO' : `${pendientes} documentos ISO`;
  return `Tenés ${docs} pendiente(s) de leer. Abrilos en KPIs / ISO y confirmá la lectura.`;
}
