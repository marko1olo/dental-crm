# 🏛️ CANONICAL_ARCHITECTURE.md — Живая каноническая архитектура DENTE Dental CRM

> **Статус:** АКТУАЛЬНЫЙ SSOT-УКАЗАТЕЛЬ | **Обновлено:** `2026-12-27` (`HEAD = d6b246a825`, `DDL 0359 APPLIED`, next free `0360`)
> **Высшие конституции (читать там, не здесь):** [`GEMINI.md`](file:///C:/Clinic_MVP/dental-crm/GEMINI.md) · [`.agents/AGENTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md) · [`.agents/THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) · [`.agents/rules/dente_doc_radar.md`](file:///C:/Clinic_MVP/dental-crm/.agents/rules/dente_doc_radar.md)
> **📦 Архив 1:1 (без потерь):** строки `1..1546` (историческое зеркало старого `AGENTS.md`, полные тексты `8a–8bd` и замеры `2026-07-28`) перенесены 1:1 в [`.agents/_archive/CANONICAL_ARCHITECTURE_ARCHIVE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/_archive/CANONICAL_ARCHITECTURE_ARCHIVE.md). В рутинной работе архив **НЕ читать**.

---

## 1. Навигация по каноническим документам

- **Индекс и матрица роутинга:** [`.agents/INDEX.md`](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) · [`.agents/rules/dente_doc_radar.md`](file:///C:/Clinic_MVP/dental-crm/.agents/rules/dente_doc_radar.md)
- **Операционная очередь и реестр гнили:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) · [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md)
- **БД, PG18, RLS, `routeFactories`:** [`.agents/DATABASE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md) · [`.agents/DATABASE_SETUP.md`](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE_SETUP.md) · [`05C_ROUTE_TOPOLOGY`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md)
- **Финансы, склад, документы:** [`.agents/BILLING_AND_FINANCE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md) · [`.agents/WAREHOUSE_AND_SUPPLY.md`](file:///C:/Clinic_MVP/dental-crm/.agents/WAREHOUSE_AND_SUPPLY.md) · [`.agents/DOCUMENTS_LIFECYCLE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md) · [`08M`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md)
- **UI/UX, мобильный HIG, одонтограмма:** [`.agents/UI_STANDARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md) · [`.agents/MOBILE_DESIGN_APPLE_HIG.md`](file:///C:/Clinic_MVP/dental-crm/.agents/MOBILE_DESIGN_APPLE_HIG.md) · [`08E`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md) · [`08K`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08K_ODONTOGRAM_PHOTOREALISTIC_3D_HYBRID_ARTISTRY_AND_CLINICAL_OVERLAY_PLAN.md)
- **ИИ-ассистент, голос и Eval:** [`.agents/AI_ASSISTANT_RULES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md) · [`08S_LLM`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md) · [`08J`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08J_AI_EVAL_FLYWHEEL_VOICE_CLINICAL_BENCHMARK_AND_ZERO_HALLUCINATION_ARCHITECTURE.md)
- **Интеграции и интернационализация:** [`08H`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md) · [`GLOBAL_I18N_L10N`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md)

---

## 2. Живые размеры бывших монолитов (`2026-12-27`, замерено `node`)

| Файл | Было (`2026-07-28`) | Факт (`2026-12-27`) | Статус |
|---|---:|---:|---|
| `apps/web/src/useAppLogic.tsx` | `14 557` L | **`13` L** | Фасад поверх `hooks/appLogic/` |
| `apps/web/src/AppHelpers.tsx` | `6 158` L | **`5` L** | Фасад |
| `apps/web/src/App.tsx` | `4 876` L | **`193` L** | Декомпозирован в `router/` + `workspaceShellModules/` |
| `apps/web/src/DocumentsView.tsx` | `4 187` L | **`140` L** | Декомпозирован |
| `apps/web/src/components/settings/SettingsImportsTab.tsx` | `4 149` L | **`MISSING`** | Вытеснен `MigrationWizard.tsx` |
| `apps/api/src/db/schema.ts` | монолит | **`7` L** | Фасад поверх `apps/api/src/db/schema/**` (`313` табл. Drizzle = `314` DDL, `4 932` кол., `49` enum, `drift = 0`) |

---

## 3. Актуальный стек и 3-Shell топология (`2026-12-27`)

- **Frontend (`apps/web`):** React 19, TypeScript (`exactOptionalPropertyTypes: true`), Vite, Tailwind CSS v4 (6-слойный CSS DAG в `styles/index.css`), Zustand v5 + TanStack Query, `7` локалей / `70` ns (`check:i18n`: `6 699` ключей, `7 469` ICU, `63 → 2` оставшиеся регрессии `LOCALIZED_DOMAINS` в `WorkspaceTopBarStatusAndSearch.tsx` + `WorkspacePerspectiveSwitcher.tsx`).
- **Backend (`apps/api`):** Fastify, TypeScript, Drizzle ORM, нативный PostgreSQL 18 (`127.0.0.1:5432`, `pg.Pool`, `FORCE RLS`, `NOSUPERUSER NOBYPASSRLS`, `DDL 0359 APPLIED`), `check:route-factories = 0` (`1 568` фабричных вызовов: Query `454` / Mutation `557` / Stream `291` / Public `227` / Webhook `39`).
- **Relay & Control Plane:** `apps/cloud-relay` (Sealed AI Gateway + `providerKeyPool.ts` + `/ws/gemini-live`), `apps/control-plane` (`_cp_migrations`, `0002_fleet_releases.sql`, `releaseManager.ts`).
- **Клиенты и обновления:** Web PWA (`public/sw.js`, `lazyWithRetry`, `pwaUpdateReload.ts`), Electron `.exe` (`denteHwAgentServer.cjs :4190`, `updater/`, `bin/dente-migrate.cjs`), Android Capacitor APK (`8.8 МБ`).
- **Инструменты проверки:** `scripts/pre-commit.mjs` (параллельный `Iron Gate` + `scripts/hooks`), `node:test`, Playwright Chromium (4-State Light/Dark `1440×900` + `390×844` + `1280×720` + `768×1024`).

---

## 4. Каноническая архитектура доменов и SSOT-эталоны

### 🛑 МАНДАТ 8be: ОНЛАЙН-ЗАПИСЬ ПАЦИЕНТОВ, ПУБЛИЧНЫЙ БУКИНГ-ВИДЖЕТ И ПАЦИЕНТСКИЙ ПОРТАЛ (PATIENT ONLINE BOOKING, PUBLIC WIDGET & CONSUMER PORTAL SSOT)

> 🌐 ЕДИНЫЙ ЭТАЛОН ПАЦИЕНТСКОГО ДОМЕНА (SSOT ONLINE BOOKING & PORTAL):  
> Онлайн-запись пациентов с сайта, виджет, Личный кабинет и Telegram Mini App работают строго как единый комплекс на реальном PostgreSQL 18.  
> 1. Публичная страница и виджет: `apps/web/src/pages/PublicBookingPage.tsx` и `apps/web/src/components/booking/PublicBookingWidget.tsx`. Получение свободных слотов строго через `/api/public/booking/available-slots`.  
> 2. Личный кабинет пациента: `apps/web/src/components/portal/patientCabinet/PatientCabinetModal.tsx`. Авторизация по SMS/OTP, скачивание справки на налоговый вычет 13% НДФЛ (ФНС КНД 1151156), электронные чеки 54-ФЗ, 1-тап перенос визитов.  
> 3. Telegram Mini App (Карманная клиника): `apps/web/src/components/portal/telegramMiniApp/TelegramMiniAppView.tsx`.  
> 4. Согласование сметы пациентом: `apps/web/src/pages/public/PublicBudgetSignPage.tsx`.  
> 5. Персистентность SMS OTP: Все коды верификации пациентов сохраняются и проверяются через реляционную таблицу PostgreSQL 18 `portal_otp_codes`. Любые in-memory хранилища (`Map`) ликвидированы.  
> 6. Транзакционная защита от Double-Booking: Запись на прием из любых каналов (веб, Telegram WebApp, виджет) исполняется строго через `executeBookingTransaction` со взаимной иерархической блокировкой `SELECT FOR UPDATE` (Chair -> Doctor -> Patient).  
> 7. Запрет моков и дубликатов: Удалены все псевдо-студии и параллельные файлы (`PublicBookingStudioModal`, `onlineBookingCatalogData`, `PublicOnlineBookingWidget`, сироты `budgetSign/`). Список врачей `DEFAULT_DOCTORS_LIST` в контрактах строго пуст (`[]`) по Мандату 8z.

---

### 🛑 МАНДАТ 8bf: ПАРОДОНТОЛОГИЯ, ЭКСПРЕСС-СКРИНИНГ ВОЗ (PSR), 6-ТОЧЕЧНАЯ ПЕРИО-КАРТА И ПРОФЕССИОНАЛЬНАЯ ГИГИЕНА (PERIODONTOLOGY & HYGIENE SSOT)

> 🦷 ЕДИНЫЙ ЭТАЛОН ПАРОДОНТОЛОГИИ И ГИГИЕНЫ ПОЛОСТИ РТА:  
> Кабинет пародонтологии, экспресс-скрининг PSR по 6 секстантам, детальная перио-карта (6 точек на зуб: DB, B, MB, DL, L, ML) и протоколы гигиены у кресла сведены к единому каноническому эталону.  
> 1. Frontend SSOT:  
>    - Кабинет пародонтологии: `apps/web/src/components/perio/PerioStudioModal.tsx` (вмонтирован через `DirectPerioLauncher.tsx` в `AppShell.tsx`, слушает события `dente:open-perio`, `dente:open-psr`, маршруты `#perio`, `#psr`, `#periodontics`, `?perio=1`).  
>    - Студия профгигиены и индексов: `apps/web/src/components/hygiene/HygieneStudioModal.tsx` и `HygieneIndicesPanel.tsx`.  
>    - Интеграция в ЭМК визита: `apps/web/src/components/visit/emk/EmkPerioSection.tsx`.  
> 2. Backend Fastify SSOT: `apps/api/src/routes/periodontogram/index.ts` и `periodontogramService.ts`. Реальная персистентность в таблице `periodontogram_snapshots` PostgreSQL 18.  
> 3. Пакетные макро-батчи в 1 клик (Мандат 8e / 8ba):  
>    - Врач не кликает 168 точек поштучно. Здоровое состояние выставляется макро-пакетами: «✓ 1-клик: Здоровый пародонт (Норма)», «✓ ВЧ 1–2 мм», «✓ НЧ 1–2 мм», «✓ BOP 0%», «✓ Без налета и камня».  
> 4. Списание расходников со склада (Мандат 8n / 8v):  
>    - Реальное списание через канонический роут `/api/warehouse/soft-overdraft-deduct` с поддержкой мягкого отрицательного остатка (Soft Negative Stock).  
> 5. **Ликвидация 16 файлов-клонов и сирот (`git rm`):**  
>    - Физически удалены все параллельные компоненты-сироты: `PeriodontalDetailedChart.tsx`, `PerioPsrExpressScreening.tsx`, `PerioStandaloneWorkspace.tsx`, `PeriodontogramChart.tsx`, `PerioChartModal.tsx`, `PerioWorkspaceModal.tsx`, `PeriodontalPocketDepthModal.tsx`, микро-шредеры `perioMath*.ts`, `perioPsrEngine.ts`, `periodontalQuickScreening.ts`, а также устаревшие роуты `apps/api/src/routes/perio.ts`, `periodontogramMutations.ts`, `odontogram/periodontalRoutes.ts`.  
> 6. Очистка от коммерческих брендов-контаминантов (Мандат 8x / 8ap):  
>    - Curaprox, Vector, Florida Probe, Coe-Pak, Ribbond, Prolene заменены на чистые клинические категории.  
> 7. 4-State Visual Proof:  
>    - Верифицировано на живом стенде: `01_perio_studio_pc_light_1440x900.png` (86.9 KB), `02_perio_studio_pc_dark_1440x900.png` (86.8 KB), `03_perio_studio_mobile_light_390x844.png` (35.0 KB), `04_perio_studio_mobile_dark_390x844.png` (35.7 KB).

---

### 🛑 МАНДАТ 8bg: CRM ВОРОНКА ОБРАЩЕНИЙ, КАНБАН-ДОСКА ЛИДОВ, МАРКЕТИНГ И СКВОЗНОЙ ROMI (LEADS CRM, CONVERSION FUNNEL & MARKETING ROMI SSOT)

> 📈 ЕДИНЫЙ ЭТАЛОН CRM, ВОРОНКИ ОБРАЩЕНИЙ И СКВОЗНОГО МАРКЕТИНГА (SSOT LEADS & MARKETING):  
> Полная ликвидация потемкинских симуляций и привязка к реальному реляционному контуру PostgreSQL 18.  
> 1. База данных PostgreSQL 18: `crmLeads` и `crmLeadStageHistory` в `apps/api/src/db/schema/communications/messagesSchema.ts`. Хранение сквозной атрибуции в структурированном реляционном JSONB поле `metadata` (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `referrer`).  
> 2. Ликвидация майнинга свободных заметок (Anti-Regex Text-Mining Mandate 8ap): Полностью вырезан нищий regex-парсинг клинических заметок (`lead.notes`) в `apps/api/src/routes/leadsConversionModules/conversionValidator.ts`. Извлечение параметров атрибуции происходит СТРОГО из реляционной структуры `lead.metadata` (JSONB) или канонического `lead.source` через стандартный `URLSearchParams` без обращения к клиническим заметкам пациента.  
> 3. Персистентная Студия Маркетинга (Mandate 8wy Zero-Mocks): В `apps/web/src/components/marketing/MarketingStudioModal.tsx` ликвидированы все потемкинские статические моки. Модалка подключена к живым API-роутам:  
>    - `GET /api/marketing/promos` — загрузка актуальных акций из базы данных;  
>    - `POST /api/marketing/promos` — создание и публикация новых акций с автоматической генерацией промокодов и сохранением в PostgreSQL 18;  
>    - `PATCH /api/marketing/promos/:id/status` — мгновенная смена статуса активности акции.  
> 4. Канбан-доска обращений (Leads Kanban SSOT): `apps/web/src/components/leads/LeadsKanbanView.tsx` (`kanbanView/index.tsx`) и стор `useLeadsStore`. Drag-and-drop обращений шлет реальный `PATCH /api/leads/:id/status` в PostgreSQL 18 с WebSockets-бродкастом.  
> 5. Сквозная конверсия (Lead-to-Patient & Appointment Bridge): Конверсия лида в пациента и создание талона записи через `patientCreationBridge.ts` и `appointmentCreationBridge.ts` передают структурированные метаданные и метки атрибуции непосредственно в административный профиль пациента (`administrativeProfile.acquisitionChannel`).  
> 6. 4-State Visual Proofs: Верифицировано на живом стенде с реальными данными (все файлы > 90 КБ):  
>    - Канбан лидов: `01_leads_kanban_pc_light_1440x900.png` (129 КБ), `02_leads_kanban_pc_dark_1440x900.png` (112 КБ), `03_leads_mobile_feed_light_390x844.png` (149 КБ), `04_leads_mobile_feed_dark_390x844.png` (143 КБ).  
>    - Студия маркетинга и акций: `01_marketing_studio_pc_light_1440x900.png` (122 КБ), `02_marketing_studio_pc_dark_1440x900.png` (122 КБ), `03_marketing_studio_mobile_light_390x844.png` (206 КБ), `04_marketing_studio_mobile_dark_390x844.png` (203 КБ).

---

### 🛑 МАНДАТ 8bj: ПРЕЙСКУРАНТ, КАТАЛОГ УСЛУГ И ЛИКВИДАЦИЯ 65 СИРОТСКИХ ФАЙЛОВ (PRICELIST & SERVICE CATALOG SSOT)

> 💎 ЕДИНЫЙ ЭТАЛОН ПРЕЙСКУРАНТА И КАТАЛОГА УСЛУГ КЛИНИКИ:  
> Прейскурант, номенклатурные позиции, пакеты услуг «Под ключ», расчет маржинальности и экспорт/печать работают строго как единый комплекс на реальном PostgreSQL 18.  
> 1. Канонический Frontend SSOT: `apps/web/src/components/catalog/PricelistStudioModal.tsx`, `PricelistItemDrawer.tsx`, `DirectPricelistLauncher.tsx` и данные `pricelistCatalogData.ts`.  
> 2. Математическое ядро и пресеты: `apps/web/src/components/catalog/pricelist/servicePricelistEngine.ts` и `servicePricelistPresets.ts`.  
> 3. **Физический снос 65 сиротских файлов (`git rm`):**  
>    - Удалены все устаревшие файлы старой модалки `ServicePricelistManagerModal` в `apps/web/src/components/catalog/pricelist/` (включая мертвый CSS `serviceCatalog.css` на 36.7 KB).  
>    - Удален пустой фасад-пустышка `apps/web/src/components/catalog/ServicePriceListStudioModal.tsx`.  
>    - В `apps/web/src/components/catalog/pricelist/` сохранены строго живые модули: `servicePricelistPresets.ts`, `servicePricelistEngine.ts`, `servicePricelist.css`, папки `presets/` и `servicePricelist/`.  
> 4. Ликвидация 400 Bad Request и синхронизация категорий (DEF-PRICE-01):  
>    - Реализован двусторонний маппинг `normalizeCategoryToBackend` и `normalizeCategoryFromBackend` (`orthopedics` <-> `prosthetics`, `diagnostics` <-> `imaging`, `implantology` <-> `surgery`, `pediatric` <-> `therapy`).  
>    - В `apps/web/src/components/settings/pricesTab/useSettingsPricesLogic.ts` фильтрация каталога поддерживает синонимы («Ортопедия» находит и `orthopedics` и `prosthetics`, «Рентген / КТ» находит и `radiology` и `imaging`/`diagnostics`).  
> 5. Динамическая специальность вместо хардкода (DEF-PRICE-04):  
>    - Ликвидирован хардкод `specialty: "therapist"` для 100% услуг. Функция `getSpecialtyForCategory` вычисляет специальность по клинической категории (хирург, ортопед, ортодонт, гигиенист, рентгенолог).  
> 6. Устранение бага нулевой цены (DEF-PRICE-05):  
>    - В `PricelistStudioModal.tsx` нестрогие тернарники заменены на явную проверку типов и конечности чисел (`typeof item.priceRub === "number"`). Бесплатные услуги 0 ₽ остаются 0 ₽ и не мутируют в 3500 ₽.  
> 7. Чистота клинического языка (Мандат 8x / DEF-PRICE-03):  
>    - Функция `getCategoryDisplayLabel` исключает утечку английских энумов в UI («Ортопедия», «Диагностика», «Консультация»).  
>    - Запрещены номера приказов («804н») в заголовках и кнопках для пользователя — строго «Прейскурант услуг клиники».  
> 8. Тестовая верификация: 20/20 PASS в `pricelistStudioSSOT.test.tsx`, 12/12 PASS в `statutoryCatalogCache.test.ts`, 38/38 PASS в `servicePricelist.test.ts`, 23/23 PASS в `pricelist.test.ts`, 8/8 PASS в `pricelistCatalogInquisition.test.ts`. Машинные гейты `encoding`, `buttons`, `react-hooks`, `stub-overrides`, `dynamic-imports` и `css-tokens` Exit Code 0.

---

### 🛑 МАНДАТ 8bo/8bq: CORE INFRASTRUCTURE, ROUTE FACTORIES, AEAD VAULT & UNIFIED OUTBOX SSOT

> 🛡️ **ИНФРАСТРУКТУРНЫЙ КОНТУР:**
> 1. **Fastify Route Factories & Auth Perimeter:** Маршруты `workspaceProfileRoutes`, `analytics/{rebookingRoutes,cohortRoutes,curatorRoutes,dashboardRoutes}`, `reports/revenueAndDebtReportsRoutes`, `egisz/outboxRoutes`, `settings/backupRoutes`, `clinicWorkflows`, `tasks`, `sync`, и `lanNetwork` переведены на типизированные фабрики (`defineTenantQuery` `READ ONLY`, `defineTenantMutation` `READ WRITE`, `defineStreamRoute` с явным `permission`, `definePublicRoute` только для открытого LAN discovery/verify). В `settingsGuards.ts` (`requireSettingsMutationAccess`, `requireSettingsSensitiveReadAccess`) заблокирован доступ по голому `clinicToken` без `staffToken` / `verifyActiveStaffSession` (кроме явного админ-секрета).
> 2. **AEAD Backup Vault (`AES-256-GCM` + `AuthTag`):** В `apps/api/src/services/backup/{backupCryptoUtils.ts,pgDumpClusterBackup.ts}` и `electron/src/autoBackupVaultRunner.cjs` кластерное и локальное резервное копирование переведены на AEAD `aes-256-gcm` (12-байтный IV + заголовок `DENTECL2`/`DENTEVL2` + 16-байтный `AuthTag`); `autoBackupVaultRunner` ходит на `/api/settings/backup/create`, не содержит хардкода пароля `"dental"` и падает fail-closed без `CLINIC_ENCRYPTION_KEY`. В `electron/src/embeddedServerSupervisor.cjs` и `apps/api/package.json` (`start`) установлен лимит кучи `--max-old-space-size=1536`.
> 3. **Bounded Memory & Async PDF:** In-memory кэши/лимитеры (`kioskRateLimiter`, `taskPlanTools`, `publicAppointmentActions`, `smsVerificationAndSpamGate`) переведены на `BoundedTtlMap`; `pdfParser.ts` использует неблокирующую асинхронную декомпрессию `zlib.inflate`/`inflateRaw`.
> 4. **Unified Outbox (`dente_clinic_outbox_v1`) & 3-Shell Shift Routing:** Единая клиентская IndexedDB `dente_clinic_outbox_v1` (с безопасной однократной миграцией из `dente-crm-offline-outbox`) объединяет все офлайн-очереди и телеметрию персонала (`staff_events`); `DirectShiftLauncher` убран из `AppShell.tsx` / `administrativeLaunchersRegistry.tsx` в пользу единого `WorkspaceStudioOverlayHost` + `routeResolver.ts`; `(pointer: coarse)` ограничен экранами `< 1024px`.

### 4.1. Актуальные дополнения SSOT (`2026-12-27`, `HEAD = d6b246a825`)

- **Навигация и `DemoModeBanner`:** `executeDemoBannerExit`/`Register`/cross-tab `storage` listener + `< xl` `DenteSelect` (`100d279b85`); `SettingsWorkspaceShell` (`c80306fcca`, `ACCEPT 9.6/10`: `overflow-clip` sticky fix в `mobile-settings.css`, `xl:col-span-2` антиспам-селекты, 0 вложенных рамок); `isLabOrderCompletedOrReadyStatus` и `PatientCabinetSomatic*` (`d6b246a825`).
- **Голос и `ChairsideCopilotHUD`:** `dictationTabLock.ts` (`05d1bbbbe0`, `ACCEPT 9/10`, single-owner микрофон по `localStorage` lease `15s`/`5s` + `BroadcastChannel`, HUD TTS parity, `Mic-Lock`/`Barge-In`, `ChairsideIntercomBar` split fix, `0` локальных движков).
- **Одонтограмма `raster3d`:** 32/32 постоянных зуба в Dark Mode без CSS filter (R2 `REVISE 7.3/10` → R3 `a7fb268e` по Q3 `21–28` vs `31–38` и размеру FDI-бейджей).
- **Известные крупные файлы (`CRITIQUE.md` батчи 2/12):** радиологическая математика (`cbctVolumeCompare.ts` `3283L` Oraxis MIT, `cephContourAutoAlign.ts` `3029L`, `cbctTmjCondyleMath.ts` `2221L`, `cbctToothAxisSegmentation.ts` `1793L`, `cbctTrgProjection.ts` `1657L`, `ridgeViterbiArchSolver.ts` `1529L`), API-клиенты (`cashboxApi.ts` `1364L`, `patientsApi.ts` `1343L`, `imagingApi.ts` `1269L`, `scheduleApi.ts` `1152L`), `acquiringGatewayService.ts` (`1860L`), `DenteRechartsImpl.tsx` (`1291L`).
