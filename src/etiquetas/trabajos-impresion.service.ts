import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { calcularTara } from './tara';
import { PrismaService } from '../prisma/prisma.service';
import { GenerarEtiquetaDto } from './dto/generar-etiqueta.dto';
import { ActualizarEstadoTrabajoDto } from './dto/actualizar-estado-trabajo.dto';

// Plantillas "completa": 10x6, 10x8.5 y 20x10. Piden proveedor, usan el código del producto y la fecha de ingreso.
const ARCHIVOS_COMPLETA = [
  'completa-rombo.hbs',
  'completa-rombo-85.hbs',
  'completa-rombo-20x10.hbs',
];
const esCompleta = (archivo: string) => ARCHIVOS_COMPLETA.includes(archivo);

interface DatosEtiqueta {
  lote: {
    numeroLote: string;
    fechaFabricacion: string;
    fechaVencimiento: string;
    fechaEsMuestreo: boolean;
    coaUrl: string | null;
    producto: { nombre: string; codigo: string | null; nfpaSalud: number | null; nfpaInflamabilidad: number | null; nfpaReactividad: number | null };
    fabricante: { nombre: string };
  };
  plantilla: { archivo: string };
  proveedor?: { nombre: string } | null;
  pesoBruto: string;
  unidadBruto: string;
  cantidadNeta: string | null;
  unidadNeta: string;
  tara: string | null;
  proforma: string;
  fechaIngreso?: string | null;
}

// Lo que el agente necesita para dibujar (y luego imprimir) una etiqueta.
function datosParaAgente(t: DatosEtiqueta, qrUrl: string | null) {
  return {
    plantillaArchivo: t.plantilla.archivo,
    producto: t.lote.producto.nombre,
    numeroLote: t.lote.numeroLote,
    fabricante: t.lote.fabricante.nombre,
    fechaFabricacion: t.lote.fechaFabricacion,
    fechaVencimiento: t.lote.fechaVencimiento,
    // La plantilla rotula la primera fecha "F. MUESTREO" en vez de "F. FABRICACIÓN".
    // Un agente viejo lo ignora y sigue imprimiendo bien las dos fechas.
    fechaEsMuestreo: t.lote.fechaEsMuestreo,
    pesoBruto: t.pesoBruto,
    unidadBruto: t.unidadBruto,
    cantidadNeta: t.cantidadNeta,
    unidadNeta: t.unidadNeta,
    tara: t.tara,
    proforma: t.proforma,
    nfpaSalud: t.lote.producto.nfpaSalud,
    nfpaInflamabilidad: t.lote.producto.nfpaInflamabilidad,
    nfpaReactividad: t.lote.producto.nfpaReactividad,
    coaValidado: !!t.lote.coaUrl,
    proveedor: t.proveedor?.nombre ?? null,
    codigo: t.lote.producto.codigo ?? null,
    fechaIngreso: t.fechaIngreso ?? null, // si es null, la plantilla dibuja una línea para llenarla a mano
    qrUrl,
  };
}

@Injectable()
export class TrabajosImpresionService {
  constructor(private prisma: PrismaService) {}

  private async validarCompleta(
    archivo: string,
    codigo: string | null | undefined,
    proveedorId?: number,
  ) {
    if (!esCompleta(archivo)) return null;
    if (!codigo?.trim())
      throw new BadRequestException(
        'Este producto no tiene código de producto. Regístralo en Productos antes de imprimir esta plantilla.',
      );
    if (!proveedorId)
      throw new BadRequestException('Selecciona un proveedor para esta plantilla.');
    const proveedor = await this.prisma.proveedor.findUnique({ where: { id: proveedorId } });
    if (!proveedor)
      throw new NotFoundException(`Proveedor con id ${proveedorId} no encontrado`);
    return proveedor;
  }

  async crear(dto: GenerarEtiquetaDto, creadoPorId: number) {
    const [lote, plantilla] = await Promise.all([
      this.prisma.lote.findUnique({
        where: { id: dto.loteId },
        include: { producto: { select: { densidad: true, codigo: true } } },
      }),
      this.prisma.plantilla.findUnique({ where: { id: dto.plantillaId } }),
    ]);

    if (!lote)
      throw new NotFoundException(`Lote con id ${dto.loteId} no encontrado`);
    if (!plantilla)
      throw new NotFoundException(
        `Plantilla con id ${dto.plantillaId} no encontrada`,
      );

    const proveedor = await this.validarCompleta(
      plantilla.archivo,
      lote.producto.codigo,
      dto.proveedorId,
    );

    const trabajo = await this.prisma.trabajoImpresion.create({
      data: {
        loteId: dto.loteId,
        plantillaId: dto.plantillaId,
        pesoBruto: dto.pesoBruto,
        unidadBruto: dto.unidadBruto,
        cantidadNeta: dto.cantidadNeta,
        unidadNeta: dto.unidadNeta,
        tara: calcularTara(
          dto.pesoBruto,
          dto.unidadBruto,
          dto.cantidadNeta,
          dto.unidadNeta,
          lote.producto.densidad,
        ),
        token: randomBytes(12).toString('base64url'),
        proforma: esCompleta(plantilla.archivo) ? ' ' : dto.proforma,
        proveedorId: proveedor?.id ?? null,
        fechaIngreso: esCompleta(plantilla.archivo) ? dto.fechaIngreso ?? null : null,
        creadoPorId,
      },
    });

    return { trabajoId: trabajo.id };
  }

  // Historial de etiquetas: las más recientes primero. Se limita para no traer
  // toda la tabla; el filtrado fino se hace en el frontend.
  async listarHistorial(limite = 1000) {
    return this.prisma.trabajoImpresion.findMany({
      orderBy: { createdAt: 'desc' },
      take: limite,
      select: {
        id: true,
        estado: true,
        mensajeError: true,
        createdAt: true,
        pesoBruto: true,
        unidadBruto: true,
        cantidadNeta: true,
        unidadNeta: true,
        tara: true,
        proforma: true,
        token: true,
        escaneos: true,
        ultimoEscaneoAt: true,
        coaVistas: true,
        coaDescargas: true,
        fdsVistas: true,
        plantilla: { select: { nombre: true } },
        creadoPor: { select: { nombre: true } },
        lote: {
          select: {
            numeroLote: true,
            producto: { select: { nombre: true } },
            fabricante: { select: { nombre: true } },
          },
        },
      },
    });
  }

  async listarPendientes() {
    const pendientes = await this.prisma.trabajoImpresion.findMany({
      where: { estado: 'PENDIENTE' },
      orderBy: { createdAt: 'asc' },
      include: {
        lote: { include: { producto: true, fabricante: true } },
        plantilla: true,
        proveedor: true,
      },
    });

    return pendientes.map((t) => ({
      id: t.id,
      ...datosParaAgente(t, t.token ? `${process.env.FRONTEND_URL}/e/${t.token}` : null),
    }));
  }

  // Los mismos datos que recibe el agente para imprimir, pero sin guardar nada:
  // sirven para dibujar una vista previa. El QR apunta a una página de muestra.
  async datosVistaPrevia(dto: GenerarEtiquetaDto) {
    const [lote, plantilla] = await Promise.all([
      this.prisma.lote.findUnique({
        where: { id: dto.loteId },
        include: { producto: true, fabricante: true },
      }),
      this.prisma.plantilla.findUnique({ where: { id: dto.plantillaId } }),
    ]);
    if (!lote) throw new NotFoundException(`Lote con id ${dto.loteId} no encontrado`);
    if (!plantilla) throw new NotFoundException(`Plantilla con id ${dto.plantillaId} no encontrada`);

    const proveedor = await this.validarCompleta(plantilla.archivo, lote.producto.codigo, dto.proveedorId);

    return datosParaAgente(
      {
        lote,
        plantilla,
        pesoBruto: dto.pesoBruto,
        unidadBruto: dto.unidadBruto,
        cantidadNeta: dto.cantidadNeta ?? null,
        unidadNeta: dto.unidadNeta,
        tara: calcularTara(
          dto.pesoBruto,
          dto.unidadBruto,
          dto.cantidadNeta,
          dto.unidadNeta,
          lote.producto.densidad,
        ),
        proforma: esCompleta(plantilla.archivo) ? ' ' : dto.proforma,
        proveedor,
        fechaIngreso: esCompleta(plantilla.archivo) ? dto.fechaIngreso ?? null : null,
      },
      `${process.env.FRONTEND_URL}/e/vista-previa`,
    );
  }

  async actualizarEstado(id: number, dto: ActualizarEstadoTrabajoDto) {
    const trabajo = await this.prisma.trabajoImpresion.findUnique({
      where: { id },
    });
    if (!trabajo) throw new NotFoundException(`Trabajo ${id} no encontrado`);
    return this.prisma.trabajoImpresion.update({
      where: { id },
      data: { estado: dto.estado, mensajeError: dto.mensajeError ?? null },
    });
  }

  /**
   * Solo lo consulta quien lo creo, o un `esAdmin`. Sin este chequeo cualquier
   * autenticado podia recorrer ids ajenos y leer el estado de trabajos que no
   * son suyos. No le saca nada al flujo real: el frontend hace polling del
   * trabajo que el mismo acaba de encolar.
   *
   * Un trabajo ajeno responde 404, no 403: un 403 confirmaria que ese id
   * existe, que es justo lo que no queremos filtrar. Desde afuera, ajeno e
   * inexistente quedan indistinguibles.
   */
  async obtenerEstado(id: number, usuario: { id: number; esAdmin: boolean }) {
    const trabajo = await this.prisma.trabajoImpresion.findUnique({
      where: { id },
      select: { id: true, estado: true, mensajeError: true, creadoPorId: true },
    });
    if (!trabajo) throw new NotFoundException(`Trabajo ${id} no encontrado`);
    if (!usuario.esAdmin && trabajo.creadoPorId !== usuario.id) {
      throw new NotFoundException(`Trabajo ${id} no encontrado`);
    }

    // Se arma la respuesta campo por campo en vez de devolver `trabajo`:
    // `creadoPorId` se trajo solo para el chequeo de pertenencia y no tiene que
    // salir. La forma queda igual que antes del fix, asi que el frontend no
    // necesita ningun ajuste.
    return {
      id: trabajo.id,
      estado: trabajo.estado,
      mensajeError: trabajo.mensajeError,
    };
  }
}
