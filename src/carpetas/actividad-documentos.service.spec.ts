import {
  ActividadDocumentosService,
  construirFiltro,
  inicioDelDiaPeru,
} from './actividad-documentos.service';

function crearPrisma() {
  const carpetas: Record<
    number,
    { nombre: string; modulo: string; carpetaPadreId: number | null }
  > = {
    1: { nombre: '2026', modulo: 'ISO', carpetaPadreId: null },
    2: { nombre: 'ISO-SGC-2026', modulo: 'ISO', carpetaPadreId: 1 },
    3: { nombre: 'Obsoleto', modulo: 'ISO', carpetaPadreId: 2 },
  };
  return {
    carpeta: {
      findUnique: jest.fn(async ({ where }) => carpetas[where.id] ?? null),
    },
    archivo: { findUnique: jest.fn() },
    registroActividadDocumento: {
      create: jest.fn(async () => ({})),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    },
  };
}

const usuario = { id: 9, nombre: 'Ana' };

describe('ActividadDocumentosService', () => {
  it('registra con la ruta completa de la carpeta y el módulo', async () => {
    const prisma = crearPrisma();
    const service = new ActividadDocumentosService(prisma as any);
    await service.registrar(
      'PASADO_A_OBSOLETO',
      { id: 5, nombre: 'PR-01.pdf', tipo: 'PDF', carpetaId: 3 },
      usuario,
      'Nueva versión',
    );
    expect(prisma.registroActividadDocumento.create).toHaveBeenCalledWith({
      data: {
        accion: 'PASADO_A_OBSOLETO',
        archivoId: 5,
        archivoNombre: 'PR-01.pdf',
        tipoArchivo: 'PDF',
        modulo: 'ISO',
        carpetaId: 3,
        carpetaRuta: '2026 / ISO-SGC-2026 / Obsoleto',
        usuarioId: 9,
        usuarioNombre: 'Ana',
        detalle: 'Nueva versión',
      },
    });
  });

  it('una falla al registrar no corta la acción', async () => {
    const prisma = crearPrisma();
    prisma.registroActividadDocumento.create.mockRejectedValueOnce(
      new Error('base caída'),
    );
    const service = new ActividadDocumentosService(prisma as any);
    jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
    await expect(
      service.registrar(
        'ABIERTO',
        { id: 5, nombre: 'a.pdf', carpetaId: 2 },
        usuario,
      ),
    ).resolves.toBeUndefined();
  });

  it('registrarPorId busca el documento y no registra si ya no existe', async () => {
    const prisma = crearPrisma();
    const service = new ActividadDocumentosService(prisma as any);
    prisma.archivo.findUnique.mockResolvedValueOnce(null);
    await service.registrarPorId('DESCARGADO', 99, usuario);
    expect(prisma.registroActividadDocumento.create).not.toHaveBeenCalled();

    prisma.archivo.findUnique.mockResolvedValueOnce({
      id: 5,
      nombre: 'a.xlsx',
      tipo: 'EXCEL',
      carpetaId: 2,
    });
    await service.registrarPorId('DESCARGADO', 5, usuario);
    expect(prisma.registroActividadDocumento.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accion: 'DESCARGADO',
        archivoId: 5,
        carpetaRuta: '2026 / ISO-SGC-2026',
      }),
    });
  });

  it('listar pagina, ordena del más nuevo al más viejo y topea el tamaño de página', async () => {
    const prisma = crearPrisma();
    const service = new ActividadDocumentosService(prisma as any);
    await service.listar({ pagina: 3, porPagina: 999999 });
    expect(prisma.registroActividadDocumento.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 2 * 5000,
        take: 5000,
      }),
    );
  });
});

describe('construirFiltro', () => {
  it('sin filtros no restringe nada', () => {
    expect(construirFiltro({})).toEqual({});
  });

  it('las fechas son días de Perú, "hasta" inclusive', () => {
    const where = construirFiltro({ desde: '2026-12-01', hasta: '2026-12-21' });
    expect(where.createdAt).toEqual({
      gte: new Date('2026-12-01T05:00:00.000Z'),
      lt: new Date('2026-12-22T05:00:00.000Z'),
    });
    expect(inicioDelDiaPeru('2026-12-31').toISOString()).toBe(
      '2026-12-31T05:00:00.000Z',
    );
  });

  it('filtra por usuario, acción y texto en nombre o carpeta', () => {
    expect(
      construirFiltro({
        usuarioId: 4,
        accion: 'ELIMINADO',
        buscar: '  PR-01 ',
      }),
    ).toEqual({
      usuarioId: 4,
      accion: 'ELIMINADO',
      OR: [
        { archivoNombre: { contains: 'PR-01', mode: 'insensitive' } },
        { carpetaRuta: { contains: 'PR-01', mode: 'insensitive' } },
      ],
    });
  });
});
