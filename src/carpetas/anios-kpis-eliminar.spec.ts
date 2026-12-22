import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AniosKpisService } from './anios-kpis.service';

/**
 * Base en memoria para eliminar un año: 2026 (con trabajo propio) y 2027 (creado
 * con "Crear año": dos copias en su raíz ISO y su árbol vacío).
 */
function crearEntorno(
  opciones: {
    actividad?: number;
    archivosExtra?: any[];
    sinOtroAnio?: boolean;
  } = {},
) {
  let carpetas: any[] = [
    {
      id: 1,
      nombre: '2026',
      carpetaPadreId: null,
      modulo: 'KPIS',
      tipo: 'ANIO',
    },
    {
      id: 191,
      nombre: 'ISO-SGC-2026',
      carpetaPadreId: null,
      modulo: 'ISO',
      tipo: 'ANIO',
    },
    {
      id: 10,
      nombre: '2027',
      carpetaPadreId: null,
      modulo: 'KPIS',
      tipo: 'ANIO',
    },
    {
      id: 11,
      nombre: 'INDICADORES',
      carpetaPadreId: 10,
      modulo: 'KPIS',
      tipo: null,
    },
    { id: 12, nombre: 'DS', carpetaPadreId: 11, modulo: 'KPIS', tipo: 'DS' },
    {
      id: 20,
      nombre: 'ISO-SGC-2027',
      carpetaPadreId: null,
      modulo: 'ISO',
      tipo: 'ANIO',
    },
    {
      id: 21,
      nombre: 'Obsoleto',
      carpetaPadreId: 20,
      modulo: 'ISO',
      tipo: 'OBSOLETO',
    },
  ];
  if (opciones.sinOtroAnio) {
    carpetas = carpetas.filter((c) => c.id !== 1 && c.id !== 191);
  }
  let archivos: any[] = [
    {
      id: 3,
      carpetaId: 191,
      nombre: 'Manual.pdf',
      storagePath: 'iso/carpeta-191/manual.pdf',
    },
    {
      id: 30,
      carpetaId: 20,
      nombre: 'Manual.pdf',
      storagePath: 'iso/carpeta-20/copia-manual.pdf',
    },
    {
      id: 31,
      carpetaId: 20,
      nombre: 'Capacitación.pptx',
      storagePath: 'iso/carpeta-20/copia-capacitacion.pptx',
    },
    ...(opciones.archivosExtra ?? []),
  ];

  const prisma: any = {
    carpeta: {
      findMany: jest.fn(async ({ where }: any) => {
        if (where.carpetaPadreId === null)
          return carpetas.filter((c) => c.carpetaPadreId === null);
        const padres: number[] = where.carpetaPadreId.in;
        return carpetas.filter((c) => padres.includes(c.carpetaPadreId));
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const borrar = new Set<number>(where.id.in);
        // cascada: hijas y nietas, y sus archivos
        let cambio = true;
        while (cambio) {
          cambio = false;
          for (const c of carpetas) {
            if (!borrar.has(c.id) && borrar.has(c.carpetaPadreId)) {
              borrar.add(c.id);
              cambio = true;
            }
          }
        }
        carpetas = carpetas.filter((c) => !borrar.has(c.id));
        archivos = archivos.filter((a) => !borrar.has(a.carpetaId));
        return { count: where.id.in.length };
      }),
    },
    archivo: {
      findMany: jest.fn(async ({ where }: any) => {
        if (where.carpetaId)
          return archivos.filter((a) =>
            where.carpetaId.in.includes(a.carpetaId),
          );
        return archivos.filter((a) =>
          where.storagePath.in.includes(a.storagePath),
        );
      }),
    },
    registroActividadDocumento: {
      count: jest.fn(async () => opciones.actividad ?? 0),
    },
  };
  const storage: any = { deleteDocumento: jest.fn(async () => undefined) };
  const servicio = new AniosKpisService(prisma, storage);
  return {
    servicio,
    prisma,
    storage,
    carpetas: () => carpetas,
    archivos: () => archivos,
  };
}

describe('AniosKpisService.eliminarAnio', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it('borra las dos raíces del año, su árbol y las copias en Storage', async () => {
    const e = crearEntorno();
    const r = await e.servicio.eliminarAnio(2027);

    expect(r).toEqual({ anio: 2027, documentosBorrados: 2 });
    expect(e.prisma.carpeta.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [10, 20] } },
    });
    expect(
      e
        .carpetas()
        .map((c) => c.id)
        .sort(),
    ).toEqual([1, 191]);
    expect(e.archivos().map((a) => a.id)).toEqual([3]);
    const borrados = e.storage.deleteDocumento.mock.calls.map(
      (c: any[]) => c[0],
    );
    expect(borrados).toEqual([
      'iso/carpeta-20/copia-manual.pdf',
      'iso/carpeta-20/copia-capacitacion.pptx',
      'vistas-pdf/iso/carpeta-20/copia-capacitacion.pptx.pdf',
    ]);
    expect(borrados).not.toContain('iso/carpeta-191/manual.pdf');
  });

  it('busca el trabajo en el registro por las carpetas y los archivos del año', async () => {
    const e = crearEntorno();
    await e.servicio.eliminarAnio(2027);
    const { where } =
      e.prisma.registroActividadDocumento.count.mock.calls[0][0];
    expect(where.accion.in).toEqual([
      'SUBIDO',
      'PASADO_A_OBSOLETO',
      'REVISADO',
      'LEIDO',
    ]);
    expect(
      where.OR[0].carpetaId.in.sort((a: number, b: number) => a - b),
    ).toEqual([10, 11, 12, 20, 21]);
    expect(where.OR[1].archivoId.in).toEqual([30, 31]);
  });

  it('409 si alguien subió, revisó o pasó a Obsoleto algo en el año', async () => {
    const e = crearEntorno({ actividad: 1 });
    await expect(e.servicio.eliminarAnio(2027)).rejects.toThrow(
      ConflictException,
    );
    expect(e.prisma.carpeta.deleteMany).not.toHaveBeenCalled();
    expect(e.storage.deleteDocumento).not.toHaveBeenCalled();
  });

  it('409 si hay documentos en sus indicadores o en Obsoleto', async () => {
    const e = crearEntorno({
      archivosExtra: [
        {
          id: 40,
          carpetaId: 12,
          nombre: 'DS enero.xlsx',
          storagePath: 'kpis/ds.xlsx',
        },
      ],
    });
    await expect(e.servicio.eliminarAnio(2027)).rejects.toThrow(
      ConflictException,
    );
    expect(e.prisma.carpeta.deleteMany).not.toHaveBeenCalled();
  });

  it('solo el año más nuevo', async () => {
    const e = crearEntorno();
    await expect(e.servicio.eliminarAnio(2026)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('nunca el único año', async () => {
    const e = crearEntorno({ sinOtroAnio: true });
    await expect(e.servicio.eliminarAnio(2027)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('404 si el año no existe', async () => {
    const e = crearEntorno();
    await expect(e.servicio.eliminarAnio(2030)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('no borra de Storage un objeto que otra fila todavía usa', async () => {
    const e = crearEntorno({
      archivosExtra: [
        {
          id: 50,
          carpetaId: 191,
          nombre: 'Compartido.pdf',
          storagePath: 'iso/carpeta-20/copia-manual.pdf',
        },
      ],
    });
    await e.servicio.eliminarAnio(2027);
    const borrados = e.storage.deleteDocumento.mock.calls.map(
      (c: any[]) => c[0],
    );
    expect(borrados).not.toContain('iso/carpeta-20/copia-manual.pdf');
  });
});
