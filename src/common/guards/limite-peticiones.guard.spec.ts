import { ipParaLimite } from './limite-peticiones.guard';

describe('ipParaLimite', () => {
  const pedido = (headers: Record<string, string> = {}) => ({ ip: '104.16.0.1', headers });

  it('sin PROXY_TOKEN configurado usa la IP directa aunque venga la cabecera', () => {
    expect(ipParaLimite(pedido({ 'x-ip-cliente': '190.1.1.1' }), undefined)).toBe('104.16.0.1');
  });

  it('con el token correcto usa la IP que manda el proxy', () => {
    expect(
      ipParaLimite(pedido({ 'x-ip-cliente': ' 190.1.1.1 ', 'x-proxy-token': 'secreto' }), 'secreto'),
    ).toBe('190.1.1.1');
  });

  it('con un token equivocado ignora la IP inventada', () => {
    expect(
      ipParaLimite(pedido({ 'x-ip-cliente': '190.1.1.1', 'x-proxy-token': 'otro' }), 'secreto'),
    ).toBe('104.16.0.1');
  });

  it('sin token o sin IP usa la IP directa', () => {
    expect(ipParaLimite(pedido({ 'x-ip-cliente': '190.1.1.1' }), 'secreto')).toBe('104.16.0.1');
    expect(ipParaLimite(pedido({ 'x-proxy-token': 'secreto' }), 'secreto')).toBe('104.16.0.1');
  });
});
