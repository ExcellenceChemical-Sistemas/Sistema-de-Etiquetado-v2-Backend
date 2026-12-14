// src/carpetas/conversion-pdf.ts
//
// Convierte un PowerPoint (.pptx/.ppt) a PDF con LibreOffice, para mostrarlo en
// el visor de PDF del frontend: ninguna librería de navegador dibuja un
// PowerPoint con fidelidad aceptable, y LibreOffice sí. Requiere el paquete de
// sistema `libreoffice-impress` (ver Dockerfile) — no es una dependencia npm,
// así que en local solo funciona si LibreOffice está instalado.
//
// LibreOffice usa bastante memoria (~200 MB por conversión) y el plan de Render
// es chico: las conversiones van de a una por proceso (`enCola`), y el PDF se
// guarda en Storage para convertir cada presentación una sola vez.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);

/** Tope por conversión: una presentación grande en el plan free puede tardar. */
const TIEMPO_MAXIMO_MS = Number(
  process.env.CONVERSION_PDF_TIMEOUT_MS ?? 120_000,
);

/** Extensiones que se convierten (en minúscula, con punto). */
export const EXTENSIONES_CONVERTIBLES = ['.pptx', '.ppt'];

export function esConvertible(nombre: string): boolean {
  return EXTENSIONES_CONVERTIBLES.includes(extname(nombre).toLowerCase());
}

/**
 * Dónde se guarda el PDF convertido, en el mismo bucket que el original. Sale
 * del storagePath, que es único por subida ({timestamp}-{uuid}-...): un archivo
 * nuevo nunca reusa la conversión de otro, y no hace falta invalidar nada.
 */
export function rutaVistaPdf(storagePath: string): string {
  return `vistas-pdf/${storagePath}.pdf`;
}

// Cola de a uno: cada conversión espera a que termine la anterior.
let ultima: Promise<unknown> = Promise.resolve();

export function enCola<T>(tarea: () => Promise<T>): Promise<T> {
  const resultado = ultima.then(tarea, tarea);
  // la cola sigue aunque una conversión falle
  ultima = resultado.catch(() => undefined);
  return resultado;
}

/**
 * Convierte los bytes de una presentación a PDF. `nombre` solo se usa por la
 * extensión: LibreOffice decide el formato de entrada por ella.
 */
export function convertirAPdf(
  contenido: Buffer,
  nombre: string,
): Promise<Buffer> {
  const extension = extname(nombre).toLowerCase();
  if (!EXTENSIONES_CONVERTIBLES.includes(extension)) {
    return Promise.reject(
      new Error(
        `No se convierte ${extension || 'un archivo sin extensión'} a PDF`,
      ),
    );
  }

  return enCola(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vista-pdf-'));
    try {
      const entrada = join(dir, `presentacion${extension}`);
      await writeFile(entrada, contenido);
      await execFileAsync(
        'soffice',
        [
          // perfil propio por conversión: dos procesos con el mismo perfil se bloquean
          `-env:UserInstallation=${pathToFileURL(join(dir, 'perfil')).href}`,
          '--headless',
          '--norestore',
          '--nolockcheck',
          '--convert-to',
          'pdf',
          '--outdir',
          dir,
          entrada,
        ],
        { timeout: TIEMPO_MAXIMO_MS, killSignal: 'SIGKILL' },
      );
      // si LibreOffice no pudo, no deja el PDF y readFile falla con ENOENT
      return await readFile(join(dir, 'presentacion.pdf'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
