import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'crypto';

/** Cabecera con la IP real del usuario que agrega el proxy del frontend (Cloudflare). */
export const CABECERA_IP_CLIENTE = 'x-ip-cliente';
/** Cabecera con el secreto compartido que prueba que el pedido viene de ese proxy. */
export const CABECERA_TOKEN_PROXY = 'x-proxy-token';

function iguales(a: string, b: string): boolean {
  // Se comparan los hashes para que el tiempo no dependa del largo ni del contenido.
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * IP con la que se cuenta el límite de peticiones.
 *
 * Desde Perú no se llega a onrender.com, así que el frontend reenvía `/api` desde Cloudflare
 * (`server/routes/api/[...ruta].ts` del frontend). Visto desde acá, todos esos pedidos llegan
 * desde las IP de Cloudflare y compartirían un solo límite. El proxy manda la IP real del
 * usuario en `x-ip-cliente`, pero solo se le cree si trae `x-proxy-token` igual a
 * `PROXY_TOKEN`: si no, cualquiera que llame directo a Render podría inventarse una IP por
 * pedido y saltarse el límite.
 */
export function ipParaLimite(
  req: { ip?: string; headers?: Record<string, string | string[] | undefined> },
  secreto: string | undefined = process.env.PROXY_TOKEN,
): string {
  const ipDirecta = req.ip ?? '';
  if (!secreto) return ipDirecta;
  const token = req.headers?.[CABECERA_TOKEN_PROXY];
  const ip = req.headers?.[CABECERA_IP_CLIENTE];
  if (typeof token !== 'string' || typeof ip !== 'string' || !ip.trim()) return ipDirecta;
  return iguales(token, secreto) ? ip.trim() : ipDirecta;
}

@Injectable()
export class LimitePeticionesGuard extends ThrottlerGuard {
  protected getTracker(req: Record<string, any>): Promise<string> {
    return Promise.resolve(ipParaLimite(req));
  }
}
