// @nestjs/schedule se distribuye como ESM puro y Jest no lo transforma: se reemplaza el
// decorador (mismo patrón que resumen-diario.service.spec.ts).
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));
jest.mock('../notificaciones/push.service', () => ({ PushService: class {} }));

import { AvisoRevisionService } from './aviso-revision.service';

function crear(
  resumen = { vencidos: 2, porVencer: 1 },
  yaEnviado: object | null = null,
) {
  const prisma = {
    notificacion: {
      findFirst: jest.fn(async () => yaEnviado),
      createMany: jest.fn(async () => ({ count: 2 })),
    },
    usuario: { findMany: jest.fn(async () => [{ id: 1 }, { id: 2 }]) },
  };
  const lista = { resumenRevision: jest.fn(async () => resumen) };
  const push = { enviarA: jest.fn(async () => undefined) };
  const service = new AvisoRevisionService(
    prisma as any,
    lista as any,
    push as any,
  );
  return { service, prisma, lista, push };
}

describe('AvisoRevisionService', () => {
  it('avisa a admins y Admin de KPIs con el total', async () => {
    const { service, prisma, push } = crear();
    await service.avisar(new Date('2026-12-28T13:10:00Z'));
    expect(prisma.usuario.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { activo: true, OR: [{ esAdmin: true }, { esAdminKpis: true }] },
      }),
    );
    const data = (prisma.notificacion.createMany.mock.calls[0] as any)[0].data;
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({
      usuarioId: 1,
      tipo: 'REVISION_DOCUMENTOS',
    });
    expect(data[0].mensaje).toContain(
      '2 documentos con la revisión anual vencida',
    );
    expect(push.enviarA).toHaveBeenCalledWith(
      [1, 2],
      expect.objectContaining({ url: '/kpis/lista-maestra' }),
    );
  });

  it('no manda nada si no hay pendientes', async () => {
    const { service, prisma, push } = crear({ vencidos: 0, porVencer: 0 });
    await service.avisar();
    expect(prisma.notificacion.createMany).not.toHaveBeenCalled();
    expect(push.enviarA).not.toHaveBeenCalled();
  });

  it('no repite si ya avisó esta semana', async () => {
    const { service, prisma, lista } = crear(undefined, { id: 5 });
    await service.avisar();
    expect(lista.resumenRevision).not.toHaveBeenCalled();
    expect(prisma.notificacion.createMany).not.toHaveBeenCalled();
  });

  it('una falla no tira el proceso', async () => {
    const { service, lista } = crear();
    lista.resumenRevision.mockRejectedValueOnce(new Error('base caída'));
    await expect(service.avisar()).resolves.toBeUndefined();
  });
});
