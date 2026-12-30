# Local development stack

## Prerequisites

- Docker Desktop (or Docker Engine + Compose v2)
- [uv](https://docs.astral.sh/uv/) (Python **3.11+**)
- [pnpm](https://pnpm.io/) 9.x (for `apps/web`)

### Windows first-time setup

```powershell
# From repo root (installs Python 3.11 / Node if missing, syncs uv, optional compose + migrate)
.\scripts\bootstrap.ps1
```

If `uv sync` fails with `invalid peer certificate: UnknownIssuer` (common on corporate networks):

```powershell
$env:UV_SYSTEM_CERTS = "1"
uv sync --all-groups --python 3.11 --system-certs
```

**OneDrive note:** if `uv sync` complains about `path` vs `workspace` sources, run `.\scripts\fix-workspace-sources.ps1` then sync again.

After installing Docker Desktop, **start it once** from the Start menu and wait for “Docker Desktop is running” before `make up`.

## Start services

```bash
make up
# or
docker compose -f infra/docker-compose.yml up -d
```

## Service map

| Service | URL / port | Purpose |
| --- | --- | --- |
| Postgres + pgvector | `localhost:5432` | App DB (`astepforward`) |
| Redis | `localhost:6379` | Cache, Celery broker |
| Neo4j | `http://localhost:7474`, bolt `7687` | Knowledge graph |
| MinIO (S3) | API `9000`, console `9001` | Local object storage |
| Mailhog | SMTP `1025`, UI `8025` | Dev email capture |
| Langfuse | `http://localhost:3001` | LLM tracing UI |
| OTel collector | gRPC `4317`, HTTP `4318` | Trace/metric ingestion |
| Prometheus | `http://localhost:9090` | Metrics |
| Grafana | `http://localhost:3002` | Dashboards (`admin` / `admin`) |

Default credentials match `.env.example`. **Never use these in staging or production.**

## App processes

After `make up`:

```bash
make migrate
cd apps/api && uv sync && uv run uvicorn app.main:app --reload
cd apps/web && pnpm install && pnpm dev
```

## MinIO bucket

`minio-init` creates the `astepforward-media` bucket on first boot. Set in `.env.local`:

```
S3_ENDPOINT=http://localhost:9000
S3_ACCESS_KEY=minio
S3_SECRET_KEY=miniominio
S3_BUCKET=astepforward-media
```

## Learning Database ingest

Place PDFs under `Learning Database/` (gitignored). Apply migrations, then:

```bash
uv sync --group ingest
make migrate
make ingest DATABASE_URL=postgresql+asyncpg://astepforward:astepforward@localhost:5432/astepforward
```

Optional: watch for new files:

```bash
uv run python scripts/ingest_learning_db.py --watch --db-url "$DATABASE_URL"
```

Bagrut PDFs are copied to `apps/web/public/content/bagrut/` when R2 is not configured.

### Seeding content (production)

After merging the content pipeline and running migrations on Neon:

1. Confirm the API is ready (empty catalog is OK):
   ```bash
   curl https://asf-api-q566.onrender.com/v1/subjects
   # → []
   ```
2. On a machine with the `Learning Database/` folder, run:
   ```bash
   uv sync --group ingest
   make ingest DATABASE_URL="<neon-connection-string>"
   ```
3. Verify counts (admin JWT required):
   ```bash
   curl -H "Authorization: Bearer <admin-jwt>" \
     https://asf-api-q566.onrender.com/v1/admin/content/status
   ```
4. Browse https://a-step-forward-waij.vercel.app/learn — sections and Bagrut exams
   should appear after ingest completes.

`BOOKING_API_SECRET` on Render protects the API's `POST /v1/bookings`; without it,
every call is refused. The site's `/book` page doesn't use that address or secret.

## Tear down

```bash
make down
# Remove volumes (destructive):
docker compose -f infra/docker-compose.yml down -v
```
