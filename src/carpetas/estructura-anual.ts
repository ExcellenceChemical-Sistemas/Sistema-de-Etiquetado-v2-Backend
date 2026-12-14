// src/carpetas/estructura-anual.ts
//
// Definición única del árbol de carpetas de un año de KPIs/ISO. La usan el
// seed (prisma/seeds/kpis-iso-2026.seed.ts) y el clonado de año
// (AniosKpisService): antes la estructura vivía solo en el seed, y un segundo
// lugar que la copiara iba a divergir si cambian los nombres de los períodos.
import {
  ModuloDocumentos,
  Prisma,
  ProcesoIndicador,
  TipoCarpeta,
} from '../generated/prisma';

export const MESES = [
  '1.ENERO',
  '2.FEBRERO',
  '3.MARZO',
  '4.ABRIL',
  '5.MAYO',
  '6.JUNIO',
  '7.JULIO',
  '8.AGOSTO',
  '9.SEPTIEMBRE',
  '10.OCTUBRE',
  '11.NOVIEMBRE',
  '12.DICIEMBRE',
];

// Mismo formato que los meses ("N.NOMBRE"), con los meses que abarca cada
// período para que no haga falta adivinarlo. Las carpetas de 2026 se crearon
// con los nombres provisorios ("1er Trimestre"...) y las renombró la migración
// 20261214130000_nombres_periodos_kpis; si estos cambian, hace falta otra.
export const TRIMESTRES = [
  '1.TRIMESTRE (ENE-MAR)',
  '2.TRIMESTRE (ABR-JUN)',
  '3.TRIMESTRE (JUL-SEP)',
  '4.TRIMESTRE (OCT-DIC)',
];
export const SEMESTRES = ['1.SEMESTRE (ENE-JUN)', '2.SEMESTRE (JUL-DIC)'];

export type Periodicidad = 'MENSUAL' | 'TRIMESTRAL' | 'SEMESTRAL';

export const PROCESOS: {
  proceso: ProcesoIndicador;
  nombre: string;
  periodicidad: Periodicidad;
}[] = [
  {
    proceso: 'COMERCIAL',
    nombre: '1. INDICADOR-COMERCIAL-MENSUAL',
    periodicidad: 'MENSUAL',
  },
  {
    proceso: 'COMPRAS',
    nombre: '2. INDICADOR-COMPRAS-MENSUAL',
    periodicidad: 'MENSUAL',
  },
  {
    proceso: 'ALMACEN_DISTRIBUCION',
    nombre: '3. INDICADOR-ALMACÉN Y DISTRIBUCIÓN-MENSUAL',
    periodicidad: 'MENSUAL',
  },
  {
    proceso: 'CONTROL_CALIDAD',
    nombre: '4. INDICADOR-CONTROL DE CALIDAD-MENSUAL',
    periodicidad: 'MENSUAL',
  },
  {
    proceso: 'SGC',
    nombre: '5. INDICADOR-SGC-TRIMESTRAL',
    periodicidad: 'TRIMESTRAL',
  },
  {
    proceso: 'DIRECCION_PLANEAMIENTO',
    nombre: '6. INDICADOR-DIRECCIÓN Y PLANEAMIENTO-TRIMESTRAL',
    periodicidad: 'TRIMESTRAL',
  },
  {
    proceso: 'RRHH',
    nombre: '7. INDICADOR-RR.HH-SEMESTRAL',
    periodicidad: 'SEMESTRAL',
  },
  {
    proceso: 'SERVICIOS_GENERALES',
    nombre: '8. INDICADOR-SERVICIOS GENERALES-SEMESTRAL',
    periodicidad: 'SEMESTRAL',
  },
];

export function periodosDe(periodicidad: Periodicidad): string[] {
  if (periodicidad === 'MENSUAL') return MESES;
  if (periodicidad === 'TRIMESTRAL') return TRIMESTRES;
  return SEMESTRES;
}

/**
 * Dónde se pueden subir documentos: en KPIs solo en RI y DS (las hojas del
 * árbol); el año, INDICADORES, los procesos y los períodos solo agrupan
 * carpetas y un archivo ahí quedaría fuera de lugar. En ISO, la raíz del año
 * (los documentos vigentes) y Obsoleto.
 */
export function carpetaAceptaDocumentos(carpeta: {
  modulo: ModuloDocumentos | 'KPIS' | 'ISO';
  tipo: TipoCarpeta | string | null;
}): boolean {
  if (carpeta.modulo === ModuloDocumentos.ISO) return true;
  return carpeta.tipo === TipoCarpeta.RI || carpeta.tipo === TipoCarpeta.DS;
}

/** Nombres de las dos raíces de un año: así se las encuentra (no hay columna `anio`). */
export const nombreRaizKpis = (anio: number) => String(anio);
export const nombreRaizIso = (anio: number) => `ISO-SGC-${anio}`;

/** PrismaClient o el cliente de una $transaction: el seed usa el primero, el clonado el segundo. */
type Db = Pick<Prisma.TransactionClient, 'carpeta'>;

export async function buscarRaicesAnio(db: Db, anio: number) {
  const [raizKpis, raizIso] = await Promise.all([
    db.carpeta.findFirst({
      where: {
        carpetaPadreId: null,
        modulo: ModuloDocumentos.KPIS,
        nombre: nombreRaizKpis(anio),
      },
      select: { id: true },
    }),
    db.carpeta.findFirst({
      where: {
        carpetaPadreId: null,
        modulo: ModuloDocumentos.ISO,
        nombre: nombreRaizIso(anio),
      },
      select: { id: true },
    }),
  ]);
  return { raizKpis, raizIso };
}

async function crearIndicadores(db: Db, carpetaAnioId: number) {
  const indicadoresRoot = await db.carpeta.create({
    data: {
      nombre: 'INDICADORES',
      carpetaPadreId: carpetaAnioId,
      modulo: ModuloDocumentos.KPIS,
    },
  });

  for (const p of PROCESOS) {
    const carpetaProceso = await db.carpeta.create({
      data: {
        nombre: p.nombre,
        carpetaPadreId: indicadoresRoot.id,
        modulo: ModuloDocumentos.KPIS,
        tipo: TipoCarpeta.PROCESO,
        proceso: p.proceso,
      },
    });

    for (const periodo of periodosDe(p.periodicidad)) {
      const carpetaPeriodo = await db.carpeta.create({
        data: {
          nombre: periodo,
          carpetaPadreId: carpetaProceso.id,
          modulo: ModuloDocumentos.KPIS,
          tipo: TipoCarpeta.PERIODO,
          proceso: p.proceso,
        },
      });

      await db.carpeta.createMany({
        data: [
          {
            nombre: 'RI',
            carpetaPadreId: carpetaPeriodo.id,
            modulo: ModuloDocumentos.KPIS,
            tipo: TipoCarpeta.RI,
            proceso: p.proceso,
          },
          {
            nombre: 'DS',
            carpetaPadreId: carpetaPeriodo.id,
            modulo: ModuloDocumentos.KPIS,
            tipo: TipoCarpeta.DS,
            proceso: p.proceso,
          },
        ],
      });
    }
  }
}

/**
 * Crea el árbol vacío de un año: `<anio>/INDICADORES/<8 procesos>/<períodos>/{RI,DS}`
 * y `ISO-SGC-<anio>/Obsoleto`. NO chequea si el año ya existe: eso lo hace
 * quien llama (con buscarRaicesAnio), porque cada uno reacciona distinto —
 * el seed avisa y sale, el endpoint responde 409.
 */
export async function crearArbolAnio(db: Db, anio: number) {
  const raizKpis = await db.carpeta.create({
    data: {
      nombre: nombreRaizKpis(anio),
      modulo: ModuloDocumentos.KPIS,
      tipo: TipoCarpeta.ANIO,
    },
  });
  await crearIndicadores(db, raizKpis.id);

  const raizIso = await db.carpeta.create({
    data: {
      nombre: nombreRaizIso(anio),
      modulo: ModuloDocumentos.ISO,
      tipo: TipoCarpeta.ANIO,
    },
  });
  await db.carpeta.create({
    data: {
      nombre: 'Obsoleto',
      carpetaPadreId: raizIso.id,
      modulo: ModuloDocumentos.ISO,
      tipo: TipoCarpeta.OBSOLETO,
    },
  });

  return { raizKpisId: raizKpis.id, raizIsoId: raizIso.id };
}
