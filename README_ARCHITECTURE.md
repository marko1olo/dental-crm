# DENTE Dental CRM — Project Architecture Index

> **Navigation:** [Root README](README.md) · [Docs Hub](docs/README.md) · [Architecture Manifesto](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

Welcome to the architecture index for **DENTE Dental CRM**.

The platform is a full-stack dental practice and imaging system built with **React 19**, **Zustand 5**, **TanStack Query 5**, and **Tailwind CSS v4** on the frontend (`@dental/web`), backed by a **Fastify 5** REST & WebSocket server and **PostgreSQL 18** via **Drizzle ORM** (`@dental/api`). Shared domain invariants, Zod contracts, integer financial arithmetic, and clinical/radiology engines live in `@dental/shared`.

---

## Monorepo Architecture & Subsystems

| Layer / Directory | Role | Primary Docs |
| :--- | :--- | :--- |
| **`packages/shared/`** | Domain math, integer money (`money.ts`), Zod schemas, treatment plans, CBCT math, sanitization | [packages/shared/README.md](packages/shared/README.md) |
| **`apps/api/`** | Fastify 5 API (`127.0.0.1:4100` dev / `4000` installer), WebSocket broker, `316` `pgTable` definitions across `105` schema files, `0000` baseline + monotonic SQL migrations (top in `main` = `0343`), `FORCE ROW LEVEL SECURITY`, 5 route factories | [apps/api/README.md](apps/api/README.md) |
| **`apps/web/`** | React 19 SPA (`127.0.0.1:5173` dev), Wheeler 2.5D odontogram, 3D DICOM/CBCT MPR studio, schedule, cashbox, patient portal PWA | [apps/web/README.md](apps/web/README.md) |
| **`apps/website/`** | Public product landing & static site generator (`@dental/website`) | [apps/website/README.md](apps/website/README.md) |
| **`apps/cloud-relay/`** | WebSocket relay tunnel between clinic on-prem servers and cloud booking/portal services | [apps/cloud-relay/README.md](apps/cloud-relay/README.md) |
| **`electron/`** | Windows Desktop runtime (`@dental/desktop`, Electron 35) | [electron/package.json](electron/package.json) |
| **`android/`** | Android Capacitor 8 wrapper (`ru.dente.crm`) | [capacitor.config.ts](capacitor.config.ts) |
| **`deploy/`** | Production VPS Docker Compose (`Caddy`, `Redis`, `booking-server`, `cloud-relay`) | [deploy/README.md](deploy/README.md) |
| **`installer/`** | On-premises macOS (`launchd`) & Windows (`WinSW` + Inno Setup) deployment scripts | [installer/README.md](installer/README.md) |
| **`packages/n8n-nodes-dente/`** | Community `n8n` nodes for Open Platform webhooks/API | `packages/n8n-nodes-dente/package.json` |

---

## Release Planning (`.agents/architecture/v2-horizon/`)

- **[`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md)** — execution order, monotonic DDL queue (`0344..0371`), active 6-slot pipeline, SSOT owners, acceptance rules.
- **[`08_RELEASE_MASTERPLAN_42_WAVES.md`](.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md)** — 65 release waves across 13 volumes (`08A..08M`) with a per-echelon progress table.
- **[`07_HYDROGEN_READY_TASK_CARDS.md`](.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)** — self-contained task cards `H-1..H-46`.
- **[`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md)** — active claims and live debt metrics.

---

## Core Engineering Documents

### Internal Governance & Canonical Specs (`.agents/`)
- **[`.agents/INDEX.md`](.agents/INDEX.md)** — Internal navigation matrix for architecture specs and domain registries.
- **[`.agents/ARCHITECTURE.md`](.agents/ARCHITECTURE.md)** — Monorepo layout, Fastify 5 gateway, React 19 SPA, WebSocket broker, and multi-tenant isolation (`withTenantReadCtx` / `withTenantWriteCtx`).
- **[`.agents/DATABASE.md`](.agents/DATABASE.md)** — PostgreSQL 18 on `127.0.0.1:5432`, Drizzle ORM schema layout, `FORCE ROW LEVEL SECURITY`, migration procedures, and DR backup architecture.
- **[`.agents/BILLING_AND_FINANCE.md`](.agents/BILLING_AND_FINANCE.md)** — Integer minor-unit (`BIGINT` kopecks) ledger, idempotency keys, split payments, refunds, family balances, and payroll models.
- **[`.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md`](.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md)** — Wheeler 2.5D anatomical odontogram, permanent (`11–48`) & pediatric (`51–85`) dentition, and surface-level tracking.
- **[`.agents/WAREHOUSE_AND_SUPPLY.md`](.agents/WAREHOUSE_AND_SUPPLY.md)** — Procedure BOM consumption, soft negative stock, and sterilization batch workflows.
- **[`.agents/DOCUMENTS_LIFECYCLE.md`](.agents/DOCUMENTS_LIFECYCLE.md)** — Printable clinical documents, PDF export, SHA-256 integrity hashes, and draft/signed states.
- **[`.agents/MOBILE_DESIGN_APPLE_HIG.md`](.agents/MOBILE_DESIGN_APPLE_HIG.md)** — Mobile/tablet ergonomics (`<= 768px`, `>= 44px` touch targets, bottom sheets, zero horizontal overflow).
- **[`.agents/AI_ASSISTANT_RULES.md`](.agents/AI_ASSISTANT_RULES.md)** — Solo clinical AI assistant harness, runtime isolation (`web_browser`, `desktop_native`, `android_capacitor`), and voice dictation pipeline.

### Public Technical Guides (`docs/`)
- **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** — System overview, 3-tier UX model, low-spec hardware optimizations, 3D CBCT MPR pipeline, and clinical data model.
- **[`docs/DEPLOYMENT_GUIDE.md`](docs/DEPLOYMENT_GUIDE.md)** — On-premises vs. VPS deployment topologies, LAN QR onboarding, blackout recovery, and encrypted backups.
- **[`docs/CLI_REFERENCE.md`](docs/CLI_REFERENCE.md)** — `scripts/dente-cli.mjs` commands (`doctor`, `preflight`, `info`) and verification scripts.
- **[`docs/CLINICAL_USER_MANUAL.md`](docs/CLINICAL_USER_MANUAL.md)** — End-user clinical workflows for chairside reception, imaging, treatment planning, and back-office operations.
