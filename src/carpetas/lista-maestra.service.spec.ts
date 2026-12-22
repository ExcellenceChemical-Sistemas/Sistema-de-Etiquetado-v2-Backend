import { NotFoundException } from '@nestjs/common';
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
    const service = new ListaMaestraService(prisma as any);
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
      {
        id: 1,
        nombre: 'DOC-1.pdf',
        tipo: 'PDF',
        fechaSubida: new Date('2026-03-01T15:00:00Z'),
        subidoPor: 'Ana',
      },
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
    const r = await new ListaMaestraService(prisma as any).obtener(2026);
    expect(r.anio).toBe(2026);
    expect(prisma.archivo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { carpetaId: 10 } }),
    );
  });

  it('404 si el año no existe', async () => {
    const service = new ListaMaestraService(crearPrisma() as any);
    await expect(service.obtener(2020)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
