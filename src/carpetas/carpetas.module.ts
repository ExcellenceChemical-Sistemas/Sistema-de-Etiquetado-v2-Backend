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

@Module({
  controllers: [CarpetasController, ArchivosController, AniosKpisController],
  providers: [
    CarpetasService,
    ArchivosService,
    AniosKpisService,
    SupabaseStorageService,
    AccesoDocumentosService,
    AccesoCarpetaGuard,
  ],
})
export class CarpetasModule {}