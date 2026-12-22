import {
  debeLeer,
  estadoLectura,
  mensajeAvisoLectura,
} from './lectura-documentos';

const ana = { id: 1, nombre: 'Ana', puedeEditar: false };
const beto = { id: 2, nombre: 'Beto', puedeEditar: true };
const carla = { id: 3, nombre: 'Carla', puedeEditar: false };

describe('debeLeer', () => {
  it('el PDF lo lee cualquiera con acceso a ISO', () => {
    expect(debeLeer(ana, 'PDF')).toBe(true);
  });
  it('Word/Excel/PowerPoint solo quien además edita (los demás no lo ven)', () => {
    expect(debeLeer(ana, 'WORD')).toBe(false);
    expect(debeLeer(beto, 'EXCEL')).toBe(true);
  });
});

describe('estadoLectura', () => {
  const leyo = (u: typeof ana, dia: number) => ({
    usuarioId: u.id,
    usuarioNombre: u.nombre,
    leidoEn: new Date(Date.UTC(2026, 11, dia)),
  });

  it('cuenta requeridos, confirmados y pendientes por nombre', () => {
    const r = estadoLectura('PDF', [carla, beto, ana], [leyo(beto, 3)]);
    expect(r.requeridos).toBe(3);
    expect(r.confirmados).toBe(1);
    expect(r.pendientes).toEqual([
      { id: 1, nombre: 'Ana' },
      { id: 3, nombre: 'Carla' },
    ]);
  });

  it('un Word solo se le exige a quien edita', () => {
    const r = estadoLectura('WORD', [ana, beto], []);
    expect(r.requeridos).toBe(1);
    expect(r.pendientes).toEqual([{ id: 2, nombre: 'Beto' }]);
  });

  it('quien confirmó y ya no tiene acceso sigue en las confirmaciones, pero no cuenta', () => {
    const r = estadoLectura('PDF', [ana], [leyo(carla, 1), leyo(ana, 5)]);
    expect(r.requeridos).toBe(1);
    expect(r.confirmados).toBe(1);
    expect(r.confirmaciones.map((c) => c.usuarioNombre)).toEqual([
      'Ana',
      'Carla',
    ]);
  });
});

describe('mensajeAvisoLectura', () => {
  it('null sin pendientes', () => {
    expect(mensajeAvisoLectura(0)).toBeNull();
  });
  it('singular y plural', () => {
    expect(mensajeAvisoLectura(1)).toContain('1 documento ISO pendiente');
    expect(mensajeAvisoLectura(4)).toContain('4 documentos ISO');
  });
});
