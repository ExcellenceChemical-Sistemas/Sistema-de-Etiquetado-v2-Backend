// src/carpetas/archivos.service.ts
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { exigirFirma } from '../common/firma-archivo';
import { TipoArchivoDocumento, TipoCarpeta } from '../generated/prisma';
import { convertirAPdf, esConvertible, rutaVistaPdf } from './conversion-pdf';
import { carpetaAceptaDocumentos } from './estructura-anual';
import { esRaizIso } from './acceso-documentos.service';
import { PasarObsoletoDto } from './dto/pasar-obsoleto.dto';

function inferirTipoArchivo(mimetype: string): TipoArchivoDocumento {
  if (mimetype === 'application/pdf') return TipoArchivoDocumento.PDF;
  if (
    mimetype === 'application/msword' ||
    mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) return TipoArchivoDocumento.WORD;
  if (
    mimetype === 'application/vnd.ms-excel' ||
    mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) return TipoArchivoDocumento.EXCEL;
  if (
    mimetype === 'application/vnd.ms-powerpoint' ||
    mimetype === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) return TipoArchivoDocumento.POWERPOINT;
  throw new BadRequestException(
    'Tipo de archivo no soportado (solo PDF, Word, Excel o PowerPoint)',
  );
}

@Injectable()
export class ArchivosService {
  private readonly logger = new Logger(ArchivosService.name);
  /** Conversiones en curso por storagePath: dos pedidos del mismo archivo esperan la misma. */
  private readonly convirtiendo = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SupabaseStorageService,
  ) {}

  async subir(carpetaId: number, file: Express.Multer.File, usuarioId: number) {
    const carpeta = await this.prisma.carpeta.findUnique({ where: { id: carpetaId } });
    if (!carpeta) throw new NotFoundException('Carpeta no encontrada');
    if (!carpetaAceptaDocumentos(carpeta)) {
      throw new BadRequestException(
        'En esta carpeta no se suben documentos: entrá a RI o DS del período que corresponde',
      );
    }

    const tipo = inferirTipoArchivo(file.mimetype);
    exigirFirma(file);
    const storagePath = await this.storage.uploadDocumento(carpetaId, carpeta.modulo, file);

    return this.prisma.archivo.create({
      data: {
        carpetaId,
        nombre: file.originalname,
        tipo,
        storagePath,
        subidoPorId: usuarioId,
      },
    });
  }

  /**
   * Mueve un documento vigente de la raíz de ISO a la carpeta Obsoleto de su año.
   * Es el mismo archivo (mismo storagePath, mismo `subidoPor` y `fechaSubida`): solo
   * cambia de carpeta y guarda motivo, quién y cuándo. El permiso lo valida el guard
   * (`puedePasarAObsoleto`); acá se revalida que siga en la raíz por si dos personas
   * lo pasan a la vez.
   */
  async pasarAObsoleto(
    archivoId: number,
    dto: PasarObsoletoDto,
    usuario: { id: number; nombre: string },
  ) {
    const archivo = await this.prisma.archivo.findUnique({
      where: { id: archivoId },
      include: { carpeta: true },
    });
    if (!archivo) throw new NotFoundException('Documento no encontrado');
    if (!esRaizIso(archivo.carpeta)) {
      throw new BadRequestException('Solo se pasan a Obsoleto los documentos vigentes de ISO');
    }

    const obsoleto = await this.prisma.carpeta.findFirst({
      where: { carpetaPadreId: archivo.carpetaId, tipo: TipoCarpeta.OBSOLETO },
    });
    if (!obsoleto) throw new NotFoundException('Este año de ISO no tiene carpeta Obsoleto');

    const detalle = dto.detalle?.trim();
    return this.prisma.archivo.update({
      where: { id: archivoId },
      data: {
        carpetaId: obsoleto.id,
        obsoletoEn: new Date(),
        motivoObsoleto: dto.motivo,
        detalleObsoleto: detalle ? detalle : null,
        obsoletoPorId: usuario.id,
        obsoletoPorNombre: usuario.nombre,
      },
    });
  }

  async eliminar(archivoId: number) {
    const archivo = await this.prisma.archivo.findUnique({ where: { id: archivoId } });
    if (!archivo) throw new NotFoundException('Archivo no encontrado');

    await this.storage.deleteDocumento(archivo.storagePath);
    await this.prisma.archivo.delete({ where: { id: archivoId } });
    // La vista PDF de un PowerPoint, si la hubo. No bloquea: sin el original y
    // sin la fila nadie más la puede pedir.
    if (esConvertible(archivo.nombre)) {
      await this.storage.deleteDocumento(rutaVistaPdf(archivo.storagePath)).catch(() => undefined);
    }
    // Lo que había, para el registro de actividad (la fila ya no existe).
    return archivo;
  }

  async obtenerUrlDescarga(archivoId: number) {
    const archivo = await this.prisma.archivo.findUnique({ where: { id: archivoId } });
    if (!archivo) throw new NotFoundException('Archivo no encontrado');

    return this.storage.getSignedUrlDocumento(archivo.storagePath);
  }

  /**
   * Bytes de un PDF para el visor propio. Los sirve el backend (con la sesión del
   * usuario) en vez de entregar una URL firmada de Storage, que cualquiera podía
   * copiar de la pestaña Network y abrir sin sesión mientras no venciera.
   * Solo PDF: Word, Excel y PowerPoint se ven con `puedeDescargar` y siguen por /url.
   */
  async obtenerContenidoPdf(archivoId: number): Promise<{ nombre: string; contenido: Buffer }> {
    const archivo = await this.prisma.archivo.findUnique({ where: { id: archivoId } });
    if (!archivo) throw new NotFoundException('Archivo no encontrado');
    if (archivo.tipo !== TipoArchivoDocumento.PDF) {
      throw new BadRequestException('Solo los PDF se abren por esta vía');
    }
    return { nombre: archivo.nombre, contenido: await this.storage.descargarDocumento(archivo.storagePath) };
  }

  /**
   * URL firmada del PDF de un PowerPoint, para verlo en el visor de PDF. La
   * primera vez lo convierte con LibreOffice y lo guarda junto al original;
   * las siguientes solo firma el que ya está.
   */
  async obtenerUrlVistaPdf(archivoId: number) {
    const archivo = await this.prisma.archivo.findUnique({ where: { id: archivoId } });
    if (!archivo) throw new NotFoundException('Archivo no encontrado');
    if (archivo.tipo !== TipoArchivoDocumento.POWERPOINT || !esConvertible(archivo.nombre)) {
      throw new BadRequestException('Solo las presentaciones de PowerPoint se ven como PDF');
    }

    const ruta = rutaVistaPdf(archivo.storagePath);
    if (!(await this.storage.existeDocumento(ruta))) {
      let enCurso = this.convirtiendo.get(ruta);
      if (!enCurso) {
        enCurso = this.generarVistaPdf(archivo.storagePath, archivo.nombre, ruta).finally(() =>
          this.convirtiendo.delete(ruta),
        );
        this.convirtiendo.set(ruta, enCurso);
      }
      await enCurso;
    }
    return this.storage.getSignedUrlDocumento(ruta);
  }

  private async generarVistaPdf(storagePath: string, nombre: string, ruta: string) {
    const original = await this.storage.descargarDocumento(storagePath);
    let pdf: Buffer;
    try {
      pdf = await convertirAPdf(original, nombre);
    } catch (e) {
      this.logger.error(`No se pudo convertir "${nombre}" a PDF: ${(e as Error).message}`);
      throw new InternalServerErrorException(
        'No se pudo preparar la presentación para verla. Probá descargarla.',
      );
    }
    await this.storage.subirVistaPdf(ruta, pdf);
  }
}
