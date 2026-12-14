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
