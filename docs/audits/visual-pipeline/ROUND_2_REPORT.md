# 📊 VISUAL AUDIT ROUND 2 & 70-SCREEN DOM X-RAY REPORT

> **Дата:** 2026-12-02 | **Окружение:** PG18 (`127.0.0.1:4100`, non-watch) + Vite (`127.0.0.1:5173`, `VITE_DISABLE_HMR=true`)  
> **Артефакты:** [DEFECT_LEDGER.json](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/DEFECT_LEDGER.json) | [ROUND_2_MASTER_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/ROUND_2_MASTER_REGISTRY.md) | [ROUND_2_VERIFICATION_DIFF.md](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/ROUND_2_VERIFICATION_DIFF.md)

---

## 1. Visual Audit Round 2 (`001..008`, 32 PNG — Light/Dark × Desktop/Mobile)

- **Сбор:** `32 / 32` скриншота (`1440×900` Light/Dark, `390×844` Light/Dark), `blank = 0`, `duplicate = 0`, `failed = 0`, горизонтальный скролл `ovf = 0px` на всех 32 кадрах.
- **Авто-дифф Round 1 → Round 2 (`verify_round_diff.mjs --prev 1 --curr 2`):**
  - **Улучшений:** `38` (сняты забор Primary CTA на `001`/`005`, `L2`/`Л1`/`без пометки`/`Провести инкассацию 0 ₽` на `001`, 2x2 мобильные каналы и чистые подсказки сайдбара, тёмный неон/контраст на `007`, клинические вкладки `004` ожили с Wheeler 2.5D одонтограммой и единой Primary CTA).
  - **Регрессий DOM X-Ray:** `59` | **Остаточных DOM-сигналов:** `76`.
- **9-осевая дизайн-критика (ручной осмотр 32/32 PNG + `.metrics.json`):**
  - Закрыто в Round 1 → подтверждено в Round 2: `95 / 101` дефектов (`FIXED`).
  - Повторно открыто (`REOPENED`): `6` (`VAP-R1-0025`, `VAP-R1-0035`, `VAP-R1-0039`, `VAP-R1-0041`, `VAP-R1-0072`, `VAP-R1-0094`).
  - Новых дефектов Round 2 (`001..008`): `33` (`OPEN`).
  - **Итого активных дефектов по `001..008`:** `39` (`P0: 4`, `P1: 13`, `P2: 13`, `P3: 9`; **Layer 1 Foundation:** `15`, **Layer 2 Domain Local:** `24`).

### Критические P0-блокеры, подтверждённые в Round 2
1. **`003 PatientsView` (`VAP-R1-0041`):** `GET /api/patients/:patientId/archive-status` отвечает **HTTP 500** (`apps/api/src/routes/patients/administrativeRoutes.ts:199-240`). Также на `390×844` список и детальная карточка «Назад» рендерятся одновременно на одном экране с пустым разрывом ~180px.
2. **`004 VisitView` (`VAP-R2-0114`):** `>= 10` React duplicate `key` warnings в консоли + `404 /api/visits/:id/draft/autosave` (`apps/web/src/components/odontogram/OdontogramModule.tsx`).
3. **`005 TreatmentPipeline` (`VAP-R2-0119`):** `GET /api/v1/treatment-plans/pipeline?` отвечает **HTTP 500** — во всех 4 состояниях экран показывает красную карточку ошибки («Ошибка загрузки воронки»).
4. **`006 FinanceView` (`VAP-R2-0125`):** `GET /api/invoices/pending` отвечает **HTTP 500** во всех 4 состояниях.

### Системные Foundation-находки Round 2 (повторяются на всех экранах)
- `apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx:111,129`: на `390×844` название клиники обрезается до `«Клиника ДЕНТЕ Пр...»` (`scrollWidth: 133 > clientWidth: 110`).
- `apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx:35` & `TopBarClinicSelector.tsx:40`: дата `«среда · 2 декабря 2026»` в топбаре имеет микрокегль `10px` (`TYPOGRAPHY_BLOAT` / `MICRO_FONT` на 125 кадрах).
- `apps/web/src/components/shift/mobileCockpit/MobileShiftBottomBar.tsx:63`: на `001` (`390×844`) нижний Tab Bar (`Ещё`) физически перекрывает `10px` кнопки «Открыть рабочую смену врача» (`overlapPx: 55x10`).
- `apps/web/src/styles/layers/01-tokens.css`: на `001` Dark Mode тёмно-бирюзовый текст `#0d9488` на фоне `#111b19` имеет пониженный контраст.

---

## 2. Полный 70-Screen Live DOM X-Ray (`check:ui-xray --all`)

- **Охват:** **`70 / 70` целей `SCREEN_TARGETS`** (**`276 / 276` живых кадров** Light/Dark × Desktop/Mobile).
- **Итог по целям:** **`1` полностью зелёная цель** (`081 PatientCabinetPortal`, 4/4 кадра без блокеров) | **`69` целей с блокерами**.
- **Итог по кадрам:** **`23 / 276` зелёных кадров (8.3%)** | **`253 / 276` проваленных кадров (91.7%)**.

### Разбивка по группам `SCREEN_TARGETS`
| Группа | Цели | Зелёных целей | Кадры | Зелёных кадров | Проваленных кадров |
|---|---:|---:|---:|---:|---:|
| `views` (`001..021`) | 21 | 0 | 84 | 10 | 74 |
| `overlays` (`030..063`) | 34 | 0 | 136 | 3 | 133 |
| `modals` (`070..076`) | 7 | 0 | 26 | 0 | 26 |
| `portals` (`080..083`) | 4 | 1 (`081`) | 14 | 6 | 8 |
| `empty` (`090..093`) | 4 | 0 | 16 | 4 | 12 |
| **ИТОГО** | **70** | **1** | **276** | **23** | **253** |

### Топ реальных блокеров по всем 276 кадрам и привязка к волнам
1. **`TYPOGRAPHY_BLOAT` (125 кадров):** микрошрифт `10px` в шапке (`WorkspaceTopBarStatusAndSearch.tsx:35`, `Foundation`) + `10px` подписи в карточках и студиях (`F2-C`).
2. **`TEXT_COLLISION_OVERLAP` (107 кадров) & `OVERLAPPING_CONTROLS` (68 кадров) & `VIEWPORT_CLIPPED_CONTROLS` (67 кадров):** наезды текста/кнопок на нижний Tab Bar, правый клиппинг фильтров-чипов на `390×844`, тесные карточки в студиях (`030..063` → `F2-C` / `F11-A/B`).
3. **`RUNTIME_CONSOLE_OR_HTTP_ERROR` (59 кадров):** 500-ки API (`archive-status`, `treatment-plans/pipeline`, `invoices/pending`, аналитика/маркетинг/лояльность) + React key/hydration ошибки.
4. **`MULTIPLE_MODAL_PRIMARY_CTA` (49 кадров) & `PRIMARY_CTA_FENCE` (9 кадров):** более 1 залитой Primary-кнопки в оверлеях/модалках (`033, 037, 040, 045..048, 051..053, 057, 061..063, 070` → `F1-B` / `F2-C`).
5. **`MOBILE_UNDERSIZED_TOUCH` (46 кадров):** кнопки `<44×44px` на `390×844` в студиях/модалках и `005`/`080`.
6. **`LOW_CONTRAST_OR_NEON_BUTTON` (32) & `BLUE_DARK_CARDS` (17) & `DARK_MODE_WHITE_BLOBS` (4):** остатки `#1e293b`/`slate-800` в 9 оверлеях/модалках (`045, 047, 052, 053, 055, 057, 070, 076, 082`) и белые заливки в Dark Mode на `034`, `053`.
7. **`SPLASH_SCREEN_CAPTURED` (21 кадр) & `XRAY_NAVIGATION_ERROR` (4 кадра):** зависание/долгая загрузка отдельных студий (`016, 017, 020, 035, 036, 058, 060`) и фриз WebGL/3D рендерера при открытии **`073 CbctMprImplantStudioModal`** (`#imaging?cbct=1`, `F11-B`).

Все `236` уникальных находок по целям `009..093` внесены в [`DEFECT_LEDGER.json`](file:///C:/Clinic_MVP/dental-crm/docs/audits/visual-pipeline/DEFECT_LEDGER.json) (ID `VAP-XRAY-0001..0236`) с привязкой к пакетам `F2-C`, `F9-B`, `F10-B`, `F11-A`, `F11-B`.
