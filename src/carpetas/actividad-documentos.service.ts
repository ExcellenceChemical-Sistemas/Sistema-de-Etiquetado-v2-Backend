// src/carpetas/actividad-documentos.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../generated/prisma';

/**
 * Qué se registra de cada documento de KPIs/ISO. Ver de qué ruta sale cada una en
 * archivos.controller.ts. Abrir = verlo en el visor del sistema; descargar = recibir
 * el archivo o un enlace que funciona fuera del sistema.
 */
export const ACCIONES_DOCUMENTO = [
  'SUBIDO',
  'ABIERTO',
  'DESCARGADO',
  'ELIMINADO',
  'PASADO_A_OBSOLETO',
  'REVISADO',
  'LEIDO',
] as const;
export type AccionDocumento = (typeof ACCIONES_DOCUMENTO)[number];

/** Lo mínimo del documento que hace falta para registrarlo. */
export interface DocumentoRegistrable {
  id: number;
  nombre: string;
  tipo?: string | null;
  carpetaId: number;
}

export interface FiltrosActividad {
  /** Fechas YYYY-MM-DD en hora de Perú, ambas inclusive. */
  desde?: string;
  hasta?: string;
  usuarioId?: number;
  accion?: AccionDocumento;
  /** Busca en el nombre del documento y en la ruta de la carpeta. */
  buscar?: string;
  pagina?: number;
  porPagina?: number;
}

export const POR_PAGINA_MAXIMO = 5000;

/** Medianoche de Perú (UTC-5, sin horario de verano) de una fecha YYYY-MM-DD. */
export function inicioDelDiaPeru(fecha: string): Date {
  return new Date(`${fecha}T00:00:00-05:00`);
}

/** Arma el `where` de Prisma a partir de los filtros. Exportada para los tests. */
export function construirFiltro(
  f: FiltrosActividad,
): Prisma.RegistroActividadDocumentoWhereInput {
  const where: Prisma.RegistroActividadDocumentoWhereInput = {};
  if (f.desde || f.hasta) {
    where.createdAt = {};
    if (f.desde) where.createdAt.gte = inicioDelDiaPeru(f.desde);
    if (f.hasta) {
      // `hasta` inclusive: hasta la medianoche del día siguiente, sin incluirla.
      const fin = inicioDelDiaPeru(f.hasta);
      fin.setUTCDate(fin.getUTCDate() + 1);
      where.createdAt.lt = fin;
    }
  }
  if (f.usuarioId) where.usuarioId = f.usuarioId;
  if (f.accion) where.accion = f.accion;
  const buscar = f.buscar?.trim();
  if (buscar) {
    where.OR = [
      { archivoNombre: { contains: buscar, mode: 'insensitive' } },
      { carpetaRuta: { contains: buscar, mode: 'insensitive' } },
    ];
  }
  return where;
}

/**
 * Registro de actividad de los documentos de KPIs/ISO: quién subió, abrió,
 * descargó, eliminó o pasó a Obsoleto cada documento, y cuándo. Es evidencia
 * para la ISO, así que es de solo agregar: el sistema no ofrece editar ni borrar
 * filas.
 *
 * Igual que la auditoría de usuarios, una falla al registrar nunca bloquea la
 * acción: queda en el log del servidor y el usuario sigue trabajando.
 */
@Injectable()
export class ActividadDocumentosService {
  private readonly logger = new Logger(ActividadDocumentosService.name);

  constructor(private readonly prisma: PrismaService) {}

  async registrar(
    accion: AccionDocumento,
    documento: DocumentoRegistrable,
    usuario: { id: number; nombre: string },
    detalle?: string | null,
  ): Promise<void> {
    try {
      const { ruta, modulo } = await this.rutaDeCarpeta(documento.carpetaId);
      await this.prisma.registroActividadDocumento.create({
        data: {
          accion,
          archivoId: documento.id,
          archivoNombre: documento.nombre,
          tipoArchivo: documento.tipo ?? null,
          modulo,
          carpetaId: documento.carpetaId,
          carpetaRuta: ruta,
          usuarioId: usuario.id,
          usuarioNombre: usuario.nombre,
          detalle: detalle ?? null,
        },
      });
    } catch (error) {
      this.logger.error(
        `No se pudo registrar la actividad (${accion} sobre documento ${documento.id}): ${error}`,
      );
    }
  }

  /** Igual que `registrar`, buscando el documento por id (rutas que no lo tienen a mano). */
  async registrarPorId(
    accion: AccionDocumento,
    archivoId: number,
    usuario: { id: number; nombre: string },
    detalle?: string | null,
  ): Promise<void> {
    try {
      const archivo = await this.prisma.archivo.findUnique({
        where: { id: archivoId },
        select: { id: true, nombre: true, tipo: true, carpetaId: true },
      });
      if (!archivo) return;
      await this.registrar(accion, archivo, usuario, detalle);
    } catch (error) {
      this.logger.error(
        `No se pudo registrar la actividad (${accion} sobre documento ${archivoId}): ${error}`,
      );
    }
  }

  /** Últimos movimientos primero, paginado y filtrado en la base. */
  async listar(filtros: FiltrosActividad) {
    const porPagina = Math.min(
      Math.max(filtros.porPagina ?? 50, 1),
      POR_PAGINA_MAXIMO,
    );
    const pagina = Math.max(filtros.pagina ?? 1, 1);
    const where = construirFiltro(filtros);
    const [items, total] = await Promise.all([
      this.prisma.registroActividadDocumento.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (pagina - 1) * porPagina,
        take: porPagina,
      }),
      this.prisma.registroActividadDocumento.count({ where }),
    ]);
    return { items, total, pagina, porPagina };
  }

  /** Quiénes aparecen en el registro, para el filtro por usuario (incluye borrados). */
  async usuarios() {
    const filas = await this.prisma.registroActividadDocumento.findMany({
      where: { usuarioId: { not: null } },
      distinct: ['usuarioId'],
      orderBy: [{ usuarioId: 'asc' }, { createdAt: 'desc' }],
      select: { usuarioId: true, usuarioNombre: true },
    });
    return filas
      .map((f) => ({ id: f.usuarioId as number, nombre: f.usuarioNombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  /** "2026 / ISO-SGC-2026 / Obsoleto" y el módulo de la raíz. */
  private async rutaDeCarpeta(
    carpetaId: number,
  ): Promise<{ ruta: string; modulo: string }> {
    const nombres: string[] = [];
    let modulo = '';
    let actualId: number | null = carpetaId;
    // Tope por si algún día quedara un ciclo en los datos: el árbol real tiene 5 niveles.
    for (let i = 0; actualId !== null && i < 20; i++) {
      const carpeta: {
        nombre: string;
        modulo: string;
        carpetaPadreId: number | null;
      } | null = await this.prisma.carpeta.findUnique({
        where: { id: actualId },
        select: { nombre: true, modulo: true, carpetaPadreId: true },
      });
      if (!carpeta) break;
      nombres.unshift(carpeta.nombre);
      modulo = carpeta.modulo;
      actualId = carpeta.carpetaPadreId;
    }
    return {
      ruta: nombres.join(' / ') || `#${carpetaId}`,
      modulo: modulo || '?',
    };
  }
}
