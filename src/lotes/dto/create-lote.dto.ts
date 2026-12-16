import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class CreateLoteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  numeroLote: string;

  @IsString()
  @IsNotEmpty()
  fechaFabricacion: string;

  // Obligatoria salvo con sinVencimiento=true: ahí se ignora y se guarda "NO APLICA".
  @ValidateIf((o: CreateLoteDto) => o.sinVencimiento !== true)
  @IsString()
  @IsNotEmpty()
  fechaVencimiento?: string;

  // La primera fecha es de muestreo (análisis), no de fabricación.
  @IsOptional()
  @IsBoolean()
  fechaEsMuestreo?: boolean;

  @IsOptional()
  @IsBoolean()
  sinVencimiento?: boolean;

  // Comentario interno opcional. Mandar "" (o solo espacios) lo borra al editar.
  @IsOptional()
  @IsString()
  @MaxLength(500)
  detalle?: string;

  @IsInt()
  productoId: number;

  @IsInt()
  fabricanteId: number;
}
