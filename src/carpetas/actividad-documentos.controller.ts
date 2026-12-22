// src/carpetas/actividad-documentos.controller.ts
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { EsAdminKpisGuard } from '../common/guards/es-admin-kpis.guard';
import { ActividadDocumentosService } from './actividad-documentos.service';
import { FiltrosActividadDto } from './dto/filtros-actividad.dto';

/**
 * Lectura del registro de actividad de documentos de KPIs/ISO. Lo ven el Admin
 * general y el Admin de KPIs (quien gestiona los accesos es quien tiene que poder
 * revisar qué se hizo con ellos y mostrárselo al auditor). Solo lectura: no hay
 * ruta para editar ni borrar filas.
 *
 * Va en su propio controller (y no en `carpetas/...`) porque CarpetasController
 * tiene `GET /carpetas/:id` y ArchivosController exige acceso a una carpeta.
 */
@Controller('documentos/actividad')
@UseGuards(SupabaseAuthGuard, EsAdminKpisGuard)
export class ActividadDocumentosController {
  constructor(private readonly actividad: ActividadDocumentosService) {}

  @Get()
  listar(@Query() filtros: FiltrosActividadDto) {
    return this.actividad.listar(filtros);
  }

  @Get('usuarios')
  usuarios() {
    return this.actividad.usuarios();
  }
}
