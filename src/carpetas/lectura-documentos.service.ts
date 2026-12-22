// src/carpetas/lectura-documentos.service.ts
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ModuloDocumentos } from '../generated/prisma';
import { esRaizIso } from './acceso-documentos.service';
import { ActividadDocumentosService } from './actividad-documentos.service';
import {
  estadoLectura,
  debeLeer,
  type EstadoLectura,
  type Lector,
} from './lectura-documentos';

const PATRON_RAIZ_ISO = /^ISO-SGC-(\d{4})$/;

/** El usuario de la sesión, con su acceso a ISO (lo carga SupabaseAuthGuard). */
export interface UsuarioLector {
  id: number;
  nombre: string;
  accesoIso?: { puedeVer: boolean; puedeEditar: boolean } | null;
}

/**
 * Confirmación de lectura de los documentos vigentes de ISO (los de la raíz
 * `ISO-SGC-<año>`). Lo tiene que leer quien hoy lo puede ver por su acceso a ISO
 * (`AccesoISO.puedeVer`; Word/Excel/PowerPoint además `puedeEditar`), con la cuenta
 * activa. El admin general ve todo por su rol, así que no se le exige salvo que
 * también tenga un acceso a ISO asignado. Lo que se pide leer es siempre del año
 * más nuevo: "Crear año" copia los vigentes, y los del año anterior ya no se usan.
 */
@Injectable()
export class LecturaDocumentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actividad: ActividadDocumentosService,
  ) {}

  /** Quienes tienen que leer los documentos de ISO. */
  async lectores(): Promise<Lector[]> {
    const accesos = await this.prisma.accesoISO.findMany({
      where: { puedeVer: true, usuario: { activo: true } },
      select: {
        puedeEditar: true,
        usuario: { select: { id: true, nombre: true } },
      },
    });
    return accesos.map((a) => ({
      id: a.usuario.id,
      nombre: a.usuario.nombre,
      puedeEditar: a.puedeEditar,
    }));
  }

  /** Raíz ISO del año más nuevo, o null si no hay ninguna. */
  async raizIsoMasNueva(): Promise<{ id: number; anio: number } | null> {
    const raices = await this.prisma.carpeta.findMany({
      where: { carpetaPadreId: null, modulo: ModuloDocumentos.ISO },
      select: { id: true, nombre: true },
    });
    let mejor: { id: number; anio: number } | null = null;
    for (const r of raices) {
      const m = PATRON_RAIZ_ISO.exec(r.nombre);
      if (!m) continue;
      const anio = Number(m[1]);
      if (!mejor || anio > mejor.anio) mejor = { id: r.id, anio };
    }
    return mejor;
  }

  /**
   * "Lo leí". El guard ya comprobó que lo puede ver. Solo documentos vigentes de
   * ISO. Si ya lo había confirmado, queda la fecha de la primera vez.
   */
  async confirmar(archivoId: number, usuario: { id: number; nombre: string }) {
    const archivo = await this.prisma.archivo.findUnique({
      where: { id: archivoId },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        carpetaId: true,
        carpeta: { select: { modulo: true, tipo: true } },
      },
    });
    if (!archivo) throw new NotFoundException('Archivo no encontrado');
    if (!esRaizIso(archivo.carpeta)) {
      throw new BadRequestException(
        'Solo se confirma la lectura de los documentos vigentes de ISO',
      );
    }

    const existente = await this.prisma.confirmacionLectura.findUnique({
      where: {
        archivoId_usuarioId: { archivoId, usuarioId: usuario.id },
      },
      select: { leidoEn: true },
    });
    if (existente) return { archivoId, leidoEn: existente.leidoEn };

    const creada = await this.prisma.confirmacionLectura.create({
      data: { archivoId, usuarioId: usuario.id, usuarioNombre: usuario.nombre },
      select: { leidoEn: true },
    });
    await this.actividad.registrar('LEIDO', archivo, usuario);
    return { archivoId, leidoEn: creada.leidoEn };
  }

  /**
   * Documentos vigentes del año más nuevo que `usuario` tiene que leer y todavía
   * no confirmó. Vacío si no tiene acceso a ISO (incluido el admin sin acceso propio).
   */
  async pendientesDe(usuario: UsuarioLector) {
    const acceso = usuario.accesoIso;
    if (!acceso?.puedeVer) return { raizId: null, documentos: [] };
    const raiz = await this.raizIsoMasNueva();
    if (!raiz) return { raizId: null, documentos: [] };

    const archivos = await this.prisma.archivo.findMany({
      where: {
        carpetaId: raiz.id,
        confirmacionesLectura: { none: { usuarioId: usuario.id } },
      },
      select: { id: true, nombre: true, tipo: true, fechaSubida: true },
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
    });
    const lector: Lector = {
      id: usuario.id,
      nombre: usuario.nombre,
      puedeEditar: acceso.puedeEditar,
    };
    return {
      raizId: raiz.id,
      documentos: archivos.filter((a) => debeLeer(lector, a.tipo)),
    };
  }

  /** Estado de lectura de cada documento (para la lista maestra). */
  async estadoDe(
    archivos: { id: number; tipo: string }[],
  ): Promise<Map<number, EstadoLectura>> {
    const resultado = new Map<number, EstadoLectura>();
    if (!archivos.length) return resultado;
    const [lectores, confirmaciones] = await Promise.all([
      this.lectores(),
      this.prisma.confirmacionLectura.findMany({
        where: { archivoId: { in: archivos.map((a) => a.id) } },
        select: {
          archivoId: true,
          usuarioId: true,
          usuarioNombre: true,
          leidoEn: true,
        },
      }),
    ]);
    for (const a of archivos) {
      resultado.set(
        a.id,
        estadoLectura(
          a.tipo,
          lectores,
          confirmaciones.filter((c) => c.archivoId === a.id),
        ),
      );
    }
    return resultado;
  }

  /** Cuántos documentos le faltan leer a cada persona (año más nuevo). Para el aviso semanal. */
  async pendientesPorUsuario(): Promise<Map<number, number>> {
    const resultado = new Map<number, number>();
    const raiz = await this.raizIsoMasNueva();
    if (!raiz) return resultado;
    const archivos = await this.prisma.archivo.findMany({
      where: { carpetaId: raiz.id },
      select: { id: true, tipo: true },
    });
    const estados = await this.estadoDe(archivos);
    for (const estado of estados.values()) {
      for (const p of estado.pendientes) {
        resultado.set(p.id, (resultado.get(p.id) ?? 0) + 1);
      }
    }
    return resultado;
  }
}
