import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { AniosKpisService } from './anios-kpis.service';
import { MESES, PROCESOS, SEMESTRES, TRIMESTRES, periodosDe } from './estructura-anual';

/**
 * Base en memoria con lo mínimo que usa el clonado: carpetas (con raíces por
 * nombre/módulo) y archivos. `$transaction(fn)` le pasa la misma base como tx.
 */
function crearEntorno(opciones: { fallaCopiaN?: number } = {}) {
  let siguienteId = 1000;
  const carpetas: any[] = [
    { id: 191, nombre: 'ISO-SGC-2026', carpetaPadreId: null, modulo: 'ISO', tipo: 'ANIO' },
    { id: 1, nombre: '2026', carpetaPadreId: null, modulo: 'KPIS', tipo: 'ANIO' },
    { id: 192, nombre: 'Obsoleto', carpetaPadreId: 191, modulo: 'ISO', tipo: 'OBSOLETO' },
    { id: 6, nombre: 'DS', carpetaPadreId: 1, modulo: 'KPIS', tipo: 'DS' },
  ];
  const fecha = new Date('2026-03-10T15:00:00Z');
  const archivos: any[] = [
    { id: 3, carpetaId: 191, nombre: 'Manual de calidad.pdf', tipo: 'PDF', storagePath: 'iso/carpeta-191/1-a-Manual-de-calidad.pdf', subidoPorId: 7, fechaSubida: fecha },
    { id: 4, carpetaId: 191, nombre: 'Procedimiento.docx', tipo: 'WORD', storagePath: 'iso/carpeta-191/2-b-Procedimiento.docx', subidoPorId: 8, fechaSubida: fecha },
    { id: 5, carpetaId: 192, nombre: 'Viejo.pdf', tipo: 'PDF', storagePath: 'iso/carpeta-192/viejo.pdf', subidoPorId: 7, fechaSubida: fecha },
    { id: 7, carpetaId: 6, nombre: 'DS enero.xlsx', tipo: 'EXCEL', storagePath: 'kpis/carpeta-6/ds.xlsx', subidoPorId: 7, fechaSubida: fecha },
  ];

  const confirmaciones: any[] = [
    { archivoId: 3, usuarioId: 21, usuarioNombre: 'María', leidoEn: new Date('2026-05-02T14:00:00Z') },
    { archivoId: 5, usuarioId: 21, usuarioNombre: 'María', leidoEn: new Date('2026-05-02T14:00:00Z') },
  ];

  const coincide = (c: any, where: any) =>
    Object.entries(where).every(([k, v]) => c[k] === v);

  const prisma: any = {
    carpeta: {
      findFirst: jest.fn(async ({ where }: any) => carpetas.find((c) => coincide(c, where)) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const c = { id: siguienteId++, carpetaPadreId: null, tipo: null, proceso: null, ...data };
        carpetas.push(c);
        return c;
      }),
      createMany: jest.fn(async ({ data }: any) => {
        for (const d of data) carpetas.push({ id: siguienteId++, ...d });
        return { count: data.length };
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const ids: number[] = where.id.in;
        // cascada simplificada: alcanza con sacar las raíces para el test
        for (const id of ids) carpetas.splice(carpetas.findIndex((c) => c.id === id), 1);
        return { count: ids.length };
      }),
    },
    archivo: {
      findMany: jest.fn(async ({ where }: any) =>
        archivos.filter((a) => a.carpetaId === where.carpetaId).sort((a, b) => a.nombre.localeCompare(b.nombre)),
      ),
      createMany: jest.fn(async ({ data }: any) => {
        for (const d of data) archivos.push({ id: siguienteId++, ...d });
        return { count: data.length };
      }),
    },
    confirmacionLectura: {
      findMany: jest.fn(async ({ where }: any) =>
        confirmaciones.filter((c) => where.archivoId.in.includes(c.archivoId)),
      ),
      createMany: jest.fn(async ({ data }: any) => {
        confirmaciones.push(...data);
        return { count: data.length };
      }),
    },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };

  let copias = 0;
  const storage: any = {
    copiarDocumento: jest.fn(async (_origen: string, carpetaId: number, modulo: string, nombre: string) => {
      copias++;
      if (copias === opciones.fallaCopiaN) throw new Error('Storage caído');
      return `${modulo.toLowerCase()}/carpeta-${carpetaId}/copia-${copias}-${nombre}`;
    }),
    deleteDocumento: jest.fn(async () => undefined),
  };

  const servicio = new AniosKpisService(prisma, storage);
  return { servicio, prisma, storage, carpetas, archivos, confirmaciones };
}

describe('AniosKpisService.clonarAnio', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it('crea el árbol completo del año nuevo', async () => {
    const { servicio, carpetas } = crearEntorno();
    const r = await servicio.clonarAnio(2027);

    const raizKpis = carpetas.find((c) => c.id === r.raizKpisId);
    const raizIso = carpetas.find((c) => c.id === r.raizIsoId);
    expect(raizKpis).toMatchObject({ nombre: '2027', modulo: 'KPIS', tipo: 'ANIO', carpetaPadreId: null });
    expect(raizIso).toMatchObject({ nombre: 'ISO-SGC-2027', modulo: 'ISO', tipo: 'ANIO', carpetaPadreId: null });

    const procesos = carpetas.filter((c) => c.tipo === 'PROCESO');
    expect(procesos).toHaveLength(8);
    const periodosEsperados = PROCESOS.reduce((n, p) => n + periodosDe(p.periodicidad).length, 0);
    expect(periodosEsperados).toBe(4 * MESES.length + 2 * TRIMESTRES.length + 2 * SEMESTRES.length);
    expect(carpetas.filter((c) => c.tipo === 'PERIODO')).toHaveLength(periodosEsperados);
    // Los RI/DS nuevos (la base ya traía un DS de 2026)
    expect(carpetas.filter((c) => c.tipo === 'RI')).toHaveLength(periodosEsperados);
    expect(carpetas.filter((c) => c.tipo === 'DS')).toHaveLength(periodosEsperados + 1);
    expect(carpetas.filter((c) => c.tipo === 'OBSOLETO' && c.carpetaPadreId === r.raizIsoId)).toHaveLength(1);
  });

  it('copia solo los documentos de la raíz ISO, conservando sus datos', async () => {
    const { servicio, archivos, storage } = crearEntorno();
    const r = await servicio.clonarAnio(2027);

    expect(r.documentosCopiados).toBe(2);
    const copiados = archivos.filter((a) => a.carpetaId === r.raizIsoId);
    expect(copiados.map((a) => a.nombre)).toEqual(['Manual de calidad.pdf', 'Procedimiento.docx']);
    expect(copiados[0]).toMatchObject({ tipo: 'PDF', subidoPorId: 7, fechaSubida: new Date('2026-03-10T15:00:00Z') });
    expect(copiados[1]).toMatchObject({ tipo: 'WORD', subidoPorId: 8 });

    // Copia física: objeto nuevo, nunca el mismo path del original
    expect(storage.copiarDocumento).toHaveBeenCalledWith(
      'iso/carpeta-191/1-a-Manual-de-calidad.pdf', r.raizIsoId, 'ISO', 'Manual de calidad.pdf',
    );
    for (const a of copiados) expect(a.storagePath).toContain(`carpeta-${r.raizIsoId}/`);

    // Ni Obsoleto ni los DS de KPIs
    expect(archivos.filter((a) => a.nombre === 'Viejo.pdf')).toHaveLength(1);
    expect(archivos.filter((a) => a.nombre === 'DS enero.xlsx')).toHaveLength(1);
  });

  it('pasa las confirmaciones de lectura a la copia (no las de Obsoleto)', async () => {
    const { servicio, archivos, confirmaciones } = crearEntorno();
    const r = await servicio.clonarAnio(2027);
    const manual = archivos.find((a) => a.carpetaId === r.raizIsoId && a.nombre === 'Manual de calidad.pdf');
    const nuevas = confirmaciones.filter((c) => c.archivoId === manual.id);
    expect(nuevas).toEqual([
      { archivoId: manual.id, usuarioId: 21, usuarioNombre: 'María', leidoEn: new Date('2026-05-02T14:00:00Z') },
    ]);
    expect(confirmaciones).toHaveLength(3);
  });

  it('acepta un año de origen explícito', async () => {
    const { servicio } = crearEntorno();
    await expect(servicio.clonarAnio(2028, 2026)).resolves.toMatchObject({ anio: 2028, anioOrigen: 2026 });
  });

  it('409 si el año ya existe, sin crear nada', async () => {
    const { servicio, prisma } = crearEntorno();
    await expect(servicio.clonarAnio(2026, 2025)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.carpeta.create).not.toHaveBeenCalled();
  });

  it('409 si existe solo una de las dos raíces (año a medias)', async () => {
    const { servicio, carpetas } = crearEntorno();
    carpetas.push({ id: 500, nombre: '2027', carpetaPadreId: null, modulo: 'KPIS', tipo: 'ANIO' });
    await expect(servicio.clonarAnio(2027)).rejects.toBeInstanceOf(ConflictException);
  });

  it('404 si no existe la raíz ISO del año de origen', async () => {
    const { servicio, prisma } = crearEntorno();
    await expect(servicio.clonarAnio(2030)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.carpeta.create).not.toHaveBeenCalled();
  });

  it('400 si el origen no es anterior al destino', async () => {
    const { servicio } = crearEntorno();
    await expect(servicio.clonarAnio(2027, 2027)).rejects.toBeInstanceOf(BadRequestException);
    await expect(servicio.clonarAnio(2027, 2028)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('si falla una copia, deshace las copias hechas y el árbol, y permite reintentar', async () => {
    const { servicio, storage, prisma, carpetas, archivos } = crearEntorno({ fallaCopiaN: 2 });
    await expect(servicio.clonarAnio(2027)).rejects.toThrow('Storage caído');

    expect(storage.deleteDocumento).toHaveBeenCalledTimes(1);
    expect(storage.deleteDocumento.mock.calls[0][0]).toContain('copia-1-');
    expect(prisma.carpeta.deleteMany).toHaveBeenCalledTimes(1);
    expect(carpetas.find((c) => c.nombre === '2027' || c.nombre === 'ISO-SGC-2027')).toBeUndefined();
    expect(prisma.archivo.createMany).not.toHaveBeenCalled();
    expect(archivos).toHaveLength(4);

    // El tercer intento de copia ya no falla: el año queda creado.
    await expect(servicio.clonarAnio(2027)).resolves.toMatchObject({ documentosCopiados: 2 });
  });

  it('rechaza un segundo clonado mientras otro está en curso', async () => {
    const { servicio, prisma } = crearEntorno();
    let liberar!: () => void;
    const original = prisma.$transaction;
    // solo el primer $transaction queda esperando; los siguientes, normales
    prisma.$transaction = jest.fn(async (fn: any) => {
      prisma.$transaction = original;
      await new Promise<void>((r) => (liberar = r));
      return original(fn);
    });

    const primero = servicio.clonarAnio(2027);
    await new Promise((r) => setImmediate(r));
    await expect(servicio.clonarAnio(2028, 2026)).rejects.toBeInstanceOf(ConflictException);
    liberar();
    await expect(primero).resolves.toMatchObject({ anio: 2027 });
    // El candado se libera al terminar
    await expect(servicio.clonarAnio(2028, 2026)).resolves.toMatchObject({ anio: 2028 });
  });
});
