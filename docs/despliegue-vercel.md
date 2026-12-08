# Despliegue en Vercel

Procedimiento con el que se publica la plataforma en `https://plataforma-esoe.vercel.app`.
Ningún valor secreto vive en este repositorio: las variables se guardan cifradas en el
proyecto de Vercel y, en la máquina del operador, en un `.env` ignorado por Git.

## Proyecto

- Proyecto de Vercel: `plataforma-esoe`, en el espacio personal `sapplopez57-engs-projects`.
- Dominio de producción: `plataforma-esoe.vercel.app` (alias automático del proyecto).
- El proyecto no está enlazado a GitHub: Vercel exige primero una conexión de inicio de
  sesión con GitHub en la cuenta (Account Settings → Authentication). Mientras no exista,
  se despliega con la CLI desde una copia limpia del commit.

## Publicar una versión

```bash
git archive HEAD | tar -x -C /ruta/temporal/despliegue

cd /ruta/temporal/despliegue
export VERCEL_ORG_ID=<id del equipo personal> VERCEL_PROJECT_ID=<id del proyecto>
export VERCEL_TOKEN=<token personal, desde .env>
npx vercel@latest deploy --prod --yes
```

Antes de publicar, actualice `APP_VERSION` en el proyecto con el SHA del commit.

## Variables de producción

| Variable | Valor / origen |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Agrupador en modo transacción: usuario `esoe_app.<ref>`, host `aws-0-us-east-1.pooler.supabase.com`, puerto `6543` |
| `DB_SSL` | `verificado` |
| `DB_CA_CERT` | CA pública "Supabase Root 2021 CA", con saltos de línea como `\n` |
| `RATE_LIMIT_STORE` | `postgres` |
| `TRUST_PROXY` | `1` |
| `CLAVE_CIFRADO` | 64 caracteres hex (`openssl rand -hex 32`) |
| `ORIGEN_PUBLICO` | `https://plataforma-esoe.vercel.app,https://esoe.open5.tech` |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_JWT_KEY` | Aplicación de Clerk |
| `APP_VERSION` | SHA del commit publicado |

## Rotar la contraseña de `esoe_app`

1. Generar una contraseña nueva: `openssl rand -hex 24`.
2. En Supabase: `ALTER ROLE esoe_app WITH PASSWORD '<nueva>';` y terminar sus sesiones con
   `pg_terminate_backend` sobre `pg_stat_activity` filtrado por `usename = 'esoe_app'`.
3. Actualizar `DATABASE_URL` en Vercel y volver a publicar (las variables solo entran en
   despliegues nuevos).

## Verificación

- `GET /api/health` → `{"status":"OK", …, "baseDeDatos":"OK"}`.
- `GET /api/config` → incluye el bloque `autenticacion` con el proveedor `clerk`.
- La portada muestra el formulario de Clerk, sin el aviso "acceso institucional no disponible".

Vercel aplica un control anti-bots a peticiones desde centros de datos (respuesta 429 con
"Vercel Security Checkpoint"); para verificar desde servidores use una red distinta o la
sesión del navegador.
