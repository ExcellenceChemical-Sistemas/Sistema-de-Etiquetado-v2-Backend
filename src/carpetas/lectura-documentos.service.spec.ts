import { BadRequestException, NotFoundException } from '@nestjs/common';
import { LecturaDocumentosService } from './lectura-documentos.service';

function crearEntorno() {
  const prisma: any = {
    accesoISO: {
      findMany: jest.fn(async () => [
        { puedeEditar: false, usuario: { id: 1, nombre: 'Ana' } },
        { puedeEditar: true, usuario: { id: 2, nombre: 'Beto' } },
      ]),
    },
    carpeta: {
      findMany: jest.fn(async () => [
        { id: 10, nombre: 'ISO-SGC-2026' },
        { id: 20, nombre: 'ISO-SGC-2027' },
        { id: 99, nombre: 'Borrador' },
      ]),
    },
    archivo: {
      findUnique: jest.fn(),
      findMany: jest.fn(async () => [
        { id: 5, nombre: 'Manual.pdf', tipo: 'PDF', fechaSubida: new Date() },
        {
          id: 6,
          nombre: 'Formato.xlsx',
          tipo: 'EXCEL',
          fechaSubida: new Date(),
        },
      ]),
    },
    confirmacionLectura: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(async () => ({
        leidoEn: new Date('2026-12-22T15:00:00Z'),
      })),
      findMany: jest.fn(async () => [
        {
          archivoId: 5,
          usuarioId: 2,
          usuarioNombre: 'Beto',
          leidoEn: new Date(),
        },
      ]),
    },
  };
  const actividad = { registrar: jest.fn(async () => undefined) };
  const servicio = new LecturaDocumentosService(prisma, actividad as any);
  return { servicio, prisma, actividad };
}

const vigente = {
  id: 5,
  nombre: 'Manual.pdf',
  tipo: 'PDF',
  carpetaId: 20,
  carpeta: { modulo: 'ISO', tipo: 'ANIO' },
};

describe('LecturaDocumentosService.confirmar', () => {
  const ana = { id: 1, nombre: 'Ana' };

  it('guarda la confirmación y la registra como LEIDO', async () => {
    const e = crearEntorno();
    e.prisma.archivo.findUnique.mockResolvedValueOnce(vigente);
    const r = await e.servicio.confirmar(5, ana);
    expect(e.prisma.confirmacionLectura.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { archivoId: 5, usuarioId: 1, usuarioNombre: 'Ana' },
      }),
    );
    expect(e.actividad.registrar).toHaveBeenCalledWith('LEIDO', vigente, ana);
    expect(r.leidoEn).toEqual(new Date('2026-12-22T15:00:00Z'));
  });

  it('si ya lo había confirmado, devuelve la primera fecha y no registra de nuevo', async () => {
    const e = crearEntorno();
    e.prisma.archivo.findUnique.mockResolvedValueOnce(vigente);
    e.prisma.confirmacionLectura.findUnique.mockResolvedValueOnce({
      leidoEn: new Date('2026-06-01T15:00:00Z'),
    });
    const r = await e.servicio.confirmar(5, ana);
    expect(r.leidoEn).toEqual(new Date('2026-06-01T15:00:00Z'));
    expect(e.prisma.confirmacionLectura.create).not.toHaveBeenCalled();
    expect(e.actividad.registrar).not.toHaveBeenCalled();
  });

  it('400 fuera de la raíz de ISO (Obsoleto, KPIs)', async () => {
    const e = crearEntorno();
    e.prisma.archivo.findUnique.mockResolvedValueOnce({
      ...vigente,
      carpeta: { modulo: 'ISO', tipo: 'OBSOLETO' },
    });
    await expect(e.servicio.confirmar(5, ana)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('404 si no existe', async () => {
    const e = crearEntorno();
    e.prisma.archivo.findUnique.mockResolvedValueOnce(null);
    await expect(e.servicio.confirmar(5, ana)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('LecturaDocumentosService.pendientesDe', () => {
  it('del año más nuevo, sin los ya confirmados y sin lo que no ve', async () => {
    const e = crearEntorno();
    const r = await e.servicio.pendientesDe({
      id: 1,
      nombre: 'Ana',
      accesoIso: { puedeVer: true, puedeEditar: false },
    });
    expect(r.raizId).toBe(20);
    expect(e.prisma.archivo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          carpetaId: 20,
          confirmacionesLectura: { none: { usuarioId: 1 } },
        },
      }),
    );
    // El Excel no lo ve (no edita), así que no se le pide.
    expect(r.documentos.map((d) => d.id)).toEqual([5]);
  });

  it('nada para quien no tiene acceso a ISO (ni el admin sin acceso propio)', async () => {
    const e = crearEntorno();
    const r = await e.servicio.pendientesDe({
      id: 9,
      nombre: 'Admin',
      accesoIso: null,
    });
    expect(r).toEqual({ raizId: null, documentos: [] });
    expect(e.prisma.archivo.findMany).not.toHaveBeenCalled();
  });
});

describe('LecturaDocumentosService.pendientesPorUsuario', () => {
  it('cuenta lo que le falta a cada uno en el año más nuevo', async () => {
    const e = crearEntorno();
    const r = await e.servicio.pendientesPorUsuario();
    // Manual.pdf: Ana falta, Beto leyó. Formato.xlsx: solo Beto (edita), falta.
    expect([...r.entries()].sort()).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('lectores: solo cuentas activas con puedeVer en ISO', async () => {
    const e = crearEntorno();
    await e.servicio.lectores();
    expect(e.prisma.accesoISO.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { puedeVer: true, usuario: { activo: true } },
      }),
    );
  });
});
