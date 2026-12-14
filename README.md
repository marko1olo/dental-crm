<div align="center">

<img src="apps/web/public/icon.svg" width="88" height="88" alt="DENTE Dental CRM Logo" />

# DENTE Dental CRM

**Local-First Clinical & Practice Management Platform for Dentistry**  
*Локально-первичная МИС и CRM для частных стоматологических кабинетов и клиник*

[![GitHub Pages](https://img.shields.io/badge/Showcase-GitHub%20Pages-0d9488?style=for-the-badge&logo=github)](https://marko1olo.github.io/dental-crm/)
[![React 19](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Fastify 5](https://img.shields.io/badge/Fastify-5-000000?style=for-the-badge&logo=fastify&logoColor=white)](https://fastify.dev/)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-4169e1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-Source--Available-334155?style=for-the-badge)](LICENSE.md)

[Interactive Showcase](https://marko1olo.github.io/dental-crm/) · [Screenshots](#screenshots) · [Quickstart](#quickstart) · [Architecture](#repository-map) · [Roadmap](#status--roadmap) · [Documentation map](#documentation-map) · [Contributing](CONTRIBUTING.md) · [Docs Hub](docs/README.md)

</div>

---

## Overview / О проекте

**DENTE** is a TypeScript monorepo implementing a full-stack clinical workspace and practice management system for outpatient dental clinics — built first for **solo practitioners and 1–3 chair practices**, while scaling cleanly to multi-chair and multi-branch teams.

Unlike cloud-only SaaS CRMs or rigid legacy monoliths, DENTE is built around four engineering principles:

1. **Local-First Data Sovereignty:** Runs directly on clinic hardware (Windows, macOS, Linux, or Docker) backed by native **PostgreSQL 18** with Row-Level Security (`FORCE ROW LEVEL SECURITY`) and a client-side IndexedDB outbox for unstable connections.
2. **Doctor Autonomy at the Chair:** Primary clinical actions (*Save*, *Print*, *Complete Visit*, *Checkout*) are never artificially disabled because of secondary fields. Physiological norms populate immediately, drafts autosave continuously, and physicians can apply warranty discounts up to 100% without administrative lockouts.
3. **Integer-Exact Financial Ledger:** All invoices, split payments (cash, card terminal, SBP QR, family deposit, installments), refunds, and doctor payroll calculations operate in integer minor units (`BIGINT` kopecks) to avoid floating-point rounding drift.
4. **Multi-Platform Reach:** Ships as a React 19 Web/PWA client, a standalone Windows Desktop app (`electron/`), an Android Capacitor wrapper (`android/`), and a 24/7 VPS relay + public booking stack (`deploy/`, `apps/cloud-relay/`).

<div align="center">
  <img src="assets/readme-care-path.svg" alt="DENTE Connected Clinic Workflow" width="100%" />
</div>

---

## Screenshots

All screenshots below are real captures from the React 19 + Fastify 5 application (`1440×900`):

### Chairside Visit & Interactive FDI Odontogram
Anatomical permanent (`11–48`) and pediatric (`51–85`) tooth charts with surface-level tracking (`M/O/D/V/L`), batch selection, shorthand keyboard input, passive allergy warnings, and physiological norm presets.

![Chairside Workspace and Wheeler 2.5D Odontogram](docs/screenshots/showcase/chairside-odontogram.png)

### 3D CBCT / DICOM Multi-Planar Studio
Browser-based CBCT workstation with synchronized Axial, Coronal, Sagittal, 3D volume rendering, curved OPG panoramic reconstruction, cross-sections, Hounsfield window presets, and implant planning.

| 3D MPR & Volume View | Panoramic OPG & Cross-Sections |
| :---: | :---: |
| ![3D CBCT MPR Studio](docs/screenshots/showcase/cbct-mpr-studio.png) | ![CBCT Panoramic OPG](docs/screenshots/showcase/cbct-panoramic.png) |

### Schedule, Treatment Plans, Cashbox & Patient Portal

| Multi-Chair Schedule | Tiered Treatment Plans (Economy / Optimum / Premium) |
| :---: | :---: |
| ![Schedule Grid](docs/screenshots/showcase/schedule-grid.png) | ![Treatment Plans Comparison](docs/screenshots/showcase/treatment-plans.png) |

| Split Cashbox & Discounts | Patient Portal (PWA Dark Mode) |
| :---: | :---: |
| ![Cashbox Split Checkout](docs/screenshots/showcase/cashbox-checkout.png) | ![Patient Portal Dark](docs/screenshots/showcase/patient-portal-dark.png) |

---

## Core Capabilities

- **Scheduling & Front Desk:** Multi-chair timeline and agenda views, fast appointment creation without mandatory assistant assignment, waitlist matching, emergency buffers, and waiting lounge display.
- **Clinical EMR & Odontogram:** Structured visit diary (Complaints / Status / ICD-10 / Treatment) with debounced autosave, clinical templates, dental voice dictation pipeline (Gemini Live / STT with privacy controls), periodontal PSR screening, and printable clinical forms/consents.
- **Diagnostics & Imaging:** 2D RVG viewer and 3D CBCT/DICOM MPR studio (`@cornerstonejs/core`, `three`, `dicom-parser`, WebWorkers) with implant collision and bone density tools.
- **Treatment Plans & Finance:** Side-by-side Economy / Optimum / Premium plan presenter, installment schedules, integer-exact cashbox with multi-tender split payments, family deposits, refunds ledger (`refunded` status, non-cash bypasses the cash drawer), doctor payroll (3 discount models, advances, chair rental, prior-debt carry-over), Hamilton-apportioned mixed VAT receipts, and tax-deduction certificates (codes 1 / 2) with XML export.
- **Back-Office & Operations:** Quiet background warehouse consumption via procedure BOMs (with soft negative stock so chairside care never stalls), dental lab order tracking (+ guest lab portal), sterilization batch logs, omnichannel messaging (Telegram, WhatsApp, VK, SMS, telephony webhooks), and clinic migration tools (dry-run reconciliation report + rollback).
- **Integrations (RF / CIS / Global):** Acquiring (T-Bank, YooKassa, Alfa, Tochka, Stripe, Kaspi, Payme, Click), cloud VPBX telephony (MegaFon, Beeline, MTS, Sipuni, Rostelecom), messenger bridges, cloud KKT + 1C EnterpriseData + EDO, aggregator booking feeds, Zero-PHI CalDAV, HL7 FHIR R4, and an `n8n` node package (`packages/n8n-nodes-dente`).
- **Offline & Sync:** IndexedDB outbox with UUIDv7 `Idempotency-Key`, per-tooth 3-way merge, temp-ID resolver, storage quota guard, LAN `dente.local` TLS and warm standby.
- **Patient Facing:** Online booking page, one-tap confirmation links, and installable PWA patient cabinet.

---

## Quickstart

### Prerequisites

Verified against root `package.json`:
- **Node.js** `>= 22.0.0` (CI runs Node 24)
- **npm** `>= 10.0.0`
- **PostgreSQL 18** on `127.0.0.1:5432` (or Docker Compose)

### 1. Local Development (Web + API)

```bash
# 1. Clone repository
git clone https://github.com/marko1olo/dental-crm.git
cd dental-crm

# 2. Install workspace dependencies
npm install

# 3. Create environment configuration
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD and DATABASE_URL (and dev secrets if needed)

# 4. Build shared domain package (@dental/shared)
npm run build -w @dental/shared

# 5. Apply PostgreSQL migrations
npm run db:migrate

# 6. Run environment & port diagnostics
npm run dente:doctor

# 7. Start API + Web concurrently
npm run dev
```

After startup:
- **Web Client (`@dental/web`):** `http://127.0.0.1:5173` (Vite proxies `/api` to `127.0.0.1:4100`)
- **Fastify API (`@dental/api`):** `http://127.0.0.1:4100`
- **Public Website (`@dental/website`):** `npm run dev -w @dental/website` -> `http://127.0.0.1:4321`

### 2. Docker Compose (Root Stack)

```bash
# Configure mandatory variables in .env:
# POSTGRES_USER, POSTGRES_PASSWORD, AUTH_TOKEN_SECRET, DENTE_CLINICAL_ADMIN_SECRET, WEB_ORIGIN
docker compose up -d --build
```

Services in `docker-compose.yml`: `postgres` (internal `5432`), `api` (`npm run db:migrate && node dist/server.js`, internal `4100`), `web` (Nginx on port `80`).  
For 24/7 cloud VPS relay + Caddy TLS + Redis booking queue, see [`deploy/README.md`](deploy/README.md).

### 3. CLI Utilities & On-Premises Installers

```bash
npm run dente:doctor     # 8-point check: OS, Node, ports, LAN IP, disk space, PostgreSQL
npm run dente:preflight  # Stale postmaster.pid cleanup, port 5432/5438 check, migrations audit
npm run dente:info       # Clinic LAN URLs + terminal QR code for tablet onboarding
```

- **macOS (`launchd` service):** [`installer/macos/README.md`](installer/macos/README.md) (`bash installer/macos/install-macos.sh`, serves on port `4000`)
- **Windows (`WinSW` + Inno Setup):** [`installer/windows/README.md`](installer/windows/README.md) (`Setup-DenteLanNetwork.ps1`, `build-installer.ps1`)
- **Desktop Electron / Android Capacitor:** `npm run build:desktop`, `npm run build:mobile`, `npm run build:pwa`

---

## Repository Map

| Directory | Package / Purpose | Details |
| :--- | :--- | :--- |
| [`apps/web`](apps/web/README.md) | `@dental/web` | React 19 + Vite 6 + Tailwind v4 + Zustand + Cornerstone3D SPA |
| [`apps/api`](apps/api/README.md) | `@dental/api` | Fastify 5 + Drizzle ORM 0.45 (`316` `pgTable` definitions in `105` schema files; `0000` baseline + monotonic SQL migrations, top in `main` = `0343`) |
| [`apps/website`](apps/website/README.md) | `@dental/website` | Public product landing & SSG site |
| [`apps/cloud-relay`](apps/cloud-relay/README.md) | `@dental/cloud-relay` | WebSocket relay tunnel connecting on-prem clinic servers with cloud portals |
| [`packages/shared`](packages/shared/README.md) | `@dental/shared` | Shared Zod contracts, integer money math (`money.ts`), FDI/perio/treatment/CBCT domain engines, generated OpenAPI 3.1 client |
| `packages/n8n-nodes-dente` | `n8n-nodes-dente` | Community `n8n` nodes for the Open Platform webhooks/API |
| [`electron`](electron/package.json) | `@dental/desktop` | Windows Electron 35 standalone runtime |
| `android/` | Capacitor 8 | Native Android build target (`ru.dente.crm`) |
| [`deploy`](deploy/README.md) | Cloud VPS pack | Production Caddy v2 + Redis + `booking-server` + `cloud-relay` Compose stack |
| [`installer`](installer/README.md) | On-Premises installers | macOS LaunchAgent and Windows Service (`WinSW` / Inno Setup) scripts |
| [`docs`](docs/README.md) | Knowledge Hub & Pages | Technical specs, deployment/CLI guides, and GitHub Pages showcase (`docs/index.html`) |
| `scripts/` | Tooling & Gates | Typecheck guard, encoding checks, AST purity/ratchet checks, OpenAPI generator, `dente-cli.mjs` |
| `.agents/` | Engineering governance | Canonical specs, domain bibles, release plans (`architecture/v2-horizon/`) — see [Documentation map](#documentation-map) |

---

## Verification & Quality Checks

```bash
npm run typecheck                  # 6-stage TypeScript check (@dental/shared, @dental/api, @dental/web)
npm run check:encoding             # Strict UTF-8 without BOM across repository files
npm run check:diff                 # Staged-diff safety: no `any`, silent catch, secrets, hacks
npm run check:ratchet              # Monotonic quality ratchet (casts, `!`, empty catch, fake tests)
npm run check:migration-drift      # Drizzle schema ⇄ SQL migrations parity (must be 0)
npm run check:dynamic-imports      # Dynamic import integrity check
npm run check:env-contract         # Validates required production env vars against .env.example
npm run audit:dice -- --strict     # Random architectural sample audit (lines, API doors, schema fields, UI buttons)
npm test -w @dental/shared         # Shared domain unit tests
npm test -w @dental/web            # Frontend unit & component tests
npm test -w @dental/api            # API & PostgreSQL integration tests
```

The full 15-gate Definition of Done (incl. live `check:ui-xray` and 4-state screenshots: desktop 1440×900 / mobile 390×844 × light / dark) is described in [`GEMINI.md`](GEMINI.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md).

---

## Status & Roadmap

DENTE is under active engineering development toward a 5-clinic pilot (`PILOT-0`). Snapshot as of **2026-12-14** (`main` @ `b8efdf752d`); the live source of truth is [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md).

| Track | State |
| :--- | :--- |
| **Done in `main`** | Monorepo TypeScript build at 0 errors; PostgreSQL 18 schema with `FORCE ROW LEVEL SECURITY` and route factories (strict tenant DB trap on by default); `RESTRICT` FKs on finance/clinical data and `DATE`/`TIMESTAMPTZ` normalization (DDL `0341`/`0342`); CIS currencies, IKPU and BIN/IIN profiles (DDL `0343`); PgBouncer-safe RLS; `DENTETB2` encrypted backup/restore; Zustand v5 store split; Wheeler 2.0 odontogram with warm VITA palette; CBCT darkroom for 4 GB / Intel UHD; UI Kit 2.0 in schedule, patients, documents; sealed AI gateway + on-device STT; RF cluster pack and A/B desktop updater; full RF/CIS/global integration bus (waves `W49–W52`); migration torture engine; CSV formula-injection guard and A4 finance PDFs. |
| **In progress** | Schedule redesign (`W07R`), settings (`W08`), imaging (`W11`) and clinical core (`W12A`) UI Kit migration, 3D-hybrid odontogram underlay (`W57C`), fiscal saga + inter-branch clearing + acquiring reconciliation (DDL `0344`, `W18`). |
| **Next** | Offline tombstones (DDL `0345`), 70-screen E2E + 15-gate pilot certification (`W30–W31`), Schedule 2.0 with breaks/swaps (`W62`), warehouse ⇄ chair stock (`W63`), payroll/tax calendar (`W64`), doctor price overrides (`W65`), and the dentist-pain backlog `H-38..H-46` (DDL `0361–0371`). |
| **Horizon v4 (2027–2028)** | AI care coordinator, longitudinal perio/endo tracking, quality control & SaMD traceability, open platform SDK, CFO data room, Zero-PHI control plane with licensing and partner revenue share. |

---

## Documentation Map

| Need | Read |
| :--- | :--- |
| Product & architecture overview | [`README_ARCHITECTURE.md`](README_ARCHITECTURE.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`PROJECT.md`](PROJECT.md) |
| Run, deploy, operate | [`docs/DEPLOYMENT_GUIDE.md`](docs/DEPLOYMENT_GUIDE.md), [`docs/CLI_REFERENCE.md`](docs/CLI_REFERENCE.md), [`deploy/README.md`](deploy/README.md), [`installer/README.md`](installer/README.md) |
| Clinical end-user workflows | [`docs/CLINICAL_USER_MANUAL.md`](docs/CLINICAL_USER_MANUAL.md) |
| Engineering rules (46 mandates, 15 gates) | [`GEMINI.md`](GEMINI.md), [`AGENTS.md`](AGENTS.md), [`.agents/AGENTS.md`](.agents/AGENTS.md), [`.agents/INDEX.md`](.agents/INDEX.md) |
| Domain specs | [`.agents/DATABASE.md`](.agents/DATABASE.md), [`.agents/BILLING_AND_FINANCE.md`](.agents/BILLING_AND_FINANCE.md), [`.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md`](.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md), [`.agents/WAREHOUSE_AND_SUPPLY.md`](.agents/WAREHOUSE_AND_SUPPLY.md), [`.agents/DOCUMENTS_LIFECYCLE.md`](.agents/DOCUMENTS_LIFECYCLE.md), [`.agents/MOBILE_DESIGN_APPLE_HIG.md`](.agents/MOBILE_DESIGN_APPLE_HIG.md), [`.agents/AI_ASSISTANT_RULES.md`](.agents/AI_ASSISTANT_RULES.md) |
| Release plan & execution order | [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) (DDL queue, active slots) → [`08_RELEASE_MASTERPLAN_42_WAVES.md`](.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) (65 waves, volumes `08A..08M`) → [`07_HYDROGEN_READY_TASK_CARDS.md`](.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) (task cards `H-1..H-46`) |
| Live debt & active claims | [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md) |
| Historical reports (read-only, not current) | `API_DISCREPANCY_REPORT.md`, `ARCHITECT_HANDOVER.md`, `FINAL_INVESTIGATION_REPORT.md`, `HANDOVER_AUDIT_2026-07-26.md`, `implementation_plan.md`, `ORIGINAL_REQUEST.md`, `TEST_READY.md`, `BACKLOG.md`, `*_ARCHIVE.md` |

## Community

- **Contributing Guide:** [`CONTRIBUTING.md`](CONTRIBUTING.md)
- **Security Policy:** [`SECURITY.md`](SECURITY.md)
- **Code of Conduct:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## License

Source code and usage terms are governed by [`LICENSE.md`](LICENSE.md) (**Source-Available Commercial License** — free to inspect, study, audit, and contribute; commercial clinical redistribution requires agreement with the author). *(Note: workspace `package.json` metadata currently still carries legacy `"license": "MIT"` fields pending alignment with `LICENSE.md`.)*
