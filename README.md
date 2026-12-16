<div align="center">

<a href="https://marko1olo.github.io/dental-crm/">
  <img src="assets/banner.svg" alt="DENTE Dental CRM — Local-First Clinical MIS &amp; 3D CBCT Platform" width="100%" />
</a>

<br /><br />

# DENTE Dental CRM

**Local-First Clinical MIS, 3D CBCT Workstation &amp; Practice Operating System**  
*Локально-первичная МИС и CRM для частных стоматологических кабинетов (1–3 кресла) и сетевых клиник*

[![GitHub Pages](https://img.shields.io/badge/Live%20Showcase-GitHub%20Pages-0d9488?style=for-the-badge&logo=github)](https://marko1olo.github.io/dental-crm/)
[![React 19](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Fastify 5](https://img.shields.io/badge/Fastify-5.3-000000?style=for-the-badge&logo=fastify&logoColor=white)](https://fastify.dev/)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-4169e1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-0.45-c5f74f?style=for-the-badge&logo=drizzle&logoColor=black)](https://orm.drizzle.team/)
[![Electron 35](https://img.shields.io/badge/Electron-35-47848f?style=for-the-badge&logo=electron&logoColor=white)](electron/package.json)
[![Capacitor 8](https://img.shields.io/badge/Capacitor-8-119eff?style=for-the-badge&logo=capacitor&logoColor=white)](capacitor.config.ts)
[![License](https://img.shields.io/badge/License-Source--Available-334155?style=for-the-badge)](LICENSE.md)

[Interactive Showcase](https://marko1olo.github.io/dental-crm/) · [Screenshots](#screenshots) · [Metrics](#architecture-at-a-glance) · [Quickstart](#quickstart) · [Repository Map](#repository-map) · [Roadmap](#status--roadmap) · [Documentation](#documentation-map) · [Contributing](CONTRIBUTING.md)

</div>

---

## Overview / О проекте

**DENTE** is a TypeScript monorepo implementing a full-stack clinical workspace and practice management platform for outpatient dentistry — designed first for **solo practitioners and 1–3 chair clinics** (`solo_doctor` capabilities without mandatory assistants or payer INN friction at the chair), while scaling to multi-chair and multi-branch clinics.

1. **Local-First Data Sovereignty:** Runs directly on clinic hardware (Windows, macOS, Linux, or Docker) backed by native **PostgreSQL 18** with `FORCE ROW LEVEL SECURITY` (`5` tenant-safe `routeFactories`), plus a client-side IndexedDB outbox, `sync_tombstones` (`DDL 0345`), and LAN warm-standby fencing (`dente.local` TLS) for unstable internet links.
2. **Doctor Autonomy at the Chair:** Primary clinical CTAs (*Save*, *Print*, *Complete Visit*, *Checkout*) never lock behind secondary form fields. Physiological norms populate immediately, clinical notes autosave continuously, and physicians can apply warranty discounts up to 100% without admin PIN roadblocks.
3. **Integer-Exact Financial Ledger:** Invoices, split payments (cash, acquiring terminal, SBP QR, family deposit, installments), refunds ledger (`refunded`), Hamilton-apportioned mixed VAT receipts, and doctor payroll run in integer minor units (`BIGINT` kopecks — no floating-point rounding drift).
4. **Cross-Platform Runtime:** Ships as a React 19 Web/PWA client, standalone Windows Desktop app (`electron/`), Android Capacitor wrapper (`android/`), and 24/7 VPS cloud relay + public booking stack (`deploy/`, `apps/cloud-relay/`).

<div align="center">
  <img src="assets/readme-care-path.svg" alt="DENTE Connected Clinic Workflow" width="100%" />
</div>

---

## Architecture at a Glance

Verified directly against repository gates (`2026-12-14`, `main` @ `5f1efba0e4`):

| Layer | Verified Scale on `main` | Key Guarantees |
| :--- | :--- | :--- |
| **PostgreSQL 18 & Drizzle ORM** | **`323`** Drizzle / **`324`** PG18 tables, **`5 081`** columns, **`49`** enums (`105` schema files), **`29`** active SQL migrations (`0000`..`0346`) | `check:migration-drift = 0`, `FORCE ROW LEVEL SECURITY`, `RESTRICT` FK on finance/clinical tables (`DDL 0341`, `0346`), native `DATE`/`TIMESTAMPTZ` (`DDL 0342`), Batch A+B `136` `bigint({ mode: "bigint" })` columns (`H-53`) |
| **Fastify 5 API & OpenAPI 3.1** | **`1 661`** API operations across **`1 423`** unique paths (`1 182` route files, `3 503` TS files) | `check:backend-rot = 0` (`3 899` files, 24 AST rules), `check:doors = 0`, `check:route-factories = 0`, `openapi:generate -- --check = 0` |
| **React 19 Web & PWA** | **`10 008`** TypeScript / TSX modules, shared `@dental/shared` domain contracts (`1 486` TS files) | Desktop HIG (`h-9`) + Mobile HIG (`<=768px`, `>=44×44px` touch targets, `0px` horizontal overflow), Zustand v5 + React Query v5 |
| **Imaging, Sync & DR** | Cornerstone3D + Three.js + DICOM WebWorkers + `DENTETB2` encrypted archive | Low-spec 4 GB / Intel UHD darkroom mode, zero-copy MPR/OPG slicing, 2-pass FK-DAG backup/restore, 12 sync upcasters |

---

## Screenshots

All captures below are real screenshots from the React 19 + Fastify 5 application (`1440×900` desktop & `390×844` mobile) stored in [`docs/screenshots/showcase/`](docs/screenshots/showcase/) (`15` curated frames):

### 1. Chairside Visit & 3D-Hybrid Wheeler Odontogram (Light & Dark)
Interactive permanent (`11–48`) and pediatric (`51–85`) dental chart with translucent gingiva, occlusal curves, `M/O/D/V/L` surface tracking, keyboard shorthand entry, live fee estimates, and light/dark UI parity.

| Light Mode (`1440×900`) | Dark Mode (`1440×900`) |
| :---: | :---: |
| ![Chairside 3D Odontogram Light](docs/screenshots/showcase/chairside-odontogram.png) | ![Chairside 3D Odontogram Dark](docs/screenshots/showcase/chairside-odontogram-dark.png) |

### 2. 3D CBCT / DICOM Darkroom Workstation
In-browser CBCT workstation with synchronized Axial, Coronal, Sagittal MPR slices, 3D volume rendering, curved OPG panoramic reconstruction with cross-sections, Hounsfield bone presets, and implant placement tools.

| 3D MPR & Volume View (`600×600×312`) | Panoramic OPG & Ridge Cross-Sections |
| :---: | :---: |
| ![3D CBCT MPR Studio](docs/screenshots/showcase/cbct-mpr-studio.png) | ![CBCT Panoramic OPG](docs/screenshots/showcase/cbct-panoramic.png) |

### 3. Schedule, Multi-Variant Treatment Plans & Integer-Exact Cashbox

| Day Grid by Chair (`1440×900` Light) | Weekly Agenda Timeline (`1440×900` Dark) |
| :---: | :---: |
| ![Schedule Day Grid Light](docs/screenshots/showcase/schedule-grid.png) | ![Schedule Agenda Week Dark](docs/screenshots/showcase/schedule-week-dark.png) |

| Tiered Plans (Economy / ★ Optimum / Premium) | Split Cashbox, Discounts & Family Deposit |
| :---: | :---: |
| ![Treatment Plans Comparison](docs/screenshots/showcase/treatment-plans.png) | ![Cashbox Split Checkout](docs/screenshots/showcase/cashbox-checkout.png) |

### 4. Clinical Documents, Quick Booking & Patient Portal (PWA)

| 17 Clinical & Legal Templates Registry | Hydrated A4 Informed Consent Preview |
| :---: | :---: |
| ![Documents Catalog Light](docs/screenshots/showcase/documents-catalog.png) | ![Hydrated A4 Consent Form](docs/screenshots/showcase/documents-consent-a4.png) |

| Zero-Friction Quick Booking (Dark Mode) | Patient Portal PWA (Dark Mode) |
| :---: | :---: |
| ![Quick Booking Dark](docs/screenshots/showcase/schedule-quick-booking-dark.png) | ![Patient Portal Dark](docs/screenshots/showcase/patient-portal-dark.png) |

### 5. Apple Mobile HIG (`390×844` Thumb-Zone First)

| Dental Chart (`390×844`) | CBCT Axial Slice (`390×844`) | Mobile Schedule (`390×844`) |
| :---: | :---: | :---: |
| ![Mobile Odontogram 390px](docs/screenshots/showcase/chairside-odontogram-mobile.png) | ![Mobile CBCT Darkroom 390px](docs/screenshots/showcase/cbct-mobile-darkroom.png) | ![Mobile Schedule 390px](docs/screenshots/showcase/schedule-mobile.png) |

---

## Core Capabilities

- **Scheduling & Front Desk:** Multi-chair day grid & weekly agenda views, quick booking without mandatory assistant selection, waitlist matching, emergency slots, and Zero-PHI waiting lounge display.
- **Clinical EMR & Odontogram:** Structured visit diary (Complaints / Status / ICD-10 / Treatment) with debounced autosave, clinical templates, voice dictation pipeline (Gemini Live BiDi + offline STT fallback), periodontal PSR charting, and passive allergy banners.
- **Diagnostics & 3D CBCT:** 2D RVG sensor viewer and 3D CBCT/DICOM MPR studio (`@cornerstonejs/core`, `three`, `dicom-parser`, WebWorkers) with curved OPG panoramic reconstruction and bone density presets.
- **Treatment Plans & Finance:** Side-by-side Economy / ★ Optimum / Premium plan presenter, installment schedules, split checkout (`BIGINT` kopecks), refunds ledger (`refunded` status, non-cash bypasses drawer), doctor payroll (3 discount models, advances, chair rental, prior-debt carry-over), Hamilton-apportioned mixed VAT receipts, and tax-deduction XML (`КНД 1151156` codes 1 / 2).
- **Back-Office & Operations:** Quiet background BOM consumable write-offs (soft negative stock so clinical work never stalls), dental lab tracking + guest lab portal, sterilization autoclave logs, omnichannel messaging, and dry-run migration reconciliation with rollback.
- **Integrations (RF / CIS / Global):** Acquiring (T-Bank, YooKassa, Alfa, Tochka, Stripe, Kaspi, Payme, Click), cloud VPBX telephony, messenger bridges, cloud KKT + 1C EnterpriseData + EDO, aggregator booking (2-phase slot lock), Zero-PHI CalDAV, HL7 FHIR R4, and `n8n` nodes (`packages/n8n-nodes-dente`).
- **Offline & Sync:** IndexedDB outbox with UUIDv7 `Idempotency-Key`, 12 schema upcasters, `sync_tombstones`, temp-ID chain resolver, storage quota guard, LAN `dente.local` TLS & warm standby fencing.
- **Patient Facing:** Public online booking page, one-tap confirmation links, and installable PWA patient portal.

---

## Quickstart

### Prerequisites
- **Node.js** `>= 22.0.0` (CI runs Node 24)
- **npm** `>= 10.0.0`
- **PostgreSQL 18** on `127.0.0.1:5432` (or fallback `5438`, or Docker Compose)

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

### 2. Docker Compose & On-Premises Installers

```bash
# Configure mandatory variables in .env:
# POSTGRES_USER, POSTGRES_PASSWORD, AUTH_TOKEN_SECRET, DENTE_CLINICAL_ADMIN_SECRET, WEB_ORIGIN
docker compose up -d --build
```

Services in `docker-compose.yml`: `postgres` (internal `5432`), `api` (`npm run db:migrate && node dist/server.js`, internal `4100`), `web` (Nginx on port `80`).  
- **24/7 Cloud VPS Relay (`Caddy` + `Redis` + `cloud-relay`):** [`deploy/README.md`](deploy/README.md)
- **CLI Diagnostics (`doctor` / `preflight` / `info`):** `npm run dente:doctor`, `npm run dente:preflight`, `npm run dente:info`
- **macOS (`launchd`) & Windows (`WinSW` + Inno Setup):** [`installer/macos/README.md`](installer/macos/README.md) · [`installer/windows/README.md`](installer/windows/README.md)
- **Desktop / Android / PWA builds:** `npm run build:desktop`, `npm run build:mobile`, `npm run build:pwa`

---

## Repository Map

| Directory | Package / Purpose | Details |
| :--- | :--- | :--- |
| [`apps/web`](apps/web/README.md) | `@dental/web` | React 19 + Vite 6 + Tailwind v4 + Zustand 5 + Cornerstone3D SPA (`10 008` files) |
| [`apps/api`](apps/api/README.md) | `@dental/api` | Fastify 5 + Drizzle ORM 0.45 (`323` Drizzle / `324` PG18 tables, `105` schema files, `29` SQL migrations `0000..0346`) |
| [`apps/website`](apps/website/README.md) | `@dental/website` | Public product landing & SSG site |
| [`apps/cloud-relay`](apps/cloud-relay/README.md) | `@dental/cloud-relay` | WebSocket relay tunnel connecting on-prem clinic servers with cloud portals |
| [`packages/shared`](packages/shared/README.md) | `@dental/shared` | Shared Zod contracts, `BIGINT` money math (`money.ts`), FDI/perio/treatment/CBCT engines, generated OpenAPI 3.1 client |
| `packages/n8n-nodes-dente` | `n8n-nodes-dente` | Community `n8n` nodes for Open Platform webhooks/API |
| [`electron`](electron/package.json) | `@dental/desktop` | Windows Electron 35 standalone runtime |
| `android/` | Capacitor 8 | Native Android build target (`ru.dente.crm`) |
| [`deploy`](deploy/README.md) | Cloud VPS pack | Production Caddy v2 + Redis + `booking-server` + `cloud-relay` Compose stack |
| [`installer`](installer/README.md) | On-Premises installers | macOS LaunchAgent and Windows Service (`WinSW` / Inno Setup) scripts |
| [`docs`](docs/README.md) | Knowledge Hub & Pages | Technical specs, deployment/CLI guides, curated showcase PNGs, and GitHub Pages (`docs/index.html`) |
| `scripts/` | Tooling & Gates | Typecheck guard, encoding checks, AST backend/UI purity checks, route-topology analyzer, OpenAPI generator, `dente-cli.mjs` |
| `.agents/` | Engineering governance | Canonical specs, domain bibles, release plans (`architecture/v2-horizon/`) — see [Documentation map](#documentation-map) |

---

## Verification & Quality Checks

### Pre-commit "Iron Gate" (auto-installed)

The pre-commit hook lives at [`scripts/hooks/pre-commit`](scripts/hooks/pre-commit) and is **installed automatically**: the root npm `prepare` script runs `scripts/install-git-hooks.mjs` on `npm install`, setting `core.hooksPath = scripts/hooks` (idempotent, cross-platform; an existing custom `core.hooksPath` is left untouched with a printed notice). Every commit then runs gitleaks + `check:encoding` / `check:diff` / `check:stub-overrides` / `check:fetch-response` / `check:dynamic-imports` and blocks on any failure.

- **gitleaks is fail-closed**: without the binary in `PATH` the commit is blocked, not silently skipped (this repo has had a real token-leak incident). Install it from <https://github.com/gitleaks/gitleaks#installing>. A deliberate, loud one-commit opt-out exists: `DENTE_SKIP_GITLEAKS=1 git commit ...`.
- Manual install / re-check: `node scripts/install-git-hooks.mjs`, then `git config core.hooksPath` must print `scripts/hooks`.

```bash
npm run typecheck -w @dental/shared  # Shared domain TypeScript check (0 errors)
npm run typecheck -w @dental/api     # Backend Fastify + Drizzle TypeScript check (0 errors)
npm run openapi:generate -- --check  # OpenAPI 3.1.0 & typed client parity (0 warnings)
npm run check:migration-drift        # Drizzle schema <-> SQL migrations parity (0 drift)
npm run check:backend-rot            # 24-rule backend AST check (PG18, TX, FORCE RLS, money)
npm run check:doors                  # Single-door UI & API schema guard
npm run check:route-factories        # Tenant route factory & permission enforcement
npm run check:encoding               # Strict UTF-8 without BOM across 20,100+ files
npm run check:diff                   # Staged-diff safety (no `any`, silent catch, secrets, leaks)
npm run check:ratchet -- --no-tighten # Monotonic quality ratchet (casts, `!`, empty catch, test quality)
npm run audit:dice -- --strict       # Randomized architectural audit (200/200 sample)
```

> **Typecheck note:** `@dental/shared` and `@dental/api` build cleanly at `0` TypeScript errors on `main` (`5f1efba0e4`). Repo-wide `npm run typecheck:raw` and `tsconfig.tests.json` alignment are closing alongside active `H-53` Batch C+D (`bigint` test fixtures) and the remaining web UI Kit 2.0 waves (`W12B2`, `W12C`, `H-49P2`). See [`GEMINI.md`](GEMINI.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md) for the full 15-gate Definition of Done.

---

## Status & Roadmap

Snapshot as of **2026-12-14** (`main` @ `5f1efba0e4`, top SQL migration = `0346`); live tracking in [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) and [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md).

| Track | Honest State |
| :--- | :--- |
| **Shipped in `main`** | PostgreSQL 18 core with `FORCE ROW LEVEL SECURITY` (`DENTE_STRICT_TENANT_DB_TRAP=1`), 5 tenant route factories, PgBouncer-safe RLS; `RESTRICT` FKs (`DDL 0341`, `0346`), `DATE`/`TIMESTAMPTZ` normalization (`DDL 0342`), CIS multi-currency + IKPU (`DDL 0343`), `PaymentFiscalSaga` + 3-branch clearing + acquiring reconciliation (`DDL 0344`, `W18`), `sync_tombstones` + `PgOfflineReconcilerStore` + 12 upcasters (`DDL 0345`, `W21`); Batch A+B `136` `bigint` columns (`H-53`); backend monolith split batches `W23-A/B` (`H-17`); route-topology AST wrapper tracing (`H-57AB`); `DENTETB2` encrypted DR (`W20`); Zustand v5 split; Wheeler 2.5D + hybrid 3D odontogram (`W57A–C`); CBCT darkroom for 4 GB (`W11`); UI Kit 2.0 in schedule (`W07`/`W07R`), patients (`W10`), documents (`W09`/`W12B`), clinical core (`W12A`), copilot (`P0`); RF/CIS/global integration buses (`W49–W52`); CSV injection guard + A4 finance PDFs (`H-33 P1`); hybrid LAN TLS + warm standby (`W29`). |
| **In Progress** | Web UI Kit 2.0 & HIG polish waves (`W12B2` shell/header/endo, `W12C` EGISZ/comms/marketing/portal), multi-layer odontogram (`H-49P2 + H-42`), `H-53` Batch C+D (remaining `94` `bigint` schema columns), quality-ratchet burn (`H-58B`). |
| **Next Queue** | Settings UI Kit (`W08`) & `H-33 P2`, dead-route & client-duplicate cleanup (`H-57B–D`, `MINE-44`), remaining backend monolith splits (`W23-C/D`), Zero-PHI Control Plane & research offload (`H-55`/`H-56`), 70-screen E2E + `check:ui-xray` certification (`W30–W31`), desktop/mobile offline hardening (`08N` `H-59..62`), Schedule 2.0 + warehouse-to-chair + dentist-pain backlog (`W62–W67`, `H-34..48`). |
| **Horizon v4 (2027–2028)** | AI care coordinator (`SlotGapFiller`), longitudinal perio/endo tracking, quality control QMS (`785н`), open platform `@dente/sdk`, and CFO `Zero-PHI` Data Room. |

---

## Documentation Map

| Need | Read |
| :--- | :--- |
| Product & architecture overview | [`README_ARCHITECTURE.md`](README_ARCHITECTURE.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`PROJECT.md`](PROJECT.md) |
| Run, deploy, operate | [`docs/DEPLOYMENT_GUIDE.md`](docs/DEPLOYMENT_GUIDE.md), [`docs/CLI_REFERENCE.md`](docs/CLI_REFERENCE.md), [`deploy/README.md`](deploy/README.md), [`installer/README.md`](installer/README.md) |
| Clinical end-user workflows | [`docs/CLINICAL_USER_MANUAL.md`](docs/CLINICAL_USER_MANUAL.md) |
| Engineering rules (46 mandates, 15 gates) | [`GEMINI.md`](GEMINI.md), [`AGENTS.md`](AGENTS.md), [`.agents/AGENTS.md`](.agents/AGENTS.md), [`.agents/INDEX.md`](.agents/INDEX.md) |
| Domain specs | [`.agents/DATABASE.md`](.agents/DATABASE.md), [`.agents/BILLING_AND_FINANCE.md`](.agents/BILLING_AND_FINANCE.md), [`.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md`](.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md), [`.agents/WAREHOUSE_AND_SUPPLY.md`](.agents/WAREHOUSE_AND_SUPPLY.md), [`.agents/DOCUMENTS_LIFECYCLE.md`](.agents/DOCUMENTS_LIFECYCLE.md), [`.agents/MOBILE_DESIGN_APPLE_HIG.md`](.agents/MOBILE_DESIGN_APPLE_HIG.md), [`.agents/AI_ASSISTANT_RULES.md`](.agents/AI_ASSISTANT_RULES.md) |
| Release plan & execution order | [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) → [`08_RELEASE_MASTERPLAN_42_WAVES.md`](.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) (67 waves, `08A..08P`) → [`07_HYDROGEN_READY_TASK_CARDS.md`](.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) (`H-1..H-62`) |
| Live debt, active claims & mines | [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md), [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md) |

## Community & License

- **Contributing Guide:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · **Security Policy:** [`SECURITY.md`](SECURITY.md) · **Accessibility:** [`ACCESSIBILITY.md`](ACCESSIBILITY.md) · **Code of Conduct:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
- **License:** Governed by [`LICENSE.md`](LICENSE.md) (**Source-Available Commercial License** — free to inspect, study, audit, and contribute; commercial clinical redistribution requires agreement with the author). *(Workspace `package.json` metadata currently retains legacy `MIT`/`ISC` license strings pending alignment with `LICENSE.md`.)*
