// src/carpetas/lista-maestra.controller.ts
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { EsAdminKpisGuard } from '../common/guards/es-admin-kpis.guard';
import { ListaMaestraService } from './lista-maestra.service';
import {
  FiltroListaMaestraDto,
  MarcarRevisadoDto,
} from './dto/filtro-lista-maestra.dto';

/**
 * Lista maestra de documentos ISO. Mismo acceso que el registro de actividad
 * (esAdmin y esAdminKpis): muestra nombres y datos de control, no el contenido.
 * Controller propio por la misma razón que ActividadDocumentosController.
 *
 * Marcar un documento como revisado también es de ellos: es un dato de control
 * del SGC (como la lista misma), no una edición del contenido.
 */
@Controller('documentos/lista-maestra')
@UseGuards(SupabaseAuthGuard, EsAdminKpisGuard)
export class ListaMaestraController {
  constructor(private readonly listaMaestra: ListaMaestraService) {}

  @Get()
  obtener(@Query() filtro: FiltroListaMaestraDto) {
    return this.listaMaestra.obtener(filtro.anio);
  }

  @Post(':archivoId/revisado')
  marcarRevisado(
    @Param('archivoId', ParseIntPipe) archivoId: number,
    @Body() dto: MarcarRevisadoDto,
    @Req() req: Request,
  ) {
    const { usuario } = req as Request & {
      usuario: { id: number; nombre: string };
    };
    return this.listaMaestra.marcarRevisado(
      archivoId,
      { id: usuario.id, nombre: usuario.nombre },
      dto.observacion,
    );
  }
}
