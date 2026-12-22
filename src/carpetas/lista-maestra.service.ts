// src/carpetas/lista-maestra.service.ts
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ModuloDocumentos, TipoCarpeta } from '../generated/prisma';
import { nombreRaizIso } from './estructura-anual';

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
  constructor(private readonly prisma: PrismaService) {}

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

    return {
      anio: elegido,
      anios,
      vigentes: vigentes.map(base),
      obsoletos: obsoletos.map((a): DocumentoObsoletoListaMaestra => ({
        ...base(a),
        obsoletoEn: a.obsoletoEn,
        motivoObsoleto: a.motivoObsoleto,
        detalleObsoleto: a.detalleObsoleto,
        obsoletoPorNombre: a.obsoletoPorNombre,
      })),
    };
  }
}
