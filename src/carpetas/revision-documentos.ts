// src/carpetas/revision-documentos.ts
/**
 * Revisión periódica de los documentos vigentes de ISO (ISO 9001 7.5.2: los
 * documentos se revisan para que sigan siendo adecuados). Cada documento de la
 * raíz `ISO-SGC-<año>` se revisa una vez al año: la próxima revisión cae
 * MESES_REVISION después de la última (o de la subida, si nunca se marcó).
 * Lógica pura para poder testearla sin base.
 */
export const MESES_REVISION = 12;
/** Desde cuántos días antes se considera "por vencer". */
export const DIAS_AVISO_REVISION = 30;

export type EstadoRevision = 'AL_DIA' | 'POR_VENCER' | 'VENCIDA';

/** Suma meses en UTC. Un 29/02 o un 31 caen al último día del mes destino. */
export function sumarMeses(fecha: Date, meses: number): Date {
  const r = new Date(fecha.getTime());
  const dia = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + meses);
  const ultimoDia = new Date(
    Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0),
  ).getUTCDate();
  r.setUTCDate(Math.min(dia, ultimoDia));
  return r;
}

export function proximaRevision(doc: {
  fechaSubida: Date;
  ultimaRevisionEn: Date | null;
}): Date {
  return sumarMeses(doc.ultimaRevisionEn ?? doc.fechaSubida, MESES_REVISION);
}

export function estadoRevision(
  proxima: Date,
  ahora: Date = new Date(),
): EstadoRevision {
  if (ahora.getTime() >= proxima.getTime()) return 'VENCIDA';
  const aviso = proxima.getTime() - DIAS_AVISO_REVISION * 24 * 60 * 60 * 1000;
  return ahora.getTime() >= aviso ? 'POR_VENCER' : 'AL_DIA';
}

/** Texto del aviso semanal, o null si no hay nada que avisar. */
export function mensajeAvisoRevision(
  vencidos: number,
  porVencer: number,
): string | null {
  const partes: string[] = [];
  if (vencidos > 0)
    partes.push(
      `${vencidos} documento${vencidos === 1 ? '' : 's'} con la revisión anual vencida`,
    );
  if (porVencer > 0)
    partes.push(
      `${porVencer} por vencer en los próximos ${DIAS_AVISO_REVISION} días`,
    );
  if (!partes.length) return null;
  return `Documentos ISO: ${partes.join(' y ')}. Revisalos en KPIs / ISO → Lista maestra.`;
}
