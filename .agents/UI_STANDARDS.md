# 🎨 Web UI Standards, 3-Tier Architecture & Clinical Ergonomics

> **Срез `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B559` `60e06f2c8a` ✅, `waveD_r7` `e6d785a062` ✅, `B585` `b7ae3a4c66` ✅ + `Audit50/52-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B585` (`b7ae3a4c66`)** — **2FP `git rm AccessSecurityHero.tsx`**, `44×44px` close btns (`inventoryDrawerModal.css:63-64`, `shiftCashTransactions.css`), честная сводка смены, SSOT-цены хирургии; **`e6d785a062` (`B530 waveD_r7`)** — **только `059 KB`**; **`B559` (`60e06f2c8a`)** — `waveB_r5→r6`.
> - **📊 VisualQA (`r5/r6/r7`; локальных папок нет):** `waveC_r6` **ACCEPT `9.83`**, `waveD_r6` **`12/16` ACCEPT**, `waveD_r7` только `059`, `waveB_r6`, `waveA_r5`.
> - **🔴 Открыто (`Audit50/52-RO` + roadmap):** `11` inline JSX `backdropFilter` + CSS без `.low-spec-mode` (`modalBackdrop.css:34-39`, `inventoryDrawerModal.css:8-9`, `shiftCashTransactions.css:15-16`, `app-shell.css:213,238`) + `fade-up`/`fadeIn opacity:0` (`app-shell:190`, `shiftCashTransactions:17,123`, `inventoryDrawerModal:13,27`, `copilotStudio:438`, `modalBackdrop:15,30,42`); `ShiftOpsAlertsSection.tsx:114,179` (`font-mono`); `EgiszMonitor.tsx:116` (`manualVisitId` UUID input); **`DenteButton :where()` roadmap** (`dente_button_max_md_override_trap = 89/43`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B574` `9e73e11dd8` ✅, `B567` `9810500fea` ✅, `B568` `8bc3756549` ✅, `waveC_r5/r6` `c52897af66`/`cd5fff0ddc` ✅, `waveD_r5/r6` `5124504956`/`322a49ef99` ✅):**
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B574` (`9e73e11dd8`)** — `9` студийных/модальных CSS обёрнуты в `@layer components` (`767.98px`, подняты `@keyframes`, **`-25 !important`** в `mobileRadiology`/`surgeryHub`), `DocumentsStudioFooter` `max-md:hidden`/`md:hidden`, удалён дубль `diplomaSheet.css`; **`B567` (`9810500fea`)** — `doctorPayrollControls.css` в `@layer components` (`767.98px` + `6` dark тем); **`cd5fff0ddc` (`waveC_r6`) & `c52897af66` (`B552 waveC_r5`)** — снесён `fade-up`/`fadeIn opacity-0` flash (`583–652 KB` PNG поверх `--mesh-bg`), `RoleSelectorSegmentedBar → DenteSegmented`, тёмный контраст `DenteSegmented` (`2.10–2.45:1` трек / `6.81–9.59:1` текст), `touchHeaderControls.css` в `@layer components` `767.98px`; **`322a49ef99` (`waveD_r6`) & `5124504956` (`waveD_r5`)** — убраны рамки `.form-badge` на A4 EMR, KB без моб. `...`/Esc, Copilot light pill contrast; **`B568` (`8bc3756549`)** — AST-гард `dente_button_max_md_override_trap` (**`89` в `43` ф.**).
> - **🟡 В WT (`B559`/`B569`) & 🔴 Открыто (`Wave56`):** WT `B569` чинит `IncomingCallCapsuleBar`/`IncomingCallHeaderBar`; открыты **`IncomingCallPatientContextCard.tsx:41`** (`bg-amber-400 animate-ping`), **`LiveCallAudioVisualizer.tsx:109`** (`text-emerald-500`), **`TelephonyPopoverHistory.tsx:44`** (`text-emerald-500`), **`AccessSecurityHero.tsx`** (`2FP`-кандидат: `0` прод-импортов), **`2` ROI-кандидата гардов с живых PNG** (`DenteButton variant="ghost"` + `dente-segmented-tab--active-surface`; `animation: fade-up`/`fadeIn` на контейнерах экранов — в существующие скрипты без новых `.mjs`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = 51fd27245b`, `DocsSync-Wave55` — `B559` `51fd27245b` ✅, `B556` `3516c7724b` ✅, `c2c25dc669` ✅):*
> - **📏 Обязательный `@layer components` для модульных `.css` (`B559` `51fd27245b`):** любые локальные `.css` рядом с Tailwind-утилитами (`sm:hidden`, `min-h-[44px]`, `max-md:px-*`) **ОБЯЗАНЫ** быть обёрнуты в **`@layer components { ... }`** (эталон: `apps/web/src/components/telephony/styles/telephonyStudio.css:9`, снято `3 !important` и дубль pCTA!). Неслойный CSS тихо перебивает `@layer utilities` Tailwind v4 и ломает адаптив (`DISPLAY_VS_HIDDEN`).
> - **✅ В `HEAD = 51fd27245b` (`Wave55`):** **`B556` (`3516c7724b`)** — `002` шапка ПК `<=180px`, ось закрытия `20:00`, `32px` иконки, `MobileTabBar` light contrast via `color-mix`, `003` `<=900px`, `030` плоский border soup; **`B559` (`51fd27245b`)** — `waveB_r5` (`041/042/051/058`), честный `isAtsConnected` vs WS, 2-таб `DenteSegmented` в `HygieneStudioModal`, `recallHub` `--primary-text` + mask-fade; **`c2c25dc669`** — `dom-xray-probe.mjs` + `visualCaptureCli.mjs`.
> - **🔴 Открытые CSS/UI-хвосты (`B560..B567` `🚧 В РАБОТЕ`):** **`apps/web/src/components/payroll/styles/doctorPayrollControls.css:1-119`** (полностью неслойный CSS!), **`touchHeaderControls.css:8-11`** (`28px !important`), **`emrLayoutAndHeader.css:36-42`**, **`OrthodonticsStudioModal.tsx:319,322,331,334,337`** (5 табов `.ortho-tab-btn h-auto` без `multiline`), сырые `bg-emerald-500`/`400` точки АТС/WS (`TelephonySoftphonePopover.tsx:15`, `IncomingCallCapsuleBar.tsx:30-31`, `IncomingCallHeaderBar.tsx:33-34,42`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `d86fd0204f`, `B523`, `B528`, `B529`, `B530`, `B532`, `B533` ✅ + `Audit38-RO`):*
> - **✅ Закрыто в `Wave52` (`d86fd0204f..f59bebb2c6`):** **`B523` (`a6a7931c01`, `9/9 mut`):** `setScheduleDoctorFilterId` crash fix, `ClinicalErrorBoundary`, `RoleWelcomeSheet`, `#schedule` шапка/`24:00`, `PatientCardModal`, `PatientsView`, сайдбар «Маркетинг»/`ClinicControlPill`, TopBar mute → **`waveA_r3`**; **`B533` (`11e98c9df0`, `11/11 mut`):** `032` 3 зоны/52px CTA/закрытая смена, `#finance` `trimWholeFraction`/non-RUB, плоский `FamilyWalletModal` → **`waveA_r3`**; **`B529` (`6413e210d4`, `8/8 mut`):** `042`/`051`/`058`/`041 ortho-mobile-tab-select` (чинит `navLastItemClipped=true`), **`--ink-muted` в 9 тёмных темах `01-tokens.css`**, `#visit` диктовка → **`waveB_r3`**; **`B528` (`1f3bdd0ea9`, `8/8 mut`):** `clinicProfileCatalog.ts`, `1` `Выбран` + `DenteSegmented` в `015/017`, deep-links `#settings/staff` & `#settings/access` → **`waveC_r3`**; **`B530` (`d6c2bc7cc6`, `10/10 mut`):** `059 KB` 1 Primary CTA, `076 Presentation` (+`screen-targets.mjs:797`), `034 EMR` dark, `049 Copilot` → **`waveD_r3`**; **`B532` (`e946c20853`):** `SupplyEdoDocumentsSection.tsx:65,342` `DenteHiddenFileInput` (**`raw_slider_date_file_outside_ui_kit: 1 → 0`** в `ui-purity-baseline.json:42`).
> - **🟡 Проверка диска (`Wave52`):** `DenteButton.tsx:204` **уже чист** (`isSrOnly ? "truncate" : "whitespace-nowrap"`), но самостоятельные `<span className="truncate">` остаются в `>40` файлах `apps/web/src/components/`. `waveA..D_r3` PNG ещё не пересняты.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B509`, `B520`, `B522`, `0d325fb654`, `954b0ebc09` ✅ + `VisualQA Waves A..D` `64/64 PNG` + `Audit37-RO` + [`08U`](./architecture/v2-horizon/08U_ORTHOGONAL_CLINIC_CAPABILITIES_AND_PRESETS.md)):*
> - **🔴 `Audit37-RO` (`ROT-UI-MONOCULTURE-LOCALE-AND-PHONE`):** `DenteMaskedInput.tsx:27-32,147-155` (`RU`/`+7`), `DenteSlider.tsx:60`, `charts/{DenteAreaChartImpl.tsx:60,DenteChartTooltip.tsx:294,DenteFunnelChart.tsx:154}` (`" шт."`), `ExecutiveFinancialSummary.tsx:648,676`, `OnlineBookingChannelsTable.tsx:95,274`, `DocumentSmsSigningPanel.tsx:167` (`+7 999 123-45-67`).
> - **✅ Закрыто в `Wave51`:** **`B522` (`67e8dad8bb`):** zero-noise `ShiftOpsAlertsSection` в десктоп/моб. смене; **`B520` (`e96c13cd5f`):** studio deep-links и фикс `QueryCache.subscribe` setState-in-render; **`B509` (`f27a4c7b80`):** `-19 !important` + логический padding в `responsive-nav.css`, ortho `44px <=767px`; **`0d325fb654`/`954b0ebc09`:** `visual-audit-pipeline` Targeted Paired-Loop + fail-closed `DISAGREEMENT`.
> - **🔴 Открыто (`VisualQA Waves A..D`: `64/64 PNG`, `50 REJECT, 13 WARN, 1 ACCEPT` с `DISAGREEMENT navLastItemClipped=true` → `0/64` чистых ACCEPT!):** `waveA_r2 slot_15` (`1.0` краш `setScheduleDoctorFilterId`), `slot_01/03` (`0 ₽` + активный CTA оплаты), `slot_08/13/14/16` («Не заполненно» + дубли «Нормы»), `slot_11` (`252px` шапка); `waveB_r2 slot_09/12/16` (`17` фильтров / `52` кнопки OHI-S / ложная «✓ Норма (0.0)» / «100% автономия»); `waveC_r2` (`borderDepth=4`, `5` этажей шапки, белые пилюли в dark, тройной статус профиля → см. **`08U`** + uncommitted **`B528` WT**); `waveD_r2` (`280px` шапка презентации, слепящий `#ffffff` A4 в dark, просвечивание родителя, `+79164421890`, `9`-кнопочный тулбар, «ЭМК»). Живой `checkout_bar_web = 1` (живой класс `.payment-checkout-bar` в `checkoutPaymentCapture.css:19`; мёртвый `#payment-checkout-bar = 0`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B499` ✅, `B502` ✅, `B503` ✅, `B506` ✅; `VisualQA Waves A..D` в работе):*
> - **✅ Закрыто в `Wave50` (по коду; `docs/proofs/` последн. PNG `2026-12-30 00:02:14`, `VisualQA Waves A..D` сейчас в работе):**
>   * **`B506` (`d76d3a0d3a`):** **2FP-снос мёртвого кластера `#payment-checkout-bar` в `5` CSS-файлах** (`0` non-test) + **`responsive-860.css`: `47 → 0 !important`** (`finance.css`: `0`).
>   * **`B503` (`597f499139`):** заменены `21` Tailwind `!important` в `4` ortho-файлах на `11` unlayered классов `orthodonticsStudio.css` (+ standalone импорт в `CephalometricCanvas`); `formatMiddleChecksum` SSOT; **`"Сохранение..."`/`"Фиксация..."` в `apps/web/src` non-test = `0` / `0`** (последние `7` строк добиты; в тестах `13`/`1` ф.).
>   * **`B499` (`a555eac082`):** KB 2.0 (`13` статей, добавлена `leads_marketing`, заменён лейбл `"Слушаю..."`). **`B502`/`D-W3a` (`636c9b9abf`):** `23` ф. кассы/биллинга на `DenteMoney`/`formatDisplayMoney`.
> - **🟡 `IN PROGRESS (WT)`:** `B510`/`D-W3b` (`26+` ф. finance/payroll/shift), `responsive-nav.css`, `topbar.css`, `overflowMobileGridShields.css`, `orthodonticsStudio.css`, `History*`.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B481` ✅, `B482` ✅, `B486` ✅, `B487` ✅, `B490` ✅, `B492` ✅; `4-State PNG` пауза `B417..B492`):*
> - **✅ Закрыто в `Wave49` (по коду; `4-State PNG` + `flash`-критик ОЖИДАЮТСЯ — последние PNG в `docs/proofs/` от `2026-12-30 00:02:14`!):**
>   * **`B481` (`6f80517d36`, `20` ф., `7/7 mut`):** `uiPrimitives.css` выровнен по 6-слойному `@layer` и убран дубль `--z-*`; `GlobalToast` сдвинут с заголовков модалок + сужен `MutationObserver`; `DenteDropdownMenu` динамическая ширина и `z-150` backdrop; `DenteButton` `whitespace-nowrap` + DEV-варн `disabled` (открытый долг `dente_button_h_auto_without_multiline` — см. `SYSTEMIC_ROT_RATCHET.md` `ROT-046..054`).
>   * **`B482` (`637653468f`):** `LeadConvert`/`PatientRecallsHub`/`TelephonyStudio` → `ResponsiveModalSurface`. **`B486` (`c1f0fd69f0`):** убрана мёртвая `/download`-ссылка в `CtSelectorModalUI`, `PatientCardModal`, `useStudioPlanLifecycle`. **`B487` (`54912773ee`):** минус `!important` и предупреждение некалиброванной ТРГ в `OrthodonticsTabsContent`. **`B492` (`a69a7b437a`):** **`-57 !important`** и RTL в legacy `patientPaymentCheckout`/`responsive-860` CSS. **`B490` (`086724dfbe`):** заменены `9` `"Сохранение..."→"Сохраняем"` (живой `git grep -F "Сохранение..."` в `apps/web/src`: **`0` прод / `12` тест-ф.**).
> - **🟡 `IN PROGRESS (WT)` (`B503`):** `orthodonticsStudio.css`, `checkoutPaymentCapture.css`, `responsive-nav.css`, `EmkVisitCard`, `VisitBillingActionsFooter`, `HygieneStudioFooter`. *(Примечание: в `BiteClassificationCard`/`CephCollageStudioPanel`/`CephalometricCanvas`/`OrthoPhotoTimelapseStudio` на живом диске `0` `!important`.)*
>
> *Предыдущий срез `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `Audit30-RO` `81.3 KB` + `B479/B480`):*
> - **🔴 Критические находки `Audit30-RO` (`→ B479 / B480`, в очереди):**
>   * **`[data-pointer="coarse"]` на ПК `>=1024px` (`ROT-DATA-POINTER-COARSE-PC`):** `environmentDetector.ts:246` + `touchStyles/{touchTargetPrimitives,touchBottomBarActions,touchChairsideGlove}.css` глобально раздувают кнопки/селекты/зубы до `44–48px !important` на тачскрин-ноутбуках и моноблоках (ограничить `@media (max-width: 1023px)` / `html.mobile-touch-shell`).
>   * **`modalMobileBottomSheet.css:27` (`!important` ломает `.low-spec-mode`/`prefers-reduced-motion`, `88vh→88dvh`) & `overflowModalViewport.css:38` (`left` ломает RTL → `inset-inline-start`).**
>   * **`GlobalToast.tsx:80-87,166-172`:** на ПК при `isModalOpen && !isCopilotOpen` перекрывает заголовок модалки (`md:top-2`), глобальный `MutationObserver` на всём `body` (`subtree+attributes`), `4.75rem` вместо `--bottom-nav-height`.
>   * **`DenteButton.tsx:169` & `DenteDropdownMenu.tsx:78,239`:** принудительный `truncate` (`...`) на не-multiline кнопках; хардкод `menuWidth = 248` и `z-100` backdrop (перекрывается `z-[110..115]`); `uiPrimitives.css:10-20` (дубль z-index + лишний слой `theme` вне `styles/index.css:12`).
>   * **3 сырые модалки мимо `ResponsiveModalSurface` (`ROT-RAW-MODALS-3`):** `LeadConvertModal.tsx:125-156`, `PatientRecallsHubModal.tsx:125-134`, `TelephonyStudioModal.tsx:644-662` (нет `Escape`/focus-trap/`useRootInertLock`/`88dvh`, не распознаются `GlobalToast`).
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit30-RO`):** `styles/index.css:12-64` (`0` неслойных утилит), `0` активных `@media (pointer: coarse)`, `0` прод `z-[500+]`, `0` `max-h-[90..100dvh]` вне `size="full"`, `useRootInertLock.ts:1-70`.

*Предыдущий срез `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `Audit26-RO` `.low-spec-mode` / `ROT-SHOWCASE-DRIFT` / `dente-editorial-copy`):*
> - **🔴 Пробои `.low-spec-mode` (`Audit26-RO`):** `hardwareSvgFilterSuppression.css:34-74` пропускает `<feConvolveMatrix>` и inline `style="filter: url(...)"` (`DirectRvgCaptureModal.tsx:69-74`, `HotFolderImageCanvas.tsx:196-205,227`); `Raster3dToothLayer.tsx:379` (`mixBlendMode: "screen"`) и `Tooth46AdvancedPathologyOverlay.tsx:39,45` (`multiply`) не проверяют `lowSpec`; `apps/web/index.html:103-109` проверяет `data-low-spec`/`data-perf`, но не `html.low-spec-mode`. **`[ПРОВЕРЕНО: ЧИСТО]`:** `hardwareBlurSuppression.css:6-68` глобально гасит `backdrop-filter`.
> - **🔴 Анти-фантом и Dark Mode:** `LabPhotoExportDrawer.tsx:33,87,118` — предзаполненный комментарий «Фронтальная реставрация...» + light fallback `#f8fafc/#e2e8f0`.
> - **📝 Оценки `dente-editorial-copy` (`Audit26-RO`):** `apps/website` **`8.4/10`**, `apps/web/index.html` **`7.5/10`** (убрать «современная»/«Автоматизация» + bootstrap `lang`/`dir`), `README.md` **`7.0/10`**, `docs/index.html` **`6.5/10`** (синхрон цифр и счётчиков ИИ в работе у `B456`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 92c845d5c4`, `DocsSync-Wave39` / `Batch392` — `B375`, `B378`, `B381`, `B384`, `B385` ✅ поверх `Wave38`):*
> - **✅ `92c845d5c4` (`B385`, `16/16 mut`) · `feeb35900c` (`B384`, `12/12 mut`) · `25c52460bd` (`B381`, `12/12 mut`) · `8dc79e7f75` (`B378`, `12/12 mut`, `330/330 AA`) · `8cfe734b7c` (`B375`, `16/16 mut`):** **`bg-(rose|emerald|amber)-50` прод → `0/0`**, **`(emerald|rose|amber)-500/15` прод → `0/0`** (`schedule/` `13 → 0`), **`odontogram/` `var(--*,var(--*))` → `0/0`**, **`settings/` `500/(5|10|15)` `HEAD 1f/1h` (`WT 0/0`)**, `radiology/` `bg-zinc/cyan/purple` UI → `0` (`CbctTunerPlayground:115` `bg-zinc-700`, non-mounted `implantCorticalAndSleeveEngine:54`), `ctPlanning/*.css` (`0` hex в `8` ф., `2` Darkroom vars в `ctPlanningLayout:10,12`), `pricesServiceRows.css:28-36` `@layer components`, `chairsideObjectiveGrid.css` (`107L`).
> - **📏 Обязательные AA/CSS-инварианты `Wave39`:**
>   1. **Поверх `--primary` — `var(--primary-strong)`, а не `rgba(255,255,255,0.25)`:** белая альфа-пилюля поверх `--primary` падает до `3.37:1` — используй `var(--primary-strong)` + `var(--primary-fg)` (`>=7.27:1` в 11 темах; образец `VisitPlanStageHandoffChips.tsx:55-60`).
>   2. **Бан `white-on-amber`:** сочетания белого текста с янтарным/оранжевым фоном (`3.19:1` `EmergencyCareAlertBanner`, `2.15:1` `RegistryNotesCard`) запрещены — только `--warn-bg` + `--warn-fg` (`>=4.5:1`).
>   3. **Подложка `bg-[var(--paper)]` для полупрозрачных бейджей внутри `--bad-bg`/`--teal-soft`:** как в `JawOcclusionPresetCard` и архивных кнопках `B378`, чтобы альфа не съедала контраст (особенно в теме `ocean`).
>   4. **Darkroom custom-property скоуп `.ct-planning-suite`:** локальные токены Darkroom-студии объявляются в `ctPlanningLayout.css:6-13` (остальные `8` `ctPlanning/*.css` — `0` hex); бейджи в CSS-модулях (`pricesServiceRows.css:28-36`) оборачивать в `@layer components`, чтобы не перебивать утилиты Tailwind v4.
> - **🟡 Открыто (`Wave40`):** `7` неслойных `catalogStyles/*.css`, `TOOTH_STATE_ACTIONS` (`odontogramModuleConstants.ts:305-410`), `LiveInvoiceDiscountToolbar:34`/`Tooth46ProstheticBar:58,80`/`OdontogramPrintTable:26`, `pediatric/` `var(--*,var(--*))` (`3f/17h`), `imaging-mpr.css:8`/`dicom-capabilities.css:473-477`/`dicom-workstation.css`, `01-tokens.css` (нет `--palette-warn-400`/`--palette-bad-300`), `generalInfo/ sm:min-h-[28px]` (`HEAD 6f/7h` / `WT 5f/6h`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 22fb30845f`, `DocsSync-Wave38` / `Batch383` — `B366`, `B368`, `B371`, `B372`, `B373`, `B376`, `B377` ✅ поверх `Wave37`):*
> - **✅ `22fb30845f` (`B377`, `14/14 mut`) · `ef6a3d9151` (`B376`, `13/13 mut`) · `1c627e67af` (`B366`, `18/18 mut`) · `389d43d5f9` (`B368`, `11/11 mut`) · `51c5b48dbe` (`B371`, `12/12 mut`) · `88c1befc87` (`B372`, `12/12 mut`) · `fae9abd228` (`B373`, `10/10 mut`):** `bg-(rose|emerald|amber)-50` (`HEAD 37f/60h → 30f/49h`, **`WT 0/0`**) + `CephCollageStudioPanel`/`CephalometricCanvas` `DARKROOM_TOKEN_SCOPE`; **`(emerald|rose|amber)-500/15` вне `schedule/` → `0/0`** (`HEAD 13f/13h` в `schedule/`, `WT 2f/2h`) + `bg-[var(--paper)]` внутри `--teal-surface`; `RegistryNotesCard` (`2.15:1 → >=6.37:1`), `AppointmentRefusalBanner` (`cyber_xray 4.03:1 → >=6.37:1`), `DemoCaseMediaGallery`, `DARKROOM_TOKEN_SCOPE` на `CbctTunerPlayground` и мобильном `CbctRightSidebar`, `TreatmentPlanStudioModal.tsx:487`, `ActionConfirmDiffBox` CSS `line-clamp-4`.
> - **📏 Новые правила контраста и брейкпоинтов (`Wave38`):**
>   1. **Единый брейкпоинт `max-md:` (`768px`) против `sm:` (`640px`):** `DenteButton` применяет `44px` до `768px` (`max-md:`); запрещено перебивать высоту через `sm:min-h-[28..36px]` (`HEAD 109f/244h`) — используй `md:min-h-[28..36px]` / `md:h-7!`.
>   2. **Запрещённые пары токенов WCAG:** не ставь **`--bad-fg` на `--warn-bg`** и не ставь **`--muted` на `--line`**; бейджи поверх `bg-[var(--teal-soft)]` оборачивай в `bg-[var(--paper)]` (`JawOcclusionPresetCard`, `ocean`/`emerald` `>=4.5:1`).
>   3. **Darkroom-область:** `CbctTunerPlayground` и мобильный `CbctRightSidebar` обязательно несут `DARKROOM_TOKEN_SCOPE` (`B371`).
> - **🟡 Открыто (`HEAD = 22fb30845f` vs WT):** `settings/` `(emerald|rose|amber|cyan)-500/(5|10|15)` (`HEAD 17f/21h`, `B385`+`B386`), `bg|border-(emerald|rose|amber)-500/(10|15)` (`HEAD 161f/272h`), `bg-(rose|emerald|amber)-50` (`HEAD 30f/49h → WT 0f/0h`), `radiology/ bg-(zinc-|cyan-950|purple-950)` (`HEAD 10f/37h → WT 2f/2h`), `styles/imagingStyles/ctPlanning/*.css` (`9` ф., `B381`), `viewerToolbars.css:16-21` (`6 !important`), `LiveInvoice*` Tailwind `emerald`/`cyan` (`10f/42h`), `odontogram/` `var(--*, var(--*))` (`18f/60h`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 4b58956af6`, `DocsSync-Wave37` / `Batch370` — `B357`, `B359`, `B364` ✅ поверх `Wave36`):*
> - **✅ `189210500e` (`B359`, `14` ф., `11/11 mut`) · `9facf263bf` (`B357`, `21` ф., `12/12 mut`) · `b543d9f363` (`B364`, `17` ф., `9/9 mut`):** **`cabinetStyles/` `40/40 CSS 0/0`**, `web_pc_fb = 0/0`, `imagingStyles/viewer/` **`0` hex/фолбэков**, `(emerald|rose|amber)-500/15` **`HEAD 40f/41h` / `WT 25f/26h`**, `clinicalDiarySomaticNorm:73 --bad-line`, `SafetyStatusBadge`/`PatientSafetyBanner` (`8y`) и `DemoCaseHeaderBar/Timeline` на семантических токенах.
> - **📏 Правило обёртки бейджа в выбранной строке (`B357` WCAG AA, `ocean 4.50 → 6.37:1`):** семантические статус-бейджи, лежащие поверх выбранной строки `bg-[var(--teal-soft)]`, оборачивай в **`bg-[var(--paper)]`** (плюс `text-current shrink-0` для Lucide-иконок внутри бейджа по `B337`).
> - **🟡 Открыто / WT (`НЕ запушено` на `HEAD = 4b58956af6`):** `RegistryNotesCard.tsx:34` (`2.15:1` WCAG `bg-amber-500 text-white`!), `PatientHeaderBalanceBadge`/`PatientHeaderIdentity` (`0` prod-импортёров vs `PatientTopHeader.tsx:92-104`), `AppointmentRefusalBanner.tsx:35`, `operationsCheckboxesAndSkeletons.css:101`, `GridAppointmentHudDetails.tsx:107`, `parentMemoPrint.ts` (`#64748b` `1f/2h`), `DemoCaseMediaGallery` (`WT 0/0` в `B368`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = d1feb2c019`, `DocsSync-Wave36` / `Batch358` — `B344`, `B345`, `B348`, `B350`, `B351`, `B353`, `B356` ✅ поверх `Wave35`):*
> - **✅ `d1feb2c019` (`B356`, `13` ф., `11/11 mut`, `HEAD`) · `9e8c641025` (`B345`, `23` ф., `11/11 mut`) · `07fddd13e0` (`B348`, `15` ф., `8/8 mut`) · `731c2eb7e5` (`B344`, `7` ф., `7/7 mut`) · `f0ea8ab442` (`B351`, `32` ф., `8/8 mut`) · `df6d6dfc45` (`B350`, `14` ф., `8/8 mut`) · `be9851db1b` (`B353`, `10` ф., `10/10 mut`):** **`39 → 0` необъявленных `var(--ghost, #hex)` в `apps/web/src`**, **`6` `--boot-*` зеркалированы в `01-tokens.css` (`11` тем, `0` FOUC — новые темы обязательно дублировать в `index.html`!)**, `MobileTabBar` (`6` dark тем), `buttonTokens`, `ConsentScopeMismatchBanner`, `pediatricModal` (`28 → 0`); `DockTooltip`, `viewerDarkHygiene` (`-6 !important`), `viewerStage`, `modalImagingViewerBase`, `CbctLeftToolDock`, `ImagingView`, `MobileRadiologyTopBar` (`>=44px`), `CbctContrastPopover`, `DenteSelect` darkroom; `10` non-rad + `6` rad/imaging бейджей (`(emerald|rose|amber)-500/15`: **`HEAD 55f/79h` / `WT 44f/45h`**); `14` cabinet CSS + `17` TSX (`web_pc_fb = 2f/12h`); `ocean 4.12:1` в `PatientDuplicateConflictAlert`.
> - **🟡 Открыто / WT (`НЕ запушено` на `HEAD = d1feb2c019`):** `B347`, `B355`, `B357`, `B359`, `B361`; `clinicalDiarySomaticNorm.css:73`; `cabinetLayout.css` (`13`) + `cabinetThemeVariables.css` (`1`) + `cabinetPlansThreeTier.css:6,56,122`; `pediatric/**` `#64748b`; `DemoCase*`; `PatientSearchResultRow.tsx:65,115` (`ё` + `ocean 4.496:1`); `SafetyStatusBadge`/`PatientSafetyBanner`; `clinicalToothStates`; `FiscalReceiptStatusBadge.tsx:61,64` (`8x`); `consentsCardStyles.ts:14-15`; риск `--warn-border` (`01-tokens.css:295`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 19923c1e2f`, `DocsSync-Wave35` / `Batch349` — `B338`, `B335`, `B337`, `B333`, `B336` ✅ поверх `Wave34`):*
> - **✅ `e8d2550b2a` (`B335`, `10` ф., `6/6 mut`, `AST=0`, `HEAD`) · `0f22bacca3` (`B337`, `11` ф., `8/8 mut`, `AST=0`) · `ac16c9ec0e` (`B333`, `15` ф., `7/7 mut`) · `677c6be572` (`B336`, `18` ф., `11/11 mut`):** **`var(--success|--success-soft,)` → глобально `0/0`** (`DentalLabOrdersKanbanBoard` + `ViewerCanvasViewport.tsx:135`); **`var(--amber-surface|--emerald-surface)` → `0/0`** (`6f/7h → 0/0`); `cabinetThemeOverrides.css` (`0` hex/rgba/fallback на `11` темах); `24` фолбэка `odontogram` CSS/toolbar; `imaging/` (`4`) + `radiology/` (`7`) green-darkroom hex (`12+23 → 0`); raw amber/red `rgba` в `6` `copilot*` CSS и `consentsCardStyles:44` (`var(--radius-full) → 9999px`); `text-current` в `PatientSearchResultsDropdown`.
> - **📏 Новое правило иконок в бейджах (`B337` WCAG AA):** для иконок Lucide внутри семантических бейджей и статус-чипов ставь **`text-current shrink-0`**, не подменяя цвет отдельным `--ok-fg`/`--amber-*` (`--ok-fg` `#15803d` на `--teal-soft` `#ccfbf1` даёт `4.45:1` < `4.5:1`).
> - **🟡 Открыто (`Wave35`, `HEAD = 19923c1e2f`):** `web_4tok` (`HEAD 46f/51h` / `WT 46f/55h`); `6` `--*-ink` (`ok|warn|bad|amber|emerald|rose`: `HEAD 2f/2h` / `WT 2f/3h`, `--emerald-ink = 0/0`; широкий `12`-токенный `-ink`: `HEAD 89f/182h`); **`72f/126h` `(?:emerald|rose|amber)-500/15`** (`B348` чинит `10` non-radiology); `clinicalDiarySomaticNorm.css:58-68` (чинит `B348`); `consentsCardStyles.ts:14-15` (избыточные hex-фолбэки на живых алиасах `--amber`/`--emerald`); риск **`--warn-border`** (`01-tokens.css:295` в `contrast`/`cyber_xray` наследуется от `:root`); `imaging/radiology` green hex (`HEAD 31f/53h`); `cabinetLayout.css:3` + `cabinetThemeVariables.css:12` (`#eef2f6`, чинит `B350`); `rgba(30,41,59)` (`5f/5h` `odontogram/gate0/*` only); `rgba(51,65,85)` (`6f/7h`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B323`, `B325`, `B326`, `B327`, `B328`, `B330`, `B339` ✅):*
> - **✅ `e87d4c3d86` (`B328`, `23` ф., `10/10 mut`) · `d488bcdaba` (`B323`, `18` ф., `10/10 mut`) · `48931dc012` (`B325`, `6/6 mut`) · `0048780df1` (`B327`, `11` ф., `8/8 mut`) · `c6bf69a78e` (`B326`, `13` ф., `12/12 mut`) · `93b890930c` (`B330`, `7` ф., `6/6 mut`) · `07de4f8908` (`B339`, `8/8 mut`):** `var(--success|--success-soft,)` (`24 → HEAD 2f/2h`, `WT 0/0`), `ocean` `4.10:1` в `selfCheckinSignaturePreview.css`, тёмная иконка `GuestLabPortalHeader.tsx`, ghost `--warning-ink` в `CopilotCashboxInvoiceCard.tsx`; **`var(--info,) → 0/0`**, `7` ghost-токенов `odontogramCatalogData.ts`, `ClinicalTasks*` 3-TZ; **`#0f151b|#1e2933|#090d11` прод → `0/0`**, `bookingStreamlined.css` на `--warn-border`/`--bad-line`; `14` hex `JawOcclusion*`/`odontogramStyles/*`, `SelfCheckinSignatureCanvas` (`PublicBudgetSignaturePad` + `MutationObserver`); `useEffectiveClinicName` SSOT (`5f/9h`) + чистка висячих шапок печати; честный `webcalUrl: null` в `3` UI-виджетах; diff-only ghost `var(--token, #hex)` guard в `check-staged-safety.mjs`.
> - **🟡 Открыто / WT (`НЕ запушено` на `HEAD = 487e12fc01`):** `var(--amber-surface|--emerald-surface)` (`HEAD 6f/7h`, `WT 0/0`, в `01-tokens.css` не заданы); `web_4tok` (`HEAD 47f/52h`, `WT 46f/55h`); `6` `--*-ink` (`HEAD 114f/295h`, `WT 113f/297h`; `5` алиасов в `01-tokens.css`, `--emerald-ink = 0/0` не задан); `rgba(30,41,59)` (`5f/5h` `odontogram/gate0/*` only); `rgba(51,65,85)` (`6f/7h`); `web_stomat_nondemo` (`HEAD 44f/51h`, `WT 41f/49h`); `web_g_moskva_nondemo` (`HEAD 10f/16h`, `WT 9f/16h`); `web_reestr_garantiy` (`HEAD 1f/1h`, `WT 0/0`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B291`, `B298`, `B300`, `B301`, `B306`, `B309`, `B303` ✅):*
> - **✅ `4a9d8c10e8` (`B303`, `21` ф., `17/17 mut`, `HEAD`) · `c52d6aa684` (`B309`, `21` ф., `10/10 mut`, `4/4 ×2`, `7/7` regress) · `46c152cbf2` (`B306`, `5` ф., `12/12 mut`, `6/6 ×2`) · `5329a80e69` (`B301`, `13` ф., `20/20 mut`) · `34b6228aac` (`B298`, `7` ф., `8/8 mut`, `4/4 ×2`) · `c9bd3bb6b2` (`B291`, `15` ф., `13/13 mut`, `5/5 ×2`) · `44eecfd049` (`B300`, `9` ф., `12/12 mut`, `6/6 ×2`):**
>   * **`B309` (`darkroomTokens.ts` + Copilot + `emrStyles`):** SSOT `DARKROOM_TOKEN_SCOPE` вынесен в `apps/web/src/components/imaging/darkroomTokens.ts` (`0` синих hex в `10` файлах; `#0f151b` в `apps/web/src/components`: **`HEAD 7f/9h` → `WT 0f/0h`**); белый текст в `CopilotVoiceStenographer.css`/`copilotStudio.css` заменён на `--bad-bg`/`--bad-fg` (`>=5.24:1`); все `8` `emrStyles/*` расширены на `6` тёмных тем, сняты `6 !important` и старые классы `soap` в `RecordDiariesTab.tsx`.
>   * **`B306`:** `dentalLabCatalogData.ts` (сняты призрачные токены/hex, обезличен `SEED_LAB_ORDERS`, добавлен `LAB_MATERIAL_ID_ALIASES`), `odontogramCariesShaders.css` (`.tooth-done` AA `4.40→ok-bg`), `recallModals.css` (`.dark`-скоуп), `PublicConsentSignPage.tsx` (фантом + `21` фолбэк).
>   * **`B303`:** убраны висячие разделители в `ActClinicHeader`/`ActClassicAndMinimalHeader`, спокойные Cito-алерты `TelephonyDrawerSomaticAlerts`/`IncomingCallQuickBookingSection`.
>   * **`01-tokens.css:309..1117` (`B301`):** видимый `--bad-line` во всех `11` темах + `html.dark:not([data-theme])` (`contrast` `:725` `var(--bad-fg)`), сняты `50` 4-токенных status-фолбэков (`85/197→72/113` в `HEAD`; **`55f/68h` в текущем WT**).
>   * **`B298`:** очищены последние `6` прод-файлов `rgba(30,41,59)` вне `odontogram/gate0/*` (остаток **`5f/5h`** строго SVG `odontogram/gate0/*`), контраст `telegramDarkTheme.css:70-73` (`3.87→4.82:1`), сняты `3 !important` в `visit-notes.css:71-212`, Darkroom-оттенки через `color-mix`.
>   * **`B291`:** `copilot*` WCAG AA across `11` тем (`-3` пустых CSS-блока), `DicomAiFindingsDrawer.tsx` в Darkroom, `6`-тёмные селекторы `analytics/emr`, фикс `workingLengthMm` `null/0` в `EndoCanalsTableSection.tsx`.
>   * **`B300`:** `EndoCompassPanel.tsx:140` (защита `toothFdi`, токены `--teal-soft`/`--primary-text`, живой текст), `PerioDetailedProbeSection.tsx`, `DentalLabRegistryOrderCard.tsx:76-152` (`clinicTimezone` + **`--rose-surface|--rose-ink` → `0/0`**).
> - **🟡 Открыто / Тихое окно:** `web_4tok` = **`55f/68h` WT**, `web_broad_status` = **`24f/30h` WT**, `web_7tok = 0f/0h`, `styles_warn_danger = 0f/0h`, `--warning-strong` non-test = `0f/0h`, `--rose-surface|--rose-ink = 0f/0h`, `#0f151b` = **`HEAD 7f/9h` / `WT 0f/0h`**; **сданы, в очереди коммита L1 (`не запушены`):** `B310` (`fb542b3f`: `ClinicalTasksTable.css` dark AA, `CbctSecondStudyModal.tsx:502` `/40`, `SelectedPatientCard.tsx:49`, `perioHeatmap.ts` / `odontogramCatalogData.ts` ghost-токены; Blast-Radius: `clinicalTaskDeadlines.ts` TZ + соседние ghost-токены `odontogramCatalogData.ts`), `B311`; в WT `B313`/`B315`/`B316`/`B317`; **план тихого окна `24-screen 4-State PNG`** — см. [`00_MASTER_EXECUTION_ORDER.md`](./architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B289`, `B292`, `B284` ✅):*
> - **✅ `a402589d44` (`B289`, `27` компонентов/страниц, `8/8 mut`, `5/5 ×2`, `5/6` regress) · `10bb5f43f8` (`B292`, `7/7 mut`, `43/43` regress, `HEAD`) · `43d3f6b3d6` (`B284`, `4-state PNG pending`):** **7-токенные status-фолбэки** `var(--(?:warn-border|bad-border|bad-line|bad-soft|rust-soft|warning-soft|danger-soft),)` в `apps/web/src` non-test → **`0/0`** (`27f/50h → 0/0`); последние `2` `--danger` в `apps/web/src/styles/` (`migration-autopilot.css`, `onboardingStepDoctor.css`) → **`styles/ var(--(?:warn-line|danger),) = 0/0`**; `CbctMprViewportsGrid.tsx` санитизирует ошибку через SSOT; адаптивная `PublicImplantPassportPage.tsx` (ждёт 4-State PNG).
> - **🟡 Открыто (`Wave30`, живые замеры диска):** `web_4tok_fallbacks` (`var(--(?:warn-line|danger|warning|rust),)` non-test) = **`72f/113h`**; `web_broad_status_fallbacks` = **`26f/33h`** (`Wave29 HEAD`: `48f/75h`); `web_rgba_30_41_59` = **`5f/5h`** (только `odontogram/gate0/*`); в `01-tokens.css:725` тема `contrast` задаёт `--bad-line: var(--bad-fg)` (`#7f1d1d` vs `--bad-bg: #fecaca` на `:723` — сверить с `B301`); `emrDiagnosisAndBlack.css:6-21` (сырые hex), `CopilotVoiceStenographer.css`, `copilotStudio.css`, `emrStyles/{emrLayoutAndHeader,emrMobileSheet,emrSomaticNormQuickBar,emrTreatmentProtocol}.css`, `#0f151b` в `imaging/`+`radiology/` (`14f/25h`); `dentalLabCatalogData.ts:444-467,517-520,602`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B282`, `B281`, `B286`, `B274`, `B278`, `B283` ✅):*
> - **✅ `63cd8f75fd` (`B282`, `8/8 mut`, `5/5 ×2`) · `1aaf98e0e0` (`B281`, `11/11 mut`, `4/4 ×2`) · `8cf8ca06fd` (`B286`, `10/10 mut`, `6/6 ×2`):** сняты `38` мёртвых status-фолбэков в `26` компонентах/CSS (incl. вложенный `SbpQrHeader`); поправлены dark-переопределения `ocean`/`emerald`/`cyber_xray` в `workspace-continuity.css`, сняты raw slate/`#fff` в `button-*`/`canonicalButtons`; **2FP `git rm` `visitStatusDotsAndWarnings.css`**, `_ccm-warn` (`0/0`) и `--rose-soft` (`0/0` в `styles/`); закрыты `desktopStockBadges.css:33` (`var(--warn-line)` без фолбэка → **`0/0` в `styles/`**) и `onboardingStepChairs.css:109-110` (`--danger`).
> - **✅ `b2a631dcfc` (`B274`, `11/11 mut`) · `bc1dc2168e` (`B278`, `15/15 mut`) · `a8ac398881` (`B283`, `9/9 mut`, `HEAD`):** **`function extractHttpStatus` в `apps/web/src` → `0/0`** (`getErrorStatus` SSOT), `4` API-парсера без сырых `"Сервер ответил <status>"`; `"Стоматологическая клиника"` в `apps/web/src` прод снижен **`90f/116h → 85f/110h`** (`83f/106h` non-demo); `IncomingCallerCardCompact`/`IncomingCallerFinancialStatus`/`TelephonyDrawerFinancialAndUpcoming` выводят `"Не рассчитан"` при `balanceRub/debtRub: null`.
> - **🟡 Открыто (`Wave29`):** status-фолбэки `var(--(?:warn|bad|danger|warning|rust)-(?:border|line|soft|bg),` вне тестов: **`HEAD = 48f/75h`**, **`WT = 28f/35h`** (`styles/ = 0/0`, широкий `broadStatus styles/ = 5f/11h`); `rgba(30,41,59)` в `apps/web/src` прод = `11f/13h` (`5` SVG `odontogram/gate0/*`, `3` `radiology/*`, `3` `styles/*`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B263`, `B269`, `B275` ✅):*
> - **✅ `7e54df82c6` (`B263`, `10/10 mut`, `5/5 ×2`) · `5e4e324f15` (`B269`, `11/11 mut`, `7/7 ×2`) · `5f988ce2e8` (`B275`, `9/9 mut`, `5/5 ×2`, `ui-purity/css-tokens OK`, `HEAD`):** **`"Ошибка выполнения операции"` / `"Ошибка выполнения API-запроса"` / `"Операция завершилась ошибкой"` / `cancelSliceResponseBodyQuietly` → `0/0`** в прод `apps/web/src/`; **`function extractHttpStatus` → `0/0`** (`getErrorStatus` SSOT); сняты мёртвые CSS-фолбэки в `toothSurfacesConstants.ts`, `AuditTrailMetricsGrid.tsx` и `9` `styles/*.css` (при сверке найден `1` пропуск: `desktopStockBadges.css:33` `--warn-line`).
> - **🟡 Открыто (`Wave28`):** `desktopStockBadges.css:33` (`var(--warn-line, rgba(245, 158, 11, 0.35))`) + `72` ф. / `114` хитов `var(--(warn|bad|danger|warning|rust)-(border|line|soft|bg),)` в `apps/web/src/` вне тестов; **`"Стоматологическая клиника"` в прод `apps/web/src/` = `90` ф. / `116` хитов** (вне тестов/демо); `CbctEmptyVolumeDropzone.tsx:16-17` (`RAW_TECHNICAL_ERROR_RE`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 31b650ce08`, `DocsSync-Wave25` — `B244`, `B242`, `B241` ✅):*
> - **✅ `7f1cad8f96` (`B244`, `11` ф., `9/9 mut KILLED`, `8/8 ×2`, `10/10 mdlp`) · `b880aea576` (`B242`, `10/10 mut`) · `31b650ce08` (`B241`, `8/8 mut`, `HEAD`):** **`var(--info-border,)` → `0/0`** (`SmartMicrophoneButton`, `loungeCabinetRow.css` `color-mix 40%`, `marketingRomiBadgesAndTotals.css`); **`"Анализ..."` → `0/0`** (`ImagingView`, `DicomQuickAccessActions`, `ImagingViewportControls`, `PricesImportDropzone`); `DentePrintHeader.tsx:2,78,84` (`sanitizePrintImageUrl`, без double-escape); `ConsultationBottomDock.tsx:45,58,60` `clinicTimezone`; `CbctV33dStlSubpanel` отмена без `...` и `DirectRvgDeviceSelector` (`maxBytes`/`onReject`) + RVG error toast; `v3f7ImplantStudioAndFocus6G.test.tsx:472,609` (`countPrimaryButtons`, `"6,5 мм"`).
> - **🟡 Открыто (`B252` + хвосты `B244`/`B246`):** `PriceImportModal.tsx:216` (`"..."` в placeholder), `useRadiologyConsultationSplitController.ts:392` (`clinicTimezone`), слияние `sanitizeClinicLogoUrl` (`strings.ts:83`, `B252`), а также остаток `B246` (`>40` ф. `warn-border/bad-border/bad-line/bad-soft/rust-soft/warning-soft/danger-soft`, сырые dark-перезаписи `documentsThemeTokens`/`workspace-continuity`/`clinicOnboardingLegal`, `._ccm-warn`, `[data-theme="xray"]`, `DENTE_PRIVACY_SHIELD_LOCKED_KEY`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = b6444b5daf`, `DocsSync-Wave24` — `B228`, `B231`, `B234`, `B235`, `B218`, `B246` ✅):*
> - **✅ `423a799c02` (`B231`, `14` ф., `9/9 mut KILLED`, `6/6 ×2`, `css-tokens & ui-purity OK`) · `f1372c28fa` (`B228`, `11` ф., `8/8 mut`, `54/54 PASS`, `copy-slop 0/0`):** `var(--info-fg,)` / `var(--info-soft,)` / `--info-line` / `[data-theme="calm-teal"]` и прод `apps/web/src` `AbortSignal.timeout` (вне `combinedAbortSignal.ts`) → **`0/0`** на `11` темах WCAG AA; прод TS/TSX `var(--warn-bg|--bad-bg|--bad-border|--amber-fg)` → **`0/0`**; `22/22` `alertDomain` в `PROACTIVE_ALERT_DOMAIN_LABELS_RU`; чистка `ShiftCallout`, `ClinicalStenographerBar`, `UrgentScheduleRequestsWidget`, `PatientPhotosTab`.
> - **✅ `3a43653ced` (`B234`, `10/10 mut`) · `36fae20277` (`B218`, `8/8 mut`) · `8a42c34581` (`B235`, `8/8 mut`):** `sanitizePrintImageUrl`/`sanitizeClinicLogoUrl` (`DentePrintEngine:597`), убраны `"Снимок скачивается..."`/`"Анализ..."`/`"study"`; `/decomposer CbctMprImplantStudioModal.tsx` (`1190L → 351L` + `5` DAG-секций, `Zero-Leak Draft`); `Blob` streaming ZIP (`CbctSecondStudyModal:261`).
> - **✅ `b6444b5daf` (`B246`, `26` ф., `8/8 mut KILLED`, `5/5 ×2`, `8` регрессов, `css-tokens & ui-purity OK`, `HEAD`):** **`var(--warn-bg,)`** прод TS/TSX/CSS (`16/20 → 0/0`), **`var(--bad-bg,)`** прод TS/TSX/CSS (`12/16 → 0/0`), **`--mkt-badge-*`** сырые dark-перезаписи (`6 → 0`, усилен `batch211:598-642`).
> - **🟡 Открыто (`B244`/`B234` + хвосты `B246`):** `>40` ф. `var(--warn-border|--bad-border|--bad-line|--bad-soft|--rust-soft|--warning-soft|--danger-soft,)`, сырые dark-перезаписи `documentsThemeTokens.css:38-41` (`--doc-badge-*`), `workspace-continuity.css:20-26`, `clinicOnboardingLegal.css:50-68`, дубль `._ccm-warn`; `var(--info-border,)` в `3` ф. / `4` хита (`SmartMicrophoneButton.tsx:177`, `loungeCabinetRow.css:64`, `marketingRomiBadgesAndTotals.css:25,31`); `[data-theme="xray"]` в `cabinetThemeOverrides.css:99,101` (`batch61DarkSlateTealCluster2.test.tsx:429`); `toothSurfacesConstants.ts:33-39` и `AuditTrailMetricsGrid.tsx:58,64,74` (`var(--bad-fg,)`/`var(--warn-fg,)`/`var(--muted,)`); `DentePrintHeader.tsx:124-126` (`<img src={resolvedLogo} />` мимо `sanitizeClinicLogoUrl`); `4` остатка `"Анализ..."` (`ImagingView.tsx:316`, `DicomQuickAccessActions.tsx:50`, `ImagingViewportControls.tsx:93`, `PricesImportDropzone.tsx:132`); `ConsultationBottomDock.tsx:122,241` без `clinicTimezone`; общий `DENTE_PRIVACY_SHIELD_LOCKED_KEY`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B211`, `B213`, `B214`, `B221`, `B224` ✅):*
> - **✅ `1824a20daf` (`B211`, `11/11 mut`, `67/67 PASS`):** подключён очищенный Privacy Shield CSS (`chairside-ergonomics.css`, `0 !important`, low-spec fallback, `.dente-money` и мобильный баланс, исключения toast/exit, мультивалютный regex, индикатор топбара + undo toast) и исправлен `cyber-xray → cyber_xray`.
> - **✅ `3c59e743d5` (`B221`, `8/8 mut`, `69/69 PASS`) · `3ad5356a25` (`B214`, `8/8 mut`, `40/40 PASS`):** прод `var(--info-bg,)` **`0/0` CSS/TSX** и `var(--ok-bg,)` TSX **`0/0`** (`AbortSignal.any` в `web` → `0/0` вне `combinedAbortSignal.ts`); **2FP удалён `DicomImportHeader.tsx`**; починен `settingsPricesNativeImport` через реальный клик «Ещё».
> - **✅ `7e1590c177` (`B224`, `12/12 mut`, `64/64 PASS`) · `bf768ff0d6` (`B213`, `11/11 mut`):** `imaging/` (`ScanHistoryRow`, `DicomViewerModal`, `imagingPrintTemplate` XSS) и `patientTimeline`/`visit`/`mobileShiftModal` → `clinicTimezone` (`0` local-TZ).
> - **🟡 Открыто / `WT`:** `var(--warn-bg,)`/`var(--bad-bg,)` CSS = **`16/20`**, **`12/16`**, `HEAD` TSX = **`3`/`5`** + `--bad-border` (`UrgentScheduleRequestsWidget.tsx:143`) + `calm-teal` (`3` CSS ф.) + `--mkt-badge-*` (`marketingThemeTokens.css:32-37`); **в `WT` (`B228`/`B231`, НЕ в `HEAD`)**: TSX `warn-bg/bad-bg → 0/0`, `--bad-border → 0`, `calm-teal → 0`, `PROACTIVE_ALERT_DOMAIN_LABELS_RU` (`patientReplyAlerts.ts:109-110`); общий `DENTE_PRIVACY_SHIELD_LOCKED_KEY` между `Alt+H` и PIN-локом.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B205` + `B208` + `B189` + `B199` + `B196` ✅):*
> - **✅ `6cba656f25` (`B208`, `8/8 mut`, `5/5 ×2`) · `a48df13491` (`B205`, `8/8 mut`, `5/5 ×2`) · `1764d1b833` (`B189`, `10/10 mut`, `8/8 ×2`):** семантические CSS-фолбэки `fg/ok` **`58/23 → 19/5 → 0/0`** (`var(--fg|--ok, ...)` в CSS = `0`), legacy-фолбэки `fastPrintPart*` **`3/2 → 0/0`**, прод `var(--ok-fg, ...)` **`0/0`**, `5` `warn-bg/bad-bg` в `icd10Results`/`materialBomsTable`, A4 print teal `#0f766e` без `!important`, `FreedSlotsPanel` + `ScheduleClipboardPanel` в `ScheduleOptionsMenu.tsx`. *Остаток `warn-bg/bad-bg`:* `24` CSS ф. / `36` хитов (с TSX: `39` ф. / `52` хита).
> - **✅ `908614c0da` (`B196`, `8/8 mut`) · `3f71e01f04` (`B199`, `8/8 mut`):** `DeliveryQueueList.tsx` переведён с `slice(0,80)` на `line-clamp-2`, сняты многоточия в статусах скана/импорта, последние `2` `toTimeString().slice(0,5) → 0`.
> - **🟡 Открытые дефекты `B211`:** **[P1]** `apps/web/src/styles/modules/chairside-ergonomics.css` не имеет прод-импорта (**сломан провод Privacy Shield** `Alt+H`), а селектор `.patient-balance-value` (`:27-28`) не совпадает с `data-testid="mobile-patient-balance-value"` (`MobilePatientFinanceTab.tsx:154`); **[P2]** опечатка `[data-theme="cyber-xray"]` вместо `cyber_xray` (`cabinetThemeOverrides.css:99,102`, `marketingThemeTokens.css:26`); **[P2]** дубль `._ccm-warn` (`clinicalContextBody.css:100`, `visitStatusDotsAndWarnings.css:29`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 05c5c04813`, `DocsSync-Wave20` — `B174/175/177/178/179/180/182/184/186/187/188/190` ✅):*
> - **✅ `05c5c04813` (`B188`, `9/9 mut`, `81/81 regress`, `5/5 ×2`):** `4` ф. `visit/` (`CitoEmergencyIntakeModal`, `PatientMemoPrintModal`, `VisitSummaryModalContent`, `ClinicalSupportModals`) → `effectiveClinicTimezone` SSOT; сняты `8` брендов в `5` UI-файлах (`CopilotSettingsModal:345`, `ResultWorkstationSection:69,261`, `DicomImport*`, `ImagingStageButtons:57`). *В работе `B199`:* `CopilotSettingsGranularPermissions:63`, 2FP `DicomImportHeader`, `3` `"Сканирование..."`, `11` смежных `visit/`.
> - **✅ `d3ecc3352a` (`B190`, `10/10 mut`, `54/54 PASS`) · `a300145a47` (`B187`, `5/5 mut`, `46/46 regress`) · `db5b0e18ae` (`B180`, `9/9 mut`, `6/6 ×2`):** `LeadMobileSheetContactCard` `#25D366 → #15803d` (`0` прод-хитов), `GlobalToast` без inline + `.sa-toast*` SSOT (`0 !important`, `11/11` AA), `10` CSS self-ref (`fastPrintPart01..03.css`) `→ 0`; `CommunicationsConversationsList pCTA 2 → 1`, `BARE_TEAL_BG_RE` SSOT, `quickActionConfig.tsx` семантические токены; `cbctAreaArrowTools.ts` перенос строк без `...` + bounds clamp.
> - **✅ `472deaafdb` (`B186`, `9/9 mut`, `@dental/shared` rebuilt):** последние `4` non-test файла `#0d9488` в `packages/shared/src` → `#0f766e` (`0` боевых хитов; тестовый `#0d9488` остался в `apps/web/src/__tests__/f11bWorkspaces.test.tsx:338`).
> - **✅ `8d3aa0f0b4` (`B179`, `10/10 mut`) · `e77c33677c` (`B182`, `8/8 mut`):** `useCbctDicomLoader.ts` (`1240L → 285L` + `5` DAG-модулей `mpr/dicomLoader/`) и `dicomSliceHeaderParser.ts` (`780L → 109L` + `4` zero-copy DAG-модуля). *В работе `B191`:* `dicomMultiFrameParser.ts` (`762L`).
> - **✅ `c3a26b9db8` (`B184`, `8/8 mut`, `5/5 ×2`):** `#25d366` в `apps/web/src/**/*.css` **`2 → 0`** (`mobileFeedSheet.css:45` + `oled` AA, `copilotHitlHeader.css:3`), снята самоссылка `mobile-patients-list.css:149` (`1 → 0`), `-19` семантических фолбэков в `6` CSS-файлах (остаток: `81` в наборе `B184` / `141` в широком, `85` TSX), `.sa-toast--success` объединён в `premiumCardSurfaces.css:67-71` (`0 !important`), `batch27` и `batch36` на PostCSS AST.
> - **✅ `e296cd9f06` (`B174`, `12/12 mut`, `4/4 ×2`) · `f8405ae013` (`B175`, `9/9 mut`, `5/5 ×2`) · `6d4e079218` (`B178`, `4/4 ×2`) · `f58e6f3176` (`B177`, `9/9 mut`):** `6` `-fg` сбросов в `06-print-a4.css` + `FinanceToolbarLeft.tsx:73`; `DayConfirmationsPanel` → `ScheduleOptionsMenu.tsx:455-466` (`+[X]` и `Escape`) + `#0f766e` PWA/Android; `BARE_TEAL_BG_RE 14/14` + `7` `aria-busy` + `pCTA=1` в `CampaignEditor`; `#0f766e` в `4` ф. `packages/shared`.
> - **🟡 В работе (НЕ `✅`!):** **`B189`** (`06-print-a4.css:992`, `5` token-only `var(--ok-fg,)` TSX), **`B191`** (`dicomMultiFrameParser.ts` `762L`), **`B196`** (`DeliveryQueueList:47`, `useDeliveryEnqueueMessage:36`, `DelimitedTileCard:70`, `shiftApiUtils:56,58`), **`B197`** (`cbctMetaNrrdIo.ts` `1050L`), **`B198`** (`chairside-ergonomics.css:69`, `fastPrintPart01..04.css` legacy фолбэки).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 6258a17a4e`, `DocsSync-Wave19` — `B161/162/164/166/167/168/169/171/172/173/176`):*
> - **✅ `6258a17a4e` (`B176`, `12/12 mut`):** `var(--ok-fg, ...)` в `apps/web/src/**/*.css` **`16/27 → 0/0`**, `-1 !important` в `premiumCardSurfaces.css:69`. *Хвосты:* дубль `.sa-toast--success` (`premiumCardSurfaces.css`, `shadowAnalystFindings.css`, `shadowAnalystDarkTheme.css`), самоссылка `mobile-patients-list.css:149` (`var(--primary-text, var(--primary-text))`).
> - **✅ `123985f0c3` (`B172`, `14/14 mut`, `5/5 ×2`) · `b35fa0e63c` (`B169`, `14/15 mut`):** Light Mode `A2hsPromptModal.tsx:64,130` (`pwaModal.css` `88dvh`), `cabinetCareWhatsApp.css` (`1.98:1 → 5.02:1/7.13:1`), `batch61` PostCSS AST (5 светлых тем), сняты `3` последних non-CSS `#2dd4bf` (`IntraoralScan3DViewerModal`, `endoCanalRenderer.ts:87` `#5eead4`, `TmjAxialGuideCard.tsx:187,236`); `Retry`/сброс XML/`requestSeqRef` в `Billing1CExportModal`. *Хвосты `B172`:* `mobileFeedSheet.css:45` (`#25d366`), `copilotHitlHeader.css:3` (fallback `#25d366`), `3` теста `extractRuleBody` (`batch27`, `batch36`, `batch175`).
> - **✅ `aae88d40d7` (`B161`, `14/14 mut`) · `e3f052b40c` (`B162`, `11/11 mut`) · `05adeb624b` (`B168`, `8/8 mut`) · `c295bc0618` (`B171`) · `723b98ba47` (`B164`, `12/12 mut`) · `7ba8ae2a6f` (`B173`, `9/9 mut`):** `ScheduleUnifiedToolbar --primary-fg`, **`22` `ok-fg` TSX** + `ReceiptPrintPayments print:text-emerald-800` (`HEAD` `apps/web/src` non-test `var(--ok-fg, #059669|#10b981) = 4/4` вне `components/`); `7` фантомных названий клиник очищены + Layer-0 `#0f766e` (`clinicBranches`, `whitelabel/contracts`); честный `403` без retry-шторма в `PatientAttachmentsPanel` (`batch88 842→843`) + сняты `8` брендов в `cabinetsCatalog.ts`; `20` тестов → `htmlButtonAssertions.ts` (`scan_disabled_fp 28→0`, `4` старых → `B178`); `9` файлов `visit/` на `effectiveClinicTimezone`. *Хвосты:* `06-print-a4.css` print resets (`B174` в работе), `manifest.json:13` / `styles.xml:6` (`B175` в работе), `RadiologyPatientResultsList.tsx:55` (`B180` в работе), бренды в `CopilotSettingsModal.tsx:345-350`, `copilotCatalogData.ts:206-207`, `ResultWorkstationSection.tsx:69`, `DicomImportManagerModal.tsx:40`, `DicomImportHeader.tsx:34`, `ImagingStageButtons.tsx:57`, `implantBrandTypes.ts:46-110`, `implantCatalogData.ts`, `demoPatientStudies*.ts`.
>
> *Предыдущий срез (`HEAD = ce3ffb7ec8`, `DocsSync-Wave18`)*
> - **✅ `81d3d83285` (`B165`, `27` ф., `+530/-63`, `12/12 mut`, `5/5 ×2`) · `9664dea5df` (`B152`, `17` ф., `10/10 mut`) · `8dd0eef119` (`B158`, `18` ф., `12/12 mut`, `2× PASS`):** `components/**/*.css` **`#2dd4bf` `5/9 → 0/0`** и **`var(--ok-fg, #059669|#10b981)` `8/12 → 0/0`** (`apps/web/src` non-test осталось `20` ф./`33` хита), **`--pc-primary-fg` на `11` тем** (фикс `cabinetInterventions.css:39` `3.02:1` dark), `bookingFloatingBottomBar.css:31`, `pwaModal.css`, `batch82CopilotWcagAndDarkSlate.test.tsx:883`; скрыты ложные `0`-чипы в `ClinicalProtocolsCatalogModal` до lazy-load; `#0f766e` на `/api/p/:code`, `/api/g/:shortCode` и `previewSvg.ts` (`B160`, а на тёмном splash `electron/main.cjs:618` сохранён `#0d9488`, `3.91–4.77:1`). *Новые UI-хвосты (`B172`/`B168`):* `apps/web/src/pwa/A2hsPromptModal.tsx:64,129-130` (Light Mode невидимый белый текст), `cabinetCareWhatsApp.css:51` (`1.97:1`), `apps/web/src/tests/batch61DarkSlateTealCluster2.test.tsx:322,326`, `cabinetsCatalog.ts` (`8` коммерческих брендов оборудования в `HEAD`).
> - **Предыдущий срез (`HEAD = origin/main = 567f3a5026`, `DocsSync-Wave17`):**
> - **✅ `34695ec9ef` (`B150`, `34` ф., `14/14 mut`, `10/10 ×2`) · `e27b8ce04e` (`B153`, `48` ф., `13/13 mut`, `4/4 ×2`) · `ca9c9af08d` (`B155`) · `567f3a5026` (`B156`, `7/7 mut`, `2× PASS`):** `bg-[var(--primary|teal)] text-white` **`23/30 → 0`** активных TS/TSX код-хитов (иконка `ScheduleUnifiedToolbar.tsx:315` у `B161`), `buttonTokens.ts:32` (`pillActive`), `DiagnosticDrawerNetworkTab.tsx:52`, `buttonMatrix.test.ts:117` (Unicode `…`); `components/**/*.css` `bg primary/teal + #fff` **`55 → 6`** (`--pc-primary` в `cabinetStyles/` у `B165`), `#0d9488` **`19 → 1`** (`chartsTokens.css:12`), fg `var(--teal|--primary)` **`3 → 0`**, `MobileTabBar.css` `#2dd4bf` **`3 → 0`**, **`-4 !important`** (`160/1999`), A4 `dentalLabWorkflowExport.ts` сохранён на AAA `#115e59`; `CitoEmergencyIntakeModal.tsx` → `unwrapApiEnvelope`; `10` тестов мигрированы на `htmlButtonAssertions.ts` SSOT (`DayConfirmationsPanel` осиротел → `ScheduleOptionsMenu.tsx` после `B161`). *Новые UI-хвосты:* `ocean` borderline `4.5018:1` (`MobileTabBar.css`), `bookingFloatingBottomBar.css:31`, ~`30` хрупких `disabled`-проверок из `scan_disabled_fp.mjs`, `W1` sidecar / `W5b` `R`/`T` (`B166`).
> - **Матрица `4-State PNG` (целевые `24` экрана = `22` пресета `scripts/visual-presets.json` + `2` экрана X-Ray/студии; всего в `screen-targets.mjs` `74` цели / `21` `views`):** `scripts/check-ui-xray.mjs` + `scripts/visual-harness.mjs` (`1440×900` & `390×844` Light/Dark + темы `01-tokens.css`: `light`, `dark`, `ocean`, `emerald`, `cyber_xray`, `night`, `sakura` + `08AA W1..W8` Darkroom).
> - **✅ `B147` (`325211830e`) + `B146` (`14bcaa18e6`) + `B144` (`45c158a174`):** `8` файлов `var(--ok-fg)` (`28` ф. / `45` хитов осталось в `HEAD = 067ac347f5`), убран дубль Close в `EgiszAuditLogDrawer` и `_onToggleConfirmations`, `200 OK` до `"Сохранено!"` в `PatientFieldRequirementsSettings`. *Открытые UI-хвосты:* `publicAppointmentActions.ts:52` & `publicGapOfferRoutes.ts:61` (`#0d9488`+`#fff` `3.74:1`, **`B158`**), `electron/main.cjs:618`.
> - **✅ `ff527443ee` (`B139`, `60` ф., `14/14 mut`, `2× PASS`) · `9b038bc201` (`B141`, `14` ф., `17/17 mut`, `8/8 ×2`) · `70482698e3` (`B138`, `83` ф., `10/10 mut`) · `3402fc31aa` (`B136`, `8` ф., `10/10 mut`):** `54` прод ф. + `BUTTON_CLASSES.primary` (`buttonTokens.ts:15-16`) → `--primary-fg`/`--on-teal` (исправлены `ocean 2.14:1`, `emerald 1.92:1`, `cyber_xray 1.41:1`, `#0d9488 3.74:1`; `1-line bg-[var(--primary)]+text-white` **`66/90 → 22/29`**, остаток **`B150`** `23` TS/TSX + `buttonTokens.ts:31-32` `pillActive`, **`B153`** `40+` `components/**/*.css`, `buttonMatrix.test.ts:117` `"Проверяем PIN..."`); raw `rgba`/teal/indigo/gradient → токены в `12` ф. (**`CSS fg color: var(--teal) = 0`**!), фикс ложно-зелёного битого SHA `WizardVerifyStage.tsx:63`, `M9/M10` (*остаток `B147`: `8` ф. `var(--ok-fg, #059669)` + `informedConsent.css` 2FP*); `0` прод-затенений `clinicProfileDraft?.timezone` (`5/5` легальных, `106` импортёров); честный darkroom `cbct-clipped-voxel-badge` (`>0` only, `15.7:1`, `10 мм`).
> - **✅ `598a3b7a06` (`B137`, `21` ф., `8/8 mut`, `51/51 ×2`) · `ac2ca74277` (`B133`, `17` ф., `10/10 mut`) · `22aa05ea11` (`B134`, `17` ф., `9/10 mut`) · `1590511011` (`B135`, `26` ф., `8/8 mut`):** `RadiologyReferralPreviewPane:75` QR (`w-16 h-16 p-2 data-preserve-white`), `"1 142"` → `0` (динамич. `Intl`+`formatPlural`, `ClinicalProtocolsCatalogModal:41` у `B152`), `ImagingStudyListEmptyState:93`; `DenteButton`/`DenteCheckbox`/`uiPrimitives.css` → `--primary-fg` (**`components/ui/` = `0` non-test `text-white`!**); `DiagnosticsCbctSection` Day-1 без `3 800 ₽`/`Picasso/Ez3D`; `VisitAnamnesisTab` `pCTA 2→1` + динамический счётчик; выжжены `DEMO_AUDIT_LOGS` в `EgiszAuditLogDrawer.tsx` (`0` хитов, честный empty state; `:212` тост вместо API в проверке `B146`); `FamilyWallet*` (`--primary-fg`/`.dente-money`).
> - **✅ `844665fdae` (`B130`, `37` ф., `9/9 mut` SHA-verified) · `1c6a43eca6` (`B132`, `10` ф., `10/10 mut`):** финальный свип `84 → 0` `teal-\d+`/bare accent в `7` папках (`settings/schedule/treatment-plans/documents/communications/ui/dsd`, `18` darkroom/print, `0` `bg-primary+text-white`); `batch39` dual token, `-4` dead CSS, `BookingTelegram1Tap.tsx`. *(Хвосты: `rgba(13,148,136,0.08/0.14)` в `ClinicLicenseActivitiesGrid:43`, `TaxSystemSelector:57`, `OfflineBackupVaultPanel:453`, `WizardVerifyStage:126`.)*
> - **✅ `04d667cc2a` (`B124`, `35` ф., `11/11 mut`) · `f52be7b399` (`B129`, `130` ф., `10/12 mut`) · `3ee9104156` (`B128`, `71` ф., `16/16 mut`) · `b87121016c` (`B126`, `129` ф., `10/12 mut`) · `f4616c0bbf` (`B123`, `35` ф., `12/12 mut`) · `db88bc0c28` (`B118`, `70` ф., `12/12 mut`) · `37b45109e2` (`B127`, `121` ф., `10/13 mut`):** **`0` non-print `#0f172a` CSS** в `apps/web/src/styles/**`; `0` accent/teal/hex в `11` доменах `B129`, `5` папках `B128` (`onboarding/ortho/pay/ped/perio`), `6` папках `B118` (`308→0`, `-8 !important`), `visit/` (`104+` ф., `15` CSS), `25` ф. `patients/` (**2FP `git rm DrawerHeader.tsx`**); `radiology/` `135 → 3` ф., `cbctTunerStyles.css:10` `@layer components`, `0` `#0d9488`, `MobileFilterPopover >=44px`.
> - **Живые счётчики non-test (`apps/web/src`, `git grep HEAD = c15675ac3b`):** **`text-[var(--primary)] = 35 ф. / 89 хитов`** · **`text-[var(--teal)] = 2 ф. / 2 хита`** · **`bg-[var(--primary)]/ = 7 ф. / 7 хитов`** · **`bg-[var(--teal)]/ = 0/0`** · **`text-teal-\d+ = 10/19`** · **`bg-[var(--primary)]+text-white` (1-line): `22 ф. / 29 хитов`** (`B150`/`B153`) · **`var(--ok-fg, #059669) = 8 ф.`** (`B147`) · CSS: **`!important = 161 ф. / 2015 хитов`** (baseline `1873`), **fg `color: var(--primary) = 0`**, **fg `color: var(--teal) = 0`** (`B141` закрыл `informedConsent.css:20` и `bottomNavTrigger.css:50`), **`max-width: 768px = 158 ф. / 181 хит`**. *Хвосты:* `boneDensityMischMath.ts:485,546`, `CbctColormapFlyout.tsx:316`, `ScheduleFilterChips.tsx:52`, `constants.ts:84` (`"MAX (1С)"`), `batch39DarkSlateTokensContrast.test.tsx:296`, `buttonMatrix.test.ts:117`, `informedConsent.css` 2FP.
> - **✅ `2e09e87a6f` (`Batch112`, `193` ф., `+2431/-1103`, `9/9 mut`) + `41fd0eca2f` (`Batch114`, `74` ф., `9/9 mut`) + `19cc664a6b` (`Batch122`, `26` ф., `12/13 mut`) + `5c14a5b05f` (`Batch115`, `11/11 mut`):** в `467` `styles/` CSS fg `var(--primary|--teal)` **`92 → 0`**, solid bg teal **`64 → 0`**, unscoped `html.dark` **`193 → 0`**, missing `oled` **`269 → 0`**, raw hex **`149 → 0`**, **`-36 !important`**, auth PIN-pad 5 light themes; `0` primary/tints/`teal-*` в `74` booking/topBar/clinical studios (`--dbw-primary-text`, `44px` gnatho); ortho darkroom `--palette-graphite-*` + `0` analytics/copilot low tints; 2FP dead CSS (`toothDrawerAnesthesia.css`, `inventoryPackageWriteoff.css`).
> - **✅ Ранее (`B94..B108`, `B82/85/87/88/92/95`):** `0` accent fg/тинтов в `catalog/payroll/chat/finance` (`B106`), `auth/network-hq/autopilot/medlegal/tg/vk` (`B108`), `ui/marketing/plans/workspace/BeforeAfter` (`chartsTokens` 11 тем+`oled`, `B103`), `portal/selfCheckin/tgMiniApp/A4` (`B99`), `lab/sanpin/recalls` (`B98`), `pickChairMarkerInk` (`B100`), darkroom `--palette-graphite-*` (`B107`), `copilot-history-trigger` (`B94`), `radialMenu`/`VoiceOverlay` (`B96`), `shell/billing/patients/schedule/settings/documents/surgery` (`B82/85/87/88/92/95`, `-28 !important`).
> - **Живые счётчики non-test (`apps/web/src`, `HEAD = 05f63fd76e`, `git grep`):** **`text-[var(--primary)] = 296 ф. / 759 хитов`** (было `297/766` в `9664fc8c80`, `382/941` в `413804c5ab`, `760/1694` в `5588bf7d75`) · **`text-[var(--teal)] = 42 ф. / 71 хит`** (всего `primary|teal`: **`329 ф. / 830 хитов`**) · **`bg-[var(--primary)]/ = 74 ф. / 129 хитов`** (было `78/137`) · **`bg-[var(--teal)]/ = 2 ф. / 2 хита`** (было `5/7`) · **`text-teal-\d+ = 119 ф. / 212 хитов`** (`*-teal-\d+ = 150 ф. / 297 хитов`) · CSS: **`!important = 162 ф. / 2028 хитов`** (baseline `ui-purity-baseline.json` `css_important = 1873`), **fg `color: var(--primary) = 0`**, **fg `color: var(--teal) = 0`**, **`max-width: 768px = 159 ф. / 182 хита`**. Топ остатка TSX: `CbctVolume3DHeaderToolbar:20`, `AnalyticsHeaderBar:19`, `cbctStudioTypes:16`, `CashShiftRevenueAndCashPanel:11`, `CbctHotkeysStatusBar:10`, `CbctTools3DMenu:10`, `EndoWorkspace:10`. *Хвост теста:* `batch39DarkSlateTokensContrast.test.tsx:296` (устаревший ассерт vs `bookingThemes.css:9-10`).
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`) + `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** `analytics/` `90` WCAG (`0/0` non-test), `OnlineSelfBookingCard`/`AdminTelephonyCard` токены и `ё`.
> - **✅ `5b984f34a8` (`Batch74`, `38` ф., `8/8 mut`):** `17` `cabinetStyles/*.css`, фикс специфичности **`html.dark:not([data-theme="light"])`** + `5` недостающих тем (`AA>=4.5:1`), последние `6` `--primary-rgb` → `0`, `implant`/`surgery` `primary-text`, атомарная `ё` в `9` файлах. *Хвост:* `3` `border-color: var(--pc-primary, #0d9488)` фолбэка (`cabinetConsentsAndHotline.css:63`, `cabinetInvoices.css:88,128`).
> - **✅ `10fb211e0a` (`Batch75`, `25` ф., `10/10 mut`):** `ChairsidePackageHeader pCTA=1`, `multiline` в `ChairsideExpressGrid`, Day-1 `«—»` + `requiresManualPricing`. *Хвост:* `47` строк `h-auto` в `visit/`.
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** darkroom-токены в Light/`sakura`/`warm_sand`, 5-шаговый трек `call_center_operator`, монтаж `CbctProblemReportModal`.
>
> **Предыдущий срез `2026-12-30` (`HEAD = 720592d4ef` — `B64/66/67/65/69/63/70` + `B52..62`):**
> - **✅ `7fb2d3d58c` (`Batch64`, `11` ф., `+535/-61`, `9/9 mut`, `css_important 1786/1873`):** `ImplantPassportCard` (`11` `primary-text`, `--primary-rgb`, **правило SVG `fill="var(--primary-fg)"`**), **`-15 !important` в `layer(legacy)`** (`dente-redesign.css` + `modules/dente/documents.css` — **бан `!important` в `layer(legacy)`**, перебивающего `layer(overrides)`!), `documentsPayloadCard`/`AuditTrailMetricsGrid`/`cabinetButtons` AA 11 тем, `ё` в швах. *Очередь `B74`:* `17` файлов/`19` хитов `--pc-primary`, `cabinetThemeOverrides.css`, `7` `--primary-rgb`, `implantCatalogData:290`/`implantClinicalGeometry:308`, `Плетеный`/`шелк`. *Прочие:* `docNavPart09.css:5-18`, `.compact-top-button` (тест `workspaceTopbarActions:154-161`).
> - **✅ `38008589d4` (`Batch66`, `15` ф., `9/9 mut`):** Day-1 пакеты визита с `«—»` и неблокируемой кнопкой (`ChairsideDiagnosisPackageCard`, `ChairsidePackageServiceList`, `EmkServicesSection`). *Очередь `B75`:* `ChairsidePackageHeader:48-61` `pCTA`.
> - **✅ `20f3f583d8` (`Batch67`, `17` ф., `8/8 mut`):** Empty State «Загрузить типовой прайс» в `PricelistStudioModal`/`PricelistStudioTableView` + 5-шаговый трек `curator` в `WelcomeSlideshowModal`.
> - **✅ `0ae91d9a5e` (`Batch65`, `14` ф.):** 2FP снос мёртвых `warehouseStudio.css` (`324L`) + `warehouse.css` (`6L`).
> - **Очередь 4-State PNG:** **`B64`, `B66`, `B67` (`PricelistStudioModal`, `WelcomeSlideshowModal`)**, `B48`, `B53`, `B57`, `B61` (+ `B40/B42/B43/B46/B49/B50`).
> **Предыдущий срез (`2026-12-30`, `HEAD = d360033497`):**
> - **✅ `7978ace329` (`Batch61`, `42` ф., `+707/-282`, `22/22 ×2`, `11/11 mut`):** вычищены `41` CSS (`-99` `#1e293b/#0f172a/#334155`, `-16` rgba, `-13` fg `var(--teal)`, `-5` `#0d9488`, **`-15 !important`**), исправлен контраст кабинета `cyber_xray` **`1.43:1 → 5.36:1`**.
> - **✅ `abd98dcf65` (`Batch53`, `16` ф., `+470/-63`, `93 ×2`, `9/9 mut`):** в `12` файлах `apps/web/src/components/visit/surgery/` заменены `16` `text-[var(--primary)]` → `text-[var(--primary-text)]` + убран неопределённый `--primary-rgb` (теперь **`0/0`** non-test хитов в `visit/surgery/`), восстановлена `ё`.
> - **✅ `2b66bf51d6` (`Batch57`, `15` ф.):** `b2bDeadFormsAndFakeCards6G.test.tsx` (`6/6`) — убран мёртвый чек `/data-variant="primary"/`; `SettingsStaffTab` fail-closed `"unknown"`.
> - **✅ `351f5b5443` (`Batch58`, `48` ф., `+50/-3095`):** `git rm` **`40`** мёртвых файлов (`TelegramBotStudio.css`, `telegramBotPresets.ts`, `9` `botPresets/*`, `29` `styles/studio/botStudio*.css`), снят `BotTokenStep|` из `check-copy-slop.mjs`.
> - **✅ `d360033497` (`Batch48`, `31` ф., `9/9 mut`):** `CopilotStudioHeaderAndTabs.tsx` — открыт `copilot-history-trigger` на `390×844` (`>=44px`), скрыта подпись «Готов» на узких экранах, усилен `copilot-mobile-mode-toggle` (`aria-pressed`, `>=44px`).
> - **Живые счётчики non-test (`HEAD = d360033497`, `git ls-files`):** CSS (`1139` ф.): `#1e293b|#0f172a|#334155 = 165/371` · `!important = 166/2120` (baseline `ui-purity-baseline.json` `css_important = 1873`) · `#0d9488 = 175/348` · `color: var(--teal) = 127/140` · `color: var(--primary) = 2/3` · `var(--primary-strong)/var(--primary-hover)/var(--teal-dark) = 0`. TS/TSX (`8062` ф.): `text-[var(--primary)] = 939/2148` (`visit/surgery/ = 0/0`) · `max-md: = 445/2276`.
> - **Очередь 4-State PNG (ранее):** `B48`, `B53`, `B57`, `B61` (+ `B40/B42/B43/B46/B49/B50`). **Примечание:** `warehouseStudio.css` и `warehouse.css` **удалены (`B65 0ae91d9a5e`)**, `dente-redesign.css`/`documents.css`/`documentsPayloadCard.css`/`AuditTrailMetricsGrid.tsx`/`cabinetButtons.css` закрыты в **`B64 7fb2d3d58c`**.
>
> **Предыдущий срез `2026-12-30` (`HEAD = 6b78c07c4b` — `Batch35` + `Batch39+Batch41` + `Batch50`):**
> - **✅ `bbd8b42efe` (`Batch35`, `35` ф., `73/73 ×2`, `8/8 mut`):** выжжены dark hex и `-6 !important` во всех `26` CSS `settings/telegram/styles/studio/botStudio*.css` и `photography/styles/photoCollage.css` (`0` остаточных `#1e293b|#0f172a|#334155`).
> - **✅ `a432ef77be` (`Batch39+Batch41`, `80` ф., `+1270/-544`):** вычищены `41` dark-slate CSS (`-186` хитов, `-8 !important`, cyclic glass fix) и `43` teal-text CSS (`11`-темный WCAG AA + правило **`--palette-teal-300` для постоянных darkroom-канвасов** + `-3 !important`) + `dentalLabWorkflowExport.ts:66` (`:root { --primary: #115e59; }`).
> - **✅ `6b78c07c4b` (`Batch50`):** `generateEndoCardPrintHtml.ts:52,56,74` (`:root { --primary: #115e59; }` WCAG AA для печати).
>
> **Предыдущий срез `2026-12-29 22:15Z` (`HEAD = 0cb698353b` — `Batch36` + `Batch38` + `Batch30` + `Batch24` + `Batch34`):**
> - **✅ `6eabe3c947` (`Batch36`, `41` ф., `+384/-58`, `9/9 ×2`, `5/5 mut`):** в скоупе батча `color: var(--primary-strong)` `1→0`, `var(--primary-hover)` `7/10→0/0`, `var(--primary)` `38/51→4/7`, фикс `mobileRadiology.css` darkroom badge + `mobileLabContact.css` `color-mix`. **Живой скан non-test `apps/web/src` (остаток):** `color: var(--teal)` `224` ф. / `358` хитов (`Batch41` — скоуп `149` ф. / `18` AA fails), `color: var(--primary)` `90/172`, `var(--primary-strong)` `7/8`, `var(--primary-hover)` `11/13`; хвосты: `dentalLabWorkflowExport.ts:222,240,257`, `cabinetThemeOverrides.css:95-125`, `styles/modules/components/button-primitives.css:543-546`, `styles/contrast-fixes.css:208-255`.
> - **✅ `8c35109495` (`Batch38`):** `FinanceShiftChannelsStrip.tsx:106` (`font-mono` → `font-sans tabular-nums`, убран визуально двойной пробел `"138  платежей"`), `ё` в ортодонтии. **🟡 В работе (`in-flight`):** `Batch35` + `Batch39` ждут `Batch41` (`var(--teal)` CSS).
>
> **Предыдущий срез `2026-12-29 20:18Z` (`HEAD = c178900ea1` — `Batch20` + `Batch27` + `R4 ACCEPT 9.7/10` + `Batch25`):**
> - **✅ `d7ee8a825a` (`Batch20`, `9` ф., `9/9 mut`):** `tab-clinical-bundles` `scrollIntoView`, `stripBundleTitlePrefix`, `WhatsappChannelPanel` `"Параметры каналов"`, полный `seriesInstanceUid` без `...`.
> - **✅ `cd5f0fd617` (`Batch27`, `30` ф., `5/5 ×2`, `8/8 mut`):** `11`-темный WCAG AA (`sanpin-badge-gov` `3.37→4.57:1` light / `3.76→4.82:1` emerald, `datamatrix-indicator` `3.87→4.82:1`), `staffMessengerContainer.css` (`-6 !important`, `var(--primary-fg)`), `roleOnboardingCatalog.ts:358` без `"12"`, CSS `#1e293b` **`84/127→76/115`**, `color: var(--primary)` в скоупе `Batch27` `63/86→38/51` (весь `apps/web/src` = `88` CSS / `175` хитов; `contrast-fixes.css:307` = `--primary-strong`), `color: var(--teal-dark)` (`1→0` в скоупе Batch27; на диске `5` прод CSS + `1` тест), `ui-purity 1850/1873`.
> - **✅ `c5c38617d8` (`R4`, `21` ф., `ACCEPT 9.7/10` | `Текст 9.6/10`):** `tourShortcutTruncated:false`, меню `Ещё` (`pointerdown`/`Escape`/фокус/`aria-haspopup="menu"`), `shiftDotToTextGapPx:6`, `MaxChannelPanel` (`"Команда и права"`/`"Параметры каналов"`, `17/17 ×2`, `3/3 mut`; миноры: двойной пробел `"138  платежей"`, повтор MAX, `Прием→Приём`).
> - **✅ `47fc187ccb` (`Batch25`, `9` ф.):** выжжены `#1e293b`/`#0f172a`/`#334155`/`!important` в `botStudioModal.css` + `photoCamera.css` + `PhotoCalibrationDrawer.tsx` (`29` CSS в `settings/telegram/styles/studio/` + `18` строк в `photoCollage.css` остаются в очереди).
>
> **Предыдущий срез `2026-12-29 19:41Z` (`HEAD = da0bf17d77` — `Batch18` + `Batch14` + `Batch13`):**
> - **✅ `da0bf17d77` (`Batch18`):** закрыты **`10` WCAG AA alpha падений → `0`** в `6` тёмных темах (`01-tokens.css`, `emerald`: `--teal-2: #6ee7b7`, `--teal-text/--accent-text/--primary-text: #a7f3d0`, `--ok-fg: #6ee7b7`, `--warn-fg: #fcd34d`, `--bad-fg: #fca5a5`, сохранён `--primary + #fff`), динамические `.length` счётчики ролей (`13/5/8`), `SignatureModalFooter.tsx`, чистка `checkoutFiscalFeedback.css`/`list-redesign.css`/`cards-chips.css` (`57/57 + 7/7 ×2`, `8/8 mut`). *Остатки (`Batch27` берёт первые `20`):* `sanpin` `3.37/3.76:1`, `color: var(--primary/--teal-dark)` (`40+/27` ф.), `27+` `#1e293b` fallback, `roleOnboardingCatalog.ts:358` (`"12"`).
> - **✅ `bcf2b9c2fb` (`Batch14`):** `34` CSS + `7` TSX модалки ужаты до `<=88dvh` (`flex min-h-0/shrink-0`), `sanitizeTelHref` (`ChairsidePatientQuickBar.tsx:79`), скрыт фейковый `+7800`.
> - **✅ `cc96b2a667` (`Batch13`):** снят дубль «Закрыть» (`DocumentAuditModalFooter.tsx`), `44px` кнопки дублей (`PatientPotentialDuplicatesList.tsx`), `inputMode="decimal"`.
>
> > 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📚 Портал Документации (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
> Канонический статус: Этот документ регламентирует стандарты вёрстки, эргономики, 3-уровневой архитектуры (Tier 1 Hot Path, Tier 2 Warm Context, Tier 3 Cold Backoffice), дизайн-токенов и управления состоянием фронтенда DENTE Dental CRM (`apps/web/src/`).
> Связанные документы конституции:
> - [AGENTS.md](file:///C:/Clinic_MVP/dental-crm/.agents/AGENTS.md) — Главная конституция и операционный мандат.
> - [INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) — Центральный реестр документации.
> - [AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md) — Поведенческий кодекс и конституция ИИ-ассистента DENTE.
> - [AI_ASSISTANT_ARCHITECTURE.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_ARCHITECTURE.md) — Спецификация когнитивного ядра и агентного харнесса.
> - [FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md) — Полная архитектурная карта всех 14 экранов, шторок, модалок и студий.
> - [CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md) — Движок клинических правил и валидации приёма.
> - [BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md) — Финансовые правила, касса 54-ФЗ и семейные кошельки.
> - [DOCUMENTS_LIFECYCLE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DOCUMENTS_LIFECYCLE.md) — Печать документов, акты и подписание УКЭП/РЭМД.

---

## 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: СОЛО-ВРАЧ И НЕБОЛЬШАЯ КЛИНИКА (1–3 КРЕСЛА, МАНДАТ 8n)

> 🎯 ДО БОЛЬШИХ СЕТЕВЫХ КЛИНИК НАМ ЕЩЁ РАСТИ И РАСТИ!
> 
> Наш главный, первичный и самый массовый пользователь — это соло-врач на аренде кресла (ИП, самозанятый) и небольшая частная клиника на 1–3 установки.
> 1. Вся UI-эргономика (1 строка тулбара 32–36px, отсутствие навязчивых модалок, тач-таргеты ≥ 44px, 0-клик статусы одонтограммы, быстрая запись за 5 сек, касса 54-ФЗ без ИНН физлиц) строится в первую очередь для максимального комфорта соло-врача и компактного коллектива.
> 2. Сетевые модули (филиалы, сложные аудиты, ЕГИСЗ, МДЛП) закладываются по закону отсутствия тупиков (Zero Dead-Ends), но НИКОГДА не загромождают экран соло-врача.

---

## 🏛️ 1. УНИВЕРСАЛЬНАЯ 3-УРОВНЕВАЯ АРХИТЕКТУРА (THE 3-TIER INTERACTION DOCTRINE)

Любой интерфейс в DENTE строго декомпозируется на три функциональных уровня взаимодействия:

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ TIER 1: HOT PATH / IN-THE-ZONE (0 КЛИКОВ / ВСЕГДА НА ХОЛСТЕ)                    │
│ Доминантный холст (зубная формула, сетка расписания, быстрый чек 54-ФЗ,         │
│ статус пациента, аллергии, экстренная острая боль). БЕЗ МОДАЛЬНЫХ БАРЬЕРОВ.     │
└──────────────────────────────────────┬──────────────────────────────────────────┘
                                       │ 1 клик / Hover (150ms)
┌──────────────────────────────────────▼──────────────────────────────────────────┐
│ TIER 2: WARM CONTEXT / ENTITY DRAWER & ACCORDIONS (1 КЛИК / ВСПЛЫВАЮЩИЙ КОНТЕКСТ)│
│ Боковые шторки (QuickBookingDrawer, EndoCanalMeasurementDrawer), Hover HUD,     │
│ аккордеоны техкарт, дозировки анестезии, распределение семейного баланса.       │
└──────────────────────────────────────┬──────────────────────────────────────────┘
                                       │ Явный вход в специализированный кабинет
┌──────────────────────────────────────▼──────────────────────────────────────────┐
│ TIER 3: COLD BACKOFFICE / DEDICATED STUDIOS (СТУДИИ / КАБИНЕТНЫЙ РЕЖИМ)         │
│ Тяжелые 3D MPR КЛКТ реконструкции, экспорт CDA R3 ЕГИСЗ с УКЭП КриптоПро,       │
│ зарплатные ведомости Т-51 / табель Т-13, справка ФНС КНД 1151156, аудит склада. │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 🟢 Tier 1: Hot Path / In-The-Zone (0 кликов / Оперативный контур)
- Доминантный холст: Основная рабочая область (зубная формула FDI 11–48/51–85, сетка расписания на день, активный дневник приёма) занимает $\ge 70\text{--}80\%$ площади экрана.
- Мгновенный триггер действий (0-клик):
  - 1-клик смена статуса зуба из палитры состояний.
  - Мгновенная фиксация острой боли (красный флаг).
  - Срочный чек 54-ФЗ с суммой к оплате и выбором способа расчета в 1 тап.
- Абсолютный запрет блокирующих оверлеев: Никаких модальных диалогов подтверждения (`window.confirm`) на главном пути врача.

### 🟡 Tier 2: Warm Context / Inline Drawers & Hover HUD (1 клик / Контекстный слой)
- Привязка к сущности: Контекстные панели выезжают справа или снизу строго по клику на конкретный объект (зуб, запись в календаре, строку счёта).
- Эргономика раскрытия:
  - Hover HUD: Всплывающий контекст за $0.15\text{s}$ (150ms) над карточкой записи без сдвига сетки (`backdrop-blur-md bg-[var(--paper-strong)]/90 border border-[var(--line)] shadow-xl`).
  - Entity Drawer: Боковая шторка шириной $400\text{--}480\text{px}$ для быстрой записи (`QuickBookingDrawer`), эндодонтических промеров каналов (`EndoCanalMeasurementDrawer`) или журнала стерилизации.
- Закон Анти-Матрешки (Max Depth = 1): Запрещено открывать карточку внутри карточки или модалку поверх шторки.

### 🔵 Tier 3: Cold Backoffice / Specialized Studios (Студии / Кабинетный режим)
- Изоляция тяжелых вычислений: Специализированные рабочие пространства, не замедляющие горячий рендер:
  - 3D DICOM / MPR просмотрщик КЛКТ (`CbctMprImplantStudioModal`).
  - Криптографический модуль подписания ЕГИСЗ РЭМД с УКЭП (`EgiszRemdSigningModal`).
  - Модуль расчета зарплат врачей по форме Т-51 (`DoctorPayrollModal`).
  - Налоговые справки ФНС по форме КНД 1151156 (`TaxDeductionCertificateModal`).
- Строгая математика: Только целочисленные копейки, строгие схемы валидации Zod, аудит версий.

---

## 🛑 2. МАНДАТ 8e: ЗАПРЕТ НА ПАЛКИ В КОЛЁСА ВРАЧАМ И ПЕРСОНАЛУ

В частной стоматологической клинике софт обязан помогать врачу лечить пациентов, а не служить бюрократическим цербером госбольниц:

1. Никаких заблокированных кнопок без причины:
   - Кнопки «Сохранить», «Завершить приём», «Добавить услугу», «Печать» **НИКОГДА не должны быть серыми (`disabled`)** из-за незаполненных второстепенных полей (температура, пульс, влажность, 50 пунктов соматической анкеты).
2. Физиологическая норма по умолчанию:
   - Анамнез и осмотр заполняются нормой в 1 клик («Соматически здоров / норма»). Врач тратит время только на фиксацию патологии.
3. Черновики и свобода правок:
   - Запрещены 24-часовые блокировки ЭМК намертво. Врач имеет право исправлять свои дневники с фиксацией аудита («Исправленному верить»).
4. Печать в любой момент:
   - Карта приёма, ИДС, акты и сметы печатаются в любой момент: если визит открыт — с водяным знаком «ЧЕРНОВИК», если закрыт — «ПОДПИСАНО ВРАЧОМ».
5. Защита от потери данных (Autosave):
   - Debounced Autosave сохраняет любой ввод текста на лету в локальное состояние / IndexedDB. Звонок телефонии или закрытие вкладки не уничтожают дневник визита.
6. Свобода скидок и переделок:
   - Врач вправе применить скидку вплоть до 100% (гарантийная переделка, персонал) без ввода мастер-паролей администратора.
7. Регистратура без барьеров:
   - Запрещено требовать обязательного назначения ассистента при создании записи в расписании.
   - Регистратор вправе распечатать пустой договор со строками `_______` для ручного заполнения до осмотра без 403-ошибок.
8. Касса 54-ФЗ без вымогательства ИНН:
   - Запрещено требовать ИНН с физических лиц при оплате картой/наличными (по закону 54-ФЗ ИНН обязателен только юрлицам и ИП).
   - Комбинированная оплата (нал + карта + аванс + бонусы) проводится в 1 клик.
9. Бесшумный склад и ресурсы:
   - Списание расходных материалов и медикаментов в 1 клик без создания бюрократических комиссий.
   - Мягкий овердрафт: задержка накладной не блокирует проведение лечения (выводится мягкое предупреждение с минусовым остатком партии).
10. Молниеносный рентген:
    - Снимок визиографа открывается $< 50\text{ms}$ в полном разрешении датчика. Нейросеть запускается исключительно по явной кнопке врача. Робот не имеет права молча перезаписывать диагнозы в зубной формуле без подтверждения врача.
11. НАХУЙ АУТИСТИЧЕСКОЕ ГОВНО И СИМУЛЯТОРЫ РЕАЛЬНОСТИ (ТОЛЬКО ПАКЕТНАЯ ОБРАБОТКА БАТЧАМИ В 1 КЛИК):
    - СЫРЫЕ СЛОВА СОЗДАТЕЛЯ (1:1 VERBATIM КАПСОМ):
      > *«НАХУЙ АУТИСТИЧЕСКОЕ ГОВНО И СИМУЛЯТОРІ РЕАЛНОСТИ! ЕЩЕ РАЗ КАПСОМ ВЕЗДЕ НАХУЙ! ЗА ЕТО Я ВАС БУДУ УБИВАТЬ НАХУЙ! НИКАКИХ НЕНУЖНІХ ВІСЕРНІХ ДЕБИЛЬНІХ ФУНКЦИЙ КОТОРІЕ НИКТО НЕ БУДЕТ ЮЗАТЬ! ЕСЛИ АГЕНТ ИЛИ СУБАГЕНТ ЗАДУМАЛСЯ НАД ФИЧЕЙ ТО НЕОБХОДИМО РЕДТИМ ИНКВИЗИТОРСКИЙ АУДИТ БУДЕТ ЛИ ЕЕ КТО НИБУДЬ ВООБЩЕ ЮЗАТЬ КОГДА ЛИБО БЛЯДЬ ЖЕСТКИЙ И РЕАЛИСТИЧНІЙ!»*
    - ПОЛНЫЙ СНОС МИКРО-ДРОЧИ И ПОШТУЧНЫХ СКАНИРОВАНИЙ:
      * Запрещены любые поштучные сканирования крафт-пакетиков у кресла врача, ручной ввод сотен вспомогательных микро-параметров и симуляторы физических сред!
      * Вся стерилизация, складские списания и регламентные журналы (Форма 257/у, ПСО) работают СТРОГО КРУПНЫМИ БАТЧАМИ НА СМЕНУ В 1 КЛИК в бэкофисе медсестры/ЦСО, не отнимая ни секунды времени у врача на приёме.
    - ЖЕСТКИЙ РЕДТИМ ФИЛЬТР ВОСТРЕБОВАННОСТИ: Любая кнопка, модалка или поле, которое не будет реально использоваться персоналом живой клиники РФ на 1–5 кресел — НЕМЕДЛЕННО ВЫЖИГАЕТСЯ ИЗ ИНТЕРФЕЙСА!

---

## 🖥️ 3. СТАНДАРТЫ APPLE macOS & iOS CLINICAL HIG

### 🖥️ Десктопная рабочая станция врача и регистратуры (macOS Studio HIG / 80% сценариев)
1. Компактные тулбары 32–36px:
   - Запрещен «частокол» кнопок и многоэтажные панели. Вспомогательные кнопки имеют высоту $32\text{--}36\text{px}$ с аккуратными отступами (`gap-1.5` / `gap-2`).
2. Статусная капсула клиники (Clinic Control Pill):
   - Все фоновые датчики (АТС, синхронизация базы данных, касса 54-ФЗ, выбор филиала) объединены в компактную статусную капсулу в верхнем баре (`workspaceTopbar`).
3. Разделение рабочих зон (Zero-Distraction Law):
   - Экран врача (`VisitView`) — стерильная зона. Врач у кресла не отвлекается на телефонные звонки: телефония для роли `doctor` беззвучна и скрыта.
   - Экран администратора — зона многозадачности: софтфон оформлен как тихий фоновый виджет, не перекрывающий таблицы расписания.

### 📱 Мобильный интерфейс и планшет у кресла (iOS Clinical HIG / 20% сценариев)
1. Запрет на плавающий мусор (Zero Floating Blobs):
   - Категорически ЗАПРЕЩЕНО размещать плавающие кнопки (FAB), круглые/квадратные виджеты телефонии или оверлеи поверх рабочих таблиц и списков.
   - Все элементы управления принадлежат структуре экрана: Top Bar, Bottom Sheet или контекстное меню карточки.
2. Верхний амбиент-баннер событий:
   - Входящие звонки для администратора выезжают сверху в виде плавной капсулы (`[ 🟢 Пациент (Острая боль) • Ответить | Сброс ]`), не перекрывая слоты расписания.
3. Segmented Control вместо 2500px скролл-туннеля:
   - На экранах $\le 640\text{px}$ запрещено выстраивать 3 тарифа лечения вертикальной портянкой на 2500px.
   - Используется нативный Segmented Control `[ Эконом | ★ Оптимум | Премиум ]` либо горизонтальный Swipe-стек: мгновенное переключение тарифа на одном экране с нулевым паразитным скроллом.
4. Тач-таргеты:
   - На планшетах и мобильных устройствах интерактивные элементы имеют размер $\ge 44\times 44\text{px}$ для уверенного нажатия медицинскими перчатками.

---

## 🎨 4. ДИЗАЙН-ТОКЕНЫ, ТЕМЫ И WCAG AAA КОНТРАСТНОСТЬ

### 🚫 Полный запрет на хардкод цветов
Категорически запрещено использовать статические hex-цвета (`#ffffff`, `#000000`, `#1e293b`) в инлайн-стилях или кастомных классах. Все стили строятся на семантических CSS-переменных дизайн-системы:

| Токен переменной | Назначение |
|---|---|
| `var(--paper)` | Основной фон страницы и рабочего холста |
| `var(--paper-strong)` | Фон панелей, карточек и модальных окон первого уровня |
| `var(--paper-soft)` | Второстепенная подложка, неактивные секции, чередование строк |
| `var(--ink)` | Основной контрастный текст (WCAG AAA $\ge 7:1$) |
| `var(--ink-muted)` / `var(--muted)` | Второстепенный текст, подсказки, лейблы полей |
| `var(--line)` / `var(--line-subtle)` | Тонкие делители и границы секций ($1\text{px}$) |
| `var(--brand-primary)` / `var(--teal)` | Основной фирменный цвет активных кнопок и табов |
| `var(--red)` / `var(--danger)` | Семантический цвет: острая боль, аллергия, критический долг |
| `var(--amber)` / `var(--warning)` | Семантический цвет: черновик, бронь без предоплаты |
| `var(--emerald)` / `var(--success)` | Семантический цвет: 100% оплата, статус «пациент явился» |

### 🌓 Поддержка тем и Dark Mode в рентген-кабинете
- В тёмной теме (`data-theme="dark"`) фон снимков и панелей выполняется в мягком глубоком цвете (`slate-950` / `neutral-900`), без слепящих белых пятен и без ядовитого чистого `#000000`.
- В светлой теме запрещены нечитаемые бледно-серые надписи. Контрастность текста строго $\ge 4.5:1$.

---

## 🧠 5. АРХИТЕКТУРА СОСТОЯНИЯ: APPLOGIC CONTEXT & ZUSTAND STORES

### 🚨 Ограничения God Context (`apps/web/src/useAppLogic.tsx`)
1. Неразрывность контракта (Return Object): Хук `useAppLogic` экспортирует центральное состояние приложения. Удаление полей из return-блока без синхронного обновления всех компонентов немедленно ломает тайпчек сборки.
2. Декомпозиция на доменные Zustand сторы: Новая логика разделов изолируется в специализированные сторы (`apps/web/src/store/`):
   - `scheduleStore.ts` — фильтры, слоты, выделенные записи расписания.
   - `visitStore.ts` — активный визит, протокол приёма, таймер приёма.
   - `imagingStore.ts` — выбор срезов КЛКТ, плотность Хаунсфилда, RVG фильтры.
   - `perspectiveStore.ts` — рабочие перспективы ролей (Frontdesk, Chairsider, Pediatric, Ortho).
   - `telephonyStore.ts` — софтфон, статус звонка, вебсокет-оповещения.
   - `themeStore.ts` — режимы Light / Dark / Auto.

### 🚀 Предзагрузка представлений (`apps/web/src/workspacePreload.ts`)
Все корневые представления (14 экранов) должны быть зарегистрированы в `workspacePreload.ts`. Это исключает микро-лаги и рывки интерфейса (Cumulative Layout Shift) при переключении разделов бокового меню.

---

## 📐 6. ВЕРИФИКАЦИЯ И ПРАВИЛА ПРИЁМКИ ЭКРАНОВ (АРТ-ДИРЕКТОРСКАЯ ИНКВИЗИЦИЯ)

Каноническое руководство: [БИБЛИЯ ДИЗАЙНЕРСКОГО АУДИТА (.agents/DESIGNER_VISUAL_INQUISITION_BIBLE.md)](file:///C:/Clinic_MVP/dental-crm/.agents/DESIGNER_VISUAL_INQUISITION_BIBLE.md).

Любой экран фронтенда считается БРАКОМ, если на нём обнаружено хотя бы одно из нарушений:
1. Срез первого или последнего символа (Анти-паттерн «онов А.В.»): Кнопка или соседний блок срезает начало/конец слова соседа (например, `60м` срезает букву «В» у врача `Воронов А.В.`, превращая его в `онов А.В.`).
2. Отсутствие воздушного зазора (Air Gap < 8px): Соседние независимые контролы касаются или пересекают границы друг друга.
3. Разнобой регистра: Смешение заглавных и строчных букв в однородных элементах (например, вкладка `диагностика` со строчной среди `Карта приёма` и `Зубная формула`).
4. Дублирование кнопок действий: Две кнопки «+ Запись» одна под другой на мобильном экране, или 4 кнопки «Норма» на одном экране визита.
5. Тулбар содержит более 1 строки или более 8 неупорядоченных кнопок без группировки.
6. Карточка записи или пациента содержит более 2 кнопок прямого действия (все второстепенные обязаны быть в выпадающем меню `...`).
7. Модалка открыта поверх другой модалки (нарушение Anti-Matryoshka, глубина строго = 1).
8. Кнопка «Завершить приём» или «Печать» недоступна из-за второстепенного поля.
9. Присутствуют неинформативные смайлики (🎉, 🚀, 🦷) вместо строгих векторных иконок Lucide.
10. Плавающий виджет или тост ошибки перекрывает рабочие кнопки, шапку или кнопку печати.
11. Текст выходит за рамки блока или обрезается многоточием на десктопе ($\ge 1280\text{px}$) при наличии свободного места справа.
12. Слепящие белые пятна в темных темах (Ocean, Dark, Cyber X-Ray) или серый нечитаемый текст в светлых темах (WCAG < 4.5:1).
13. Слепой резиновый штамп в отчете: Утверждение «замечаний нет, все чисто» без проведения обязательного квадрантного сканирования (Верх-Лево, Верх-Право, Центр, Подвал) и выявления реальных шероховатостей верстки.
14. Зоопарк шапок страниц: Шапка раздела занимает больше 1 строки на десктопе, имеет произвольную высоту >56px, смешивает разные размеры h1/h2 или выбивается из общей архитектуры приложения.
15. Зоопарк высот и скруглений кнопок: Кнопка имеет нестандартную высоту (40px, 48px на десктопе вместо строгого 36px) или произвольный радиус (rounded-md, rounded-3xl или инлайновый `style={{ borderRadius: ... }}` вместо строгого `rounded-xl` 10–12px).
16. Частокол Primary кнопок: На одном экране или в карточке находится более 1 яркой акцентной кнопки (Primary CTA).
17. Цветовое конфетти: Использование прямых Tailwind-цветов (`emerald-500`, `teal-600`, `cyan-500`, `sky-600`, `slate-800`) вместо семантических токенов (`var(--paper)`, `var(--primary)`, `var(--line)`).
18. Интерфейс выглядит разнородным: Экран выглядит так, будто он нарисован для другого приложения, и не проходит Adjacent View Squint Test рядом с расписанием и кассой.
19. Вылет за карточку и налезание текста: кнопка/бейдж физически выпирают правее рамки своей карточки (`el.right > card.right`), подписи внутри кнопок режутся `...`, или текстовые узлы наползают на соседние элементы (`Range` overlap).
20. Типографический хаос и «Style Cancer» в карточках: больше 3 текстовых ступеней внутри карточки, микротекст `<11px`, слипшийся `line-height <1.15`, гигантские заголовки `>=26px` внутри подкарточек, 3+ вложенных рамки в одной карточке и радужное конфетти `>=4` ярких цветов плиток в одном блоке.

---

## 🏛️ 7. КАНОНИЧЕСКИЙ СТАНДАРТ ЕДИНЫХ ШАПОК И 4 ТИПОВ КНОПОК (МАНДАТ 8am)

### 1. Каноническая геометрия шапки страницы (Page Header)
- Строго 1 строка на десктопе: `min-h-[48px] max-h-[56px] flex items-center justify-between gap-3 pb-3 border-b border-[var(--line)]`.
- Левый блок: Иконка раздела Lucide (`w-5 h-5 sm:w-6 sm:h-6 text-[var(--primary)]`) + заголовок `h1` (`text-base sm:text-xl font-bold tracking-tight text-[var(--ink)] truncate`) + бейдж счетчика/статуса.
- Центральный/правый блок: Поисковый инпут (`h-9 min-h-[36px] rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]`) + переключатель видов (Segmented Bar) + ровно 1 Primary CTA кнопка действия + вспомогательные кнопки Secondary.

### 2. Строгая 4-уровневая система кнопок
| Тип кнопки | Назначение | Высота / Скругление | CSS-классы / Токены |
|---|---|---|---|
| **Primary CTA** | Главное действие экрана/карточки (строго 1 шт.) | Desktop: 36px (`h-9`)<br>Touch: $\ge 44\text{px}$ (`h-11`)<br>Радиус: `rounded-xl` (10–12px) | `bg-[var(--primary)] hover:bg-[var(--primary-strong)] text-white font-medium text-xs sm:text-sm shadow-xs transition` |
| **Secondary** | Фильтры, режимы, тулбар, действия в карточках | Desktop: 36px (`h-9`)<br>Touch: $\ge 44\text{px}$ (`h-11`)<br>Радиус: `rounded-xl` (10–12px) | `border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] font-medium text-xs sm:text-sm shadow-xs transition` |
| **Ghost / Tertiary** | Ссылки, навигация, сброс, отмена | Desktop: 36px (`h-9`)<br>Touch: $\ge 44\text{px}$ (`h-11`)<br>Радиус: `rounded-xl` (10–12px) | `hover:bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] font-medium text-xs sm:text-sm transition` |
| **Danger** | Удаление, острая боль, критический возврат | Desktop: 36px (`h-9`)<br>Touch: $\ge 44\text{px}$ (`h-11`)<br>Радиус: `rounded-xl` (10–12px) | `border border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 font-medium text-xs sm:text-sm transition` |
| **Micro Chip** | Чипы фильтров в строке расписания / кассы | Desktop: 32px (`h-8`)<br>Радиус: `rounded-lg` (8px) | `px-2.5 text-xs font-semibold` |

---

## 🌐 8. ОХВАТ ВСЕХ ЭКРАНОВ ПРОДУКТА (ZERO-FORGOTTEN-SCREENS MANDATE)

- Стандарты UI Kit (`apps/web/src/components/ui/`), 4 типа кнопок, 4-State визуальные пруфы (`1440×900` Light/Dark + `390×844` Light/Dark) и живой браузерный `npm run check:ui-xray` действуют для **ВСЕХ** экранов, студий/оверлеев, модалок, порталов и Empty States из единого реестра [`screen-targets.mjs`](file:///C:/Clinic_MVP/dental-crm/.agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs) (~70 целей).
- **Категорически запрещено** останавливаться после 5 главных экранов (`Schedule`, `Visit`, `Patients`, `TreatmentPlans`, `Finance`): `Lab`, `Inventory`, `SanPin`, `Imaging/Radiology/Scanner`, `Documents`, `Communications/CRM/Marketing`, `Payroll`, `Analytics`, `Settings/Onboarding`, `Portal`, `DoctorPortal`, `Booking`, `Lounge`, `Auth`, все студии (`overlays`) и модалки (`modals`) проходят тот же контур аудита, перевода на примитивы и тестов.
