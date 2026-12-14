# Registro de pruebas de restauración del respaldo

Evidencia para el Sistema de Gestión de Calidad (ISO 9001, 7.5.3 — control de la información
documentada: protección y recuperación). Cómo se hace el respaldo y cómo se restaura:
[`respaldo-b2.md`](respaldo-b2.md).

**Frecuencia:** cada 6 meses, y además después de un cambio grande (migración de la base,
cambio de proveedor, cambio en los scripts de respaldo). Cada prueba agrega una sección nueva
abajo, la más reciente primero. Una prueba que falla también se registra, con lo que se hizo
para corregirla.

**Cómo se prueba:** se baja de B2 la copia diaria más reciente y se corre
`scripts\probar-restauracion.ps1 -Copia <archivo>.dump` en una PC con PostgreSQL 17. El script
levanta un servidor PostgreSQL temporal y aislado (puerto 5544, solo `127.0.0.1`), restaura la
copia, compara tabla por tabla las filas que dice el archivo con las que quedaron restauradas, y
al terminar apaga y borra ese servidor. No toca la base de Supabase.

---

## 2026-12-14 — Base de datos: APROBADA

| Dato | Valor |
|---|---|
| Fecha de la prueba | 2026-12-14 |
| Responsable | Área de Sistemas — Excellence Chemical S.A.C. |
| Copia probada | `base/diario/respaldo-base-2026-12-13-1756.dump` (682 KB), corrida automática del 2026-12-13 |
| Esquemas | `public` (datos del sistema), `auth` (usuarios), `storage` (registro de archivos) |
| Entorno | PC Windows, PostgreSQL 17, servidor temporal descartado al terminar |
| Resultado | **58 de 58 tablas coinciden** con la copia ("RESTAURACION VERIFICADA") |
| Observaciones | Un aviso de `pg_restore`: "ya existe el esquema public". Es esperado (la base temporal ya trae ese esquema) y no afecta los datos |
| Próxima prueba | Junio de 2027, o antes si hay un cambio grande |

Filas restauradas por tabla (las tablas con 0 filas también coincidieron; se omiten):

| Tabla | Filas |
|---|---:|
| `public.Usuario` | 10 |
| `public.Permiso` | 79 |
| `public._prisma_migrations` | 57 |
| `public.archivos` | 4 |
| `public.carpetas` | 192 |
| `public.clientes` | 336 |
| `public.cotizaciones` | 539 |
| `public.cotizaciones_historial` | 2338 |
| `public.fabricantes` | 210 |
| `public.lotes` | 496 |
| `public.notificaciones` | 2147 |
| `public.pedidos` | 477 |
| `public.plantillas` | 15 |
| `public.productos` | 411 |
| `public.proveedores` | 1 |
| `public.registro_auditoria` | 20 |
| `public.suscripciones_push` | 1 |
| `public.trabajos_impresion` | 3725 |
| `auth.users` | 10 |
| `auth.identities` | 10 |
| `auth.mfa_factors` | 1 |
| `auth.mfa_amr_claims` | 18 |
| `auth.sessions` | 18 |
| `auth.refresh_tokens` | 612 |
| `auth.schema_migrations` | 85 |
| `storage.buckets` | 4 |
| `storage.objects` | 146 |
| `storage.migrations` | 82 |

Alcance: esta prueba cubre la **base de datos**. De los archivos (`archivos/` en B2), cada corrida
diaria comprueba que el espejo quede con la misma cantidad de archivos que Supabase; su
recuperación (un bucket entero o una versión anterior) no se probó todavía y queda para la
próxima prueba.
