// src/carpetas/archivos.controller.ts
import {
  Controller,
  Post,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Req,
  StreamableFile,
  Header,
  Body,
  Query,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { ArchivosService } from './archivos.service';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { AccesoCarpetaGuard } from '../common/guards/acceso-carpeta.guard';
import { RequiereAccesoCarpeta } from '../common/decorators/requiere-acceso-carpeta.decorator';
import { PasarObsoletoDto } from './dto/pasar-obsoleto.dto';
import { ActividadDocumentosService } from './actividad-documentos.service';
import { MotivoObsoleto } from '../generated/prisma';
import { LecturaDocumentosService } from './lectura-documentos.service';

/** Cómo se lee el motivo en el registro de actividad (mismas palabras que el frontend). */
const MOTIVOS_OBSOLETO: Record<MotivoObsoleto, string> = {
  NUEVA_VERSION: 'Nueva versión',
  ELIMINADO: 'Ya no se usa',
  FUSIONADO: 'Fusionado',
  CAMBIO_CODIGO: 'Cambio de código',
  OTRO: 'Otro',
};

/** El usuario de la sesión, como lo copia el registro de actividad. */
function actor(req: Request): { id: number; nombre: string } {
  const usuario = (req as any).usuario;
  return { id: usuario.id, nombre: usuario.nombre };
}

@Controller()
@UseGuards(SupabaseAuthGuard, AccesoCarpetaGuard)
export class ArchivosController {
  constructor(
    private readonly archivosService: ArchivosService,
    private readonly actividad: ActividadDocumentosService,
    private readonly lectura: LecturaDocumentosService,
  ) {}

  // Cada acción sobre un documento queda en el registro de actividad (evidencia
  // ISO), recién cuando salió bien: un 403 o un 404 no llegan a registrarse.

  @Post('carpetas/:id/archivos')
  @RequiereAccesoCarpeta({ accion: 'crear' }) // :id acá es carpetaId
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async subir(
    @Param('id', ParseIntPipe) carpetaId: number,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    const usuario = (req as any).usuario;
    const archivo = await this.archivosService.subir(
      carpetaId,
      file,
      usuario.id,
    );
    await this.actividad.registrar('SUBIDO', archivo, actor(req));
    return archivo;
  }

  @Post('archivos/:id/obsoleto')
  // Mueve un documento vigente de la raíz de ISO a Obsoleto (no lo borra). Pide
  // `gestionaObsoleto` o esAdmin; ver puedePasarAObsoleto.
  @RequiereAccesoCarpeta({ accion: 'obsoleto', esArchivo: true }) // :id acá es archivoId
  async pasarAObsoleto(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PasarObsoletoDto,
    @Req() req: Request,
  ) {
    const archivo = await this.archivosService.pasarAObsoleto(
      id,
      dto,
      actor(req),
    );
    const motivo = MOTIVOS_OBSOLETO[dto.motivo] ?? dto.motivo;
    const detalle = dto.detalle?.trim();
    await this.actividad.registrar(
      'PASADO_A_OBSOLETO',
      archivo,
      actor(req),
      detalle ? `${motivo}: ${detalle}` : motivo,
    );
    return archivo;
  }

  @Post('archivos/:id/leido')
  // "Lo leí" (confirmación de lectura de un vigente de ISO). Alcanza con poder verlo:
  // confirmar es sobre uno mismo, no cambia el documento. Registra LEIDO la primera vez.
  @RequiereAccesoCarpeta({ accion: 'ver', esArchivo: true }) // :id acá es archivoId
  confirmarLectura(@Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    return this.lectura.confirmar(id, actor(req));
  }

  @Delete('archivos/:id')
  @RequiereAccesoCarpeta({ accion: 'eliminar', esArchivo: true }) // :id acá es archivoId
  async eliminar(@Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    const archivo = await this.archivosService.eliminar(id);
    await this.actividad.registrar('ELIMINADO', archivo, actor(req));
  }

  @Get('archivos/:id/url')
  // La signed URL ES la descarga: funciona sin sesión hasta que vence, así que
  // solo la recibe quien tiene `puedeDescargar` (o esAdmin). El PDF de ISO que se
  // ve sin poder descargarlo va por /contenido.
  @RequiereAccesoCarpeta({ accion: 'descargar', esArchivo: true }) // :id acá es archivoId
  // `?para=ver`: la pide el visor de Word/Excel del sistema, que se registra como
  // "abierto"; sin eso es una descarga. Solo cambia cómo se anota, no el permiso.
  async obtenerUrl(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: Request,
    @Query('para') para?: string,
  ) {
    const url = await this.archivosService.obtenerUrlDescarga(id);
    await this.actividad.registrarPorId(
      para === 'ver' ? 'ABIERTO' : 'DESCARGADO',
      id,
      actor(req),
    );
    // Informativo para el frontend (el guard ya autorizó). `=== true` normaliza el undefined.
    return { url, esPdfIso: (req as any).esPdfIso === true };
  }

  @Get('archivos/:id/contenido')
  // Bytes del PDF para el visor propio, detrás de la sesión: no hay enlace que se
  // pueda copiar y abrir en otro lado. 'abrir' = 'descargar' salvo el PDF de ISO,
  // que alcanza con 'ver' (ver puedeAbrirEnVisor).
  @RequiereAccesoCarpeta({ accion: 'abrir', esArchivo: true }) // :id acá es archivoId
  @Header('Cache-Control', 'private, no-store') // que no quede guardado en la caché del navegador
  async obtenerContenido(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: Request,
  ) {
    const { nombre, contenido } =
      await this.archivosService.obtenerContenidoPdf(id);
    await this.actividad.registrarPorId('ABIERTO', id, actor(req));
    return new StreamableFile(contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
      length: contenido.length,
    });
  }

  @Get('archivos/:id/vista-pdf')
  // Mismo criterio que /url: la vista PDF es otra forma de bajarle el contenido
  // al navegador, igual que el Word o el Excel en sus visores.
  @RequiereAccesoCarpeta({ accion: 'descargar', esArchivo: true }) // :id acá es archivoId
  async obtenerVistaPdf(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: Request,
  ) {
    const url = await this.archivosService.obtenerUrlVistaPdf(id);
    await this.actividad.registrarPorId('ABIERTO', id, actor(req));
    return { url };
  }
}
