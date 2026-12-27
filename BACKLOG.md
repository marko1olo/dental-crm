> 📦 **Архив истории (`929` строк: `SHIPPED CHANGELOG` 2026-07..11 + `SALVAGED FIXES FROM CLOSED PRs`) перенесён 1:1 без потерь в [`BACKLOG_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/BACKLOG_ARCHIVE.md). В этом файле только активный бэклог.**

# DENTE CRM — demon backlog (Lead Security + Full-Stack)

> 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Портал Документации (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
## 2026-07-31 — communications/variables в редакторе шаблонов

БЫЛО: GET `/api/communications/variables` отдавал каталог подстановок (`key`/`label`/`example`/`phi`) из `templateRenderer.communicationTemplateVariables`, но zero web callers — администратор набирал `{patient}` по памяти, мед. переменные не были видны до отказа предпросмотра.

ТЕПЕРЬ: `MessageDeliveryConsole` грузит каталог вместе со шлюзами/шаблонами; под полем текста — чипы вставки `{key}` (phi помечены «мед.»).

Файлы: `apps/web/src/components/communications/MessageDeliveryConsole.tsx`.

---

## 2026-11-20 — Periodontology Domain Red Team Surgery: Integer Kopecks Math, ServiceCode Canon, 404 Real Patient Guard, SSOT Reactive Sync & 4-State Proofs (Mandates 8e, 8n, 8am, 8bm, 8be, 8al, 8zq)

- Gap: In production, periodontal modules violated Mandate 8bm by dividing kopecks by 100 in UI (`Math.round(Number(priceKopecks) / 100)` in `perioCatalogData.ts`, `EmkPerioMeasurements.tsx`). Bureaucratic Soviet code `code804n` persisted in models. When charting for an unseeded patient, `periodontogramService.ts:311-318` silently auto-created fake `"Пациент (Демо/Карта)"` in PostgreSQL 18 instead of returning 404 `PatientNotFound`. Local state in `EmkPerioSection.tsx` was isolated from `PerioStudioModal.tsx`, causing split-brain data divergence. Soft overdraft consumable deductions swallowed server/network errors silently without user alerts.
- Ship:
  - `apps/web/src/components/perio/perioCatalogData.ts` & `apps/web/src/components/visit/emk/EmkPerioMeasurements.tsx`: Eliminated `/ 100` float division, strict integer kopeck contract (`priceKopecks`, `amountKopecks`), formatted strictly via `@dental/shared/src/money.ts` (`formatKopecksToRub`, `rublesToKopecks`).
  - Purged bureaucratic `code804n` across DTOs, interfaces, and models, replaced with canonical clinical `serviceCode: "A16.07.051"` (Mandates 8x, 8ap).
  - `apps/api/src/services/periodontogramService.ts` & `routesPatient.ts`: Replaced fake patient auto-creation with strict 404 `PatientNotFound` for missing patients in production mode (`isPerioDemoContext` isolates showcase mode).
  - Reactive SSOT Synchronization: Linked `EmkPerioSection.tsx`, `EmkPerioMeasurements.tsx`, and `PerioStudioModal.tsx` via canonical reactive custom events (`dente:perio-snapshot-saved`, `dente:perio-measurements-applied`), persisting screening cache and hydrating live badges upon modal save.
  - Soft Negative Stock: Added error detection and warning toast dispatch (`showToast("Сбой списания расходников: ...", "warning")`) on warehouse deduction failures (500 or offline) with `{ success: false }`.
  - Replaced sabotaging test mocks: Rewrote `periodontogramSnapshots.test.ts` to test real tenants and honest 404 rejections, added network fault test #14 in `perioSSOTSuite.test.tsx`.
  - Enforced Mandate 8b: Re-architected `perioCatalogData.ts` (489L <= 500L), `PerioStudioModal.tsx` (495L <= 500L), `EmkPerioSection.tsx` (272L <= 300L), `EmkPerioMeasurements.tsx` (274L <= 300L).
  - 4-State Visual Proofs in `docs/proofs/perio/`:
    * `01_perio_studio_pc_light_1440x900.png` (324.7 KB)
    * `02_perio_studio_pc_dark_1440x900.png` (345.0 KB)
    * `03_perio_studio_mobile_light_390x844.png` (204.9 KB)
    * `04_perio_studio_mobile_dark_390x844.png` (199.8 KB)
    * All inspected via `read_file` (noble teal `#0d9488` single Primary CTA, Apple HIG drag handle, touch targets >= 44x44px, 0px clipping).
  - All tests passing (100% green, Exit Code 0): 19/19 API snapshot tests, 55/55 web perio tests, 31/31 EMK tests.

---

# Format: [ ] prio | what | where | proof
# [~] in progress + agent id | [x] done + commit hash

[x] P0 | safeLocalStorage helper created | apps/web/src/lib/safeLocalStorage.ts | 87c2fb1e1
[x] P0 | SettingsPricesTab: catalog-import → POST /catalog + staffMutationHeaders; EOPT-safe import result | SettingsPricesTab.tsx | 92aa28d17
[x] P0 | SettingsProfileTab: readDenteStaffToken + denteRequestHeaders | SettingsProfileTab.tsx | 5ec26b542
[x] P0 | SettingsStaffTab: staff mutations via staffMutationRequest (no bare clinic token as admin secret) | SettingsStaffTab.tsx | verified OK
[x] P0 | SettingsAccessTab: readDenteStaffToken | SettingsAccessTab.tsx | 5ec26b542
[x] P1 | denteRequestHeaders: staff/clinic via safeLocalStorage | denteRequestHeaders.ts | 5ec26b542
[x] P1 | Sweep bare dente_* token localStorage (App, leads, ws, diary, apiAuthFetch, auth writes) | apps/web/src | cbfd51852 typecheck GREEN
[x] P1 | Wire safeLocalStorage into apiAuthFetch readToken + DENTE_*_KEY | apiAuthFetch.ts | cbfd51852
[x] P1 | PatientPortal patient_token + themeStore + AuthArtBackground via safeLocalStorage | apps/web/src | 36d232886 typecheck GREEN
[x] P1 | AppHelpers+App non-token localStorage drafts via safe helpers | AppHelpers.tsx App.tsx | a316d9b83 typecheck GREEN
[x] P1 | Zod on settings staff/catalog via parseSettingsPayload + 400 proofs | settings.ts serviceCatalogWriteProof/Routes | verified existing
[x] P1 | MarketingView+useAppLogic+browserContinuity via safeLocalStorage | apps/web/src | 57c0b274c typecheck GREEN
[x] P2 | Integration tests schedule / payroll proofs | apps/api/src/tests | schedule 33/33 + commission+payout proofs GREEN (57c0b274c base)
[x] P1 | U1 unverified org mutation proof | apps/api/src/tests/security/unverifiedOrganizationMutation.test.ts | 6/6 GREEN EXIT 0
[x] P1 | sessionStorage bare access sweep | apps/web/src/main.tsx + safeLocalStorage.ts | bf6750c9d typecheck GREEN
[x] P2 | intake route proofs | apps/api/src/routes/imports.test.ts + documents tests | import intake 4/4 + documents 11+8 GREEN (bf6750c9d base)
[x] P1 | Zod-validate auth SaaS bodies (register/login/invites/accept/update-password/update-pin) | auth.ts + auth.test.ts | 34/34 GREEN typecheck OK | 0789876b9
[x] P1 | odontogram treatment plan price/discount → nonNegativeMoneyRubSchema (subkopeck 400 at Zod gate) | odontogram.ts + treatmentPlanFeedsMoney.test.ts | 5/5 GREEN typecheck OK | 88ce4ffcc
[x] P1 | lab order priceRub → nonNegativeMoneyRubSchema (create+update; subkopeck 400) | lab.ts + labOrderMoney.test.ts | 3/3 GREEN | 9b07ec966
[x] P1 | document sign/sign-ukep body Zod (null body 400 not 500) | sign.ts + signUkep.ts + documentSignBody.test.ts | 5/5 GREEN typecheck OK | cf94aec15
[x] P1 | inventory+telephony body Zod (null body 400 not 500) | inventory.ts + telephony.ts + inventoryTelephonyBody.test.ts | 5/5 GREEN typecheck OK | c4d05f67d
[x] P1 | insurance contract body Zod (null body 400 not 500; CompanyNameRequired preserved) | insurance.ts + insuranceBody.test.ts | 5/5 GREEN typecheck OK | ef9d2a984
[x] P1 | max+whatsapp webhook cast-after-200 body guard (null/non-object → 200 silent, no throw) | max.ts + whatsapp.ts + messengerWebhookBody.test.ts | 5/5 GREEN typecheck OK | 0824008c9
[x] P1 | imaging visiograph-ai body guard (null/non-object/empty → 400 Missing imageBase64, not 500) | imaging.ts + visiographBody.test.ts | 5/5 GREEN typecheck OK | 51d0562f0
[x] P1 | settings staff credentials body Zod (null/typed non-string → 400 not 500; empty msg preserved) | settings.ts + staffCredentialsBody.test.ts | 6/6 GREEN typecheck OK | a1f92626d
[x] P1 | auth clinic/login+staff/unlock body Zod (null/typed → 400 not 500; RU msgs preserved; pin number OK) | auth.ts + clinicStaffAuthBody.test.ts | 10/10 GREEN typecheck OK | a1c48e715
[x] P1 | auth set-password/set-pin/setup-init body Zod (AUTH-first 403 anon; authorized/public 400 not 500; RU msgs preserved) | auth.ts + authAdminSetupBody.test.ts | 17/17 GREEN typecheck OK | b01f3cbcd
[x] P1 | patient card body Zod (reclamations/tickets/archive-status; AUTH-first 401; empty→400≠500) | patients.ts + patientCardBody.test.ts | 10/10 GREEN typecheck OK | 8a50b0610
[x] P1 | next bare-cast body Zod (ai predict-no-show, clinical recent-patients, diary lock/revise, templates, receipts asRecord, outbox dispatch; AUTH-first; empty/array->400!=500) | ai+clinical+diary+templates+comms + nextCastsBody.test.ts | 17/17 GREEN typecheck OK | dad4d596e
[x] P1 | egisz snils + vk webhook + workspace preset body guards (AUTH-first; null/array; InvalidSnils* preserved) | egisz+vk+workspaceProfile + egiszVkBody.test.ts | 13/13 GREEN typecheck OK | c564d6fd9
[x] P1 | leads+finance_family+sterilization body Zod (AUTH-first; null/array→400≠500; RU ValidationError) | leads.ts+finance_family.ts+sterilization.ts + leadsFinanceSterilBody.test.ts | 20/20 GREEN typecheck OK | a0eb58194

[x] P1 | diary POST /api/diaries upsert body Zod (AUTH-first; null/array/{}→400≠500; RU ValidationError) | diary.ts + nextCastsBody.test.ts | 22/22 GREEN typecheck OK | 18050f0ec
[x] P0 | diary gameplay: doSave → POST /api/diaries (not visit draft/autosave); return id for doLock; message-first RU toasts | useVisitDiaryLogic.ts | ee9c055a9
[x] P1 | workspace profile POST body Zod (AUTH→safeParse→org; array/string→400 RU≠500/404) + saveWorkspaceFlags message-first gameplay | workspaceProfile.ts + useWorkspaceProfile.ts + egiszVkBody.test.ts | 17/17 GREEN | c61e6cc36
[x] P1 | ScannerView sterilization message-first RU (payload.message Cyrillic; StaffAuthRequired kept) | ScannerView.tsx | 36dc0ce02
[x] P1 | LeadsKanban message-first RU (leadsFailureMessage + toast on drag/edit; convert already OK) | leadsStore.ts + LeadsKanbanView.tsx | 36dc0ce02
[x] P1 | API EN 500→RU message (files/waitlist/lab/inventory reply.send) | files.ts waitlist.ts lab.ts inventory.ts + en500ReplyMessageRu.test.ts | afb0fa8f0
[x] P1 | useWorkspaceProfile applyWorkspacePreset message-first RU (no Failed to apply preset) | useWorkspaceProfile.ts | 28b2cef0f
[x] P1 | ScheduleView DayConfirmations+FreedSlots panels + Settings messengers tab wire | ScheduleView.tsx SettingsView.tsx | 3f7dbcd6b
[x] P0 | Schedule clipboard end-to-end (API writers + panel + AppointmentCard «В буфер» + ScheduleView toolbar) | schedule.ts + ScheduleClipboardPanel + AppointmentCard + ScheduleView | cd3fe5a69 typecheck GREEN; scheduleMutationGuard 6/6 (clipboard POST/DELETE/paste under admin secret)
[x] P1 | hasClinicalRules default true (API workspace + web DEFAULT_FLAGS) | workspaceProfile.ts + useWorkspaceProfile.ts | cd3fe5a69 flipped both defaults


[x] P2 | TODO/FIXME in settings components | apps/web/src/components/settings | none real (CSS .shift-todo only)


[x] P2 | Push main after each green commit | origin main | auth Zod pushed (0789876b9)


# replenish sources when empty:
# - UNVERIFIED markers
# - compiler warnings
# - orphan modules
# - generators never run


