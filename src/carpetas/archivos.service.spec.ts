import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ArchivosService } from './archivos.service';
import { convertirAPdf } from './conversion-pdf';

jest.mock('./conversion-pdf', () => ({
  ...jest.requireActual<typeof import('./conversion-pdf')>('./conversion-pdf'),
  convertirAPdf: jest.fn(),
}));

const convertir = convertirAPdf as jest.MockedFunction<typeof convertirAPdf>;

const PPTX = {
  id: 7,
  nombre: 'Revisión por la dirección.pptx',
  tipo: 'POWERPOINT',
  storagePath: 'iso/carpeta-3/1-abc-Revision.pptx',
};
const VISTA = 'vistas-pdf/iso/carpeta-3/1-abc-Revision.pptx.pdf';

function armar(archivo: object | null = PPTX, vistaExiste = false) {
  const prisma = {
    archivo: {
      findUnique: jest.fn().mockResolvedValue(archivo),
      delete: jest.fn().mockResolvedValue(undefined),
    },
  };
  const storage = {
    existeDocumento: jest.fn().mockResolvedValue(vistaExiste),
    descargarDocumento: jest.fn().mockResolvedValue(Buffer.from('pptx')),
    subirVistaPdf: jest.fn().mockResolvedValue(undefined),
    getSignedUrlDocumento: jest
      .fn()
      .mockImplementation((p: string) => Promise.resolve(`firmada:${p}`)),
    deleteDocumento: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ArchivosService(prisma as never, storage as never);
  return { service, prisma, storage };
}

describe('ArchivosService.obtenerContenidoPdf', () => {
  const PDF = { id: 3, nombre: 'Manual de calidad.pdf', tipo: 'PDF', storagePath: 'iso/carpeta-3/1-abc-Manual.pdf' };

  it('devuelve los bytes del PDF desde Storage, sin firmar ninguna URL', async () => {
    const { service, storage } = armar(PDF);
    await expect(service.obtenerContenidoPdf(3)).resolves.toEqual({
      nombre: 'Manual de calidad.pdf',
      contenido: Buffer.from('pptx'),
    });
    expect(storage.descargarDocumento).toHaveBeenCalledWith(PDF.storagePath);
    expect(storage.getSignedUrlDocumento).not.toHaveBeenCalled();
  });

  it('rechaza lo que no es PDF (Word, Excel y PowerPoint van por /url)', async () => {
    const { service, storage } = armar(PPTX);
    await expect(service.obtenerContenidoPdf(7)).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.descargarDocumento).not.toHaveBeenCalled();
  });

  it('archivo inexistente → NotFound', async () => {
    const { service } = armar(null);
    await expect(service.obtenerContenidoPdf(99)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ArchivosService.obtenerUrlVistaPdf', () => {
  beforeEach(() => {
    convertir.mockReset();
    convertir.mockResolvedValue(Buffer.from('%PDF-'));
  });

  it('la primera vez convierte, guarda la vista y firma esa', async () => {
    const { service, storage } = armar();
    await expect(service.obtenerUrlVistaPdf(7)).resolves.toBe(
      `firmada:${VISTA}`,
    );
    expect(storage.descargarDocumento).toHaveBeenCalledWith(PPTX.storagePath);
    expect(convertir).toHaveBeenCalledWith(Buffer.from('pptx'), PPTX.nombre);
    expect(storage.subirVistaPdf).toHaveBeenCalledWith(
      VISTA,
      Buffer.from('%PDF-'),
    );
  });

  it('si la vista ya existe, no vuelve a convertir', async () => {
    const { service, storage } = armar(PPTX, true);
    await expect(service.obtenerUrlVistaPdf(7)).resolves.toBe(
      `firmada:${VISTA}`,
    );
    expect(convertir).not.toHaveBeenCalled();
    expect(storage.subirVistaPdf).not.toHaveBeenCalled();
  });

  it('dos pedidos simultáneos del mismo archivo comparten una sola conversión', async () => {
    const { service } = armar();
    await Promise.all([
      service.obtenerUrlVistaPdf(7),
      service.obtenerUrlVistaPdf(7),
    ]);
    expect(convertir).toHaveBeenCalledTimes(1);
  });

  it('rechaza lo que no es PowerPoint', async () => {
    const { service } = armar({ ...PPTX, tipo: 'WORD', nombre: 'a.docx' });
    await expect(service.obtenerUrlVistaPdf(7)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('si LibreOffice falla, responde un error legible y no guarda nada', async () => {
    convertir.mockRejectedValue(new Error('timeout'));
    const { service, storage } = armar();
    await expect(service.obtenerUrlVistaPdf(7)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(storage.subirVistaPdf).not.toHaveBeenCalled();
  });

  it('eliminar un PowerPoint borra también su vista PDF', async () => {
    const { service, storage } = armar();
    await service.eliminar(7);
    expect(storage.deleteDocumento).toHaveBeenCalledWith(PPTX.storagePath);
    expect(storage.deleteDocumento).toHaveBeenCalledWith(VISTA);
  });
});

describe('ArchivosService.subir: solo en carpetas que aceptan documentos', () => {
  const PDF = {
    originalname: 'reporte.pdf',
    mimetype: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7 contenido'),
    size: 18,
  } as Express.Multer.File;

  function armarSubida(carpeta: object) {
    const prisma = {
      carpeta: { findUnique: jest.fn().mockResolvedValue(carpeta) },
      archivo: { create: jest.fn().mockImplementation(({ data }) => Promise.resolve(data)) },
    };
    const storage = { uploadDocumento: jest.fn().mockResolvedValue('kpis/carpeta-9/x.pdf') };
    const service = new ArchivosService(prisma as never, storage as never);
    return { service, prisma, storage };
  }

  it.each([['ANIO'], ['PROCESO'], ['PERIODO'], [null]])(
    'rechaza una carpeta de KPIs de tipo %s sin subir nada',
    async (tipo) => {
      const { service, storage, prisma } = armarSubida({ id: 9, modulo: 'KPIS', tipo });
      await expect(service.subir(9, PDF, 1)).rejects.toBeInstanceOf(BadRequestException);
      expect(storage.uploadDocumento).not.toHaveBeenCalled();
      expect(prisma.archivo.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['KPIS', 'RI'],
    ['KPIS', 'DS'],
    ['ISO', 'ANIO'],
    ['ISO', 'OBSOLETO'],
  ])('acepta %s/%s', async (modulo, tipo) => {
    const { service, storage } = armarSubida({ id: 9, modulo, tipo });
    await expect(service.subir(9, PDF, 1)).resolves.toMatchObject({ nombre: 'reporte.pdf' });
    expect(storage.uploadDocumento).toHaveBeenCalled();
  });
});

describe('ArchivosService.pasarAObsoleto', () => {
  const RAIZ_ISO = { id: 191, modulo: 'ISO', tipo: 'ANIO' };
  const VIGENTE = { id: 3, nombre: 'Procedimiento v1.pdf', tipo: 'PDF', carpetaId: 191, carpeta: RAIZ_ISO };
  const alice = { id: 9, nombre: 'Alice' };

  function armarObsoleto(archivo: object | null = VIGENTE, obsoleto: object | null = { id: 192 }) {
    const prisma = {
      archivo: {
        findUnique: jest.fn().mockResolvedValue(archivo),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...VIGENTE, ...data })),
      },
      carpeta: { findFirst: jest.fn().mockResolvedValue(obsoleto) },
    };
    const service = new ArchivosService(prisma as never, {} as never);
    return { service, prisma };
  }

  it('mueve el mismo archivo a Obsoleto y guarda motivo, quién y cuándo', async () => {
    const { service, prisma } = armarObsoleto();
    await service.pasarAObsoleto(3, { motivo: 'NUEVA_VERSION', detalle: '  reemplazado por la v2 ' } as never, alice);

    expect(prisma.carpeta.findFirst).toHaveBeenCalledWith({
      where: { carpetaPadreId: 191, tipo: 'OBSOLETO' },
    });
    const { data } = prisma.archivo.update.mock.calls[0][0];
    expect(data).toEqual({
      carpetaId: 192,
      obsoletoEn: expect.any(Date),
      motivoObsoleto: 'NUEVA_VERSION',
      detalleObsoleto: 'reemplazado por la v2',
      obsoletoPorId: 9,
      obsoletoPorNombre: 'Alice',
    });
    // No toca storagePath, subidoPor ni fechaSubida: es el mismo documento.
    expect(data).not.toHaveProperty('storagePath');
    expect(data).not.toHaveProperty('fechaSubida');
  });

  it('sin detalle guarda null', async () => {
    const { service, prisma } = armarObsoleto();
    await service.pasarAObsoleto(3, { motivo: 'ELIMINADO' } as never, alice);
    expect(prisma.archivo.update.mock.calls[0][0].data.detalleObsoleto).toBeNull();
  });

  it('rechaza un documento que ya no está en la raíz de ISO', async () => {
    const { service, prisma } = armarObsoleto({
      ...VIGENTE,
      carpetaId: 192,
      carpeta: { id: 192, modulo: 'ISO', tipo: 'OBSOLETO' },
    });
    await expect(service.pasarAObsoleto(3, { motivo: 'ELIMINADO' } as never, alice)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.archivo.update).not.toHaveBeenCalled();
  });

  it('404 si el documento no existe o el año no tiene Obsoleto', async () => {
    await expect(
      armarObsoleto(null).service.pasarAObsoleto(3, { motivo: 'ELIMINADO' } as never, alice),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      armarObsoleto(VIGENTE, null).service.pasarAObsoleto(3, { motivo: 'ELIMINADO' } as never, alice),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
