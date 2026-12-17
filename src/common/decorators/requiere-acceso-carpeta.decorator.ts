// src/common/decorators/requiere-acceso-carpeta.decorator.ts
import { SetMetadata } from '@nestjs/common';

/**
 * `abrir`: mostrar un archivo en el visor propio. Es lo mismo que `descargar` salvo
 * para el PDF de ISO, que se abre con solo `puedeVer` (ver puedeAbrirEnVisor).
 * `obsoleto`: pasar un documento vigente de la raíz de ISO a su carpeta Obsoleto
 * (ver puedePasarAObsoleto); solo tiene sentido sobre un archivo.
 */
export type AccionCarpeta = 'ver' | 'abrir' | 'descargar' | 'crear' | 'editar' | 'eliminar' | 'obsoleto';

export const ACCESO_CARPETA_KEY = 'accesoCarpetaRequerido';

export interface AccesoCarpetaRequerido {
  accion: AccionCarpeta;
  /** true si el :id de la ruta es un archivoId en vez de un carpetaId. */
  esArchivo?: boolean;
  /** nombre del param de ruta a usar como id, si no es "id" (default). */
  paramCarpetaId?: string;
}

export const RequiereAccesoCarpeta = (opciones: AccesoCarpetaRequerido) =>
  SetMetadata(ACCESO_CARPETA_KEY, opciones);