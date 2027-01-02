# 📱 DENTE MOBILE HUMAN INTERFACE GUIDELINES (iOS / iPadOS) & ANTI-DESKTOP-SQUEEZE MANIFESTO

> **Срез `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B559` `60e06f2c8a` ✅, `waveD_r7` `e6d785a062` ✅, `B585` `b7ae3a4c66` ✅ + `Audit50/52-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B585` (`b7ae3a4c66`)** — мобильные кнопки закрытия подняты до **`44×44px`** (`inventoryDrawerModal.css:63-64`, `shiftCashTransactions.css`) и выполнен **2FP `git rm AccessSecurityHero.tsx`** (`0` прод-импортов); **`B559` (`60e06f2c8a`)** — `waveB_r5→r6` (recalls/hygiene/telephony); **`e6d785a062` (`B530 waveD_r7`)** — **только `059 KB`** (scroll fade, compact cards, unified roles, mixed payment copy).
> - **📊 VisualQA (`r5/r6/r7` вердикты; локальных `docs/proofs/wave*_r5/r6/r7` на диске нет):** `waveC_r6` **ACCEPT `9.83`**, `waveD_r6` **`12/16` ACCEPT**, `waveD_r7` только `059`, `waveB_r6`, `waveA_r5`.
> - **🔴 Открыто (`Audit50-RO` + roadmap):** `11` inline JSX `backdropFilter` мимо `.low-spec-mode` (вкл. `SensorStudyMobileBar.tsx:37` `blur(20px)`, `ToothRadialMenu.tsx:64`, `VoiceDictationOverlay.tsx:120`) + CSS без `.low-spec-mode` (`modalBackdrop.css:34-39` только `data-perf="low"`, `inventoryDrawerModal.css:8-9`, `shiftCashTransactions.css:15-16`); **`DenteButton :where()` roadmap** (снять борьбу специфичности с `max-md:px-*/text-*`, `dente_button_max_md_override_trap = 89/43`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B552` `c52897af66`/`cd5fff0ddc` ✅, `B530` `5124504956`/`322a49ef99` ✅, `B574` `9e73e11dd8` ✅, `B567` `9810500fea` ✅, `B568` `8bc3756549` ✅, `B573` `f202bd9dd6` ✅):*
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`c52897af66` (`B552 waveC_r5`)** — **`touchHeaderControls.css` в `@layer components` `767.98px`** (закрыт `ROT-AUDIT43-07`!), восстановлены моб. табы и `99px` шапка прейскуранта, `36px` СНИЛС / `44px` ЗП; **`cd5fff0ddc` (`waveC_r6`)** — `StaffMemberCardActions` «Телефон» + `min-w-0` + `320px` minmax, `RoleSelectorSegmentedBar → DenteSegmented`; **`322a49ef99` (`waveD_r6`)** — `076` Before/After side-by-side на `390px` + `660px` card, `059 KB` без моб. `...`/Esc, `049 Copilot` drag-handle и `HomeBar` padding; **`9e73e11dd8` (`B574`)** — `9` CSS в `@layer components` (`767.98px`, `-25 !important`), `DocumentsStudioFooter` `max-md:hidden`/`md:hidden`; **`9810500fea` (`B567`)** — `doctorPayrollControls.css` `767.98px`; **`f202bd9dd6` (`B573`)** — `deepLinkListener → hashRouteBus` и `accept-invite` `sessionStorage` через F5.
> - **📊 VisualQA `r5/r6` & Гард `B568`:** `waveC_r5` (`Avg 8.18 / Copy 8.63`, `018` `4/4 ACCEPT` → снимается `waveC_r6`); `waveD_r5` (`Avg 8.92 / Copy 9.36`, `034` `4/4 ACCEPT` → очередь `waveD_r6`); `waveB_r5` (`Avg 7.83 / Copy 8.83`, `041` `4/4 ACCEPT` → фикс в `B559`); **`dente_button_max_md_override_trap` = `89` в `43` ф.** (diff-scoped в `B568`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = 51fd27245b`, `DocsSync-Wave55` — `B556` `3516c7724b` ✅, `B559` `51fd27245b` ✅, `c2c25dc669` ✅ + `waveD_r4` `Avg 8.19`):**
> - **📏 Новый канонический паттерн `390px` `grid-cols-2` футеров (`B559` `51fd27245b`):** в узких 2-колоночных футерах на `<=767px` используй **`max-md:[&.dente-ui-btn]:px-2.5 max-md:[&.dente-ui-btn]:text-xs`** (эталон: `apps/web/src/components/hygiene/HygieneStudioFooter.tsx:36,46`, `min-h-[44px] sm:min-h-[36px] whitespace-nowrap`), чтобы специфичность перебивала базовый `DenteButton` `max-md:px-3.5 max-md:text-sm` без 2-строчного разрыва подписей!
> - **✅ В `HEAD = 51fd27245b` (`Wave55`):** **`B556` (`3516c7724b`)** — `002` мобильный `12px` overflow, `MobileTabBar` контраст светлой темы через `color-mix`, спокойная моб. кнопка TopBar, `003` segmented каналы, `030` плоский border soup + без `...` + `font-sans` дата; **`B559` (`51fd27245b`)** — `waveB_r5` (`041/042/051/058`), `telephonyStudio.css:9` `@layer components` (`-3 !important`), `HygieneStudioModal` 2-таб `DenteSegmented`, `recallHub` mask-fade; **`c2c25dc669`** — `dom-xray-probe.mjs` ловит правый клип под `overflow-x: clip` и full-width `NESTED_BORDER_SOUP`.
> - **📊 VisualQA `r4/r5` & Открытые моб. хвосты:** `waveD_r4` (`034/049/059/076`) → **`Avg 8.19`**; `waveB_r5` и `waveA_r5` ждут свежих PNG; **`B552` (`d15730551b`)** — код в `main`, приёмка `waveC_r4` открыта; **`B560..B567`** `🚧 В РАБОТЕ` (в т.ч. `touchHeaderControls.css:8-11` `28px !important`, `OrthodonticsStudioModal.tsx:319-337` `.ortho-tab-btn h-auto`, `doctorPayrollControls.css:1-119`).
>
> *Предыдущий срез `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B530` `9621e20796` ✅, `B552` `d15730551b` ✅, `B553` `4026bab1a7` ✅, `B533` `4bf644b547` ✅ + `waveA_r4`/`waveB_r4` + `Audit43-RO`):*
> - **🔴 `Audit43-RO` (`ROT-AUDIT43-07` [Major / Mobile HIG]) & `waveB_r4` (`Batch559`):** **`touchHeaderControls.css:8-11`** (неслойное правило под `@media (max-width: 768px)` насильно жмёт `.visit-monolithic-header .primary-button/.secondary-button` до **`28px !important`**, перебивая `@layer components` `36px` и нарушая Apple HIG `>= 44×44px`!); **`waveB_r4`:** `041/042/051` X-Ray PASS, `058` FAIL; слепой критик **`Avg 6.66 / AvgCopy 7.61`, `ACCEPT: 0`, `WARN: 8`, `REJECT: 8` → `Batch559`**! *(Старый статус `waveB_r4` «идёт `flash`-критик» ниже заменён этим финалом.)*
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B530` (`9621e20796`, `waveD_r4`)** — `059 KB` (`fillBody`, 1-row моб. футер, scroll-fade), `034 EMR` (срез 24px дубля, `-2 !important`), `076 Presentation` (`56px` шапка ПК, Empty preview), `049 Copilot` (centered mobile History icon-only, `DenteSegmented` Агент/Чат); **`B552` (`d15730551b`, `6/6 mut`, `waveC_r4`)** — `017` `390px` right-clip/multiline/короткий CTA, `018` плоские рамки/`DenteSegmented`, `016` 2-col `StaffAddForm` без ложной галочки СНИЛС/ФРМР, `015` `1–3` кресла; **`B553` (`4026bab1a7`, `7/7 mut`)** — **`10` неслойных студийных CSS завёрнуты в `@layer components`** (`DISPLAY_VS_HIDDEN 92 → 82`); **`B533` (`4bf644b547`, `M17 killed`)** — `.dente-pill-active` на `5` светлых темах `4.86 → 7.88:1` (`6` dark `6.94:1` не тронуты).
> - **📊 VisualQA `r4` & Открытые CSS-хвосты:** **`waveA_r4` (`Avg 7.88 / AvgCopy 9.25`, `ACCEPT: 3` — `slot_02/04/15`, `WARN: 7`, `REJECT: 6`)**; `waveB_r4` отснят (`12/16 X-Ray PASS`, идёт `flash`-критик); `waveC_r4`/`waveD_r4` в съёмке *(директорий `docs/proofs/wave*_r4` на диске ещё нет)*. Открыты: **`touchHeaderControls.css:8-11`** (`min-height: 28px !important; height: 28px !important;` на `.visit-monolithic-header` `<=768px`), **`emrLayoutAndHeader.css:36-42`** (неслойный `.emr-studio-header`), `X-Ray` FN (`overflow-x: clip`, моб. `NESTED_BORDER_SOUP`, `pCTA` bug — фикс в WT `VisualQA-Capture`).
>
> *Предыдущий срез `2027-01-01` (`HEAD = 67e8dad8bb`, `DocsSync-Wave51` — `B509`, `B518`, `B520` ✅ + `VisualQA Waves A..D` `64/64 PNG`):*
> - **✅ Закрыто в `Wave51` (по коду):** **`B509` (`f27a4c7b80`):** `-19 !important` + логический padding в `responsive-nav.css`, ortho-инпуты `44px <=767px`; **`B518` (`1200f21131`, APK `BLOCKED SDK`):** хэш PIN, изоляция Android черновиков в зашифрованных файлах (без wipe XML при ошибке Keystore), честный push/camera fallback; **`B520` (`e96c13cd5f`):** `userActivation` guard в `triggerSafeWebVibrate` и сохранность studio deep-links.
> - **🔴 Открыто (`VisualQA Waves A..D` `390×844` + `Audit35-RO`):** `waveA_r2 slot_15` (`1.0` краш `setScheduleDoctorFilterId` + вылет кнопки за `390px`), `waveB_r2 slot_09` (`17` фильтров на `844px`), `slot_04/06/15` (срез «Уведомлен»/«Биометри»), **`slot_13` `8.8 ACCEPT` с `DISAGREEMENT navLastItemClipped=true`**, `waveC_r2 slot_07/09/10/15` (`<44px` ссылки, `borderDepth=4`, срез строки у футера), `waveD_r2 slot_02/06/07/09/14/16` (`280px`/`190px`/`184px` мобильные шапки, просвечивание родителя над шторкой); **`MainActivity.java:1-13`** release TLS pinning (`BLOCKED (SDK)`) + отсутствующие push/biometric/BLE плагины в `capacitor.config.json`.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 69cb4f1d46`, `DocsSync-Wave50` — `B503` ✅, `B506` ✅; `VisualQA Waves A..D` в работе):*
> - **✅ Закрыто в `Wave50` (по коду; `4-State PNG` + `flash`-критик В РАБОТЕ `VisualQA Waves A..D` — последние PNG в `docs/proofs/` от `2026-12-30 00:02:14`!):**
>   * **`B506` (`d76d3a0d3a`, `6/6 mut`):** в `responsive-860.css` сняты все **`47 → 0 !important`**, quick-chips подняты до **`44px`**, починены safe-area `.sidebar`, `.nav-label` и RTL; в `touchBottomBarActions.css` применены `inset-inline` и `calc(12px + env(...))`; 2FP-удалён мёртвый `#payment-checkout-bar` (`5` CSS-файлов).
>   * **`B503` (`597f499139`, `6/6 mut`):** `inset-inline-*` в `checkoutPaymentCapture.css` и `responsive-nav.css`; `21` Tailwind `!important` в `4` ortho-файлах заменены на `11` unlayered классов `orthodonticsStudio.css`.
> - **🟡 `IN PROGRESS (WT)`:** правки `responsive-nav.css`, `topbar.css`, `overflowMobileGridShields.css`, `orthodonticsStudio.css`.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 086724dfbe`, `DocsSync-Wave49` — `B481` ✅, `B482` ✅, `B483` ✅, `B486` ✅, `B492` ✅; `4-State PNG` пауза `B417..B492`):*
> - **✅ Закрыто в `Wave49` (по коду; `4-State PNG` + `flash`-критик ОЖИДАЮТСЯ — последние PNG в `docs/proofs/` от `2026-12-30 00:02:14`!):**
>   * **`B481` (`6f80517d36`, `20` ф., `7/7 mut`):** `[data-pointer=coarse]`/`[data-platform=android]` в `7` `touchStyles` ограничены **`<=1023px`/`.mobile-touch-shell`**; `modalMobileBottomSheet.css` переведён на **`88dvh`** без `!important`; RTL `inset-inline` в `overflowModalViewport.css`; `GlobalToast` сдвинут с заголовков модалок и сужен `MutationObserver`; `DenteDropdownMenu` динамическая ширина и `z-150` backdrop; `DenteButton` `whitespace-nowrap`.
>   * **`B482` (`637653468f`, `6/6 mut`):** `LeadConvertModal`, `PatientRecallsHubModal`, `TelephonyStudioModal` переведены на `ResponsiveModalSurface` (`88dvh`, `1 [X]`, focus-trap, `h-auto`/multiline).
>   * **`B483` (`29e1e6f7be`):** `AlignerCaseTracker` мобильные `44px`/multiline (хвост: `!w-16 shrink-0` на `:327,355,386`). **`B486` (`c1f0fd69f0`):** `PatientCardModal` `parseStrictRublesToKopecks`/`creationForm.reset`. **`B492` (`a69a7b437a`):** сняты **`57 !important`** и физические `left`/`right` в legacy `patientPaymentCheckout`/`responsive-860` CSS.
> - **🟡 `IN PROGRESS (WT)` (`B503`):** `checkoutPaymentCapture.css`, `responsive-nav.css`, `orthodonticsStudio.css`, `HygieneStudioFooter`, `QuickAddDoctorModal`, `ScheduleTimeReservationModal`, `WaitlistAddPatientForm`.
>
> *Предыдущий срез `2027-01-01` (`HEAD = 6a81e864dc`, `DocsSync-Wave48` — `Audit30-RO` `81.3 KB` + `B479/B480/B481`):*
> - **🔴 Открыто из `Audit30-RO` (`390×844` / `<=768px` / `88dvh`):**
>   * **`[data-pointer="coarse"]`:** не должен раздувать ПК `>=1024px` (`touchStyles/*.css` — только `<=1023px` / `html.mobile-touch-shell`).
>   * **`modalMobileBottomSheet.css:14-29`:** `max-height: 88vh !important` → **`88dvh`** (клавиатура Android/iOS съедает футер) и снять `!important` с `animation`.
>   * **3 сырые модалки без Bottom Sheet и `Escape`:** `LeadConvertModal.tsx:125-156` (`88vh`), `PatientRecallsHubModal.tsx:125-134`, `TelephonyStudioModal.tsx:644-662` (`min-h-0`/`min-w-0` на `:273,319,366` ломают `44×44px`).
>   * **`AlignerCaseTracker.tsx:392,437,448,482,496`:** `min-h-0` и `!h-7` ломают Apple HIG `>=44×44px` на `390×844`.
>   * **`PatientCardModal` + `ResponsiveModalSurface.tsx:282-369`:** на `<768px` стек `drag handle + title + subtitle + headerActions + tabs` раздувается до **`210–250px`** (`>> 110px` лимита — скрывать `subtitle`, убирать `headerActions` в `Ещё`); автофокус `:130-154` поднимает клавиатуру при открытии.
>   * **`GlobalToast.tsx:83-87`:** `4.75rem` → `var(--bottom-nav-height)`; `DenteDropdownMenu.tsx:239` мобильный backdrop `z-100` → `z-[var(--z-modal-popover,150)]`.
>   * **`AppointmentCardContainer.tsx:457`:** быстрое действие скрыто под `hidden sm:flex` (проверить мобильный аналог в `ScheduleMobileTimelineRow`).

*Предыдущий срез `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B446` `fff5cca1de` ✅, `B440` `2bc469605c` ✅ + `Audit26-RO`):*
> - **✅ Закрыто в `Wave46`:** `B446` (`VisitEmk`/`Patients` UI-оси, 2FP `PediatricWeightQuickChips`); `B440` (UI-оси кассы и СБП-ленты).
> - **🔴 Открыто из `Audit26-RO`:** `apps/website/src/layouts/BaseLayout.tsx:108,130` (`w-11 sm:w-10` → `40px < 44px` на `640–768px`, `!px-*` — в работе `B456`); `apps/web/index.html:103-109` (bootstrap подавления анимаций не проверяет `html.low-spec-mode`); `apps/web/index.html:2,257` (bootstrap `lang`/`dir` до гидратации); `ar-AE/clinical.ts:5-7` (Bidi `\u2066...\u2069`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B442` `4d62d01a86` ✅, `B444` `078eff533b` ✅, `B448` `da5cd24a94` ✅ + `Audit25-RO`; в очереди `B452`):*
> - **✅ Закрыто в `Wave45`:** `B442` (`deploy/services/booking-server/public/patient/manifest.json` → `#0b1315`/`#0f766e` и убран `"54-ФЗ"`, **но `icon-192.png` и `icon-512.png` отсутствуют!**); `B444` (`payments.css` `2×48px`/`88dvh`, CSS DAG, `routeResolver` deep-links; `MainActivity.java` release TLS pinning — **`BLOCKED (SDK)`**).
> - **🔴 Новое из `Audit25-RO` (`ROT-MOBILE-CHAIRSIDE-AND-VAR`, `→ B452`):** единый CSS-токен высоты нижнего бара **`--bottom-nav-height`** (`01-tokens.css:53`) — заменить несуществующий `--mobile-bottom-nav-h` в `MobilePatientsGroupedList.tsx:90` и `mobile-patients-list.css:410`; `MobileChairsideVisitWorkspace.tsx:191-200` (ложный тост сохранения без `await flushPendingVisitSaves()`), `:156` (`<details open>`), `:132` (`pb-36` без safe-area), `:188` (`48px` → `min-h-[52px]`), **`ChairsidePatientHeaderActions` (`8–9` иконок в 1 ряд — свести в `Назад/Дневник/Ещё/[X]`)**, `ChairsideBottomStickyActions:82-89`; `PatientsView.tsx:425` (пробросить `onOpenRecallsHub` на `390×844`, гейтить `CrossOrgEmrConsentsCard` на `solo_doctor`); `ScheduleMobileFilterChips.tsx` сирота; `ScheduleMobileAgendaView:162`/`ScheduleMobileTimelineRow:330`/`ScheduleMobileBottomBar:14`; `pCTA=2` в `SettingsMarketingTab` и `SettingsClinicTab`. Копирайт: `PatientsView*` **`8.7/10`**, `ScheduleMobile*` **`8.4/10`**, `MobileChairsideVisitWorkspace*` **`6.4/10`**, `SettingsClinic*` **`6.3/10`**.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B437` `60bf0c3d8e` ✅ code, `B427` `ef99f17313` ✅ [в части `patients/` `md:44px`] + `Audit13`/`16`/`19`/`20`/`21`/`22`/`23`):*
> - **✅ `60bf0c3d8e` (`B437`, `21/21` `ui-purity regressions=0`):** VU meter в `CopilotVoiceStenographer.tsx:481` переведён на `<DenteButton variant="ghost">` (ожидает `4-State PNG` для `8` UI-файлов); **`ef99f17313` (`B427`):** `8` файлов `patients/` переведены `sm: → md:44px`.
> - **🔴 Открыто из `Audit13/16/19/20/21/22/23`:** `payments.css:65-77` (`42px`/`repeat(5)`), `max-[769px]:`, `sm:` vs `md:` (`640–767px`), `agendaDayStrip.css` (`118px`), `ScheduleMobileFilterChips` сирота (`Audit21`), `booking-server/public/patient/manifest.json` (`#0284c7`/`"54-ФЗ"`), `capacitor.config.json` vs `capacitor.plugins.json`, Copilot `<44px`/двойной визуализатор (`Audit19`), модалки `>88dvh`/`vh`, `DentalLabBleachGrid` (`Audit22`), отдельная UI-очередь `ChairsideHUDCapsule`/`ChairsideHUDFooter:11` (`Audit13-RO`).
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit21`/`23`):** `ScheduleMobileBottomBar.tsx`, `0` global `pointer:coarse`, `0` `z-[999+]`.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B421` `4ac9f67c0c` ✅, `B429` `8794e7c7ea` ✅ + `Audit09-Full-RO` `93.1 KB`):*
> - **✅ Закрыто в `Wave43`:** `B421` (`ScheduleMobileBottomBar.tsx`, `ScheduleMobileAgendaView.tsx`, `ScheduleMobileTimelineRow.tsx`, `agendaBottomBar.css` — `44px` и клавиатурная навигация); **`B429` (`8794e7c7ea`, `10/10 mut`: `12` файлов `lab/`+`telephony/` переведены с `sm:` на `md:44px`, `PnlMobileCards.tsx` раскрывает список свыше `6` строк)**.
> - **🔴 Открыто (`Audit09-Full-RO`, `B435–B437` в работе, `НЕ DONE`):** **`capacitor.config.json:6-16,40-58` vs `capacitor.plugins.json:1-38`** (`PushNotifications`, `LocalNotifications`, `BluetoothLe` не подключены в `includePlugins`); `<44px` на мобильных в `CopilotVoiceStenographer.tsx` (`size="sm"` кнопки без `max-md:min-h-[44px]`, `contentEditable` без `role="textbox"`) и `AiActionUndoBar.tsx:29,132` (`batches[0]` only, `<44px`); **`deploy/services/booking-server/public/patient/manifest.json:6-8`** (`#0f172a` / `#0284c7` / `"54-ФЗ"`, корень `manifest.json:7-8` `#0b1220`/`#0ea5e9`). *(Ожидает `4-State PNG` `1440×900` + `390×844` Light/Dark.)*
>
> *Предыдущий срез `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B405` `21a2a9ced4` ✅, `B418` `f310d100e9` ✅ + `Audit12`):*
> - **✅ `21a2a9ced4` (`B405`, `14/14 mut`) · `f310d100e9` (`B418`, `16/16 mut`):** `PatientCardModal` хуки выше early return, `PatientSomaticNormCard` AA (`1.34→4.57:1`), `PatientTimelineZoomBar` Darkroom (`6.99:1`), `13` файлов `patients/` и `5` карточек `settings/` на `md:/max-md:44px`, Darkroom `--elev` (`5.87:1`).
> - **🔴 Открыто `Audit12` + хвосты:** `ScheduleMobileBottomBar.tsx:21` (`56 vs 68px`), `ScheduleMobileAgendaView.tsx:167,214`, `ScheduleMobileTimelineRow.tsx:124,207-221,249,314` (`labBadge h-5`, оптимистичный тост), `InvoicesToolbar.tsx:136-156,252,261`, `OrthodonticsTabsContent.tsx` (`!h-8`, нет `max-sm:min-h-[44px]`), `patients/` `sm:` tail.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 83f0579719`, `DocsSync-Wave41` / `Batch412` — `B404` `ca8bd3398c` + `B401` `cb8a86cb03` + `B403` `b9540f5fe1` + `Audit05/06/10`):**
> - **✅ `ca8bd3398c` (`B404`, `12/12 mut`, `168/168 PASS`) · `cb8a86cb03` (`B401`, `14/14 mut`) · `b9540f5fe1` (`B403`, `13/13 mut`):** `9` модулей `settings/` выровнены на `md:36px / max-md:44px` (`640–767px`), `MobileCategoryChips` на 11-темных AA-токенах (`min 4.57:1`), `10` модулей amber/warning (`min 4.56:1`), 2FP удалены `DoctorCbctModalHeader`/`DoctorCalendarSyncHeader`.
> - **🔴 Открытые мобильные/CSS хвосты (`B401`/`B404`/`Audit05/06/10`):** `5` остаточных `settings/` `640–767px`; `PerioDetailedProbeSection`/`CbctNerveTracingHud`/`CbctTools3DMenu` `<44px`; **`ROT-DARKROOM-ELEV`** (`mobileRadiology.css` не переопределяет `--elev`); `RecallPatientRowCardActions.tsx:55` (`sm:min-h-[36px]`); `LeadCardContactBar.tsx:45` (`32×32px`); `TreatmentPipelineMobileStages.tsx:25-60` (`flex-wrap` 5 этапов); `scannerCockpit.css` (`8× max-width: 768px` неслойно); `100vh` (14 файлов); `GlobalToast.tsx:81-91,173-195` (перекрытие шапок/баров); `ResponsiveModalSurface.tsx:302` (нет `onTouchCancel`). *(Подтверждено `[ПРОВЕРЕНО: ЧИСТО]`: `PatientRecallsTaskCallCard.tsx:48` `44px`, `ResponsiveModalSurface` `max-h-[88dvh]`/портал.)*
>
> *Предыдущий срез `2026-12-31` (`HEAD = 92c845d5c4`, `DocsSync-Wave39` / `Batch392` — `B375`, `B378`, `B384`, `B385` ✅ поверх `Wave38`):*
> - **✅ `8dc79e7f75` (`B378`, `12/12 mut`, `330/330 AA`) · `8cfe734b7c` (`B375`, `16/16 mut`) · `feeb35900c` (`B384`, `12/12 mut`) · `92c845d5c4` (`B385`, `16/16 mut`):** `DoctorClinicalNotesCard.tsx:31` выровнен в `HEAD` на `h-auto! min-h-[44px] md:h-7! md:min-h-[28px]`; `AppointmentStatusBadgeSelector` переведён на `max-md: 44px`; `MobileQuadrant*`, `odontogramMobileQuadrants.css` и `ToothRadialResorptionBar.tsx` очищены от `var(--*,var(--*))` (`0/0` по `odontogram/`); `chairsideObjectiveGrid.css` (`107L`) очищен от `#10b981`/`#047857` и hex-фолбэков. *(Ожидает `4-State PNG` `1440×900` + `390×844` Light/Dark.)*
> - **🟡 Открыто (`Wave40`):** очередь **`generalInfo/` `sm:min-h-[28px]`** (`HEAD 6f/7h` / `WT 5f/6h`: `DmsPolicyCard.tsx:83`, `PatientSafetyBannerCompact.tsx:48,61`, `RegistryNotesCard.tsx:33`, `RepresentativeFamilyQuickPicker.tsx:53`, `RepresentativeRelationshipChips.tsx:46`; `MarketingSourceCard.tsx:36` уже на `md:` в WT), `HygieneOhisTab.tsx:108` / `HygieneStudioOhisSection.tsx:138` (в WT уже на `md:h-6!/md:h-7!`), `PatientRecallsTaskCallCard.tsx:46`.
>
> *Предыдущий срез `2026-12-31` (`HEAD = 22fb30845f`, `DocsSync-Wave38` / `Batch383` — `B366`, `B368`, `B371`, `B372`, `B373`, `B376`, `B377` ✅ поверх `Wave37`):*
> - **✅ `22fb30845f` (`B377`, `14/14 mut`) · `ef6a3d9151` (`B376`, `13/13 mut`) · `51c5b48dbe` (`B371`, `12/12 mut`) · `389d43d5f9` (`B368`, `11/11 mut`) · `fae9abd228` (`B373`, `10/10 mut`) · `88c1befc87` (`B372`, `12/12 mut`):** `bg-(rose|emerald|amber)-50` (`10` экранов + `PatientHeaderDocBadges` + `Ceph` darkroom), `max-md:44px` и `0/0` `500/15` вне `schedule/` (`B376`); мобильный `CbctRightSidebar` (`MobileBottomSheet` darkroom) и `CbctTunerPlayground` получили `DARKROOM_TOKEN_SCOPE`; снят мобильный `h-7` clamp в `RegistryNotesCard` (`2.15:1 → >=6.37:1`); `ActionConfirmDiffBox` CSS `line-clamp-4`; `createPortal` меню в `TreatmentPlansTab.tsx`. *(Ожидает `4-State PNG` `1440×900` + `390×844` Light/Dark.)*
> - **📏 Канон компактных чипов (`<=768px` ↔ `>=768px`):** для тегов/чипов внутри `DenteButton` ставь **`h-auto! min-h-[44px] md:h-7! md:min-h-[28px]`** (не `sm:min-h-[28..36px]`; образец в WT — `DoctorClinicalNotesCard.tsx:31`).
> - **🟡 Открытые мобильные хвосты:** **`PatientRecallsTaskCallCard.tsx:46`** (`min-h-[36px] sm:min-h-[36px]` ниже `44px` на смартфонах!), `sm:min-h-[28..36px]` (`HEAD 109f/244h`), `bg-(rose|emerald|amber)-50` (`HEAD 37f/60h → WT 0f/0h`), `PatientHeaderIdentity`/`PatientHeaderDocBadges` (`B369-Finish` — вернуть бейджи `Договор`/`ИДС` без раздувания мобильной шапки).
>
> *Предыдущий срез `2026-12-31` (`HEAD = d1feb2c019`, `DocsSync-Wave36` / `Batch358` — `B344`, `B345`, `B350`, `B351`, `B353`, `B356` ✅ поверх `Wave35`):**
> - **✅ `9e8c641025` (`B345`, `23` ф., `11/11 mut`) · `731c2eb7e5` (`B344`, `7` ф., `7/7 mut`) · `d1feb2c019` (`B356`, `13` ф., `11/11 mut`, `HEAD`) · `f0ea8ab442` (`B351`, `32` ф., `8/8 mut`) · `be9851db1b` (`B353`, `10` ф., `10/10 mut`):** `MobileTabBar` (`6` dark тем), `pediatricModal` (`28 → 0`), **`39 → 0` `var(--ghost, #hex)`** + `6` `--boot-*` в `01-tokens.css` (`11` тем, `0` FOUC); `MobileRadiologyTopBar` (`>=44px`), `CbctLeftToolDock`, `CbctContrastPopover`, `DenteSelect` darkroom portal; `viewerDarkHygiene` (`-6 !important`) + `viewerStage` + `modalImagingViewerBase`; `14` cabinet CSS + `17` TSX (`web_pc_fb = 2f/12h`); `7` web-модулей календаря → `addCalendarMonths*` + `clinicTimezone`. *(Все свежие UI-правки ждут `4-State PNG` `1440×900` + `390×844` Light/Dark.)*
> - **🟡 Открыто / WT (`НЕ запушено` на `HEAD = d1feb2c019`):** `B347`, `B355`, `B357`, `B359`, `B361`; `(emerald|rose|amber)-500/15` (`HEAD 55f/79h` / `WT 44f/45h`); `cabinetLayout.css` + `cabinetThemeVariables.css` + `cabinetPlansThreeTier.css:6,56,122`; `PatientSearchResultRow.tsx:115` (`ocean 4.496:1`).
>
> *Предыдущий срез `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B323`, `B325`, `B327`, `B328`, `B330` ✅):*
> - **✅ `e87d4c3d86` (`B328`, `10/10 mut`, `4/4 ×2`) · `0048780df1` (`B327`, `8/8 mut`, `4/4 ×2`) · `d488bcdaba` (`B323`, `10/10 mut`, `5/5 ×2`) · `48931dc012` (`B325`, `6/6 mut`, `6/6 ×2`) · `93b890930c` (`B330`, `6/6 mut`):** фикс `ocean` `4.10:1` в `selfCheckinSignaturePreview.css` и тёмной иконки `GuestLabPortalHeader.tsx`; `SelfCheckinSignatureCanvas` на SSOT `PublicBudgetSignaturePad` + `MutationObserver`, `AbortController` в `PublicConsentSignPage`; `ClinicalTasks*` (incl. `ClinicalTasksMobileCards`/`ClinicalTasksMobileCardItem`) переведены на `clinicTimezone`, **`var(--info,) → 0/0`**; **`#0f151b|#1e2933|#090d11` прод → `0/0`** + `bookingStreamlined.css` на `--warn-border`/`--bad-line`; честный `webcalUrl: null` в `3` календарных UI.
> - **🟡 Открыто / WT (`НЕ запушено` на `HEAD = 487e12fc01`):** `var(--success|--success-soft,)` (`HEAD 2f/2h`, `WT 0/0`), `var(--amber-surface|--emerald-surface)` (`HEAD 6f/7h`, `WT 0/0`), `web_4tok` (`HEAD 47f/52h`, `WT 46f/55h`), `web_stomat_nondemo` (`HEAD 44f/51h`, `WT 41f/49h`). *(Все свежие UI-правки ждут `4-State PNG` `1440×900` + `390×844` Light/Dark.)*
>
> *Предыдущий срез `2026-12-30` (`HEAD = 4b672721c6`, `DocsSync-Wave32` — `B310`, `B313`, `B317` ✅):*
> - **✅ `4b672721c6` (`B317`, `10/10 mut`, `4/4 ×2`):** `mobileRadiology.css` переведён на `--palette-graphite-*` (с сохранением `--bad-line: rgba(248, 113, 113, 0.5)`), `MobilePatientShowcaseOverlay.tsx` обёрнут в `DARKROOM_TOKEN_SCOPE`; **`radiology/` синие Darkroom hex → `0/0`**.
> - **✅ `cc482d558c` (`B313`, `11/11 mut`, `4/4 ×2`):** `sanpinMobileCards.css` и `sanpin.css` (`rgba(51,65,85)` → `var(--line)`, общий срез **`8/11 → 6/7`**), dark-контраст `bookingRoot.css` `--dbw-*-light` и `payloadInventoryFields.css`, `4-token` CSS **`70/107 → 55/68`**.
> - **✅ `eabea4e95e` (`B310`, `11/11 mut`):** `ClinicalTasksTable.css` dark WCAG, `SelectedPatientCard.tsx:49`, `--warning-strong/--rose-surface/--rose-ink → 0/0`.
> - **🟡 Открыто / WT (`не запушено`):** `bookingStreamlined.css:39,53` (raw `rgba(217,119,6,0.3)`/`rgba(185,28,28,0.3)`), `var(--info, #3b82f6)` (`2f/2h`), `scheduleCatalogData.ts:60,63,65`, `useDentalLabStudioState.ts:789` (TZ). *(Все свежие UI-правки ждут `4-State PNG` `1440×900` + `390×844` Light/Dark.)*
>
> **Срез `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B211`, `B213`, `B214`, `B221`, `B224` ✅):**
> - **✅ `1824a20daf` (`B211`, `11/11 mut`, `67/67 PASS`):** подключён Privacy Shield CSS (`chairside-ergonomics.css`, мобильный баланс `.dente-money` и отступ тоста, `0 !important`, low-spec fallback), исправлен `cyber-xray → cyber_xray`.
> - **✅ `bf768ff0d6` (`B213`, `11/11 mut`) · `7e1590c177` (`B224`, `12/12 mut`) · `3c59e743d5` (`B221`, `8/8 mut`) · `3ad5356a25` (`B214`, `8/8 mut`):** `mobileShiftModal`, `patientTimeline`, `visit`, `ScanHistoryRow` и `DicomViewerModal` → `clinicTimezone` (`0` local-TZ); `var(--ok-bg,)` / `var(--info-bg,)` прод = **`0/0`**.
> - **🟡 Открыто / `WT`:** `HEAD` `calm-teal` (`3` CSS ф., в т.ч. `cabinetThemeOverrides.css`), в `WT` (`B231`) → `0`; `HEAD` `warn-bg/bad-bg` TSX `3`/`5` (`WT` `B228` → `0/0`); общий `DENTE_PRIVACY_SHIELD_LOCKED_KEY` (`Alt+H` и PIN-лок).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B205` + `B208` + `B196` + `B189` ✅):*
> - **✅ `a48df13491` (`B205`, `8/8 mut`) · `6cba656f25` (`B208`, `8/8 mut`):** семантические CSS-фолбэки `fg/ok` **`58/23 → 19/5 → 0/0`** (`mobileFeedActions.css`, `mobile-patients-list.css`, `guestPortalShell.css` и др.), `fastPrintPart*` **`3/2 → 0/0`**.
> - **✅ `908614c0da` (`B196`, `8/8 mut`) · `1764d1b833` (`B189`, `10/10 mut`):** последние `2` `toTimeString().slice(0,5) → 0` (`shiftApiUtils.ts`), `matchesDatePreset` TZ (`timelineFilterUtils.ts`, `radiologyStudyFilters.ts`), `FreedSlotsPanel` + `ScheduleClipboardPanel` в `ScheduleOptionsMenu.tsx`.
> - **🟡 Открытый мобильный дефект `B211`:** `apps/web/src/styles/modules/chairside-ergonomics.css` не импортируется в прод-сборке (**не работает Privacy Shield и мобильный сдвиг тоста `158px`**), а селектор `.patient-balance-value` (`:27-28`) **не совпадает** с `data-testid="mobile-patient-balance-value"` (`MobilePatientFinanceTab.tsx:154`); опечатка `[data-theme="cyber-xray"]` в `cabinetThemeOverrides.css:99,102`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = d3ecc3352a`, `DocsSync-Wave20` — `B175` + `B184` + `B180` + `B187` + `B190` ✅):*
> - **✅ `d3ecc3352a` (`B190`, `10/10 mut`, `54/54 PASS`):** `LeadMobileSheetContactCard.tsx:71` `#25D366 → #15803d / #166534` (`0` прод-хитов `#25d366`/`#25D366`), `GlobalToast.tsx` `0` inline `style=` + `1` SSOT `.sa-toast*` (`0 !important`, `11/11` AA `>=4.84:1`), **`0/1136` CSS self-ref**.
> - **✅ `a300145a47` (`B187`, `5/5 mut`, `46/46 regress`) · `db5b0e18ae` (`B180`, `9/9 mut`, `6/6 ×2`):** `CommunicationsConversationsList pCTA 2 → 1`; `cbctAreaArrowTools.ts` перенос подписей без `...` + bounds clamp, `RadiologyPatientResultsList.tsx:55` (`isToday` TZ).
> - **✅ `c3a26b9db8` (`B184`, `8/8 mut`, `5/5 ×2`):** `#25d366` в `apps/web/src/**/*.css` **`2 → 0`** (`mobileFeedSheet.css:45` + `oled` AA, `copilotHitlHeader.css:3`), снята самоссылка `mobile-patients-list.css:149` (`1 → 0`; ранее в заметке было `:154`), `.sa-toast--success` объединён в `premiumCardSurfaces.css:67-71` (`0 !important`).
> - **✅ `f8405ae013` (`B175`, `9/9 mut`, `5/5 ×2`):** `#0f766e` на `apps/web/public/manifest.json`, `manifest.webmanifest`, `apps/web/index.html`, `offline.html`, `android/app/src/main/res/values/styles.xml`, `tier1-feature-coverage.test.ts:892`.
> - **🟡 В работе (`B198`):** `chairside-ergonomics.css:69` (`bottom: 118px !important` конфликт с `hasMobileStickyCta ~158px`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = 6258a17a4e`, `DocsSync-Wave19` — `B172/176` ✅):*
> - **✅ `6258a17a4e` (`B176`, `12/12 mut`):** `mobile-patients-list.css:307` очищен от fallback `#15803d`. *Хвост:* самоссылка `mobile-patients-list.css:149` (`var(--primary-text, var(--primary-text))`).
> - **✅ `123985f0c3` (`B172`, `14/14 mut`, `5/5 ×2`):** Light Mode текст `A2hsPromptModal.tsx:64,130` (`pwaModal.css` `88dvh`), `cabinetCareWhatsApp.css` (`1.98:1 → 5.02:1/7.13:1`). *Хвост:* `apps/web/src/components/leads/styles/mobileFeedSheet.css:45` (`#25d366`).
> - **✅ `aae88d40d7` (`B161`, `14/14 mut`) · `e3f052b40c` (`B162`, `11/11 mut`) · `723b98ba47` (`B164`, `12/12 mut`):** `MobileTabBar.tsx`, `ScheduleUnifiedToolbar --primary-fg`, `22` `ok-fg` TSX, `9` файлов `visit/` (вкл. `ChairsideProtocolsSection.tsx`) на `effectiveClinicTimezone`, Layer-0 `#0f766e` в `clinicBranches` и `whitelabel/contracts`. *Хвосты mobile:* `apps/web/public/manifest.json:13` и `android/app/src/main/res/values/styles.xml:6` (`#0d9488` в `HEAD`, очередь `B175` в работе), `0332_g1_m7_whitelabel_pwa_push_and_migration_trojan.sql:11` (`DEFAULT '#0D9488'`, нужен DDL).
>
> *Предыдущий срез (`HEAD = ce3ffb7ec8`, `DocsSync-Wave18`)*
> - **✅ `81d3d83285` (`B165`, `27` ф., `+530/-63`, `12/12 mut`, `5/5 ×2`) · `8dd0eef119` (`B158`, `18` ф., `12/12 mut`) · `526d63a243` (`B157`, `8` ф., `11/11 mut`):** `components/**/*.css` **`#2dd4bf 5/9 → 0/0`**, **`var(--ok-fg,#...) 8/12 → 0/0`**, **`--pc-primary-fg` на `11` тем**, `bookingFloatingBottomBar.css:31`, `pwaModal.css` + safe-area, `mobileExecPaymentBreakdown.css`, `mobileExecTiles.css`, `mobileFeedActions.css`; `SmartMicrophoneButton.tsx`, `useOmnichannelOperatorDesk.ts` (`resolveClinicWsUrl`/TZ). *Новые mobile-хвосты (`B172`):* `apps/web/src/pwa/A2hsPromptModal.tsx:64,129-130` (Light Mode невидимый белый текст), `cabinetCareWhatsApp.css:51` (`#ffffff` на `#25d366` = `1.97:1`).
> - **Предыдущий срез (`HEAD = origin/main = 567f3a5026`, `DocsSync-Wave17`):**
> - **✅ `e27b8ce04e` (`B153`, `48` ф., `13/13 mut`, `4/4 ×2`) · `34695ec9ef` (`B150`, `34` ф., `14/14 mut`, `10/10 ×2`) · `567f3a5026` (`B156`, `7/7 mut`):** `MobileTabBar.css` `#2dd4bf` **`3 → 0`**, вычищены `bookingFloatingBottomBar.css`, `agendaBottomBar.css`, `agendaDayStrip.css`, `agendaDarkThemeAndAnimations.css`, `mobileHigPrimitives.css`, `mobileLabThumbBar.css`, `mobileMessengerAvatars.css`, `mobileRadiology.css`, `selfCheckinHeader.css` (`-4 !important`, `components/**/*.css` fg `var(--teal|--primary) = 0`); переведены `ScheduleMobileSheetHeader.tsx`, `ScheduleMobileWeekStrip.tsx`, `buttonTokens.ts:32` (`pillActive`); `10` тестов мигрированы на `htmlButtonAssertions.ts`. *Открытые mobile-хвосты:* `ocean` borderline `4.5018:1` на пилюле `MobileTabBar.css`, `bookingFloatingBottomBar.css:31`, ~`30` хрупких `disabled`-проверок из `scan_disabled_fp.mjs`.
> - **Мобильная матрица `4-State PNG` (целевые `24` экрана = `22` пресета `scripts/visual-presets.json` + `2` экрана X-Ray/студии; всего в `screen-targets.mjs` `74` цели / `21` `views`):** `scripts/check-ui-xray.mjs` + `scripts/visual-harness.mjs` (`1440×900` & `390×844` Light/Dark + темы `01-tokens.css`: `light`, `dark`, `ocean`, `emerald`, `cyber_xray`, `night`, `sakura` + `08AA W1..W8` Darkroom). Живой `max-width: 768px` в `HEAD = 067ac347f5`: **`162` ф. / `185` хитов** (было `158/181` в `c15675ac3b`).
> - **✅ `ff527443ee` (`B139`, `60` ф., `14/14 mut`) · `70482698e3` (`B138`, `83` ф., `10/10 mut`) · `9b038bc201` (`B141`, `14` ф., `17/17 mut`) · `3402fc31aa` (`B136`, `8` ф., `10/10 mut`):** `BUTTON_CLASSES.primary` (`buttonTokens.ts:15-16`) + `54` прод ф. (вкл. `MobileSegmentedControl`, `KanbanMobileStageSelector`, `LeadMobileSheetContactCard`, `ToothPickerBottomSheet`, `MobileRvgPlaceholder`, `MobileShowcaseCanvas`) → `--primary-fg`/`--on-teal` (`1-line bg-[var(--primary)]+text-white` **`66/90 → 22/29`**; остаток `B150`/`B153`); `0` оставшихся прод-затенений `clinicProfileDraft?.timezone` (вкл. `MobilePatientCardItem`, `MobilePatientHeaderCard:52`, `MobilePatientHistoryTab`, `MobilePatientScansTab`, `MobileJournalSection`, `MobileTasksSection`, `RescheduleSheet`, `useMobileSelfCheckinState`, `CabinetTaxSheet`, `useTelegramPortalCabinet`; **`106` импортёров**!); `bottomNavTrigger.css:50` & `informedConsent.css:20` → `color: var(--teal-text)` (**`CSS fg var(--teal) = 0`**; `8` ф. `var(--ok-fg, #059669)` + `informedConsent.css` 2FP у `B147`); `bookingTelegramCard.css`, `FamilyMemberRowItem`, `PatientTimeline*`, `NetworkStatusIndicator` → токены; `cbct-clipped-voxel-badge` (`>0` only, `15.7:1`).
> - **✅ `598a3b7a06` (`B137`) · `ac2ca74277` (`B133`) · `22aa05ea11` (`B134`) · `1590511011` (`B135`):** `RadiologyReferralPreviewPane:75` (`w-16 h-16 p-2 data-preserve-white`), `ImagingStudyListEmptyState:93`, `scanner:117`; `components/ui/ = 0` non-test `text-white` (`--primary-fg`), `ChairsideProtocolsSection.tsx` без брендов, `VisitAnamnesisTab` `pCTA 2→1`; `FamilyWalletModalHeader:34` `--primary-fg`, `EgiszAuditLogDrawer` без `DEMO_AUDIT_LOGS`; `effectiveClinicTimezone.ts` (Zustand v5 SSR `useSyncExternalStore`).
> - **✅ `b87121016c` (`B126`) · `3ee9104156` (`B128`) · `db88bc0c28` (`B118`) · `37b45109e2` (`B127`) · `f4616c0bbf` (`B123`) · `f52be7b399` (`B129`):** `MobileFilterPopover.tsx:45,79,90` (`min-h-[44px] h-11`), `mobileRadiology.css`/`rvgDarkTheme.css` (`0` `#0d9488`), `cbctTunerStyles.css:10` `@layer components`; `>=44px` mobile в `onboarding/ortho/pay/ped/perio` (`B128`), `visit/` (`B127`) и mobile bells (`B118`); `LanQrCodeSvg.tsx:34` `data-preserve-white`; **2FP `git rm DrawerHeader.tsx`** (`B123`). **Хвосты mobile:** `PediatricMobileBottomBar` vs `MobileTabBar`, `ScheduleFilterChips.tsx:52` (`_onToggleConfirmations`), `FamilyWalletTaxSection.tsx:89,452` (`B152`), `EndodonticStudioModal`/`OdontogramModule`/`ShiftStudioModal`/`QuickClinicalInsertBar` (прямое чтение без `activeBranch`).
> - **Живой замер `max-width: 768px` в CSS (`apps/web/src`, non-test, `HEAD = c15675ac3b`):** **`158` ф. / `181` хит** (было `159/182`).
> - **✅ `b9877fc08e` (`Batch99`, `101` ф., `12/12 mut`) + `c9a26f6607` (`Batch108`, `22` ф., `10/10 mut`) + `b6c923aee8` (`Batch94`, `20` ф., `10/10 mut`) + `d09fcf79e3` (`B104+105`):** **`>=44px` mobile & safe-area & `overflow-x: clip`** в `portal/selfCheckin/tgMiniApp/A4` (`--tg-accent-fg` 11 тем+`oled`); **`max-md:min-h-[44px]`** в `ChairsideQuickSwitchModal.tsx` и `ForgotPasswordHelpPanel.tsx`; восстановлен **`390px` `copilot-history-trigger`**; `escapePriority+2` (`CbctProblemReportModal`).
> - **✅ `05f63fd76e` (`Batch125`, `12` ф., `+757/-67`, `11/11 mut`, RLS) + `41fd0eca2f` (`Batch114`, `74` ф., `9/9 mut`) + `19cc664a6b` (`Batch122`, `26` ф., `12/13 mut`):** выровнены `orthoProstheticPresets.ts`/`pricelistCatalogPresets.ts`/`orthoPresets.ts` (`A16.07.048/.047/.003`), честные Day-1 цены комплексов в `PricelistStudioModal`/`usePricelistStudioState` и AI `manageTreatmentPlansTool`; `44px` gnatho mobile + `--dbw-primary-text` (`bookingThemes.css`); `effectiveTimezone` в `network-hq` (`resolveActiveBranchTimeZone`). **Открытые хвосты:** `clinicProfileDraft?.timezone ??` (`84` ф. / `88` хитов), `batch39DarkSlateTokensContrast.test.tsx:296`, `confirmationTicketAndNotice.test.tsx:16`, `toothDrawerResponsiveTouch.css:5` (`max-width: 768px` — 1px trap), `BookingTelegram1Tap.tsx:23` (`"Telegram 1-тап запись"`).
> - **Живой замер `max-width: 768px` в CSS (`apps/web/src`, non-test, `HEAD = 05f63fd76e`):** **`159` ф. / `182` хита** (`toothDrawerResponsiveTouch.css:5` и др.; по правилам `ui-purity`: `181 mobile_breakpoint_768_1px_trap`, `133 duplicate_responsive_span_text`).
> - **✅ `a4e4ff45bf` (`Batch88`, `225` ф., `+1036/-469`, `9/9 mut`):** `patients/**` + `schedule/**` — `0` `primary`/`teal` fg, bg-тинтов и dark-slate, `-5 !important`, `touch 44px` мобильный паритет.
> - **✅ `65970f5231` (`Batch82`, `82` ф., `8/8 mut`) + `710aa92bee` (`Batch87`, `148` ф., `10/10 mut`) + `a608a51b95` (`Batch85`, `76` ф., `12/12 mut`):** 11-темный WCAG AA в `copilot/**`, `settings/**`, `documents/**`+`surgery/**` (плюс тема `oled`), `-23 !important` суммарно.
> - **✅ `1c05d90889` (`Batch89`, `14` ф., `9/9 mut`):** `multiline` в `QuickServiceBundlesSection`, проброс `orgId`/`visitId` в `OrthopedicsChairsidePanel`.
> - **✅ `d360033497` (`Batch48`, `31` ф., `9/9 mut`):** `CopilotStudioHeaderAndTabs.tsx` — открыт `copilot-history-trigger` на `390×844` (`>=44px`), скрыт текст «Готов» на узких, усилен `copilot-mobile-mode-toggle` (`aria-pressed`, `>=44px`).
> - **🟡 Очередь 4-State PNG (`1440×900` + `390×844` Light/Dark):** **`B48`**, **`B53`** (`visit/surgery` `text-[var(--primary-text)]`), **`B57`** (`SettingsStaffTab` fail-closed), **`B61`** (`cyber_xray` `1.43→5.36`) + `B40/B42/B43/B46/B49/B50`.
> - **Живой замер `max-md:` (`apps/web/src`, `2026-12-30`, non-test):** **`445` ф. / `2 276` хитов** (с тестами `516/2428`).
>
> **Предыдущий срез `2026-12-30` (`HEAD = 6b78c07c4b`):**
> - **🟡 Очередь 4-State PNG (`1440×900` + `390×844` Light/Dark):** `Batch40` (`StudioClinicalBundlesTab`, `QuickBookingDrawer`), `Batch42` (booking/portal calendar export), `Batch43` (ortho `AlignerCaseTracker`/`BiteClassificationCard`), `Batch46` (`VisitSurgeryProtocolTab` День 1 `0 ₽`/без цены), `Batch50` (`ChairsideBomChips`/`ActPrintActionBarButtons`/`generateEndoCardPrintHtml`).
> - **Живой замер `max-md:` (`apps/web/src`, `2026-12-30`):** **`445` ф. / `2 276` хитов** non-test (**`516` ф. / `2 428` хитов** вкл. тесты; рост с `419/2069` в `08U` и `428/2147` в Wave 5).
> - **✅ `a432ef77be` (`Batch39+41`) + `bbd8b42efe` (`Batch35`):** `41` dark-slate CSS + `43` teal-text CSS + `26` `botStudio*` + `photoCollage.css` (`0` dark hex); **`Batch53` (worktree):** `visit/surgery/` → `text-[var(--primary-text)]`.
>
> **Предыдущий срез `2026-12-29 22:18Z` (`HEAD = d7f513ded5`):**
> - **🔴 `Batch45` (`7082c489`):** `CopilotStudioHeaderAndTabs.tsx:349` (`denta-interaction-mode-toggle` `hidden md:block` — без моб. альт.); **сняты тревоги `[ПРОВЕРЕНО: ЧИСТО]`:** `TreatmentPlansTab` / `StudioModalHeader` / `VisitHeaderActionsToolbar` (моб. альтернативы есть).
> - **✅ `6eabe3c947` (`Batch36`, `41` ф., `9/9 ×2`, `5/5 mut`):** фикс `mobileRadiology.css` darkroom badge + `mobileLabContact.css` `color-mix`, проход 11-темных AA токенов вместо `color: var(--primary/--primary-strong/--primary-hover)` (хвост `color: var(--teal)` `224/358` non-test `apps/web/src`, в работе `Batch41`).
> - **✅ `8c35109495` (`Batch38`) + `6649db3086` (`Batch30`):** `AlignerCaseTracker` (честный День 1) + `FinanceShiftChannelsStrip.tsx:106` (`font-sans tabular-nums`); `useDashboardLoaderLogic` (`attemptedOrgKeyRef` org-switch без retry-шторма).
>
> **Предыдущий срез `2026-12-29 19:41Z` (`HEAD = da0bf17d77`):**
> - **✅ `bcf2b9c2fb` (`Batch14`, `59` ф.):** `34` CSS + `7` TSX модалки/шторки ограничены `<=88dvh` (`flex min-h-0/shrink-0`), `sanitizeTelHref` в `ChairsidePatientQuickBar.tsx:79`, скрыт фейковый `+7800` (`BookingSlotsErrorFallback.tsx`).
> - **✅ `cc96b2a667` (`Batch13`):** `44px` тач-цели кнопок дублей (`PatientPotentialDuplicatesList.tsx`), снят дубль «Закрыть» (`DocumentAuditModalFooter.tsx`), `inputMode="decimal"` (`MaterialBomsQuantityGroup.tsx`), TS-гарды `sanitizeTelHref` (`ScheduleMobileGridMode.tsx`, `GridAppointmentPatientActions.tsx`).
> - **✅ `da0bf17d77` (`Batch18`):** `10` WCAG AA alpha падений → `0` в `6` тёмных темах (`01-tokens.css`, `emerald`, сохранён `--primary + #fff`), `checkoutFiscalFeedback.css`/`list-redesign.css`/`cards-chips.css`. *Остаток (`Batch27` берёт первые `20`):* `sanpin` `3.37/3.76:1`, `color: var(--primary/--teal-dark)` (`40+/27` ф.), `27+` `#1e293b` fallback.
>
> **Предыдущий срез `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `5a1d8228ac` + `0a0dd537e9`):**
> - **✅ `5a1d8228ac` + `0a0dd537e9`:** `CbctMprGridMobileNav.tsx` (fade только внутри nav, сняты хвостовые точки; проверено в `tour-finance-bot-cbct-r1/summary.json`), `<DenteSelect>` шапка тура (`trainingTourModules/TrainingTourTooltipHeader.tsx` = `0` прод-вызывающих — кандидат на 2FP!).
>
> **Предыдущий срез `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `a04a261fe5` + `adbc3f6d1a` + `527ca08adc` + `2f50e5b1b7`):**
> - **✅ `a04a261fe5` + `527ca08adc`:** контраст тёмного `app-boot-splash` (`>=8.4:1`), единый ключ темы `dente_theme_mode`/`dente_theme`.
> - **✅ `adbc3f6d1a` + `2f50e5b1b7`:** непрозрачные backdrop, моб. прейскурант, `90m/122px` бюджет карточки расписания, **right-fade** горизонтальных чипов категорий (`MobileInventoryCategoryChips.tsx` + `inventoryCategoryChips.css`), **bottom-fade** расписания (`ScheduleMobileAgendaView.tsx` + `agendaTimelineRows.css`), `<DentalToothIcon>` на бейдже зуба, скрытие ложного `Все 0` при `503`, `useMobileInventoryLogic.ts` без `ПАРТИЯ-`/`2027-12-31`.
> - **🟡 `day1-ux-wave-r2` вердикты `flash`-критиков (`be8060c9` + `f7d5cf1b`):** **`REJECT`** — `Inv/Sched 8.2/10` (исправлено в `2f50e5b1b7`, ждёт пересъёмки `r3`), `Cash/Pricelist 6.5/10` (в работе у `8984e748`; `summary.json`: `coldMobilePricelist.foundButton: false`, `04_pricelist_studio_mobile_*` `pCTA: 2`, `20/20` PNG `allMinBytesOk: true` & `allShotsGloballyDistinctMd5: true`).
>
> **Предыдущий срез `2026-12-29` (`HEAD = c1239ce9ec`, Batch 6: `36b0064372` + `273ce621d9` + `e02ff04109` + `cf3e954967` + `bd57ae88c2` + `c1239ce9ec`):**
> - **✅ `36b0064372` (`GlobalToast ACCEPT 10/10`, `docs/proofs/global-toast-r1/`):** `layer(overrides)` shift, sticky-cta `12px` clearance, mobile `44px` `[X]` row, контраст `toastTextVsBg: 17.19` / `undoTextVsBtnBg: 4.86` (`4` PNG + `summary.json`).
> - **✅ `273ce621d9` (`mobile-reachability`, `9` ф.):** на `390×844` открыты CBCT compare/A4 (`CbctHeaderBar`, `CbctHeaderStudioMenu`), intercom (`ChairsideIntercomBar`), staff presets (`StaffChatPresetsBar`), invoices shift/installments (`InvoicesToolbar`) и global AI (`WorkspaceTopBarActions`).
> - **✅ `e02ff04109` + `c1239ce9ec` + `cf3e954967` + `bd57ae88c2`:** реальные контакты/клиника/врач в `CabinetAppointmentsTab.tsx` и TG Mini App, SSOT mobile colors в `WorkspaceTopBarStatusAndSearch.tsx`, `booking-hardware-r6` (`9.6/10` + `9.7/10`).
> - **✅ Уточнение доступности `390×844` (сверено по диску `2026-12-29`):** `OdontogramBatchBar.tsx:354` (`hidden md:inline-flex` `"Зубы мудрости"`) имеет мобильный дубль `:283-287`; `ChairsideHUDCapsule.tsx:167` (`hidden sm:inline-flex` `onApplyAllActions`) имеет дубль `ChairsideHUDFooter.tsx:35`; `CbctHeaderLayoutButtons.tsx:65` (`max-md:hidden` Fullscreen) и `CbctTunerHeader.tsx:126` (`hidden md:flex` layout toggle) — десктоп-специфичные переключатели (`<768px` уже full-width / с табами `Срезы`/`Настройки` `:100-118`).
> - **🟡 Очередь 4-State PNG (`2026-12-29`):** `CabinetAppointmentsTab`, `5` `PkgD` mobile, `BookingLinkShareCard` (развёрнутый snippet), `SettingsSourcesTab`/`DicomServerConfigPanel` (`pacs_port=null`), **`day1-ux-wave-r2`** (после `REJECT` в `r1`: `PricelistStudio 4/10`, `Cashbox 6/10`, `Inventory 5/10`, `Schedule 4/10` — в работе у `8984e748`/`9123db65`!).
> - **✅ `20aa93b55f` (`40` ф., `docs/proofs/material-stack-wiring-r2/`):** `8` PNG (`1440×900` & `390×844` Light/Dark), `inert` + `aria-hidden` на `#root`, `printButtonCount: 1`, компактный `<DenteSelect>`, `pCTA: 1`, `ellipsisCount: 0`, `xOverflow: 0`, `consoleErrors: []`, `http4xx5xx: []`.
> - **🔴 Дефект захвата `day1-ux-wave-r1` (`2026-12-29`):** `04_pricelist_studio_mobile_dark_390x844.png === 02_schedule_mobile_empty_dark_390x844.png` (MD5 `04100FC8F4A169F3672776ACE92352C5`, `76 852` B) и `light` (MD5 `633C44986A162499863F526FE854CD49`, `76 164` B) — идентичный кадр, переснять в `day1-ux-wave-r2`!
> - **Замер скрытых контролов `390×844` (по `9 214` прод-файлам `apps/web/src`, `2026-12-29`):** `max-md:` = `428` ф. (`2 147` хитов), `hidden sm|md|lg|xl:`/`max-md:hidden` = `378` ф. (`828` хитов), **`23`** прямых JSX `<DenteButton|button>` (в срезе брифа с тестами/широким паттерном `429/230/33`). Топ-10 файлов со скрытыми кнопками: `WorkspaceTopBarActions.tsx` (`5`), `StudioModalHeader.tsx` (`3`), `DocumentsStudioFooter.tsx` (`2`), `IncomingCallCapsuleBar.tsx` (`1`), `CopilotStudioHeaderAndTabs.tsx` (`1`), `CbctTunerHeader.tsx` (`1`), `ChairsideHUDCapsule.tsx` (`1`), `CbctHeaderBar.tsx` (`1`), `CbctHeaderExportActions.tsx` (`1`), `TopBarEmergencyBell.tsx` (`1`).
> - **Срез `2026-12-28` (`WebPolish Deposit/Implant R2 ACCEPT` `f158ebd6` + `SixModals R1` `1f763a58` у критика):** **`WarehouseInventoryAuditModal`** получил подключённый `warehouseInventory.css` + bottom-sheet скролл (ранее `top: 1032px`, `cutoff: -942px`!); хвост — компактный футер `<768px` (сейчас `236px`, `5` кнопок) и `medical_record` `"Норма" 127×38`. **`deposit 9.6 | settings_ai 9.5 | settings_clinic_license 9.7 | Текст 9.6/10`**, `14` PNG `docs/proofs/web-polish-deposit-implant-r2/`: `DenteSegmented` получил `mobileLayout="grid3"` (`3` равные колонки `109×44px` на `390×844` без рваных слов), `ClinicMobileAppAndLicenseCard` — `max-md:w-full` (`tentW=saveW=344px`, `widthDiffPx=0`), `PatientCardModal` сбрасывает `scrollTop=0` при смене вкладки (`modalScrollTop=0`), плейсхолдер «Новое правило для ассистента» `phClip=0`. *(Ранее `SettingsClinicPcta R2 ACCEPT` `83aa96bd`.)*
> *Ранее `2026-12-27 (Wave 3, HEAD = 00f41f7d16 → a9b0f39be8)` (`3592eedcd2` `topbar-i18n-rtl` R3 `ACCEPT 9.8/10`, `00a6a84584` `V20`, `00f41f7d16`, `a9b0f39be8`):* `ClinicChairShiftBar`/`PerDayHours` (24h `<DenteSelect>` вместо `type="time"`), `ClinicChairQuickCreateBar` (`flex-wrap gap-2`, `secondary` active).
> *Ранее (`Wave 2, HEAD = 63b015aa4e`):*
> - **✅ `3596fc8f44` (`83` ф.):** `tablet768-plans-brandbar` R5 **`ACCEPT 9.6/10`**, `slashed-zero` balance fix, `buildSmartMobileShortName`. *(Хвост `ClinicMobileAppAndLicenseCard.tsx` на диске: восстановлен `canReadMobileAppSettingsRole` с реальным гейтом без изменения DOM разрешённых ролей.)*
> - **🔴 Открытые мобильные/UI ловушки:** **`max-[768px]:` trap** в Tailwind v4 (`width < 768px`, пропускает `768×1024`; `3` прод + `2` теста: `CopilotContextActionButton.tsx`, `LabOrdersFilterBar.tsx`, `BranchSelector.tsx`, `branchSwitchIsolationAndIntegrationsHealth6G.test.tsx`, `BranchSelector.test.tsx`); **`hud_voice_mob_light.xray.json`**: `6 OVERLAPPING_CONTROLS`, `1 CONTAINER_OVERFLOW_CONTROLS`, `11 TEXT_COLLISION_OVERLAP`; **`ROT-COPILOT-HISTORY-MOBILE-TEST`** (`CopilotStudioHeaderAndTabs.tsx:223` `max-md:hidden`); `PatientCardModal` тройной `Ещё` + двойной `Ассистент` (`flash` R5 `da8de51b`); `DenteDropdownMenu.tsx:91`, `ToothRadialMenu.tsx:64`; `topbar.css:110-114` (`<=1480px`), `workspaceTopBarTypes.ts:43-57`, `WorkspaceTopBarStatusAndSearch.tsx:35`; неслойный CSS vs `hidden sm:flex` (прецедент `staffProfile.css:413`, в R3 `08522747` очищен); `implants` PNG re-capture pending после `ImplantPassportCard.tsx:541`.
> *Ранее `2026-12-27 (22:15)` (`HEAD = 0bd2ca989b`):*
> - **🔴 Ловушка брейкпоинта `768px` (`touchTableActions.css:6-13`, фиксит `6708168e` R4):** `@media (max-width: 768px)` расходился на `1px` с Tailwind `max-md:` (`< 768px`), выборочно растягивая `Ассистент` до `44px` среди `32px`-кнопок на `768×1024` → `max-width: 767.98px` (а `html.mobile-touch-shell` сохранён). Аналогично в `07-tablet-chairside.css` высота `44px` ограничена `@media (max-width: 1023px)`, чтобы `1024×768` держал компактные `36px`.
> - **✅ `overflowMobileGridShields.css:6-11` (`868b4c3b` R2/R3):** убраны `-12px` сдвиги, резавшие логотип на `767px` (`tbL=0`), `390×844` `tbL=12` одобрен глазами; в `24b1838ee0` добавлена иконка `Wallet` на `"Открыть семейный счёт"`.
> *Ранее `21:18` (`HEAD = d6b246a825`):*
> - **✅ `settings-chrome-w3` R4 (`c80306fcca`, `ACCEPT 9.6/10`):** правило **`overflow-clip` + `scroll-pb-24`** вместо `overflow: hidden` для `position: sticky` и `scrollIntoView()` (`mobile-settings.css`, `SettingsWorkspaceShell.tsx`).
> - **✅ `WebVoice + HUD` R4 (`05d1bbbbe0`, `ACCEPT 9/10`):** тач-цели HUD **`44×44px`**, `Mic-Lock`/`Barge-In`, *хвост:* **`ROT-VOICE-MOBILE-CHROME-194PX`** (раздутый мобильный хром голосового UI).
> - **✅ `DemoModeBanner` (`100d279b85`):** `< xl` использует `<DenteSelect>` (фикс клиппинга `768px`/`1440px` и сжатия пилюли `Главврач`).
> - **🔴 `tablet768-sidebar-topbar` (`67f0debb REVISE 5.8/10`, R2 `868b4c3b`):** **`overflowMobileGridShields.css:6-11`** (`topbar.left = -12` срезает логотип на `767px`), оставшиеся `840px`/`max-[768px]`/`<=768` сайты, `1024×768` Icon Rail прячет `Смена/Расписание/Пациенты` + `44px` кнопки TopBar вместо `36px`.
> *Ранее `19:56` (`HEAD = 08ec1cbe9f`):* ✅ `mobile390-patients-lab` R2 (`ACCEPT 9.4/9.5`): `DenteVirtualList` с точным `maxHeight` (`19px` над FAB, `Долг: 80 500 ₽` целиком виден на `390×844`), `Наряды v` в 1 строку, голый `<Sparkles />` убран из 52px топбара `#lab`. **Правило `odontogram-dark-32` (`REJECT 5.5/7.5` → R2 `REVISE 7.3/10` → R3 `a7fb268e`):** на `390×844` в профиле пациента запрещены `2×2` контакты, `Семейный счёт` над вкладками, `3×` дубли `[Приём]` и двухстрочные плашки статусов (цель `~260–340px` до вкладок).
> 🧭 Статус: Высший нормативный стандарт мобильного интерфейса и сенсорной эргономики DENTE Dental CRM.  
> Кому адресовано: Всем агентам, субагентам, фронтенд-инженерам и Red Team инквизиторам.  
> Главный постулат: Попытка механически «ужать десктоп в уме» через `@media (max-width: 768px)` признана ГНИЛЫМ ЗЕРНОМ и категорически запрещена. Мобильный интерфейс — это отдельный, суверенный эргономический слой (Mobile-First Ergonomic Layer) по канонам Apple iOS Human Interface Guidelines.

---

## 🛑 ЧАСТЬ 1: СЫРЫЕ СЛОВА СОЗДАТЕЛЯ И ДИАГНОЗ ГНИЛОГО ЗЕРНА

### 1.1. Сырые слова Пользователя (1:1 Verbatim):
> *«у нас абсолютно везде катастрофа с мобильным дизайном  
> типичные твои методы ужать цсс и тп не работают это ебаный ад  
> надо субагент отправить чтобы он новый файл правил по мобильному дизайну, прочитав все наши доки правил, составил, как делать пиздатый мобильный дизайн уровня эппла а не говно внахлест которое ты тупо пытался в уме заресайзить»*

### 1.2. Диагноз «Ужатый в уме десктоп» (The Desktop Squeeze Pathology):
Когда алгоритм пытается адаптировать сложный десктопный экран клиники (панель пилота 1440×900) простым добавлением медиа-запросов и сжатием паддингов, на экране смартфона 390×844 получается непригодная для жизни мусорная свалка:
1. Многоэтажный частокол кнопок: Десктопный тулбар из 10 кнопок ломается в 3 кривых ряда, съедая 40% полезной высоты экрана смартфона еще до первого элемента контента.
2. Многоточечный ад и текстовый клиппинг: Длинные русские клинические термины срезаются («Компл...», «Диагн...», «Первич...»). Врач не понимает, куда нажимает.
3. Паразитный горизонтальный дрифт: 8-колоночные таблицы вылезают за границы экрана, страница начинает неконтролируемо плавать и скроллиться вбок, ломая естественный вертикальный жест прокрутки.
4. Модальный террор на весь экран: Центрированные десктопные модалки натягиваются на 98% ширины мобилки. Крошечный крестик закрытия 14×14px оказывается загнан в правый верхний угол прямо под Dynamic Island / челку iPhone, куда невозможно попасть пальцем в перчатке.
5. Смерть зоны большого пальца (No Thumb Zone): Кнопки подтверждения («Сохранить», «Оплатить», «Завершить приём») засунуты наверх страницы. Чтобы подтвердить действие одной рукой, врач должен перехватывать телефон с риском уронить его на кафель клиники.

### 1.3. Закон сноса гнилого зерна (Rebuild Rotten Seeds Law):
- Если мобильная вёрстка экрана представляет собой сплюснутый десктоп — ЛЕЧИТЬ ЕГО КОСМЕТИЧЕСКИМИ ПРИПАРКАМИ ЗАПРЕЩЕНО.
- Мобильный интерфейс строится с нуля по принципам сенсорной архитектуры iOS/iPadOS: перестраивается сетка, меняется тип компонентов (таблицы $\to$ карточки, модалки $\to$ шторки Bottom Sheet, сетка расписания $\to$ вертикальный таймлайн Agenda).

---

## 🏛️ ЧАСТЬ 2: ФУНДАМЕНТАЛЬНЫЕ ЗАКОНЫ МОБИЛЬНОЙ АРХИТЕКТУРЫ APPLE (iOS HIG)

```
        ┌────────────────────────────────────────┐
        │  [10:42]          (•)           5G 84% │  <- Top App Bar / Safe Area
        ├────────────────────────────────────────┤
        │  Пассивные данные / Заголовок / Назад │  <- HARD TO REACH (Вторичное)
        ├────────────────────────────────────────┤
        │                                        │
        │                                        │
        │        РАБОЧИЙ ХОЛСТ С ДАННЫМИ         │  <- REACHABLE ZONE
        │        (Grouped Cards / Agenda)        │     (Чтение и выбор)
        │                                        │
        │                                        │
        ├────────────────────────────────────────┤
        │ ★★★ NATURAL THUMB ZONE ★★★             │  <- 80% ДЕЙСТВИЙ ЗДЕСЬ!
        │ [ 🟢 Завершить приём и чек — 4 500 ₽ ] │     (Primary CTA / Bottom Bar)
        ├────────────────────────────────────────┤
        │ ══════════════════════════════════════ │  <- Home Indicator / Safe Area
        └────────────────────────────────────────┘
```

### 2.1. Закон Зоны Большого Пальца (Natural Thumb Zone First)
- 80% ключевых действий экрана обязаны находиться в нижней трети смартфона:
  - В расписании: быстрое создание записи (`Floating Action Bar` или кнопка по центру нижнего бара).
  - В приёме врача: «Завершить приём», «Далее», «Добавить манипуляцию».
  - В кассе: крупная кнопка «Оплатить картой / QR».
  - В зубной формуле: панель выбора статуса зуба.
- Floating Bottom Bar: Закрепленная панель действий внизу экрана со стеклянным размытием (`backdrop-filter: blur(20px)`), полупрозрачным фоном `var(--paper-strong)/90`, верхней границей 1px `var(--line)` и обязательным отступом под системный Home Indicator:
  ```css
  .mobile-bottom-bar {
    position: sticky;
    bottom: 0;
    width: 100%;
    background: color-mix(in srgb, var(--paper-strong) 92%, transparent);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border-top: 1px solid var(--line);
    padding: 12px 16px max(12px, env(safe-area-inset-bottom));
    z-index: 40;
  }
  ```

### 2.2. Категорический запрет на центрированные модалки — Только Native Bottom Sheet
- На мобильных устройствах ($\le 768\text{px}$) классические всплывающие окна по центру экрана СТРОГО ЗАПРЕЩЕНЫ.
- Любой диалог, форма редактирования, выбор анестезии или фильтр открывается исключительно как iOS Bottom Sheet Drawer:
  - Выезд снизу вверх: плавный вход с `translate-y-0` (Spring transition 0.25s).
  - Верхние скругления: строго `rounded-t-[24px]` (или `rounded-t-3xl`).
  - Тактильный хэндл (Drag Handle): обязательная полоска по центру вверху шторки (36×5px, `rounded-full`, фон `var(--line-subtle)` / `slate-400/50`).
  - Жест закрытия: свайп вниз (`swipe down to dismiss`) и тап по затемненному фону (`backdrop`).
  - Изоляция скролла: тело шторки имеет собственный `overflow-y-auto max-h-[85dvh]`, не дергая основной экран.
  - Липкая кнопка подтверждения: внутри шторки кнопка «Готово» / «Применить» прибита к низу самой шторки.

### 2.3. Запрет на многоколоночные таблицы — Только Grouped List Cards (Apple Health Style)
- Попытка вывести десктопную таблицу с 5–8 колонками на экран 390px — признак профнепригодности.
- На смартфонах таблицы трансформируются в сгруппированные списки карточек (Grouped Inset Lists) по канонам iOS Settings / Apple Health:
  - Единый контейнер с радиусом скругления 16px, фоном `var(--paper)` и тонкой рамкой 1px `var(--line)`.
  - Внутри — строки высотой от 52px.
  - В строке: слева — иконка в цветном квадрате 32×32px со скруглением 8px + крупный заголовок (15px semibold) + подпись серым (13px); справа — статус, сумма и шеврон перехода `ChevronRight` (16px, `var(--muted)`).
  - Разделители между строками: тонкая линия 1px `var(--line-subtle)` с отступом слева под текст (Inset Separator, не пересекающий иконку).

### 2.4. Сенсорный минимум 44×44px (Мандат врача в перчатках)
- На мобильных устройствах (`<= 768px` / `html.mobile-touch-shell`, **запрет глобального `@media (pointer: coarse)` на ПК `>= 1024px`, чтобы не раздувать моноблоки с тач-экраном!**) минимальный сенсорный хитбокс (Touch Target) любого кликабельного элемента строго $\ge 44\times 44\text{px}$ (рекомендуемый для основных кнопок — 48–52px).
- Если визуально иконка имеет размер 20×20px, она обязана иметь интерактивную область тапа минимум 44×44px через CSS-паддинг или псевдоэлемент:
  ```css
  .touch-target-min {
    min-width: 44px;
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  ```
- Запрет на слипание: Расстояние между интерактивными кнопками в ряду — не менее 8px. Врач не должен попадать во «Вторую позицию» при попытке нажать «Первую».

### 2.5. Железный закон 0px паразитного горизонтального скролла
- Горизонтальный паразитный скролл на уровне страницы на смартфоне — грубейший дефект, караемый немедленным реджеком.
- В корневом макете и стилях страницы гарантируется:
  ```css
  html, body {
    overflow-x: clip;
    max-width: 100vw;
    width: 100%;
  }
  ```
- Любые горизонтальные подсписки (чипы фильтров, квадранты, карусель снимков) изолируются строго внутри своего компонента:
  ```css
  .horizontal-chip-scroller {
    display: flex;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    padding: 4px 16px;
    gap: 8px;
  }
  .horizontal-chip-scroller::-webkit-scrollbar {
    display: none;
  }
  ```

### 2.6. Учет Safe Area Insets и защита от скачков экранной клавиатуры
- Обязательное использование CSS переменных безопасной зоны iPhone / iPad (челка, Dynamic Island, Home Indicator):
  - Верхний бар: `padding-top: max(12px, env(safe-area-inset-top));`
  - Нижний бар: `padding-bottom: max(12px, env(safe-area-inset-bottom));`
- Защита от скачков WebKit 100dvh при открытии клавиатуры:
  - Использовать метатег `<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content">`.
  - При фокусе в поле ввода нижний тулбар не должен уезжать под клавиатуру или перекрывать поле ввода.

---

## 🦷 ЧАСТЬ 3: КЛИНИЧЕСКИЕ ПАТТЕРНЫ DENTE ДЛЯ ЭКРАНОВ СМАРТФОНОВ (390×844 / 412×915)

### 3.1. Расписание на мобилке (Schedule / Agenda View)
- ❌ Как делать ЗАПРЕЩЕНО (Гнилое зерно): Пытаться выстроить 5 параллельных колонок кабинетов по 60px шириной, где текст налезает на полоски времени, а записи превращаются в нечитаемые обрубки.
- ✅ Как делать в стандарте Apple (iOS Calendar Agenda):
  1. Шапка: Месяц и год крупно + переключатель филиала в компактном дропдауне.
  2. Полоса дней (Week Strip): Горизонтальный ряд из 7 дней с индикатором текущего дня и точками занятости (`dots`).
  3. **Переключатель кабинета/врача**: Лаконичный скроллируемый ряд чипов `[ Все | Каб. 1 (Иванов) | Каб. 2 (Петрова) ]`.
  4. Основной вид — Вертикальный таймлайн (Agenda Timeline):
     - Карточки визитов идут сверху вниз по времени.
     - Слева крупно время (`09:30` – `10:30`, 16px bold).
     - Справа — карточка визита: цветной вертикальный акцентный маркер 4px слева (статус визита), ФИО пациента (16px semibold), тип приёма («Лечение пульпита 16 зуба»), стоимость, кнопка быстрого звонка пациенту в 1 тап.
     - Пустые слоты отображаются деликатными пунктирными строками «Свободно (30 мин)» с крупным плюсом для мгновенной записи.

### 3.1.1. Мобильный нижний бар действий расписания (ScheduleMobileBottomBar Invariant):
- Кнопка создания записи или бронирования слота в мобильном виде расписания фиксируется в нижней трети экрана (Natural Thumb Zone).
- Высота кнопки строго $\ge 44\times 44$px (канонический стандарт 52px: `h-[52px] min-h-[44px]`), скругление `rounded-2xl`, безопасный отступ `style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}`.
- Запрещено уменьшать высоту кнопки ниже 44px или наезжать на системный Home Bar.

### 3.2. Приём и Электронная Медицинская Карта (Chairside EHR)
- ❌ Как делать ЗАПРЕЩЕНО: Десктопный тулбар с 8 кнопками в 3 ряда, заслоняющий протокол приёма.
- ✅ Как делать в стандарте Apple:
  1. Фиксированный Top Bar: Пациент (ФИО, возраст, аллергии красным бейджем) + кнопка сворачивания визита.
  2. **Segmented Progress Bar**: Сегментированная полоса шагов сверху: `[ 1. Жалобы | 2. Осмотр | 3. Диагноз | 4. План ]`.
  3. Контентная зона: Полноэкранные карточки блоков протокола. Кнопка «✓ Заполнить физиологической нормой» крупной акцентной плашкой в 1 клик на самом верху секции.
  4. Фиксированный Bottom Bar: Кнопка «Далее» на промежуточных шагах, на финальном шаге — «К оплате» во всю ширину экрана (`min-h-[52px]`, шрифт 16px semibold, без ведомственных шифров вроде `54-ФЗ` и без `...`).
  5. Высота нижнего бара (`--bottom-nav-height`, `01-tokens.css:53`): использовать единый токен (устаревший несуществующий `--mobile-bottom-nav-h` заменить на `--bottom-nav-height`); в шапке `ChairsidePatientHeaderActions` не держать 8–9 иконок в 1 ряд — сворачивать второстепенное в «Ещё».

### 3.3. Зубная формула на смартфоне (Mobile FDI 11–48 / 51–85)
- ❌ Как делать ЗАПРЕЩЕНО: Пытаться ужать 16 зубов зубной дуги в 360 пикселей ширины экрана. Зубы превращаются в спичечные головки по 18px, попасть по конкретной поверхности пальцем невозможно в принципе.
- ✅ Как делать в стандарте Apple:
  1. Квадрантный переключатель (Quadrant Tabs):
     - Четыре крупных таба: `[ Q1 Верх-Пр | Q2 Верх-Лев | Q3 Низ-Лев | Q4 Низ-Пр ]`.
     - При выборе квадранта на экран выводятся ровно 8 зубов крупными плитками размером $44\times 56\text{px}$ с четким отображением корней, коронки и текущего клинического статуса.
  2. Интерактивная карусель (Tooth Carousel Focus):
     - Альтернативный режим: выбранный зуб отображается по центру экрана крупно ($120\times 140\text{px}$) с анатомической разметкой поверхностей (O, M, D, V, L), а соседние зубы можно листать горизонтальным свайпом.
  3. Контекстный Bottom Sheet выбора патологии:
     - При тапе на зуб снизу выкатывается шторка со сгруппированными кнопками быстрых диагнозов: `[ Здоров ]`, `[ Кариес ]`, `[ Пульпит ]`, `[ Пломба ]`, `[ Удален ]`, `[ Коронка ]`.
     - Кнопки имеют высоту 48px, контрастные иконки и вызывают виброотклик (`triggerHaptic(HapticFeedback.LIGHT)`).

### 3.3.1. Фронтальная группа зубов и вписывание в мобильный вьюпорт 390px (Frontal Group 43..33 Fit Mandate, Мандат 8ar):
- Физиологический расчет ширины дуги:
  * Фронтальная группа включает 6 зубов: 43 (50px), 42 (44px), 41 (44px), 31 (44px), 32 (44px), 33 (50px) = $276\text{px}$ (или до $300\text{px}$ при десктопной шкале 54/48px).
  * На мобильном экране 390px (iPhone 12/13/14/15/16) фронтальная группа фронт-ту-фронт занимает ровно $276\dots 300\text{px}$, оставляя комфортные боковые поля по 45–55px.
- Инвариант отсутствия горизонтального дрифта:
  * При отображении зубного ряда или квадрантов запрещено появление паразитного горизонтального скроллбара (`overflow-x: clip; max-width: 100vw;`).
  * Зубные ячейки сохраняют центрирование (`items-center`), а кружки статусов $R \le 14\text{px}$ (диаметр $\le 28\text{px}$) не наползают на границы ячеек и друг на друга.

### 3.4. Касса и Расчёты (Mobile POS & Checkout)
- ❌ Как делать ЗАПРЕЩЕНО: Десктопная сложная форма с 12 полями, счетами-фактурами и мелким шрифтом.
- ✅ Как делать в стандарте Apple Wallet / Square POS:
  1. Доминанта экрана: По центру экрана — гигантская сумма к оплате (`4 500 ₽`, шрифт 36px bold `font-mono`).
  2. Сетка быстрых купюр: Плитки быстрого внесения наличных в 2 колонки (`5 000 ₽`, `2 000 ₽`, `1 000 ₽`, `Без сдачи`).
  3. Сплит оплаты: Простой переключатель долей (Карта / Наличные / Депозит семьи).
  4. Primary CTA: Снизу на всю ширину экрана кнопка «Оплатить СБП (QR) / Терминал» (высота 52px, скругление 16px, акцентный градиент или заливка `var(--accent)`).

### 3.5. Склад и Инвентаризация (Mobile Inventory)
- Карточки номенклатуры в виде списка Grouped List.
- Слева — цветовая полоса остатка: зеленый (норма), желтый (мало), красный (критический минимум).
- Крупная кнопка камеры/сканера штрихкодов в строке поиска для мгновенной инвентаризации у полки склада.

---

## 🎨 ЧАСТЬ 4: ДИЗАЙН-СИСТЕМА, CSS-ТОКЕНЫ И КОМПОНЕНТНЫЕ ШАБЛОНЫ

### 4.1. Стандартные компоненты iOS для React / CSS

#### А. Нативный iOS Bottom Sheet:
```tsx
import React, { useEffect } from 'react';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const MobileBottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer
}) => {
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity duration-200"
        onClick={onClose}
        aria-hidden="true"
      />
      
      {/* Drawer Surface */}
      <div 
        className="relative z-10 w-full max-h-[88dvh] flex flex-col rounded-t-[24px] bg-[var(--paper)] border-t border-[var(--line)] shadow-2xl animate-in slide-in-from-bottom duration-250"
        role="dialog"
        aria-modal="true"
      >
        {/* Tactile Drag Handle */}
        <div className="flex justify-center pt-3 pb-2 cursor-grab active:cursor-grabbing">
          <div className="w-9 h-1.5 rounded-full bg-[var(--line-strong,rgba(150,150,150,0.4))]" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-2 border-b border-[var(--line-subtle)]">
          <h3 className="text-[17px] font-semibold text-[var(--ink)] tracking-tight">{title}</h3>
          <button 
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] active:scale-95 transition-transform"
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 overscroll-contain">
          {children}
        </div>

        {/* Sticky Action Footer */}
        {footer && (
          <div className="p-4 border-t border-[var(--line-subtle)] bg-[var(--paper)] pb-[max(16px,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
```

#### Б. Сгруппированный список карточек (iOS Grouped List Card):
```tsx
export const MobileGroupedList: React.FC<{ children: React.ReactNode; label?: string }> = ({
  children,
  label
}) => (
  <div className="w-full my-3">
    {label && (
      <div className="px-4 pb-1.5 text-[13px] font-medium uppercase tracking-wider text-[var(--muted)]">
        {label}
      </div>
    )}
    <div className="rounded-[16px] bg-[var(--paper)] border border-[var(--line)] overflow-hidden divide-y divide-[var(--line-subtle)] shadow-sm">
      {children}
    </div>
  </div>
);

export const MobileGroupedListItem: React.FC<{
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  icon?: React.ReactNode;
  onClick?: () => void;
}> = ({ title, subtitle, trailing, icon, onClick }) => (
  <div 
    onClick={onClick}
    className={`flex items-center justify-between px-4 py-3.5 min-h-[52px] ${
      onClick ? 'active:bg-[var(--paper-soft)] cursor-pointer' : ''
    } transition-colors`}
  >
    <div className="flex items-center gap-3 min-w-0 pr-2">
      {icon && (
        <div className="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 bg-[var(--accent-subtle,rgba(59,130,246,0.1))] text-[var(--accent)]">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <div className="text-[15px] font-medium text-[var(--ink)] truncate">{title}</div>
        {subtitle && <div className="text-[13px] text-[var(--muted)] truncate">{subtitle}</div>}
      </div>
    </div>
    {trailing && <div className="shrink-0 pl-2">{trailing}</div>}
  </div>
);
```

#### В. Нативный Segmented Control:
```tsx
export const MobileSegmentedControl: React.FC<{
  options: { id: string; label: string }[];
  activeId: string;
  onChange: (id: string) => void;
}> = ({ options, activeId, onChange }) => (
  <div className="flex w-full p-1 rounded-[12px] bg-[var(--paper-soft)] border border-[var(--line-subtle)] gap-1">
    {options.map((option) => {
      const isActive = option.id === activeId;
      return (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          className={`flex-1 min-h-[36px] py-1.5 px-3 rounded-[9px] text-[14px] font-medium transition-all ${
            isActive
              ? 'bg-[var(--paper)] text-[var(--ink)] shadow-sm font-semibold'
              : 'text-[var(--muted)] hover:text-[var(--ink)]'
          }`}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);
```

---

## 🔍 ЧАСТЬ 5: RED TEAM MOBILE VISUAL PROOF & ЧЕК-ЛИСТ ИНКВИЗИЦИИ

### 5.1. Железное правило обязательной мобильной верификации (Mobile Screenshot Gate)
1. Любой коммит, затрагивающий мобильную верстку или адаптив экранов DENTE, ОБЯЗАН быть подтвержден реальными скриншотами в разрешении смартфона 390×844 (iPhone 14/15/16).
2. Проверка выполняется строго в 2 обязательных мобильных состояниях:
   - ☀️ Mobile Light (390×844)
   - 🌙 Mobile Dark (390×844)
3. Проверка через линтеры или «в уме» приравнивается к служебному подлогу. Скриншот должен быть физически открыт через `read_file` и изучен глазами Red Team критика.

### 5.2. Чек-лист мобильной инквизиции (The 10 Mobile Deadly Sins):
Перед сдачей любого мобильного экрана проверяется отсутствие всех 10 мобильных дефектов:
- [ ] 1. Нулевой паразитный скролл страницы: `document.documentElement.scrollWidth === window.innerWidth` (0px дрифта вправо-влево).
- [ ] 2. Соблюдение Thumb Zone: Главное действие экрана доступно в нижней трети экрана без перехвата устройства.
- [ ] 3. Отсутствие многоэтажных тулбаров: В верхней шапке строго 1 строка, нет нагромождения из 3 рядов кнопок.
- [ ] 4. Touch Targets $\ge 44\times 44\text{px}$: Все кнопки, чипы и ссылки имеют достаточную площадь для нажатия пальцем в перчатке.
- [ ] 5. Запрет на десктопные модалки: Все всплывающие формы открываются как Bottom Sheet снизу со скруглением 24px и Drag Handle.
- [ ] 6. Запрет на таблицы: Данные выведены карточками Grouped List с разделителями, а не 6-колоночной разметкой.
- [ ] 7. Ноль текстовых обрубков: Никаких слов, срезанных многоточиями («Компл...», «Леч...») в критических действиях.
- [ ] 8. Safe Area Insets: Текст и кнопки не заезжают под Dynamic Island вверху и Home Indicator внизу.
- [ ] 9. Темная тема без слепящих пятен: В Dark Mode все шторки, карточки и бэкдропы используют благородные темные токены без белых «бельм».
- [ ] 10. Тактильная отдача и плавность: Анимации выезда шторки и смены табов плавные ($\le 250\text{ms}$), без дергания макета (CLS = 0).

---

## 🚀 ЧАСТЬ 6: ЗАКЛЮЧЕНИЕ И ДЕЙСТВИЕ МАНДАТА

Настоящий стандарт имеет силу высшего нормативного акта для всех адаптивных и мобильных представлений системы DENTE Dental CRM. Любая попытка внедрить сплюснутый десктопный макет под видом «адаптива» признается критическим браком и подлежит немедленному отклонению и комплексной переработке.
