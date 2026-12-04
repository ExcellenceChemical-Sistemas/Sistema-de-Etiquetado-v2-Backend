// prisma/seeds/kpis-iso-2026.seed.ts
//
// Crea el árbol vacío de un año. La estructura (procesos, períodos, RI/DS,
// Obsoleto) vive en src/carpetas/estructura-anual.ts, compartida con el
// clonado de año (POST /carpetas/anios), para que no diverjan.
//
// Para un año NUEVO con los documentos ISO vigentes del anterior, usar el
// endpoint, no este seed: el seed solo crea carpetas vacías.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma';
import {
  buscarRaicesAnio,
  crearArbolAnio,
  nombreRaizIso,
  nombreRaizKpis,
} from '../../src/carpetas/estructura-anual';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

/**
 * Guarda de idempotencia: crearArbolAnio usa `create` (no upsert), así que
 * correrlo dos veces duplicaría el árbol entero — dos raíces "2026"
 * indistinguibles en el explorador. Chequea las raíces antes de tocar nada.
 * Devuelve true si ya hay algo creado para ese año.
 */
async function anioYaExiste(anio: number): Promise<boolean> {
  const { raizKpis, raizIso } = await buscarRaicesAnio(prisma, anio);

  if (!raizKpis && !raizIso) return false;

  console.log(`⏭️  El árbol de ${anio} ya existe, no se creó nada.`);
  if (raizKpis) console.log(`   raíz KPIS "${nombreRaizKpis(anio)}" -> carpeta #${raizKpis.id}`);
  if (raizIso) console.log(`   raíz ISO "${nombreRaizIso(anio)}" -> carpeta #${raizIso.id}`);
  if (!raizKpis || !raizIso) {
    console.warn(
      '   ⚠️  Solo existe una de las dos raíces: el árbol quedó a medias. ' +
        'Revisalo a mano antes de volver a correr el seed.',
    );
  }
  return true;
}

async function crearAnio(anio: number) {
  if (await anioYaExiste(anio)) return;

  const { raizKpisId, raizIsoId } = await crearArbolAnio(prisma, anio);
  console.log(`Año ${anio} creado: KPIS carpeta #${raizKpisId}, ISO carpeta #${raizIsoId}`);
}

// Año a sembrar. La guarda de idempotencia hace que correrlo de nuevo con
// 2026 sea inofensivo.
const ANIO = 2026;

crearAnio(ANIO)
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
