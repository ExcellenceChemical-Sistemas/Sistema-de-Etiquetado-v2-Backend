// src/carpetas/anios-kpis.service.ts
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import {
  buscarRaicesAnio,
  crearArbolAnio,
  nombreRaizIso,
} from './estructura-anual';
import { esConvertible, rutaVistaPdf } from './conversion-pdf';
import { ModuloDocumentos, TipoCarpeta } from '../generated/prisma';

export type ResultadoEliminado = {
  anio: number;
  documentosBorrados: number;
};

/**
 * Acciones del registro de actividad que muestran que alguien trabajó en el año:
 * subir, pasar a Obsoleto, marcar revisado o confirmar la lectura. Abrir o descargar no cuentan (no
 * cambian nada), y lo que copia "Crear año" no se registra.
 */
const ACCIONES_CON_TRABAJO = [
  'SUBIDO',
  'PASADO_A_OBSOLETO',
  'REVISADO',
  'LEIDO',
];

/** Año de una raíz (`2026` en KPIs, `ISO-SGC-2026` en ISO), o null. */
function anioDeRaiz(raiz: {
  nombre: string;
  modulo: ModuloDocumentos;
}): number | null {
  const m =
    raiz.modulo === ModuloDocumentos.KPIS
      ? /^(\d{4})$/.exec(raiz.nombre)
      : /^ISO-SGC-(\d{4})$/.exec(raiz.nombre);
  return m ? Number(m[1]) : null;
}

export type ResultadoClonado = {
  anio: number;
  anioOrigen: number;
  raizKpisId: number;
  raizIsoId: number;
  documentosCopiados: number;
};

/**
 * Cambio de año (fase 7 del plan): en un solo paso crea el árbol del año nuevo
 * y traslada los documentos ISO vigentes del año anterior.
 *
 * Qué se copia y qué no:
 * - Árbol completo (`estructura-anual.ts`, el mismo que usa el seed): los 8
 *   procesos con sus períodos y RI/DS, y `ISO-SGC-<anio>/Obsoleto`.
 * - Los archivos de la RAÍZ de `ISO-SGC-<origen>`: son los documentos vigentes
 *   del SGC y siguen vigentes el año siguiente. Copia física en Storage (objeto
 *   nuevo), así borrar o reemplazar uno en 2027 no toca el de 2026.
 * - NO se copian los RI/DS de KPIs (son la medición de cada período, el año
 *   nuevo arranca vacío) ni el contenido de Obsoleto (queda en su año como
 *   historial).
 *
 * El archivo copiado conserva `nombre`, `tipo`, `subidoPorId`, `fechaSubida`, la última revisión
 * y las confirmaciones de lectura del original: es el mismo documento, no una subida nueva.
 */
@Injectable()
export class AniosKpisService {
  private readonly logger = new Logger(AniosKpisService.name);
  /**
   * Dos clics seguidos (o dos admins a la vez) pasarían los dos el chequeo de
   * "el año ya existe" antes de que alguno cree la raíz, y quedarían dos
   * árboles iguales. Alcanza con un candado en memoria: el backend corre en
   * una sola instancia.
   */
  private enCurso = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SupabaseStorageService,
  ) {}

  async clonarAnio(
    anio: number,
    anioOrigen = anio - 1,
  ): Promise<ResultadoClonado> {
    if (anioOrigen >= anio) {
      throw new BadRequestException(
        'El año de origen tiene que ser anterior al año a crear',
      );
    }
    if (this.enCurso) {
      throw new ConflictException(
        'Ya hay un cambio de año en curso, esperá a que termine',
      );
    }
    this.enCurso = true;
    try {
      return await this.clonar(anio, anioOrigen);
    } finally {
      this.enCurso = false;
    }
  }

  private async clonar(
    anio: number,
    anioOrigen: number,
  ): Promise<ResultadoClonado> {
    const destino = await buscarRaicesAnio(this.prisma, anio);
    if (destino.raizKpis || destino.raizIso) {
      throw new ConflictException(`El año ${anio} ya existe`);
    }

    const { raizIso: raizIsoOrigen } = await buscarRaicesAnio(
      this.prisma,
      anioOrigen,
    );
    if (!raizIsoOrigen) {
      throw new NotFoundException(
        `No existe la carpeta ${nombreRaizIso(anioOrigen)} de la que copiar los documentos`,
      );
    }

    const vigentes = await this.prisma.archivo.findMany({
      where: { carpetaId: raizIsoOrigen.id },
      orderBy: { nombre: 'asc' },
    });

    // ~130 inserts contra la base remota: el timeout por defecto (5s) queda justo.
    const { raizKpisId, raizIsoId } = await this.prisma.$transaction(
      (tx) => crearArbolAnio(tx, anio),
      { timeout: 30_000 },
    );

    // Storage no entra en la transacción de la base: si una copia falla a la
    // mitad, se deshace a mano lo ya hecho para no dejar un año a medias, que
    // además bloquearía el reintento (el chequeo de arriba daría 409).
    const pathsCopiados: string[] = [];
    try {
      for (const archivo of vigentes) {
        pathsCopiados.push(
          await this.storage.copiarDocumento(
            archivo.storagePath,
            raizIsoId,
            'ISO',
            archivo.nombre,
          ),
        );
      }

      await this.prisma.archivo.createMany({
        data: vigentes.map((archivo, i) => ({
          carpetaId: raizIsoId,
          nombre: archivo.nombre,
          tipo: archivo.tipo,
          storagePath: pathsCopiados[i],
          subidoPorId: archivo.subidoPorId,
          fechaSubida: archivo.fechaSubida,
          // La revisión anual sigue corriendo desde la misma fecha en el año nuevo.
          ultimaRevisionEn: archivo.ultimaRevisionEn,
          ultimaRevisionPorId: archivo.ultimaRevisionPorId,
          ultimaRevisionPorNombre: archivo.ultimaRevisionPorNombre,
        })),
      });

      // Las confirmaciones de lectura pasan con el documento: es el mismo
      // documento, quien ya lo leyó no lo tiene que volver a leer por el cambio de año.
      if (vigentes.length) {
        const confirmaciones = await this.prisma.confirmacionLectura.findMany({
          where: { archivoId: { in: vigentes.map((a) => a.id) } },
          select: {
            archivoId: true,
            usuarioId: true,
            usuarioNombre: true,
            leidoEn: true,
          },
        });
        if (confirmaciones.length) {
          const copias = await this.prisma.archivo.findMany({
            where: { carpetaId: raizIsoId },
            select: { id: true, storagePath: true },
          });
          const idPorPath = new Map(copias.map((c) => [c.storagePath, c.id]));
          const copiaDe = new Map(
            vigentes.map((a, i) => [a.id, idPorPath.get(pathsCopiados[i])]),
          );
          await this.prisma.confirmacionLectura.createMany({
            data: confirmaciones
              .filter((c) => copiaDe.get(c.archivoId) !== undefined)
              .map((c) => ({
                archivoId: copiaDe.get(c.archivoId)!,
                usuarioId: c.usuarioId,
                usuarioNombre: c.usuarioNombre,
                leidoEn: c.leidoEn,
              })),
          });
        }
      }
    } catch (e) {
      await this.deshacer(anio, [raizKpisId, raizIsoId], pathsCopiados);
      throw e;
    }

    this.logger.log(
      `Año ${anio} creado desde ${anioOrigen}: KPIS #${raizKpisId}, ISO #${raizIsoId}, ` +
        `${vigentes.length} documento(s) ISO copiados`,
    );

    return {
      anio,
      anioOrigen,
      raizKpisId,
      raizIsoId,
      documentosCopiados: vigentes.length,
    };
  }

  /**
   * Deshace un "Crear año" hecho por error. Para no perder trabajo real, solo se
   * puede si:
   * - es el año más nuevo y queda al menos otro (nunca se borra el único año);
   * - nadie trabajó en él: ningún archivo en sus indicadores ni en su Obsoleto, y
   *   ninguna subida, paso a Obsoleto ni revisión en el registro de actividad.
   *   Los documentos ISO que copió "Crear año" se borran con el año (son copias:
   *   el original sigue en el año anterior).
   * Primero la base (las raíces arrastran el árbol y sus archivos, onDelete:
   * Cascade) y después Storage, de mejor esfuerzo: un objeto que quede suelto no
   * lo ve nadie, en cambio una fila sin su objeto daría error al abrirla.
   */
  async eliminarAnio(anio: number): Promise<ResultadoEliminado> {
    if (this.enCurso) {
      throw new ConflictException(
        'Ya hay un cambio de año en curso, esperá a que termine',
      );
    }
    this.enCurso = true;
    try {
      return await this.eliminar(anio);
    } finally {
      this.enCurso = false;
    }
  }

  private async eliminar(anio: number): Promise<ResultadoEliminado> {
    const raices = await this.prisma.carpeta.findMany({
      where: { carpetaPadreId: null },
      select: { id: true, nombre: true, modulo: true },
    });
    const anios = [
      ...new Set(raices.map(anioDeRaiz).filter((a): a is number => a !== null)),
    ].sort((a, b) => b - a);
    const delAnio = raices.filter((r) => anioDeRaiz(r) === anio);
    if (!delAnio.length) {
      throw new NotFoundException(`No existe el año ${anio}`);
    }
    if (anios[0] !== anio) {
      throw new BadRequestException(
        `Solo se puede eliminar el año más nuevo (${anios[0]})`,
      );
    }
    if (anios.length === 1) {
      throw new BadRequestException('Es el único año: no se puede eliminar');
    }

    // Todo el árbol del año, nivel por nivel.
    const carpetas: {
      id: number;
      modulo: ModuloDocumentos;
      tipo: TipoCarpeta | null;
    }[] = [];
    let nivel = delAnio.map((r) => r.id);
    const raizIds = [...nivel];
    while (nivel.length) {
      const hijas = await this.prisma.carpeta.findMany({
        where: { carpetaPadreId: { in: nivel } },
        select: { id: true, modulo: true, tipo: true },
      });
      carpetas.push(...hijas);
      nivel = hijas.map((c) => c.id);
    }
    const carpetaIds = [...raizIds, ...carpetas.map((c) => c.id)];

    const archivos = await this.prisma.archivo.findMany({
      where: { carpetaId: { in: carpetaIds } },
      select: { id: true, nombre: true, storagePath: true, carpetaId: true },
    });
    const raizIso = delAnio.find((r) => r.modulo === ModuloDocumentos.ISO);
    const fueraDeLaRaizIso = archivos.filter(
      (a) => a.carpetaId !== raizIso?.id,
    );
    if (fueraDeLaRaizIso.length) {
      throw new ConflictException(
        `El año ${anio} tiene ${fueraDeLaRaizIso.length} documento(s) en sus indicadores o en Obsoleto: no se elimina`,
      );
    }

    const trabajo = await this.prisma.registroActividadDocumento.count({
      where: {
        accion: { in: ACCIONES_CON_TRABAJO },
        OR: [
          { carpetaId: { in: carpetaIds } },
          { archivoId: { in: archivos.map((a) => a.id) } },
        ],
      },
    });
    if (trabajo > 0) {
      throw new ConflictException(
        `En el año ${anio} ya se subieron, revisaron o pasaron a Obsoleto documentos: no se elimina`,
      );
    }

    await this.prisma.carpeta.deleteMany({ where: { id: { in: raizIds } } });

    // Solo los objetos que ninguna otra fila usa (por si alguno no fuera copia).
    const paths = archivos.map((a) => a.storagePath);
    const enUso = paths.length
      ? await this.prisma.archivo.findMany({
          where: { storagePath: { in: paths } },
          select: { storagePath: true },
        })
      : [];
    const usados = new Set(enUso.map((a) => a.storagePath));
    for (const archivo of archivos) {
      if (usados.has(archivo.storagePath)) continue;
      const borrar = [archivo.storagePath];
      if (esConvertible(archivo.nombre))
        borrar.push(rutaVistaPdf(archivo.storagePath));
      for (const path of borrar) {
        try {
          await this.storage.deleteDocumento(path);
        } catch (e) {
          this.logger.error(
            `Eliminar ${anio}: no se pudo borrar ${path} de Storage`,
            e as Error,
          );
        }
      }
    }

    this.logger.log(
      `Año ${anio} eliminado: raíces ${raizIds.join(', ')}, ${archivos.length} documento(s) copiados borrados`,
    );
    return { anio, documentosBorrados: archivos.length };
  }

  /**
   * Mejor esfuerzo, nunca lanza: el error que importa es el original. Borrar
   * las raíces arrastra todo el árbol y sus archivos (onDelete: Cascade).
   */
  private async deshacer(anio: number, raices: number[], paths: string[]) {
    for (const path of paths) {
      try {
        await this.storage.deleteDocumento(path);
      } catch (e) {
        this.logger.error(
          `Clonado ${anio}: no se pudo borrar la copia ${path}`,
          e as Error,
        );
      }
    }
    try {
      await this.prisma.carpeta.deleteMany({ where: { id: { in: raices } } });
    } catch (e) {
      this.logger.error(
        `Clonado ${anio}: no se pudieron borrar las raíces ${raices.join(', ')}; ` +
          'revisarlas a mano antes de reintentar',
        e as Error,
      );
    }
  }
}
