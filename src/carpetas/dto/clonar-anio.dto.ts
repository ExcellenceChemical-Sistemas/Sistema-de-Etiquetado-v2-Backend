import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class ClonarAnioDto {
  /** Año a crear, ej. 2027. */
  @IsInt()
  @Min(2000)
  @Max(2100)
  anio: number;

  /** Año del que se trasladan los documentos ISO vigentes. Por defecto, `anio - 1`. */
  @IsOptional()
  @IsInt()
  @Min(2000)
  @Max(2100)
  anioOrigen?: number;
}
