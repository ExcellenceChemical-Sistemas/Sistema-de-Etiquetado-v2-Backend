import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma';
import { QR_MARGEN_RETENCION_DIAS } from '../etiquetas/qr-vigencia';
import { LotesService, TEXTO_SIN_VENCIMIENTO } from './lotes.service';

const DIA_MS = 24 * 60 * 60 * 1000;
const hace = (dias: number) => new Date(Date.now() - dias * DIA_MS);

function crearServicio(opts: { lote?: any; impresos?: { createdAt: Date }[] } = {}) {
  const lote = opts.lote === undefined ? { id: 1, fechaVencimientoOrden: hace(-60) } : opts.lote;
  const prisma: any = {
    lote: {
      findUnique: jest.fn(() => Promise.resolve(lote)),
      delete: jest.fn(() => Promise.resolve(lote)),
      create: jest.fn(({ data }: any) => Promise.resolve({ id: 1, ...data })),
    },
    producto: { findUnique: jest.fn(() => Promise.resolve({ id: 1 })) },
    fabricante: { findUnique: jest.fn(() => Promise.resolve({ id: 1 })) },
    trabajoImpresion: {
      findMany: jest.fn(() => Promise.resolve(opts.impresos ?? [])),
      deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
    },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return { servicio: new LotesService(prisma), prisma };
}

describe('remove — un lote con QR en uso no se elimina', () => {
  it('lote con una etiqueta impresa y QR vigente → Conflict, sin borrar nada', async () => {
    const { servicio, prisma } = crearServicio({ impresos: [{ createdAt: hace(3) }] });

    await expect(servicio.remove(1)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.lote.delete).not.toHaveBeenCalled();
    expect(prisma.trabajoImpresion.deleteMany).not.toHaveBeenCalled();
  });

  it('el mensaje cuenta las etiquetas en singular y plural', async () => {
    const uno = crearServicio({ impresos: [{ createdAt: hace(1) }] });
    await expect(uno.servicio.remove(1)).rejects.toThrow('1 etiqueta impresa con QR en uso');

    const dos = crearServicio({ impresos: [{ createdAt: hace(1) }, { createdAt: hace(2) }] });
    await expect(dos.servicio.remove(1)).rejects.toThrow('2 etiquetas impresas con QR en uso');
  });

  it('si el lote venció hace más que el margen de retención, se puede eliminar', async () => {
    const lote = { id: 1, fechaVencimientoOrden: hace(QR_MARGEN_RETENCION_DIAS + 10) };
    const { servicio, prisma } = crearServicio({ lote, impresos: [{ createdAt: hace(500) }] });

    await servicio.remove(1);
    expect(prisma.lote.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  });

  it('sin etiquetas impresas, borra el lote junto con su historial', async () => {
    const { servicio, prisma } = crearServicio();

    await servicio.remove(1);
    expect(prisma.trabajoImpresion.deleteMany).toHaveBeenCalledWith({ where: { loteId: 1 } });
    expect(prisma.lote.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  });

  it('solo mira los trabajos IMPRESOS con token (los pendientes o fallidos no bloquean)', async () => {
    const { servicio, prisma } = crearServicio();
    await servicio.remove(1);

    expect(prisma.trabajoImpresion.findMany.mock.calls[0][0].where).toEqual({
      loteId: 1,
      estado: 'IMPRESO',
      token: { not: null },
    });
  });

  it('un lote inexistente → NotFound', async () => {
    const { servicio } = crearServicio({ lote: null });
    await expect(servicio.remove(99)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('create', () => {
  const dto = {
    numeroLote: ' L-1 ',
    fechaFabricacion: '01/2026',
    fechaVencimiento: '03/2027',
    productoId: 1,
    fabricanteId: 1,
  };

  it('normaliza el texto y calcula fechaVencimientoOrden desde la fecha del COA', async () => {
    const { servicio, prisma } = crearServicio();
    await servicio.create(dto as any);

    const data = prisma.lote.create.mock.calls[0][0].data;
    expect(data.numeroLote).toBe('L-1');
    expect(data.fechaVencimiento).toBe('03/2027');
    expect(data.fechaVencimientoOrden).toBeInstanceOf(Date);
  });

  it('producto inexistente → NotFound y no crea', async () => {
    const { servicio, prisma } = crearServicio();
    prisma.producto.findUnique.mockResolvedValueOnce(null);

    await expect(servicio.create(dto as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.lote.create).not.toHaveBeenCalled();
  });

  it('un duplicado (P2002) se traduce a Conflict', async () => {
    const { servicio, prisma } = crearServicio();
    prisma.lote.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );

    await expect(servicio.create(dto as any)).rejects.toBeInstanceOf(ConflictException);
  });
});


describe('detalle — comentario interno del lote', () => {
  const dtoBase = {
    numeroLote: 'L-1',
    fechaFabricacion: '01/2026',
    fechaVencimiento: '01/2028',
    productoId: 1,
    fabricanteId: 1,
  };

  it('al crear, guarda el detalle sin espacios sobrantes', async () => {
    const { servicio, prisma } = crearServicio();
    await servicio.create({ ...dtoBase, detalle: '  Lote para Farmacia Universal  ' });
    expect(prisma.lote.create.mock.calls[0][0].data.detalle).toBe('Lote para Farmacia Universal');
  });

  it('al crear sin detalle o con solo espacios, guarda null', async () => {
    const { servicio, prisma } = crearServicio();
    await servicio.create(dtoBase);
    await servicio.create({ ...dtoBase, detalle: '   ' });
    expect(prisma.lote.create.mock.calls[0][0].data.detalle).toBeNull();
    expect(prisma.lote.create.mock.calls[1][0].data.detalle).toBeNull();
  });

  it('al editar, "" borra el detalle y omitirlo no lo toca', async () => {
    const { servicio, prisma } = crearServicio();
    prisma.lote.update = jest.fn(({ data }: any) => Promise.resolve({ id: 1, ...data }));

    await servicio.update(1, { detalle: '' });
    expect(prisma.lote.update.mock.calls[0][0].data.detalle).toBeNull();

    await servicio.update(1, { numeroLote: 'L-2' });
    expect(prisma.lote.update.mock.calls[1][0].data).not.toHaveProperty('detalle');
  });
});

describe('fecha de muestreo y sin vencimiento (ej. agua destilada)', () => {
  const dtoBase = {
    numeroLote: 'T090125',
    fechaFabricacion: '09/01/2025',
    productoId: 1,
    fabricanteId: 1,
  };

  function conUpdate(lote: any) {
    const r = crearServicio({ lote });
    r.prisma.lote.update = jest.fn(({ data }: any) => Promise.resolve({ id: 1, ...data }));
    return r;
  }

  it('al crear sin vencimiento guarda "NO APLICA", sin fecha de orden, aunque llegue una fecha', async () => {
    const { servicio, prisma } = crearServicio();
    await servicio.create({ ...dtoBase, fechaVencimiento: '01/2030', sinVencimiento: true, fechaEsMuestreo: true });

    const data = prisma.lote.create.mock.calls[0][0].data;
    expect(data.fechaVencimiento).toBe(TEXTO_SIN_VENCIMIENTO);
    expect(data.fechaVencimientoOrden).toBeNull();
    expect(data.sinVencimiento).toBe(true);
    expect(data.fechaEsMuestreo).toBe(true);
  });

  it('un lote normal queda con las dos marcas en false', async () => {
    const { servicio, prisma } = crearServicio();
    await servicio.create({ ...dtoBase, fechaVencimiento: '01/2027' });

    const data = prisma.lote.create.mock.calls[0][0].data;
    expect(data.sinVencimiento).toBe(false);
    expect(data.fechaEsMuestreo).toBe(false);
  });

  it('sin vencimiento ni fecha de vencimiento → BadRequest y no crea', async () => {
    const { servicio, prisma } = crearServicio();
    await expect(servicio.create({ ...dtoBase, fechaVencimiento: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.lote.create).not.toHaveBeenCalled();
  });

  it('al editar, marcar sin vencimiento pisa la fecha con "NO APLICA"', async () => {
    const { servicio, prisma } = conUpdate({ id: 1, sinVencimiento: false });
    await servicio.update(1, { sinVencimiento: true, fechaVencimiento: '01/2030' });

    const data = prisma.lote.update.mock.calls[0][0].data;
    expect(data.fechaVencimiento).toBe(TEXTO_SIN_VENCIMIENTO);
    expect(data.fechaVencimientoOrden).toBeNull();
  });

  it('un lote sin vencimiento ignora una fecha suelta si no se desmarca', async () => {
    const { servicio, prisma } = conUpdate({ id: 1, sinVencimiento: true });
    await servicio.update(1, { fechaVencimiento: '01/2030' });

    expect(prisma.lote.update.mock.calls[0][0].data).not.toHaveProperty('fechaVencimiento');
  });

  it('desmarcar sin vencimiento exige una fecha real', async () => {
    const { servicio, prisma } = conUpdate({ id: 1, sinVencimiento: true });
    await expect(servicio.update(1, { sinVencimiento: false })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.lote.update).not.toHaveBeenCalled();

    await servicio.update(1, { sinVencimiento: false, fechaVencimiento: '03/2027' });
    const data = prisma.lote.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ sinVencimiento: false, fechaVencimiento: '03/2027' });
    expect(data.fechaVencimientoOrden).toBeInstanceOf(Date);
  });

  it('al editar, fechaEsMuestreo solo cambia si llega', async () => {
    const { servicio, prisma } = conUpdate({ id: 1, sinVencimiento: false });
    await servicio.update(1, { fechaEsMuestreo: true });
    await servicio.update(1, { numeroLote: 'L-2' });

    expect(prisma.lote.update.mock.calls[0][0].data.fechaEsMuestreo).toBe(true);
    expect(prisma.lote.update.mock.calls[1][0].data).not.toHaveProperty('fechaEsMuestreo');
  });
});
