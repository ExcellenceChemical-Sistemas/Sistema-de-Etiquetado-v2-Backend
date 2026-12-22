import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../notificaciones/push.service';
import { LecturaDocumentosService } from './lectura-documentos.service';
import { mensajeAvisoLectura } from './lectura-documentos';

/**
 * Aviso semanal (lunes 8:15 hora Perú) a cada persona que tiene documentos ISO
 * pendientes de leer, con cuántos. Una notificación por persona y por semana; a
 * quien no le falta nada no le llega nada. Igual que el aviso de revisión, la
 * campana es la fuente de verdad y el push es mejor esfuerzo. Nunca lanza.
 */
@Injectable()
export class AvisoLecturaService {
  private readonly logger = new Logger(AvisoLecturaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lectura: LecturaDocumentosService,
    private readonly push: PushService,
  ) {}

  @Cron('15 8 * * 1', { timeZone: 'America/Lima' })
  async avisar(ahora: Date = new Date()) {
    try {
      const pendientes = await this.lectura.pendientesPorUsuario();
      if (!pendientes.size) return;

      // Dedupe por persona: si el proceso reinicia el mismo lunes, no repite.
      const haceSeisDias = new Date(ahora.getTime() - 6 * 24 * 60 * 60 * 1000);
      const yaAvisados = await this.prisma.notificacion.findMany({
        where: {
          tipo: 'LECTURA_PENDIENTE',
          createdAt: { gte: haceSeisDias },
          usuarioId: { in: [...pendientes.keys()] },
        },
        select: { usuarioId: true },
      });
      const avisados = new Set(yaAvisados.map((n) => n.usuarioId));

      let enviados = 0;
      for (const [usuarioId, cantidad] of pendientes) {
        if (avisados.has(usuarioId)) continue;
        const mensaje = mensajeAvisoLectura(cantidad);
        if (!mensaje) continue;
        await this.prisma.notificacion.create({
          data: { usuarioId, tipo: 'LECTURA_PENDIENTE', mensaje },
        });
        await this.push.enviarA([usuarioId], {
          titulo: 'Documentos ISO por leer',
          cuerpo: mensaje,
          url: '/kpis',
        });
        enviados++;
      }
      if (enviados) {
        this.logger.log(`Aviso de lectura pendiente a ${enviados} usuario(s)`);
      }
    } catch (error) {
      this.logger.error(`No se pudo enviar el aviso de lectura: ${error}`);
    }
  }
}
