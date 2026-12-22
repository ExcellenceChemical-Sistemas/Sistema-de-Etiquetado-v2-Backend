// src/carpetas/aviso-revision.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../notificaciones/push.service';
import { ListaMaestraService } from './lista-maestra.service';
import { mensajeAvisoRevision } from './revision-documentos';

/**
 * Aviso semanal (lunes 8:10 hora Perú) de documentos ISO con la revisión anual
 * vencida o por vencer, a quienes ven la lista maestra (esAdmin y esAdminKpis).
 * Uno solo por semana, con el total, para no llenar la campana: mientras siga
 * habiendo algo pendiente vuelve a avisar el lunes siguiente. Si no hay nada, no
 * manda nada. Igual que las alertas de pedidos, la campana es la fuente de verdad y
 * el push es mejor esfuerzo.
 */
@Injectable()
export class AvisoRevisionService {
  private readonly logger = new Logger(AvisoRevisionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly listaMaestra: ListaMaestraService,
    private readonly push: PushService,
  ) {}

  @Cron('10 8 * * 1', { timeZone: 'America/Lima' })
  async avisar(ahora: Date = new Date()) {
    try {
      // Dedupe: si el proceso reinicia el mismo lunes, no avisa dos veces.
      const haceSeisDias = new Date(ahora.getTime() - 6 * 24 * 60 * 60 * 1000);
      const yaEnviado = await this.prisma.notificacion.findFirst({
        where: {
          tipo: 'REVISION_DOCUMENTOS',
          createdAt: { gte: haceSeisDias },
        },
        select: { id: true },
      });
      if (yaEnviado) return;

      const { vencidos, porVencer } =
        await this.listaMaestra.resumenRevision(ahora);
      const mensaje = mensajeAvisoRevision(vencidos, porVencer);
      if (!mensaje) return;

      const destinatarios = await this.prisma.usuario.findMany({
        where: { activo: true, OR: [{ esAdmin: true }, { esAdminKpis: true }] },
        select: { id: true },
      });
      const ids = destinatarios.map((u) => u.id);
      if (!ids.length) return;

      await this.prisma.notificacion.createMany({
        data: ids.map((usuarioId) => ({
          usuarioId,
          tipo: 'REVISION_DOCUMENTOS' as const,
          mensaje,
        })),
      });
      this.logger.log(
        `Aviso de revisión a ${ids.length} usuario(s): ${mensaje}`,
      );
      await this.push.enviarA(ids, {
        titulo: 'Revisión de documentos ISO',
        cuerpo: mensaje,
        url: '/kpis/lista-maestra',
      });
    } catch (error) {
      this.logger.error(`No se pudo enviar el aviso de revisión: ${error}`);
    }
  }
}
