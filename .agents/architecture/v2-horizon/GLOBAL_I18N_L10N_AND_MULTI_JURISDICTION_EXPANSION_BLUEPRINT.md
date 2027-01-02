# 🌍 ГЛОБАЛЬНАЯ ИНТЕРНАЦИОНАЛИЗАЦИЯ (`i18n / l10n`), МУЛЬТИ-ЮРИСДИКЦИИ И МЕЖДУНАРОДНОЕ МАСШТАБИРОВАНИЕ (`СНГ → ЕС / UK → MENA → US / GLOBAL`, `I1–I5`)

> **Статус документа:** Мастер-чертёж глобального масштабирования (`I1–I5`, поверх текущей базы РФ и `V3-B4 DDL 0321` + `0343`).
> **Срез `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `B617` `9f8685d622` ✅, `B612` `b561fa5292` ✅ + `Audit60-RO F-05/F-14/F-15`):**
> - **✅ В `HEAD = 3d9be9f536` (`Wave60`):** **`Batch617` (`9f8685d622`, `34` ф.)** — `selectedTier: null`, проброс `countryCode` в web-бронировании/портале/семейном виджете, **`formatPhoneInputForLocale` + `00`** (`phoneSample.ts`, `i18n/index.ts`), нейтральный **`shiftMobileTabRental` → «Аренда ({amount})»** (`de-DE`/`en-US`/`es-ES`/`kk-KZ`/`ru-RU`; `ar-AE`/`uz-Latn-UZ` уже нейтральны), `4` исправления «ё». **`Batch612` (`b561fa5292`)** — Day-1/пресеты/`uiPreferencesConstants.ts`.
> - **🔴 Открыто (`Audit60-RO F-05/F-14/F-15` + хвосты `B617`/`B612`):**
>   * **`F-05` [Major] E.164 рассинхрон:** `booking-server` `8..15` vs `publicBookingSchemas.ts:52-71` `10..15` vs `smsTransport.ts` `11..15` (с авто-подстановкой `79...`).
>   * **`F-14` [Critical]:** RU-маска `+7 (` в `deploy/services/booking-server/public/{booking,patient}/app.js` блокирует не-RU номера.
>   * **`F-15` [Major] (`>40` не-RU утечек):** `₽`/`ru-RU`/`+7`/`Europe/Moscow` (`channelsSchema.ts:440` `.default("Europe/Moscow")`, `bankInstallmentEngine.ts:86,196,198,310`, `patientFriendlyBilling.ts:410,441,444`, `callerLookupService.ts` `"0 ₽"` при `found: false`, `publicBookingSchemas.ts:71` «РФ»).
>   * **`B617` хвосты:** **`apps/api/src/routes/portal/portalUtils.ts:327`**, **`loadPublicClinicInfo`** (`apps/api/src/routes/publicBooking/publicBookingHandlers.ts`) без `countryCode`, `9` ф. `patients/` + **`BookingContactsFormFields.tsx:54`** (`placeholder="+7 (999) 000-00-00"`), **`shiftKpiNetSublease`** (`nav.ts:454-455`) и **`shiftKpiOpenSubleaseAct`** (`nav.ts:458-459`) — слово «субаренда» во всех `7` локалях `nav.ts`!
>   * **`B612` хвосты:** `ClinicLaunchWizard.tsx:402`/`wizardAiPreviewParser.ts:200` (не прокидывают `countryCode` в `inferRussianTimezoneFromClinicRequisites`), `uiPreferencesConstants.ts:183-195` (только `ru` в `uiLanguageOptions` при `{ ru, en }` в `uiLanguageLabels`, + `"включен"`/`"остается"`), `chairDoctorDutyAssignmentWave60.test.tsx:351` (`"создается"`).
>
> **Срез `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B560` `a53421d5e5` ✅, `B561` `620c5b86e4` ✅, `B563` `f85764219c` ✅, `B565` `9e3d120ea6` ✅, `B566` `7e9ce163e5` ✅, `B568` `8bc3756549` ✅, `B573` `f202bd9dd6` ✅):**
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B561` (`620c5b86e4`, `14/14 mut`)** — E.164/`00`/страна в `phoneNormalization` и `npsSurveyEngine`, RU-гейт 10-значного fallback в portal/login/booking/bots/`rateLimit`/`publicTokenResolver`, **`org.countryCode` + `canonicalizeTranslit` + окончания прилагательных + Unicode `\p{L}` + строгий DOB** в `fioMatcher`, снос слепого `docTypeCode="21"` (`409/422`), фикс импорта `resolveValidIanaTimeZone` в `taxCertificateEngine`; **`B560` (`a53421d5e5`)** — foreign E.164 search, лимит `250B/64KiB` + `win1251` warn в ШТРИХ-М, `recordAnamnesisHtml`; **`B565` (`9e3d120ea6`)** — `ISO_IR 144` в анонимайзере; **`B566` (`7e9ce163e5`)** — country-aware E.164 и Y-M-D в `importDataHelpers`; **`B573` (`f202bd9dd6`)** — сняты `10` `Europe/Moscow` фолбэков; **`B568` (`8bc3756549`)** — `2` diff-scoped AST-гарда (`Europe/Moscow`, `phone_slice_last_10_truncation` delta ratchet).
> - **Живые счётчики non-test (`HEAD = f202bd9dd6`):** **`resolveValidIanaTimeZone(..., "Europe/Moscow")`** = **`0f/0h`** (`API`/`WEB`); сырой **`Europe/Moscow`** = `API 18f/24h | WEB 7f/8h | shared 11f/16h`; **`.slice(-10)`** = **`API 28f/36h | WEB 10f/10h | shared 6f/7h`** (`B568` ratchet: `41` в `32` ф.).
> - **🔴 Открыто (`Wave56`):** `packages/shared/src/documents/ndfl/xmlBuilderCore.ts:204,242,655,723` (`|| "21"`) + `ndflXmlGenerator.ts:179,194` (`docTypeCode: "21"`); `apps/api/src/services/patients/duplicateFuzzyMetrics.ts:108,115` (`slice(-10)`); `packages/shared/dist` протух (`123` устаревших, вкл. `B561` shared!); `formatPhoneRu` в `TelephonyStudioModal.tsx:17,314,365,417,525`; `inventoryReorderEngine.ts:750` (`localeCompare("ru")`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = 51fd27245b`, `DocsSync-Wave55` — `B554` `06c4a62435` ✅, `B555` `17bf268011` ✅, `B556` `3516c7724b` ✅, `B557` `913c771e73` ✅, `B559` `51fd27245b` ✅ + `Audit44-RO`):**
> - **✅ В `HEAD = 51fd27245b` (`Wave55`):** **`B554` (`06c4a62435`)** — **`minorDigits`** (`cloudKktTypes.ts:416,452`) и `countryCode === "RU"` гейт в облачных ККТ; **`B555` (`17bf268011`)** — **RU-гейт `statutoryForms`/`taxDeductionCode`** (`420-ФЗ`/ЕГИСЗ `draft` до подписи), country-aware E.164 и Unicode `\p{L}` в `dualSourceMergeService`; **`B556` (`3516c7724b`)** — последний `resolveValidIanaTimeZone(..., "Europe/Moscow")` заменён на `DEFAULT_CLINIC_TIMEZONE` (`ScheduleCurrentTimeIndicator.tsx:52`); **`B557` (`913c771e73`)** — нейтральная маскировка **`maskPhoneLocaleNeutral`** (`apps/api/src/routes/marketingModules/marketingAttributionCalculator.ts:25,365`); **`B558` (`04fa2bd2e9`)** — `RFC5987` UTF-8 fallback и `clinicTimezone` в Docs Studio.
> - **🔴 Открыто (`Audit44-RO` + `B560..B567` `🚧 В РАБОТЕ`):** **`formatPhoneRu`** в **`apps/web/src/components/telephony/TelephonyStudioModal.tsx:17,314,365,417,525`** (не E.164!), **`fioMatcher.ts:294-298`** (`slice(-10)` — +1 к `33` ф. `Audit43-RO`!), **`phoneNormalization.ts:14-15,21-27,47-55,78`** (`+7`/`8→+7`/`sanitizeTelHref`), **`kktProtocolFraming.ts:183-194`** (потеря символов вне CP1251 → `?`), **`dicomAnonymizer.ts:696-702`** (`ISO_IR 144`/`100`), **`inventoryReorderEngine.ts:750`** (`localeCompare("ru")`), **`recordAnamnesisHtml.ts:7,25`** («прием»).
>
> *Предыдущий срез `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B549` `4c31c142a5` ✅, `B550` `da60af9aff` ✅, `B552` `d15730551b` ✅ + `Audit42-RO` & `Audit43-RO`):**
> - **🔴 Открыто из `Audit43-RO` (`ROT-AUDIT43-08/10/11`, `Batch560`):** **`packages/shared/src/telephony/phoneNormalization.ts:14-15,21-27,47-55,78`** (слепой `+7` на 10-значных и `8→+7`, 7-значный `fuzzyMatchPhone`, `sanitizeTelHref` портит международные `tel:` в `20+` UI-компонентах) + **`slice(-10)` Blast-Radius `32` телефонных API (+1 безопасный `crawlerDaemon.ts:258` = `33` ф.) + `10` Web** (`portalAuthRoutes`, `portalAuthStore`, `portalFamilyRoutes`, `universalLoginHandlers`, `staffMutationRoutes`, `publicBooking*`, `telegramWebAppSessionHandlers`, `publicTokenResolver`/`rateLimit`, `botOutboundDelivery`, `patientSearchCore`, `crudRoutes`, `fioMatcher`, `telephonySecurity`, `rfVpbxTypes`); **`kktProtocolFraming.ts:183-194`** (немая потеря символов вне CP1251 → `?`); **`recordAnamnesisHtml.ts:7,25`** («прием» → «приём», RU-only).
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B549` (`4c31c142a5`, `9/9 mut`)** — экспортированы SSOT `SAMPLE_TIME_INSTANT` и `formatFriendlyTimeZoneLabel` (`dateTimeUtils.ts`), `Intl` локаль в `AnalyticsReportsOverviewSubtab`, полный E.164 в `duplicateScorer.ts`; **`B550` (`da60af9aff`, `11/11 mut`)** — все `15` `resolveValidIanaTimeZone(..., "Europe/Moscow")` переведены на `DEFAULT_CLINIC_TIMEZONE` (`apps/web/src` & `apps/api/src` non-test = **`0/0`**, включая WT `ScheduleCurrentTimeIndicator.tsx:52` `B556`!); **`B552` (`d15730551b`)** — локализованные примеры телефонов в `StaffAddForm`.
> - **🔴 Открыто (`Audit42-RO`, `B554`/`B555`/`B558`):** `cloudKktTypes.ts:411` (`kopecksToJsonRubleNumber` зашивает `2` знака — искажает `KWD`/`BHD` 3 и `UZS`/`JPY` 0 в 10–100×!); `dualSourceMergeService.ts:20-32,68-73` (`+7` на не-РФ `9*`, regex вырезает `қ/ң/ä/ö/ß/ar-AE` → нужен `\p{L}`); `patientMergeAndArchiveQuery.ts:61,127,190` & `staffValidation.ts:435-445` (`slice(-10)`, `+7`, двойной escape `е/ё`); `statutoryForms.ts` / `statutoryLegalFormsService.ts` (нет `countryCode === "RU"` гейта и `"+7 (___) ___-__-__"`); `taxXml.ts:314-318` / `useTaxDeductionCertificate.ts:39,58` (`409` `windows-1251` без выбора `encoding=utf-8` в UI); `signature.ts:164` (`8→7`); `useDocumentStudioSignAndIssue.ts:944,976` (UTC `.slice(0,10)`) & `DocumentsStudioModal.tsx:306` (`toLocaleTimeString` без `clinicTimezone`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B541` `c2e1dd8f45` ✅, `B539` `c50c7f89aa` ✅, `B536+540` `18064bed05` ✅, `B538` `d410e18425` ✅, `B523` `e50a0fc734` ✅, `6915bf61ac` guards ✅ + `Audit41-RO`):**
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B541` (`c2e1dd8f45`, `5/5 mut, 7/7 i18n`)** — привязка `DenteMaskedInput`/`DenteSlider`/чартов к локали и валюте (0 хардкода `RU`/`+7`/`ru-RU`/`шт.`), гейтинг RU-каналов и скрытие Яндекс/2ГИС для не-RU, `HYGIENE3500 → PROMO15`, `9` `Europe/Moscow → DEFAULT_CLINIC_TIMEZONE`, `services804nCount → catalogServicesCount`, midnight TZ фикс `periodMappingR30Mc7`; **`B536+540` (`18064bed05`)** — `10` `DEFAULT_CLINIC_TIMEZONE`; **`B539` (`c50c7f89aa`)** — локализация одонтограммы и `QuickClinicalInsertBar`; **`B538` (`d410e18425`)** — E.164 dedup без `slice(-10)` и E.164 PII mask; **`B523` (`e50a0fc734`)** — `phoneDisplayFormatters.ts` SSOT (`+49`); **`6915bf61ac`** — RU-pack exempt и `resolveValidIanaTimeZone` arg2 / `Intl Europe/Moscow` в гардах.
> - **📊 Точный живой скан non-test `apps/` (`2027-01-02`, `verify_wave53_counts.mjs`):**
>   * **`Europe/Moscow`:** `API=22f/28h | WEB=30f/35h`; в т.ч. **`resolveValidIanaTimeZone(..., "Europe/Moscow")`:** `API=1f/1h` (`ledgerIntegrityReconciler.ts:204`) | `WEB=15f/17h` (с многострочными вызовами!).
>   * **`slice(-10)`:** `API=34f/50h | WEB=10f/10h` (`duplicateScorer.ts:44` — WT `B549`).
>   * **`toLocaleString("ru-RU")`:** `API=22f/31h | WEB=111f/177h`.
>   * **RU-догмы (`УСН|ОСНО|ПСН|НПД|Инстаграм|yandex.ru|Субаренда|крафт-пакет|043/у|804н|257/у|ФФД 1.2`):** `API=70f/108h | WEB=106f/166h`.
>   * **`+7`/цены/промо (`+7 (|3 500|1 000 ₽|1000 ₽|HYGIENE3500`):** `API=19f/28h | WEB=65f/129h`.
>   * **Кандидаты `jurisdiction/RU`:** **`taxationModules/`** (`8` ф. / `129` кириллич. строк в `apps/web/src/components/settings/clinic/taxationModules/`), **`SnilsOmsFields.tsx:14-69`** (СНИЛС/ИНН/13%, используется в `PatientInsuranceSection.tsx:6,80`), `formatDoctorShortName` (`40+` ф. в `schedule/**`), `ClinicGeneralInfoSection.tsx:72-74` (WT `B549`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51`):*
> - **🔴 Новое `Audit37-RO` (`ROT-UI-MONOCULTURE-LOCALE-AND-PHONE`):** `DenteMaskedInput.tsx:27-32,147-155` (`RU`/`+7`), `DenteSlider.tsx:60`, `charts/{DenteAreaChartImpl.tsx:60,DenteChartTooltip.tsx:294,DenteFunnelChart.tsx:154}` (`" шт."`), `ExecutiveFinancialSummary.tsx:648,676`, `OnlineBookingChannelsTable.tsx:95,274`, `periodMapping.ts:21` / `taxCertificateEngine.ts:220` (`Europe/Moscow`), `DocumentSmsSigningPanel.tsx:167` (`+7 999 123-45-67`). См. также [`08U §6`](./08U_ORTHOGONAL_CLINIC_CAPABILITIES_AND_PRESETS.md).
> - **✅ Закрыто в `Wave51`:** **`B510` (`c698b28002`, `15` ф.) + `B515` (`a2718ec9b9`, `16` ф.)** — **`D-W3b` ЗАКРЫТ** (`KWD 3dp`, `UZS 0-display`, `JPY` integer, `RU_MONEY_MINUS`, `null` вместо `0`); **`B521` (`0e80277114`, `52` ф.)** — **`D-W3c` ЗАКРЫТ** (`rub_inventory = 0/0`, `rub_lab = 0/0`, `rub_settings = 3/4`); **`B519` (`0430c8ca99`, `17` ф.)** — `splitKopecks`, потолок НДФЛ код 01 = `150 000 ₽` (скрыт для не-RUB), `clinicTimezone`+`BigInt` в `chairDoctorOccupancyTally`, снят хардкод `RUB`/`+7`/`toLocaleString`.
> - **🔴 Остаток (`D-W4/D-W5`, живой скан `HEAD = 67e8dad8bb`):** `rub_web_all = 190 ф. / 424 х.` (`treatment-plans=23/35`, `visit=20/35`, `schedule=10/27`, `settings=3/4`), `ar-AE/clinical.ts:5-7` (`\u2066...\u2069`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B500`, `B501`, `B502`/`D-W3a`, `B503`, `B506`, `B507` ✅ + `Audit33-RO`/`Audit34-RO`):*
> - **✅ Закрыто в `Wave50` (`toLocaleString("ru-RU")` в `packages/shared/src/finance/` = `0`!):**
>   * **`B500` (`cea3f1c463`):** `commerceMl209` и `estimateHtmlRenderer` → `formatMinorMoney`. **`B501` (`959d891ef2`):** `HistoryFinancialSummary` тост и `useFamilyTopup`/`SpendMutation` (точный `BigInt KWD`) → `formatDisplayMoney`. **`B507` (`686958148d`):** `partialRefundEngine`/`treatmentBudgetEngine`/`treatmentPlanStages` → `formatMinorMoney`.
>   * **`B502` / `D-W3a` (`636c9b9abf`, `26` ф., `6/6 mut`):** `23` файла кассы/биллинга/счетов на `formatDisplayMoney`/`DenteMoney`/`getCurrencyInputMeta`/`parseNonNegativeMajorDraft`, добавлен **`formatMinorUnitsForInput`** (`0/2/3` знака + `BigInt > 2^53`), ASCII-пробелы для CP866 ленты, `RU_MONEY_MINUS`, `UZS step=0.01 vs display=0`.
>   * **`B506` (`d76d3a0d3a`):** **транслитерация `KZT`/`UZS`/`AED`/`EUR`/`GBP`/`USD`/`KZ`/`UZ` в CP1251 `financialReportPdfExporter.ts` без `?`**; RTL `inset-inline` в `responsive-860.css`/`touchBottomBarActions.css` (+ `B503`: `checkoutPaymentCapture.css`/`responsive-nav.css`).
> - **🟡 `IN PROGRESS (WT)` & `OPEN` (`D-W3b/c`):** **`B510`/`D-W3b` WT** (`26+` ф. finance/payroll/shift); **`D-W3c` `OPEN`** — живой скан non-test `₽|toLocaleString("ru-RU")`: **`inventory=9`, `lab=22`, `settings=13`** (`0` денежных `* 100`!; `dentalLabWorkflowExport.ts:202,211,232,255-257,271-272` UTF-8 BOM + `(руб)`/`₽`, `CorporateContractsPanel.tsx:544` `Math.round(bps/100)` `50.5%→51%`, `PieceRateDeductionInputs.tsx:52,75,98,99`); `ar-AE/clinical.ts:5-7` (`\u2066...\u2069`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B479`/`D-W1` ✅, `B481` ✅, `B485`/`D-W2` ✅, `B492` ✅, `B493` ✅ + `Audit32-RO`):**
> - **✅ Закрыто в `Wave49`:**
>   * **`B479` / `D-W1` (`79d8b5bb2a`, `23` ф., `6/6 mut`):** `20` файлов odontogram/schedule/patients/familyWallet/visit → `formatDisplayMoney` SSOT; добавлены **`getCurrencyInputMeta` и `parseNonNegativeMajorDraft`** (`KWD step 0.001`, `JPY step 1`, **`UZS step 0.01` vs display `0`**); сохранён `RU_MONEY_MINUS`.
>   * **`B485` / `D-W2` (`dd101134c3`, `24` ф., `5/5 mut`):** `23` файла portal/TG Mini App/documents/marketing/leads → `formatDisplayMoney`/`DenteMoney`/`getCurrencyInputMeta`, точный `BigInt` остаток в `CabinetTreatmentPlansTab`, `formatPlural` в `useMarketingRomiChannels`, динамическая валюта CSV.
>   * **`B493` (`2e9bc244d8`):** `PriceItemEditModal` и `StrictNumericDraftInput` → `getCurrencyInputMeta`/`formatMajorDisplayMoney`. **`B481` (`6f80517d36`)** & **`B492` (`a69a7b437a`):** RTL `inset-inline` в `overflowModalViewport.css` + сняты физические `left`/`right` и **`57 !important`** в legacy `patientPaymentCheckout`/`responsive-860` CSS. **`B487` (`54912773ee`):** `doctorRefundProcessor.ts` → `formatKopecksToRub`.
> - **🔴 Открыто (`ROT-D-W3-TRUE-SIZE` — T.A.R.S. переоценка `Audit32-RO`!):** старая оценка `Audit29-RO` «`D-W3`: ~20 ф.» занижена — реальный non-test остаток `₽`/`toLocaleString("ru-RU")` в `apps/web/src` = **`>180` файлов** даже после `B465`/`B479`/`B485`: **`D-W3a` (`23` ф. Касса/Биллинг/Рассрочки)**, **`D-W3b` (`26` ф. Финансы/ЗП/Смена/ДМС/Лояльность/Каталог, вкл. ограничение CP1251 `financialReportPdfExporter.ts`)**, **`D-W3c` (`39` ф. Склад/ЗТЛ/Настройки)** = **`88` ядра + `>100` вне ядра** (`D-W4/D-W5`). В WT `B500` **`IN PROGRESS`**: `packages/shared/src/finance/{commerceMl209/{xmlUtils,catalogBuilder}.ts,estimateHtmlRenderer.ts}` (`ru-RU`/`₽`). Остаётся `ar-AE/clinical.ts:5-7` (`\u2066...\u2069`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `B465` `0d63a15986` ✅ + `B471` `d01e6fb2a8` + `Audit29/30-RO`):*
> - **✅ `B465` (`0d63a15986`, `3/3 mut`):** `encodeCp866` переводит `U+00A0`/`U+202F` в ASCII-пробел; добавлен SSOT **`formatDisplayMoney.ts`**; `16` web-модулей (`MarketingCampaignLaunchControls` + `15`) переведены с жёстких `₽`/`toFixed`/`toLocaleString` на `minorDigits`-инпуты и BigInt комиссию *(нужна пересборка `packages/shared/dist/**`!)*.
> - **🔴 Открыто (`D-W1..D-W3` + `CP1251` + `B471` + `Audit30-RO`):** волны **`D-W1`** (`18` ф. врач/пациент/расписание), **`D-W2`** (`18` ф. портал/доки/маркетинг/воронка), **`D-W3`** (`~20` ф. касса/склад/ЗТЛ/настройки) — остатки `toLocaleString("ru-RU")`/`₽` с учётом `minorDigits` (`KWD=3`, `UZS/JPY=0`); **`financialReportPdfExporter.ts:88-90`** — ограничение **CP1251** ломает символы `₸`/`сўм`/`د.إ`; **`doctorRefundProcessor.ts:63-64`** (`B471` хвост: `kopecksToRubles(...).toLocaleString("ru-RU") ₽`); **`overflowModalViewport.css:38`** (`left` ломает RTL `ar-AE` → `inset-inline-start`); **`ar-AE/clinical.ts:5-7`** (Bidi `\u2066...\u2069`).

*Предыдущий срез `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `Audit26-RO` `ROT-I18N-BIDI-FLOAT` + `B447` `d8c606105e`):*
> - **✅ Подтверждённый паритет (`Audit26-RO`, `7` локалей × `10` нс):** `ru-RU`, `en-US`, `de-DE`, `es-ES`, `kk-KZ`, `uz-Latn-UZ`, `ar-AE` — идентично `1 288` ключ-строк на локаль (`338/17/22/45/732/12/9/65/14/34`), `0` кириллицы в не-КИР локалях, `0` утечек `₽`/`+7`/`ru-RU`/`54-ФЗ`/`804н`/`043/у`/`257/у`/`SNILS` в `6` не-RU словарях, `0` боевых `rtl:rotate-180`/`rtl:-scale-x-100` (SSOT `.dente-rtl-mirror-icon` в `rtlLogical.css:62`), `0` `required` на `ИНН`/`СНИЛС`/«Отчество» и `0` `/^\+7/` в `patients`.
> - **🔴 Открыто из `Audit26-RO` (`ROT-I18N-BIDI-FLOAT`):**
>   * **Bidi-инверсия в `ar-AE/clinical.ts:5-7`:** `notationFdi`/`notationUniversal`/`notationPalmer` без LRI/PDI `\u2066...\u2069` (эталон — `ar-AE/settings.ts:25-27`); расширить проверку Bidi-диапазонов в `scripts/check-i18n.mjs`.
>   * **`.toFixed(2) ₽` и `"ru-RU"` в печати/чеках/UI мимо `formatMinorMoney`/`minorDigits`:** `shiftClosingActTemplate.ts:41-64` (`12` вызовов, без `ё`), `escPosReceiptBuilder.ts:232-385`, `printDisposalAct.ts:79,82`, `printMaterialWaybill.ts:70`, `printMaterialWriteoffAct.ts:89,92`, `MarketingCampaignLaunchControls.tsx:48`, `patientMerger.ts:142` (без `ё`), `KktReceiptFeedbackCard.tsx:54`, `kktFiscalPipeline.ts:176,206`, `cashRegisterSplitsData.ts:132-139`, `Raster3dToothLayer.tsx:433` (`aria-label` зашит RU/FDI).
>   * **`apps/web/index.html:2,6,257`:** bootstrap `lang`/`dir` из сохранённой локали (сейчас до гидратации мелькает русский `title` и «Подготовка рабочего места»).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 26302e1b09`, `DocsSync-Wave44` — `B436` `7459eb43dd` ✅):* в `B436` проброшены **BCP-47** локаль и **TTS `lang`** в голосовом контуре; `16` правок копирайта `Audit19` закрыты в **`B447` (`d8c606105e`, `copy-slop 0/0`)**, `manifest.json:8` очищен от `"54-ФЗ"` в `B442` (отсутствуют `icon-192.png`/`icon-512.png`).
> *Предыдущий живой срез `2026-12-30` (`Wave32`, `HEAD = 4b672721c6`):*
> - **✅ `eabea4e95e` (`B310+B311`) & `cc482d558c` (`B313`):** проброс `clinicTimezone` в `DentalLabRegistryPanel.tsx` и `DentalLabStudioModal.tsx:205`; восстановлены `4` пропуска `ё` в `scheduleCatalogData.ts` (остаются `:60,63,65` `"Подтвержден/Завершен/Отменен"`).
> - **🟡 Открыто / WT (`не запушено`):** `B315` снизил `"Стоматологическая клиника"` в `apps/web/src` prod до **`48f/58h`** (`46f/54h` non-demo); открыты TZ-хвосты `useDentalLabStudioState.ts:789` (`isOrderOverdue(ord)` без `clinicTimezone`) и `ClinicalTasksHubRedTeam.test.tsx` (`clinicalTaskDeadlines.ts:27` уже принимает `clinicTimezone`).
> - **Hard Locks:** `DEFAULT_CLINIC_MODE`, `DDL 0365`, `DeepSeek 4.1`, `MINE-11`, `backups/`, PAT rotation, `gitleaks MISSING`.
>
> **Живой срез Wave 3 (`2026-12-29`, `HEAD = d40cf95168`, `7` локальных коммитов ждут TLS `schannel`/`openssl`, `Scout 843faefb` 1:1):**
> - **Счётчики долга (+ Топ-20 продовых файлов):** `₽` **`622/2057`**, `ru-RU` **`431/896`**, `localhost` **`39/62`**, `+7` **`150/290`**, `x-dente-*` **`98/300`**, `hidden md/sm:block` **`75/102`**.
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`5` `hidden md:block` компонентов):** `TreatmentPlansTab`, `HygieneStudioModal`, `GnathoTmjStudioModal`, `DoctorPayrollReport`, `OnlineBookingHeader`.
> - **Связанные открытые баги локализации/копирайта (`Scout 843faefb`):** `CbctMprGridMobileNav:51-54,76,154`, `sickLeaveStateDefaults:24,37-38` (`K10.2`), `hygieneCatalogData:291-308`, `dentalIcd10DurationNorms:12,15` (ungated).
>
> **Срез реализации `2026-12-28` (`fef167b51f`, `localization-and-inv-badge` R4 `ACCEPT` — `9.7 / 9.8 / 9.7`, `12/12` PNG `docs/proofs/localization-and-inv-badge/`):** в [`localePersistence.ts:643,649,655`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/i18n/localePersistence.ts#L643) закреплён единый Bidi-стандарт `shortLabel` с LRI/PDI изоляцией — **`\u206611–48\u2069`**, **`\u20661–32\u2069`**, **`\u2066UR1–LL8\u2069`** (в 1 строку на `390×844`: `45×44`, `44×44`, `61×44`, `overflowsParent=false`, `xOverflow=0/0`, `u44=0`, `ell=0`, мутант `revert_palmer_shortLabel_to_UR1` убит; `ClinicLocaleContext` / `ClinicLocalizationSettingsCard` / `ProfileLanguageSettingsCard` проверены на RU/AR-RTL Light/Dark). *Остаётся вне R4:* Bidi-диапазоны в `ar-AE/clinical.ts:5-7` и перевод оставшихся `8` вкладок `Settings` на `ar-AE`.
> *Ранее `2026-12-27 (Wave 2, HEAD = 63b015aa4e)`:* **`909972f5da`** закрыл **`check:i18n = 0/0`** по **`7` локалям** (включая `es-ES`). **Tailwind `rtl:`-ловушка:** вариант `rtl:rotate-180` отсутствует (`batch_search` = **`0`** живых остатков после R2 `95b61846`) — обязателен SSOT **`.dente-rtl-mirror-icon`** (`apps/web/src/i18n/rtlLogical.css:62`, кандидат в `Guard-Hardener-V20`). **Открытая очередь:** полный перевод тела **`ShiftView`** на `7` локалей; `DentaAssistantDrawer.tsx:562,1169` (`toLocaleTimeString("ru-RU")` без `clinicTimezone`).
> *Ранее `2026-12-27 (21:18)` (`HEAD = d6b246a825`, коммит `ced52ed751` `74` ф.):*
> - **Живой `node scripts/check-i18n.mjs` (`05d1bbbbe0`, Exit 1 — `63 → 2`!):** **`7` локалей (`ru-RU`, `en-US`, `de-DE`, `kk-KZ`, `uz-Latn-UZ`, `ar-AE` RTL, `es-ES`)** × `10` namespaces (`70` файлов, **`6 699` ключей**, **`7 469` ICU-проверок**, **`dict = 0`**, **`79` файлов `LOCALIZED_DOMAINS`**). Восстановлены `74` локализованных shell/auth/nav файла и словаря (`ced52ed751`), регрессии снижены **`63 → 2`**: остались только **`apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx`** (нет `useTranslation`/`useClinicLocale`/`t()`) и **`apps/web/src/workspaceShellModules/topBarModules/WorkspacePerspectiveSwitcher.tsx`** (нет `t()`, `2` сырые кириллические строки в JSX).
> *Ранее (`16:15`, `HEAD = 5e86eafbb8`):*
> - **Реально работает и зелёное (`npm run check:i18n` Exit 0):** **`7` локалей (`ru-RU`, `en-US`, `de-DE`, `kk-KZ`, `uz-Latn-UZ`, `ar-AE` RTL, `es-ES`)** × `10` namespaces (`70` файлов, **`6 664` ключей**, **`7 434` ICU-проверок**, **`79` файлов `LOCALIZED_DOMAINS`, `0` регрессий**). Исправлены `de-DE/auth.ts:93` (`Demo als {role} starten`), `ar-AE` `\u200F` (`WorkspaceTopBarActions.tsx:110,230`, `<bdi dir="ltr">`) и Unicode `\b` в `scripts/check-i18n.mjs` (`"apiñamiento"` не вызывает FP!).
> - **Покрытие (`node scripts/check-i18n.mjs --coverage --json`):** `totalFiles: 6 925`, `i18nFiles: 100 (1.4%)`, `rubleFiles: 364 (972)`, `plus7Files: 76 (121)`, `ruLocaleFiles: 375 (765)`, `rawCyrillicFiles: 2 639 (20 481)`.
> - **`es-ES` (`1d5f6e7b` W14+W15+W16 — `38` ф., `b488c28c35` + W16 готов к сливу, `37/37 ×2`, `build shared Exit 0`):** **`952` ключа**, **`CLINIC_LOCALE_CODES = 7`**, `ClinicLocaleCode` SSOT в `documentChainAndDmsSchemas` + `paymentRefundAndGeneratedDocSchemas`, **SMS + WhatsApp** `preferredLocale` + `clinicTimezone` (0 диагнозов в SMS), `tomorrowRemindersEngine/itemBuilder.ts` + `compiler.ts` (проброс `timezone`), `invoicesPrintHelpers.ts` (`formatMinorMoney` + `currencyCode`, `EUR` без `₽`), `DentePatientLocaleQuickSwitcher`, `chartFormatting` (запятая/`mil`/`mill.`), **5 Unicode-границ** в `scripts/check-i18n.mjs`. **Топ-10 длинных `es-ES` подписей (`390×844` риск `...`):** `nav.sterilization` (`26→14` `"Esterilización"`), `nav.handoffBackToPatient` (`26→14` `"Vista paciente"`), `nav.handoffTabConsent` (`23→14`), `nav.handoffTierSelected` (`23→7`), `nav.handoffSignConsentBtn` (`21→6`), `nav.pipeline` (`21→6`), `nav.lab` (`21→11`), `billing.printEstimate` (`20→13`), `nav.portal` (`19→6`), `common.readyBundles` (`23→8`), `nav.sterilizationShort` (`"Esteriliz."→"Ciclos"`). *P2 хвост:* `compiler.ts:82` `targetDateFormatted` + тосты `handlePrintInvoice`/`handlePrintAct` для не-RU UI врача + живой `390×844` `es-ES` PNG.
> **Цель:** Гарантировать, что **все новые модули закладываются без мёртвой привязки ядра к РФ/RUB/кириллице**, а сам продукт можно поэтапно вывести на рынки **СНГ (`KZ, UZ, BY, AM, AZ, KG, GE`), Европы (`EU/UK/TR`), Ближнего Востока (`UAE/SA/IL`) и Северной Америки/APAC (`US/CA/AU`)** — силами небольшой команды и **без переписывания 240+ таблиц PostgreSQL 18 и ядра React/Fastify с нуля**.
> **Главное конкурентное преимущество на Западе и в СНГ:** 90% западных и СНГ облачных CRM умирают при плохом интернете и держат клинику в заложниках облачной подписки (`Vendor Lock-In`). DENTE сохраняет свой главный ров: **Local-First Electron `.exe` (4 ГБ ОЗУ / HDD) + автономная работа у кресла + честная гибридная синхронизация + 3D DICOM/MPR + AI-диктовка без тормозов**.
> **Связанные SSOT-документы:**
> - [00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — диспетчер волн и линейный реестр DDL (исторический резерв `0345 INTL-01` ОТМЕНЁН: `0345` занят `W21+HYB-05` ✅, база `INTL` = `0343` ✅, `I3–I5` без собственного слота);
> - [05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md) — **ЖИВОЙ АУДИТ `2026-12-09` (`I18N-01..12`):** `6 077/8 266` (`74%`) файлов Web с кириллицей (`7` с `t()`), `1 973/2 554` (`77%`) файлов API с русскими строками, `4-Locale Context`, клиническая бомба `Universal #14 vs FDI #14` в голосе, `i18n_json` прайса/протоколов, 7 ловушек RTL (`LTR Island` + `Noto Sans Arabic`), `ICU Collation` + `search_folded_text`, `DST`, `Code-Switching STT`, `GDPR` vs 10-лет мед-архив;
> - [PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/PLATFORM_SCALE_5000_CLINICS_ACADEMY_AND_SRE_BLUEPRINT.md) — Cell-шардирование и гео-разнесение `cell_shards` по странам хранения ПДн;
> - [WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/WHITE_LABEL_BRANDING_PWA_AND_WEBSITE_EMBED_BLUEPRINT.md) — оформление под брендом клиники, динамические PWA (`/p/:slug/`, `/staff/:slug/`) и встраивание на сайт *(блокер `i18n`: `packages/shared/src/whitelabel/contracts.ts:111-112` и `manifestBuilderService.ts:55-56` пока фиксируют `lang: "ru"` и `dir: "ltr"` — снять в волне `BL-1` для `es-ES`/`en-US`/`ar-AE` RTL!)*;
> - [`_archive/FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/FINANCE_FISCAL_HYBRID_SYNC_AND_UPGRADE_SAFETY_BLUEPRINT.md) — `FiscalAdapter` и `PaymentFiscalSaga` (`✅ DONE`);
> - [`_archive/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/UNIVERSAL_CRM_MIGRATION_AND_SMART_IMPORT_BLUEPRINT.md) — Omni-Migrator 2.0 (`✅ DONE`).

---

## §0. Факт-аудит кодовой базы (Что уже заложено vs Какие РФ-гвозди мешают выходу)

Прежде чем строить планы экспансии, фиксируем реальное состояние живых файлов и число точек завязки на РФ:

| Слой / Узел | Живые файлы в репозитории (`[ФАЙЛ:СТРОКА]`) | Что уже готово для других стран | Что сейчас жёстко прибито к РФ (`Блокеры глобализации`) |
|---|---|---|---|
| **Организация и валюта PG18** | [auth.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/auth.ts#L71-L108), [v3b4AggregatorsAndCis.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/v3b4AggregatorsAndCis.ts#L203-L232) | В `organizations` (из `DDL 0321`) уже есть `currency_code`, `minor_unit_digits`, `display_fraction_digits`, `regulatory_profile`, `clinics.timezone`, `currency_exchange_snapshots`. | `CisCurrencyCode` ограничен 5 валютами СНГ (`RUB/KZT/BYN/UZS/AMD`); `clinics` содержит плоские РФ-колонки (`legal_inn`, `kpp`); нет `clinic_locale`, `country_code`, `tooth_notation`, `date_format`, `patient.preferred_locale`. |
| **Денежный движок (`money.ts`)** | [money.ts](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/money.ts#L1-L100) | Целочисленный `BIGINT`/`Kopecks` подход защищает от `IEEE-754` float drift в любой валюте мира. | Хардкод `* 100` / `.toFixed(2)` (`minorUnitDigits = 2` всегда!): ломает `0`-десятичные валюты (`JPY`, `KRW`, показ `UZS`/`AMD`/`KZT`) и `3`-десятичные валюты MENA (`KWD`, `BHD`, `OMR` — деление на `1000`!). ВUI-файлах `apps/web/src` и `packages/shared/src` десятки захардкоженных `"₽"` и `"ru-RU"`. |
| **Реестр настроек (`143` ключа)** | [packages/shared/src/settings/](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/settings/registrySearch.ts#L307) | 4-скоуповый движок настроек (`org -> clinic -> workstation -> user`) с быстрым поиском и RBAC. | **0** ключей для `country`, `locale`, `fallbackLocale`, `dateFormat`, `timeFormat` (`24h`/`12h`), `toothNotation` (`FDI`/`Universal`/`Palmer`), `taxIdSchema`. |
| **Зубная формула и коды** | [cda/](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/cda/generator.ts#L32-L35), [toothSpeechGrammar.ts](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/clinical/speech/toothSpeechGrammar.ts#L1-L40), [Wheeler SVG](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/odontogram/) | Вся клиническая логика внутри сидит на строгом стандарте **ISO 3950 (FDI)** (`11..48`, `51..85`) — идеальное каноническое внутреннее хранение! | Нет слоя отображения/ввода для **Universal (`1–32`, `A–T` — США)** и **Palmer (`UR/UL/LL/LR 1–8` — UK/Ирландия/Япония)**. Коды услуг привязаны только к прайсам РФ (`804н`) и МКБ-10; отсутствуют адаптеры **ADA CDT** (США), **GOZ/BEMA** (DE), **NHS UDA** (UK) и **HL7 FHIR R4**. |
| **Фискалка, эквайринг и ПДн** | [paymentFiscalSagaService.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/fiscal/paymentFiscalSagaService.ts), [clinicalRules/](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/) | Саги оплаты (`PaymentFiscalSaga`) и `ClinicSecretVaultService` уже отделены от приёма у кресла. | В коде присутствуют только ККТ РФ (`АТОЛ`, `Штрих-М`), НДС 5/7/22%, СБП/Сбер, `СНИЛС`, `КНД 1151156`, `ЕГИСЗ CDA R2`, `МДЛП 10531`. Нет нейтральных интерфейсов под **Stripe / Adyen / SEPA / Kaspi / Payme / Peppol / ZATCA / German TSE / GDPR Delete / HIPAA BAA**. |
| **UI, локали и RTL** | [apps/web/src/](file:///C:/Clinic_MVP/dental-crm/apps/web/src/styles/index.css), [packages/shared/src/](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/) | `6`-слойный CSS DAG, `DentePrintEngine`, `<DenteButton>` UI Kit — отличный фундамент без каскадного хаоса. | Сотни строк UI написаны инлайново на русском языке без словарных ключей; местами встречаются левые/правые физические отступы (`ml-`/`mr-`/`left-`/`right-`) вместо CSS Logical Properties для **RTL (`ar`, `he`)**; ручная плюрализация вместо `Intl.PluralRules`. |
| **On-Device & Cloud AI / STT** | [apps/api/src/speech/](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/), [clinicalTriageEngine.ts](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/ai/clinicalTriageEngine.ts) | `Whisper-large-v3-turbo` и `Gemini Audio / Live BiDi` изначально мультиязычны; `toothGrammarSsot` можно расширять грамматиками языков. | Промпты и парсеры `Tier 0` заточены строго под русский стоматологический лексикон (`кариес зуба тридцать шесть`, `артикаин`). Названия РФ-приказов в исторических текстах CDA/доков мешают чистому переводу. |

---

## §1. Карта рынков и регуляторно-языковых пакетов (`CountryCompliancePack`)

Выход в мир не должен быть абстрактной «поддержкой 100 языков сразу». Каждый регион открывается подключением типизированного пакета **`CountryCompliancePack`**, где **`ru_default` остаётся эталонным первым драйвером (никаких регрессий для текущих клиник РФ!)**:

| Эшелон / Рынок | Страны и коды (`ISO 3166-1`) | Языки (`BCP 47`) | Валюты (`ISO 4217` + `minorDigits`) | Зубная нотация (UI) & Коды | Фискалка, Платежи & Медправо (`Adapters`) |
|---|---|---|---|---|---|
| **Волна A: СНГ и Закавказье** *(минимальный порог входа, общие привычки врачей)* | `KZ`, `UZ`, `BY`, `AM`, `AZ`, `KG`, `GE` | `ru`, `kk`, `uz` (lat+cyr), `be`, `hy`, `az`, `ky`, `ka`, `en` | `KZT` (`2`), `UZS` (`2`/`0` display), `BYN` (`2`), `AMD` (`2`/`0`), `AZN` (`2`), `KGS` (`2`), `GEL` (`2`) | **FDI** (`11–85`), МКБ-10 (с локальными прайсами) | **KZ:** WebKassa / ReKassa ОФД, Kaspi QR / Halyk, Damumed/eGov; **UZ:** Soliq OFD.uz + GNK QR, Payme / Click / Uzum, DMED, ПИНФЛ; **BY:** СККО, ЕРИП, УНП; резидентность ПДн локальных ДЦ. |
| **Волна B: Турция, MENA и Израиль** *(бум медтуризма и дорогих имплант-центров)* | `TR`, `AE`, `SA`, `IL`, `QA` | `tr`, `en`, `ar` (**RTL!**), `he` (**RTL!**), `ru` | `TRY` (`2`), `AED` (`2`), `SAR` (`2`), `ILS` (`2`), `KWD`/`BHD` (**`3` знака!**) | **FDI** + переключение под экспатов/врачей, ICD-10 | **UAE/SA:** VAT 5%/15%, **ZATCA Phase 2 e-Invoicing** (Саудовская Аравия, QR + XML UBL 2.1), Stripe/Telr/Mada/Tabby BNPL, **Emirates ID**, ADHICS/NABIDH (Дубай); **TR:** e-Fatura/e-Arşiv, İyzico; мультиязычный пациентский счёт/PDF (`врач на EN/AR -> пациент на RU/DE/EN`!). |
| **Волна C: Европа и UK** *(высокий чек, жёсткий GDPR)* | `DE`, `AT`, `CH`, `PL`, `ES`, `FR`, `IT`, `GB`, `Baltics` | `en`, `de`, **`es` (`es-ES` уже заведена — в `apps/web/src/i18n/dictionaries/` `7` локалей: `ru-RU`, `en-US`, `de-DE`, `es-ES`, `kk-KZ`, `uz-Latn-UZ`, `ar-AE`, `1 288` ключ-строк/локаль, `Audit26-RO`)**, `fr`, `it`, `pl`, `lt`, `lv`, `et` | `EUR` (`2`), `GBP` (`2`), `CHF` (`2`), `PLN` (`2`) | **FDI** (ЕС) / **Palmer + FDI** (UK), ICD-10, **GOZ/BEMA** (DE), **CCAM** (FR), **NHS UDA** (UK) | **Stripe + SEPA Direct Debit + Adyen + Klarna/Alma**; **Peppol BIS 3.0 / EN 16931** B2B/B2G счета (EU ViDA); **TSE (`KassenSichV`)** (DE); **NF525** (FR); **GDPR** (EU/UK Cell-регион `eu-fra`, Art. 15/20 Portable Export, Art. 17 Anonymize vs Statutory Clinical Hold 10–25 лет!). |
| **Волна D: США, Канада, Австралия / APAC** | `US`, `CA`, `AU`, `SG`, `JP` | `en-US`, `es-US`, `fr-CA`, `ja` | `USD` (`2`), `CAD` (`2`), `AUD` (`2`), `SGD` (`2`), `JPY` (**`0` знаков!**) | **Universal (`1–32`, `A–T`)** + FDI switch! **ADA CDT** коды, **ICD-10-CM / SNODENT** | **HIPAA** (BAA, шифрование полей PHI, `audit_events` access log каждого просмотра карты!), **ADA EDI 837D** (страховые клиринги США), **State Sales Tax** (если применимо к товарам гигиены), **Stripe / Square / CareCredit**, адреса `ZIP + State`, телефон NANP (`+1`), `12h AM/PM` + `MM/DD/YYYY`. |

---

## §2. Пять несущих архитектурных законов Global-Ready Ядра (Закладываем УЖЕ СЕЙЧАС)

Правило для всех разработчиков и субагентов на каждый день: **даже пока мы закрываем продуктовые волны РФ, запрещено вбивать РФ-гвозди в общее ядро `@dental/shared`, общие UI-компоненты и общие таблицы БД.**

### Закон 1. Ядро наднационально — Страна подключается строго через `CompliancePack` (`Plugins, not If/Else`)
- **ЗАПРЕЩЕНО** писать в UI или бизнес-логике `if (country === "KZ") ... else if (country === "DE") ...`.
- Все страновые правила описываются декларативным контрактом **`CountryCompliancePack`** в `@dental/shared/src/intl/countryPackContracts.ts`:
  ```ts
  export type ToothNotation = "fdi" | "universal" | "palmer";
  export type TextDirection = "ltr" | "rtl";
  export type TaxMode = "none" | "vat_inclusive" | "vat_exclusive" | "sales_tax_line";

  export interface CountryCompliancePack {
    readonly countryCode: string;           // ISO 3166-1 alpha-2 ("RU", "KZ", "DE", "AE", "US")
    readonly defaultLocale: string;         // BCP 47 ("ru-RU", "kk-KZ", "de-DE", "ar-AE", "en-US")
    readonly supportedLocales: readonly string[];
    readonly defaultCurrency: string;       // ISO 4217 ("RUB", "KZT", "EUR", "AED", "USD")
    readonly defaultToothNotation: ToothNotation;
    readonly codingSystems: readonly ("ICD-10" | "ICD-11" | "CDT" | "GOZ" | "BEMA" | "NHS_UDA" | "RF_804N")[];
    readonly taxMode: TaxMode;
    readonly defaultTaxRatesBps: readonly number[]; // e.g., [0, 500, 700, 1900, 2000, 2200]
    readonly phoneDefaultCountry: string;   // Для E.164 парсера (libphonenumber-js)
    readonly orgTaxIdSpec: IdentityFieldSpec;     // ИНН vs БИН vs VAT-ID vs EIN vs TRN
    readonly patientGovIdSpec: IdentityFieldSpec; // СНИЛС/Полис vs ИИН vs ПИНФЛ vs Emirates ID vs SSN-last4
    readonly statutoryRetentionYears: { readonly medicalRecord: number; readonly radiology: number; readonly financial: number };
    readonly privacyFramework: "fz152" | "gdpr" | "hipaa" | "uae_pdpl" | "kz_pd";
    readonly fiscalDriver: "rf_54fz" | "kz_webkassa" | "uz_soliq" | "de_tse" | "sa_zatca" | "eu_peppol" | "invoice_only";
    readonly govExchangeDriver: "rf_egisz" | "kz_damumed" | "uz_dmed" | "fhir_r4" | "none";
  }
  ```
- **Где сидят порты (`apps/api/src/ports/jurisdiction/`):**
  - `FiscalPort` (`issueReceipt`, `issueRefundReceipt`, `pollAsyncStatus`, `issueCorrection`) — РФ 54-ФЗ лишь одна из реализаций (`Rf54FzFiscalAdapter`), рядом подключаются `KzWebkassaAdapter`, `UzSoliqOfdAdapter`, `DeTseAdapter`, `SaZatcaAdapter`, `NoopInvoiceOnlyAdapter`.
  - `PaymentRailsPort` (`createCheckout`, `createQrLink`, `verifyWebhook`, `issueRefund`) — СБП/Сбер РФ живут как драйверы наравне с `StripePaymentAdapter`, `KaspiPayAdapter`, `PaymeClickAdapter`, `SepaDirectDebitAdapter`.
  - `HealthExchangePort` (`exportClinicalSummary`, `importReferral`) — канонический **HL7 FHIR R4 Bundle (`Patient`, `Encounter`, `Condition`, `Procedure`, `Observation`, `ImagingStudy`)** для Европы/США/СНГ/Дубая, и от него транслятор в локальный `EGISZ CDA R2` РФ или `DMED` / `Damumed`!
  - `TaxDeductionOrClaimPort` — РФ `КНД 1151156`, а для US — `ADA EDI 837D` / Superbill PDF, для DE — `HKP (Heil- und Kostenplan)` для GKV/PKV!

### Закон 2. Универсальные минорные единицы (`MinorUnits BIGINT`) в `money.ts` — без хардкода `100` и `₽`
- В БД все новые денежные колонки именуем семантически нейтрально: `*_minor_units` (а существующие `*_kopecks BIGINT` исторически считаются алиасом минорных единиц валюты организации `organizations.currency_code` — переименовывать 300+ старых колонок НЕ требуется!).
- В [money.ts](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/money.ts) расширяем существующие функции (сохраняя 100% обратную совместимость `rublesToKopecks` / `formatKopecksToRub` для старых вызовов, чтобы не сломать ни один тест!) новым ядром **`MoneyCurrencySpec`**:
  - `CURRENCY_SPECS`: таблица всех мировых/СНГ валют (`RUB:2`, `KZT:2`, `UZS:2/0`, `BYN:2`, `AMD:2/0`, `USD:2`, `EUR:2`, `GBP:2`, `AED:2`, `SAR:2`, `TRY:2`, `JPY:0`, `KRW:0`, `KWD:3`, `BHD:3`, `OMR:3`).
  - `majorToMinorUnits(amount, currencyCode)` и `formatMinorMoney(minorUnits, { currencyCode, locale, displayFractionDigits })` на базе стандартного `Intl.NumberFormat(locale, { style: "currency", currency: currencyCode, minimumFractionDigits, maximumFractionDigits })`.
  - Компонент `<DenteMoney>` на фронте читает `currencyCode` и `clinicLocale` из контекста клиники (а не вставляет `" ₽"` строкой!).
  - В `check:ratchet` сохраняем запрет float-арифметики, а для новых файлов запрещаем голый литерал `"₽"` в JSX/форматтерах в пользу `<DenteMoney>` / `formatMinorMoney`.

### Закон 3. Каноническая зубная формула (`FDI`) в БД + Проекция нотаций (`FDI | Universal | Palmer`) на краях UI/Голоса/Печати
- **Хранение в PG18 и API — СТРОГО FDI (`11..48`, `51..85`)!** Это спасает всю одонтограмму Wheeler 2.5D, КЛКТ-сегментацию, планы лечения, сметы и AI-ассистента от расщепления БД.
- На уровне **слоя представления (`packages/shared/src/dental/toothNotationMapper.ts`)** вводится чистый биективный маппер:
  - `formatToothLabel(fdi: string, notation: ToothNotation): string` — например, зуб `11` отображается как `11` (FDI), `#8` (Universal US) или `UR1` / `1┘` (Palmer UK), молочный `55` -> `55` / `A` / `URE`.
  - `parseToothInput(rawToken: string, activeNotation: ToothNotation): string | null` — для голосового ввода, быстрого поиска и импортеров (`Open Dental` / `Dentrix` в Universal -> автоматически конвертируется в FDI при миграции!).
  - Поверхности зуба (`M, O, D, B, L` / `I`) в США и ЕС совпадают почти полностью (`F` Facial = `B` Buccal для фронта — добавляем алиас в словарь локализации).

### Закон 4. Двухконтурная интернационализация `i18n` (`Clinic Locale ≠ Patient Locale`) + RTL и Lazy Bundles
1. **Стек `i18n` с защитой ОЗУ (`4 ГБ`) и `.apk` (`8.81 МБ`):**
   - Используем проверенный лёгкий движок формата **ICU MessageFormat** (например, `@formatjs/intl` / `intl-messageformat` или `i18next` без тяжеловесных плагинов) с **типобезопасными ключами TypeScript** (компилятор `tsc` падает, если забыт параметр или опечатка в ключе перевода!).
   - **Разбиение словарей (Namespace + Dynamic Chunking):** в начальный бандл приложения попадает только базовая оболочка (`common`, `auth`, `nav`) активного языка; тяжёлые домены (`radiology`, `medlegal`, `settings`, `analytics`) подгружаются лениво; остальные языки загружаются с сервера по требованию — **0 байт лишней нагрузки на `.apk` и память слабых ПК**.
   - **Никаких зашитых падежей (`"3 согласия"`):** только ICU pluralization `{count, plural, one {# consent} other {# consents}}` / для `ru/uk/be` `{one/few/many/other}` / для `ar` 6 плюральных форм / для `kk/uz/tr` универсальная форма без ошибок!
2. **Двуязычный приём (`Doctor Locale` vs `Patient Preferred Locale`):**
   - Клиника задаёт `clinicDefaultLocale` (напр. `kk-KZ` или `en-AE`), каждый сотрудник может выбрать `staff.uiLocale` (напр. русскоязычный имплантолог в Дубае/Ташкенте работает в интерфейсе на `ru` или `en`), а у каждого пациента в `patients.preferred_locale` хранится язык общения пациента (`ar`, `de`, `kk`, `uz`, `en`, `ru`).
   - Сметы 3-Tier (`DentePrintEngine`), SMS/WhatsApp/Email триггеры, ИДС, напоминания и PWA под брендом клиники автоматически рендерятся **на языке пациента (`patient.preferred_locale`)** с указанием его валюты/пересчёта при медтуризме!
3. **RTL-готовность (`ar`, `he`) и CSS Logical Properties:**
   - На корневом `<html>` выставляется `dir={isRtlLocale(locale) ? "rtl" : "ltr"}` и `lang={locale}`.
   - В CSS DAG (`apps/web/src/styles/`) и новых компонентах вместо `margin-left` / `padding-right` / `text-left` / `border-l` применяются **CSS Logical Properties**: `ms-*`, `me-*`, `ps-*`, `pe-*`, `text-start`, `border-s` (Tailwind v4 уже поддерживает их из коробки с `0` накладных расходов!). Свайпы `BottomSheet` и одонтограмма (анатомический зеркальный порядок правая-левая челюсть неизменен в медицине!) защищены явно: зубная формула и 3D-вьюер всегда остаются `dir="ltr"`, зеркалируется только текстовый хром интерфейса!
4. **Локализованные адреса, имена, даты и телефоны:**
   - Телефоны парсятся и хранятся строго в **E.164 (`+7...`, `+998...`, `+49...`, `+971...`, `+1...`)** через `libphonenumber-js/min` (`~65 KB` lazy, вместо regex `^\+7`), с отображением по стране клиента.
   - ФИО: в РФ/СНГ это `Last First Middle (Отчество)`, в ЕС/US/UK — `First [Middle] Last` (без принудительного поля «Отчество» и без валидации кириллицы!). Добавляем helper `formatPersonFullName(person, nameOrderStyle: "family_first" | "given_first")`.
   - Адреса: свободный структурированный адрес `postalCode`, `regionOrState`, `city`, `streetLine1`, `streetLine2` + валидация ZIP/Eircode/Postleitzahl без завязки на КЛАДР/ФИАС!
   - Календарь: начало недели (`Mon` в Европе/СНГ vs `Sun` в US/IL/SA) через `Intl.Locale(locale).getWeekInfo()`, формат `24h`/`12h`, настраиваемый список праздников страны (вместо только производственного календаря РФ) для SLA и авторасписания!

### Закон 5. Мульти-региональное хранение ПДн и конфликт законов (`Residency + GDPR + HIPAA`)
1. **Control Plane vs Regional Tenant Cells (`dente_control_plane`):**
   - В таблице `cell_shards` (`PLATFORM_SCALE §2`) добавляем `country_code`, `data_residency_zone` (`ru-152fz`, `kz-law94`, `uz-zru547`, `eu-gdpr`, `uk-gdpr`, `uae-adhics`, `us-hipaa`) и `compliance_pack_version`.
   - Маршрутизатор по `cell_id` гарантирует: пациенты клиники в Германии физически никогда не покидают ДЦ Франкфурта (`eu-fra`), клиники в Казахстане — Алматы/Астаны (`kz-ala`), клиники в РФ — Москвы/СПб (`ru-msk`).
   - Для AI-шлюза (`ModelManifestV2`) флаг `rf_only` обобщается в **`dataResidencyStrictness: "strict_country_only" | "regional_dpa_zone" | "global_anonymized_relay"`**, запрещая нелегальный трансграничный трафик моделей (например, для РФ только РФ-хостинг/on-prem при строгом режиме, для ЕС — только EU-регионы `eu-west`/`eu-central` с подписанным DPA, для US — ZDR/BAA-эндпоинты)!
2. **GDPR «Право на забвение» vs Стоматологический закон хранения карты (10–25 лет) и HIPAA:**
   - Запрос пациента на удаление по GDPR Art. 17 **НИКОГДА** не делает тупой `DELETE FROM patients` (который уничтожит финансовый леджер, налоги и юридическую защиту врача при иске через 5 лет!).
   - Вводится 2-фазный **`GdprPatientErasureService`**:
     * Если нет неистёкшего законного срока хранения (`statutoryRetentionEndDate`) и долгов — криптографическая псевдонимизация ПДн пациента (`ФИО/телефон/email/адрес -> [REDACTED_GDPR]` + уничтожение персонального ключа поля), с сохранением обезличенных клинико-финансовых агрегатов;
     * Если срок медкарты ещё не вышел (напр., 10 лет по закону Германии/UK, 6 лет HIPAA, 25 лет РФ) — блокировка маркетинга/портала (`marketing_opt_out + portal_revoked + archive_legal_hold`) с честным автоматическим ответом пациенту с указанием законного основания и даты авто-очистки!
   - Под **HIPAA (США/глобальный Enterprise)**: обязательная запись в `phi_access_audit_logs` на **каждое чтение** карты/снимков пациента (`GET /patients/:id`, `WADO-RS`), авто-блокировка неактивного экрана (`screen_idle_lock_minutes`), и настройка `BAA` для всех внешних каналов (отключение обычных нешифрованных SMS с диагнозами — только zero-PHI ссылки в защищённый портал, как уже заложено в нашей архитектуре `323-ФЗ`!).

---

## §3. Расширение схемы БД и контрактов (историческое `0345 INTL-01` → фактически база `0343` ✅, новые таблицы `I3–I5` — слот по §1.2 `00_MASTER`; `FORCE RLS`)

Минимальное, неинвазивное расширение поверх существующих `organizations`, `clinics`, `patients` и `v3b4` (`0321`):

```sql
-- Слот 0345_intl_01_multi_jurisdiction_and_i18n.sql (поверх 0344 HYB-05)
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS country_code CHAR(2) NOT NULL DEFAULT 'RU',
  ADD COLUMN IF NOT EXISTS default_locale VARCHAR(16) NOT NULL DEFAULT 'ru-RU',
  ADD COLUMN IF NOT EXISTS tooth_notation VARCHAR(16) NOT NULL DEFAULT 'fdi'
    CHECK (tooth_notation IN ('fdi', 'universal', 'palmer')),
  ADD COLUMN IF NOT EXISTS name_order_style VARCHAR(16) NOT NULL DEFAULT 'family_first'
    CHECK (name_order_style IN ('family_first', 'given_first')),
  ADD COLUMN IF NOT EXISTS date_format_style VARCHAR(16) NOT NULL DEFAULT 'dmy_dot'
    CHECK (date_format_style IN ('dmy_dot', 'dmy_slash', 'mdy_slash', 'ymd_iso')),
  ADD COLUMN IF NOT EXISTS time_format_style VARCHAR(8) NOT NULL DEFAULT '24h'
    CHECK (time_format_style IN ('24h', '12h')),
  ADD COLUMN IF NOT EXISTS compliance_pack_overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE staff_users
  ADD COLUMN IF NOT EXISTS preferred_locale VARCHAR(16);

ALTER TABLE patients
  ADD COLUMN IF NOT EXISTS preferred_locale VARCHAR(16),
  ADD COLUMN IF NOT EXISTS gdpr_erasure_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS legal_retention_until DATE;

-- Гибкие налоговые/гос-идентификаторы клиники и пациента вместо только ИНН/КПП/СНИЛС
CREATE TABLE IF NOT EXISTS organization_tax_identities (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_id UUID REFERENCES clinics(id) ON DELETE CASCADE,
  country_code CHAR(2) NOT NULL,
  identity_kind VARCHAR(32) NOT NULL, -- 'ru_inn' | 'ru_kpp' | 'kz_bin' | 'uz_inn' | 'eu_vat' | 'de_steuernummer' | 'us_ein' | 'us_npi' | 'ae_trn'
  identity_value_encrypted TEXT NOT NULL,
  identity_masked TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Словарь страновых прейскурантных кодов поверх clinic service catalog (CDT / GOZ / CCAM / 804n / custom)
CREATE TABLE IF NOT EXISTS service_catalog_coding_mappings (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  service_item_id UUID NOT NULL REFERENCES service_catalog_items(id) ON DELETE CASCADE,
  coding_system VARCHAR(24) NOT NULL, -- 'RF_804N' | 'ADA_CDT' | 'DE_GOZ' | 'DE_BEMA' | 'UK_NHS_UDA' | 'FR_CCAM'
  external_code VARCHAR(32) NOT NULL,
  localized_names_json JSONB NOT NULL DEFAULT '{}'::jsonb, -- { "en": "...", "de": "...", "kk": "..." }
  default_tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_tax_rate_bps >= 0 AND default_tax_rate_bps <= 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, service_item_id, coding_system)
);

-- Все новые тенантные таблицы строго с ENABLE + FORCE ROW LEVEL SECURITY + dente_rls_tester!
```

*Плюс в `dente_control_plane`:* `cell_shards` получает `country_code CHAR(2)`, `data_residency_zone VARCHAR(32)`, `available_compliance_packs TEXT[]`; глобальные переводы и обновления `CompliancePack` версионируются без пересборки `.exe`/`.apk`.

---

## §4. Поэтапный план внедрения (`I1 → I5`) без торможения текущих волн

| Фаза | Скоуп | Что делаем практически | Машинный критерий приёмки (DoD) |
|---|---|---|---|
| **`I1` (`✅ DONE — Horizon-I1-GlobalFoundationAndIntlCore`, `07.12.2026`, `@dental/shared`)** | `@dental/shared`, `SETTINGS_REGISTRY`, AST-правила | Расширен `money.ts` (`CURRENCY_SPECS` `0/2/3` знака + `formatMinorMoney` / `majorToMinorUnits` + снос `as Kopecks`/`catch` в `formatCurrency`); добавлены `packages/shared/src/intl/*` (`CountryCompliancePack`, `formatPersonFullName`, `normalizeInternationalPhoneToE164`, `icuMessageEngine`, `dateAndLocaleFormatters`), `packages/shared/src/dental/toothNotationMapper.ts` (`FDI <-> Universal <-> Palmer`) и `localizationAndJurisdictionSettings` в `SETTINGS_REGISTRY`. | `shared build/tsc/typecheck:tests = 0`; `188/188 PASS` (`intlGlobalFoundation6G 12/12` + `money*` + `settingsRegistry` + `dentalFormulaSsot`), `0` регрессий в РФ-тестах. |
| **`I2` (`✅ DONE — Horizon-I2-I18nReactRuntimeAndLogicalCss`, `08.12.2026`, `946470cb` + `<ClinicLocaleProvider>` в `App.tsx`)** | `apps/web/src/i18n/**`, `App.tsx`, `styles/index.css`, `scripts/check-i18n.mjs`, `package.json` | Поднят типобезопасный lazy ICU `i18n` рантайм (`ru-RU`, `en-US`, `kk-KZ`, `uz-Latn-UZ`, `de-DE`, `ar-AE`, `54` чанка), Dual-Locale контур `staffUiLocale` vs `patientPreferredLocale`, `FDI \| Universal \| Palmer` во всех 32 зубах, `<ClinicalLtrBoundary>`/`<bdo dir="ltr">` + Logical CSS `@layer components`, подключён `<ClinicLocaleProvider>` в `App.tsx` и **AST-гейт `npm run check:i18n`** в `package.json`. | `check:i18n` PASS (`100%` parity + `0` `8x/8zg`), `i18nRuntime6G 7/7 PASS`, `i18nRtlBrowserXray 1/1 PASS`, `check:{buttons,css-tokens,ui-purity}` PASS, **`BlindCritic 06a80daf R2` 6/6 RTL+Mobile+Dark PNG ACCEPT**. |
| **`I3` (`СНГ Экспансия: KZ + UZ + BY + AM/GE`)** | `FiscalPort`, `PaymentRailsPort`, `Omni-Migrator` | Реализуем `KzWebkassaAdapter`, `KaspiPayAdapter`, `UzSoliqOfdAdapter`, `Payme/Click`, `Damumed`/`DMED` шлюзы; подключаем в `Omni-Migrator 2.0` (`M4–M7`) импорт популярных СНГ-систем (`1C`, `Damumed`, `MacDent`, `ArchiMed+`); локализуем `clinicLocale` + `patient.preferred_locale` печать/сообщения. | Сквозной интеграционный прогон оплаты и фискализации в тестовых песочницах KZ/UZ; корректный чек `UZS`/`KZT` в `MinorUnits`. |
| **`I4` (`Европа & MENA: GDPR, FHIR R4, Stripe/SEPA, Peppol, ZATCA, RTL`)** | `HealthExchangePort`, `apps/api`, `dente_control_plane`, UI RTL | Добавляем `HL7 FHIR R4` экспорт/импорт (`Patient`, `Encounter`, `Procedure`, `ImagingStudy`), `Stripe + SEPA` платежи, `Peppol BIS 3.0` / `DE TSE` / `SA ZATCA` адаптеры, 2-фазный `GdprPatientErasureService`, арабский/иврит `dir="rtl"` с `4-State RTL` приёмкой и EU/MENA Cell-подами (`eu-fra`, `me-dxb`). | Сертифицированный валидатор `FHIR R4` bundle = `0` ошибок; Chaos/GDPR тест подтверждает удаление ПДн без разрушения налоговой/клинической целостности; RTL-скриншоты без зеркальных сломов Wheeler/КЛКТ. |
| **`I5` (`US / UK / Global: Universal #1-32, CDT, HIPAA Audit, OpenDental/Dentrix`)** | `toothNotation`, `coding`, `HIPAA audit`, `Migrator` | Включаем переключение отображения одонтограммы и голоса на **Universal (`#1–32`, `A–T`)** и **Palmer**, адаптер кодов **ADA CDT / GOZ / NHS**, `phi_access_audit_logs` (чтение каждой карты), миграторы из **`Open Dental` (MySQL)** / **`Dentrix`** / **`Exact`** и глобальный сайт/Stripe-биллинг `dente_control_plane`. | Полный круг: импорт базы Open Dental (Universal #1..32) -> хранение в FDI PG18 -> план лечения в USD с CDT кодами -> отображение и печать пациенту в Universal (`#19`) с **0 расхождений**. |

---

## §5. Инварианты для всех команд прямо сейчас («Между делом, без торможения работы»)

Чтобы не пришлось потом переписывать уже созданное:
1. **В каждом новом UI-экране и печатной форме (`DentePrintEngine`):** суммы выводить только через `<DenteMoney>` / `formatMinorMoney`, даты — через форматтер с `clinicTimezone` и локалью, плюрализацию не склеивать ручными условиями для 3 падежей, а отступы в новом Tailwind/CSS писать через `ms-`/`me-`/`ps-`/`pe-`/`text-start`.
2. **В каждом новом сервисе БД и API:** никаких строковых зашивок `"RUB"`, `"+7"`, `"Россия"`, `"Europe/Moscow"` в бизнес-логике — читать `organization.currencyCode`, `clinic.timezone`, `organization.countryCode` (`RU` как дефолт на уровне профиля).
3. **В каждом новом маршруте платежей/документов/госинтеграций:** писать бизнес-транзакцию отдельно от конкретного провайдера через интерфейс-порт (`FiscalPort`, `PaymentRailsPort`, `HealthExchangePort`), чтобы РФ (`54-ФЗ`/`ЕГИСЗ`/`СБП`) была первым чистым адаптером, а не зашитой в `core`.
4. **В клиническом ИИ и голосе:** привязывать голос и подсказки к каноническим FDI/МКБ-10 идентификаторам и выносить фразы-триггеры в языковой словарь (`toothLexicon[locale]`), чтобы добавление английской, казахской, узбекской или немецкой речи расширяло словарь без переделки пайплайна Gemini/Whisper.

---

## §6. Анти-грабли глобализации (8 смертельных ошибок SaaS при выходе из РФ)

1. **НЕ ломать внутренний стандарт FDI ради Universal (`#1–32`)** — в БД всегда живёт FDI `11..85`; `Universal` и `Palmer` — строго маски ввода/отображения. Иначе сломаются одонтограмма, КЛКТ, сметы и статистика по зубам.
2. **НЕ делить все валюты на `100`** — для `KWD`/`BHD`/`OMR` это ошибка в `10×` на кассе, а для `JPY`/`UZS` лишние копейки ломают печать и фискальные чеки. Всегда читать `minorUnitDigits` из `CURRENCY_SPECS`.
3. **НЕ делать `DELETE FROM patients` под предлогом GDPR** — немедленно нарушит законы о сроках хранения медкарты (`10–25` лет) и уничтожит бухгалтерский след. Только 2-фазная крипто-псевдонимизация + Legal Hold до окончания срока.
4. **НЕ хранить клиентские ПДн ЕС/ОАЭ/США/СНГ в одном общем кластере в РФ** — регион Cell (`cell_shards.country_code`) выбирается при создании клиники необратимо (с переездом только через явный регламент экспорта).
5. **НЕ зеркалить (`RTL`) медицинские проекции** — правый и левый квадрант челюсти в одонтограмме и аксиальные/3D-проекции КЛКТ анатомически инвариантны на всех языках мира (`dir="ltr"` строго на холстах ЭМК и КЛКТ!).
6. **НЕ валидировать телефоны регуляркой `^(\+7|8)` и ФИО наличием Отчества** — 80% пациентов мира не имеют отчества, а коды стран `E.164` бывают от 1 до 3 цифр.
7. **НЕ перегружать `.apk` и 4 ГБ ПК десятками языковых словарей** — словари грузятся строго лениво по выбранному языку.
8. **НЕ смешивать язык врача и язык пациента** — врач-экспат в Дубае, Алматы или Берлине должен видеть интерфейс на привычном языке, а смета, СМС и ИДС пациенту обязаны выходить на языке пациента.

---

## §7. Безопасная стратегия постепенной миграции (100% RU-монолит -> Весь мир без поломки тестов)

Реальный факт проекта на `07.12.2026`: тысячи существующих компонентов React, сотни DTO/сообщений об ошибках Fastify и **20 000+ тестов** написаны на русском языке. Попытка за один PR «перевести всё через `i18next`» гарантированно сломает половину UI-тестов, `check:ui-purity` и развалит активный конвейер волн. Поэтому применяется **стратегия Strangler Fig (постепенного удушения хардкода без стопа разработки):**

1. **Что НЕ нужно переводить (правило разделения инженерного и пользовательского слоёв):**
   - **Комментарии в коде, внутренние логи разработки, внутренние тесты, архитектурные `.md` в `.agents/`:** остаются на одном рабочем языке команды (RU/EN) — это не влияет ни на клиента в Берлине, ни на клинику в Дубае.
   - **Внутренние enum-ключи в БД (`status = 'scheduled' | 'completed'`, `FDI '11'..'85'`):** уже на английском / международных стандартах и миграции не требуют.
   - **Ошибки API (`Fastify`):** бэкенд возвращает **машинный код ошибки (`code: "BOOKING_SLOT_TAKEN"`) + нейтральные `params: { startAt, doctorName }` + `message` fallback**. Клиент (`apps/web`) локализует сообщение пользователю по `code + params` в активной `uiLocale`!
2. **Трёхслойная перекладка UI-строк без массового слома тестов:**
   - **Слой А (Оболочка, Навигация, Модульные кнопки, Касса, Пациентский портал — первыми):** выносим тексты в `@dental/shared/src/i18n/dictionaries/<ns>/ru.ts` (исходная правда), а рядом `en.ts`, `kk.ts`, `uz.ts`, `de.ts`, `ar.ts`. Пока `ru.ts` совпадает с исходной строкой 1-в-1, **существующие тесты, проверяющие русский текст на экране в `ru-RU` окружении, не ломаются вообще!**
   - **Слой Б (Новые фичи и переделки):** любой новый экран/модал/печатный бланк (начиная с `I1/I2`) сразу пишет тексты через `t("ns.key", params)`, `<DenteMoney>`, `<DenteDate>` и логические отступы (`ms-`/`me-`), а тест проверяет, что `en` и `ru` оба дают валидный непустой рендер без сырых ключей вида `"patient.card.title"`.
   - **Слой В (Динамический контент из БД — прайс, шаблоны дневников, согласия):** названия услуг в `service_catalog_items`, шаблоны осмотров и печатные согласия получают опциональную колонку `localized_names_json JSONB` / `locale`, либо при создании клиники в конкретной стране сразу сидируются из стартового пакета страны (`seed_pack_en_us`, `seed_pack_de`, `seed_pack_kk`, `seed_pack_ru`).
3. **Контроль целостности переводов (`scripts/check-i18n.mjs` — будущий гейт в CI):**
   - Проверка **Parity**: каждый ключ из `ru` (канонический словарь) обязан существовать либо в целевом языке `en`, либо помечен как `wip` в статусе до перевода, без падения рантайма (`fallbackLocale: "en" -> "ru"`).
   - Проверка **ICU Placeholder Parity**: если в `ru` есть `{patientName}` или `{amount}`, то в `en`/`kk`/`de`/`ar` обязаны присутствовать **те же самые переменные** — иначе компилятор/скрипт валит сборку Exit Code 1!
   - Сохранение правил `check:ui-purity` (бан на канцелярит и дев-жаргон) адаптируется под `locale`: словари клинических формулировок хранятся по-человечески для врачей каждой страны (`Treatment Record`, `Behandlungsblatt`, `Медкарта приёма`).

---

## §8. Матрица DoD и Чеклист для каждого нового модуля / PR (Действует с `07.12.2026`)

| Проверяемый аспект | Запрещено с этого момента (`❌ Брак`) | Канонически правильно (`✅ Global-Ready`) |
|---|---|---|
| **Деньги в UI / shared / API** | `.toFixed(2) + " ₽"`, `/ 100`, `Math.round(x * 100)`, `ru-RU` гвоздями | `formatMinorMoney(minorUnits, { currencyCode, locale, displayFractionDigits })` из `money.ts` / `<DenteMoney>` |
| **Зубная формула** | Хардкод отображения строки `"36"` в обход форматтера / предположение что клиент не в US | Хранение в БД строго `FDI` (`11..85`), отображение/парсинг через `toothNotationMapper` (`fdi \| universal \| palmer`) |
| **Телефоны и Имена** | Regex `/^\+7/`, обязательное поле `Отчество`, проверка кириллицы в ФИО | Нормализация `E.164` (`normalizePhoneE164`), отображение `formatPersonFullName(person, nameOrderStyle)` |
| **Даты, время, неделя** | `toISOString().slice(0,10)`, зашитое `Пн–Вс`, `DD.MM.YYYY` гвоздями | `Intl.DateTimeFormat(locale, { timeZone: clinicTimezone })`, `dateFormatStyle`, `timeFormatStyle` (`24h`/`12h`), старт недели из локали |
| **Госинтеграции и Налоги** | Вызов АТОЛ/54-ФЗ/ЕГИСЗ/КНД прямо из ядра счёта/визита без интерфейса | Порт-адаптер (`FiscalPort`, `PaymentRailsPort`, `HealthExchangePort`), выбираемый по `organization.countryCode` / `regulatoryProfile` |
| **CSS & Вёрстка** | Новые жёсткие `ml-4`, `pr-2`, `left-0`, `text-left` в общих компонентах | CSS Logical Properties (`ms-4`, `pe-2`, `start-0`, `text-start`) + `dir="ltr"` строго на холстах Wheeler 2.5D / КЛКТ |
| **AI & STT** | Одиночная русская строка-триггер без словаря локали; трансграничный вызов без политики страны | Лексиконы по `locale` + маппинг в канонический FDI/МКБ-10; контроль `dataResidencyStrictness` в `ModelManifestV2` |

