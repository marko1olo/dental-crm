# ⚡ DENTE CRM — Полная Обойма Боевых Карточек (`H-1 → H-68`, Zero-Guessing Execution Pack)

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** живой статус волн `B615..B625`, `B631..B633`/`B628` (`Audit61-RO A61-01..28`), `waveE1_r2 REJECT`, `DDL 0365+` (`users.must_change_pin`) — в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
>
> **Синхронизация шапки `2026-12-30` (`Wave32`, `HEAD = 4b672721c6`):** поверх `d40cf95168` закрыты и запушены `B312` (`8d73db0ca5`), `B310+B311` (`eabea4e95e`), `B313` (`cc482d558c`), `B314` (`8786a16e77`) и `B317` (`4b672721c6`: `radiology/` blue hex `0/0`, `DARKROOM_TOKEN_SCOPE` на `6` корней/`8` порталов). Активно в WT (`не запушено`): `B315–B316`, `B318–B323` (включая `yandexCalendar.ts`/`vk/botRoutes.ts`, `cashbox`/`lab` `kopecksToNumericString`, `money.ts` `calculatePercentDiscountKopecksBigInt`/`formatDiscountPercent`/`assertWholeKopecks`, `selectDistinct` fairness в `4/5` сервисов, `useDentalLabStudioState.ts:789`, `patientReliability.ts:137-143`, `var(--info, #3b82f6)` `2` ф.). **Hard Locks:** `DDL 0365`, `DEFAULT_CLINIC_MODE`, `clinicalWorkloadReportsRoutes`, `senior_admin` invites, `accountant` `/accounting-periods`, `DeepSeek 4.1`, `MINE-11`, `backups/`, PAT rotation, `gitleaks MISSING`.
> **Синхронизация шапки `2026-12-29` (`HEAD = d40cf95168`, `7` коммитов локально ждут TLS `schannel`/`openssl`):** фактическая вершина БД — **`DDL 0364 APPLIED`** (next free `0365`). Закрытые карточки `H-*` перенесены 1:1 в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md). Свежая очередь, `3e661ce2b8` / `b1327ea76c` / `eb1764d859` / `428329f18b` / `d40cf95168` / `V11.1→V11.2` / `Scout 843faefb` и открытые баги — в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
> **Дата актуализации:** `2026-12-15` | **Синхронизировано с:** `HEAD = 341e5b6d8b` (`DDL 0346` в `main`: `0345 W21 ✅`, `0346 H-54 ✅`; свободный монотонный слот = **`0347`**) и Мастер-Планом [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) (**16 томов `08A..08P`, 67 волн `W01–W67`** + [`05B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md) + [`07B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md) `H-65..H-68`)
> **Главная идея:** Неоны (`High`) закрывают самые тяжёлые архитектурные мины (**`H-64` P0 `MINE-46`**, **`H-55` Control Plane**, **`H-56` real LLM offload**, **`H-63` SSOT денег**) и держат контракты `08A–08P`/`05B`. Гидрогены (`Medium`) берут свободные (`⏳ OPEN`) карточки ниже — **НЕ повторяя `✅ DONE`, НЕ залезая в `⏸️ PAUSED 429` и строго без коллизий ID/DDL!**

---

## 📊 Живой дашборд статусов (срез `2026-12-29`, `HEAD = d40cf95168`)

> 📦 Исторический дашборд `2026-12-15`, все `26` закрытых карточек (`H-2, H-4, H-5, H-8, H-9, H-10, H-13, H-15, H-16, H-22..24, H-26..29, H-33, H-42, H-50, H-51, H-53, H-54, H-61..64`) и полные копии карточек, уже продублированных в `08M/08P/08K/05C` (`H-34..37, H-47..49, H-57`), перенесены **1:1 без потерь** в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
> **Актуальная очередь, DDL (`0364 APPLIED`, next free `0365`) и активные слоты (`47c3a68d` `V11.2`, `d48a7dd5`, `fc9c4595`, `f4c4d118`, `d52d2d98`, `V11.2 VLM Blind`, `ClinicMaterialStack UiWiring`)** ведутся в [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) и [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md). **Не брать повторно закрытые `H-*`!**

## 🛡️ Инструктаж перед запуском любого Hydrogen (Вставлять в каждый промпт!)
1. **1 Hydrogen = 1 чёткий Disjoint File Scope (не смешивать 3 разных домена в 1 слот!).**
2. **Анти-брак в тестах (`6Г`):** **0** `fs.readFileSync().includes(...)` (`test-source-grep`), **0** `createRequire` в `.test.mjs` (использовать прямые ESM `import mod from "../src/..."` и `mod.fn(...)` против `test-phantom-no-sut`!), **0** `if (!res.ok) return;` (`test-early-return-guard`), **0** `as unknown as T`, **0** `test()` без явного `assert.*` (`test-no-assertion`).
3. **Анти-брак в `check:diff`:** даже в **комментариях** кода запрещены слова `indexeddb`, `1 клик`, `54-ФЗ`, `804н`, `043/у`, `* 100`, `/ 100`, `setTimeout(..., 1000|1500|2000|3000|5000)`, и восклицательный знак после идентификатора в JSDoc вида `BigInt!)`!
4. **Анти-брак в UI (`4-State Proof`):** скриншоты строго на живом `http://127.0.0.1:5173/` (`1440×900` Light/Dark + `390×844` Light/Dark) + независимый `flash`-критик до `ACCEPT`!
5. **Single-Writer L1:** Hydrogen **НИКОГДА** не делает `git add`/`commit`/`push`/`stash`/`rebase` — сдаёт L1 точный список путей, замеры ДО→ПОСЛЕ и вывод проверок!

---

## ОБОЙМА I — Гигиена Репозитория, OpenAPI и Прожиг Долга

### Карточка `H-1` · OpenAPI 3.1 SDK Sync & CI Contract Lock (`W01`) — 🟡 PARTIAL (регресс дрифта в dirty worktree, прогнать после посадки API-волн)
- **Том-опора:** [`08A` (`W01`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Статус:** на `2026-12-14` `npm run openapi:generate -- --check` возвращает `EXIT 1`; требуется регенерация после посадки `W18`.

- `H-2` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-3` · ⏳ OPEN · Вынос `1.76 ГБ` `docs/proofs/` в S3 & Авторотация (`W03`)
- **Том-опора:** [`08A` (`W03`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Скоуп:** `.gitignore`, `docs/screenshots/showcase/**`, `scripts/upload-proofs-s3.mjs`, `scripts/visual-harness.mjs`, `scripts/tests/upload-proofs-s3.test.mjs`.
- **Шаги:** (1) Сохранить до 30 эталонных PNG в `docs/screenshots/showcase/`; (2) В `.gitignore` игнорировать `docs/proofs/**/*.{png,jpg,webp}`, оставив `!*.json` и `!*.md`; (3) Написать `upload-proofs-s3.mjs` (чистый Node SigV4, ENV `DENTE_PROOFS_S3_*`, `concurrency=4`, `PROOF_LINKS.md`, `--prune-older-days=7`); (4) Проверить unit-тестом на DI-транспорте.
- **Стоп-зоны:** 0 зашитых S3-ключей, 0 `git filter-repo`!
- **DoD:** `upload-proofs-s3.test.mjs` = **`PASS`**; новые PNG в `docs/proofs/` игнорируются `git status`.

- `H-4` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-5` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-6` · ⏳ OPEN · Прожиг `quality-ratchet` — Пакет `W06D` (`packages/shared/**`, `apps/web/src/features/**` и Web-тесты)
- **Том-опора:** [`08A` (`W06`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Цель:** Обнулить слепые касты в `@dental/shared` и выжечь `test-early-return-guard` / `test casts` во фронтовых `.test.ts(x)`.
- **DoD:** `shared/web tsc = 0`, все переписанные тесты = **`PASS`**, `check:ratchet` = заметное снижение.

---

## ОБОЙМА II — Добивка UI Kit 2.0 до Нуля и Идеальный UX (`W08–W14`)

### Карточка `H-7` · 🔒 IN PROGRESS (`f73732ef`) · UI Kit 2.0 `settings/` & `settings-onboarding/` (`323` raw + `80` `fetch`, `W08`)
- **Том-опора:** [`08A` (`W08`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`08E` (Экран 9)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/web/src/components/settings/**`, `apps/web/src/features/settings-onboarding/**` (сохраняя готовый `OfflineVoiceSettingsCard.tsx`!), `apps/web/src/services/settingsApi.ts`.
- **Цель:** Перевести `80` прямых `fetch` на `settingsApi.ts` (`Idempotency-Key` + `fieldErrors`), заменить `323` raw на `DenteButton`/`DenteSelect`/`DenteInput`, оставить ровно 1 sticky-бар сохранения при `isDirty`, скрыть `IT-Admin` от врача/админа.
- **DoD:** `0` прямых `fetch`, `0` нарушений `check:ui-purity` в `settings/`, `4-State PNG` + `flash` = **`ACCEPT`**.

- `H-8` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-9` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-10` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-11` · 🟡 PARTIAL (`W12A ✅ DONE` `fdcc208840`; `W12D ✅ DONE` `d9b436bece`; **`W12B2 ✅ DONE`** `5f12f9dc`, 13 PNG `2× flash ACCEPT`; `W12C` `6bf1d34a` 🔒 IN PROGRESS) · UI Kit 2.0 Финальный Хвост (`370` raw → `0` по всему вебу!)
- **Том-опора:** [`08A` (`W12`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md)
- **Резать на 3 независимых Гидрогена:** `W12A` (`emr/`, `visit/`, `emergency/`, `anesthesia/`, `orthodontics/`, `treatment-plans/` + фиксация `dir="ltr"` на контейнере Wheeler из `08G`!), `W12B` (`copilot/`, `ui/`, `workspace/`, `headerModules/`, `doctor-portal/` + фикс обрезания `"Автономный кабинет врача D..."`), `W12C` (`egisz/`, `communications/`, `marketing/`, `portal/`).
- **DoD:** `npm run check:ui-purity` по всему фронту = **`0` (`EXIT 0`)**; `4-State PNG` по каждому пакету + `flash` = **`ACCEPT`**.

### Карточка `H-12` · ⏳ OPEN · «5 Экранов Первого Дня», 12 Ролевых Туров, `Paperless Pre-Visit Intake` & Макросы Дневника (`W13`) + CSS DAG / Apple HIG Финал (`W14`)
- **Том-опора:** [`08A` (`W13`, `W14`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`08E` (Экраны 1, 3, 11)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md) + [`08I` (Анти-Саботаж)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08I_COLD_SHOWER_ANTI_FAILURE_DEPLOYMENT_MIGRATION_AND_GTM_PLAYBOOK.md)
- **Цель:** `workspaceComplexityStore` («5 экранов ⇄ Все модули» без unmount визита), `roleTours12.ts`, write-only `PreVisitIntakeLink` (QR/ссылка до приёма + отдельное согласие ПДн!), `ClinicalQuickMacros` (`/` в дневнике), фикс наезда `"Расходники" ∩ "Ещё"` в мобильном нижнем баре `#shift` при `390×844` и бан на глобальный `(pointer: coarse)`.
- **DoD:** E2E первого дня `<= 10` кликов + `PreVisitIntake` security test + `check:css-tokens` + `4-State PNG` (5 вьюпортов!) + `flash` = **`ACCEPT`**.

---

## ОБОЙМА III — БД, Офлайн-Сила, Монолиты и Производительность

- `H-13` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-14` · 🟡 PARTIAL (`d2882cb881` W19+W20) · `MINE-36` PgBouncer/`FORCE RLS` + `DENTETB2` Pass-0 `AuthTag` + `SEC-6 DLP` (хвост: `Stream=326`, `raw=3`, `TaskQueueService` мёртвые очереди `MINE-37` вынесены в `H-4`)

- `H-15` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-16` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-17` · 🟡 PARTIAL (`W23-A..F ✅ DONE`, `W23-G` 🔒) · Распил Топ-Монолитов Бэкенда (`edoDocumentsAdapter` `1272→37L` ✅, `financialArmorService` `1261→21L` ✅, `enterpriseData1cExporter` `1157→33L` ✅, `structured.ts` `1324→19L` ✅, `reconcile.ts` `1162→182L` ✅, `rowTransform.ts` `1130→225L` ✅, `mediaVaultSync.ts` `1109→30L` ✅, `configBundleService.ts` `1103→26L` ✅, `digestBuilders.ts` `1098→18L` ✅, **`toothConnectionsBuilder.ts` `1648→185L` ✅**, **`calendarSyncService.ts` `1052→40L` ✅**, **`lanMeshService.ts` `1080→36L` ✅**; в работе `W23-G`: `migrationHistory.ts`/`entityLoaderAppointments.ts`/`linkResolver.ts`)
- **Том-опора:** [`08B` (`W23`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) + скилл `decomposer`!
- **Резать на 3 параллельных Гидрогена (`W23A/B/C`):** 3-слойная нарезка `Routes (<=250L) -> Service (<=350L) -> Pure/Repo (<=350L)`, XXE-защита в `commerceMlXmlParser`, проверка под `DENTE_STRICT_TENANT_DB_TRAP=1`.
- **DoD:** `api tsc = 0`, `check:backend-rot = 0`, `openapi:check = 0`, тесты всех извлечённых `*.pure.ts` = **`PASS`**.

### Карточка `H-18` · 🔒 IN PROGRESS (`W25`) · «10-Сек Администратор» (`e.code` + `Esc` LIFO) + `Bundle Budget <= 250 КБ` + `12-Hour Shift` Soak-Test (`W25`)
- **Том-опора:** [`08B` (`W25`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) + [`08G` (Раздел 2.3 — 5 инвариантов 12-ч Soak-теста)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08G_SECURITY_152FZ_CHAOS_TESTING_AND_CIS_GLOBAL_EXPANSION_BLUEPRINT.md)
- **Скоуп:** `scripts/check-bundle-budget.mjs`, `scripts/soak-shift-memory.mjs`, глобальный keyboard/LIFO Esc manager в `apps/web/src/hooks/`.
- **DoD:** `check-bundle-budget` (`<= 250 KB gz` initial entry, 0 `recharts`/`cornerstone`/`pdf` в entry!) = **`EXIT 0`**; `soak-shift-memory` (`JSHeap <= +35MB`, `Detached DOM <= 250`, `ObjectURL leak = 0`) = **`PASS`**; тест `e.code` на RU-раскладке + LIFO `Esc` = **`PASS`**.

---

## ОБОЙМА IV — Коммерческие ROI-Волны `Horizon v3 & v4` (`W32–W48`)

### Карточка `H-19` · ⏳ OPEN · Боевые ROI-Модули `V3` (`DDL 0374`, перенесено с `0346`, отданного `H-54` — 1 слот на модуль!)
- **`H-19A` (`W32` Сеть HQ & `initPlan` RLS):** `networkAnalyticsService` (`₽/кресло-час`, 60д Cashflow, Off-Peak `<65%`), `get_current_org_clinic_ids()` + `EXPLAIN ANALYZE` тест, `NetworkHqDashboard` + `4-State PNG`.
- **`H-19B` (`W33` Биржа ЗТЛ + `stlHeaderScrubber` `152-ФЗ`):** побитовый скраббер Binary/ASCII STL/PLY/OBJ (не трогая байты `80..83`!), 24ч SLA-бейдж в расписании, `ExternalZtlPortalView` + `4-State PNG`.
- **`H-19C` (`W34` Имплант-паспорт GS1 UDI с `ЙЦУКЕН→QWERTY` + МДЛП `10531`/`531` анестетики + Ортодонтия ЗоЗПП):** `gs1UdiParser.ts`, `implantPassportService`, `orthoZozppLedgerService` (ст. 32 ЗоЗПП) + `4-State PNG`.
- **`H-19D` (`W35` Агрегаторы + ДМС-сплит + Telegram MiniApp):** ДМС мимо ККТ физлица, HMAC-SHA256 `initData`, `rfMessengersOnly` + `4-State PNG`.
- **`H-19E` (`W36` Табло Холла `WaitingLoungeSignage` `Zero-PHI` + Семейные Депозиты):** токен `signage_kiosk` (`403` на `/patients`), 0 ФИО/диагнозов на ТВ 16:9, семейный леджер тег `1215`.
- **`H-19F` (`W37` Адаптер Казахстана `KZ` за 30 дней):** `kzIinBinValidator` (модуль 11), `kzWebkassaAdapter` (API v2 ОФД 2.0.3+), `Kaspi QR`, Форма Р-1/ЭСФ, скрытие РФ-вкладок в `0px`.

### Карточка `H-20` · ⏳ OPEN · Экосистема `Horizon v4` (`W38–W48`, `DDL 0347–0356`)
- **`H-20A` (`W38`, `DDL 0347–0348`):** `CaseCoordinator` + `SlotGapFiller` (`FOR UPDATE SKIP LOCKED` 10-конкурентный тест) + `Zero-PHI Fleet Telemetry` & `L0 Support Doctor`.
- **`H-20B` (`W39`, `DDL 0349–0350`):** Продольный пародонтальный `6-Point Diff` (PG-триггер неизменяемости) + Darkroom Split-View сравнение снимков (`<= 64 МБ`).
- **`H-20C` (`W40`, `DDL 0351–0352`):** ВКК-аудитор Приказ `785н` + 1-дневный SLA ЕГИСЗ + неизменяемые протоколы ВК (append-only `addendum`) + **универсальный матричный контур всех 8 классов споров и защиты клиники (`08D W40` & `08J §7`)**: терапия/эндо/слизистая, хирургия/импланты, ортопедия/ЗТЛ (акт цвета VITA и разбор врач↔лаборатория), ортодонтия ст. 32 ЗоЗПП, отказ от лечения ч. 3 ст. 20 323-ФЗ, выписки ЭМК № 789н (30д + полномочия представителя) + РПО/неявка на ВК + ответ на отзывы без врачебной тайны ст. 13 323-ФЗ + DLP/КР-реестр без галлюцинаций.
- **`H-20D` (`W41`, `DDL 0353`):** `packages/dente-sdk` + `/api/v1/ext/*` (SHA-256 ключи, узкие скоупы) + `ssrfGuard.ts` (DNS-pinning + запрет 302-редиректов на `127.0.0.1`/`169.254.169.254`).
- **`H-20E` (`W42`, `DDL 0354`):** `Zero-PHI` CFO / M&A Data Room (`Deferred Revenue Waterfall` + `k >= 10` бенчмаркинг) + финальные 15 ворот `check-15-dod-gates.mjs`.
- **`H-20F` (`W43–W48`, `DDL 0355–0356`):** `Omni-Migrator 3.0`, IP-Телефония 2.0 (`GigaAM-v3`), «Паспорт Улыбки» у кресла, ЦСО 1-Тап планшет, FEFO-склад и `k6` 5 000 клиник Chaos CI!

---

## ОБОЙМА V — Интеграции «Из Коробки» РФ + СНГ + Мир (`08H`) и Пробой 5 Холодных Душей (`08I`) (`H-21 → H-28`)

### Карточка `H-21` · 🟡 PARTIAL (`W49A` `492da9a137`; осталось `7` `silent-catch` в `tochka/alfa/yookassa` — НЕ трогать до снятия замка `W18`) · Эквайринг РФ «Из Коробки» (`7/7` 6Г-тестов, `api tsc = 0`, `check:backend-rot = 0`, `check:doors = OK`)
- **Том-опора:** [`08H` (Раздел 1)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md)
- **Скоуп:** `apps/api/src/services/acquiring/{acquiringProviderAdapter,tbankEacqAdapter,yookassaV3Adapter,alfaBankAdapter,tochkaBankAdapter}.ts`, `apps/api/src/routes/acquiring/acquiringWebhookRoutes.ts`, `apps/api/src/services/acquiring/__tests__/acquiringAdapters6G.test.ts`.
- **Ключевые инварианты:** SHA-256 `Token` Т-Банка (сортировка корневых скаляров + `Password`), `Idempotence-Key` UUIDv7 и `vat_code 1..10` ЮKassa, `formatKopecksDecimalString` (0 `/ 100`!), жёсткий замок `fiscalizationOwner` против двойного чека, 0 удержанных PG TX на HTTP-вызове к банку!
- **DoD:** 6Г-тест всех 4 провайдеров (Init, смешанный чек ст. 149 + УСН 5%/7%, валидация/отклонение поддельного webhook, частичный возврат, идемпотентность повтора webhook) = **`PASS`**, `api tsc = 0`, `check:backend-rot = 0`.

- `H-22` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-23` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-24` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-25` · 🟡 PARTIAL (`W51` `525e4b6ec9`; остался 1 `silent-catch` в `cloudKktRoutes.ts:147`) · Облачные ККТ 2-го Эшелона + 1С EnterpriseData XML + ЭДО Диадок/СБИС (`6/6` + `9/9` тестов PASS, `api tsc = 0`)
- **Том-опора:** [`08H` (Раздел 5.1)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md)
- **Скоуп:** `apps/api/src/services/kkt/providers/{cloudKktTypes,cloudKassirAdapter,komtetKassaAdapter,modulKassaAdapter,lifePayAdapter,cloudKktFactory,index}.ts`, `apps/api/src/services/finance/enterpriseData1cExporter.ts`, `apps/api/src/services/edo/edoDocumentsAdapter.ts`, `apps/api/src/routes/{fiscal/cloudKktRoutes,finance/enterpriseData1cRoutes,supplyEdo/edoGatewayRoutes}.ts`, `apps/api/src/services/supplyEdo/edoUpdSaxParser.ts`, `apps/api/src/services/kkt/__tests__/cloudKkt1cEdo6G.test.ts`.
- **Ключевые инварианты:** 100% позиций из SSOT `hamiltonAllocator.ts` (УСН 5%/7% + ст. 149), валидный XML `EnterpriseData 1.15+` (BigInt `Дт=Кт` + `422` при дисбалансе + `400` XXE, 0 XXE при чанковом парсинге УПД 5.03!), `0` PG TX на HTTP.
- **DoD:** 6Г-тест всех 4 облачных ККТ + генерация и XSD/XXE-проверка 1С EnterpriseData XML и УПД 5.03 + `app.inject()` роутов = **`6/6 + 9/9 PASS`**.

- `H-26` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-27` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-28` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
## ОБОЙМА VI — Фотореалистичная 3D-Гибрид Одонтограмма (`08K`) и Zero-PHI Control Plane / Chairside OS (`08L`) (`H-29 → H-32`)

- `H-29` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-30` · 🔒 IN PROGRESS (`ff22f379`, `W57C`) · Одонтограмма Фаза 3: Dual-Mode (`344 КБ` 3D WebP Растр с Вычищенной Десной + Полная SVG-Клиника Поверх ⇄ 2D→3D Heightmap/SSS Baker & Wheeler 2.0 Fallback, `W57C`)
- **Том-опора:** [`08K` (Разделы 2, 3.3, 4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08K_ODONTOGRAM_PHOTOREALISTIC_3D_HYBRID_ARTISTRY_AND_CLINICAL_OVERLAY_PLAN.md)
- **Скоуп:** `apps/web/public/assets/odontogram/3d-v1/*.webp` (`32` взрослых зуба `~344 КБ`, встроенная красная десна вычищена!), `apps/web/src/components/odontogram/gate0/hybrid3d/{tooth3dAnchorManifest.ts,Raster3dToothLayer.tsx,Raster3dPathologyOverlay.tsx,preloadOdontogram3dSprites.ts}`, `scripts/art/bake-odontogram-3d-sprites.mjs` (Heightmap→NormalMap→3D-SSS для молочных `51–85` и окклюзионных `128×128`), интеграция с реальным `ToothData` в `AnatomicalTooth.tsx`, `AnatomicalGate0Cell.tsx` и `DisplayModesToggles.tsx`.
- **Ключевые инварианты:** Масштаб спрайтов считается **строго по высоте** (единый уровень десны и окклюзии при канонических ширинах ячеек `AnatomicalGate0Cell`), динамическая SVG-десна рисуется **с запасом по X и режется по краю ячейки** (0 щелей на стыках!), полные слои реального `ToothData` (кариес/вторичный/пломбы/дефект `M/O/D/V/L/C`, 6 материалов коронок, виниры, эндо+штифт+резекция+очаг, имплант/план/отсутствие/ретенция, пародонт: рецессия, карманы `6/9 мм`, фуркация, камень, подвижность, кровоточивость; мосты с ровной скобой без съезда на `26`), fallback на тёплый `Wheeler 2.0` для молочных `51–85` и A4-печати, Dark Mode (`brightness(0.86) contrast(1.06)`), реальный `web tsc = 0` без заглушек `ToothData`!
- **DoD:** `check:external-cdn = 0`, `web tsc = 0`, unit + visual regression (`4-State PNG` + молочный/сменный прикус + клинический кейс со всеми 20 патологиями, мостом `24–26` и карманами `6/9 мм`) + **2× `flash`-критик = `ACCEPT`**.

### Карточка `H-31` · ⏳ OPEN (`🔴 P1`: `apps/control-plane/` НЕ существует, в `cloud-relay` RAM-стаб `MINE-40`) · Zero-PHI `dente_control_plane`: B2B-Биллинг, Подписанные Ed25519 Офлайн-Лицензии (`4-Stage Grace`) & Партнёрский RevShare-Движок (`W58 + W59`)
- **Том-опора:** [`08L` (Разделы 1, 2, 4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08L_SAAS_CONTROL_PLANE_LICENSING_PARTNER_REVSHARE_AND_CHAIRSIDE_TABLET_OS.md)
- **Скоуп:** создать `apps/control-plane/drizzle/0001_initial_cp.sql` (`DEFAULT uuidv7()`, `BIGINT`, **`ON DELETE RESTRICT`** — исправить `CASCADE` из черновика `apps/cloud-relay/src/controlPlane/controlPlaneSchema.ts:48,59,70`!), `apps/control-plane/src/{billing,licensing,partners}/**`, перенести/заменить RAM-биллинг `apps/cloud-relay/src/saasBilling/saasBillingService.ts` (`BoundedTtlMap` + `payouts[]` + `NODE_ENV==="test"` на DI!) и rate-limiter по `x-forwarded-for` (вместо `req.socket.remoteAddress` в `apps/cloud-relay/src/server.ts:776-781`), `scripts/check-control-plane-zero-phi.mjs`, клиент проверки `LicenseTokenV2` в `electron/src/licenseVerifier.cjs`.
- **Ключевые инварианты:** 0 байт PHI в `dente_control_plane` (CI-гейт), `LicenseTokenV2` Ed25519 + монотонный водяной знак против CMOS clock skew (`MINE-24`), 4 стадии гуманной деградации (0 блокировок открытого визита/кассы в `grace_soft`/`grace_hard`!), идемпотентный `cp_partner_ledger` с анти-фродом и `clawback_refund`.
- **DoD:** `check:control-plane-zero-phi = EXIT 0`, 6Г-тесты всех 4 стадий Grace, Ed25519/CMOS skew и partner `clawback_refund` = **`PASS`**.

### Карточка `H-32` · ⏳ OPEN · `ChairsideQuickSwitch` (PIN/NFC Смена Врача за 1.2с) & Планшетный Режим Пациента `PatientMirrorMode` (`W60`)
- **Том-опора:** [`08L` (Разделы 3, 4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08L_SAAS_CONTROL_PLANE_LICENSING_PARTNER_REVSHARE_AND_CHAIRSIDE_TABLET_OS.md)
- **Скоуп:** `apps/api/src/routes/auth/chairsidePinRoutes.ts`, `apps/web/src/components/chairside/{ChairsideQuickSwitchModal.tsx,PatientMirrorModeOverlay.tsx,TabletSignaturePad.tsx}`, `apps/web/src/hooks/useChairsideSessionSwitch.ts`.
- **Ключевые инварианты:** PIN хранится Argon2id/scrypt на бэке + lockout 5 попыток/15 мин в WORM `audit_events`, при смене врача обязательный автосейв черновика в Outbox + полный `queryClient.clear()` + сброс всех 5 Zustand-сторов (`0` мельканий чужого пациента!), `PatientMirrorMode` с тач-целями `>= 48×48px` под `html.tablet-chairside-shell` (не ломая ПК `>= 1280px`!) и выходом только по PIN врача.
- **DoD:** 6Г-тест PIN lockout + сброс сторов без утечки PHI + `4-State` & Tablet (`1180×820`) PNG + **2× `flash`-критик = `ACCEPT`**.

---

## 🎯 ЭШЕЛОН XIII (`08M`): Конкурентный Рывок, Закрытие Багов и Бухгалтерия (`W61–W65`, `H-33..H-37`)

- `H-33` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-34` · ⏳ OPEN · Расписание 2.0 (`W07-R`), Посуточные Перерывы `Пн–Вс`, Drag-Swap, `Было → Станет`, Отложенные без даты и `Врач ↔ Ассистенты` (`W62` + `DDL 0361`)
- **Канон и статус:** `⏳ OPEN` (`DDL 0361` резерв, `08M W62`). Полное ТЗ (посуточные перерывы, Drag-Swap, `Было → Станет`, отложенные, `Врач ↔ Ассистенты`) перенесено 1:1 в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md` и продублировано в [`08M`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md).

### Карточка `H-35` · ⏳ OPEN · Склад `Главный склад ⇄ У кресел`, `BigInt costBasis`, Смешанные наборы и 5-триггерные BOM (`W63`, вливается в `W47` / `DDL 0356`)
- **Канон и статус:** `⏳ OPEN` (`DDL 0356` резерв, `08M W63`). Полное ТЗ (`Главный склад ⇄ У кресел`, `BigInt costBasis`, смешанные наборы, 5-триггерные BOM) — в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md` и [`08M`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md).

### Карточка `H-36` · ⏳ OPEN · Взносы СФР, CRUD Премий/Штрафов, История Ставок (Backdated), Календарь Налогов Клиники, Маржа Этапа и Корзина (`W64` + `DDL 0362`)
- **Канон и статус:** `⏳ OPEN` (`DDL 0362` резерв, `08M W64`). Полное ТЗ (СФР, `payroll_adjustments`, история ставок, календарь налогов, маржа этапа, корзина) — в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md` и [`08M`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md).

### Карточка `H-37` · ⏳ OPEN · Ракурс Одонтограммы `Врач ⇄ Пациент`, Палитра + 24 Отметки, `Больные (N)`, 9 Регионов, Тарифы Врача, Карта Пациента, Lab KPI & И.о. (`W65` + `DDL 0363`)
- **Канон и статус:** `⏳ OPEN` (`DDL 0363` резерв, `08M W65`). Полное ТЗ (`Врач ⇄ Пациент`, палитра 24 отметки, 9 регионов, тарифы врача, Lab KPI, И.о.) — в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md` и [`08M`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md).

## 💬 ОБОЙМА XIV — Подтверждённые Разрывы по Живому Коду из 223k Сообщений Стоматологов (`H-38 → H-46`, `DDL 0364–0371`)

> Все пункты ниже проверены аудиторами против живого кода (`apps/api/**`, `apps/web/**`, `packages/shared/**`) по `[ФАЙЛ:СТРОКА]`; уже реализованное (`1142` СтАР, `aiPrivacyFirewall`, `MprQuadWorkspace`, `ClinicalRulerOverlay`, `НДФЛ КНД 1151156`, неблокируемость ЗТЛ) в новые задачи не дублируется.

### Карточка `H-38` · ⏳ OPEN · Одноэкранный Конструктор `043/у` от МКБ-10, Читаемый Шрифт & Со-Подпись Специалиста (`08E` §4.1 + `DDL 0364`)
- **Том-опора:** [`08E` (§4.1)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/api/drizzle/0364_visit_diary_cosign_requests.sql`, `apps/web/src/components/emr/{Icd10ClinicalSelectorView,EmkDiagnosisAndProtocolSection,EmkDiaryProtocolSection}.tsx`, `apps/web/src/styles/emr*.css`, `apps/api/src/routes/clinical/diarySigningCeremony*.ts`.
- **Ключевые инварианты:** Авторазворот чекбоксов жалоб/объективно/манипуляций/услуг с дефолтами «Норма» на одном экране от выбранного МКБ-10 (снимая боль `IDENT` vs `32топ`), повышение минимального шрифта бейджей ЭМК с `10–11px` до читаемых `12–14px` + зум, реальное делегирование `visit_diary_cosign_requests` смежному специалисту вместо записи своего `userId` (`visitsSchema.ts:153`).
- **DoD:** `db:migrate` + `check:migration-drift = 0` + 6Г-тест со-подписи 2 врачей + `4-State PNG` = `ACCEPT`.

### Карточка `H-39` · ⏳ OPEN · Компактный План `1-2-3`, Карточки по Зубу, Двусторонняя Синхронизация Счёт⇄План, «Худший Вариант» & Избирательный Отказ (`08E` §4.2 + `DDL 0365`)
- **Том-опора:** [`08E` (§4.2)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/api/drizzle/0365_treatment_plan_patient_groups_and_branches.sql`, `apps/web/src/components/treatment/{PatientShowcaseStudio,StudioTiersAndStagesTab,TreatmentPlanSheetPage1,TreatmentPlanSheetPage2}.tsx`, `apps/api/src/routes/billingModules/settlementAndBomStage.ts`, `MedicalInterventionRefusalForm.tsx`.
- **Ключевые инварианты:** Режим печати/презентации «Лист 1-2-3 для пациента» в 2 экз. с галочками, группировка 5–6 строк терапии в карточки зуба с сохранением детального биллинга в 54-ФЗ, обратная автосинхронизация оплаты/счёта → `treatment_plan_items_new` и `tooth_states`, сценарий «Пульпит (худший случай) vs Живой зуб», избирательный отказ от отдельных этапов.
- **DoD:** `db:migrate` + 6Г-тест обратной синхронизации счёт → план → формула + распечатка A4 без клиппинга + `4-State PNG` = `ACCEPT`.

### Карточка `H-40` · ⏳ OPEN · «Анти-Скандальный Пакет» (Лист Рекомендаций + 4 Фото + Аудиосогласование) & Клиническая Фотогалерея с Заметками (`08E` §4.3–4.4 + `DDL 0366`)
- **Том-опора:** [`08E` (§4.3–4.4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/api/drizzle/0366_visit_audio_confirmations.sql`, `apps/web/src/components/emr/{PatientMemoPrintModal,PostVisitRecommendationsForm}.tsx`, `apps/web/src/components/photography/{PhotoSlotCard,PhotoCalibrationDrawer,PatientPhotosTab,LabPhotoExportDrawer}.tsx`, `apps/web/src/hooks/useVisitSpeechRecording.ts`.
- **Ключевые инварианты:** 2-экз. «Лист рекомендаций» с 4 фото (`До / После снятия / Глубина у нерва / Финал`), запись верифицируемых аудиоклипов согласования оттенка/рисков в карту, заметки и фильтр по зубу/этапу прямо в галерее + 1-тап тумблер «Скрыть ФИО» в `LabPhotoExportDrawer.tsx`.
- **DoD:** `db:migrate` + 6Г-тест сохранения аудиосогласования и обезличенного фото-коллажа + `4-State PNG` = `ACCEPT`.

### Карточка `H-41` · ⏳ OPEN · ЗТЛ: Матрица Совместимости Имплантов, Страж `5Y-TZP` МПа & Фикс Трекинга Переделок (`08E` §4.5 + `DDL 0367`)
- **Том-опора:** [`08E` (§4.5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md)
- **Скоуп:** `apps/api/drizzle/0367_lab_implant_compatibility_and_mpa_guards.sql`, `apps/web/src/components/lab/{LabExchangeCadRevisionsPanel,DentalLabCreateOrderSection,LabActionPromptModal}.tsx`, `apps/api/src/db/schema/labExchange.ts`, `labImplantCatalogOptions.ts`.
- **Ключевые инварианты:** **Обязательный фикс живого бага:** `LabExchangeCadRevisionsPanel.tsx:39,270` шлёт `faultParty: "clinic"`, ломая `lab_order_revisions_fault_party_chk` (`'clinic_doctor'`)! Плюс матрица платформ/винтов/отвёрток/сканбоди (`Osstem/MIS/Dentium/Xive`), мягкое предупреждение прочности (`5Y-TZP` на мосты/вертипреп) и отчёт вины лаборатории vs врача без блокировки одонтограммы.
- **DoD:** `db:migrate` + 6Г-тест ревизии `faultParty="clinic_doctor"` + проверка предупреждения по МПа/винтам + `4-State PNG` = `ACCEPT`.

- `H-42` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-43` · ⏳ OPEN · Тихий Голос «Консультация → План», Омофоны Стоматологии, Анти-Спам Агента & Артефакты Vision (`08J` §5.1–5.4 + `DDL 0368`)
- **Том-опора:** [`08J` (§5.1–5.4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08J_AI_EVAL_FLYWHEEL_VOICE_CLINICAL_BENCHMARK_AND_ZERO_HALLUCINATION_ARCHITECTURE.md)
- **Скоуп:** `apps/api/drizzle/0368_clinic_speech_glossary.sql`, `apps/api/src/speech/{dentalPrompt,dentalVocabulary}.ts`, `apps/api/src/ai/harness/systemPromptBuilder.ts`, `apps/api/src/ai/vision/{visionPrompts,visionAnalyzerCore}.ts`, `apps/web/src/components/copilot/`.
- **Ключевые инварианты:** Конвейер «транскрипт консультации → черновик плана» с фильтрацией бытового трёпа, таблица `clinic_speech_glossary` + `dentalHomophoneRepair` (*такси такси → токсины*), `antiSpamConcisenessGuard` в основном `agent`-режиме (0 «лонгридов без спроса»), явные артефакт-бейджи коронок/штифтов/пигментации в Vision + Golden Eval E1/E3 тесты.
- **DoD:** `db:migrate` + E1/E3 Golden Eval тесты + 6Г-тест конвейера консультация → план = `PASS`.

### Карточка `H-44` · ⏳ OPEN · RBAC-Изоляция Куратора, Окна 48–72ч Нагрузки Импланта, Служебки, Реферальные Врачи & Персональный ЧС (`08M` `W62-bis` + `DDL 0369`)
- **Том-опора:** [`08M` (`W62-bis`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md) + [`08G` (`T-09`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08G_SECURITY_152FZ_CHAOS_TESTING_AND_CIS_GLOBAL_EXPANSION_BLUEPRINT.md)
- **Скоуп:** `apps/api/drizzle/0369_curator_rbac_clinical_windows_memos_referrals_and_blacklist.sql`, **`packages/shared/src/security/rbacMatrix.ts`** (`L531` реальная дыра! Файла `apps/api/src/rbac/rbacMatrix.ts` не существует), **`apps/api/src/security/permissionsModules/permissionMatrix.ts`**, **`apps/api/src/routes/treatmentPlan/`** (`treatmentPlanRoutes.ts` в `routes/clinical/` не существует!), `apps/api/src/routes/portal/portalAppointmentsRoutes.ts`, `apps/api/src/routes/integrations/aggregators/aggregatorSlotCoordinator.ts`, `apps/api/src/db/patientArchiveReasonsAndBlacklistsQuery.ts`.
- **Ключевые инварианты:** **Критичный фикс безопасности:** в `packages/shared/src/security/rbacMatrix.ts:531` у `curator` снять право изменения зубов/МКБ-10 через `clinical.treatment_plans.manage: "full"` (`403` при попытке подменить клинический план!). Плюс `clinical_schedule_windows` (алерт `48–72ч` после имплантации под немедленную нагрузку), `plan_adjustment_memos`, реферальный учёт «кто направил» + возврат, проброс ЧС (вкл. по врачу) в портал и агрегаторы с `BoundedTtlMap`.
- **DoD:** `db:migrate` + 6Г security-тест RBAC куратора + тест ЧС в портале/агрегаторах + `4-State PNG` = `ACCEPT`.

### Карточка `H-45` · ⏳ OPEN · UI Автозаказа Склада по Минимумам, Перерасход Ассистентов & Журнал ТО/Поломок Оборудования (`08M` `W63+` + `DDL 0370`)
- **Том-опора:** [`08M` (`W63` п.6)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md)
- **Скоуп:** `apps/api/drizzle/0370_equipment_assets_and_maintenance_logs.sql`, `apps/api/src/services/inventory/reorderSuggestionService.ts`, `apps/web/src/components/inventory/`, `apps/api/src/routes/inventory/`.
- **Ключевые инварианты:** Подключить в UI готовый `GET /reorder-suggestions` (`0` вызовов на фронте!), убрать хардкод `onOrder: 0` / `supplierId: null`, отчёт перерасхода материалов по норме техкарты и тихий журнал поломок/ТО (`EMS`, турбинные/прямые наконечники) без блокировок у кресла (`8v`).
- **DoD:** `db:migrate` + 6Г-тест автозаказа и лога ТО наконечника + `4-State PNG` = `ACCEPT`.

### Карточка `H-46` · ⏳ OPEN · Прозрачный Расчётный Лист & Касса Врача, Заморозка Рассрочки при Увольнении, Связка Рекламаций 10%, ДМС `ИРОПЗ > 0.4`, ЕГИСЗ Зонд & `MAX→VK→SMS` (`08M` `W64+` + `08G/08H` + `DDL 0371`)
- **Том-опора:** [`08M` (`W64` п.6)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md) + [`08H`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md) + [`08G` (`T-09`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08G_SECURITY_152FZ_CHAOS_TESTING_AND_CIS_GLOBAL_EXPANSION_BLUEPRINT.md)
- **Скоуп:** `apps/api/drizzle/0371_doctor_installment_payout_tails_dms_iropz_and_egisz_probe.sql`, `apps/api/src/routes/payrollModules/{doctorMyEarningsHandler,payrollDatasetQuery}.ts`, `apps/api/src/services/payroll/doctorPayrollCalculator.ts`, `apps/api/src/services/dms/{dmsCoverageCheckService,vkkAndDmsPreflightService}.ts`, `apps/api/src/services/egisz/egiszAuthService.ts`, `apps/api/src/services/communications/bridges/messengerBridgeService.ts`.
- **Ключевые инварианты:** 1) 4-колоночный расчётник «до/после ЗТЛ» + `effectiveGrossRateBps` + `dailyCashHandover` врача (`payrollDatasetQuery.ts:434` `priorDebtCarryOverKop` и `payrollCalculationsHandler.ts:183,354` `chairRentalKop` уже в `HEAD`, доделать `bonusesTotalKopecks: 0`); 2) Заморозка хвостов 24-мес. рассрочки при увольнении; 3) Реальная связка `patient_reclamations → payrollDatasetQuery` (10% доведение) + вычет эквайринга/налогов в аренде кресла; 4) Пред-чек ДМС `ИРОПЗ > 0.4` + нерентабельные чистки; 5) Живой HTTP/ViPNet-зонд `POST /api/egisz/n3health/probe`; 6) Авто-эскалация сбоя WA/TG → `MAX → VK → SMS` в `messengerBridgeService.ts`.
- **DoD:** `db:migrate` + `check:migration-drift = 0` + 6Г-тесты рассрочки/рекламаций/ДМС/фоллбэка + `4-State PNG` = `ACCEPT`.

---

## 🩻📋 ОБОЙМА XV — Авто-подхват КТ/Рентгенов & Ролевой Центр Задач Клиники (`08P`, `W66–W67`, `H-47 → H-48`, `DDL 0372–0373`)

### Карточка `H-47` · ⏳ OPEN · Авто-подхват КТ/Рентгенов (`Watch Folder`, `.zip/.7z/.rar`, RVG-датчик), `MatchConfidenceEngine` & `Unmatched Radiology Inbox` (`08P` §1 + `DDL 0372`)
- **Канон и статус:** `⏳ OPEN` (`DDL 0372` резерв, [`08P §1`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md)). Полное ТЗ (`Watch Folder`, `.zip/.7z/.rar`, `MatchConfidenceEngine`, `Unmatched Radiology Inbox`) — в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md` и `08P`.

### Карточка `H-48` · ⏳ OPEN · Богатейший Ролевой Центр Задач Клиники (`ActionTaskMaterializer`, Auto-Resolve, 12 Ролей + `solo_doctor`, End-of-Shift Sweep, `08P` §2 + `DDL 0373`)
- **Канон и статус:** `⏳ OPEN` (`DDL 0373` резерв, [`08P §2`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md)). Полное ТЗ (`ActionTaskMaterializer`, авто-резолв, 12 ролей + `solo_doctor`, End-of-Shift Sweep) — в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md` и `08P`.

## 🦷 ОБОЙМА XVI — Одонтограмма 3.0: Сквозные Связи, Хроника Истории, Многослойная Покраска, Везде в CRM (вкл. ЛК Пациента) & 120 FPS Оптимизация (`08K` §7, `H-49`)

### Карточка `H-49` · 🟡 PARTIAL (`Фаза 1 ✅ DONE` `abd298b6`; `Фаза 2 ✅ DONE` `b6ecae70`: покраска `concurrentLayers[]`, Палитра 3/24 WCAG `>=4.5:1`, ракурс `Врач⇄Пациент`, `<OdontogramGlobalSharedDefs>` `0` dup SVG IDs, `WheelerToothArch mode`; `Фаза 3` встраивание в ЛК/Карту/ЗТЛ/Планы ⏳ OPEN после `W12C`) · Одонтограмма 3.0 (`08K` §7, `0` DDL для Фаз 1–3)
- **Канон и статус:** `🟡 PARTIAL` (Фаза 1 `abd298b6` и Фаза 2 `b6ecae70` закрыты; Фаза 3 — встраивание в ЛК/карту/ЗТЛ/планы — `⏳ OPEN` после `W12C`, [`08K §7`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08K_ODONTOGRAM_PHOTOREALISTIC_3D_HYBRID_ARTISTRY_AND_CLINICAL_OVERLAY_PLAN.md)). Детальная карточка перенесена 1:1 в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`.

## 🛡️ ОБОЙМА XVII — Обезвреживание Мин (`MINE-37..43`), Хвост `W15`, `route-callers` & Гигиена Репозитория (`05B`, `H-50 → H-58`, `DDL 0346`)

- `H-50` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-51` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-52` · 🟡 PARTIAL (`W03-B` / Repo Assets `1.82 ГБ` `docs/proofs/` + `997.8 МБ` `docs/screenshots/`) · Индекс, Локальная Авторотация & S3-Архив без Хлама в Git
- **Том-опора:** [`08A` (`W03`)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) + [`05B` (§4.3)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md)
- **Уже сделано L1 (`14.12`):** Написаны [`scripts/upload-proofs-s3.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/upload-proofs-s3.mjs) (SigV4, `--manifest-only`, `--prune-older-days`, `PROOF_LINKS.md`, `0` секретов) и тест [`scripts/tests/upload-proofs-s3.test.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/tests/upload-proofs-s3.test.mjs), генерируется [`docs/proofs/PROOFS_MANIFEST.json`](file:///C:/Clinic_MVP/dental-crm/docs/proofs/PROOFS_MANIFEST.json).
- **Осталось (после закрытия текущих `W11/W12A/W12D`):** (1) Отобрать `<= 30` эталонов в `docs/screenshots/showcase/`; (2) Провести `--upload` в S3 бакет и `--prune-older-days=14` для устаревших ноябрьских дамп-аудитов (`odontogram/` 257 МБ, `clinical_modals_audit/` 158 МБ, `audit/` 106 МБ, `docs/screenshots/inquisition_live/` 511 файлов); (3) Добавить `docs/proofs/**/*.{png,jpg,jpeg,webp}` и `docs/screenshots/**/*.{png,jpg,jpeg,webp}` (с `!docs/screenshots/showcase/*.png`) в `.gitignore` + `git rm --cached` так, чтобы `check:tracked-ignored = EXIT 0`.

- `H-53` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-54` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточка `H-55` · 🧠 DELEGATED TO NEON 🔴 (`MINE-40B`) · Реальный Zero-PHI `apps/control-plane/` на PG18 Вместо RAM-Заглушки в `cloud-relay`
- **Том-опора:** [`05B` (§2)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L68-L218)
- **Почему Неону:** Критическая межсервисная изоляция БД (`dente_control_plane` vs медБД `0 PHI`), крипто-лицензии `LicenseTokenV2` (`Ed25519`, `kid`, `graceUntil`, `monthlyAiTokenQuota`), атомарная бронь `clinic_slug` (`409 SLUG_ALREADY_TAKEN`), `legal_dpa_acceptances` `152-ФЗ ч. 3 ст. 6`, `TRUST_PROXY_CIDRS` anti-spoof rate limit и снос `NODE_ENV === "test"` из `saasBillingService.ts:21`. *(НЕ дробить на Hydrogen; таблицы НИКОГДА не класть в `apps/api/drizzle/`!)*

### Карточка `H-56` · 🧠 DELEGATED TO NEON 🟠 (`MINE-41` Часть 1) · Честный `offloadResearchTask` (`C4`) через `agentRouterClient` Вне PG TX
- **Том-опора:** [`05B` (§3.1)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L221-L238)
- **Почему Неону:** Требуется строгая связка `withAiOutboundGuard` + `152-ФЗ` обезличивание + вызов `agentRouterClient.createChatCompletion` строго вне PG TX без двойного резерва квоты + гарантированный откат резерва при `503` на `offline_extractive_summary`.

### Карточка `H-57` · 🟡 PARTIAL (`MINE-41` Часть 2, `check:route-callers` + [`05C`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md)) · Триаж `665` Неподключённых Роутов, `314` Динамических `fetch(url)`, Снос `302` Дублей & `Wire to UI`
- **Канон и статус:** `🟡 PARTIAL` (`H-57A` и `H-57B` ч.1-3a закрыты, `check:route-callers EXIT=0` в `a911ff8a72`; `H-57C/D` консолидация дублей и `Wire to UI` открыты — [`05C`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md)). Детальная карточка перенесена 1:1 в `_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`.

### Карточка `H-58` · 🟡 PARTIAL (`MINE-43`) · Зачистка `silent-catch`, Подпись Вебхука `rfVpbxRoutes`, Санация `scripts/` & `check:ratchet`
- **Том-опора:** [`05B` (§4)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L262-L312)
- **Уже сделано L1 (`14.12`):**
  1. Закрыты все **`8` `silent-catch`** в `cloudKktRoutes.ts:147`, `alfaBankAdapter.ts:532`, `tochkaBankAdapter.ts:155,177,188,406,579`, `yookassaV3Adapter.ts:195` (`safeLogError` + явные `AcquiringGatewayError`/`AcquiringWebhookVerificationError`; `silent-catch` **`77 → 69`**);
  2. Добавлен `verifySignature` anti-DoS + structural verifier на `defineWebhookRoute` в `rfVpbxRoutes.ts:293` (`audit:dice = 200/200`, `api tsc = 0`, `26/26` `vpbx+acquiring+cloudKkt` тестов PASS);
  3. Вычищено **`1 620`** одноразовых скриптов из `scripts/` (`1 954 → ~334`), добавлен гейт [`scripts/check-scripts-budget.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/check-scripts-budget.mjs) и тест [`scripts/tests/canonicalScriptsIntegrity.test.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/tests/canonicalScriptsIntegrity.test.mjs).
- **Осталось (вместе с `W06B/C/D` и `W25`):** Снизить оставшиеся `69` `silent-catch` (лидеры в `apps/web/src/components/radiology/`), сжечь остаток долга `quality-ratchet` (`5 126 → 0`), и в отдельном окне добить `scripts/` с `~334` до финальных `<= 75` путём выноса оставшихся `smoke-*.mjs` в единый runner.

---

## 🌐 ОБОЙМА XVIII — Zero-IT Инсталлятор, LAN HTTPS `:4443`, Warm Standby UI & Единый Офлайн (`08N`, `H-59 → H-62`)

### Карточка `H-59` · 🟡 READY ON DISK (blocked by 1 `test-source-grep` in `powershell-scripts.test.ts`, pending Commit #31) · Windows Zero-IT Installer & Служба (`DenteClinicServerSvc`, Firewall `:4443`, Defender)
- **Том-опора:** [`08N` (§1, §5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md)
- **Скоуп:** `installer/windows/DenteSetup.iss`, `installer/windows/Setup-DenteLanNetwork.ps1`, `installer/windows/DenteService.xml`, `installer/windows/db-preflight.ps1`.
- **Ключевые инварианты:** Замена устаревших портов `4000/4100` на единый HTTPS `:4443` + `UDP :4101` + `UDP :5353` (при закрытом `TCP :5432`), авто-импорт `ca-cert.pem` в Trusted Root Store Windows, исключения Defender для `pgdata`/`media-vault`/`postgres.exe`, автостарт `DenteClinicServerSvc` в Session 0 + crash recovery после `taskkill /F /IM postgres.exe`.

### Карточка `H-60` · 🔒 IN PROGRESS (`8044aba6`) · Pre-Login Topology Step & UI `Warm Standby` / `Branch Cache` (`4-State PNG`)
- **Том-опора:** [`08N` (§0, §3, §5)](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md)
- **Скоуп:** `apps/web/src/features/settings-onboarding/onboarding/*`, `apps/web/src/components/settings/hardware/WorkstationPassportAndSelfHealCard.tsx`, `apps/web/src/components/sync/BranchOfflineLeaseAndStandbyCard.tsx`.
- **Ключевые инварианты:** При чистом старте `.exe` (`getWorkstationIdentity().needsTopologySetup === true`) `AuthHub` открывает `PreLoginTopologyStep` (4 роли); подключение IPC `warmStandbyGetStatus`/`SyncNow`/`PromoteToMainHost` и `branchLeaseGetStatus`/`Refresh`/`Settle` + `4-State PNG` + `2× flash ACCEPT`.

- `H-61` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-62` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
## 🔥 ОБОЙМА XIX — Системные Мины Неон-Аудита `15.12` (`MINE-45..46`, `H-63 → H-64`, `0` DDL) & Omni-Offline Хвосты (`07B`, `H-65 → H-68`)

- `H-63` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
- `H-64` ✅ **закрыта** — полная карточка в [`_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md`](./_archive/07_HYDROGEN_READY_TASK_CARDS_ARCHIVE.md).
### Карточки `H-65 → H-68` · ⏳ OPEN · Omni-Offline 5 Платформ Хвосты (Перенумерованы из [`07B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07B_OMNI_OFFLINE_AND_MINES_HYDROGEN_CARDS.md) для устранения коллизии `H-47..H-52`!)
- **`H-65`** (бывш. `07B H-47`): Cold Media Offload Worker & Tier-1 Scout Fallback (`migration_media_backfill_queue`, `DDL 0345`).
- **`H-66`** (бывш. `07B H-48`): OPFS + SQLite-WASM Локальный Индекс FTS5 на `50 000+` пациентов и `10 000+` услуг.
- **`H-67`** (бывш. `07B H-51`): Electron Демоны `Warm LAN Standby` & `Branch Cache Node` + `syncWatermarkMaintenanceService` TTL-очистка `sync_change_log`.
- **`H-68`** (бывш. `07B H-52`): Multi-Platform Network Chaos & Reconnect E2E Suite (Desktop Chrome + Mobile `390px` + Android WebView).
