// src/carpetas/dto/filtro-lista-maestra.dto.ts
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class FiltroListaMaestraDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  anio?: number;
}

export class MarcarRevisadoDto {
  /** Opcional: qué se revisó o se concluyó. Va al registro de actividad. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  observacion?: string;
}
