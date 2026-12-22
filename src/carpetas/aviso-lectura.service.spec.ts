jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));
jest.mock('../notificaciones/push.service', () => ({ PushService: class {} }));

import { Logger } from '@nestjs/common';
import { AvisoLecturaService } from './aviso-lectura.service';

function crearEntorno(
  pendientes: [number, number][],
  yaAvisados: number[] = [],
) {
  const prisma: any = {
    notificacion: {
      findMany: jest.fn(async () =>
        yaAvisados.map((usuarioId) => ({ usuarioId })),
      ),
      create: jest.fn(async () => ({})),
    },
  };
  const lectura: any = {
    pendientesPorUsuario: jest.fn(async () => new Map(pendientes)),
  };
  const push: any = { enviarA: jest.fn(async () => undefined) };
  return {
    servicio: new AvisoLecturaService(prisma, lectura, push),
    prisma,
    push,
    lectura,
  };
}

describe('AvisoLecturaService', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it('una notificación y un push por persona con pendientes', async () => {
    const e = crearEntorno([
      [1, 3],
      [2, 1],
    ]);
    await e.servicio.avisar(new Date('2026-12-28T13:15:00Z'));
    expect(e.prisma.notificacion.create).toHaveBeenCalledTimes(2);
    expect(e.prisma.notificacion.create).toHaveBeenCalledWith({
      data: {
        usuarioId: 1,
        tipo: 'LECTURA_PENDIENTE',
        mensaje: expect.stringContaining('3 documentos ISO'),
      },
    });
    expect(e.push.enviarA).toHaveBeenCalledWith(
      [2],
      expect.objectContaining({ url: '/kpis' }),
    );
  });

  it('no repite a quien ya avisó esta semana', async () => {
    const e = crearEntorno(
      [
        [1, 3],
        [2, 1],
      ],
      [1],
    );
    await e.servicio.avisar(new Date('2026-12-28T13:15:00Z'));
    expect(e.prisma.notificacion.create).toHaveBeenCalledTimes(1);
    expect(e.push.enviarA).toHaveBeenCalledWith([2], expect.anything());
  });

  it('sin pendientes no manda nada', async () => {
    const e = crearEntorno([]);
    await e.servicio.avisar();
    expect(e.prisma.notificacion.findMany).not.toHaveBeenCalled();
    expect(e.prisma.notificacion.create).not.toHaveBeenCalled();
  });

  it('nunca lanza', async () => {
    const e = crearEntorno([]);
    e.lectura.pendientesPorUsuario.mockRejectedValueOnce(
      new Error('base caída'),
    );
    await expect(e.servicio.avisar()).resolves.toBeUndefined();
  });
});
