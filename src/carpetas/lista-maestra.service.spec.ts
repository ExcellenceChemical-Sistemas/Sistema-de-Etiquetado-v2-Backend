import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ListaMaestraService, anioDeRaizIso } from './lista-maestra.service';

function crearPrisma() {
  const raices = [
    { id: 10, nombre: 'ISO-SGC-2026' },
    { id: 20, nombre: 'ISO-SGC-2027' },
    { id: 99, nombre: 'Borrador' },
  ];
  const doc = (id: number, extra: object = {}) => ({
    id,
    nombre: `DOC-${id}.pdf`,
    tipo: 'PDF',
    fechaSubida: new Date('2026-03-01T15:00:00Z'),
    subidoPor: { nombre: 'Ana' },
    obsoletoEn: null,
    motivoObsoleto: null,
    detalleObsoleto: null,
    obsoletoPorNombre: null,
    ultimaRevisionEn: null,
    ultimaRevisionPorNombre: null,
    ...extra,
  });
  return {
    carpeta: {
      findMany: jest.fn(async () => raices.map((r) => ({ nombre: r.nombre }))),
      findFirst: jest.fn(
        async ({ where }) =>
          raices.find((r) => r.nombre === where.nombre) ?? null,
      ),
    },
    archivo: {
      findUnique: jest.fn(),
      update: jest.fn(async () => ({
        fechaSubida: new Date('2026-03-01T15:00:00Z'),
        ultimaRevisionEn: new Date('2026-12-22T15:00:00Z'),
      })),
      findMany: jest.fn(async ({ where }) =>
        where.carpetaId
          ? [doc(1)]
          : [
              doc(2, {
                obsoletoEn: new Date('2026-06-01T15:00:00Z'),
                motivoObsoleto: 'NUEVA_VERSION',
                obsoletoPorNombre: 'Alice',
              }),
            ],
      ),
    },
  };
}

const actividad = { registrar: jest.fn(async () => undefined) };
const lectura = { estadoDe: jest.fn(async () => new Map()) };

describe('anioDeRaizIso', () => {
  it('saca el año del nombre de la raíz', () => {
    expect(anioDeRaizIso('ISO-SGC-2026')).toBe(2026);
    expect(anioDeRaizIso('ISO-SGC-26')).toBeNull();
    expect(anioDeRaizIso('2026')).toBeNull();
  });
});

describe('ListaMaestraService', () => {
  it('sin año usa el más nuevo y separa vigentes de obsoletos', async () => {
    const prisma = crearPrisma();
    const service = new ListaMaestraService(
      prisma as any,
      actividad as any,
      lectura as any,
    );
    const r = await service.obtener();
    expect(r.anio).toBe(2027);
    expect(r.anios).toEqual([2027, 2026]);
    expect(prisma.archivo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { carpetaId: 20 } }),
    );
    expect(prisma.archivo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { carpeta: { carpetaPadreId: 20, tipo: 'OBSOLETO' } },
      }),
    );
    expect(r.vigentes).toEqual([
      expect.objectContaining({
        id: 1,
        nombre: 'DOC-1.pdf',
        tipo: 'PDF',
        fechaSubida: new Date('2026-03-01T15:00:00Z'),
        subidoPor: 'Ana',
        ultimaRevisionEn: null,
        proximaRevision: new Date('2027-03-01T15:00:00Z'),
      }),
    ]);
    expect(r.obsoletos[0]).toMatchObject({
      id: 2,
      motivoObsoleto: 'NUEVA_VERSION',
      obsoletoPorNombre: 'Alice',
    });
    // No expone storagePath ni ids de usuario.
    expect(Object.keys(r.vigentes[0])).not.toContain('storagePath');
  });

  it('con un año pedido usa esa raíz', async () => {
    const prisma = crearPrisma();
    const r = await new ListaMaestraService(
      prisma as any,
      actividad as any,
      lectura as any,
    ).obtener(2026);
    expect(r.anio).toBe(2026);
    expect(prisma.archivo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { carpetaId: 10 } }),
    );
  });

  it('404 si el año no existe', async () => {
    const service = new ListaMaestraService(
      crearPrisma() as any,
      actividad as any,
      lectura as any,
    );
    await expect(service.obtener(2020)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('marcarRevisado', () => {
  const usuario = { id: 9, nombre: 'Alice' };

  it('marca hoy, registra la actividad y devuelve la próxima revisión', async () => {
    const prisma = crearPrisma();
    prisma.archivo.findUnique.mockResolvedValueOnce({
      id: 1,
      nombre: 'PR-01.pdf',
      tipo: 'PDF',
      carpetaId: 10,
      carpeta: { carpetaPadreId: null, modulo: 'ISO' },
    });
    const registrar = jest.fn(async () => undefined);
    const service = new ListaMaestraService(
      prisma as any,
      { registrar } as any,
      lectura as any,
    );
    const r = await service.marcarRevisado(1, usuario, '  Sin cambios  ');
    expect(prisma.archivo.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: expect.objectContaining({
          ultimaRevisionPorId: 9,
          ultimaRevisionPorNombre: 'Alice',
        }),
      }),
    );
    expect(registrar).toHaveBeenCalledWith(
      'REVISADO',
      expect.objectContaining({ id: 1, carpetaId: 10 }),
      usuario,
      'Sin cambios',
    );
    expect(r.proximaRevision).toEqual(new Date('2027-12-22T15:00:00Z'));
  });

  it('rechaza lo que no es un vigente de ISO', async () => {
    const prisma = crearPrisma();
    const service = new ListaMaestraService(
      prisma as any,
      actividad as any,
      lectura as any,
    );
    prisma.archivo.findUnique.mockResolvedValueOnce({
      id: 2,
      nombre: 'x.pdf',
      tipo: 'PDF',
      carpetaId: 11,
      carpeta: { carpetaPadreId: 10, modulo: 'ISO' },
    });
    await expect(service.marcarRevisado(2, usuario)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    prisma.archivo.findUnique.mockResolvedValueOnce(null);
    await expect(service.marcarRevisado(3, usuario)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.archivo.update).not.toHaveBeenCalled();
  });
});

describe('resumenRevision', () => {
  it('cuenta vencidos y por vencer del año más nuevo', async () => {
    const prisma = crearPrisma();
    prisma.archivo.findMany = jest.fn(async () => [
      { fechaSubida: new Date('2025-01-10T00:00:00Z'), ultimaRevisionEn: null },
      {
        fechaSubida: new Date('2025-01-10T00:00:00Z'),
        ultimaRevisionEn: new Date('2026-01-20T00:00:00Z'),
      },
      { fechaSubida: new Date('2026-06-01T00:00:00Z'), ultimaRevisionEn: null },
    ]) as any;
    const service = new ListaMaestraService(
      prisma as any,
      actividad as any,
      lectura as any,
    );
    const r = await service.resumenRevision(new Date('2026-12-31T00:00:00Z'));
    expect(r).toEqual({ vencidos: 1, porVencer: 1 });
    expect(prisma.archivo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { carpeta: expect.objectContaining({ nombre: 'ISO-SGC-2027' }) },
      }),
    );
  });
});
