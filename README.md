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

[Interactive Showcase](https://marko1olo.github.io/dental-crm/) · [Screenshots](#screenshots) · [Quickstart](#quickstart) · [Architecture](#repository-map) · [Roadmap &amp; i18n](#status--roadmap) · [Contributing](CONTRIBUTING.md) · [Docs Hub](docs/README.md)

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

| Multi-Chair Schedule | 3-Tier Treatment Plans |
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
- **Treatment Plans & Finance:** Side-by-side 3-tier treatment plan presenter, installment schedules, integer-exact cashbox with multi-tender split payments, family deposits, refunds ledger, and doctor payroll calculations.
- **Back-Office & Operations:** Quiet background warehouse consumption via procedure BOMs (with soft negative stock so chairside care never stalls), dental lab order tracking (+ guest lab portal), sterilization batch logs, omnichannel messaging (Telegram, WhatsApp, VK, SMS, telephony webhooks), and clinic migration tools.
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
| [`apps/api`](apps/api/README.md) | `@dental/api` | Fastify 5 + Drizzle ORM (`305` `pgTable` definitions, `101` schema files, `21` active SQL migrations up to `0334`) |
| [`apps/website`](apps/website/README.md) | `@dental/website` | Public product landing & SSG site |
| [`apps/cloud-relay`](apps/cloud-relay/README.md) | `@dental/cloud-relay` | WebSocket relay tunnel connecting on-prem clinic servers with cloud portals |
| [`packages/shared`](packages/shared/README.md) | `@dental/shared` | Shared Zod contracts, integer money math (`money.ts`), FDI/perio/treatment/CBCT domain engines |
| [`electron`](electron/package.json) | `@dental/desktop` | Windows Electron 35 standalone runtime |
| `android/` | Capacitor 8 | Native Android build target (`ru.dente.crm`) |
| [`deploy`](deploy/README.md) | Cloud VPS pack | Production Caddy v2 + Redis + `booking-server` + `cloud-relay` Compose stack |
| [`installer`](installer/README.md) | On-Premises installers | macOS LaunchAgent and Windows Service (`WinSW` / Inno Setup) scripts |
| [`docs`](docs/README.md) | Knowledge Hub & Pages | Technical specs, deployment/CLI guides, and GitHub Pages showcase (`docs/index.html`) |
| `scripts/` | Tooling & Gates | Typecheck guard, encoding checks, AST purity/ratchet checks, OpenAPI generator, `dente-cli.mjs` |

---

## Verification & Quality Checks

```bash
npm run typecheck                  # 6-stage TypeScript check (@dental/shared, @dental/api, @dental/web)
npm run check:encoding             # Strict UTF-8 without BOM across repository files
npm run check:dynamic-imports      # Dynamic import integrity check
npm run check:env-contract         # Validates required production env vars against .env.example
npm test -w @dental/shared         # Shared domain unit tests
npm test -w @dental/web            # Frontend unit & component tests
npm test -w @dental/api            # API & PostgreSQL integration tests
```

---

## Status & Roadmap

DENTE is under active engineering development. Core clinical, scheduling, imaging, billing, and multi-tenant PostgreSQL subsystems are implemented in the repository; several CI/stabilization tracks are actively being closed:

- **Currently Working:** Full monorepo TypeScript build (`@dental/shared`, `@dental/api`, `@dental/web`), Drizzle PostgreSQL 18 schema & `FORCE ROW LEVEL SECURITY` isolation, Wheeler 2.5D odontogram, 3D CBCT MPR/OPG/implant studio, 3-tier treatment plans, integer-kopeck cashbox & split checkout, patient PWA portal, Electron/Capacitor packaging, and automated `dente-cli.mjs` diagnostics.
- **Active Hardening (In Progress):** Aligning legacy CI checks (`check:guarded-headers`, `smoke:schema-column-parity` on `portal_otp_codes`), registering/stabilizing WIP routes and shared radiology wave tests (`wave133`/`wave134`), and calibrating CI API test ratchets.
- **Next Horizon — Internationalization & Multi-Region Scale (i18n / l10n):** Decoupling all user-facing strings into locale bundles, supporting multi-language clinical UI (CIS languages + English and regional localizations), configurable currencies/minor units beyond RUB, and region-agnostic tax/fiscal adapters.

---

## Documentation & Community

- **Architecture Overview:** [`README_ARCHITECTURE.md`](README_ARCHITECTURE.md) & [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **Deployment Guide:** [`docs/DEPLOYMENT_GUIDE.md`](docs/DEPLOYMENT_GUIDE.md)
- **CLI Reference:** [`docs/CLI_REFERENCE.md`](docs/CLI_REFERENCE.md)
- **Clinical User Manual:** [`docs/CLINICAL_USER_MANUAL.md`](docs/CLINICAL_USER_MANUAL.md)
- **Contributing Guide:** [`CONTRIBUTING.md`](CONTRIBUTING.md)
- **Security Policy:** [`SECURITY.md`](SECURITY.md)
- **Code of Conduct:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## License

Source code and usage terms are governed by [`LICENSE.md`](LICENSE.md) (**Source-Available Commercial License** — free to inspect, study, audit, and contribute; commercial clinical redistribution requires agreement with the author). *(Note: workspace `package.json` metadata currently still carries legacy `"license": "MIT"` fields pending alignment with `LICENSE.md`.)*
