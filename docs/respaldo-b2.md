# Respaldo diario a Backblaze B2

Copia automática, todos los días a las **2:17am (hora Perú)**, de la base de datos y de los archivos
de Supabase a un bucket privado de Backblaze B2. Lo corre GitHub Actions
(`.github/workflows/respaldo.yml`); no depende de Render ni de ninguna PC encendida.

`scripts/respaldar-base.ps1` sigue existiendo como respaldo manual en Windows; usa los mismos
parámetros de `pg_dump` que este.

## Qué se respalda

| Qué | Cómo | Dónde queda en B2 | Cuánto se guarda |
|---|---|---|---|
| Base: esquemas `public` (datos de la app), `auth` (usuarios) y `storage` (registro de archivos) | `pg_dump` formato custom, verificado con `pg_restore --list` antes de subirlo | `base/diario/`, `base/semanal/` (domingos), `base/mensual/` (día 1) | 7 días, ~5 semanas, ~12 meses |
| Archivos de los buckets `documentos-gestion` (KPIs/ISO) y `coas` (COA, fichas de seguridad y técnicas) | `rclone sync` (espejo) | `archivos/<bucket>/` | Espejo actual + versiones anteriores según la regla del bucket (90 días) |
| Copia **organizada** de los documentos de KPIs/ISO: misma estructura de carpetas y nombres que se ven en el sistema (`ISO-SGC-2026/Manual de calidad.pdf`) | `respaldar-organizado.sh`: lee de la base la carpeta de cada documento y lo copia dentro de B2 desde el espejo | `documentos-organizados/` | Igual que el espejo: actual + versiones anteriores 90 días |
| Evidencia de cada corrida | Una línea de texto por corrida | `registro/` | Sin límite (pesan bytes) |

**No** se respaldan los buckets `avatars` (fotos de perfil, se vuelven a subir) ni
`trabajos-impresion` (imágenes temporales de etiquetas). Para cambiar la lista, definir la variable
del repositorio `RESPALDO_BUCKETS` con los nombres separados por espacio (por ejemplo
`documentos-gestion coas avatars`).

## Configuración (una sola vez)

### 1. Backblaze B2

1. Crear la cuenta y un bucket **privado** (por ejemplo `excellence-respaldo`).
2. En el bucket, **Encryption → Enable** (SSE-B2): los archivos quedan cifrados en disco. La copia
   tiene datos personales (usuarios, clientes, Ley 29733) y hashes de contraseñas.
3. En el bucket, **Lifecycle Settings → Keep prior versions for this number of days: 90**. Esto es
   lo que hace recuperable un archivo borrado o reemplazado por error en Supabase: el espejo lo
   borra, pero B2 guarda la versión anterior 90 días.
4. **Application Keys → Add a New Application Key**: acceso solo a ese bucket, **Read and Write**.
   Anotar `keyID` y `applicationKey` (esta última se muestra una sola vez).

### 2. Supabase

1. **Connect → Session pooler**: copiar la cadena de conexión (puerto **5432**, host
   `aws-0-…pooler.supabase.com`, usuario `postgres.<ref>`) y poner la contraseña de la base.
   No sirve la conexión directa (`db.<ref>.supabase.co`, solo IPv6; los runners de GitHub no
   tienen IPv6) ni el Transaction pooler (puerto 6543, `pg_dump` no funciona con él).
2. **Storage → Settings → S3 Connection**: copiar **Endpoint** y **Region**; **New access key**
   y anotar el par de claves (el secreto se muestra una sola vez). Estas claves leen y escriben
   todos los buckets: tratarlas como la service role key.

### 3. GitHub (repositorio del backend)

**Settings → Secrets and variables → Actions**:

| Nombre | Tipo | Valor |
|---|---|---|
| `RESPALDO_DATABASE_URL` | Secret | Cadena del Session pooler (paso 2.1) |
| `SUPABASE_S3_ENDPOINT` | Secret | Endpoint S3 (paso 2.2) |
| `SUPABASE_S3_REGION` | Secret | Region S3 (paso 2.2) |
| `SUPABASE_S3_ACCESS_KEY_ID` | Secret | Access key ID (paso 2.2) |
| `SUPABASE_S3_SECRET_ACCESS_KEY` | Secret | Secret access key (paso 2.2) |
| `B2_KEY_ID` | Secret | keyID (paso 1.4) |
| `B2_APPLICATION_KEY` | Secret | applicationKey (paso 1.4) |
| `B2_BUCKET` | Variable | Nombre del bucket (paso 1.1) |

Mientras no haya ninguno cargado, el workflow se salta sin fallar. Si hay algunos sí y otros no,
falla y dice cuáles faltan.

### 4. Primera corrida

**Actions → Respaldo diario a B2 → Run workflow.** Al terminar, el resumen de la corrida dice qué
copia se hizo, cuántas tablas tenía y cuántos archivos se sincronizaron. Si `pg_dump` falla con
`server version mismatch`, subir `PG_VERSION` en el workflow a la versión de Postgres de Supabase
(se ve en **Settings → Infrastructure**).

## Alerta si falla

Si cualquiera de los dos pasos falla, el workflow queda en rojo y **GitHub manda un correo a quien
hizo el último commit en `respaldo.yml`**. Esa es la alerta: conviene que ese último commit sea de
una cuenta que se revise. Para cambiar el destinatario alcanza con que otra persona haga un commit
en el archivo (por ejemplo, ajustar un comentario).

Que el paso de la base falle no impide que se copien los archivos, ni al revés.

## Cómo restaurar

### Base de datos

1. Bajar la copia: en la web de B2 (**Browse Files → base/diario/**) o con
   `rclone copy b2:<bucket>/base/diario/<archivo>.dump .`
2. Probarla antes de usarla, en un PostgreSQL temporal que no toca nada más:
   `powershell -ExecutionPolicy Bypass -File scripts\probar-restauracion.ps1 -Copia <archivo>.dump`
   (compara tabla por tabla las filas de la copia con las restauradas).
3. Restaurar en el destino: `pg_restore --no-owner --no-privileges -d "<cadena>" <archivo>.dump`.
   Sobre un proyecto de Supabase nuevo, los esquemas `auth` y `storage` ya existen: conviene
   restaurar `public` primero (`-n public`) y los datos de `auth` aparte (`-n auth --data-only`).

### Archivos

- Todo un bucket: `rclone copy b2:<bucket>/archivos/<bucket> supabase:<bucket>`.
- Un archivo borrado o pisado por error: en la web de B2, **Browse Files → archivos/<bucket>/…**,
  activar **Show all versions** y bajar la versión anterior (disponible 90 días).
- Para **buscar un documento de KPIs/ISO a mano** (o entregárselo a alguien), usar
  `documentos-organizados/`: ahí está con su carpeta y su nombre del sistema, sin rutas técnicas.
  No sirve para restaurar el sistema (la base apunta a las rutas de `archivos/documentos-gestion/`).
  Dos documentos con el mismo nombre en la misma carpeta quedan como `Nombre.pdf` y
  `Nombre (id N).pdf`; los caracteres que Windows no acepta (`: * ? " < > |`) se cambian por `_`.
  Si el resumen avisa que un documento de la base "no está en Storage", el registro existe pero el
  archivo no: revisarlo en el sistema.

## Evidencia para la auditoría ISO

- `registro/` en el bucket: una línea por corrida con fecha, copia, tamaño y cantidad de tablas o
  archivos.
- **Actions → Respaldo diario a B2**: historial de corridas con su resumen (GitHub lo guarda 90
  días).
- **Pruebas de restauración** (cada 6 meses o tras un cambio grande):
  [`registro-pruebas-restauracion.md`](registro-pruebas-restauracion.md). Última: 2026-12-14,
  58/58 tablas verificadas.
