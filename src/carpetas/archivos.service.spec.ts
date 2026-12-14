import {
  BadRequestException,
  InternalServerErrorException,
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
