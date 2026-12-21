<div align="center">

<img src="docs/img/logo.png" alt="Excellence Chemical" width="320" />

# Sistema de Gestión Excellence Chemical — Backend

**API REST del sistema de gestión de Excellence Chemical S.A.C.:** etiquetado de insumos con QR,
documentación ISO y KPIs, pedidos, cotizaciones y alertas internas.

[![CI](https://github.com/ExcellenceChemical-Sistemas/Sistema-de-Etiquetado-v2-Backend/actions/workflows/ci.yml/badge.svg)](https://github.com/ExcellenceChemical-Sistemas/Sistema-de-Etiquetado-v2-Backend/actions/workflows/ci.yml)
![NestJS](https://img.shields.io/badge/NestJS-11-E0234E?logo=nestjs&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-3ECF8E?logo=supabase&logoColor=white)
![Node](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![Render](https://img.shields.io/badge/Deploy-Render-46E3B7?logo=render&logoColor=white)

</div>

---

## Contenido

- [Visión general](#visión-general)
- [Arquitectura](#arquitectura)
- [Módulos](#módulos)
- [Stack tecnológico](#stack-tecnológico)
- [Seguridad](#seguridad)
- [Puesta en marcha](#puesta-en-marcha)
- [Variables de entorno](#variables-de-entorno)
- [Scripts](#scripts)
- [Calidad y CI](#calidad-y-ci)
- [Despliegue y operación](#despliegue-y-operación)
- [Documentación](#documentación)
- [Repositorios relacionados](#repositorios-relacionados)

## Visión general

Este repositorio contiene la API que usan el [frontend](https://github.com/ExcellenceChemical-Sistemas/Sistema-de-Etiquetado-v2-Frontend)
y el [agente de impresión](https://github.com/ExcellenceChemical-Sistemas/agente-impresion). El sistema
reemplaza procesos que antes vivían en Excel, Google Drive y correos sueltos:

| Área | Qué resuelve |
|---|---|
| **Etiquetado** | Fabricantes, productos (con ficha de seguridad, rombo NFPA y datos GHS), lotes con COA y una cola de impresión de etiquetas con código QR verificable. |
| **KPIs / Documentación ISO** | Árbol de carpetas por año con permisos granulares, visores en el navegador, y paso a Obsoleto con motivo y trazabilidad. |
| **Pedidos** | Tiempo de entrega por etapa (recibido → preparación → salida → entrega) e indicador de cumplimiento. |
| **Cotizaciones** | Seguimiento del proceso comercial, con auditoría contra la edición retroactiva de fechas. |
| **Alertas** | Notificaciones internas y Web Push por pedidos y cotizaciones demorados, más un resumen diario. |

## Arquitectura

<p align="center">
  <img src="docs/img/arquitectura.png" alt="Arquitectura del sistema" width="100%" />
</p>

- El **frontend** (Cloudflare Workers) reenvía `/api/**` a este backend en Render. Desde algunas redes de Perú
  `onrender.com` no es accesible, así que nadie llama a Render directamente.
- La **autenticación** es de Supabase Auth: el backend valida el JWT en cada petición y aplica sus propios permisos.
- El backend **no dibuja etiquetas**. Encola un trabajo y el agente de impresión lo renderiza e imprime en la PC
  que tiene la Epson.

## Módulos

| Módulo | Responsabilidad |
|---|---|
| `fabricantes`, `productos`, `lotes`, `plantillas` | Catálogo de etiquetado, COA y fichas de seguridad (lectura automática del PDF, con OCR si es un escaneo). |
| `etiquetas` | Cola de impresión, vista previa, estado del agente y página pública del QR. |
| `carpetas` | KPIs/ISO: carpetas, archivos, accesos por carpeta, clonado anual y paso a Obsoleto. |
| `pedidos`, `clientes` | Lead time de pedidos (estado derivado de las fechas) y enlace público de seguimiento. |
| `cotizaciones`, `ausencias` | Proceso comercial auditado y registro de ausencias para las alertas de integridad. |
| `notificaciones` | Bandeja interna, Web Push, alertas programadas y resumen diario. |
| `usuario` | Perfil, administración de cuentas, permisos, segundo factor y auditoría. |
| `common`, `prisma`, `storage` | Guards, decoradores, acceso a base de datos y Supabase Storage. |

El detalle de cada endpoint está en la [referencia técnica](docs/referencia-tecnica.md).

## Stack tecnológico

| Capa | Tecnología |
|---|---|
| Framework | NestJS 11 + TypeScript |
| Base de datos | PostgreSQL (Supabase) con Prisma 7 y driver adapter `@prisma/adapter-pg` |
| Autenticación | Supabase Auth (JWT) + segundo factor TOTP |
| Archivos | Supabase Storage (buckets privados, URLs firmadas) |
| Tareas programadas | `@nestjs/schedule` |
| Validación | `class-validator` y `zod` |
| Conversión y OCR | LibreOffice (PowerPoint → PDF), `pdftoppm` + Tesseract |
| Contenedor | Docker (`node:22-slim`) en Render |

## Seguridad

- **Row Level Security activo en todas las tablas**: la clave pública de Supabase no da acceso a los datos.
- **Permisos verificados en el servidor**, no solo en la interfaz:
  - permisos CRUD por recurso;
  - accesos por carpeta en KPIs/ISO, con reglas fijas para los PDF oficiales de ISO.
- **Test de cobertura de permisos**: falla la CI si una ruta queda sin guard de sesión o sin restricción.
- **Segundo factor (TOTP)**: se valida en el backend y puede exigirse a los administradores con `EXIGIR_MFA_ADMIN`.
- **Auditoría** de cambios de permisos, desactivación de cuentas, enlaces de recuperación y fechas de cotizaciones.
- **Límite de peticiones** global por IP. La IP real llega desde el proxy, autenticado con `PROXY_TOKEN`.
- **Agente de impresión** autenticado con un token compartido, comparado en tiempo constante.

## Puesta en marcha

**Requisitos:** Node.js 22, un proyecto de Supabase (PostgreSQL + Auth + Storage) y npm.

```bash
npm install
cp .env.example .env        # completar los valores (ver abajo)
npx prisma migrate deploy   # aplica las migraciones a la base
npm run start:dev           # http://localhost:3000/api
```

El cliente de Prisma se genera en `src/generated/prisma` y **está versionado**. Después de cambiar el schema:

```bash
npx prisma migrate dev --name <descripcion>
npx prisma generate
```

Commiteá los dos resultados. Toda migración que cree una tabla debe activarle RLS.

## Variables de entorno

| Variable | Requerida | Descripción |
|---|:---:|---|
| `DATABASE_URL` | ✅ | Conexión a Postgres usada en runtime (pooler). |
| `DIRECT_URL` | ✅ | Conexión directa, usada por Prisma para migrar. |
| `SUPABASE_URL` | ✅ | URL del proyecto de Supabase. |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Clave de servicio (solo en el servidor). |
| `AGENT_TOKEN` | ✅ | Secreto compartido con el agente de impresión. |
| `FRONTEND_URL` | — | Origen permitido por CORS y base de los enlaces públicos. |
| `PROXY_TOKEN` | — | Secreto compartido con el proxy del frontend. |
| `EXIGIR_MFA_ADMIN` | — | `true` obliga a los administradores a usar el segundo factor. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | — | Claves de Web Push. |

La lista completa, con los valores por defecto, está en la [referencia técnica](docs/referencia-tecnica.md#variables-de-entorno).
**Nunca subas secretos al repositorio:** se cargan en Render y en los secretos de GitHub Actions.

## Scripts

| Comando | Descripción |
|---|---|
| `npm run start:dev` | Servidor en modo watch. |
| `npm run build` | Compila a `dist/`. |
| `npm run start:prod` | Ejecuta la versión compilada. |
| `npm test` | Tests unitarios (Jest, sin base de datos). |
| `npm run test:e2e` | Tests end-to-end. |
| `npm run lint` / `npm run format` | ESLint y Prettier. |
| `npm run seed:kpis` | Crea el árbol vacío de KPIs/ISO de un año. |
| `npm run seed:accesos` | Asigna accesos de KPIs/ISO por usuario. |

## Calidad y CI

GitHub Actions (`.github/workflows/`):

| Workflow | Cuándo | Qué hace |
|---|---|---|
| `ci.yml` | Cada push y pull request | `npm test` + `npm run build`. |
| `salud.yml` | Cada 15 minutos | Consulta `GET /api/salud` (servidor y base) y avisa si falla. |
| `respaldo.yml` | Diario, 2:17 a. m. (Perú) | Respaldo de la base y los archivos en Backblaze B2. |

## Despliegue y operación

- **Render** construye el `Dockerfile` desde `main` y ejecuta `prisma migrate deploy` antes de arrancar.
- **Monitoreo**: `GET /api/salud` responde `200` solo si el servidor y la base están disponibles.
- **Respaldo y restauración**: el procedimiento está en [`docs/respaldo-b2.md`](docs/respaldo-b2.md) y cada
  prueba se registra en [`docs/registro-pruebas-restauracion.md`](docs/registro-pruebas-restauracion.md).

## Documentación

| Documento | Contenido |
|---|---|
| [`docs/referencia-tecnica.md`](docs/referencia-tecnica.md) | Modelo de datos, endpoints, permisos, storage y convenciones. |
| [`contexto-fase3-kpis-iso.md`](contexto-fase3-kpis-iso.md) | Decisiones y reglas del módulo KPIs / Documentación ISO. |
| [`docs/respaldo-b2.md`](docs/respaldo-b2.md) | Respaldo diario, restauración y evidencia ISO. |
| [`CLAUDE.md`](CLAUDE.md) | Guía para el trabajo asistido en el código. |

## Repositorios relacionados

| Repositorio | Descripción |
|---|---|
| [Sistema-de-Etiquetado-v2-Frontend](https://github.com/ExcellenceChemical-Sistemas/Sistema-de-Etiquetado-v2-Frontend) | Aplicación web (Nuxt 4) que usa esta API. |
| [agente-impresion](https://github.com/ExcellenceChemical-Sistemas/agente-impresion) | Agente de Windows que dibuja e imprime las etiquetas. |

---

<div align="center">
<sub>© Excellence Chemical S.A.C. — Uso interno. Código y dominio en español.</sub>
</div>
