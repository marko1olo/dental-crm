# Архив 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK

> **Дата архивации:** `2026-12-29` (`HEAD = b1327ea76c`, ветка `main`). Источник: [`08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`](../08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md).
> **Правило сохранности:** все разделы ниже (исторические шапочные срезы `2026-12-27`, Раздел `4` и Раздел `5` Red-Team аудита `2026-12-13..15`) перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать.

<!-- ORIGINAL_HEADER_BANNER_2026_12_28 -->
> **Срез `2026-12-28` (`HEAD = 98bbb7a64d`, `ACCEPT 9.5/9.5` по 3 UI-волнам!):**

---
<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:header-2026-12-27 -->
> **Архивный фрагмент:** исторические срезы шапки `2026-12-27`

> - *Ранее `2026-12-27 (22:15)` (`HEAD = 0bd2ca989b`):* **`24b1838ee0`** (`ui_hardcoded_brand_extended: 26 → 2`, `Wallet` иконка), **`43da1deac0`** (`tablet768-sidebar-topbar` R3 `ACCEPT 9.6/10`), **`3596fc8f44`** (`tablet768-plans-brandbar` R5 `ACCEPT 9.6/10`), **`c80306fcca`** (`settings-chrome-w3` R4 `ACCEPT 9.6/10`), **`05d1bbbbe0`** (`WebVoice + HUD` R4 `ACCEPT 9/10`), **`100d279b85`** (`DemoModeBanner` `< xl` `DenteSelect`). *В работе / хвосты:* **`clinic-pill-shift-i18n` R3 → в работе R4**, `a7fb268e` (`odontogram-dark-32` R3), `ROT-SCHEDULE-BACKGROUND-XRAY`, `max-md:` (`462` ф. / `410` прод мимо `768×1024`).
> *Ранее `19:56` (`HEAD = 08ec1cbe9f`):* ✅ **`mobile390-patients-lab` R2 (`ACCEPT 9.4/9.5`, `33` ф.):** `PatientsView` `390×844`, `0` брендов, `#lab` `1280/1440` подписи **`Ассистент`**/`**Сдать**`.
> **Срез `2026-12-27 (18:48)` (`HEAD = 8f42bbf4e1`):** ✅ `fe90d864a1` (2FP `rm roadmap/**`, живой экран — `TreatmentPlanStudioModal`/`ThreeTierComparisonPanel` + `TreatmentRoadmapPrintSvg`). ✅ `69627f0990` (`VERTICAL_TEXT_CRUSH` поймал `14` строк `w=19px` в `WorkspaceSidebar` на `768×1024`, фикс в `868b4c3b`). *`settings-chrome-w3` (`1cacd669`):* `flash` `229cf1a2` `REVISE 7/10 | Текст 9/10` (досъёмка `ClinicInnSearchBlock` + `BookingAntiSpamCard` + `"Сценарий роли"` + падеж `"2 часа"`). *В работе:* `b5cb57a7` (`390×844` `patients`/`lab`), `6708168e` (`Tablet 768` + `PatientCardModal:318` + `StudioTiersAndStagesTab:766`), `f82b5296` (`WebVoice` + `HUD` TTS/Barge-In).
> **Срез `2026-12-27 (18:27)` (`HEAD = 59459e2c1c`):** ✅ **`laptop-1280-fix` R3 (`a0fde76727`, `ACCEPT 9.6/9.7`, `docs/proofs/laptop-1280-fix/`):** канон `1280×720` ресепшена (`topChromeHeightPx = 132px`, `LabOrdersSegmentedNav` в 1 ряд, `DenteVirtualTable stickyRight`, `PackageCheck` вместо ИИ-`<Sparkles />` у «Сдать», `badgeRightGapPx = 15–17px`, `«Сообщение пациенту»` без `...`, `hidden_money_label_mobile 2→0`). ✅ **`live-materials-accordion` R2 (`e1cdfbbce3`, `ACCEPT 9.6/9.7`, `docs/proofs/live-materials-accordion/`):** шеврон в 1-й строке на `390×844`, `"Цена за ед."`, `· зуб 16`, `"Цена не указана"` / `"Списание в минус разрешено"`, `doctor = 0px`. *В работе:* `390×844` `patients`/`lab` (`b5cb57a7`), `tablet 768×1024` plans/studio + `PatientCardModal:318` + `StudioTiersAndStagesTab:766` (`6708168e`).

---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:207-210 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `207–210`

## РАЗДЕЛ 4. КЛИНИКО-ПРОДУКТОВЫЕ СПЕЦИФИКАЦИИ ЗАКРЫТИЯ ВРАЧЕБНЫХ БОЛЕЙ (ПО АУДИТУ КОДА `2026-12-13`)

> **Статус верификации в живом коде:** закрываются ТОЛЬКО подтверждённо отсутствующие (`MISSING`) или неполные (`PARTIAL`) узлы (см. трассировку в `[ФАЙЛ:СТРОКА]`). Уже готовые узлы (каталог СтАР из 1142 чанков `ClinicalProtocolsCatalogModal.tsx`, согласие на фотопротокол `consentTemplates.ts:603` / `personalDataSheet.ts:41` / `ConsentSheetPage1.tsx:61`, макет Ez3D-i «3D справа внизу» `MprQuadWorkspace.tsx:183-187`, калиброванная линейка `ClinicalRulerOverlay.tsx` + `euclideanMath.ts`, обезличивание DICOM-экспорта `ImagingExportModal.tsx:80` + `exportCanvasDownloadHelper.ts:68-73`) **не дублируются**. Предлагаемые DDL-миграции используют свободный диапазон **`>= 0364`** (после зарезервированной очереди `0344..0363` в `00_MASTER_EXECUTION_ORDER.md`).


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:211-233 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `211–233`

### 4.1. ЭМК и Одноэкранный конструктор приёма от МКБ-10 (Экран 3 / Экран 5, боль `32топ` vs `IDENT`)
- **Живой базис и выявленные дыры:**
  - `Icd10ClinicalSelectorView.tsx` + `useIcd10SelectorState.ts` + `Icd10SelectedPreview.tsx`: ищут МКБ-10, привязывают к `COMMON_FDI_TEETH` (`11–48`), но **не разворачивают** дерево чекбоксов жалоб/статуса/лечения.
  - `EmkDiagnosisAndProtocolSection.tsx` + `VisitEmkTab.tsx` + `EmkDiaryProtocolSection.tsx`: 6 быстрых чипов МКБ-10 (`buildDiagnosisProtocolFromSsot`) лишь дописывают текст при пустом поле; чипы имеют `text-[10px]`, а бейджи `emrTreatmentProtocol.css:18` / `emrDiagnosisAndBlack.css:11` — `11px` (микроскопический шрифт в форме ввода и статусах).
  - `visitsSchema.ts:153`: колонка `visit_diaries.co_signed_by_user_id` есть в БД, но `diarySigningCeremonyRunner.ts:63` и `diaryReattachCeremony.ts:81` записывают в неё того же самого `userId`; в `apps/web/src` `0` совпадений на `coSign / jointDoctor`.
- **UI/UX и Mobile HIG контракт (`0` дев-жаргона, `0` заблокированных CTA):**
  1. **Единый экран «Диагноз → Осмотр → План работы»** (внутри `VisitEmkCanvas.tsx` и `RecordNewDiaryInlineForm.tsx`): выбор МКБ-10 (`K02.1`, `K04.0`, `K04.5`, `K05.3` и др., включая молочные и сверхкомплектные зубы) мгновенно раскрывает 4 синхронные секции с галочками и предустановленной **«Норма»** (0px шума для здоровых параметров):
     - **Жалобы** (чекбоксы-пилюли `min-h-[36px]`, на мобильных `min-h-[44px]`: боль на сладкое/холодное, ночная боль, при накусывании, бессимптомно).
     - **Объективный статус** (`Норма` включена по умолчанию одной плашкой сверху; чекбоксы отклонений: кариозная полость, зондирование, перкуссия, термопроба, подвижность I–III, свищ).
     - **Этапы приёма** (чекбоксы манипуляций по выбранному диагнозу без кодов `804н`/`043/у` в видимых кнопках).
     - **Услуги визита** (связанные позиции прейскуранта из `useDiagnosisPackage.ts`, сразу с итогом `.dente-money` и автопересчётом сметы).
  2. **Читаемость без микроскопа:** жёсткий floor типографики в ЭМК — основной текст полей ввода/чекбоксов/текста протокола `>= 14px` (`text-sm`), вспомогательные бейджи/чипы `>= 12px` (`text-xs`, выжечь `text-[10px]`/`11px` в `EmkDiaryProtocolSection.tsx`, `emrTreatmentProtocol.css`, `emrDiagnosisAndBlack.css`), плюс переключатель масштаба интерфейса карты **`100% | 115% | 130%`** (сохраняется в профиле врача, не ломая сетку на `1440×900` и `390×844`).
  3. **Со-подпись смежного специалиста (`endo 175088`):** в шапке дневника кнопка `Secondary` «Пригласить коллегу на со-подпись» -> выбор врача (терапевт/хирург/ортопед) и фрагмента записи (напр., хирургический этап резекции верхушки при эндодонтии) -> мгновенное уведомление в его ленте приёмов и `BottomSheetSurface` подтверждения на мобильном. Primary CTA «Сохранить и подписать свою часть» **никогда не блокируется** ожиданием коллеги (Мандат `8e`).
- **Техконтракт (PG18 + Zod + Fastify):**
  - `[PROPOSED DDL 0364]`: таблица `visit_diary_cosign_requests` (`id UUID PK`, `organization_id UUID NOT NULL`, `diary_id UUID NOT NULL REFERENCES visit_diaries(id) ON DELETE CASCADE`, `requested_by_user_id UUID NOT NULL`, `target_user_id UUID NOT NULL`, `scope_section TEXT NOT NULL DEFAULT 'full'`, `status TEXT NOT NULL CHECK (status IN ('pending','signed','declined','cancelled'))`, `comment TEXT`, `signed_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`). `FORCE RLS` по `app.current_tenant`.
  - Zod-схема `Icd10ConstructorSchema` в `@dental/shared`: маппинг `icd10Code -> { defaultComplaints[], defaultObjectiveNorm[], objectiveDeviations[], protocolSteps[], linkedPriceCodes[] }` + `DiaryCosignRequestCreateSchema` / `DiaryCosignDecisionSchema`.
  - Маршруты через `defineTenantMutationRoute` (с `Idempotency-Key`) и `defineTenantReadRoute`: `POST /api/emr/diaries/:diaryId/cosign-request`, `POST /api/emr/diaries/:diaryId/cosign-decision` (обновляет `visit_diaries.co_signed_by_user_id` реальным `target_user_id` и фиксирует событие в аудите), `GET /api/emr/cosign-inbox`.
- **Запретные заплатки и 6Г-критерии:**
  - Бан на жёстко зашитые строки внутри React-компонентов в обход `@dental/shared`, бан на блокировку «Подписать» до со-подписи второго врача.
  - 6Г-тест: вызов конструктора для `K04.0` + `K02.1` проверяет генерацию SOAP + привязку услуг в копейках; интеграционный тест со-подписи проверяет, что `co_signed_by_user_id` отличается от `authorId` и фиксируется без потери авторской подписи; визуальный 4-State Proof подтверждает `>= 12px`/`14px` и `0px` горизонтального скролла.

---


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:234-257 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `234–257`

### 4.2. План лечения без обвала конверсии (Экран 7, боль `90% -> 30%`)
- **Живой базис и выявленные дыры:**
  - `TreatmentPlanSheetPage1.tsx` / `Page2.tsx` / `TreatmentPlanStagesTable.tsx`: печатают только формальный договор-смету на 1 экземпляр без галочек `1-2-3`.
  - `StudioTiersAndStagesTab.tsx` / `PatientShowcaseStudio.tsx`: скрывают микро-расходники (`isMicroConsumable`), но не группируют позиции по зубам в сворачиваемые карточки пациента.
  - `invoiceRoutes/handlers/generateInvoiceComplianceGates.ts:65` и `settlementAndBomStage.ts:240-250`: `invoiceRoutes` лишь читают `treatmentPlanItemsNew`, а оплата в кассе обновляет только `treatmentItems` (визит), **не проставляя** выполнение в `treatment_plan_items_new` и статус на одонтограмме `tooth_states`.
  - `MedicalInterventionRefusalForm.tsx`: общий отказ без привязки к отклоненным этапам/зубам тотального плана.
  - `threeTierPlanSynthesizer.ts` / `PatientShowcaseStudio.tsx`: ценовые тарифы клиники (Эконом/Оптимум/Премиум), но нет клинического сценария **«Живой зуб vs Худший вариант (пульпит)»** (`endo 157066`).
- **UI/UX и Mobile HIG контракт:**
  1. **«Лист 1-2-3 для пациента» (2 экземпляра с галочками):** отдельный режим печати/PDF в `TreatmentPlanStudioModal` (кнопка `Secondary` «Лист 1-2-3 (2 экз.)»): компактная 1-страничная дорожная карта по крупным этапам **1. Терапия → 2. Хирургия → 3. Ортопедия**, где напротив каждого пункта стоит печатный чекбокс `[ ]`, понятная суть на человеческом языке, срок, итоговый диапазон и 2 отрывных/дублирующих блока подписей («Экземпляр клиники» / «Экземпляр пациента»).
  2. **Группировка в карточки зуба (`«Кариес 17 зуба»`):** в `PatientShowcaseStudio` и «Листе 1-2-3» строки одного зуба/процедуры (`анестезия`, `коффердам`, `оптрагейт`, `препарирование`, `пломба`, `полировка`) сворачиваются в одну понятную строку **`Зуб 17 — лечение кариеса · 12 400 ₽`** (`.dente-money`), а по клику (аккордеон на ПК / `BottomSheetSurface` на мобильном) или в полной смете врача раскрывается вся детальная разбивка по позициям прейскуранта.
  3. **Двусторонняя автосинхронизация «Счёт выставлен / оплачен → Галочка в плане и зубе»:**
     - План/этап -> Счёт/визит (`useVisitProtocolSync.ts`) сохраняется.
     - Обратное направление: при создании/проведении счёта из визита (`POST /api/invoices/generate-from-plan` или ручной счёт с `planItemId` / `toothNumber + priceId`) и при оплате в кассе (`settlementAndBomStage.ts`) транзакционно ставится `treatment_plan_items_new.status = 'completed'`, пересчитывается `treatment_plan_stages.completion_percentage`, а зуб в `tooth_states` получает соответствующий завершённый статус (напр., `Caries -> Filled`, `Missing -> Crown/Implant`, с сохранением в `clinicalData.conditions[]`, не затирая сопутствующие патологии). В UI плана сразу появляется зелёный бейдж `Оплачено / Выполнено`.
  4. **Избирательный бланк отказа от части плана (`139115`):** в `MedicalInterventionRefusalForm.tsx` появляется опциональный режим «Отказ от отдельных этапов плана»: подтягивает несогласованные/отложенные этапы (`Ортопедия`, `Имплантация зуба 36`) с их конкретными рисками («смещение антагонистов, перегрузка соседних зубов») и 2-экземплярной печатью/подписью на планшете, не блокируя согласие на принятую терапию.
  5. **Ветка «Живой зуб vs Пульпит (диапазон риска)»:** на карточке зуба с глубоким кариесом в `StudioTiersAndStagesTab` и `PatientShowcaseStudio` — тумблер/сравнение **`Если нерв жив (12 400 ₽) / Если потребуется лечение каналов (26 800 ₽)`** с выводом прозрачного диапазона в «Лист 1-2-3» (исключает скандал на кассе при вскрытии полости зуба).
- **Техконтракт (PG18 + Zod + Fastify):**
  - `[PROPOSED DDL 0365]`: расширение `treatment_plan_items_new` колонками `patient_group_key TEXT` (напр., `tooth:17:caries`), `patient_group_title TEXT`, `scenario_branch TEXT NOT NULL DEFAULT 'base' CHECK (scenario_branch IN ('base','optimistic_vital','worst_case_endo'))`, `invoice_id UUID`, `completed_via_invoice_at TIMESTAMPTZ`; таблица `treatment_plan_partial_refusals` (`id`, `organization_id`, `plan_id`, `patient_id`, `declined_stage_ids UUID[]`, `declined_item_ids UUID[]`, `risks_summary_text TEXT`, `signed_at TIMESTAMPTZ`, `document_id UUID`) с `FORCE RLS`.
  - В `settlementAndBomStage.ts` + `invoiceRoutes`: в той же `READ WRITE` транзакции через `ORDER BY id ASC FOR UPDATE` (без повторного `db`) обновлять `treatment_plan_items_new` и `tooth_states` с записью в `tooth_history_timeline` и `onTenantTxCommit` инвалидацией Query-кэша.
- **Запретные заплатки и 6Г-критерии:**
  - Бан на скрытие деталей сметы от врача или перерасчёт копеек через `float` при сворачивании в карточку зуба (`sumKopecks` группы === сумме дочерних строк до копейки).
  - 6Г-тест: создание счёта по зубу `17` -> оплата в кассе -> проверка `treatment_plan_items_new.status === 'completed'`, `completion_percentage === 100`, `tooth_states[17]` обновлён и `sumKopecks(group) === sumKopecks(children)`.

---


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:258-274 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `258–274`

### 4.3. Анти-скандальный пакет приёма (Экран 3 / Экран 5, боль `endo 157063–157065`, `stomat 164416`, `161954`)
- **Живой базис и выявленные дыры:**
  - `PatientMemoPrintModal.tsx` + `PostVisitRecommendationsForm.tsx`: генерируют только текстовую памятку в 1 экземпляре без фото и расписки пациента.
  - `useVisitSpeechRecording.ts`: `MediaRecorder` передаёт поток в STT и не сохраняет верифицируемую аудиозапись согласования плана/оттенка в медкарту.
- **UI/UX и Mobile HIG контракт:**
  1. **«Лист рекомендаций» в 2 экземплярах + 4 фото зуба:** расширение `PatientMemoPrintModal.tsx` (кнопка `Primary` «Печать (2 экз. с фото)»):
     - Автоподхват 4 ключевых слотов из фотопротокола/визита с подписями этапов: **`1. До лечения`**, **`2. После снятия старой пломбы/кариеса`**, **`3. Глубина у нерва`**, **`4. Финал реставрации`** (если каких-то слотов нет — печать не блокируется, пустые рамки скрываются, 0 пустых дыр!).
     - Компактный макет в 2 экземплярах (или 2 копии A4 + подпись пациента «С состоянием зуба до/после и рекомендациями ознакомлен, претензий по цвету и форме не имею»).
  2. **Карточная аудиофиксация согласований / оттенка у зеркала:** компактный виджет в шапке `VisitEmkTab` и `LabPhotoExportDrawer` («Фиксация согласования» `min-h-[44px]` на мобильных): 1 тап -> тихая запись короткого устного подтверждения у зеркала (выбранный оттенок `A2`, согласование границ цены/рисков) -> сохраняется как защищённый вложенный аудиофайл визита/карты с отметкой времени, ФИО врача, тегом (`shade_agreement` | `risk_consent` | `plan_approval`) и встроенным плеером в `RecordDiariesTab` / `PatientTimeline`.
- **Техконтракт (PG18 + Zod + Fastify):**
  - `[PROPOSED DDL 0366]`: таблица `visit_audio_confirmations` (`id UUID PK`, `organization_id UUID NOT NULL`, `patient_id UUID NOT NULL`, `visit_id UUID`, `diary_id UUID`, `consent_topic TEXT NOT NULL CHECK (consent_topic IN ('shade_agreement','risk_consent','plan_approval','other'))`, `tooth_numbers INT[]`, `shade_code TEXT`, `storage_key TEXT NOT NULL`, `duration_ms INT NOT NULL`, `sha256_hex TEXT NOT NULL`, `transcript_summary TEXT`, `recorded_by_user_id UUID NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`) с `FORCE RLS`.
  - Маршруты через `defineStreamRoute` (короткая `runWriteTx` отдельно от загрузки/стриминга чанков по 4MB, `concurrency = 1`, `Idempotency-Key`): `POST /api/visits/:visitId/audio-confirmations`, `GET /api/patients/:patientId/audio-confirmations`, `GET /api/audio-confirmations/:id/stream`. Хранение на диске клиники (152-ФЗ локально) с проверкой SHA-256 целостности.
- **6Г-критерии:**
  - Тест загрузки WebM/Opus -> проверка SHA-256, `FORCE RLS` изоляции другого тенанта (`404/403`) и A4-генератора с 4 фото-слотами vs с 0 фото (graceful fallback без падения).

---


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:275-287 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `275–287`

### 4.4. Клиническая фотогалерея и Обезличенный экспорт фото (Экран 4 / Экран 5, боль `endo 157223`, `152952`)
- **Живой базис и выявленные дыры:**
  - `PhotoSlotRecord` (`photography/presets/types.ts:71-73`) уже содержит поля `toothCode`, `stage?: 'before' | 'in_progress' | 'after' | 'followup'` и `notes?: string`, а `usePhotoProtocolUpload.ts:30` сохраняет `notes`.
  - **Но в UI (`PhotoSlotCard.tsx`, `PhotoCalibrationDrawer.tsx`, `PatientPhotosTab.tsx`) нет ни одного инпута для редактирования `notes`, нет фильтрации галереи по зубу + этапу (`До / В процессе / После`), и `LabPhotoExportDrawer.tsx:43` передаёт `patientName` без 1-тап тумблера «Скрыть ФИО (обезличить)».**
- **UI/UX и Mobile HIG контракт:**
  1. **Заметка прямо на фото (`PhotoCalibrationDrawer` + быстрый поповер в `PhotoSlotCard`):** поле `Комментарий врача к кадру` (напр., *«Трещина дистальной стенки, оттенок A2 по центру»*), отображается тихим значком/подписью под миниатюрой в галерее без наезда на изображение и попадает в экспорт/листы рекомендаций.
  2. **Единая фотогалерея по зубам и этапам в `PatientPhotosTab`:** Segmented-фильтр `[ Все | До | В процессе | После ]` + фильтр по номеру зуба (`11–48`, молочные, сверхкомплектные) + нативный мобильный мультивыбор из камеры/галереи телефона (дополнительно к уже работающему `ChairsidePhotoQrBridgeModal`) через IndexedDB Outbox при слабой связи.
  3. **Обезличивание фото-коллажей в `LabPhotoExportDrawer`:** переключатель `Скрыть ФИО (обезличить)` (включён по умолчанию при отправке в ЗТЛ и мессенджеры, как в `ImagingExportModal.tsx:80`) — вырезает ФИО/дату рождения с графического коллажа PNG/PDF и чистит EXIF/IPTC-теги перед выгрузкой.
- **Техконтракт и 6Г-критерии:**
  - Расширить PATCH-контракт `PATCH /api/patients/:patientId/photos/:photoId` Zod-полями `toothCode`, `stage`, `notes` (`max 1000`); проверить удаление EXIF при экспорте с `anonymize=true` в 6Г-тесте.

---


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:288-310 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `288–310`

### 4.5. Заказ-наряд ЗТЛ, Совместимость имплант-систем и Прочность материала (Экран 8, боль `150248`, `174524`, `177051`, `pm 2125`)
- **Живой базис и выявленные дыры:**
  - `labImplantCatalogOptions.ts:56-142` содержит лишь общие типы (`conical`/`hex`), без привязки к брендам/диаметрам/отвёрткам/сканмаркерам; `DentalLabCreateOrderSection.tsx` не проверяет совместимость.
  - `prosthoMaterialsData.ts:345` описывает `STML 750 МПа, UTML 550 МПа`, но при создании наряда в `DentalLabCreateOrderSection.tsx` и `labOrderValidationSchemas.ts` нет метаданных `flexuralStrengthMpa` / класса циркония (`3Y-TZP` vs `5Y-TZP`) и предупреждений для протяжённых мостов / вертипрепа / бруксизма.
  - **Живой баг ревизий:** `LabExchangeCadRevisionsPanel.tsx:39,270` отправляет `faultParty: "clinic"`, тогда как CHECK-констрейнт БД `lab_order_revisions_fault_party_chk` (`apps/api/src/db/schema/labExchange.ts:235`) допускает `'clinic_doctor'` (и `'lab'`, `'patient'`, `'none'`)! В `LabActionPromptModal.tsx` причины переделки — неструктурированный текст.
- **UI/UX и Mobile HIG контракт (`0` блокировок CTA):**
  1. **Мастер-паспорт имплантата в наряде ЗТЛ + Анти-ошибка совместимости:** при выборе опоры на имплантат в `DentalLabCreateOrderSection.tsx` врач выбирает/подтягивает из 3D-плана систему (`Osstem TS`, `MIS C1/Seven`, `Dentium SuperLine`, `Dentsply Xive`, `Straumann BLX/BL`, `Nobel Active/CC`) и платформу (`Regular / Wide / Narrow`). Система автоматически подставляет и проверяет:
     - **Диаметр ортопедической платформы**, **тип винта/резьбы и отвёртку** (напр., `Hex 1.2 мм` vs `Torx T6` vs `Unigrip`), **код оригинального сканмаркера / Ti-Base**.
     - Если техник/врач пытается указать несовместимую платформу, винт или сканмаркер другой системы — показывается яркий **неблокирующий предупреждающий баннер** (красный/янтарный в зависимости от критичности: «Платформа MIS C1 (конус) несовместима с винтом Osstem Regular (Hex 1.2)! Проверьте сканмаркер и ключ»). Primary CTA «Создать заказ-наряд» остаётся доступным под ответственность врача (с отметкой подтверждения).
  2. **Клинический страж прочности материала (`5Y-TZP` vs `>= 1100 МПа`):**
     - Каждому материалу в `@dental/shared` присваивается `zirconiaClass` (`3Y-TZP` / `4Y-TZP` / `5Y-TZP` / `lithium_disilicate` / `titanium` / `pmma`) и `flexuralStrengthMpa` (`1150–1250`, `900`, `550–750`, `450–500`).
     - При сочетании **`протяжённый мост >= 3 ед.` или `консоль` или `вертипреп` или `бруксизм`** с высокотранслюцентным цирконием **`5Y-TZP` (`< 800 МПа`)** в форме заказа сразу показывается предупреждение с рекомендацией перехода на `3Y-TZP >= 1100 МПа` или многослойный градиент с высокопрочной пришеечной зоной (`>= 1100 МПа`).
  3. **Честный трекинг переделок (Техник vs Врач):**
     - Немедленно исправить несовпадение в `LabExchangeCadRevisionsPanel.tsx:39,270` (`"clinic"` -> `"clinic_doctor"` под `labExchange.ts:235`).
     - В `LabActionPromptModal.tsx` и окне приёмки наряда добавить структурированные теги причины (`lab_ignored_spec` — техник проигнорировал ТЗ/цвет/окклюзию, `lab_fit_defect` — баланс/недолив/скол, `doctor_prep_or_scan` — ошибка оттиска/скана/уступа врача, `patient_change`) с агрегированным отчётом по лабораториям в `DentalLabStudioModal` (% переделок по вине каждой лаборатории).
- **Техконтракт (PG18 + Zod + Fastify):**
  - `@dental/shared/src/lab/implantCompatibilityMatrix.ts`: SSOT-справочник совместимости систем (`brand`, `line`, `platformCode`, `connectionType`, `screwThread`, `driverSpec`, `tiBaseCodes[]`, `scanbodyCodes[]`, `incompatibleWith[]`) + `evaluateLabMaterialRisk(input)` для проверки прочности МПа.
  - `[PROPOSED DDL 0367]`: добавить в `lab_orders` / `lab_order_items` JSONB/колонки `implant_compatibility_snapshot JSONB`, `material_flexural_mpa INT`, `clinical_risk_warnings JSONB`, `warranty_fault_code TEXT CHECK (...)` + обновить индексы в `lab_order_revisions` для аналитики переделок.
- **6Г-критерии:**
  - Unit/Integration тесты на `implantCompatibilityMatrix` (ловит смешение `Osstem TS` с `MIS` винтом / сканмаркером и разрешает совместимые пары), на `evaluateLabMaterialRisk` (предупреждение при `5Y-TZP 600 МПа` + мост 3 единицы / `vertiprep`, тишина при `3Y-TZP 1200 МПа`), и DB-тест создания ревизии с `faultParty: "clinic_doctor"` без падения CHECK-констрейнта `lab_order_revisions_fault_party_chk`.

---


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:311-314 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `311–314`

## 5. 🔴 RED-TEAM АУДИТ ПОТЁМКИНСКИХ ФЕЙКОВ, БИТЫХ АССЕТОВ И UI-ДЕФЕКТОВ (Neon #1 — Разблокированные домены)

> Зафиксированы только факты, подтверждённые прямым чтением кода, проверкой диска `apps/web/public/` и AST-сканером `check:ui-purity` (без стоп-зон пиров). Живая браузерная X-Ray/PNG-сводка дополняется в подразделе 5.5 после прогона `capture-neon-audit.mjs`.


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:315-321 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `315–321`

### 5.1. Потёмкинские картинки, 168-байтные пустышки и несуществующие `/radiology/` & `/models/`
| Дефект / Подмена | Точные координаты (`[ФАЙЛ:СТРОКА]`) | Доказанный факт на диске / в UI | Целевое исправление |
| :--- | :--- | :--- | :--- |
| **168-байтные PNG-пустышки вместо фото VITA** | `apps/web/public/photos/vita_a2_clinical_guide.jpg`, `apps/web/public/photos/vita_a2_shade_reference.jpg`, `components/lab/shades/DentalLabPhotoReference.tsx:89` | Оба `.jpg` весят 168 байт и имеют PNG-заголовок `89504e47` с пустым потоком. Кнопка «Образец» в ЗТЛ подставляет `photos/vita_${selectedShade}_shade_reference.jpg` — 404 для всех оттенков кроме A2 и пустой серый квадрат для A2. | Удалить 168B-пустышки и фальшивую кнопку «Образец» (`DentalLabPhotoReference.tsx`), оставить честную загрузку реального фото пациента / калиброванную шкалу оттенков без бутафории. |
| **Несуществующие `/radiology/sample_*.jpg` и `/models/*.stl`** | `components/radiology/ConsultationPathologyLibrary.ts:154-445`, `radiologyConsultationSplitModules/consultationInitialState.ts:39-142`, `useRadiologyConsultationSplitController.ts:429`, `useRadiologyDiagnosticSyncController.ts:145`, `patients/tabs/radiology/demoPatientStudies.ts:33,63`, `demoPatientStudiesExtra.ts:32,62-63`, `patients/patientHistory/defaultClinicalVisitsPart1.ts:36,41-42`, `defaultClinicalVisitsPart2.ts:35,40,75,80-81`, `lab/ordersView/canonicalDemoLabOrders.ts:21` | Папок `apps/web/public/radiology/` и `apps/web/public/models/` **не существует** на диске (`Get-ChildItem`). Все 12 карточек атласа и фолбэк консультации ссылаются на 404 JPG/STL; `radiology/__tests__/radiologyConsultationSplit.test.ts:89-92` узаконивает фиктивный `/radiology/`. | В проде убрать фолбэк `consultationInitialState.ts` на несуществующие файлы и `"Чухрова Лариса"` (честный Empty State без демо-утечки за пределами `isDemoShowcaseMode()`). Для атласа и демо-пресетов либо загрузить реальные клинические рентгенограммы (с валидным бинарником на диске), либо заменить сломанные `<img>` на честное состояние «Нет загруженного снимка». |
| **Внешние URL `images.unsplash.com` в портале пациента** | `components/portal/presets/demoScansAndDocuments.ts:11,30,49`, `portal/presets/demoBooking.ts:13-101`, `portal/presets/demoProfile.ts:12`, `portal/presets/demoServicesAndUpcoming.ts:78`, `portal/patientCabinet/presets/alexeyAppointments.ts:12,34` | Внешние стоковые URL из Unsplash ломаются в локальной/офлайн сети клиник и отдают посторонние фото вместо локальных ассетов/инициалов. | Убрать внешние CDN URL; для аватаров врачей — локальные инициалы или загруженные клинические фото из БД/файлового хранилища клиники. |


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:322-328 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `322–328`

### 5.2. Мёртвые кнопки, заглушки и прод-утечки демо-данных
| Проблема | `[ФАЙЛ:СТРОКА]` | Суть брака | Исправление |
| :--- | :--- | :--- | :--- |
| **Мёртвый клик по снимку в ленте истории** | `components/patients/patientHistory/TimelineAttachmentsSection.tsx:33` | Подсказка говорит `«нажмите для просмотра»`, но клик лишь вызывает `showToast("Просмотр снимка: ...")` — в то время как соседний `DrawerScansAndMaterialsSection.tsx:19-97` открывает `PlanScanViewerModal` / `IntraoralScan3DViewerModal`. | Подключить реальное открытие `PlanScanViewerModal` (2D) и `IntraoralScan3DViewerModal` (3D STL/PLY/OBJ) прямо при клике в `TimelineAttachmentsSection.tsx`. |
| **Пустой no-op клик на срезе имплантации** | `components/radiology/mpr/workspaces/modules/implant/ImplantWorkspaceViewportLayout.tsx:111` | `<CrossSectionCard ... onClick={() => {}} />` — мёртвый обработчик вместо выбора активного среза / фокуса. | Передать `() => onChangeCrossSectionIdx?.(resolvedCrossIdx)` (или убрать ложную интерактивность). |
| **Прод-фолбэк на `"demo_cbct_patient"` и `"Чухрова Лариса"`** | `components/radiology/CbctStandaloneStudioView.tsx:24,26`, `RadiologyConsultationSplit.tsx:48,143`, `ConsultationBottomDock.tsx:96`, `consultationInitialState.ts:162` | При отсутствии `patientId` открывается демо-режим (`autoLoadDemo ?? true`, `"demo_cbct_patient"`), подставляется `"Д-р Воронов М. К."`, монстр `zIndex: 99999` и нечитаемый `text-slate-300` на светлом `bg-[var(--paper)]`. | Строго изолировать демо-фолбэки за `isDemoShowcaseMode()`, заменить `zIndex: 99999` на шкалу `z-50` (`z-20..z-200`), починить контраст `text-[var(--ink-muted)]` в `ConsultationBottomDock.tsx:96`. |


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:329-340 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `329–340`

### 5.3. Хардкод реквизитов клиники, кодов ФНС/ОГРН и цен с потолка
- **ЕГИСЗ и ФНС вычет (`egisz/`):**
  - `EgiszCertificatesHubModal.tsx:157,210,214`: зашит фейк `{ name: "ООО «ДЕНТЕ КЛИНИК»", inn: "7701987654", ogrn: "1157746000000" }`, подписант `"Главврач Клиники"`, плюс открывается вложенная модалка `TaxDeductionCertificateModal` (Depth=2 матрёшка).
  - `egisz/useEgiszRemdState.ts:118,133`: в XML КНД 1151156 захардкожен `taxInspectionCode: "7701"` и фиктивная дата рождения `"1980-01-01"`.
  - `egisz/journalData/outboxRowMapper.ts:347-348`: в боевой маппер зашиты `"1157746123457"` и `"7701234560"`.
  - `egisz/MedicalRecordExtractDrawer.tsx:17` и `tabs/xmlPreview/XmlTelemetryPassportGrid.tsx:57,59`: прод-фолбэки на `"ООО «ДЕНТЕ КЛИНИК»"` / `"1157746123457"`.
- **Документы, склад, МДЛП, гарантии (`documents/`, `inventory/`, `mdlp/`, `warranty/`):**
  - `documents/hooks/useDocumentStudioSignAndIssue.ts:804` (`taxInspectionCode: "7701"`), `forms/informedConsent/useInformedConsentStore.ts:55` (`"ООО «Стоматологическая клиника ДЕНТЕ»"`).
  - `inventory/auditTab/useWarehouseInventoryState.ts:61`, `useWarehouseAuditState.ts:99`, `acceptanceWaybillPrintDocument.ts:13`, `classBWasteHtmlFormat.ts:21`, `mdlp/MdlpScanningModal.tsx:22`, `warranty/warrantyRemediation.ts:66`: хардкод ИНН `"7701987654"` / `"7701234567"` / `"ООО «ДЕНТЕ КЛИНИК»"` в печатных документах вместо реальных реквизитов из `clinicSettings` или честного прочерка/ошибки настройки.
- **Эстетика и гнатология (`dsd/`, `gnathology/`):**
  - `dsd/Dsd2StudioModal.tsx:259,302` (`21_000_000`, `3_500_000` коп.) и `gnathology/GnathoTmjStudioModal.tsx:216` (`2_800_000` коп.) — цены взяты с потолка вместо привязки к прейскуранту клиники.


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:341-348 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `341–348`

### 5.4. Дев-понты «А не бред ли тут?», тихие `res.ok`-проглатывания и legacy-мосты
- **Копилот Настройки (`copilot/CopilotSettingsModal.tsx:233`, `settings/CopilotSettings*.tsx`):** врачу у кресла открываются 6 тех-вкладок, `"Лимит контекстного окна (Token Budget)"` (`8k/32k/128k`), `"Температура"`, `"Свой ключ (BYOK)"`, `"Матрица возможностей"`, и `"Папка снимков и КЛКТ на ПК (DICOM Dropzone)"` прямо во вкладке голоса/приватности — прямое нарушение Мандата `8zg` («если сходу не понятно — в утиль!»). Упростить до клинических настроек («Роль и стиль ответа», «Голос», «Папка КЛКТ на ПК»).
- **Секрет расписания и legacy-заголовки:** `lib/denteRequestHeaders.ts:91` (`clinical_admin_secret_leak: 1` в `check:ui-purity`) до сих пор экспортирует `denteAdminSecretRequestHeaders` (осталось 2 вызывателя: `hooks/domains/useAuthLogic.ts:188-227` и `utils/AuthOnboardingHelpers.ts:360,373`), а `communications/CommunicationTaskCard.tsx:55` показывает пользователю текст `"введите секрет расписания в настройках"`.
- **Тихий возврат `[]` при сбое HTTP (`8bi`):** `mdlp/mdlpApiClient.ts:136,208` (`if (!res.ok) return [];`), `portal/patientCabinet/presets/alexeyWarranties.ts:83` (`if (!res.ok) return [];`).
- **Legacy `useAppLogicContext()` (~16 разблокированных файлов):** `analytics/CuratorDashboard.tsx:8`, `analytics/LostPatientsPanel.tsx:3`, `EgiszMonitor.tsx:11`, `patients/PatientOverviewTab.tsx:3`, `PatientCommunicationTimelineWidget.tsx:3`, `workspace/recentPatients/useRecentPatients.ts:2`, `communications/campaignPanel/useCampaignPanel.ts:2` и др. — требуют перевода на Zustand + TanStack Query.
- **CSS `!important` (8ak) и `viewer3d.html`:** `analytics/curatorStyles/curatorFiltersAndQueue.css:24-31`, `analytics/executiveStyles/*.css`, `catalog/mappingDiff/priceMappingDiff.css:701-738`; в `apps/web/public/viewer3d.html:245` кнопка `"✕ Закрыть окно"` (дубль/не `[X]`) и фиолетовый `#6366f1` вместо клинического `--primary` `#0d9488`.



---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:349-366 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `349–366`

### 5.5. Живая 4-State браузерная проверка и вердикты `flash`-критиков (`docs/proofs/neon-ui-audit/`)
- **Исправлено и подтверждено (`ACCEPT`):**
  - `070_egisz` (`EgiszCertificatesHubModal.tsx`): перенос CTA в `footer` `ResponsiveModalSurface` (`bottom: 779/831` на `390×844` вместо вылета на `969/1021`), замена двойных рамок кнопок годов/получателя на `<DenteSegmented>`, проброс реальных реквизитов клиники из `useAppStore` (вместо `"ООО «ДЕНТЕ КЛИНИК»"`, `7701987654`, `1157746000000`, `"Главврач Клиники"`). Вердикт `Verified UI Visual Critic` (`6ddf63a8`): **`ACCEPT`** во всех 4 состояниях (`docs/proofs/neon-ui-audit/verified/070_egisz__*.png`). *(Остаточная мелочь для полировки: на `390×844` добавить `pb-[max(12px,env(safe-area-inset-bottom))]` чтобы кнопка не была в 13px от низа и унифицировать разделитель копеек).*
- **Вскрытые системные и визуальные дефекты (`REJECT`, для исправления по карточкам ниже):**
  1. **Залипание модалок при уходе по URL (`modalOrchestratorStore.ts:381-392`):** `syncFromLocation()` проверяет `if (surface)`, поэтому при переходе/кнопке «Назад» на экран без студии (`#warehouse`, `#lab`, `#scanner`, `#/portal/cabinet/:id`) ранее открытая модалка (`#copilot`) не закрывается и перекрывает весь экран (`docs/proofs/neon-ui-audit/008_lab__mobile_dark.png` и др.).
  2. **Пациент и дубли в `053_consents` и `030_patient_card`:**
     - `053_consents` (`DocumentsStudioModal.tsx`): при прямом `?patientId=...` без предзагруженного `dashboard.patients` в шапке светится зелёная плашка `«✓ Пациент не выбран»` (ложная семантика успеха), на А4-превью строки `________` и `[Бланк для ручного заполнения — Пациент: ______]`, аббревиатура `ЕГИСЗ`, а на `390×844` футер вплотную к низу (`8px` до кромки) обрезает нижний элемент скролла.
     - `030_patient_card` (`PatientCardModal.tsx`): в `desktop_light` 2 кнопки `«Ещё»` друг под другом, дубль «Норма» (`[Норма]` + `[Физиологическая норма]` + 3 пилюли `(Норма)`), `«ФИО Пациента *»` вместо Sentence case, безымянная кнопка `«...»` на `390×844`.
  3. **Двойной Empty State и светлый фон на `021_scanner` (`#scanner`):** в `desktop_light` экран снимков открыт в светлой теме вместо Darkroom, одновременно рендерит две одинаковые заглушки «У выбранного пациента нет рентгеновских снимков» слева и справа и дублирует кнопки `Загрузить` / `Захват RVG`; на `390×844` 6 кнопок в нижнем тулбаре уложены впритык к краям.
  4. **3 Empty State и рассинхрон на `011_communications` (`#communications`):** на ПК сразу 3 пустых карточки и пустая дыра в 2-колоночной сетке, а названия вкладок на ПК (`Очередь и рассылки | Чаты и мессенджеры | Автопилот | Уведомления | Интерком`) не совпадают с мобильными (`Диалоги | Задачи | Журнал | Боты | Авто`).
  5. **Перегруз шапок на `013_analytics` и `014_marketing`:**
     - `013_analytics`: 3 этажа шапки (10 элементов в 3-м ряду), неинтерактивный текст `Сгладить`, сломанная 3-я карточка `Средний чек` на `390×844` (`0 ₽` сдвинуто вправо в строку).
     - `014_marketing`: при URL `#marketing` в сайдбаре подсвечена **`Аналитика`** (при наличии отдельного пункта `Маркетинг`), над таблицей каналов нагромождено **5 этажей** фильтров/KPI — рабочая таблица сжата в нижние `<40%` высоты (против требования `>=65%`); в таблице англицизм `ROMI`.
  6. **Копайлот (`049_copilot` / `CopilotStudioHeaderAndTabs.tsx:49,85`):** в видимом UI торчат англицизм `Lab`, таб `Память ИИ`, бейдж `Браузер` (кроме настроек `Token Budget`/`BYOK`/`DICOM Dropzone` в `CopilotSettingsModal`).
  7. **Сплэш/фон с пляжем и каньоном + `desktop_light` зависание (`007_warehouse`, `010_documents`, `081_portal_cabinet`):** неуместные стоковые фото тропического пляжа и каньона на сплэш-экранах и фоне портала пациента; застревание на скелетонах при прямой/быстрой навигации без прогрева.

---


---

<!-- ARCHIVED_FROM: 08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md:367-395 -->
> **Архивный фрагмент:** `08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`, строки `367–395`

### 5.6. Zero-Guessing Карточки для Гидрогенов (`ZG-NEON-01 .. ZG-NEON-08`)

1. **`ZG-NEON-01` (Роутер модалок и Deep Links):**
   - **Файлы:** `apps/web/src/store/modalOrchestratorStore.ts:381-392`, `apps/web/src/router/routeResolver.ts`.
   - **Что сделать:** Добавить флаг `openedFromLocation` в `ModalOrchestratorStore`; при `syncFromLocation()`, если `surface === null` и текущая модалка была открыта из URL (или изменился основной route hash на другой раздел `#warehouse`/`#lab`/`#/portal/...`), сбрасывать `active: null, backStack: []` (НЕ вызывая `clearOrchestratedUrlParams()`, чтобы не затереть новый URL). Покрыть unit-тестом перехода `#copilot -> #warehouse -> #/portal/cabinet/:id`.
2. **`ZG-NEON-02` (Очистка dev-понтов Копайлота и унификация Настроек):**
   - **Файлы:** `apps/web/src/components/copilot/CopilotSettingsModal.tsx:233`, `settings/CopilotSettingsIntelligenceTab.tsx`, `settings/CopilotSettingsModelRouting.tsx`, `settings/CopilotSettingsVoicePrivacyTab.tsx`, `settings/CopilotSettingsCapabilitiesTable.tsx`, `studio/CopilotStudioHeaderAndTabs.tsx:49,85`.
   - **Что сделать:** Убрать из видимого UI врача термины `Token Budget`, `Температура 0.0..0.7`, `Свой ключ (BYOK)`, `DICOM Dropzone`, `Матрица возможностей`, `Браузер`, `Память ИИ` и английский тег `Lab`. Оставить 3 понятных клинических раздела («Стиль и ответы», «Голос и микрофон», «Папка КЛКТ на ПК») на UI Kit 2.0 (закрыть оставшиеся 46 `check:ui-purity` нарушений в `components/copilot/`).
3. **`ZG-NEON-03` (Гидратация пациента и запрет `________` в `053_consents` и `030_patient_card`):**
   - **Файлы:** `apps/web/src/components/documents/DocumentsStudioModal.tsx:153-160`, `hooks/useDocumentsStudioModel.ts`, `components/patients/PatientCardModal.tsx`, `components/patients/patientCardModalModules/`.
   - **Что сделать:** При наличии `directPatientId` без записи в `dashboard.patients` дозагружать пациента через `GET /api/patients/:id` (а при отсутствии пациента менять зелёную иконку `✓ Пациент не выбран` на нейтральную/предупреждающую плашку). В превью А4 заменить `________` на аккуратные поля для ручного заполнения без псевдографики; убрать `ЕГИСЗ` из видимого названия шаблона. В `PatientCardModal` убрать вторую кнопку `«Ещё»` и дубли пилюль `(Норма)`, привести `«ФИО Пациента *»` к Sentence case.
4. **`ZG-NEON-04` (Анти-потёмкинские рендеры и удаление `/radiology/sample_*` & Unsplash):**
   - **Файлы:** `components/radiology/ConsultationPathologyLibrary.ts:154-445`, `radiologyConsultationSplitModules/consultationInitialState.ts:39-162`, `useRadiologyConsultationSplitController.ts:429`, `useRadiologyDiagnosticSyncController.ts:145`, `patients/tabs/radiology/demoPatientStudies*.ts`, `patients/patientHistory/defaultClinicalVisitsPart*.ts`, `lab/ordersView/canonicalDemoLabOrders.ts:21`, `portal/presets/demo*.ts`, `portal/patientCabinet/presets/alexeyAppointments.ts`, `apps/web/src/components/radiology/__tests__/radiologyConsultationSplit.test.ts:89-92`.
   - **Что сделать:** Убрать в проде фолбэк на `"Чухрова Лариса"`, `"Д-р Воронов М. К."` и 404-пути `/radiology/sample_*.jpg` / `/models/mandible_scan_16.stl` (заменив на честный Empty State или встроенные реальные сертифицированные локальные клинические эталоны/SVG-схемы без `https://images.unsplash.com`).
5. **`ZG-NEON-05` (Darkroom и Single Empty State для `021_scanner`):**
   - **Файлы:** `apps/web/src/ScannerView.tsx`, `components/scanner/`, `components/imaging/` (проверить границы стоп-зон после их разблокировки!).
   - **Что сделать:** Принудительный Darkroom на просмотре снимков, объединить 2 дублирующихся Empty State в один с единым Primary CTA, разрядить 6 кнопок нижнего мобильного тулбара до `>=44×44px` с прокруткой/группировкой без слипания.
6. **`ZG-NEON-06` (Синхронизация табов ПК ↔ Мобайл в `011_communications`):**
   - **Файлы:** `apps/web/src/CommunicationsView.tsx`, `components/communications/`.
   - **Что сделать:** Привести названия вкладок на ПК и `390×844` к единому словарю, заменить 3 разрозненных пустых блока на 1 цельный Empty State с Primary CTA «Подключить канал связи», выровнять высоту колонок без дыр.
7. **`ZG-NEON-07` (Де-клаттер `>=65%` для `013_analytics` и `014_marketing`):**
   - **Файлы:** `apps/web/src/pages/analyticsDashboard/AnalyticsDashboardView.tsx`, `apps/web/src/MarketingView.tsx`, `components/analytics/CuratorDashboard.tsx`, `components/analytics/curatorStyles/*.css`, `executiveStyles/*.css`.
   - **Что сделать:** При `#marketing` подсвечивать в сайдбаре именно `Маркетинг`; сократить 5 этажей фильтров в `014_marketing` и 3 этажа в `013_analytics` до `<=2` компактных полос сверху, освободив `>=65%` экрана под таблицу/график; починить верстку карточки `Средний чек` на `390×844`; заменить `ROMI` на «Окупаемость рекламы», сделать `Сгладить` явным переключателем, вычистить `!important` из CSS.
8. **`ZG-NEON-08` (Вычистка фейковых цен, тихих `res.ok` и `useAppLogicContext` в разблокированных модулях):**
   - **Файлы:** `components/dsd/Dsd2StudioModal.tsx:173,259,302`, `components/gnathology/GnathoTmjStudioModal.tsx:152,216`, `components/prescriptions/prescriptionApiClient.ts:79`, `components/portal/patientCabinet/presets/alexeyWarranties.ts:83`, `components/egisz/journalData/outboxRowMapper.ts:347-348`, `components/egisz/MedicalRecordExtractDrawer.tsx:17`, `components/inventory/*` (хардкод ИНН `7701987654`), `components/analytics/CuratorDashboard.tsx:8` (+15 потребителей `useAppLogicContext`), `apps/web/public/viewer3d.html:245`.
   - **Что сделать:** Убрать зашитые суммы (`21_000_000`, `3_500_000`, `2_800_000` коп.) — подтягивать из прайса клиники; убрать тихие `if (!res.ok) return []` в `prescriptionApiClient.ts` и `alexeyWarranties.ts`; убрать фолбэк на фейковые ИНН/ОГРН (`7701234560`, `1157746123457`) из прод-мапперов и печатных форм; заменить фиолетовый `#6366f1` и `"✕ Закрыть окно"` в `viewer3d.html` на `--primary` и `[X]`; убрать тропический пляж/каньон со сплэш-экрана и фона портала пациента.

---


---
