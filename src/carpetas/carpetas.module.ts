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
import { ListaMaestraController } from './lista-maestra.controller';
import { ListaMaestraService } from './lista-maestra.service';
import { AvisoRevisionService } from './aviso-revision.service';
import { LecturaDocumentosController } from './lectura-documentos.controller';
import { LecturaDocumentosService } from './lectura-documentos.service';
import { AvisoLecturaService } from './aviso-lectura.service';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';

@Module({
  imports: [NotificacionesModule],
  controllers: [
    CarpetasController,
    ArchivosController,
    AniosKpisController,
    ActividadDocumentosController,
    ListaMaestraController,
    LecturaDocumentosController,
  ],
  providers: [
    CarpetasService,
    ArchivosService,
    AniosKpisService,
    ActividadDocumentosService,
    ListaMaestraService,
    AvisoRevisionService,
    LecturaDocumentosService,
    AvisoLecturaService,
    SupabaseStorageService,
    AccesoDocumentosService,
    AccesoCarpetaGuard,
  ],
})
export class CarpetasModule {}
