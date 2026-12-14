// `usuarios.service` importa el cliente de Supabase, que se instancia al cargar
// el modulo y necesita SUPABASE_URL/KEY. Nada de lo que se prueba aca lo usa.
const mockDeleteUser = jest.fn();
const mockGetUserById = jest.fn();
const mockGenerateLink = jest.fn();
const mockUpload = jest.fn();
const mockRemove = jest.fn();
jest.mock('../infrastructure/supabase/supabase-admin.client', () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        deleteUser: (...a: unknown[]) => mockDeleteUser(...a),
        getUserById: (...a: unknown[]) => mockGetUserById(...a),
        generateLink: (...a: unknown[]) => mockGenerateLink(...a),
      },
    },
    storage: {
      from: () => ({
        upload: (...a: unknown[]) => mockUpload(...a),
        remove: (...a: unknown[]) => mockRemove(...a),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/avatars/${path}` } }),
      }),
    },
  },
}));

import { BadRequestException, ConflictException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma';
import { UsuariosService } from './usuarios.service';

/**
 * Regresion del over-fetch: los endpoints de este service devolvian la fila
 * entera del usuario (`include: { permisos, accesosIndicador, accesoIso }` mas
 * `supabaseUserId`) aunque solo cambiaran un campo. Ya paso una vez con
 * `PATCH /usuarios/:id/accesos-kpis-iso`, donde ademas si era una fuga real
 * (lo llama un `esAdminKpis` que no es `esAdmin`). Estos tests fijan que la
 * respuesta se limite a lo que el endpoint toca.
 */

const USUARIO = { id: 6, nombre: 'willy', esAdmin: false, esAdminKpis: false };
const NADA = { puedeVer: false, puedeDescargar: false, puedeAdjuntar: false, puedeEditar: false, puedeEliminar: false };

function crearServicio() {
  const update = jest.fn(() => Promise.resolve(USUARIO));
  const prisma: any = {
    usuario: {
      findUnique: jest.fn(() => Promise.resolve(USUARIO)),
      update,
    },
    registroAuditoria: { create: jest.fn(() => Promise.resolve({})), findMany: jest.fn(() => Promise.resolve([])) },
  };
  return { servicio: new UsuariosService(prisma), update, registrar: prisma.registroAuditoria.create as jest.Mock, prisma };
}

describe('actualizarRolKpis — acceso minimo en la respuesta', () => {
  it('no usa include: no arrastra permisos, accesosIndicador ni accesoIso', async () => {
    const { servicio, update } = crearServicio();
    await servicio.actualizarRolKpis(6, { esAdminKpis: true }, 1);

    const args = update.mock.calls[0][0] as any;
    expect(args.include).toBeUndefined();
    expect(args.select).toBeDefined();
  });

  it('el select no expone permisos, accesos ni supabaseUserId', async () => {
    const { servicio, update } = crearServicio();
    await servicio.actualizarRolKpis(6, { esAdminKpis: true }, 1);

    const campos = Object.keys((update.mock.calls[0][0] as any).select);
    expect(campos).not.toContain('permisos');
    expect(campos).not.toContain('accesosIndicador');
    expect(campos).not.toContain('accesoIso');
    expect(campos).not.toContain('supabaseUserId');
  });

  it('devuelve lo necesario para refrescar la lista de usuarios', async () => {
    const { servicio, update } = crearServicio();
    await servicio.actualizarRolKpis(6, { esAdminKpis: true }, 1);

    const campos = Object.keys((update.mock.calls[0][0] as any).select);
    expect(campos.sort()).toEqual([
      'avatarUrl',
      'esAdmin',
      'esAdminKpis',
      'id',
      'nombre',
    ]);
  });
});

describe('eliminar', () => {
  const OBJETIVO = { id: 6, supabaseUserId: 'sb-6' };

  function crear(opciones: { existe?: boolean; errorDelete?: unknown } = {}) {
    const remove = jest.fn(() =>
      opciones.errorDelete ? Promise.reject(opciones.errorDelete) : Promise.resolve(OBJETIVO),
    );
    const prisma: any = {
      usuario: {
        findUnique: jest.fn(() => Promise.resolve(opciones.existe === false ? null : OBJETIVO)),
        delete: remove,
      },
      registroAuditoria: { create: jest.fn(() => Promise.resolve({})) },
    };
    return { servicio: new UsuariosService(prisma), remove, registrar: prisma.registroAuditoria.create as jest.Mock };
  }

  beforeEach(() => mockDeleteUser.mockReset().mockResolvedValue({ error: null }));

  it('borra la fila y la cuenta de Supabase', async () => {
    const { servicio, remove } = crear();
    await servicio.eliminar(6, 1);

    expect(remove).toHaveBeenCalledWith({ where: { id: 6 } });
    expect(mockDeleteUser).toHaveBeenCalledWith('sb-6');
  });

  it('deja constancia de quién eliminó a quién (la fila ya no existe)', async () => {
    const { servicio, registrar } = crear();
    await servicio.eliminar(6, 1);

    expect(registrar.mock.calls[0][0].data).toMatchObject({
      accion: 'USUARIO_ELIMINADO',
      actorId: 1,
      objetivoId: 6,
    });
  });

  it('si el borrado falla por historial (409) no registra nada', async () => {
    const fk = new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'test' });
    const { servicio, registrar } = crear({ errorDelete: fk });

    await expect(servicio.eliminar(6, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(registrar).not.toHaveBeenCalled();
  });

  it('no deja que un admin se elimine a sí mismo', async () => {
    const { servicio, remove } = crear();
    await expect(servicio.eliminar(6, 6)).rejects.toBeInstanceOf(BadRequestException);
    expect(remove).not.toHaveBeenCalled();
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it('404 si el usuario no existe', async () => {
    const { servicio } = crear({ existe: false });
    await expect(servicio.eliminar(99, 1)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409 si tiene historial, y NO toca Supabase (la cuenta sigue pudiendo entrar)', async () => {
    const fk = new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'test' });
    const { servicio } = crear({ errorDelete: fk });

    await expect(servicio.eliminar(6, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });
});

describe('actualizarActivo', () => {
  it('desactiva la cuenta y no toca Supabase ni borra la fila', async () => {
    const { servicio, update } = crearServicio();
    await servicio.actualizarActivo(6, false, 1);

    const data = (update.mock.calls[0][0] as any).data;
    // queda registrado quién (el solicitante) y cuándo
    expect(data).toMatchObject({ activo: false, desactivadoPorId: 1 });
    expect(data.desactivadoEn).toBeInstanceOf(Date);
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });

  it('reactiva la cuenta', async () => {
    const { servicio, update } = crearServicio();
    await servicio.actualizarActivo(6, true, 1);

    // al reactivar se limpia el registro de la desactivación
    expect((update.mock.calls[0][0] as any).data).toEqual({
      activo: true,
      desactivadoEn: null,
      desactivadoPorId: null,
    });
  });

  it('un admin no puede desactivarse a sí mismo', async () => {
    const { servicio, update } = crearServicio();

    await expect(servicio.actualizarActivo(1, false, 1)).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('usuario inexistente → NotFound', async () => {
    const { servicio, update } = crearServicio();
    (servicio as any).prisma.usuario.findUnique.mockResolvedValueOnce(null);

    await expect(servicio.actualizarActivo(99, false, 1)).rejects.toBeInstanceOf(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('generarEnlaceRecuperacion', () => {
  const FRONTEND_ORIGINAL = process.env.FRONTEND_URL;

  function preparar(usuario: any = { ...USUARIO, activo: true, supabaseUserId: 'uuid-6' }) {
    const ctx = crearServicio();
    ctx.prisma.usuario.findUnique.mockResolvedValue(usuario);
    return ctx;
  }

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://gestion.test/';
    mockGetUserById.mockReset().mockResolvedValue({ data: { user: { email: 'willy@empresa.test' } }, error: null });
    mockGenerateLink
      .mockReset()
      .mockResolvedValue({ data: { properties: { hashed_token: 'abc123', action_link: 'https://x.supabase.co/auth/v1/verify' } }, error: null });
  });

  afterAll(() => {
    process.env.FRONTEND_URL = FRONTEND_ORIGINAL;
  });

  it('arma el enlace hacia el frontend con token_hash, no el de supabase.co', async () => {
    const { servicio } = preparar();
    const r = await servicio.generarEnlaceRecuperacion(6, 1);

    expect(r.enlace).toBe('https://gestion.test/restablecer-password?token_hash=abc123&type=recovery');
    expect(r.enlace).not.toContain('supabase.co');
    expect(mockGetUserById).toHaveBeenCalledWith('uuid-6');
    expect(mockGenerateLink).toHaveBeenCalledWith({ type: 'recovery', email: 'willy@empresa.test' });
  });

  it('queda en la auditoría, sin guardar el enlace', async () => {
    const { servicio, registrar } = preparar();
    await servicio.generarEnlaceRecuperacion(6, 1);

    expect(registrar).toHaveBeenCalledTimes(1);
    const data = (registrar.mock.calls[0] as any)[0].data;
    expect(data).toMatchObject({ accion: 'ENLACE_RECUPERACION_GENERADO', actorId: 1, objetivoId: 6 });
    expect(JSON.stringify(data)).not.toContain('abc123');
  });

  it('no se puede para la propia cuenta', async () => {
    const { servicio } = preparar();
    await expect(servicio.generarEnlaceRecuperacion(1, 1)).rejects.toBeInstanceOf(BadRequestException);
    expect(mockGenerateLink).not.toHaveBeenCalled();
  });

  it('usuario inexistente → NotFound', async () => {
    const { servicio } = preparar(null);
    await expect(servicio.generarEnlaceRecuperacion(99, 1)).rejects.toBeInstanceOf(NotFoundException);
    expect(mockGenerateLink).not.toHaveBeenCalled();
  });

  it('cuenta desactivada → BadRequest, sin generar nada', async () => {
    const { servicio, registrar } = preparar({ ...USUARIO, activo: false, supabaseUserId: 'uuid-6' });
    await expect(servicio.generarEnlaceRecuperacion(6, 1)).rejects.toBeInstanceOf(BadRequestException);
    expect(mockGenerateLink).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });

  it('sin FRONTEND_URL no genera el token', async () => {
    process.env.FRONTEND_URL = '';
    const { servicio } = preparar();
    await expect(servicio.generarEnlaceRecuperacion(6, 1)).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(mockGenerateLink).not.toHaveBeenCalled();
  });

  it('si Supabase falla no deja registro de auditoría', async () => {
    mockGenerateLink.mockResolvedValueOnce({ data: { properties: null }, error: { message: 'boom' } });
    const { servicio, registrar } = preparar();
    await expect(servicio.generarEnlaceRecuperacion(6, 1)).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('auditoría', () => {
  it('desactivar y reactivar dejan su registro', async () => {
    const { servicio, registrar } = crearServicio();
    await servicio.actualizarActivo(6, false, 1);
    await servicio.actualizarActivo(6, true, 1);

    expect(registrar.mock.calls.map((c) => (c[0] as any).data.accion)).toEqual([
      'USUARIO_DESACTIVADO',
      'USUARIO_REACTIVADO',
    ]);
  });

  it('cambiar permisos registra quién y un resumen de lo asignado', async () => {
    const { servicio, registrar, prisma } = crearServicio();
    prisma.$transaction = jest.fn(() => Promise.resolve(USUARIO));
    await servicio.actualizarPermisos(
      6,
      [
        { recurso: 'LOTES', puedeVer: true, puedeCrear: true, puedeEditar: false, puedeEliminar: false },
        { recurso: 'PEDIDOS', puedeVer: false, puedeCrear: false, puedeEditar: false, puedeEliminar: false },
      ] as any,
      1,
    );

    const data = (registrar.mock.calls[0][0] as any).data;
    expect(data).toMatchObject({ accion: 'PERMISOS_ACTUALIZADOS', actorId: 1, objetivoId: 6 });
    expect(data.detalle).toBe('LOTES: ver/crear'); // el recurso sin ninguna acción no aparece
  });

  it('dar y quitar el rol de Admin de KPIs deja su registro', async () => {
    const { servicio, registrar, prisma } = crearServicio();
    await servicio.actualizarRolKpis(6, { esAdminKpis: true }, 1);
    prisma.usuario.findUnique.mockResolvedValue({ ...USUARIO, esAdminKpis: true });
    await servicio.actualizarRolKpis(6, { esAdminKpis: false }, 1);

    expect(registrar.mock.calls.map((c) => (c[0] as any).data)).toEqual([
      expect.objectContaining({ accion: 'ROL_KPIS_ASIGNADO', actorId: 1, objetivoId: 6 }),
      expect.objectContaining({ accion: 'ROL_KPIS_QUITADO', actorId: 1, objetivoId: 6 }),
    ]);
  });

  it('guardar el rol sin cambiarlo no registra nada', async () => {
    const { servicio, registrar } = crearServicio();
    await servicio.actualizarRolKpis(6, { esAdminKpis: false }, 1); // USUARIO ya tiene false

    expect(registrar).not.toHaveBeenCalled();
  });

  it('cambiar accesos de KPIs/ISO registra quién y un resumen', async () => {
    const { servicio, registrar, prisma } = crearServicio();
    prisma.$transaction = jest.fn(() => Promise.resolve(USUARIO));
    await servicio.actualizarAccesosKpisIso(
      6,
      {
        accesosIndicador: [
          { proceso: 'COMERCIAL', ...NADA, puedeVer: true, puedeAdjuntar: true },
          { proceso: 'COMPRAS', ...NADA },
        ],
        accesoIso: { ...NADA, puedeVer: true, gestionaObsoleto: true },
      } as any,
      2,
    );

    const data = (registrar.mock.calls[0][0] as any).data;
    expect(data).toMatchObject({ accion: 'ACCESOS_KPIS_ISO_ACTUALIZADOS', actorId: 2, objetivoId: 6 });
    expect(data.detalle).toBe('COMERCIAL: ver/adjuntar; ISO: ver/obsoleto'); // el proceso sin acciones no aparece
  });

  it('quitar todos los accesos de KPIs/ISO también queda registrado', async () => {
    const { servicio, registrar, prisma } = crearServicio();
    prisma.$transaction = jest.fn(() => Promise.resolve(USUARIO));
    prisma.usuario.findUnique.mockResolvedValue({
      ...USUARIO,
      accesosIndicador: [],
      accesoIso: { ...NADA, puedeVer: true },
    });
    await servicio.actualizarAccesosKpisIso(6, { accesosIndicador: [], accesoIso: null }, 2);

    expect((registrar.mock.calls[0][0] as any).data.detalle).toBe('sin accesos');
  });

  it('guardar los mismos accesos de KPIs/ISO no registra nada, aunque vengan en otro orden', async () => {
    const { servicio, registrar, prisma } = crearServicio();
    prisma.$transaction = jest.fn(() => Promise.resolve(USUARIO));
    prisma.usuario.findUnique.mockResolvedValue({
      ...USUARIO,
      accesosIndicador: [
        { id: 1, usuarioId: 6, proceso: 'SGC', ...NADA, puedeVer: true },
        { id: 2, usuarioId: 6, proceso: 'COMERCIAL', ...NADA, puedeVer: true },
      ],
      accesoIso: null,
    });
    await servicio.actualizarAccesosKpisIso(
      6,
      {
        accesosIndicador: [
          { proceso: 'COMERCIAL', ...NADA, puedeVer: true },
          { proceso: 'SGC', ...NADA, puedeVer: true },
          { proceso: 'RRHH', ...NADA },
        ],
        accesoIso: null,
      } as any,
      2,
    );

    expect(registrar).not.toHaveBeenCalled();
  });

  it('guardar los mismos permisos no registra nada', async () => {
    const { servicio, registrar, prisma } = crearServicio();
    prisma.$transaction = jest.fn(() => Promise.resolve(USUARIO));
    const lotes = { recurso: 'LOTES', puedeVer: true, puedeCrear: false, puedeEditar: false, puedeEliminar: false };
    prisma.usuario.findUnique.mockResolvedValue({ ...USUARIO, permisos: [{ id: 9, usuarioId: 6, ...lotes }] });
    await servicio.actualizarPermisos(6, [lotes] as any, 1);

    expect(registrar).not.toHaveBeenCalled();
  });

  it('si el registro falla, la acción principal igual se completa', async () => {
    const { servicio, update, registrar } = crearServicio();
    registrar.mockRejectedValueOnce(new Error('tabla caída'));

    await expect(servicio.actualizarActivo(6, false, 1)).resolves.toBeDefined();
    expect(update).toHaveBeenCalled();
  });

  it('listarAuditoria acota el límite pedido', async () => {
    const { servicio, prisma } = crearServicio();
    await servicio.listarAuditoria(100000);
    await servicio.listarAuditoria(0);

    expect(prisma.registroAuditoria.findMany.mock.calls[0][0].take).toBe(500);
    expect(prisma.registroAuditoria.findMany.mock.calls[1][0].take).toBe(1);
  });
});

describe('subirAvatar', () => {
  // Cabeceras reales de cada formato: el servicio comprueba que el contenido coincida con el tipo.
  const CABECERAS: Record<string, Buffer> = {
    'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    'image/jpeg': Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    'image/webp': Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]),
  };
  const imagen = (mimetype = 'image/png', size = 1000) => ({
    mimetype,
    size,
    buffer: CABECERAS[mimetype] ?? Buffer.alloc(4),
  });

  beforeEach(() => {
    mockUpload.mockReset().mockResolvedValue({ error: null });
    mockRemove.mockReset().mockResolvedValue({ error: null });
  });

  it('rechaza una imagen cuyo contenido no coincide con su tipo', async () => {
    const { servicio } = crearServicio();
    await expect(
      servicio.subirAvatar(1, { mimetype: 'image/png', size: 100, buffer: Buffer.from('<html></html>') }),
    ).rejects.toThrow('no es una imagen válida');
  });

  it('sube a <id>.<ext> pisando la anterior y guarda la URL con cache-busting', async () => {
    const { servicio, update } = crearServicio();
    const { avatarUrl } = await servicio.subirAvatar(6, imagen('image/png'));

    expect(mockUpload).toHaveBeenCalledWith('6.png', expect.any(Buffer), { upsert: true, contentType: 'image/png' });
    expect(avatarUrl).toMatch(/^https:\/\/cdn\.test\/avatars\/6\.png\?v=\d+$/);
    expect((update.mock.calls[0][0] as any).where).toEqual({ id: 6 });
    expect((update.mock.calls[0][0] as any).data).toEqual({ avatarUrl });
  });

  it('borra las fotos que tenía en otros formatos', async () => {
    const { servicio } = crearServicio();
    await servicio.subirAvatar(6, imagen('image/webp'));

    expect(mockRemove).toHaveBeenCalledWith(['6.png', '6.jpeg']);
  });

  it('rechaza formatos que no son imagen y no toca el storage', async () => {
    const { servicio, update } = crearServicio();

    await expect(servicio.subirAvatar(6, imagen('application/pdf'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(servicio.subirAvatar(6, imagen('image/svg+xml'))).rejects.toBeInstanceOf(BadRequestException);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('rechaza imágenes de más de 2 MB', async () => {
    const { servicio } = crearServicio();
    await expect(servicio.subirAvatar(6, imagen('image/png', 2 * 1024 * 1024 + 1))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('si el storage falla no cambia el avatarUrl guardado', async () => {
    mockUpload.mockResolvedValueOnce({ error: { message: 'sin espacio' } });
    const { servicio, update } = crearServicio();

    await expect(servicio.subirAvatar(6, imagen())).rejects.toThrow('sin espacio');
    expect(update).not.toHaveBeenCalled();
  });
});
