# 🗺️ Frontend Views & UI Interaction Map (DENTE CRM)


<!-- DOCS_DRIFT_METRICS: measured_at=2026-12-30 app_views=16 primary_views=15 broken_paths=0 -->
> **Срез `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B211`, `B214`, `B217`, `B203`, `B221`, `B224` ✅):** **`1824a20daf` (`B211`):** подключён Privacy Shield CSS (`chairside-ergonomics.css`, индикатор топбара + `cyber_xray`); **`3ad5356a25` (`B214`):** **2FP удалён `DicomImportHeader.tsx`**, `var(--ok-bg,)` TSX `0/0`; **`3c59e743d5` (`B221`):** `var(--info-bg,)` `0/0`; **`7e1590c177` (`B224`):** `imagingPrintTemplate`/`ScanHistoryRow`/`DicomViewerModal` (`0` local-TZ); **`8c37f53799` (`B217`) + `7634674918` (`B203`):** `/decomposer` `cbctTools3DActions.ts` (`1614L → 97L`) и `useCbctStudioController.tsx` (`1086L → 337L`). **Открыто / `WT`:** `UrgentScheduleRequestsWidget.tsx:143` `--bad-border` (`WT` `B228` → `0`), `calm-teal` (`3` CSS в `HEAD`, `WT` `B231` → `0`), `--mkt-badge-*` (`marketingThemeTokens.css:32-37`).
> *Предыдущий срез `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B189` + `B205` + `B208` ✅):* **`1764d1b833` (`B189`, `10/10 mut`, `8/8 ×2`):** `FreedSlotsPanel` и `ScheduleClipboardPanel` смонтированы в `ScheduleOptionsMenu.tsx` (`[X]`/`Esc`/`AbortController`); **`6cba656f25` (`B208`) + `a48df13491` (`B205`):** CSS semantic `fg/ok` fallbacks `0/0`, `fastPrintPart*` `0/0`; **открыто (`B211`):** сломан провод `chairside-ergonomics.css` (Privacy Shield + `.patient-balance-value` ↔ `mobile-patient-balance-value`), `cyber-xray`, `._ccm-warn`.
> *Предыдущий срез `2026-12-30` (`HEAD = d3ecc3352a`, `DocsSync-Wave20` — `B175` + `B177` + `B180` + `B187` + `B190` ✅):* **`d3ecc3352a` (`B190`):** `LeadMobileSheetContactCard.tsx:71` `#25D366 → #15803d / #166534`, `GlobalToast.tsx` без inline `style=`; **`a300145a47` (`B187`):** `CommunicationsConversationsList.tsx:51,134` (`pCTA 2 → 1`); **`db5b0e18ae` (`B180`):** `RadiologyPatientResultsList.tsx:55` (`isToday` TZ); **`f8405ae013` (`B175`):** `DayConfirmationsPanel` возвращена в `ScheduleOptionsMenu.tsx:455-466` (`+[X]` и `Escape`); **`f58e6f3176` (`B177`):** из `SterilizationBatchCycleModal.tsx` удалено `59L` мёртвого печатного кода (печать остаётся в тулбаре `SanPinSterilizationJournal`). *В работе `B189`:* `onToggleFreedSlots`/`onToggleClipboard`.
> *Предыдущий срез `2026-12-27 (Wave 3, HEAD = a9b0f39be8)`:* **`3592eedcd2`** (`topbar-i18n-rtl` R3 `ACCEPT 9.8/10`, тема `7` локалей, `ru_390` `Оплата (4)`/`Медкарта`, `.dente-rtl-mirror-icon`), **`00f41f7d16`** (`wire-bank-pnl` R2 `ACCEPT 9.7/10`, `BankStatementsModalContent` + `PnlExpensesJournalSection`, `-7 ZERO_UI`, `multi 230→228`), **`a9b0f39be8`** (`max-[768px] 8→0`, `copy-slop 28→3`). **2FP CSS (`Slot #6`):** `components/documents/documents.css` и `components/Header.css` без импортов (`FILES_TO_GIT_RM`, note: `ClinicControlPillView.tsx` ссылается на `dnt-pill-*`); `CephalometricAnalysisModal.css` **живой** (динамический `import()` в `CephalometricAnalysisModalUI.tsx:29`).

> 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Портал Документации (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
> Канонический статус: Этот документ является исчерпывающим реестром всех представлений, экранов, шторок, модальных окон и студий веб-клиента DENTE (`apps/web/src/`). Он служит обязательной архитектурной картой для разработчиков и субагентов при разработке интерфейса, предотвращая дублирование компонентов, появление «слепых зон» и нарушение 3-уровневой структуры.
>
> Связанные документы:
> - [INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) — Главный реестр документации.
> - [AGENTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md) — Конституция, мандаты 1..8e, презумпция брака.
> - [UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md) — 3-уровневая архитектура, токены, Apple HIG.
> - [CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md) — Движок клинических правил и валидаторы приёма.
> - [BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md) — Касса 54-ФЗ, эквайринг, семейный кошелек.
> - [DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md) — Бланки, ИДС, УКЭП, ЕГИСЗ РЭМД.
> - [API_ROUTES_DEEP_MAP.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/API_ROUTES_DEEP_MAP.md) — Карта всех API-маршрутов бэкенда.

---

## 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: СОЛО-ВРАЧ И НЕБОЛЬШАЯ КЛИНИКА (1–3 КРЕСЛА, МАНДАТ 8n)

> 🎯 ДО БОЛЬШИХ СЕТЕВЫХ КЛИНИК НАМ ЕЩЁ РАСТИ И РАСТИ!
> 
> Наш главный пользователь прямо сейчас — соло-врач на аренде кресла (ИП, самозанятый) и небольшая клиника на 1–3 кресла.
> 1. Все **16 представлений `AppView`** (`15 PrimaryWorkspaceView`) и шторки проектируются так, чтобы соло-врач мог моментально оформить визит, принять оплату по 54-ФЗ без ввода ИНН физлица, распечатать чистые бланки медкарты приёма и списать расходники без ассистента и лишнего штата.
> 2. Сетевые модули (многофилиальный выбор, тяжелые корпоративные аудиты) закладываются по закону отсутствия тупиков (Zero Dead-Ends), но никогда не создают визуального шума для соло-врача.

---

## 🧭 ОБЩИЙ РЕЕСТР ПРЕДСТАВЛЕНИЙ (APP VIEWS REGISTRY)

Корневой роутер DENTE ([`packages/shared/src/navigation/workspaceRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/navigation/workspaceRoutes.ts), [`apps/web/src/router/routeResolver.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/router/routeResolver.ts), [`apps/web/src/App.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/App.tsx)) работает в едином персистентном каркасе (`ClinicWorkspaceShell` + наложенные студии глубины `depth = 1` через [`WorkspaceStudioOverlayHost.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/WorkspaceStudioOverlayHost.tsx), [`ModalOrchestrator.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/app/ModalOrchestrator.tsx) и шину [`clinicEventBus.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/clinicEventBus.ts); прежние `Direct*Launcher`-обёртки выведены в пользу оркестратора), предзагружает основные представления через `workspacePreload.ts` и изолирует публичный/вспомогательные контуры в `TopLevelSurfaceRouters.tsx`:

| Идентификатор | Хеш роута | Название раздела | Основная роль | Корневой компонент |
|---|---|---|---|---|
| `shift` | `#shift` | Смена / Кокпит приёма | Врач / Ассистент | [`ShiftView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ShiftView.tsx) |
| `schedule` | `#schedule` | Расписание приёмов | Регистратор / Врач | [`ScheduleView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ScheduleView.tsx) |
| `patients` | `#patients` | Картотека пациентов | Регистратор / Куратор | [`PatientsView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx) |
| `imaging` | `#imaging` | Рентген и КЛКТ 3D | Врач / Рентгенолог | [`ImagingView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ImagingView.tsx) |
| `visit` | `#visit` | Приём врача и ЭМК 043/у | Врач-стоматолог | [`VisitView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx) |
| `documents` | `#documents` | Документооборот и акты | Юрист / Регистратор | [`DocumentsView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/DocumentsView.tsx) |
| `finance` | `#finance` | Касса 54-ФЗ и финансы | Кассир / Управляющий | [`views/financeView/index.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/views/financeView/index.tsx) |
| `analytics` | `#analytics` | Аналитика и отчёты | Главврач / Владелец | [`pages/analyticsDashboard/AnalyticsDashboardView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDashboard/AnalyticsDashboardView.tsx) |
| `communications` | `#communications` | Омниканальный чат | Администратор / Колл-центр | [`CommunicationsView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/CommunicationsView.tsx) |
| `inventory` | `#inventory` | Склад и СанПиН (`PrimaryWorkspaceView: warehouse`) | Медсестра / Завхоз | [`components/InventoryView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/InventoryView.tsx) |
| `scanner` | `#scanner` | Стерилизация (журналы очистки, автоклава, отходов; `ROT-028` ✅ `warehouse/sterilization`) | Медсестра ЦСО / Регистратор | [`ScannerView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ScannerView.tsx) ([`routeUtils.ts:49`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/utils/routeUtils.ts#L49)) |
| `leads` | `#leads` | Воронка обращений CRM | Маркетолог / Куратор | [`components/leads/LeadsKanbanView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/leads/LeadsKanbanView.tsx) |
| `settings` | `#settings` | Настройки и справочники | Системный администратор | [`SettingsView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/SettingsView.tsx) |
| `marketing` | `#marketing` | Маркетинг и лояльность (`ROT-028` ✅ `#marketing` → `MarketingView`, аналитика → `#analytics/marketing`) | Маркетолог | [`MarketingView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/MarketingView.tsx) |
| `pipeline` (`treatment_plans`) | `#treatment-plans` | Планы лечения и воронка координатора (`AppView: pipeline`) | Врач / Куратор | [`pages/coordinator/TreatmentPipeline.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/coordinator/TreatmentPipeline.tsx) ([`ManagementViewRouter.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/viewRouterModules/ManagementViewRouter.tsx)) |
| `lab` | `#lab` | Зуботехническая лаборатория (`AppView: lab`) | Врач-ортопед / ЗТЛ | [`pages/LabOrdersPage.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/LabOrdersPage.tsx) ([`ManagementViewRouter.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/appLayout/viewRouterModules/ManagementViewRouter.tsx)) |
| `pricelist` *(PrimaryWorkspaceView)* | `#pricelist` | Прейскурант услуг (`PrimaryWorkspaceView: pricelist` → раздел цен настроек / студия прайса) | Администратор | [`components/catalog/PricelistStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/catalog/PricelistStudioModal.tsx) + [`routeResolver.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/router/routeResolver.ts) |
| *portal* | *(public_portal / aux_display)* | Портал саморегистрации, кабинет пациента и публичная запись | Пациент | [`components/portal/selfCheckin/MobileSelfCheckinModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/MobileSelfCheckinModal.tsx), [`components/portal/patientCabinet/PatientCabinetModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/PatientCabinetModal.tsx), [`pages/PublicBookingPage.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/PublicBookingPage.tsx) |

> **Сверка `2026-12-20` (живой код + машинный гейт `docsDriftAndMasterCardsGate.test.ts`):** в коде ровно **16 `AppView`** ([`apps/web/src/utils/routeUtils.ts:11-30`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/utils/routeUtils.ts#L11-L30): `shift`, `schedule`, `patients`, `pipeline`, `imaging`, `visit`, `documents`, `finance`, `analytics`, `communications`, `inventory`, `lab`, `scanner`, `leads`, `settings`, `marketing`) и **15 `PrimaryWorkspaceView`** ([`packages/shared/src/navigation/workspaceRoutes.ts:8-23`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/navigation/workspaceRoutes.ts#L8-L23)); маршрутизация разведена по 4 роутерам (`ClinicalViewRouter`, `AdministrativeViewRouter`, `ManagementViewRouter`, `BusinessOperationsViewRouter`); все `apps/web/src/**` пути в этом файле сверены через `fs.existsSync` (`0` битых ссылок).

---

## 1. РАСПИСАНИЕ ПРИЁМОВ (`#schedule`)

### Назначение и оператор
Центральный пульт управления потоком пациентов клиники. Оператор: администратор рецепции, координатор смены, врач (для оперативного контроля своего кресла).

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Доминантная временная сетка расписания по креслам и врачам ([`ScheduleGrid.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/ScheduleGrid.tsx)).
  - Карточки визитов ([`AppointmentCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/AppointmentCard.tsx)) с лаконичным отображением: ФИО, длительность, цветной статус явки.
  - Быстрый статус кресла (свободно / занято / пациент у кресла) и цветовой маркер экстренных визитов (🔴 острая боль).
- 🟡 Tier 2 (Warm Context / 1 клик / Hover HUD):
  - macOS Hover HUD (150ms): Всплывающая карточка поверх слота без сдвига верстки (телефон, подтверждение звонка, задолженность, комментарий, аллергии).
  - QuickBookingDrawer ([`QuickBookingDrawer.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/QuickBookingDrawer.tsx)): Выкатная шторка быстрой записи на 420px. Ввод номера телефона, поиск пациента, выбор услуги за 2 клика.
  - DayConfirmationsPanel ([`DayConfirmationsPanel.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/DayConfirmationsPanel.tsx)): Выкатной список утреннего обзвона и подтверждений через WhatsApp/SMS.
  - WaitlistDrawer ([`WaitlistDrawer.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/waitlist/WaitlistDrawer.tsx)): Лист ожидания освободившихся окон.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - DoctorCalendarSyncModal ([`DoctorCalendarSyncModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/DoctorCalendarSyncModal.tsx)): Настройка синхронизации с внешними календарями Google/Яндекс по iCal/CalDAV.
  - SlotConflictModal ([`SlotConflictModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/SlotConflictModal.tsx)): Разрешение сложных коллизий при одновременном бронировании кресел.
  - DoctorShiftRosterModal ([`DoctorShiftRosterModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/schedule/roster/DoctorShiftRosterModal.tsx)): Управление графиком сменности врачей и ассистентов.

### Защита от палок в колёса (Mandate 8e)
- Запись без ассистента: Разрешено создание записи без привязки ассистента — поле ассистента строго опционально.
- Быстрый перенос Drag-and-Drop: Перенос записи между креслами в 1 движение без обязательного заполнения опросников.
- Тихая телефония для врача: На экранах врачей входящие звонки не выводят блокирующих модалок.

---

## 2. ПРИЁМ ВРАЧА И КАРТА 043/у (`#visit`)

### Назначение и оператор
Основное рабочее место врача-стоматолога в кабинете. Максимальная стерильность интерфейса, визуальная тишина, голосовой ввод протокола, фиксация физиологической нормы.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Полноэкранный дневник визита ([`VisitView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/VisitView.tsx)) с таймером приёма ([`VisitTimer.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/visit/VisitTimer.tsx)).
  - Вкладка ЭМК и Диктовка ([`VisitEmkTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/visit/VisitEmkTab.tsx)): Голосовая диктовка через микрофон ([`SmartMicrophoneButton.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/SmartMicrophoneButton.tsx)), быстрые шаблоны жалоб и статуса.
  - Кнопка «Соматически здоров / Норма» (1 клик заполняет все стандартные поля нормы).
  - Красные флаги противопоказаний и лекарственных аллергий — всегда на виду в верхней панели.
- 🟡 Tier 2 (Warm Context / 1 клик / Аккордеоны):
  - ClinicalProtocolsCatalogModal ([`ClinicalProtocolsCatalogModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/visit/clinicalCatalog/ClinicalProtocolsCatalogModal.tsx)): Всплывающий выбор клинических протоколов и шаблонов приёма по МКБ-10.
  - Фиксация анестезии у кресла и журнал анестезии: [`ToothDrawerAnesthesiaAccordion.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/diagnostics/toothDrawer/ToothDrawerAnesthesiaAccordion.tsx), [`AnesthesiaConsentLogForm.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/documents/forms/AnesthesiaConsentLogForm.tsx) *(прежний каталог `components/anesthesia/` удалён по Мандату `8y`)*.
  - ClinicalRulePanel ([`ClinicalRulePanel.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ClinicalRulePanel.tsx)): Предупреждения движка клинических правил (несовместимость материалов, пропущенные обязательные снимки).
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - EgiszRemdHubModal ([`EgiszRemdHubModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/egisz/EgiszRemdHubModal.tsx)): Формирование медицинского документа CDA R3 и подписание личной УКЭП врача через плагин КриптоПро.
  - PrescriptionModal & PrescriptionPrintSheet ([`PrescriptionModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/prescriptions/PrescriptionModal.tsx), [`PrescriptionPrintSheet.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/prescriptions/PrescriptionPrintSheet.tsx)): Генерация и печать рецептурных бланков.

### Защита от палок в колёса (Mandate 8e)
- Никаких disabled кнопок: Кнопка «Завершить приём» активна всегда. Недопустимо блокировать завершение визита из-за незаполненной температуры или пульса.
- Печать в 1 клик: Карта 043/у печатается в любой момент (незакрытый визит печатается со штампом «ЧЕРНОВИК»).
- Автосохранение (Debounced Autosave): Каждое нажатие клавиши сохраняется в локальном хранилище. Смена вкладки не уничтожает текст протокола.

---

## 3. ЗУБНАЯ ФОРМУЛА И ОДОНТОГРАММА (`#visit -> odontogram`)

### Назначение и оператор
Интерактивная графическая карта челюсти взрослого и ребёнка (FDI 11–48 / 51–85). Оператор: врач-стоматолог, гигиенист, ортодонт, хирург.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Доминантная интерактивная векторная и 3D-гибрид формула ([`ToothChart.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/ToothChart.tsx), [`WheelerToothArch.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/WheelerToothArch.tsx)).
  - Компактный тулбар высотой 32–36px ([`OdontogramToolbar.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/OdontogramToolbar.tsx)) с палитрой быстрых состояний: Кариес, Пульпит, Пломба, Коронка, Удален, Имплант.
  - Быстрая смена состояния зуба без модальных окон.
  - Живой расчет стоимости лечения в правом нижнем углу ([`OdontogramLiveInvoice.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/OdontogramLiveInvoice.tsx)).
- 🟡 Tier 2 (Warm Context / 1 клик / Радиальное меню):
  - ToothRadialMenu ([`ToothRadialMenu.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/ToothRadialMenu.tsx)): Радиальное контекстное меню вокруг зуба с тач-таргетами $\ge 44\times 44\text{px}$ для работы в перчатках.
  - ToothHistoryChronicle ([`ToothHistoryChronicle.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/ToothHistoryChronicle.tsx)): Хронологическая лента истории вмешательств по конкретному зубу.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - PerioStudioModal ([`PerioStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/perio/PerioStudioModal.tsx)): Полноэкранная периодонтограмма (глубина карманов в 6 точках, кровоточивость BOP, подвижность, рецессия).
  - PediatricMixedDentitionModal ([`PediatricMixedDentitionModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/PediatricMixedDentitionModal.tsx)): Кабинет смешанного прикуса (молочные зубы, резорбция корней, кариограмма).
  - EndodonticStudioModal ([`EndodonticStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/endo/EndodonticStudioModal.tsx)): Полная эндодонтическая студия (длины каналов по апекслокатору, мастер-файлы, протокол обтурации).

### Защита от палок в колёса (Mandate 8e)
- Анатомическая точность: Пульпа физиологически красная (`#ef4444`), каналы резцов и клыков непрерывны до верхушки апекса.
- Запрет на перезапись роботом: ИИ-визиограф предлагает находки в виде чек-листа, но не перезаписывает статус зуба без явного подтверждения врача.

---

## 4. ПЛАНЫ ЛЕЧЕНИЯ И СМЕТЫ (`#treatment-plans` / `TreatmentPlanStudioModal`)

### Назначение и оператор
Формирование комплексных планов лечения, сравнение альтернатив (Эконом / Оптимум / Премиум), презентация пациенту у кресла и подписание.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Воронка планов лечения координатора ([`TreatmentPipeline.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/coordinator/TreatmentPipeline.tsx)) и студия плана ([`TreatmentPlanStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/TreatmentPlanStudioModal.tsx)).
  - Поэтапная дорожная карта визитов и тарифов ([`StudioTiersAndStagesTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/studioTabs/StudioTiersAndStagesTab.tsx)) с расчетом 13% налогового вычета НДФЛ на лету.
- 🟡 Tier 2 (Warm Context / 1 клик / Сегментный контроль):
  - Сравнение вариантов `[ Базовый | ★ Оптимальный | Премиум ]` внутри [`StudioTiersAndStagesTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/studioTabs/StudioTiersAndStagesTab.tsx) на нативном Segmented Control для мобильных и планшетов.
  - StudioClinicalBundlesTab ([`StudioClinicalBundlesTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/studioTabs/StudioClinicalBundlesTab.tsx)): Пакетное добавление услуг по клиническим комплексам (например, «Имплантация под ключ»).
  - StudioCuratorAssignmentTab ([`StudioCuratorAssignmentTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/studioTabs/StudioCuratorAssignmentTab.tsx)): Назначение ответственного куратора плана.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - Печатная форма A4 для презентации пациенту ([`TreatmentPlanSheet.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/documents/professionalA4/TreatmentPlanSheet.tsx)): чистый вид без служебных себестоимостей и микро-расходников.
  - TreatmentPlanSignatureModal ([`TreatmentPlanSignatureModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/TreatmentPlanSignatureModal.tsx)): Графическое подписание плана стилусом или на планшете с генерацией юридического договора.
  - StudioInstallmentTab ([`StudioInstallmentTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/studioTabs/StudioInstallmentTab.tsx)): График траншевых платежей и внутренней беспроцентной рассрочки клиники.

### Защита от палок в колёса (Mandate 8e)
- План старше 30 дней не блокирует лечение: Истечение срока действия предварительной сметы не запрещает оказание услуг или создание нарядов зуботехнической лаборатории.
- Скрытие микро-расходников: Пациенту не показываются салфетки, валики и перчатки — в смете отображаются только понятные законченные клинические этапы.

---

## 5. КАРТОТЕКА ПАЦИЕНТОВ (`#patients`)

### Назначение и оператор
Управление базой пациентов, электронными медицинскими картами, семейными связями и историей посещений.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Быстрый реестр пациентов ([`PatientsView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/PatientsView.tsx)) с поиском по ФИО, телефону и номеру карты.
  - Вкладка обзора пациента ([`PatientOverviewTab.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientOverviewTab.tsx)): ключевая информация, баланс, алерты, статус куратора.
  - Цветовой бейдж риска неявки ([`PatientNoShowRisk.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientNoShowRisk.tsx)).
- 🟡 Tier 2 (Warm Context / 1 клик / Виджеты):
  - PatientFamilyAndInsuranceWidget ([`PatientFamilyAndInsuranceWidget.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientFamilyAndInsuranceWidget.tsx)): Просмотр членов семьи, полисов ДМС и распределение средств семейного кошелька.
  - PatientCommunicationTimelineWidget ([`PatientCommunicationTimelineWidget.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientCommunicationTimelineWidget.tsx)): Единая хронологическая лента звонков, SMS, сообщений WhatsApp и посещений.
  - PatientWhatsappSendPanel ([`PatientWhatsappSendPanel.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientWhatsappSendPanel.tsx)): Быстрая отправка напоминания или плана в мессенджер.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - PatientCreationModal ([`PatientCreationModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientCreationModal.tsx)): Форма первичной регистрации с автопроверкой дубликатов по номеру телефона и СНИЛС.
  - PatientCardModal ([`PatientCardModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/PatientCardModal.tsx)): Полная карточка пациента с историей визитов, балансом, документами и маршрутизацией между филиалами.

### Защита от палок в колёса (Mandate 8e)
- Создание пациента без бюрократии: Достаточно ввести ФИО и телефон — паспортные данные и СНИЛС могут быть дополнены позже при подписании договора.
- Печать договора до приёма: Регистратор может распечатать бланк с пустыми строками для подписи без 403-ошибок.

---

## 6. КАССА 54-ФЗ И ФИНАНСЫ (`#finance`)

### Назначение и оператор
Приём платежей, фискализация чеков по 54-ФЗ (ФФД 1.2), эквайринг, закрытие смен (Z-отчёт), расчёт заработной платы врачей.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Общий финансовый дашборд ([`views/financeView/index.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/views/financeView/index.tsx)).
  - Секция статуса кассовой смены ([`CashRegisterShiftSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/cashbox/studioModules/CashRegisterShiftSection.tsx)): выручка за день, баланс наличности, статус фискального накопителя.
  - Мгновенная кнопка «Оплатить приём» с автоматическим переносом суммы из закрытого визита.
- 🟡 Tier 2 (Warm Context / 1 клик / Кассовые шторки):
  - CashRegisterStudioModal ([`CashRegisterStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/cashbox/CashRegisterStudioModal.tsx), [`CashRegisterCheckoutSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/cashbox/studioModules/CashRegisterCheckoutSection.tsx)): Единая кассовая студия (комбинированная оплата: нал + карта + СБП + аванс + эквайринг).
  - FamilyWalletModal ([`FamilyWalletModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/patients/family/FamilyWalletModal.tsx)): Списание с семейного баланса с защитой от двойного списания (`Idempotency-Key`).
  - BankInstallmentQrModal ([`BankInstallmentQrModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/payments/BankInstallmentQrModal.tsx)): Банковская рассрочка и QR-эквайринг.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - CashReceiptPrintModal ([`CashReceiptPrintModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/CashReceiptPrintModal.tsx)): Печать и просмотр кассовых чеков, коррекция, возврат прихода, отправка электронного чека в ОФД.
  - CashShiftClosingModal ([`CashShiftClosingModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/shift/CashShiftClosingModal.tsx)): Закрытие кассовой смены с печатью Z-отчёта и сверкой итогов эквайринга (SSOT).
  - FinanceTaxDeductionCard ([`FinanceTaxDeductionCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/FinanceTaxDeductionCard.tsx)): Формирование официальной справки об оплате медицинских услуг для налогового вычета (форма ФНС КНД 1151156, код услуги 1 или 2).
  - DoctorPayrollStudioModal ([`DoctorPayrollStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/payroll/DoctorPayrollStudioModal.tsx)): Расчёт сдельной зарплаты врачей (IDENT-модель: `salary_price_kopecks`, 3 модели скидок, аренда кресла, перенос долга).
  - Billing1CExportModal ([`Billing1CExportModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/Billing1CExportModal.tsx)): Выгрузка проводок в 1С:Бухгалтерия через стандарт CommerceML / EnterpriseData.

### Защита от палок в колёса (Mandate 8e)
- Запрет требования ИНН с физлиц: По закону 54-ФЗ ИНН обязателен только юрлицам. Касса никогда не требует ИНН у обычных пациентов.
- Комбинированная оплата в 1 клик: Касса свободно делит сумму чека на части (нал, карта, бонусы, аванс) без ошибок округления.

---

## 7. СКЛАД И НОМЕНКЛАТУРА МАТЕРИАЛОВ (`#inventory`)

### Назначение и оператор
Учёт медикаментов, имплантов, расходных материалов, техкарты (BOM) процедур, маркировка Честный Знак (МДЛП). Операторы: старшая медсестра, ассистенты, завхоз.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Складской дашборд ([`InventoryView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/InventoryView.tsx)).
  - Таблица остатков по кабинетам с цветовой индикацией критического минимума (🔴 кончается).
  - Быстрое списание расходников по штрихкоду сканером.
- 🟡 Tier 2 (Warm Context / 1 клик / Складские шторки):
  - ConsumablesBatchWriteoffModal ([`ConsumablesBatchWriteoffModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/ConsumablesBatchWriteoffModal.tsx)): Пакетное списание материалов по техкарте выполненной услуги.
  - Печатная форма акта утилизации ([`printDisposalAct.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/writeoff/printForms/printDisposalAct.ts)) и сканирование маркировки ([`MdlpScanningModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/mdlp/MdlpScanningModal.tsx)): пакетное списание препаратов и оформление акта утилизации медотходов.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - WarehouseInventoryAuditModal ([`WarehouseInventoryAuditModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/WarehouseInventoryAuditModal.tsx)): Проведение инвентаризации с фиксацией излишков и недостач.
  - MaterialBomsSettingsPanel ([`MaterialBomsSettingsPanel.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/inventory/MaterialBomsSettingsPanel.tsx)): Конструктор технологических карт (Bill of Materials) на стоматологические услуги.

### Защита от палок в колёса (Mandate 8e)
- Списание ресурсов в 1 клик: Никаких комиссий из 3 человек для списания использованных препаратов и расходников.
- Мягкий овердрафт: Задержка проведения приходной накладной не блокирует операцию — система выдаёт мягкое предупреждение и фиксирует временный минус в партии.

---

## 8. СТЕРИЛИЗАЦИЯ И САНПИН (`#inventory -> sterilization`)

### Назначение и оператор
Журналы стерилизации, контроль качества ПСО, учет дезинфекции и утилизации медотходов. Оператор: тихий бэк-офис клиники (медсестра ЦСО / автопилот).

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Дефолтный стерильный лоток по регламенту клиники (Мандат 8v: инструменты стерильны по умолчанию, 0 задержек на приёме).
- 🟡 Tier 2 (Warm Context / 1 клик / Карточка цикла):
  - SterilizationBatchCycleModal ([`SterilizationBatchCycleModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/SterilizationBatchCycleModal.tsx)): Пакетный запуск цикла автоклавирования с выбором режима ($134^\circ\text{C}$ / $121^\circ\text{C}$) и фиксацией химических индикаторов.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - SanPinSterilizationJournal ([`SanPinSterilizationJournal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/SanPinSterilizationJournal.tsx), [`RetroactiveSanpinBatchModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/RetroactiveSanpinBatchModal.tsx)): Электронный журнал автоклавирования и пакетное заполнение журналов смены.
  - Печать и экспорт журналов стерилизации ([`sanpinConsolidatedExportHelpers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/sanpinConsolidatedExportHelpers.ts), [`AutoclavePrintHelpers.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/sanpin/AutoclavePrintHelpers.ts)): пакетная выгрузка журналов и отчётов по циклам.

---

## 9. РЕНТГЕН, ВИЗИОГРАФ И КЛКТ 3D MPR (`#imaging`)

### Назначение и оператор
Просмотр прицельных снимков RVG, панорамных ОПТГ и объемных трехмерных томографий КЛКТ (DICOM). Оператор: врач-стоматолог, рентгенолаборант, хирург-имплантолог.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Быстрая галерея снимков пациента ([`ImagingView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/ImagingView.tsx), [`RadiologyStudiesArchive.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/archive/RadiologyStudiesArchive.tsx)).
  - Дропзона и менеджер импорта медицинских DICOM-файлов ([`DicomImportManagerModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/DicomImportManagerModal.tsx), [`DicomViewerModalDropzone.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/imaging/dicomViewerModal/DicomViewerModalDropzone.tsx)).
  - Панель фильтров RVG ([`RvgFiltersToolbar.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/RvgFiltersToolbar.tsx)): инверсия, резкость, контрастность, зум.
- 🟡 Tier 2 (Warm Context / 1 клик / Экспресс-окна):
  - DirectRvgCaptureModal ([`DirectRvgCaptureModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/DirectRvgCaptureModal.tsx)): Прямой захват кадра с USB-визиографа (TWAIN/DirectShow).
  - HotFolderIntakeModal ([`HotFolderIntakeModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/HotFolderIntakeModal.tsx)): Автоматический захват входящих снимков из сетевой папки томографа.
- 🔵 Tier 3 (Cold Backoffice / Специализированная 3D Студия):
  - CbctMprImplantStudioModal ([`CbctMprImplantStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/CbctMprImplantStudioModal.tsx)): Полноэкранная станция мультипланарной реконструкции (аксиальный, сагиттальный, корональный срезы, панорамный реформат, трассировка нижнечелюстного нерва, измерение плотности кости в единицах Хаунсфилда по Мишу).
  - ImplantCrossSectionGrid ([`ImplantCrossSectionGrid.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/mpr/workspaces/implant/ImplantCrossSectionGrid.tsx)): Виртуальное позиционирование имплантатов с проверкой зон безопасности (2мм до канала нерва).

### Защита от палок в колёса (Mandate 8e)
- Снимок визиографа открывается мгновенно (<50ms): Никаких задержек и подвисаний. ИИ-анализ запускается строго по отдельной кнопке по желанию врача.
- Запрет слепящих рамок в Dark Mode: В тёмной теме интерфейс выполнен в глубоком тоне `slate-950` без ярких белых элементов, слепящих глаза врача в затемнённом кабинете.

---

## 10. ДОКУМЕНТООБОРОТ И ЕГИСЗ (`#documents`)

### Назначение и оператор
Формирование медицинских карт, информированных согласий (ИДС), договоров, актов выполненных работ и отправка в РЭМД ЕГИСЗ.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Реестр документов пациента ([`DocumentsView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/DocumentsView.tsx)) со статусами подписания (Черновик / Подписан / Отправлен в ЕГИСЗ).
  - 1-клик печать бланка.
- 🟡 Tier 2 (Warm Context / 1 клик / Подписание):
  - Печать договора с нулевой суммой ([`TreatmentPlanContractPrint.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/TreatmentPlanContractPrint.tsx)).
  - Акт выполненных работ ([`TreatmentPlanCompletedActPrint.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/treatment-plans/completedActPrint/TreatmentPlanCompletedActPrint.tsx)).
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - EgiszCertificatesHubModal ([`EgiszCertificatesHubModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/egisz/EgiszCertificatesHubModal.tsx)) и выписка из медкарты ([`MedicalRecordExtractDrawer.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/egisz/MedicalRecordExtractDrawer.tsx)): Генерация валидного XML CDA R3, управление УКЭП и выдача выписок.
  - AuditTrailHubModal ([`AuditTrailHubModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/security/AuditTrailHubModal.tsx)): Журнал криптографического аудита действий персонала (неизменяемый лог).

---

## 11. НАСТРОЙКИ И СПРАВОЧНИКИ КЛИНИКИ (`#settings`)

### Назначение и оператор
Конфигурация прейскуранта, персонала, матрицы прав доступа (RBAC), интеграций с АТС, мессенджерами и фискальными регистраторами. Оператор: администратор клиники, владелец.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Навигация по вкладкам настроек ([`SettingsView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/SettingsView.tsx)): Клиника, Персонал, Прайс-лист, Доступ, Правила, Мессенджеры, Телефония, Импорт.
- 🟡 Tier 2 (Warm Context / 1 клик / Модальные панели):
  - StaffProfileCard ([`StaffProfileCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/StaffProfileCard.tsx)): Настройка карточки сотрудника, процента комиссии и расписания.
  - PricelistStudioModal ([`PricelistStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/catalog/PricelistStudioModal.tsx)): Редактирование позиций прейскуранта услуг клиники.
- 🔵 Tier 3 (Cold Backoffice / Кабинетный режим):
  - AccessMatrixModal & GranularRoleMatrixView ([`GranularRoleMatrixView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/GranularRoleMatrixView.tsx), [`roleMatrix/`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/roleMatrix/)): Матрица прав доступа 4 канонических ролей (Врач, Администратор, Ассистент, Главврач), автономия врача (скидки 100%), декомпозиция фасада <= 80 строк (Мандат 8b).
  - MigrationWizard ([`MigrationWizard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/MigrationWizard.tsx)): Мастер импорта данных из IDENT, DentalPRO, iStom и 1С.
  - OfflineBackupVaultPanel ([`OfflineBackupVaultPanel.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/OfflineBackupVaultPanel.tsx)): Управление локальными зашифрованными бэкапами базы данных.

---

## 12. ПОРТАЛ САМОРЕГИСТРАЦИИ И ВЕБ-КАБИНЕТ ПАЦИЕНТА

### Назначение и оператор
Интерфейс саморегистрации пациента на планшете в холле клиники и мобильный PWA-кабинет пациента. Оператор: пациент клиники.

### 3-Уровневая декомпозиция
- 🟢 Tier 1 (Hot Path / 0 кликов):
  - Планшетная стойка саморегистрации ([`MobileSelfCheckinModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/MobileSelfCheckinModal.tsx)): Ввод номера телефона, получение OTP-кода, подтверждение прибытия в клинику.
  - Соматическая анкета здоровья ([`SelfCheckinSomaticSection.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/SelfCheckinSomaticSection.tsx)) с вопросами о противопоказаниях.
- 🟡 Tier 2 (Warm Context / 1 клик / Графическая подпись):
  - SelfCheckinSignatureCanvas ([`SelfCheckinSignatureCanvas.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/selfCheckin/SelfCheckinSignatureCanvas.tsx)): Подписание согласия на обработку персональных данных стилусом или пальцем на экране.
  - OverviewNextAppointmentCard ([`OverviewNextAppointmentCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/tabs/overview/OverviewNextAppointmentCard.tsx)): Карточка предстоящего визита с адресом и схемой проезда.
- 🔵 Tier 3 (Cold Backoffice / Кабинет пациента):
  - PatientCabinetModal ([`PatientCabinetModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/PatientCabinetModal.tsx)) и PublicBookingPage ([`PublicBookingPage.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/PublicBookingPage.tsx)): Просмотр зубной формулы, электронных чеков, онлайн-запись и заказ справки на налоговый вычет 13%.

---

## 13. ОМНИКАНАЛЬНЫЕ КОММУНИКАЦИИ И ЛИДЫ (`#communications`, `#leads`, `#marketing`)

### Назначение и оператор
Единый центр диалогов с пациентами через WhatsApp Cloud API, Telegram Bot, телефонию (UIS/Mango/Zadarma) и воронка первичных обращений.

### Компоненты и шторки
- LeadsKanbanView ([`LeadsKanbanView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/leads/LeadsKanbanView.tsx)): Канбан-доска лидов (Новый -> Квалифицирован -> Записан на консультацию -> Дошел -> План подписан).
- MessageDeliveryConsole ([`MessageDeliveryConsole.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/communications/MessageDeliveryConsole.tsx)) и MobileCommunicationsMessenger ([`MobileCommunicationsMessenger.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/communications/MobileCommunicationsMessenger.tsx)): Центр диалогов с пациентом, отправка документов и смет.
- SbpDynamicQrCard ([`SbpDynamicQrCard.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/billing/SbpDynamicQrCard.tsx)) и SbpPaymentSheet ([`SbpPaymentSheet.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/portal/patientCabinet/sheets/SbpPaymentSheet.tsx)): Генерация платёжной ссылки СБП и QR-кода для оплаты.

---

## 14. АНАЛИТИКА И ОТЧЁТЫ УПРАВЛЯЮЩЕГО (`#analytics`)

### Назначение и оператор
Управленческий учёт, загрузка кресел, конверсия первичных консультаций, средний чек и P&L клиники. Оператор: главврач, управляющий, инвестор.

### Компоненты
- AnalyticsDashboardView ([`pages/analyticsDashboard/AnalyticsDashboardView.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/pages/analyticsDashboard/AnalyticsDashboardView.tsx)): Главный дашборд KPI.
- ExecutiveAnalyticsStudioModal ([`ExecutiveAnalyticsStudioModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/ExecutiveAnalyticsStudioModal.tsx)) и ChairOccupancyReport ([`ChairOccupancyReport.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/analytics/ChairOccupancyReport.tsx)): Отчёты по выручке, загрузке кресел, маржинальности услуг и выработке врачей.
- ManagerialPnlDashboardModal ([`ManagerialPnlDashboardModal.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/finance/pnl/ManagerialPnlDashboardModal.tsx)): Финансовый отчёт о прибылях и убытках (P&L) с детальным учётом себестоимости.

---

## 📋 СВОДНАЯ МАТРИЦА АРХИТЕКТУРНЫХ ЗАЩИТ (SUMMARY AUDIT TABLE)

| Экран | Tier 1 (Hot Path) | Tier 2 (Warm Context) | Tier 3 (Cold Backoffice) | Мандат 8e защита |
|---|---|---|---|---|
| **Расписание** | Сетка дня, статус кресел, явки | Hover HUD 150ms, QuickBooking | Синхронизация iCal, смена смен | Запись без ассистента, DnD перенос |
| **Визит / ЭМК** | Дневник 043/у, голос, 1-клик норма | Шаблоны SOAP, дозы анестетика | ЕГИСЗ РЭМД УКЭП, рецепты | Запрет disabled кнопок, autosave |
| **Зубная формула** | Анатомический вектор FDI 11-48 | Радиальное меню, шторка каналов | Периодонтограмма, КТ-проекция | Запрет перезаписи роботом, цвет пульпы |
| **Планы лечения** | Дорожная карта, сумма в рублях | 3-Tier сравнение (Сегментный контрол)| Презентатор монитора, транши | Скрытие микро-расходников, >30 дней |
| **Касса 54-ФЗ** | Статус смены, кнопка оплаты | СБП QR, терминал Сбербанк, кошелек | Z-отчёт, Т-51 зарплата, справка ФНС | Без ИНН для физлиц, комби-оплата |
| **Склад и материалы** | Остатки, штрихкод-сканер | Экспресс-списание материалов | Инвентаризация, оприходование | Списание в 1 клик, мягкий овердрафт |
| **Рентген / КЛКТ** | RVG галерея, быстрые фильтры | Прямой захват с датчика <50ms | 3D MPR студия, нерв, импланты | Быстрое открытие, мягкий Dark Mode |
