import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';
import { MotivoObsoleto } from '../../generated/prisma';

export class PasarObsoletoDto {
  @IsEnum(MotivoObsoleto, { message: 'Elegí el motivo por el que el documento deja de estar vigente' })
  motivo: MotivoObsoleto;

  /** Aclaración libre (ej. "reemplazado por la v2"). Obligatoria si el motivo es OTRO. */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @ValidateIf((o) => o.motivo === MotivoObsoleto.OTRO || (o.detalle !== undefined && o.detalle !== ''))
  @IsString()
  @IsNotEmpty({ message: 'Contá brevemente por qué deja de estar vigente' })
  @MaxLength(300)
  detalle?: string;
}
