// src/carpetas/carpetas.module.ts
import { Module } from '@nestjs/common';
import { CarpetasController } from './carpetas.controller';
import { CarpetasService } from './carpetas.service';
import { ArchivosController } from './archivos.controller';
import { ArchivosService } from './archivos.service';
import { SupabaseStorageService } from '../storage/supabase-storage.service';
import { AccesoDocumentosService } from './acceso-documentos.service';
import { AccesoCarpetaGuard } from '../common/guards/acceso-carpeta.guard';
import { AniosKpisController } from './anios-kpis.controller';
import { AniosKpisService } from './anios-kpis.service';
import { ActividadDocumentosController } from './actividad-documentos.controller';
import { ActividadDocumentosService } from './actividad-documentos.service';

@Module({
  controllers: [CarpetasController, ArchivosController, AniosKpisController, ActividadDocumentosController],
  providers: [
    CarpetasService,
    ArchivosService,
    AniosKpisService,
    ActividadDocumentosService,
    SupabaseStorageService,
    AccesoDocumentosService,
    AccesoCarpetaGuard,
  ],
})
export class CarpetasModule {}