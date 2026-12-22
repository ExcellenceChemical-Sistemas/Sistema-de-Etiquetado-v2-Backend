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
 * El archivo copiado conserva `nombre`, `tipo`, `subidoPorId`, `fechaSubida` y la última revisión
 * del original: es el mismo documento, no una subida nueva.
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
