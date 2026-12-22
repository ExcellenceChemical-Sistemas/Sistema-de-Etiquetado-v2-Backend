import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ACCIONES_DOCUMENTO,
  POR_PAGINA_MAXIMO,
} from '../actividad-documentos.service';
import type { AccionDocumento } from '../actividad-documentos.service';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Query de GET /documentos/actividad. Fechas en hora de Perú, ambas inclusive. */
export class FiltrosActividadDto {
  @IsOptional()
  @Matches(FECHA, {
    message: 'La fecha "desde" debe tener el formato AAAA-MM-DD',
  })
  desde?: string;

  @IsOptional()
  @Matches(FECHA, {
    message: 'La fecha "hasta" debe tener el formato AAAA-MM-DD',
  })
  hasta?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  usuarioId?: number;

  @IsOptional()
  @IsIn(ACCIONES_DOCUMENTO)
  accion?: AccionDocumento;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  buscar?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pagina?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(POR_PAGINA_MAXIMO)
  porPagina?: number;
}
