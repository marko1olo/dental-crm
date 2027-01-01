<div align="center">

<a href="https://marko1olo.github.io/dental-crm/">
  <img src="assets/banner.svg" alt="DENTE Dental CRM — Local-First Clinical MIS, 3D CBCT &amp; AI Copilot" width="100%" />
</a>

<br /><br />

# DENTE Dental CRM

**Local-First Clinical MIS, 3D CBCT Workstation &amp; AI Copilot for Dentistry**  
*Стоматологическая МИС в клинике: от кабинета на 1–3 кресла до сети клиник*

[![Live Showcase](https://img.shields.io/badge/Live_Showcase-GitHub_Pages-0d9488?style=flat-square&logo=github)](https://marko1olo.github.io/dental-crm/)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18_FORCE_RLS-0f172a?style=flat-square&logo=postgresql&logoColor=60a5fa)](https://www.postgresql.org/)
[![React 19 + Fastify 5](https://img.shields.io/badge/React_19_%2B_Fastify_5-TypeScript_5.8-0f172a?style=flat-square&logo=typescript&logoColor=38bdf8)](https://www.typescriptlang.org/)
[![Electron 35 + Android](https://img.shields.io/badge/Electron_35_%2B_Android-Capacitor_8-0f172a?style=flat-square&logo=electron&logoColor=9feaf9)](electron/package.json)
[![15 Quality Gates](https://img.shields.io/badge/Quality_Gates-15_AST_Ratchet-0f766e?style=flat-square)](#15-quality-gates)
[![License](https://img.shields.io/badge/License-Source--Available-334155?style=flat-square)](LICENSE.md)

[Showcase](https://marko1olo.github.io/dental-crm/) · [Why DENTE](#why-dente) · [Comparison](#dente-vs-typical-cloud-dental-saas) · [Verified Scale](#verified-scale) · [Architecture](#system-architecture) · [Screenshots](#screenshots) · [Quickstart](#quickstart) · [Gates](#15-quality-gates) · [Docs](#documentation-map)

</div>

---

## Why DENTE

DENTE is a TypeScript monorepo built around a simple clinical rule: **solo practitioners (1–3 chairs) come first**, with zero mandatory assistants, reception desks, or cloud lock-in — while multi-chair clinics and branches scale onto the exact same PostgreSQL 18 core.

| Pillar | What It Guarantees in Practice |
| :--- | :--- |
| **Local-First Sovereignty** | Runs on clinic hardware (Windows, macOS, Linux, or Docker) backed by native **PostgreSQL 18** with `FORCE ROW LEVEL SECURITY` and `5` tenant-safe `routeFactories`. Client-side IndexedDB outbox, `sync_tombstones`, and LAN Warm Standby (`dente.local:4443` TLS) keep reception and chairside charting alive when internet drops. |
| **Doctor Autonomy** | Primary actions (*Save*, *Print*, *Complete Visit*, *Checkout*) never lock behind secondary form fields. Physiological norms populate immediately, clinical diaries autosave on change, and warranty discounts up to 100% never block on admin PIN prompts. |
| **Integer-Exact Ledger** | Invoices, split payments (cash, card terminal, SBP QR, family deposit, installments), refunds ledger (`refunded` status, non-cash bypasses drawer), mixed VAT receipts, and doctor payroll run in integer minor units (`BIGINT` kopecks — zero float rounding drift). |
| **AI Harness v2 &amp; Multi-Runtime** | One context-aware copilot spans Web/PWA, Electron 35 Desktop (`dente-hw-agent` TLS loopback), and Capacitor 8 Android: server-driven Frozen Core tools plus dynamic lazy discovery (`GET /api/ai/model-manifest`, `crm_discover`), backed by Gemini Live BiDi voice dictation with offline STT fallback. |

<div align="center">
  <img src="assets/readme-care-path.svg" alt="DENTE End-to-End Connected Clinic Workflow" width="100%" />
</div>

### DENTE vs Typical Cloud Dental SaaS

| Engineering &amp; Clinical Dimension | DENTE Dental CRM | Typical Cloud Dental SaaS |
| :--- | :--- | :--- |
| **Data Sovereignty &amp; Offline** | On-prem **PostgreSQL 18** (`FORCE RLS`) + IndexedDB outbox + LAN Warm Standby (`dente.local:4443` TLS) | Cloud-only server; front desk and charting stall when ISP drops |
| **Solo Mode (1–3 Chairs)** | Zero mandatory receptionists, assistants, or payroll bloat; scales onto the same core for branches | Multi-department fields and forced secondary screens even for one chair |
| **Money &amp; Ledger Math** | Integer `BIGINT` kopecks across invoices, split tender, refunds (`refunded`), mixed VAT, and payroll | Floating-point drift and manual reconciliation between tabs |
| **3D CBCT &amp; Radiology** | Built-in WebGL2 / Cornerstone3D MPR, curved OPG &amp; cross-sections in browser (`WebWorker`) | Separate desktop viewer and manual DICOM file transfers |
| **Patient Portal &amp; Comms** | Built-in Zero-PHI PWA portal (family wallet, SBP payment, SMS consents, QR pass) with zero per-patient fee | Paid add-on or disconnected third-party booking widget |
| **Change Safety &amp; Audit** | **15 automated gates** (`migration-drift = 0`, `test-safety = 0/0`, `FORCE RLS`, 16 PNG-derived AST guards) | Manual regression testing and drifting schemas |

---

## Verified Scale

Every baseline number below was measured directly on **2026-12-26** (`main` full-gate snapshot, `DDL 0356`); live disk counts as of **`2027-01-01`** (`main` @ `0d63a15986`, **`DDL 0364`**, **`349` SQL migrations**, **`93` SSG HTML / `47` routes / `43` sitemap**, **`0`** internal uncalled routes) are reflected in the rows and delta note below. No estimated metrics or fabricated usage claims.

| Layer | Verified Numbers (`2026-12-26` baseline; see `2027-01-01` delta below) | Live Proof / Gate |
| :--- | :--- | :--- |
| **PostgreSQL 18 &amp; Drizzle ORM** | **`326`** Drizzle tables / **`327`** DDL tables (`18` partitions), **`5 136`** columns, **`49`** enums (`2026-12-26` baseline: `106` schema files); live **`2027-01-01`**: **`105`** schema files, **`47`** top-level + **`302`** archived = **`349`** SQL migrations (`0000..0364`, `109` journal entries; next free `0365`) | `check:migration-drift = 0`, `check:superuser-bypass = 0` |
| **Fastify 5 API &amp; OpenAPI 3.1** | **`1 598`** operations across **`1 389`** paths (`openapi.generated.json`), **`1 184`** non-test route files, **`1 591`** factory calls in `routes/` (`Query=463`, `Mutation=568`, `Stream=295`, `Public=226`, `Webhook=39`) | `check:backend-rot = 0`, `check:doors = 0`, `check:route-factories = 0` |
| **AI Harness v2** | Server-driven Frozen Core tools and dynamic CRM discovery across Web, Android, and Desktop (`GET /api/ai/model-manifest`, `crm_discover`; zero hardcoded counts in clients/prompts) | `frozenCoreContract.ts`, `domainCatalog.ts` |
| **Monorepo Code &amp; Ratchet** | **`10 404`** tracked web TS/TSX, **`3 848`** tracked API TS, **`1 534`** tracked shared TS; **`3 261`** tracked test files (`41 566` tracked files total) | `check:ratchet -- --no-tighten = 0`, `check:test-safety = 0/0` across `3 132` test files, `16` new AST/staged guards (`9919555c12`) |
| **UI Purity &amp; Scripts Budget** | Strict UTF-8 without BOM across the repository; **`205 / 205`** scripts budget (`130` top-level scripts in `scripts/`, `0` disposable) | `check:encoding = 0`, `check:scripts-budget = 205/205`, `check:copy-slop = 0/0` on `apps/website/src` |
| **API Caller Hygiene** | `ZERO_UI_CALLER_API_EXPORTS (services)`: **`0`** · `OUTSIDE_SERVICES_ZERO_UI (*Api*.ts)`: **`0 / 1 134`** across **`91`** files (`1 053` direct + `81` transitive) | `check:route-callers = 0` (`2026-12-31`: **`0`** internal uncalled routes per `05C`, `MAX_MULTIPLE_IMPLEMENTATIONS = 222`) |
| **Public SSG Website &amp; DR** | **`93`** SSG HTML files, **`47`** static routes (**`43`** in `sitemap.xml`, `4` `/ab/*` `noindex,follow`), **`0`** broken internal links, **`0`** external CDN refs, **`0`** inline executable scripts; wired into blocking `ci.yml` | `apps/website/dist` live audit (`favicon.svg`, `site.webmanifest`, `og-preview.svg`, `og-preview.png`); `DENTETB2` `AES-256-GCM` 2-pass FK-DAG DR + `BIP-39` |

---

## System Architecture

<div align="center">
  <img src="assets/readme-architecture.svg" alt="DENTE Dental CRM Layered System Architecture" width="100%" />
</div>

---

## Screenshots

Real captures from the React 19 + Fastify 5 application stored in [`docs/screenshots/showcase/`](docs/screenshots/showcase/) (`15` curated frames).

### 1. Chairside Visit &amp; Wheeler 2.5D Odontogram *(auto-switches with GitHub Light/Dark theme)*

Permanent (`11–48`) and pediatric (`51–85`) dental chart with translucent gingiva, `M/O/D/V/L` surface tracking, keyboard shorthand entry, live estimates, and matched Light/Dark parity.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/showcase/chairside-odontogram-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/showcase/chairside-odontogram.png" />
    <img src="docs/screenshots/showcase/chairside-odontogram.png" alt="Chairside 2.5D Wheeler Odontogram (auto Light/Dark)" width="100%" />
  </picture>
  <sub>Direct links: <a href="docs/screenshots/showcase/chairside-odontogram.png">Light (`1440×900`)</a> · <a href="docs/screenshots/showcase/chairside-odontogram-dark.png">Dark (`1440×900`)</a></sub>
</div>

### 2. 3D CBCT / DICOM Darkroom Workstation

Synchronized Axial, Coronal, and Sagittal MPR slices, 3D volume view, curved OPG panoramic reconstruction with ridge cross-sections, Hounsfield bone presets, and implant placement tools (`@cornerstonejs/core`, `three`, WebWorkers).

| 3D MPR &amp; Volume View (`1440×900`) | Curved Panoramic OPG &amp; Cross-Sections (`1440×900`) |
| :---: | :---: |
| ![3D CBCT MPR Studio](docs/screenshots/showcase/cbct-mpr-studio.png) | ![CBCT Panoramic OPG](docs/screenshots/showcase/cbct-panoramic.png) |

### 3. Schedule, Multi-Variant Care Plans &amp; Integer-Exact Cashbox

| Day Grid by Chair (Light `1440×900`) | Weekly Agenda Timeline (Dark `1440×900`) |
| :---: | :---: |
| ![Schedule Day Grid Light](docs/screenshots/showcase/schedule-grid.png) | ![Schedule Agenda Week Dark](docs/screenshots/showcase/schedule-week-dark.png) |

| Tiered Plans (Economy / ★ Optimum / Premium) | Split Cashbox, Discounts &amp; Family Deposit |
| :---: | :---: |
| ![Treatment Plans Comparison](docs/screenshots/showcase/treatment-plans.png) | ![Cashbox Split Checkout](docs/screenshots/showcase/cashbox-checkout.png) |

### 4. Clinical Documents, Quick Booking &amp; Patient Portal (PWA)

| Clinical &amp; Legal Templates Catalog (`1440×900`) | Auto-Filled A4 Informed Consent Preview (`1440×900`) |
| :---: | :---: |
| ![Documents Catalog Light](docs/screenshots/showcase/documents-catalog.png) | ![Auto-Filled A4 Consent Form](docs/screenshots/showcase/documents-consent-a4.png) |

| Quick Booking (Dark `1440×900`) | Patient Portal PWA (Dark `1440×900`) |
| :---: | :---: |
| ![Quick Booking Dark](docs/screenshots/showcase/schedule-quick-booking-dark.png) | ![Patient Portal Dark](docs/screenshots/showcase/patient-portal-dark.png) |

### 5. Mobile HIG (`390×844` Thumb-Zone First)

| Dental Chart (`390×844`) | CBCT Axial Slice (`390×844`) | Mobile Schedule (`780×1688`, 2×) |
| :---: | :---: | :---: |
| ![Mobile Odontogram 390px](docs/screenshots/showcase/chairside-odontogram-mobile.png) | ![Mobile CBCT Darkroom 390px](docs/screenshots/showcase/cbct-mobile-darkroom.png) | ![Mobile Schedule 390px](docs/screenshots/showcase/schedule-mobile.png) |

---

<details>
<summary><strong>What's New — December 2026 (Waves <code>08S</code>–<code>08Y</code>)</strong></summary>

<br />

- **`08S` · Universal Agent Harness v2 (`DDL 0354`):** Byte-frozen core with dynamic server-driven manifest (`GET /api/ai/model-manifest`) and lazy CRM discovery (`crm_discover`), cross-device `copilot_event_log`, 4-layer step transparency (`reason_ru`, `step_note`, `stepOutcome`, `CopilotTurnSummaryCard`), and opt-in PHI masking (`maskPatientPhi = false` by default).
- **`08T` &amp; `08U` · Onboarding 2.0, Lazy KB &amp; Chart System 2.0:** Role-based onboarding tracks, lazy-loaded knowledge base, decomposed `DenteRechartsImpl` charting suite, and upgraded `DenteStatTile` / `DenteRingGauge` / `DenteProgressBar` primitives.
- **`08V` · Clinic Topology, LAN Warm Standby &amp; Offsite DR:** 4 explicit operating modes (`solo_local` / `server_host` / `client_workstation` / `cloud_saas`), `dente.local:4443` TLS with DHCP auto-rebind and split-brain fencing, `AES-256-GCM` `DENTETB2` offsite backup + BIP-39 12-word recovery, and an 8-check LAN health watchdog.
- **`08W` · Auth Hardening, Sessions &amp; Recovery (`DDL 0355`):** `auth_recovery_tokens` (`FORCE RLS` + `initPlan`), printable A4 12-word BIP-39 owner recovery sheet, PIN unlock, active device session manager, `ReauthOverlay`, and cross-tab logout/branch sync.
- **`08X` · Forgotten-Corners Sweep (`18/18` zones):** 8 acquiring adapters with monotonic FSM, booking/DMS/installment concurrency guards, atomic patient merge, BOM/encoding-safe CSV/XLSX import, `HEIC` OOM guards, dental-lab rework ledger, A4 pagination, and niche studio RBAC/timezone parity.
- **`08Y` · Second-Wave Security, Ledger &amp; Schema Hygiene (`DDL 0356`, `48` routes removed):** `escapeHtml` across print HTML templates (`0` inline scripts), unified `daemonScheduler` contract with read-first GET routes, `clinicTimezone` resolver replacing hardcoded defaults, SSRF LAN IP guard, sandboxed CBCT popout with `osControl` preload exposure removed (`380f17936e`), `clinical_tasks` column/index alignment (`0356`), **48** duplicate/dead routes deleted after 2FP review, and `ROT-036/037/042` (`0190c7af2e`: standalone invoice debt SSOT, per-patient tax cap, `communication_events` separation, UUIDv7 short-code migrations, `#workspace-inline-notices` slot).
- **AST Guard Expansion &amp; Security Hardening (`6d24ce8906`, `9919555c12`, `bbad09bdb7`):** **16** new staged/AST guards added inside `check:diff` and `check:test-safety` from `278+` live 4-State PNG verdicts (`ROT-043..054`, staying strictly within the `205/205` `check:scripts-budget`, `54/54 ×2` guard tests), expanded `check:copy-slop` editorial rules, capped Copilot thread/message localStorage persistence, fail-closed A4 print DOM sanitization (`a4DocumentPrinter.ts`), `node:crypto` replacement of remaining `Math.random()` API IDs, and blocking `@dental/website` build + tests in `.github/workflows/ci.yml`.
- **Website &amp; Showcase Hardening (`apps/website` + GitHub Pages):** Externalized hashed `site-shell.js` for strict `script-src 'self'`, `jsonLd` `<` escaping, tariff alignment with `control-plane` `BIGINT` SSOT, `favicon.svg` + `site.webmanifest` + `og-preview.svg` + `og-preview.png`, UTM/A/B link attribution, built-in `dist/` internal link validation, [`apps/website/PLACEHOLDERS_CHECKLIST.md`](apps/website/PLACEHOLDERS_CHECKLIST.md) (`93` HTML, `47` routes, `43` in `sitemap.xml`, `0` external CDN, `0` inline executable scripts), and synced GitHub Pages showcase (`docs/index.html`) with Lightbox inspection and zero raw `.md` links.

</details>

---

## Core Capabilities

- **Scheduling &amp; Front Desk:** Multi-chair day grid and weekly agenda, quick booking without mandatory assistant selection, waitlist matching, emergency slots, and Zero-PHI waiting lounge display.
- **Clinical EMR &amp; Odontogram:** Structured visit diary (Complaints / Status / ICD-10 / Treatment) with debounced autosave, clinical templates, voice dictation (Gemini Live BiDi + offline STT fallback), periodontal PSR charting, and quiet allergy notes.
- **Diagnostics &amp; 3D CBCT:** 2D RVG sensor viewer and 3D CBCT/DICOM MPR studio (`@cornerstonejs/core`, `three`, `dicom-parser`, WebWorkers) with curved OPG panoramic reconstruction and bone density presets.
- **Treatment Plans &amp; Finance:** Economy / ★ Optimum / Premium plan presenter, installment schedules, split checkout (`BIGINT` kopecks), refunds ledger (`refunded` status, non-cash bypasses drawer), doctor payroll (3 discount models, advances, chair rental, prior-debt carry-over), Hamilton-apportioned mixed VAT receipts, and tax-deduction XML export.
- **Back-Office &amp; Operations:** Quiet background BOM consumable write-offs (soft negative stock so clinical work never stalls), dental lab tracking + guest lab portal, autoclave sterilization logs, omnichannel messaging, and dry-run migration reconciliation with rollback.
- **Integrations:** Payment acquiring (T-Bank, YooKassa, Alfa, Tochka, Stripe, Kaspi, Payme, Click), cloud VPBX telephony, messenger bridges, cloud receipt fiscalization + 1C EnterpriseData + EDO, aggregator booking (2-phase slot lock), Zero-PHI CalDAV, HL7 FHIR R4, and MIT-licensed `n8n` nodes (`packages/n8n-nodes-dente`).
- **Offline &amp; Sync:** IndexedDB outbox with UUIDv7 `Idempotency-Key`, 12 schema upcasters, `sync_tombstones`, temp-ID chain resolver, storage quota guard, LAN `dente.local:4443` TLS, and warm standby fencing.

---

## Quickstart

### Prerequisites
- **Node.js** `>= 22.0.0` (CI runs Node 24)
- **npm** `>= 10.0.0`
- **PostgreSQL 18** on `127.0.0.1:5432` (or Docker Compose)

### 1. Local Development (Web + API)

```bash
git clone https://github.com/marko1olo/dental-crm.git
cd dental-crm

npm install
cp .env.example .env
# Set POSTGRES_PASSWORD and DATABASE_URL in .env

npm run build -w @dental/shared
npm run db:migrate
npm run dente:doctor
npm run dev
```

After startup:
- **Web Client (`@dental/web`):** `http://127.0.0.1:5173` (Vite proxies `/api` to `127.0.0.1:4100`)
- **Fastify API (`@dental/api`):** `http://127.0.0.1:4100`
- **Public SSG Website (`@dental/website`):** `npm run dev -w @dental/website` → `http://127.0.0.1:4321` (`npm run build -w @dental/website` builds `93` static HTML files for `47` routes into `apps/website/dist`)

### 2. Docker Compose &amp; On-Premises Installers

```bash
# Required variables in .env:
# POSTGRES_USER, POSTGRES_PASSWORD, AUTH_TOKEN_SECRET (>=32 chars), DENTE_CLINICAL_ADMIN_SECRET, WEB_ORIGIN
docker compose up -d --build
```

`docker-compose.yml` starts `postgres` (`postgres:18-alpine`, internal `5432`), `api` (`npm run db:migrate && node dist/server.js`, internal `4100`), and `web` (Nginx serving Vite build on `WEB_PORT`, default `80`).

- **Cloud VPS Relay (`Caddy` + `Redis` + `cloud-relay`):** [`deploy/README.md`](deploy/README.md)
- **CLI Diagnostics:** `npm run dente:doctor` · `npm run dente:preflight` · `npm run dente:info`
- **macOS (`launchd`) &amp; Windows (`WinSW` / Inno Setup):** [`installer/macos/README.md`](installer/macos/README.md) · [`installer/windows/README.md`](installer/windows/README.md)
- **Platform Builds:** `npm run build:desktop` · `npm run build:mobile` · `npm run build:pwa`

---

## Repository Map

| Directory | Package / Role | Verified Contents |
| :--- | :--- | :--- |
| [`apps/web`](apps/web/README.md) | `@dental/web` | React 19.2 + Vite 6.3 + Tailwind v4.3 + Zustand 5 + Cornerstone3D SPA (`10 404` tracked TS/TSX) |
| [`apps/api`](apps/api/README.md) | `@dental/api` | Fastify 5.3 + Drizzle ORM 0.45 (`105` schema files, `47` top-level + `302` archived = `349` SQL migrations `0000..0364`, `109` journal entries; next free `0365`) |
| [`apps/website`](apps/website/README.md) | `@dental/website` | Public SSG site (`93` HTML, `47` routes, `43` in `sitemap.xml`, `0` external CDN, `0` inline executable JS, CI-gated, [launch checklist](apps/website/PLACEHOLDERS_CHECKLIST.md)) |
| [`apps/cloud-relay`](apps/cloud-relay/README.md) | `@dental/cloud-relay` | Zero-PHI WebSocket relay connecting on-prem clinic servers with public portals |
| [`apps/control-plane`](apps/control-plane/package.json) | `@dental/control-plane` | Separate Zero-PHI SaaS licensing (`Ed25519 LicenseTokenV2`), billing, and fleet telemetry |
| [`packages/shared`](packages/shared/README.md) | `@dental/shared` | Zod contracts, `money.ts` (`BIGINT`), `clinicTimezone`, FDI/CBCT math (`1 534` tracked TS files) |
| [`packages/n8n-nodes-dente`](packages/n8n-nodes-dente/package.json) | `n8n-nodes-dente` | MIT-licensed community `n8n` nodes and triggers for Open Platform webhooks |
| [`electron`](electron/package.json) | `@dental/desktop` | Electron 35 desktop runtime + `dente-hw-agent` TLS loopback |
| `android/` | Capacitor 8.6 | Native Android build target (`ru.dente.crm`) |
| [`deploy`](deploy/README.md) | Cloud VPS pack | Production Caddy v2 + Redis + `cloud-relay` Compose stack |
| [`installer`](installer/README.md) | On-prem installers | macOS LaunchAgent and Windows Service (`WinSW` / Inno Setup) scripts |
| [`docs`](docs/README.md) | Knowledge Hub &amp; Pages | Specs, deployment/CLI guides, curated showcase PNGs, and GitHub Pages |
| `scripts/` | Tooling &amp; Gates | `130` top-level scripts (`205/205` budget): AST rot/purity/test-safety checks, ratchet, migration drift, OpenAPI generator, CLI |
| `.agents/` | Engineering governance | Domain bibles, mandates, wave plans (`architecture/v2-horizon/`) |

---

## 15 Quality Gates

Defined in [`GEMINI.md`](GEMINI.md) and [`package.json`](package.json) (`npm run check:ready` runs the core sequence):

| # | Gate / Command | What It Enforces |
| :---: | :--- | :--- |
| 1 | `npm run check:diff` | Staged-diff safety (no `any`, silent catch, secrets, leaks, baseline inflation + `16` PNG-derived AST guards) |
| 2 | `npm run check:encoding` | Strict UTF-8 without BOM across the repository |
| 3 | `npm run check:ratchet -- --no-tighten` &amp; `check:doors` | Monotonic AST ratchet (`37` rules, test count floor) &amp; single-door UI/API guard |
| 4 | `npm run audit:dice -- --strict` | Randomized architectural spot-audit (`200/200` sample) |
| 5 | `check:backend-rot` / `check:stub-overrides` / `check:route-callers` | `28` PG18/TX/RLS/TZ AST rules, stub guards, API caller &amp; dead-route tracking |
| 6 | `npm run check:fetch-response` | Blocks swallowed `fetch().catch(() => null)` and silent non-OK fallbacks |
| 7 | `npm run check:dynamic-imports` | Guards lazy chunk integrity and bundler boundaries |
| 8 | `npm run check:react-hooks` | Blocks conditional/broken React 19 hook calls |
| 9 | `check:buttons` / `check:ui-purity` / `check:css-tokens` | Design-system tokens, button hierarchy, zero circus colors / raw modals |
| 10 | `npm run check:migration-drift` | Bilateral Drizzle schema ↔ SQL DDL parity (`0` drift across `349` SQL migrations `0000..0364`) |
| 11 | `npm run typecheck` | Guarded TypeScript check across `@dental/shared`, `@dental/api`, `@dental/web` |
| 12 | `npm run test:infra` + domain suites | Fast infrastructure &amp; real PG18 domain tests (`<=10s` per suite) |
| 13 | `npm run check:ui-xray` + 4-State PNG | Live DOM X-Ray &amp; Desktop/Mobile Light/Dark visual verification (UI changes) |
| 14 | Governance sync | Update `.agents/`, `SYSTEMIC_ROT_RATCHET.md`, and `v2-horizon/*.md` trackers |
| 15 | File-scoped `--only` commit &amp; push | `main`-only history with Conventional Commits |

> **Live disk snapshot (`2027-01-02`, `main` @ `f59bebb2c6`, `Wave52`; full commit log via `git log`):** Structural baseline counts above reflect the `2026-12-26` full gate snapshot (`DDL 0356`). Current `main` has advanced to **`DDL 0364`** (`0364_sync_tombstone_seq_trigger_and_hot_fks.sql`, next free **`0365`**, **`47`** top-level + **`302`** `_archive` = **`349`** SQL, **`109`** journal entries; global `onRoute` removed in `lifecycleHooks.ts:241-242` with HTTP routes on the 5 `routeFactories`), **`93` SSG HTML / `47` routes / `43` sitemap** in `@dental/website`, and **`0` internal uncalled routes** (`check:route-callers`, `MAX_MULTIPLE_IMPLEMENTATIONS = 222`, `ZERO_UI = 0/0`). Through **`f59bebb2c6`** (`Wave52`, `d86fd0204f..f59bebb2c6`: `B523`, `B525`, `B528..B534`, Zero-Dogma guards `scripts 205/205`), `Audit36-RO` is `13/13` closed and `VisualQA waveA..D_r2` repairs are ready for `r3` re-capture (`Batch535` submitted `17/17 mut`, committing).

> **Honest status note (`2027-01-02`):** `check:route-callers` passes at **`0` internal uncalled routes** (`MAX_MULTIPLE_IMPLEMENTATIONS = 222`, `ZERO_UI_CALLER_API_EXPORTS = 0`, `OUTSIDE_SERVICES_ZERO_UI = 0`). Fresh read-only audits **`Audit38-RO`** (`9 ROT-*`), **`Audit39-RO`** (`4 Critical` in `Batch543`, Major `#5..#15` in `Batch545`), and **`Audit40-RO`** (`A40-01..A40-33`; `A40-12..18/21/22` in `Batch544`) track open P0/P1 work including `packages/shared/dist` rebuild (`clinicalTriageEngine.ts`), Electron Ed25519 updater split-brain (`A40-01`/`A40-19`), `updates.dentecrm.ru` S3 TLS (`A40-17`), `cloud-relay` WS/vault hardening (`A40-12`/`A40-13`), `booking-server ↔ cloud-relay ↔ apps/api` JWT/env (`A40-21`), Android release LAN TLS pinning (`MainActivity.java`, `BLOCKED (SDK)`), and `DDL 0365+` candidates (`auth_recovery_tokens` partial `UNIQUE`, `schedule_time_reservations.chair_id`) — all tracked live in [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md) and [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md).

---

## Documentation Map

| Need | Read |
| :--- | :--- |
| Product &amp; architecture overview | [`README_ARCHITECTURE.md`](README_ARCHITECTURE.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`PROJECT.md`](PROJECT.md) |
| Run, deploy, operate | [`docs/DEPLOYMENT_GUIDE.md`](docs/DEPLOYMENT_GUIDE.md), [`docs/CLI_REFERENCE.md`](docs/CLI_REFERENCE.md), [`deploy/README.md`](deploy/README.md), [`installer/README.md`](installer/README.md) |
| Clinical end-user workflows | [`docs/CLINICAL_USER_MANUAL.md`](docs/CLINICAL_USER_MANUAL.md) |
| Engineering rules (48 mandates, 15 gates) | [`GEMINI.md`](GEMINI.md), [`AGENTS.md`](AGENTS.md), [`.agents/AGENTS.md`](.agents/AGENTS.md), [`.agents/INDEX.md`](.agents/INDEX.md) |
| Domain specs | [`.agents/DATABASE.md`](.agents/DATABASE.md), [`.agents/BILLING_AND_FINANCE.md`](.agents/BILLING_AND_FINANCE.md), [`.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md`](.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md), [`.agents/WAREHOUSE_AND_SUPPLY.md`](.agents/WAREHOUSE_AND_SUPPLY.md), [`.agents/DOCUMENTS_LIFECYCLE.md`](.agents/DOCUMENTS_LIFECYCLE.md), [`.agents/MOBILE_DESIGN_APPLE_HIG.md`](.agents/MOBILE_DESIGN_APPLE_HIG.md), [`.agents/AI_ASSISTANT_RULES.md`](.agents/AI_ASSISTANT_RULES.md) |
| Wave plans (`08S`–`08AA` &amp; Master Sequencer) | [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md), [`08_RELEASE_MASTERPLAN_42_WAVES.md`](.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md), [`07_HYDROGEN_READY_TASK_CARDS.md`](.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md), [`08S`](.agents/architecture/v2-horizon/08S_UNIVERSAL_AGENT_HARNESS_TOKEN_ECONOMICS_MCP_AND_CROSS_DEVICE_SYNC.md), [`08T`](.agents/architecture/v2-horizon/08T_PRE_RELEASE_MULTI_WAVE_AUDIT_ONBOARDING_AND_ILLUSTRATED_KB.md), [`08U`](.agents/architecture/v2-horizon/08U_PREMIUM_UI_PRIMITIVES_AND_INTERACTIVE_CHARTS_SPEC.md), [`08V`](.agents/architecture/v2-horizon/08V_CLINIC_DEPLOYMENT_TOPOLOGY_UX_MIGRATION_AND_HEALTH_SPEC.md), [`08W`](.agents/architecture/v2-horizon/08W_AUTH_PASSWORDS_PINS_RECOVERY_SESSIONS_AND_SECURITY_SPEC.md), [`08X`](.agents/architecture/v2-horizon/08X_FORGOTTEN_BLINDSPOTS_AND_STALE_ZONES_RADAR.md), [`08Y`](.agents/architecture/v2-horizon/08Y_SECOND_WAVE_DEAD_CORNERS_AND_ANTIPOTEMKIN_V2.md), [`08AA`](.agents/architecture/v2-horizon/08AA_ORAXIS_CT_BENCHMARK_VERBATIM_UI_SPEC_AND_XRAY_WAVES.md) |
| Live debt &amp; architectural mines | [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md), [`GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md`](.agents/architecture/v2-horizon/GLOBAL_ARCHITECTURAL_MINES_AND_FAILURE_MODES_AUDIT.md) |

## Community &amp; License

- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · **Security:** [`SECURITY.md`](SECURITY.md) · **Accessibility:** [`ACCESSIBILITY.md`](ACCESSIBILITY.md) · **Code of Conduct:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
- **License:** Governed by [`LICENSE.md`](LICENSE.md) (**Source-Available Commercial License** — free to inspect, study, audit, and contribute; commercial clinical redistribution requires a written agreement with the author). `packages/n8n-nodes-dente` uses `MIT` for compatibility with the community-node registry.
