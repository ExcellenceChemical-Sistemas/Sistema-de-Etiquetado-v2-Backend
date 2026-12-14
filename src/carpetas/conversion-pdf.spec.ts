import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  convertirAPdf,
  enCola,
  esConvertible,
  rutaVistaPdf,
} from './conversion-pdf';

function hayLibreOffice(): boolean {
  try {
    execFileSync('soffice', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('conversion-pdf', () => {
  it('esConvertible: solo PowerPoint, sin importar mayúsculas', () => {
    expect(esConvertible('Presentación.PPTX')).toBe(true);
    expect(esConvertible('vieja.ppt')).toBe(true);
    expect(esConvertible('informe.docx')).toBe(false);
    expect(esConvertible('sin-extension')).toBe(false);
  });

  it('rutaVistaPdf sale del storagePath, en un prefijo aparte', () => {
    expect(rutaVistaPdf('iso/carpeta-3/123-abc-plan.pptx')).toBe(
      'vistas-pdf/iso/carpeta-3/123-abc-plan.pptx.pdf',
    );
  });

  it('enCola corre las tareas de a una, y sigue aunque una falle', async () => {
    const orden: string[] = [];
    const tarea =
      (nombre: string, ms: number, falla = false) =>
      () =>
        new Promise<string>((ok, mal) => {
          orden.push(`inicio ${nombre}`);
          setTimeout(() => {
            orden.push(`fin ${nombre}`);
            if (falla) mal(new Error(nombre));
            else ok(nombre);
          }, ms);
        });

    const a = enCola(tarea('a', 30));
    const b = enCola(tarea('b', 5, true));
    const c = enCola(tarea('c', 1));

    await expect(a).resolves.toBe('a');
    await expect(b).rejects.toThrow('b');
    await expect(c).resolves.toBe('c');
    expect(orden).toEqual([
      'inicio a',
      'fin a',
      'inicio b',
      'fin b',
      'inicio c',
      'fin c',
    ]);
  });

  it('rechaza lo que no es PowerPoint sin llamar a LibreOffice', async () => {
    await expect(
      convertirAPdf(Buffer.from('x'), 'informe.docx'),
    ).rejects.toThrow('No se convierte .docx');
  });

  // LibreOffice está en el contenedor de Render (Dockerfile), no necesariamente en
  // la PC ni en CI: sin él, esta prueba se salta.
  (hayLibreOffice() ? it : it.skip)(
    'convierte una presentación real a PDF',
    async () => {
      const pptx = readFileSync(
        join(__dirname, 'fixtures', 'presentacion-prueba.pptx'),
      );
      const pdf = await convertirAPdf(pptx, 'presentacion-prueba.pptx');
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      // dos diapositivas → dos páginas
      expect(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(
        2,
      );
    },
    60_000,
  );
});
