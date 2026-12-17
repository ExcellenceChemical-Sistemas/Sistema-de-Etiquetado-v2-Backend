import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PasarObsoletoDto } from './pasar-obsoleto.dto';

function errores(body: object) {
  return validateSync(plainToInstance(PasarObsoletoDto, body)).map((e) => e.property);
}

describe('PasarObsoletoDto', () => {
  it('acepta un motivo conocido sin detalle', () => {
    expect(errores({ motivo: 'NUEVA_VERSION' })).toEqual([]);
  });

  it('rechaza un motivo inexistente o vacío', () => {
    expect(errores({ motivo: 'PORQUE_SI' })).toContain('motivo');
    expect(errores({})).toContain('motivo');
  });

  it('OTRO exige detalle, y no vale uno de solo espacios', () => {
    expect(errores({ motivo: 'OTRO' })).toContain('detalle');
    expect(errores({ motivo: 'OTRO', detalle: '   ' })).toContain('detalle');
    expect(errores({ motivo: 'OTRO', detalle: 'Lo pidió la auditoría' })).toEqual([]);
  });

  it('limita el detalle a 300 caracteres', () => {
    expect(errores({ motivo: 'FUSIONADO', detalle: 'x'.repeat(301) })).toContain('detalle');
  });
});
