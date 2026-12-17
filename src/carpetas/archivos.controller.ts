// src/carpetas/archivos.controller.ts
import {
  Controller, Post, Delete, Get, Param, ParseIntPipe,
  UploadedFile, UseGuards, UseInterceptors, Req, StreamableFile, Header, Body,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { ArchivosService } from './archivos.service';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { AccesoCarpetaGuard } from '../common/guards/acceso-carpeta.guard';
import { RequiereAccesoCarpeta } from '../common/decorators/requiere-acceso-carpeta.decorator';
import { PasarObsoletoDto } from './dto/pasar-obsoleto.dto';

@Controller()
@UseGuards(SupabaseAuthGuard, AccesoCarpetaGuard)
export class ArchivosController {
  constructor(private readonly archivosService: ArchivosService) {}

  @Post('carpetas/:id/archivos')
  @RequiereAccesoCarpeta({ accion: 'crear' }) // :id acá es carpetaId
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  subir(
    @Param('id', ParseIntPipe) carpetaId: number,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    const usuario = (req as any).usuario;
    return this.archivosService.subir(carpetaId, file, usuario.id);
  }

  @Post('archivos/:id/obsoleto')
  // Mueve un documento vigente de la raíz de ISO a Obsoleto (no lo borra). Pide
  // `gestionaObsoleto` o esAdmin; ver puedePasarAObsoleto.
  @RequiereAccesoCarpeta({ accion: 'obsoleto', esArchivo: true }) // :id acá es archivoId
  pasarAObsoleto(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PasarObsoletoDto,
    @Req() req: Request,
  ) {
    const usuario = (req as any).usuario;
    return this.archivosService.pasarAObsoleto(id, dto, { id: usuario.id, nombre: usuario.nombre });
  }

  @Delete('archivos/:id')
  @RequiereAccesoCarpeta({ accion: 'eliminar', esArchivo: true }) // :id acá es archivoId
  eliminar(@Param('id', ParseIntPipe) id: number) {
    return this.archivosService.eliminar(id);
  }

  @Get('archivos/:id/url')
  // La signed URL ES la descarga: funciona sin sesión hasta que vence, así que
  // solo la recibe quien tiene `puedeDescargar` (o esAdmin). El PDF de ISO que se
  // ve sin poder descargarlo va por /contenido.
  @RequiereAccesoCarpeta({ accion: 'descargar', esArchivo: true }) // :id acá es archivoId
  async obtenerUrl(@Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    const url = await this.archivosService.obtenerUrlDescarga(id);
    // Informativo para el frontend (el guard ya autorizó). `=== true` normaliza el undefined.
    return { url, esPdfIso: (req as any).esPdfIso === true };
  }

  @Get('archivos/:id/contenido')
  // Bytes del PDF para el visor propio, detrás de la sesión: no hay enlace que se
  // pueda copiar y abrir en otro lado. 'abrir' = 'descargar' salvo el PDF de ISO,
  // que alcanza con 'ver' (ver puedeAbrirEnVisor).
  @RequiereAccesoCarpeta({ accion: 'abrir', esArchivo: true }) // :id acá es archivoId
  @Header('Cache-Control', 'private, no-store') // que no quede guardado en la caché del navegador
  async obtenerContenido(@Param('id', ParseIntPipe) id: number) {
    const { nombre, contenido } = await this.archivosService.obtenerContenidoPdf(id);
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
  async obtenerVistaPdf(@Param('id', ParseIntPipe) id: number) {
    return { url: await this.archivosService.obtenerUrlVistaPdf(id) };
  }
}
