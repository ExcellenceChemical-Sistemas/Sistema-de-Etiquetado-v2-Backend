// src/carpetas/anios-kpis.controller.ts
import {
  Body,
  Controller,
  Delete,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AniosKpisService } from './anios-kpis.service';
import { ClonarAnioDto } from './dto/clonar-anio.dto';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { EsAdminGuard } from '../common/guards/es-admin.guard';

/**
 * Controller aparte de CarpetasController a propósito: ese lleva
 * AccesoCarpetaGuard a nivel de clase, que es por carpeta, y crear un año no
 * es una acción sobre una carpeta existente.
 *
 * Solo esAdmin: crea contenido (copia documentos) en todo el módulo.
 * esAdminKpis gestiona accesos, no contenido, así que no alcanza.
 */
@Controller('carpetas/anios')
@UseGuards(SupabaseAuthGuard, EsAdminGuard)
export class AniosKpisController {
  constructor(private readonly aniosKpisService: AniosKpisService) {}

  @Post()
  clonar(@Body() dto: ClonarAnioDto) {
    return this.aniosKpisService.clonarAnio(dto.anio, dto.anioOrigen);
  }

  /** Deshace un "Crear año" hecho por error; ver las condiciones en el service. */
  @Delete(':anio')
  eliminar(@Param('anio', ParseIntPipe) anio: number) {
    return this.aniosKpisService.eliminarAnio(anio);
  }
}
