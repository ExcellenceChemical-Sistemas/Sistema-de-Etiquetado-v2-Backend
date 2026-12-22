// src/carpetas/lista-maestra.service.ts
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ModuloDocumentos, TipoCarpeta } from '../generated/prisma';
import { nombreRaizIso } from './estructura-anual';
import { ActividadDocumentosService } from './actividad-documentos.service';
import { LecturaDocumentosService } from './lectura-documentos.service';
import type { EstadoLectura } from './lectura-documentos';
import {
  estadoRevision,
  proximaRevision,
  type EstadoRevision,
} from './revision-documentos';

const PATRON_RAIZ_ISO = /^ISO-SGC-(\d{4})$/;

/** Año de una raíz `ISO-SGC-<año>`, o null si el nombre no sigue el formato. */
export function anioDeRaizIso(nombre: string): number | null {
  const m = PATRON_RAIZ_ISO.exec(nombre);
  return m ? Number(m[1]) : null;
}

export interface DocumentoListaMaestra {
  id: number;
  nombre: string;
  tipo: string;
  fechaSubida: Date;
  subidoPor: string;
}

export interface DocumentoVigenteListaMaestra extends DocumentoListaMaestra {
  ultimaRevisionEn: Date | null;
  ultimaRevisionPorNombre: string | null;
  proximaRevision: Date;
  estadoRevision: EstadoRevision;
  /** Quiénes lo tienen que leer, quiénes confirmaron y quiénes faltan. */
  lectura: EstadoLectura;
}

export interface DocumentoObsoletoListaMaestra extends DocumentoListaMaestra {
  obsoletoEn: Date | null;
  motivoObsoleto: string | null;
  detalleObsoleto: string | null;
  obsoletoPorNombre: string | null;
}

/**
 * Lista maestra de documentos del SGC (ISO 9001 7.5): qué documentos de ISO
 * están vigentes en un año (los de la raíz `ISO-SGC-<año>`) y cuáles pasaron a
 * Obsoleto. Solo nombres y datos de control, nunca el contenido: por eso la ve
 * también el Admin de KPIs, igual que el registro de actividad.
 */
@Injectable()
export class ListaMaestraService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actividad: ActividadDocumentosService,
    private readonly lectura: LecturaDocumentosService,
  ) {}

  /** Años que tienen raíz ISO, del más nuevo al más viejo. */
  async anios(): Promise<number[]> {
    const raices = await this.prisma.carpeta.findMany({
      where: { carpetaPadreId: null, modulo: ModuloDocumentos.ISO },
      select: { nombre: true },
    });
    return raices
      .map((r) => anioDeRaizIso(r.nombre))
      .filter((a): a is number => a !== null)
      .sort((a, b) => b - a);
  }

  /** Sin `anio`, el más nuevo que exista. 404 si no hay ninguno o no existe ese. */
  async obtener(anio?: number) {
    const anios = await this.anios();
    const elegido = anio ?? anios[0];
    if (elegido === undefined || !anios.includes(elegido)) {
      throw new NotFoundException(
        anio
          ? `No existe la documentación ISO de ${anio}`
          : 'No hay documentación ISO',
      );
    }

    const raiz = await this.prisma.carpeta.findFirst({
      where: {
        carpetaPadreId: null,
        modulo: ModuloDocumentos.ISO,
        nombre: nombreRaizIso(elegido),
      },
      select: { id: true },
    });
    if (!raiz)
      throw new NotFoundException(
        `No existe la documentación ISO de ${elegido}`,
      );

    const select = {
      id: true,
      nombre: true,
      tipo: true,
      fechaSubida: true,
      subidoPor: { select: { nombre: true } },
      obsoletoEn: true,
      motivoObsoleto: true,
      detalleObsoleto: true,
      obsoletoPorNombre: true,
      ultimaRevisionEn: true,
      ultimaRevisionPorNombre: true,
    } as const;

    const [vigentes, obsoletos] = await Promise.all([
      this.prisma.archivo.findMany({
        where: { carpetaId: raiz.id },
        select,
        orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.archivo.findMany({
        where: {
          carpeta: { carpetaPadreId: raiz.id, tipo: TipoCarpeta.OBSOLETO },
        },
        select,
        orderBy: [
          { obsoletoEn: { sort: 'desc', nulls: 'last' } },
          { nombre: 'asc' },
        ],
      }),
    ]);

    const base = (a: (typeof vigentes)[number]): DocumentoListaMaestra => ({
      id: a.id,
      nombre: a.nombre,
      tipo: a.tipo,
      fechaSubida: a.fechaSubida,
      subidoPor: a.subidoPor.nombre,
    });

    const lecturas = await this.lectura.estadoDe(vigentes);
    const sinLectura: EstadoLectura = {
      requeridos: 0,
      confirmados: 0,
      pendientes: [],
      confirmaciones: [],
    };

    const ahora = new Date();
    return {
      anio: elegido,
      anios,
      vigentes: vigentes.map((a): DocumentoVigenteListaMaestra => {
        const proxima = proximaRevision(a);
        return {
          ...base(a),
          ultimaRevisionEn: a.ultimaRevisionEn,
          ultimaRevisionPorNombre: a.ultimaRevisionPorNombre,
          proximaRevision: proxima,
          estadoRevision: estadoRevision(proxima, ahora),
          lectura: lecturas.get(a.id) ?? sinLectura,
        };
      }),
      obsoletos: obsoletos.map((a): DocumentoObsoletoListaMaestra => ({
        ...base(a),
        obsoletoEn: a.obsoletoEn,
        motivoObsoleto: a.motivoObsoleto,
        detalleObsoleto: a.detalleObsoleto,
        obsoletoPorNombre: a.obsoletoPorNombre,
      })),
    };
  }

  /**
   * Marca un documento vigente de ISO como revisado hoy: la próxima revisión pasa
   * a ser dentro de un año. Solo documentos de la raíz `ISO-SGC-<año>` (lo que ya
   * está en Obsoleto o en KPIs no se revisa). Queda en el registro de actividad.
   */
  async marcarRevisado(
    archivoId: number,
    usuario: { id: number; nombre: string },
    observacion?: string,
  ) {
    const archivo = await this.prisma.archivo.findUnique({
      where: { id: archivoId },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        carpetaId: true,
        carpeta: { select: { carpetaPadreId: true, modulo: true } },
      },
    });
    if (!archivo) throw new NotFoundException('Documento no encontrado');
    if (
      archivo.carpeta.modulo !== ModuloDocumentos.ISO ||
      archivo.carpeta.carpetaPadreId !== null
    ) {
      throw new BadRequestException(
        'Solo se revisan los documentos vigentes de ISO (los de la carpeta del año)',
      );
    }

    const ahora = new Date();
    const actualizado = await this.prisma.archivo.update({
      where: { id: archivoId },
      data: {
        ultimaRevisionEn: ahora,
        ultimaRevisionPorId: usuario.id,
        ultimaRevisionPorNombre: usuario.nombre,
      },
      select: { fechaSubida: true, ultimaRevisionEn: true },
    });

    const texto = observacion?.trim();
    await this.actividad.registrar(
      'REVISADO',
      archivo,
      usuario,
      texto ? texto : null,
    );

    const proxima = proximaRevision(actualizado);
    return {
      id: archivo.id,
      ultimaRevisionEn: actualizado.ultimaRevisionEn,
      ultimaRevisionPorNombre: usuario.nombre,
      proximaRevision: proxima,
      estadoRevision: estadoRevision(proxima, ahora),
    };
  }

  /**
   * Cuántos documentos vigentes del año más nuevo tienen la revisión vencida o por
   * vencer. Solo el año más nuevo: "Crear año" copia los vigentes, así que los del
   * año anterior son copias que ya no se mantienen y avisarían dos veces.
   */
  async resumenRevision(ahora: Date = new Date()) {
    const [anio] = await this.anios();
    if (anio === undefined) return { vencidos: 0, porVencer: 0 };
    const docs = await this.prisma.archivo.findMany({
      where: {
        carpeta: {
          carpetaPadreId: null,
          modulo: ModuloDocumentos.ISO,
          nombre: nombreRaizIso(anio),
        },
      },
      select: { fechaSubida: true, ultimaRevisionEn: true },
    });
    let vencidos = 0;
    let porVencer = 0;
    for (const d of docs) {
      const estado = estadoRevision(proximaRevision(d), ahora);
      if (estado === 'VENCIDA') vencidos++;
      else if (estado === 'POR_VENCER') porVencer++;
    }
    return { vencidos, porVencer };
  }
}
