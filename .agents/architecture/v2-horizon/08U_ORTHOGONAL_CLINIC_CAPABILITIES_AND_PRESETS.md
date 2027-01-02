# Том 08U — Ортогональные возможности и стартовые профили клиники (6 измерений, 6 персон, неразрушающее применение)

> **Статус:** Архитектурный стандарт и план миграции (**`2027-01-02`**, **`HEAD = 3d9be9f536`**, `DocsSync-Wave60` — **`B611` `76d6691bd7` ✅, `B612` `b561fa5292` ✅, `B617` `9f8685d622` ✅**).
> - **✅ В `HEAD = 3d9be9f536` (`Wave60`):** **`B611` (`76d6691bd7`)** — закрыт **`bootstrapRoutes.ts:213` / `:242-255`** (`solo_doctor` `multiChair` **НЕ помечать открытым!**) + `F-02/F-23`; **`B612` (`b561fa5292`, `30` ф.)** — закрыты **`F-15/F-17..F-20/F-22..F-24/F-26/F-27`** (Day-1 PINs, `one_chair`, `workspaceProfileHandlers`, `onboardingStore`, `useChairDutyStaff`, `pending_retry` web, чеклист `href`); **`B617` (`9f8685d622`, `34` ф.)** — **`selectedTier: null`** (без дефолтного `"optimum"`!) + **`shiftMobileTabRental` → «Аренда ({amount})»** в `5` локалях (`ar-AE`/`uz-Latn-UZ` уже нейтральны).
> - **🔴 Открыто (хвосты `B612`/`B617`/`Audit59`):** `onboardingV2Routes.ts:57` (`mode: "clinic"` алиас), `ClinicLaunchWizard.tsx:402`/`wizardAiPreviewParser.ts:200` (без `countryCode` в `inferRussianTimezoneFromClinicRequisites`), `pricelist/routeHandlers.ts:211,222` (`seed-baseline-804n`/`seed`), `uiPreferencesConstants.ts:183-195` (только `ru` в `uiLanguageOptions` + «включен»/«остается»), **`shiftKpiNetSublease` (`:454-455`) & `shiftKpiOpenSubleaseAct` (`:458-459`)** (слово «субаренда» в `7` словарях `nav.ts`!), **`A59-21`** (`domainToolGuards.ts:207-224` explicit-deny bypass + `"director"`), `ClinicLaunchSuccessScreen`/`EditorStaffChairSection`/`ScheduleZeroChairsEmptyState`/`Settings` (`waveE3`).
>
> *Предыдущий срез (`2027-01-02`, `HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B560` `a53421d5e5` ✅, `B564` `b9c3706c6b` ✅, `B567` `9810500fea` ✅, `B572` `663ac1bdd8` ✅, `waveC_r5/r6` `c52897af66`/`cd5fff0ddc` ✅).*
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B564` (`b9c3706c6b`, `12/12 mut`)** — `isSoloDoctorMode` в `domainToolGuards.ts` ограничен строго **`solo_doctor`** + ранний cashbox guard в `crm_call`/`batch` (**закрыт `ROT-AUDIT44-01`!**); **`B560` (`a53421d5e5`, `8/8 PG18, 23/23 mut`)** — защита флагов Дня 1/`one_chair` и хэш `inviteToken` в `onboarding`, `canSpend=false` на `3` путях; **`B567` (`9810500fea`)** — `canSpendFamilyWallet=false` и снят `isPrimaryPayer`-алиас в create/patch схемах; **`B572` (`663ac1bdd8`)** — `spentRub: 0` в `QUICK_CHANNEL_PRESETS`; **`c52897af66`/`cd5fff0ddc`** — `waveC_r5/r6` (`RoleSelectorSegmentedBar → DenteSegmented`, `Роли и права`, `Телефон`).
> - **🔴 Открыто (`Wave56`):** **`B580`** (`clinicSetupProvisioner:179-187`), `AccessSecurityHero.tsx` (`2FP`), `hygieneCatalogData.ts:152-190` (`CLEANING_PROTOCOLS`), `loyaltyCatalogData.ts:338` (`HYGIENE3500`, `3` теста), приёмка `waveC_r6`.
>
> **Срез `2027-01-02` (`HEAD = 1d7b753c91`, `DocsSync-Wave59` — `B597/B599/B600/B603` ✅ + `Audit58-RO` `F-15/17/18/19/20/23/24`):**
> - **✅ В `HEAD = 1d7b753c91` (`Wave59`):** `roleTrackId=null` pre-PIN (`onboardingV2Routes`, `B597`), `onboarding/index` pre-PIN redact (`B603`), `mobileShiftRbac` (`B600`), `docTypeCode`/RU-гейт карточек (`B599`).
> - **🔴 Открыто (`Audit58-RO` `B612`, тест `batch612*` в WT):** **`F-15`** (`onboarding/index.ts:284` затирает `phone → null`), **`F-17`** (`onboardingV2Routes:435` локаут сотрудника без email), **`F-18`** (`workspaceProfileHandlers:60-77,409-435` затирает модули и создаёт кресла реальной клинике), **`F-19`** (`onboardingStore:238-276,460,494-503` сносит кресла/график + тихий сбой прайса + старый URL `seed-baseline-804n`), **`F-20`** (`useChairDutyStaff:51 || doctors.length === 1` + склейка `one_chair === solo_doctor` в 5 файлах), **`F-23`** (`inferRussianTimezoneFromClinicRequisites` + `taxDeductible: true`), **`F-24`** (битые `href` чеклиста `/settings/{pricelist,cashbox,chairs}` → `"clinic"`).
>
> **Срез `2027-01-02` (`HEAD = 01cd9c9e81`, `DocsSync-Wave58` — `B581/B582/B584/B590/B594` ✅ + `Audit54/55-RO`):**
> - **✅ В `HEAD = 01cd9c9e81` (`Wave58`):** `B581` (`a1e5d14602`) — `docTypeCode` + E.164 KZ/RU; `B582` (`8de371d29a`) — неразрушающий `configureClinicSetupTool`; `B584` (`66cab28859`) — onboarding batch; `B590` (`dadd75de89`) — RU-gated WA/ingestion; `B594` (`bac0efe061`) — `duplicateScorer countryCode`.
> - **🔴 Открыто (`Audit54/55-RO`):** `onboardingV2Routes.ts:684,708,775` (`roleTrackId: "owner"` до PIN); `DoctorShiftCloseCompensationModel.tsx:86` («Аренда кресла (Соло)»); `MobileShiftCashOutSheet.tsx:28-31` (размен `3000`) и `MobileShiftCashInSheet.tsx:60` (`[1000..10000]`); split-brain ролей в `MobileShiftCockpitFacade`/`UI`/`HeroCard`; нет `countryCode === "RU"` гейта на СНИЛС/ОМС/ФНС в `PatientPassportFields`/`PatientIdentityFields`; `PatientChildRepresentativeSection.tsx:92` (`+7`).
>
> *Предыдущий срез (`2027-01-02`, `HEAD = 51fd27245b`, `DocsSync-Wave55` — статусы `B560/B564/B567` закрыты в `Wave56` выше):*
> - **✅ В `HEAD = 51fd27245b` (`Wave55`):** **`B555` (`17bf268011`)** — разделены `one_chair ≠ solo_doctor` в **`executiveAccessGuard`** и поддержан явный **отзыв `analytics.pnl` у роли `director`** в SSOT (закрыт `ROT-AUDIT42-05`!); **`B557` (`913c771e73`)** — в **`rebookingRoutes`** снят клиентский override `?isSoloDoctor=true` (режим берётся строго из БД), в **`marketingAccessGuard`** требуется **`communications.write && analytics.read`** на мутации маркетинга (`&&`, а не `||`!); **`B559` (`51fd27245b`)** — в `HygieneStudioModal` подключены живые цены каталога вместо `CLEANING_PROTOCOLS`.
> - **🔴 Открыто (`Audit44-RO` + `B560..B567` `🚧 В РАБОТЕ`):** **`ROT-AUDIT44-01` [Critical]** — **`domainToolGuards.ts:32-34`** (`isSoloDoctorMode` всё ещё делегирует в `isSoloCashboxClinicMode` → наёмный `doctor` в `one_chair` получает `analytics.pnl`/`settings.write`/`finance.write` через ИИ `crm_call`/`crm_call_batch`!); **`ROT-AUDIT43-02/09`** (`familyGroupWriteRoutes:818-827`, `onboardingV2Routes:251-256,404`, `onboarding/index:213-221`); **`hygieneCatalogData.ts:152-190`** (вшитые цены `CLEANING_PROTOCOLS`); **`B552` (`d15730551b`)** — код в `main`, приёмка `waveC_r4` открыта; **`AccessSecurityHero.tsx`** — 2FP-кандидат.
>
> *Предыдущий срез (`2027-01-02`, `HEAD = da60af9aff`, `DocsSync-Wave54` — `B549` `4c31c142a5` ✅, `B552` `d15730551b` ✅, `B550` `da60af9aff` ✅ + `Audit42-RO` & `Audit43-RO`):*
> - **🔴 Открыто из `Audit43-RO` (`Batch560`):** **`ROT-AUDIT43-02` [Critical]** (`familyGroupWriteRoutes.ts:818-827` — удаление главы семьи молча даёт `canSpend: true` всем оставшимся, вкл. детей и ранее запрещённых! + `useFamilyWalletData.ts:247-249,282-292,472`); **`ROT-AUDIT43-09` [Major]** (`onboardingV2Routes.ts:251-256,404` — открытый `inviteToken: randomUUID()`, схлопывание `one_chair → small_clinic`; `onboarding/index.ts:213-221,233-239` — перезапись флагов модулей и `09:00–18:00`); **2FP-кандидат `AccessSecurityHero.tsx`** (`0` прод-импортов после `B552`).
> **Срез `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54`):**
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B549` (`4c31c142a5`, `9/9 mut`)** — разделены `one_chair ≠ solo_doctor` в **`9/9` API/UI точках** (`onboarding/index`, `onboardingV2Routes`, `slotAvailabilityEngine`, `scheduleIntelligence`, `useQuickBookingStaff`, `ClinicOperatingModeSelector`, `ClinicGeneralInfoSection`, `RoleWelcomeSheet`, `useClinicCapabilities`, `onboardingStore`); **`B552` (`d15730551b`, `6/6 mut`)** — синхронизированы тексты профилей `1–3` кресла (`clinicProfileCatalog.ts`, `ClinicLaunchStep1Profile`); **`B550` (`da60af9aff`)** — `15` `resolveValidIanaTimeZone(..., "Europe/Moscow")` заменены на `DEFAULT_CLINIC_TIMEZONE` (`apps/web/src` & `apps/api/src` non-test = **`0/0`**, включая WT `ScheduleCurrentTimeIndicator.tsx:52` `B556`!).
> - **🔴 Открыто (`Audit42-RO` `ROT-AUDIT42-05/07` + хвосты):** **`executiveAccessGuard.ts:43-44,78`** (`isSoloCashboxClinicMode` включает `"one_chair"` → рядовой `doctor` получает P&L руководителя! Заменить на `isSoloDoctorMode`); **`packages/shared/src/security/staffValidation.ts:435-445,464,474,477`** (`slice(-10)`, `+7`, `default(25)`, дубль `baseSalaryRub`, РФ-поля); **`ScaleSovereigntyPresetsBar.tsx:5`** (устаревший JSDoc «1–2 кресла, один врач или с ассистентом»).
>
> *Предыдущий срез (`2027-01-02`, `HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B528` `1417602878` + `B536+540` `18064bed05` + `B542` `1cae33ec6b` + `B546` `448d06edde` + `B523` `e50a0fc734` ✅):*
> **Уточнение по префиксу `08U_` (T.A.R.S.):** соседний файл [`08U_PREMIUM_UI_PRIMITIVES_AND_INTERACTIVE_CHARTS_SPEC.md`](./08U_PREMIUM_UI_PRIMITIVES_AND_INTERACTIVE_CHARTS_SPEC.md) (`84 L`) уже использует префикс `08U_` для UI-примитивов/графиков (по аналогии с семейством `08S_*`) и оставлен **без изменений**. Этот том описывает **только** архитектуру возможностей и стартовых профилей клиники.
> **Связанные документы:** [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md) | [`08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`](./08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md) | [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) | [`dente-editorial-copy`](../../skills/dente-editorial-copy/SKILL.md)
>
> **✅ В `HEAD = b32fc0b29c` (`Wave53`, `2027-01-02`):**
> - **`B528` (`1417602878`, `fetch-response 11010/11010`) + `B536+540` (`18064bed05`):** `SovereignScalePresetsCard` и `ScaleSovereigntyPresetsBar` сведены на единый атомарный **`patchClinicScalePresetRequest`** (`unwrapApiEnvelope`, `4` флага, `409 ExtraChairsConfirmRequired` модалка, сохранение `allow_soft_negative_stock`, `hasInsuranceCoPay` на `solo_doctor`, копирайт «Применяем», неразрушающий `applySchedule`/`hideUnlistedModules`, `[0..6] workingDays`).
> - **`B542` (`1cae33ec6b`):** убраны ИНН/`one_chair=solo_doctor` догмы из `roleOnboardingCatalog`, тёмный бордер `RoleOnboardingPanel`. **`B546` (`448d06edde`):** выровнены `08U`-термины и `.dentalbackup` на `apps/website` (`A40-31/32` закрыты). **`B523` (`e50a0fc734`):** включает фикс `DemoModeBanner` `solo_doctor`. **`6915bf61ac`:** усилены `DOGMA_UI_PROP_RE`/RU-pack exempt/destructured `_confirm*`/`Math.max(chairs,1)`.
> - **🔵 В работе (`B549`/`B552`):** **`ROT-AUDIT41-03`** (10 точек склейки `one_chair` с `solo_doctor`, `ClinicGeneralInfoSection:44,108`), **`ROT-AUDIT41-05`** (алфавитный reset кресел, затирание `numberOfDoctors` при `hideUnlistedModules`, воскрешение выключенных флагов в `clinicScalePresetQueries.ts`), `waveC_r3` отснят (`14/16 X-Ray PASS`, идёт `flash`-критик, `B552` под `waveC_r4`). **🔒 Hard Lock:** `DEFAULT_CLINIC_MODE = "one_chair"`.
>
> *Предыдущий срез `B528` (`1f3bdd0ea9`, `DocsSync-Wave52`, `HEAD = f59bebb2c6`):*
> - **SSOT-консолидация на фронте:** `3+1` копии пресетов (`SOVEREIGN_PRESETS`, `SCALE_PRESETS`, `ClinicOperatingModeSelector`, `WORKSPACE_PRESETS` UI-проекции) сведены в единый **`apps/web/src/lib/clinicProfileCatalog.ts`** (`WorkspaceFeaturesSelectorView.tsx:75` уже показывает `getClinicProfileLabelByMode(store.workspacePreset)`!).
> - **Неразрушающий UI-контракт:** добавлена diff-модалка с двумя снятыми по умолчанию чекбоксами (`applySchedule` / `hideUnlistedModules`); сняты жёсткие ярлыки «Субаренда»/`FDI`/`МДЛП`/«ИНН» и дефолт `"enterprise"` (`workspacePreset="family_clinic"`); оставлен `1` индикатор `Выбран` + моб. `DenteSegmented` в `015/017`; явные deep-links `#settings/staff` & `#settings/access` → готово к пересъёмке **`waveC_r3` PNG**.
> - **⏳ В WT (uncommitted, `B536`):** серверный проброс опций `applySchedule` / `hideUnlistedModules` / `confirmResetExtraChairs` в `PATCH /api/settings/clinic/scale-preset` уже присутствует в `apps/api/src/db/settings/clinicScalePresetQueries.ts:11-13,288-350` (ещё не в `HEAD = f59bebb2c6`!).
> - **🔴 Внешний рассинхрон `Audit40-RO` (`A40-31`/`A40-32`):** `apps/website/src/data/downloadConfig.ts:95,199` указывает устаревшее `.dente` вместо `.dentalbackup`; `apps/website/src/data/tariffsConfig.ts:51-53`, `HomePage.tsx:114-116`, `TariffsAndDemoPages.tsx:96-112` держат старые ярлыки «Соло и кабинет (1–3 кресла)» / «Клиника (5 кресел, владелец)» вместо «Личная практика» / «Небольшая клиника» / «Клиника или сеть» из `clinicProfileCatalog.ts`.

---

## 1. Диагноз проблемы (`[ФАЙЛ:СТРОКА]`, исходный срез `HEAD = 67e8dad8bb` до `B528` `1f3bdd0ea9`)

Даже при наличии черновика косметической чистки **`B528`** в рабочем дереве (uncommitted; переводит тексты на «Личная практика / Небольшая клиника / Клиника или сеть», добавляет `DenteSegmented` на `<=767px` и оставляет один индикатор `Выбран`), **архитектурный дефект остаётся**: система подменяет 6 независимых параметров клиники одной жёсткой лестницей «1 кресло → 3 кресла → сеть».

### 1.1. Конфликтующие реестры, хранилища и API (3+1 копии)
| Слой | Реестр / API | Что хранит | Дефект |
|---|---|---|---|
| **Онбординг / Карточка масштаба** | `SOVEREIGN_PRESETS` (`apps/web/src/components/onboarding/scalePresetsModules/scalePresetsTypesAndConstants.ts:24-86`) → `PATCH /api/settings/clinic/scale-preset` (`apps/api/src/routes/settings/clinicProfileRoutes.ts:154-160`) | `organizations.clinic_mode` (`solo_doctor` / `small_clinic` / `network_clinic`) + `clinic_schedule` + `chairs` | Своя копия текстов, иконок и списков возможностей |
| **Настройки клиники (бар)** | `SCALE_PRESETS` (`apps/web/src/components/settings/ScaleSovereigntyPresetsBar.tsx:50-166`) → `POST /api/workspace/preset/:name` + `POST /api/workspace/profile` (`apps/api/src/routes/workspaceProfileRoutes/index.ts:56-91`) | `organizations.workspace_feature_flags` (JSONB) | Вторая независимая копия; `:188` жёстко шлёт `numberOfChairs: preset.id === "solo_doctor" ? 1 : 3` |
| **Селектор расписания** | `ClinicOperatingModeSelector` (`apps/web/src/components/settings/clinic/scheduleModules/ClinicOperatingModeSelector.tsx:9-20`) | `clinicMode` | Третья копия **только из 2 режимов** (`solo_doctor`, `small_clinic`) — `network_clinic` отсутствует |
| **Бэкенд workspace defaults** | `WORKSPACE_PRESETS` (`apps/api/src/routes/workspaceProfileRoutes/workspaceFlagDefaults.ts:58-255`) | 9 пресетов | Рассинхрон с `SCALE_PRESETS` и `SOVEREIGN_PRESETS` |
| **Заголовок аккаунта клиники** | `ClinicGeneralInfoSection.tsx:39-67` | Дефолтное имя аккаунта | Жёсткий список из 9 старых строк (`isDefaultPresetName`), `"Частный кабинет"`, `"Клиника (1–3 кресла)"` |

### 1.2. Пять разных версий числа кресел и жёсткие ярлыки (`HEAD` vs WT `B528`)
- **`HEAD` (`scalePresetsTypesAndConstants.ts` / `ScaleSovereigntyPresetsBar.tsx` / `ClinicOperatingModeSelector.tsx`):** `"1 кресло"` vs `"2–3 кресла"` vs `"3 кресла"` vs `"3–5 кресел"` vs `"4+ кресел"` vs `"5+ кресел"`.
- **Жёсткие ярлыки собственности и состава приёма в `HEAD`** *(очищаются в uncommitted `B528` WT)*: `"Субаренда"`, `"Аренда кресла"`, `"Терапия / Хирургия"`, `"Приём и зубная формула FDI 11..48"`, `"Наличные и СБП без ИНН физлиц"`, `"Без жёсткого партионного учёта МДЛП"`, `"Без склада и списаний МДЛП"`.
- **Рассинхрон дефолтов и тройной статус (`VisualQA waveC_r2 slot_02/08/14/16`):**
  1. `DEFAULT_CLINIC_MODE = "one_chair"` (`apps/api/src/db/schema/_common.ts:388`, `apps/api/src/db/schema/auth.ts:62` — **Hard Lock до решения владельца**, `22/34` API, `21/26` Web, `8/11` shared хитов).
  2. `DEFAULT_FLAGS.workspacePreset = "enterprise"` и `numberOfDoctors: 4` (`apps/web/src/hooks/useWorkspaceProfile.ts:81`, `apps/api/src/routes/workspaceProfileRoutes/workspaceFlagDefaults.ts:36,54`).
  3. Fallback `"small_clinic"` (`apps/web/src/components/onboarding/SovereignScalePresetsCard.tsx:58`).
  4. В `015 SettingsClinicTab` активная карточка одновременно показывала бирюзовую рамку, залитую иконку `bg-[var(--primary)]` и пилюлю `Выбран` (в `SovereignPresetCardItem.tsx:28-99` и `ScaleSovereigntyPresetsBar.tsx:254-332`).

### 1.3. Разрушительное переключение пресета (`scalePresetsStoreApplier.ts` + `clinicScalePresetQueries.ts`)
> **Критический архитектурный дефект (найдено чтением кода):** клик по карточке пресета **не просто выбирает шаблон интерфейса**, а **молча уничтожает пользовательские настройки**:

1. **График работы затирается без спроса:**
   - Фронт: `apps/web/src/components/onboarding/scalePresetsModules/scalePresetsStoreApplier.ts:47-51,95-99,141-145` безусловно перезаписывает `workdayStart/End` и `defaultVisitMinutes` (`09:00–18:00 / 30 мин`, `08:30–20:30 / 45 мин`, `08:00–21:00 / 60 мин`).
   - Бэк: `apps/api/src/db/settings/clinicScalePresetQueries.ts:49-55,89-95,127-133,190` безусловно перезаписывает `organizations.clinic_schedule` (включая `workingDays` и `appointmentBufferMinutes`!).
2. **Клинические модули выключаются у `solo_doctor` — ломается соло-ортодонт / ортопед / хирург на 1 кресле:**
   - `scalePresetsStoreApplier.ts:53-71` и `clinicScalePresetQueries.ts:20-48` жёстко ставят `false` для `hasOrthodontics`, `hasDentalLab`, `hasInventoryModule`, `hasTasks`, `hasAnalyticsModule`, `hasOmnichannel`, `hasInsuranceCoPay`, `hasGnathology`, `hasReclamations`, `hasPediatricMode`, `hasCsoScanner`.
   - Односторонняя блокировка `applyClinicModeToFlags` (`apps/web/src/lib/clinicCapabilities.ts:190-204`) принудительно обнуляет `hasMarketingModule` и `hasInsuranceCoPay` для `solo_doctor`.
   - `ROLES_BY_MODE` (`apps/web/src/lib/clinicCapabilities.ts:256-297`) жёстко режет роли `solo_doctor` до `["doctor", "owner"]`, не давая подключить одного ассистента или администратора без смены всего масштаба.
3. **Реальный штат и кресла затираются поверх данных клиники:**
   - `scalePresetsStoreApplier.ts:69,117,165` и `clinicScalePresetQueries.ts:44,84,122` записывают `numberOfDoctors: 1 | 4 | 10` поверх реального штата.
   - `ScaleSovereigntyPresetsBar.tsx:188` форсирует `numberOfChairs: preset.id === "solo_therapist" ? 1 : 3` (ломает соло-врача на 2 креслах и клинику на 6 креслах).
   - `workspaceProfileHandlers.ts:62-66` при первичном сиде создаёт `4` кресла при `hasMultipleChairs`, иначе `1`.
   - **Опасный дефект API:** параметр `_confirmResetExtraChairs` в `applyClinicScalePresetInDb` (`clinicScalePresetQueries.ts:156`) **игнорируется!** Строки `:206-219` всегда деактивируют существующие кресла сверх `activeLimit` (`1` для `solo_doctor`, `3` для `standard_clinic`) даже при `confirmResetExtraChairs = false`!

---

## 2. Целевая модель: 6 независимых ортогональных измерений (`ClinicCapabilityProfile`)

**Базовый закон:** ни одно измерение не имеет права молча менять или скрывать другое. Соло-врач может принимать на **2 креслах**, вести **ортодонтию и наряды ЗТЛ**, принимать **ДМС и рассрочку** и работать **с графиком 07:00–22:00 / 20 мин**.

```ts
export type OwnershipFormatTag =
  | "own_room"
  | "room_rental"
  | "chair_sublease"
  | "residency_training"
  | "multisite_entity"
  | null;

export interface ClinicCapabilityProfile {
  /** 1. Масштаб (свободно редактируется, не зависит от команды) */
  scale: {
    chairCount: number; // 1..N (число активных кабинетов/кресел)
    branchMode: "single" | "multi_branch";
  };
  /** 2. Команда и формат работы (+ опциональный тег площадки без насилия) */
  team: {
    format:
      | "solo"
      | "with_assistant"
      | "with_admin"
      | "doctor_team"
      | "call_center_network";
    enabledRoles: StaffRole[]; // только реально выбранные роли
    ownershipTag: OwnershipFormatTag; // справочный тег; НЕ влияет на права/модули!
  };
  /** 3. Направления (мультивыбор; влияет ТОЛЬКО на стартовые шаблоны/подсказки) */
  specialties: Array<
    | "therapy"
    | "surgery"
    | "orthopedics"
    | "orthodontics"
    | "pediatric"
    | "hygiene_perio"
    | "implantology"
    | "gnathology"
  >;
  /** 4. График работы и шаг сетки (НЕ затирается сменой профиля!) */
  schedule: {
    workdayStart: string; // "HH:MM"
    workdayEnd: string; // "HH:MM"
    workingDays: number[]; // 1..7
    defaultVisitMinutes: 15 | 20 | 30 | 45 | 60 | number;
    appointmentBufferMinutes: number;
  };
  /** 5. Оплата, налоговый профиль и фискализация (независимо от числа кресел!) */
  paymentsAndTax: {
    methods: Array<"cash" | "card" | "sbp" | "installment" | "dms" | "deposit">;
    fiscalMode: "none" | "receipt_print" | "ofd_cloud" | "manual_external";
    taxProfileTag: "self_employed" | "sole_proprietor" | "llc" | "custom" | null;
    requirePayerInn: boolean; // default false для физлиц
    currencyCode: string; // ISO-4217 из настроек клиники
  };
  /** 6. Модули (on/off без удаления данных и потери истории) */
  modules: {
    inventory: boolean;
    dentalLab: boolean;
    sterilization: boolean;
    payroll: boolean;
    marketingLeads: boolean;
    analyticsPnl: boolean;
    cbct3d: boolean;
    tasksInbox: boolean;
    omnichannelChat: boolean;
  };
}
```

| # | Измерение | Значения по умолчанию / диапазон | Что контролирует | Что **НЕ** имеет права трогать |
|---:|---|---|---|---|
| 1 | **Масштаб (кресла / филиалы)** | `1` / `2` / `3` / `4+` / `мультифилиал` | Сетку кресел, фильтр филиалов | Роли, модули, оплату, график |
| 2 | **Команда и формат (+ тег площадки)** | `работаю один` · `с ассистентом` · `с администратором` · `команда врачей` · `контакт-центр и филиалы` | Состав видимых ролей и переключение смен | Число кресел, специализации, налоги, модули |
| 3 | **Направления (мультивыбор)** | 8 направлений | Только подбор шаблонов протоколов, услуг и анкет | Права доступа, кассу, скрытие разделов |
| 4 | **График и шаг сетки** | Свободные `HH:MM`, дни `1..7`, шаг `15–60+` мин, буфер | Сетку расписания и длительность новых записей | Модули, роли, пресеты |
| 5 | **Оплата, налоги и чеки** | 6 способов + режим фискализации + опциональный налоговый тег | Методы в кассе, печать/ОФД чеков, поля счетов | Размер клиники, команду, клинические шаблоны |
| 6 | **Модули (on/off)** | 9 независимых тумблеров | Видимость вкладок/пунктов навигации (данные в PG18 **сохраняются**) | Существующие записи, карты, чеки, наряды |

---

## 3. Неразрушающее применение пресета (`Non-Destructive Preset Apply`) и 6 реальных персон

### 3.1. Закон неразрушающего переключения
**Пресет = быстрый стартовый набор, а НЕ клетка.**
1. **На Дне 1 (первичное заполнение, клиника не настроена):** пресет проставляет разумные стартовые значения по всем 6 измерениям (кроме `ownershipTag`, если человек сам не отметил).
2. **На уже работающей клинике (`onboardingCompleted === true` или есть пациенты/кресла/изменённый график):**
   - Пресет **НЕ затирает**: настроенный график (`workdayStart/End`, `workingDays`, `defaultVisitMinutes`, `appointmentBufferMinutes`), реальный штат (`staff` / `numberOfDoctors`), активные кресла (`chairs.isActive`), и **уже включённые модули** (`hasOrthodontics`, `hasDentalLab`, `hasInventoryModule`, `hasAnalyticsModule`, `hasInsuranceCoPay`, `hasOmnichannel` и др.).
   - В окне подтверждения переключения показывается **точный diff** («Что изменится / Что останется нетронутым») и два **явных, выключенных по умолчанию** чекбокса:
     - `[ ] Применить рекомендованный график шаблона`
     - `[ ] Скрыть модули, не входящие в шаблон (данные сохранятся)`
   - Деактивация лишних кресел разрешена **только** при `confirmResetExtraChairs === true` на сервере (`clinicScalePresetQueries.ts:156` исправить с `_confirmResetExtraChairs` на реальный guard с `409 ExtraChairsConfirmRequired` при попытке скрыть кресла без согласия!).
   - Переключение в 1 действие обратно возвращает видимость модулей вместе со всеми старыми записями, картами, снимками и нарядами.

### 3.2. Таблица 6 реальных персон (стартовые значения по умолчанию)

| Персона | 1. Масштаб | 2. Команда / тег площадки | 3. Направления (стартовый набор) | 4. График (только День 1) | 5. Оплата и налоги | 6. Модули по умолчанию | Переход в 1 действие |
|---|---|---|---|---|---|---|---|
| **1. Студент / ординатор** | `1` кресло, `single` | `solo`, тег `residency_training` (опц.) | Терапия (свободный мультивыбор) | `09:00–18:00`, Пн–Пт, `45–60` мин | Без чеков / наличные, `requirePayerInn: false` | Только расписание, карта, формула, шаблоны (всё лишнее off) | Клик «Добавить ассистента» или тумблер «Склад» |
| **2. Врач в аренде кабинета** | `1` кресло, `single` | `solo`, тег `chair_sublease` (опц.) | Выбирает врач (напр. Ортодонтия + Терапия) | `09:00–20:00`, гибкие дни, `30` мин | Наличные + СБП + карта, тег `self_employed` / `sole_proprietor`, `ofd_cloud` опц. | ЗТЛ (если ортопед/ортодонт), заметки, задачи; без ЗП и колл-центра | Включить «ЗТЛ» / «Склад» / «Маркетинг» без смены профиля |
| **3. Соло-врач с 2 креслами** | **`2` кресла**, `single` | `solo` или `with_assistant`, тег `own_room` | Хирургия, Имплантология, Ортопедия и др. | `09:00–20:00`, Пн–Сб, `30–60` мин | Наличные + карта + СБП + рассрочка, `receipt_print`/`ofd_cloud` | Склад, ЗТЛ, стерилизация, КЛКТ/3D, задачи; без ЗП команды и сетей | Включить «Администратор» → сразу появляется роль на стойке |
| **4. 1 кресло + администратор** | `1` кресло, `single` | `with_admin` (`doctor`, `administrator`, `owner`) | По выбору врача | `09:00–21:00`, Пн–Сб, `30` мин | Наличные + карта + СБП + ДМС (опц.) | Задачи, омниканальный чат, напоминания, маркетинг (опц.) | Добавить 2-е кресло — без миграции и потери записей |
| **5. Семейная клиника (3 кресла)** | `3` кресла, `single` | `doctor_team` (+ ассистенты, админ) | Терапия, Детская, Хирургия, Ортопедия, Ортодонтия, Гигиена | `08:30–20:30`, Пн–Сб, `30–45` мин | Все 6 способов + `ofd_cloud` + ДМС | Склад, ЗТЛ, стерилизация, ЗП, аналитика, маркетинг, задачи, чат | Тумблер «КЛКТ/3D» или добавление 4-го кресла / филиала |
| **6. Сеть 5+ кресел / ЗТЛ / КТ** | `5+`, `multi_branch` | `call_center_network` (полная 12-ролевая матрица) | Все 8 направлений | `08:00–21:00`, Пн–Вс, `30–60` мин | Все 6 способов + ДМС + рассрочка + `ofd_cloud` | Все 9 модулей on (любой можно выключить без потери данных) | Выключить ненужный модуль точечно для филиала |

---

## 4. Контракт обратной совместимости, SSOT-консолидация и миграция (`B528` → `DDL 0365+`)

### 4.1. Жёсткие замки совместимости
- Сохраняем внешние ID **`solo_doctor` / `standard_clinic` / `network_center`** (и серверные значения `clinic_mode`: `"solo_doctor" | "one_chair" | "small_clinic" | "network_clinic"`).
- **`DEFAULT_CLINIC_MODE = "one_chair"`** (`apps/api/src/db/schema/_common.ts:388`, `auth.ts:62`) **НЕ МЕНЯЕМ** до явного решения владельца (иначе ломаются `batch84`, `medlegalServerRbacParity6G`, `clinicModeOneVocabulary`).
- `applyClinicModeToFlags` (`clinicCapabilities.ts:190-204`) меняет направление: режим задаёт **только дефолт Дня 1**, а явные флаги организации (`workspace_feature_flags`) имеют приоритет! (Исключение — `RBAC`-права безопасности остаются fail-closed на сервере.)

### 4.2. Консолидация 3 копий → 1 SSOT-реестр
1. **Создать SSOT в `packages/shared/src/clinicProfile/presetsRegistry.ts`** (единый источник для Web, API, Onboarding, Settings, Расписания и Копайлота):
   - `CLINIC_STARTER_PRESETS` (базовые 3 ID `solo_doctor` / `standard_clinic` / `network_center` + расширенные 6 персон в `CLINIC_PERSONA_STARTERS`).
   - Единые тексты, иконочные ключи, дефолты 6 измерений и чистая функция `buildNonDestructivePresetPatch(currentProfile, preset, options)`.
2. **Удалить 3 конфликтующих дубля** (2FP после перевода вызывающих):
   - `SOVEREIGN_PRESETS` → реэкспорт/адаптер над `CLINIC_STARTER_PRESETS`.
   - `SCALE_PRESETS` (`ScaleSovereigntyPresetsBar.tsx:50-166`) → маппинг legacy `solo_therapist`/`family_clinic`/`enterprise` на единый реестр (без хардкода `numberOfChairs: 1 | 3`!).
   - `ClinicOperatingModeSelector.tsx:9-20` → получает все 3 режима (или переключатель измерения `team.format` + `scale.chairCount`) из того же SSOT.
   - `WORKSPACE_PRESETS` (`workspaceFlagDefaults.ts:58-255`) → выводится из `CLINIC_STARTER_PRESETS`.
   - `ClinicGeneralInfoSection.tsx:39-67` → убрать зашитый список из 9 строк; брать `preset.title` из SSOT.
   - Унифицировать дефолт `workspacePreset` (`useWorkspaceProfile.ts:81`, `workspaceFlagDefaults.ts:36`: убрать `"enterprise"` как скрытый дефолт для новой клиники!).
3. **Один серверный эндпоинт сохранения:** `PATCH /api/settings/clinic/scale-preset` принимает `{ preset, applySchedule?, hideUnlistedModules?, confirmResetExtraChairs? }`, реально проверяет `confirmResetExtraChairs` и возвращает канонический `ClinicCapabilityProfile`.

### 4.3. Требования к UI и мобильной вёрстке
- На `<=767px` карточки профилей — строго **`DenteSegmented`** (1 активная карточка под переключателем, `>=44×44px`).
- **Ровно 1 индикатор активности** на выбранной карточке: спокойная пилюля `Выбран` + тонкая рамка `border-[var(--primary)]` (без одновременной заливки иконки + жирной `2px` рамки + дубля статуса в шапке `015 SettingsClinicTab`).
- Отдельная компактная секция **«Настройка под вашу клинику»**: 6 независимых блоков (Масштаб, Команда и формат, Направления, График, Оплата и налоги, Модули), где любой параметр меняется в 1 действие без переключения пресета.
- В тёмной теме пилюли специализаций — строго семантические `bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]` (никаких слепящих белых бейджей, пойманных `waveC_r2 slot_08/14`!).

### 4.4. Потенциальные миграции `DDL 0365+` (опционально, строго additive!)
Колонка `organizations.workspace_feature_flags` (JSONB) уже покрывает большинство флагов без DDL. Если понадобится строгая типизация и SQL-отчётность:
- `organizations.capability_profile_jsonb JSONB NULL` (опционально; `NULL` = вычисляется из `clinic_mode` + `workspace_feature_flags` + `clinic_schedule` + `clinics`/`chairs`).
- `organizations.ownership_format TEXT NULL CHECK (ownership_format IN ('own_room','room_rental','chair_sublease','residency_training','multisite_entity'))`.
- `organizations.tax_profile_tag TEXT NULL` (опционально, не путать с реквизитами ИФНС/ККТ).
- `0` breaking-изменений для существующих тенантов; бэкфилл не требуется (`NULL`-safe).

---

## 5. Бизнес-критика UX и редакторские правки (`dente-editorial-copy`)

| Место | Было (`HEAD`) | Промежуточно (`B528` WT) | Рекомендация (`08U` итог) |
|---|---|---|---|
| Заголовок карточки | «Частный кабинет / Соло-врач» | «Личная практика» | **«Личная практика»** (без слэша и ярлыков) |
| Подзаголовок соло | «1 кресло • Субаренда • Индивидуальный приём» | «1–2 кресла • Один врач или с ассистентом» | **«1–2 кресла · один врач»** (ассистент включается отдельно) |
| Описание соло | «Врач на субаренде, частный кабинет, приём без ассистента и ресепшена» | «Частный кабинет, работа одному или в паре с ассистентом...» | **«Подходит для частного кабинета, аренды и ординатуры. Кресла, роли и модули меняются отдельно.»** |
| Кресла (клиника) | «2–3» / «3» / «3–5 кресел» | «2–4 кресла · команда врачей» | **«Несколько кабинетов и команда»** (точное число кресел — отдельный счётчик, не строка в карточке!) |
| Кресла (сеть) | «4+ кресел» / «5+ кресел (Все специализации + Детство)» | «Несколько кабинетов или филиалов» | **«Филиалы и общий контакт-центр»** |
| Учёт / налоги | «Наличные и СБП без ИНН физлиц», «Без жёсткого партионного учёта МДЛП» | «Оплата наличными, картой, СБП и печать чеков» | **«Оплата и чеки настраиваются отдельно от размера клиники»** |
| Зубная формула | «Приём и зубная формула FDI 11..48» | «Расписание, карта пациента и зубная формула 11–48» | **«Расписание, карта пациента и зубная формула»** (нотация выбирается в профиле врача) |
| Кнопка активного профиля | `✓ Выбран` + залитая иконка + `2px` рамка + бейдж в шапке | `Выбран` (ещё с залитой иконкой и `2px` рамкой) | **1 тихий бейдж `Выбран` + `1px border-[var(--primary)]`**, без дублирующей заливки иконки |
| Окно подтверждения | Нет объяснения, что перезапишется график и скроются модули | Уточнены тексты | **Явный diff («Изменится / Сохранится») + 2 снятых чекбокса (график, скрытие модулей)** |
| Пустое состояние (если кресел `0`) | Рисуется карточка профиля без кнопки создания кабинета | — | **«Кабинеты ещё не добавлены» + 1 кнопка «Добавить кабинет»** (никаких выдуманных «Кресло 1/2/3» без подтверждения) |

---

## 6. Вшитые догмы клиники и РФ-бюрократия (`Audit37-RO`: матрица под юрисдикцию и профиль)

Помимо 3 конфликтующих реестров пресетов, **`Audit37-RO`** (`65.1 KB`) вскрыл скрытый слой «жёстких догм клиники и РФ-умолчаний», зашитых прямо в расчёты, демоны и UI-примитивы. Все они обязаны быть отделены от ядра: **(а)** параметры работы/плана → настраиваемый профиль клиники (или `null`, если не заданы!), **(б)** РФ-специфика (налоги, каналы, маски телефонов, сроки) → опциональный **jurisdiction-pack РФ**, а не глобальный дефолт мира!

| Домен | `[ФАЙЛ:СТРОКА]` (`Audit37-RO`) | Что жёстко зашито сейчас | Целевое поведение (профиль / `jurisdiction-pack` РФ) |
|---|---|---|---|
| **Аналитика и KPI** | `executiveKpiDateUtils.ts:163-218,325-332` | `Пн–Пт 09:00–17:00`, `40 ч/нед`, план `3 500 ₽/ч` (`350_000` коп.) | Брать из `schedule` профиля клиники; без явного плана → `planRevenueKopecks: null` |
| **Планы отделений** | `executiveDoctorsQuery.ts:286-307` | `5` фиксированных отделений, `6k/12k/15k/10k/5k ₽/ч`, `+15%` (`PLAN_UPLIFT_BPS`) | План/нормативы задаются клиникой по выбранным `specialties`; без настройки — факт без красного минуса |
| **Тепловая карта / кресла** | `noShowHeatmapCalculator.ts:110`, `executiveKpiQuery.ts:126` | `hr = 8..21`; `Math.max(1, chairs)` (выдумывает «1 кресло» при 0!) | Диапазон часов из `schedule` + факта; при `0` кресел показывать пустое состояние без фантомной загрузки |
| **LTV / Доходность** | `cohortLtvCalculator.ts:154-159`, `doctorProfitabilityCalculator.ts:482,498` | Фейк `"Month 12" = lastMaturedVal`; псевдо-врач `"Общая касса"`; старое имя поля `services804nCount` | `null` для несозревших когорт; отдельная строка «Без указанного врача»; нейтральное имя поля услуг |
| **Маркетинг и каналы РФ** | `marketingPromoDefaults.ts:16-143`, `marketingPresets.ts:14-103`, `marketingRomiPresets.ts:13-24`, `marketingRomiChannelsService.ts:46-51`, `MarketingNewPromoForm.tsx:59,138` | `HYGIENE3500`, `3 500 ₽`, `5 000 ₽`, `1 900 ₽`, `Инстаграм`, `СберЗдоровье`, `ПроДокторов`, `2GIS`, `Яндекс Карты`, `Листовки` (возвращаются и пустой реальной клинике!) | Пустой старт для реальной клиники; РФ-каналы — только в необязательном каталоге шаблонов `jurisdiction: "RU"` (без `Инстаграм` в РФ-дефолте) |
| **Склад / Стерилизация / ЗТЛ** | `stockLedgerRoutes.ts:107,385`, `batchTrackingRoutes.ts:134`, `proactiveAlertsRepository.ts:209`, `sanpinCycleRunner.ts:75,88-90,109-111`, `ztlLookAheadDaemon.ts:289` | Выдуманный срок годности `+3 года`; термин `«крафт-пакеты»` и потолки `30/50/20` суток; кнопка `«Написать технику в WhatsApp»` | Без даты годности → явный флаг `expirationUnknown: true` («Срок не указан»); нейтральные термины стерилизации; мессенджер из реально настроенных каналов клиники |
| **UI-примитивы и локаль** | `DenteMaskedInput.tsx:27-32,147-155`, `DenteSlider.tsx:60`, `charts/{DenteAreaChartImpl.tsx:60,DenteChartTooltip.tsx:294,DenteFunnelChart.tsx:154}`, `ExecutiveFinancialSummary.tsx:648,676`, `OnlineBookingChannelsTable.tsx:95,274`, `DocumentSmsSigningPanel.tsx:167` | Дефолт `RU` / `+7 (___) ___-__-__` / `+7 999 123-45-67`; `toLocaleString("ru-RU")`; суффикс `" шт."` | Локаль/формат телефона/чисел/единиц из `clinicLocale` (E.164, `Intl.NumberFormat`); `+7` — только для `country === "RU"` |
| **Таймзона** | `periodMapping.ts:21`, `taxCertificateEngine.ts:220` | Жёсткий fallback `"Europe/Moscow"` | Единый `DEFAULT_CLINIC_TIMEZONE` / реальная таймзона клиники (иначе сдвиг границ года/суток в Самаре/Владивостоке) |
| **Налоговые режимы РФ** | `paymentsAndTax` (УСН/ОСНО/ПСН/НПД, ООО/ИП, КНД 1151156, лимит `150 000 ₽` код 01) | Привязка к логике ядра и карточке масштаба | Строго внутри `jurisdiction-pack` РФ (`country === "RU"`), полностью скрываются для не-RU клиник (`KZT`/`UZS`/`AED`/`EUR`/`USD`) |

### 6.1. Новые догмы и несостыковки из `Audit38-RO` (`2027-01-02`, `OPEN` — пиры `B535..B542` в работе)
| Узел | `[ФАЙЛ:СТРОКА]` (`Audit38-RO`) | Что сломано | Целевое поведение |
|---|---|---|---|
| **`/setup/init` vs `one_chair`** | `registrationRoutes.ts:222-234,388,430-467` | Создаёт организацию с дефолтом БД `clinic_mode = "one_chair"`, но тут же вставляет **2 кресла** («Кабинет 1 (Терапия)» / «Кабинет 2 (Хирургия)») и **0 кассовых ящиков** | Явный `clinicMode` + `chairCount`, создание кассы `"main"`, нейтральные имена («Кабинет 1», «Кабинет 2») |
| **`solo_doctor` без `one_chair`** | `patients/crudRoutes.ts:624-662` | Послабление `patientFieldRequirements` смотрит только `clinicMode === "solo_doctor"`, игнорируя `one_chair` | Проверять реальный профиль команды/масштаба (`08U`) |
| **Дефолт тарифа `"optimum"`** | `statusTreatmentPlanHandler.ts:68,147,298` | Утверждение одиночного/базового плана без явного `selectedTier` ставит `"optimum"` и пишет `₽` в `auditEvents.reason` | Сохранять `planToLock.alternativeTier ?? null` и валюту клиники |
| **Шаблон ДР «бонус 1 000 ₽»** | `whatsAppChatTemplates.tsx:94,105,193,221` | Шаблон поздравления обещает пациенту **«бонус 1 000 ₽ в течение 30 дней»** без программы лояльности; `yandex.ru/maps` и `0 ₽` | Подтягивать реальные условия лояльности клиники; выбор карт по региону; `amountKopecks > 0n` |
| **Личные настройки `403`** | `uiPreferencesRoutes.ts:52-60` | `PUT /api/settings/preferences` требует `settings.write` → врач/ассистент не может сохранить свою тему и фильтры | Разрешить каждому сотруднику писать свои личные `uiPreferences` |
| **Буфер обмена `"default-chair"`** | `scheduleClipboardRoutes.ts:67,366-380` | Разрешает `"default-chair"` и выбирает кресло `.limit(1)` без `ORDER BY` | Автовыбор только при 1 активном кресле, иначе `409` |
| **Статус `B534`/`B525` (`Audit37` закрытия)** | `familyGroupWriteRoutes`, `portalFamilyRoutes`, `proactiveAlertsRepository`, `sanpin`/`ztl`, `CabinetTaxSheet` | — | **✅ Закрыто в `Wave52`:** `isPrimaryPayer ≠ canSpendFamilyWallet`, явные `targetRoles`, убраны «крафт-пакет» и WhatsApp в `ztl`, скрыты РФ-блоки на не-RUB (`CabinetTaxSheet/Tab`) |

### 6.2. Догмы и ловушки из `Audit39-RO` (`2027-01-02`, `Batch544+` очередь)
| Узел | `[ФАЙЛ:СТРОКА]` (`Audit39-RO`) | Что сломано | Целевое поведение |
|---|---|---|---|
| **0 кресел → авто-INSERT `"Кресло 1"`** | `appointmentDefaults.ts:35-84` | При `0` активных кресел выбирает неактивное или тихо вставляет `clinics` + `"Кресло 1"` | Возвращать `undefined` → честный `400/409` с кнопкой «Добавить кабинет» |
| **`dbChairs.length <= 1` = solo** | `scheduleWorkplacesRoutes.ts:76,121,159` | Смешивает `0`/`1` кресло с `solo_doctor` | Читать `team.format`/`clinicMode`, отдельно `workplacesCount === 0` |
| **Дефолты смен `"08:00"`–`"20:00"` / `30` м** | `scheduleDoctorShiftsRoutes.ts:289-330` | Вшитый график филиала и буфер переезда `30` мин | Брать из настроек графика филиала |
| **Строковое `"Все кресла"`** | `scheduleTimeReservationsRoutes.ts:35` | Поиск технологических резервов по имени, а не `UUID` | `chair_id UUID NULL` (`DDL 0365+`, `NULL` = все кресла) |
| **«Быстрый прием» `60` мин** | `visitQuickRoutes.ts:64-99` | Не-анонимная карта `"Быстрый прием"` + `60` мин мимо `clinic_schedule` | `isAnonymous: true`, длительность из графика, опц. `chairId`/`durationMinutes` |
| **РФ-примеры в `bm25ToolDiscovery`** | `bm25ToolDiscovery.ts:673,696,714,717` | `+79991234567`, `+03:00`, `A16.07.002`, `"Иванов Иван Иванович"` | Нейтральные примеры / под юрисдикцию клиники |
