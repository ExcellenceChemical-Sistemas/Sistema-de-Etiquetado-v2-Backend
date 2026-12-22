import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import {
  LecturaDocumentosService,
  type UsuarioLector,
} from './lectura-documentos.service';

/**
 * Los documentos ISO que le faltan leer a quien pregunta. Solo pide sesión: la
 * respuesta sale del usuario del token (sus propios pendientes) y de su acceso a
 * ISO, así que nadie ve los de otro. Confirmar es `POST /archivos/:id/leido`.
 */
@Controller('documentos/lecturas')
@UseGuards(SupabaseAuthGuard)
export class LecturaDocumentosController {
  constructor(private readonly lectura: LecturaDocumentosService) {}

  @Get('pendientes')
  pendientes(@Req() req: Request) {
    const { usuario } = req as Request & { usuario: UsuarioLector };
    return this.lectura.pendientesDe(usuario);
  }
}
