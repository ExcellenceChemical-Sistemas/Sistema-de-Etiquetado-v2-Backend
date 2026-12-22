// src/carpetas/lista-maestra.controller.ts
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { EsAdminKpisGuard } from '../common/guards/es-admin-kpis.guard';
import { ListaMaestraService } from './lista-maestra.service';
import { FiltroListaMaestraDto } from './dto/filtro-lista-maestra.dto';

/**
 * Lista maestra de documentos ISO. Mismo acceso que el registro de actividad
 * (esAdmin y esAdminKpis): muestra nombres y datos de control, no el contenido.
 * Controller propio por la misma razón que ActividadDocumentosController.
 */
@Controller('documentos/lista-maestra')
@UseGuards(SupabaseAuthGuard, EsAdminKpisGuard)
export class ListaMaestraController {
  constructor(private readonly listaMaestra: ListaMaestraService) {}

  @Get()
  obtener(@Query() filtro: FiltroListaMaestraDto) {
    return this.listaMaestra.obtener(filtro.anio);
  }
}
