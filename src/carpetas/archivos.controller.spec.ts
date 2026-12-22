// El guard de auth importa el cliente de Supabase real (necesita env).
jest.mock('../infrastructure/supabase/supabase-admin.client', () => ({
  supabaseAdmin: {},
}));

import { ArchivosController } from './archivos.controller';

const req = { usuario: { id: 9, nombre: 'Ana' } } as any;
const ARCHIVO = { id: 5, nombre: 'PR-01.pdf', tipo: 'PDF', carpetaId: 3 };

function armar() {
  const archivos = {
    subir: jest.fn(async () => ARCHIVO),
    pasarAObsoleto: jest.fn(async () => ARCHIVO),
    eliminar: jest.fn(async () => ARCHIVO),
    obtenerUrlDescarga: jest.fn(async () => 'https://firmada'),
    obtenerContenidoPdf: jest.fn(async () => ({
      nombre: 'PR-01.pdf',
      contenido: Buffer.from('%PDF'),
    })),
    obtenerUrlVistaPdf: jest.fn(async () => 'https://vista'),
  };
  const actividad = {
    registrar: jest.fn(async () => undefined),
    registrarPorId: jest.fn(async () => undefined),
  };
  return {
    controller: new ArchivosController(
      archivos as any,
      actividad as any,
      {} as any,
    ),
    archivos,
    actividad,
  };
}

describe('ArchivosController: registro de actividad', () => {
  const ana = { id: 9, nombre: 'Ana' };

  it('subir registra SUBIDO con el documento creado', async () => {
    const { controller, actividad } = armar();
    await controller.subir(3, {} as any, req);
    expect(actividad.registrar).toHaveBeenCalledWith('SUBIDO', ARCHIVO, ana);
  });

  it('eliminar registra ELIMINADO con los datos que tenía', async () => {
    const { controller, actividad } = armar();
    await controller.eliminar(5, req);
    expect(actividad.registrar).toHaveBeenCalledWith('ELIMINADO', ARCHIVO, ana);
  });

  it('pasar a Obsoleto anota el motivo y la aclaración', async () => {
    const { controller, actividad } = armar();
    await controller.pasarAObsoleto(
      5,
      { motivo: 'NUEVA_VERSION', detalle: ' v2 ' } as any,
      req,
    );
    expect(actividad.registrar).toHaveBeenCalledWith(
      'PASADO_A_OBSOLETO',
      ARCHIVO,
      ana,
      'Nueva versión: v2',
    );
    await controller.pasarAObsoleto(5, { motivo: 'ELIMINADO' } as any, req);
    expect(actividad.registrar).toHaveBeenLastCalledWith(
      'PASADO_A_OBSOLETO',
      ARCHIVO,
      ana,
      'Ya no se usa',
    );
  });

  it('/url es DESCARGADO, salvo que la pida el visor (?para=ver)', async () => {
    const { controller, actividad } = armar();
    await controller.obtenerUrl(5, req);
    expect(actividad.registrarPorId).toHaveBeenLastCalledWith(
      'DESCARGADO',
      5,
      ana,
    );
    await controller.obtenerUrl(5, req, 'ver');
    expect(actividad.registrarPorId).toHaveBeenLastCalledWith(
      'ABIERTO',
      5,
      ana,
    );
  });

  it('el visor de PDF y la vista de PowerPoint registran ABIERTO', async () => {
    const { controller, actividad } = armar();
    await controller.obtenerContenido(5, req);
    expect(actividad.registrarPorId).toHaveBeenLastCalledWith(
      'ABIERTO',
      5,
      ana,
    );
    await controller.obtenerVistaPdf(6, req);
    expect(actividad.registrarPorId).toHaveBeenLastCalledWith(
      'ABIERTO',
      6,
      ana,
    );
  });

  it('si la acción falla, no se registra nada', async () => {
    const { controller, archivos, actividad } = armar();
    archivos.eliminar.mockRejectedValueOnce(new Error('404'));
    await expect(controller.eliminar(5, req)).rejects.toThrow('404');
    expect(actividad.registrar).not.toHaveBeenCalled();
  });
});
