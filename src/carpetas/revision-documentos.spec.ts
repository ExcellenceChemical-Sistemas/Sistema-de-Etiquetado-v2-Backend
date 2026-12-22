import {
  estadoRevision,
  mensajeAvisoRevision,
  proximaRevision,
  sumarMeses,
} from './revision-documentos';

describe('revisión anual de documentos', () => {
  it('suma meses y ajusta al último día del mes', () => {
    expect(sumarMeses(new Date('2026-03-15T10:00:00Z'), 12)).toEqual(
      new Date('2027-03-15T10:00:00Z'),
    );
    expect(sumarMeses(new Date('2028-02-29T10:00:00Z'), 12)).toEqual(
      new Date('2029-02-28T10:00:00Z'),
    );
    expect(sumarMeses(new Date('2026-01-31T10:00:00Z'), 1)).toEqual(
      new Date('2026-02-28T10:00:00Z'),
    );
  });

  it('la próxima revisión sale de la última, o de la subida si nunca se revisó', () => {
    const fechaSubida = new Date('2025-05-01T00:00:00Z');
    expect(proximaRevision({ fechaSubida, ultimaRevisionEn: null })).toEqual(
      new Date('2026-05-01T00:00:00Z'),
    );
    expect(
      proximaRevision({
        fechaSubida,
        ultimaRevisionEn: new Date('2026-04-20T00:00:00Z'),
      }),
    ).toEqual(new Date('2027-04-20T00:00:00Z'));
  });

  it('al día, por vencer (30 días antes) y vencida', () => {
    const proxima = new Date('2027-01-31T00:00:00Z');
    expect(estadoRevision(proxima, new Date('2026-12-31T23:59:59Z'))).toBe(
      'AL_DIA',
    );
    expect(estadoRevision(proxima, new Date('2027-01-01T00:00:00Z'))).toBe(
      'POR_VENCER',
    );
    expect(estadoRevision(proxima, new Date('2027-01-31T00:00:00Z'))).toBe(
      'VENCIDA',
    );
  });

  it('mensaje del aviso, o nada si no hay pendientes', () => {
    expect(mensajeAvisoRevision(0, 0)).toBeNull();
    expect(mensajeAvisoRevision(1, 0)).toBe(
      'Documentos ISO: 1 documento con la revisión anual vencida. Revisalos en KPIs / ISO → Lista maestra.',
    );
    expect(mensajeAvisoRevision(2, 3)).toContain(
      '2 documentos con la revisión anual vencida y 3 por vencer en los próximos 30 días',
    );
  });
});
