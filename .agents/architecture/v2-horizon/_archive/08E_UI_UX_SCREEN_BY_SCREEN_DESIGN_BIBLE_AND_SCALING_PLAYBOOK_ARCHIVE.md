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

---

<!-- ARCHIVED_FROM: 08E (DocsSync-Wave37 / Batch370, 2026-12-31, Wave32..2026-12-28) -->

> *Предыдущий срез `2026-12-30` (`DocsSync-Wave32`, `HEAD = 4b672721c6` — `B310+B311`, `B313`, `B317` ✅):*
> - **✅ `4b672721c6` (`B317`, `16` ф., `10/10 mut`, `4/4 ×2`):** **`radiology/` синие Darkroom hex (`#0f151b|#1e2933|#090d11`) `14f/25h → 0/0`** (`--palette-graphite-*`), `DARKROOM_TOKEN_SCOPE` подключён на `6` корней / `8` порталов; `#090d11` вне `radiology/` = `3f/3h` (`DiagnosticDrawerImagingTab.tsx`, `ToothRvgViewport.tsx`, `TopLevelSurfaceRouters.tsx`).
> - **✅ `cc482d558c` (`B313`, `19` ф., `11/11 mut`, `4/4 ×2`):** `4-token` CSS **`70/107 → 55/68`**, `rgba(51,65,85)` **`8/11 → 6/7`** (`sanpin.css` + `sanpinMobileCards.css` → `var(--line)`), dark-контраст `.inventory-confirm-danger` (`payloadInventoryFields.css`) и `bookingRoot.css` `--dbw-*-light`, `4` `ё` в `scheduleCatalogData.ts`.
> - **✅ `eabea4e95e` (`B310+B311`, `19` ф., `11/11+10/10 mut`):** `--warning-strong`/`--rose-surface`/`--rose-ink → 0/0`, `ClinicalTasksTable.css` dark WCAG, `CbctSecondStudyModal.tsx:502` bare `--bad-*`, `SelectedPatientCard.tsx:49`, `DentalLabRegistryPanel` + `DentalLabStudioModal.tsx:205` `clinicTimezone`, `OrthopedicPassport*` без фантомного имени клиники.
> - **🟡 Открыто / WT (`не запушено`):** `var(--info, #3b82f6)` (`2f/2h`: `ChairsideHUDProposals.tsx:192`, `DentalLabOrdersKanbanBoard.tsx:41`), `bookingStreamlined.css:39,53` (raw `rgba(217,119,6,0.3)`/`rgba(185,28,28,0.3)`), `scheduleCatalogData.ts:60,63,65`, `web_stomat_prod = 48f/58h` WT (`B315`). *(Добавить в тихое окно `24-screen 4-State PNG`: `B310`, `B313`, `B317`.)*
>
> **Срез `2026-12-30` (`DocsSync-Wave23`, `HEAD = 1f9a74d5df` — `B211`, `B213`, `B214`, `B221`, `B224` ✅):**
> - **✅ `1824a20daf` (`B211`, `11/11 mut`, `67/67 PASS`):** подключён Privacy Shield CSS (`chairside-ergonomics.css`, `0 !important`, `.dente-money` и мобильный баланс), исправлен `cyber-xray → cyber_xray`.
> - **✅ `3c59e743d5` (`B221`, `8/8 mut`) · `3ad5356a25` (`B214`, `8/8 mut`) · `7e1590c177` (`B224`, `12/12 mut`) · `bf768ff0d6` (`B213`, `11/11 mut`):** `var(--info-bg,)` `0/0` CSS/TSX и `var(--ok-bg,)` `0/0` TSX, **2FP удалён `DicomImportHeader.tsx`**, `0` local-TZ в `imaging/`, `patientTimeline/`, `visit/`, `mobileShiftModal/`.
> - **🟡 Открыто / `WT`:** `HEAD` `warn-bg/bad-bg` TSX `3`/`5`, `--bad-border` (`UrgentScheduleRequestsWidget.tsx:143`), `calm-teal` (`3` CSS ф.), `--mkt-badge-*` (`marketingThemeTokens.css:32-37`); **в `WT` (`B228`/`B231`, НЕ в `HEAD`)**: TSX `warn-bg/bad-bg → 0/0`, `--bad-border → 0`, `calm-teal → 0`, метки `unmatched_imaging`/`duplicate_payment_conflict` в `patientReplyAlerts.ts:109-110`; общий ключ `DENTE_PRIVACY_SHIELD_LOCKED_KEY` (`Alt+H` и PIN-лок).
>
> *Предыдущий срез `2026-12-30` (`DocsSync-Wave22`, `HEAD = 59f8aefa34` — `B189` + `B205` + `B208` + `B196` + `B199` ✅):*
> - **✅ `1764d1b833` (`B189`, `10/10 mut`, `8/8 ×2`):** `FreedSlotsPanel` и `ScheduleClipboardPanel` возвращены в `ScheduleOptionsMenu.tsx` (`[X]`/`Esc`/`AbortController`), A4 print `#0f766e` без `!important`, прод `var(--ok-fg, ...)` = `0/0`.
> - **✅ `6cba656f25` (`B208`, `8/8 mut`, `5/5 ×2`) · `a48df13491` (`B205`, `8/8 mut`, `5/5 ×2`):** семантические CSS-фолбэки `fg/ok` **`58/23 → 19/5 → 0/0`**, `fastPrintPart*` **`3/2 → 0/0`**, `5` `warn-bg/bad-bg` сняты (`24` CSS ф. / `36` хитов осталось).
> - **✅ `908614c0da` (`B196`, `8/8 mut`) · `3f71e01f04` (`B199`, `8/8 mut`):** `DeliveryQueueList.tsx` `line-clamp-2`, сняты многоточия скана/импорта, `12` ф. `visit/` на `effectiveClinicTimezone`.
> - **🟡 Открыто (`B211`):** сломан `@import`/прод-провод `chairside-ergonomics.css` (**Privacy Shield**), несовпадение `.patient-balance-value` ↔ `data-testid="mobile-patient-balance-value"`, опечатка `cyber-xray` (`cabinetThemeOverrides.css:99,102`, `marketingThemeTokens.css:26`), дубль `._ccm-warn` (`clinicalContextBody.css:100`, `visitStatusDotsAndWarnings.css:29`).
>
> *Предыдущий срез `2026-12-30` (`DocsSync-Wave20`, `HEAD = 05c5c04813` — `B174/175/177/178/179/180/182/184/186/187/188/190` ✅):*
> - **✅ `05c5c04813` (`B188`, `9/9 mut`, `81/81 regress`):** `4` остаточных `visit/` → `effectiveClinicTimezone` SSOT, `8` коммерческих брендов сняты в `5` UI-файлах. *В работе `B199`:* `CopilotSettingsGranularPermissions:63`, 2FP `DicomImportHeader`, `3` `"Сканирование..."`, `11` смежных `visit/`.
> - **✅ `d3ecc3352a` (`B190`, `10/10 mut`, `54/54 PASS`) · `a300145a47` (`B187`, `5/5 mut`, `46/46 regress`) · `db5b0e18ae` (`B180`, `9/9 mut`, `6/6 ×2`):** `LeadMobileSheetContactCard.tsx:71` `#25D366 → #15803d / #166534` (`0` прод-хитов), `GlobalToast.tsx` без inline + `.sa-toast*` SSOT (`0 !important`, `11/11` AA), **`0/1136` CSS self-ref**; `CommunicationsConversationsList pCTA 2 → 1`, `quickActionConfig.tsx` семантические токены; `cbctAreaArrowTools.ts` перенос подписей без `...` + bounds clamp, `MedicalRecordStudioModal.tsx:500` → `buildProtocolDiaryEntry`.
> - **✅ `c3a26b9db8` (`B184`, `8/8 mut`, `5/5 ×2`):** CSS `#25d366` **`2 → 0`** (`mobileFeedSheet.css:45` + `oled` AA, `copilotHitlHeader.css:3`), снята самоссылка `mobile-patients-list.css:149`, `-19` семантических фолбэков в `6` CSS, `.sa-toast--success` объединён в `premiumCardSurfaces.css:67-71` (`0 !important`), `batch27`/`batch36` на PostCSS AST.
> - **✅ `f8405ae013` (`B175`, `9/9 mut`, `5/5 ×2`) · `e296cd9f06` (`B174`, `12/12 mut`, `4/4 ×2`) · `6d4e079218` (`B178`, `4/4 ×2`) · `f58e6f3176` (`B177`, `9/9 mut`):** `DayConfirmationsPanel` возвращена в `ScheduleOptionsMenu.tsx:455-466` (`+[X]` и `Escape`); `6` `-fg` сбросов в `06-print-a4.css` + `FinanceToolbarLeft.tsx:73`; `pCTA=1` в `CampaignEditor` + `7` `aria-busy` кнопок; `#0f766e` PWA/Android/`4` ф. `packages/shared`.
> - **🟡 В работе:** **`B189`** (`onToggleFreedSlots`/`onToggleClipboard`, `ScheduleUnifiedToolbar.tsx:141-142`, `useDayConfirmationsState.ts:52`, `06-print-a4.css:992`), **`B191`** (`dicomMultiFrameParser.ts` `762L`), **`B196`** (`DeliveryQueueList:47`, `useDeliveryEnqueueMessage:36`, `DelimitedTileCard:70`, `shiftApiUtils:56,58`), **`B197`** (`cbctMetaNrrdIo.ts` `1050L`), **`B198`** (`chairside-ergonomics.css:69`, `fastPrintPart01..04.css`).
>
> *Предыдущий срез `2026-12-30` (`DocsSync-Wave19`, `HEAD = b35fa0e63c` — `B161/162/164/166/167/168/169/171/172/173`):*
> - **✅ `123985f0c3` (`B172`, `14/14 mut`, `5/5 ×2`) · `b35fa0e63c` (`B169`, `14/15 mut`):** `A2hsPromptModal.tsx:64,130` Light Mode (`pwaModal.css` `88dvh`), `cabinetCareWhatsApp.css` (`1.98:1 → 5.02:1/7.13:1`), `batch61` PostCSS AST, сняты `3` последних non-CSS `#2dd4bf`; `Retry`/сброс XML/`requestSeqRef` в `Billing1CExportModal`.
> - **✅ `aae88d40d7` (`B161`, `14/14 mut`) · `e3f052b40c` (`B162`, `11/11 mut`) · `05adeb624b` (`B168`, `8/8 mut`) · `c295bc0618` (`B171`) · `723b98ba47` (`B164`, `12/12 mut`) · `a44f14a606` (`B166`, `12/12 mut`) · `7ba8ae2a6f` (`B173`, `9/9 mut`) · `da32d733e5` (`B167`, `13/13 mut`):** `ScheduleUnifiedToolbar --primary-fg`, **`22` `ok-fg` TSX** (`HEAD` `apps/web/src` non-test `var(--ok-fg, #059669|#10b981) = 4/4` вне `components/`), `ReceiptPrintPayments print:text-emerald-800`; `7` фантомных названий клиник сняты + Layer-0 `#0f766e` (`clinicBranches`, `whitelabel/contracts`); честный `403` без retry-шторма в `PatientAttachmentsPanel` (`batch88 842→843`) + сняты `8` брендов в `cabinetsCatalog.ts`; `20` тестов → `htmlButtonAssertions.ts`; `9` файлов `visit/` на `effectiveClinicTimezone`; `R`/`T` Darkroom prompt на MPR (`08AA-W5b`); `3` ярлыка Telegram → `formatBotChannelLabel`. *Хвосты:* `06-print-a4.css` (`B174` в работе), `manifest.json:13`/`styles.xml:6` (`B175` в работе), `MedicalRecordStudioModal.tsx:500`/`RadiologyPatientResultsList.tsx:55` (`B180` в работе), коммерческие бренды в `CopilotSettingsModal.tsx:345-350`, `copilotCatalogData.ts:206-207`, `ResultWorkstationSection.tsx:69`, `DicomImport*`, `ImagingStageButtons.tsx:57`, `implantBrandTypes.ts:46-110`.
>
> *Предыдущий срез `2026-12-30` (`DocsSync-Wave17`, `HEAD = origin/main = 567f3a5026`)*
> - **✅ `34695ec9ef` (`B150`, `34` ф., `14/14 mut`, `10/10 ×2`) · `e27b8ce04e` (`B153`, `48` ф., `13/13 mut`, `4/4 ×2`) · `bc2f45ea39` (`B151`, `164` тестов PASS) · `17587c5918` (`B154`, `14/14 mut`) · `ca9c9af08d` (`B155`) · `567f3a5026` (`B156`, `7/7 mut`):** `bg-[var(--primary|teal)] text-white` **`23/30 → 0`** активных TS/TSX код-хитов (`ScheduleUnifiedToolbar.tsx:315` иконка у `B161`), `buttonTokens.ts:32` (`pillActive`), `DiagnosticDrawerNetworkTab.tsx:52`, `buttonMatrix.test.ts:117` (Unicode `…`); `components/**/*.css` `55 → 6` (`--pc-primary` в `cabinetStyles/` у `B165`), `#0d9488 19 → 1` (`chartsTokens.css:12`), fg `3 → 0`, `MobileTabBar.css` `#2dd4bf 3 → 0`, **`-4 !important`** (`160/1999`), A4 `#115e59`; `sessionLifecycle.ts` `2402L → 171L` + `6` модулей; `somaticTextParser.ts` Unicode-кириллица, `EgiszBlankPermissionsWidget` `clinicTimezone`, `10` тестов → `htmlButtonAssertions.ts`, **`DayConfirmationsPanel` осиротел** (`useScheduleModalStates.ts:36`, `useScheduleShortcuts.ts:478` → `ScheduleOptionsMenu.tsx` после `B161`). *Хвосты `Wave17`:* `ocean 4.5018:1` (`MobileTabBar.css`), `bookingFloatingBottomBar.css:31`, `PrescriptionPrintSheet.tsx:79`, `warrantyRemediation.ts:71`, `usePresentationState.ts:70`, ~`30` хрупких `disabled`-проверок из `scan_disabled_fp.mjs`, `W1` sidecar / `W5b` `R`/`T` (`B166`).
> - **✅ `8e9f696c15` (`B148`, `cog 308→19`) · `325211830e` (`B147`, `41/41 ×2`) · `14bcaa18e6` (`B146`, `23/23 ×2`) · `45c158a174` (`B144`, `9/9 mut`):** `copilotUiActionExecutor` `1061L→195L` + `5` модулей; `8` файлов `var(--ok-fg)` (`28` ф. / `45` хитов осталось в `HEAD = 8e9f696c15`); `extractTeethList` comma fix (`"14, 15, 24"`), убран дубль Close в `EgiszAuditLogDrawer` и `_onToggleConfirmations`; `useVisitToothHandlers` toast+Retry+UUIDv7 и `200 OK` до `"Сохранено!"` в `PatientFieldRequirementsSettings`. *Открытые UI-хвосты:* `publicAppointmentActions.ts:52` & `publicGapOfferRoutes.ts:61` (`#0d9488`+`#fff` `3.74:1`), `electron/main.cjs:618`, прямое чтение `timezone` без `activeBranch` (`EndodonticStudioModal.tsx:126`, `OdontogramModule.tsx:70,148`, `ShiftStudioModal.tsx:600,626`, `QuickClinicalInsertBar.tsx:108`), `DoctorShiftDrawer.tsx:107` (`DEFAULT_CLINIC_STAFF`).
> - **✅ `9b038bc201` (`B141`, `14` ф., `+599/-24`, `17/17 mut`, `8/8 ×2`) · `3402fc31aa` (`B136`, `8` ф., `+991/-115`, `10/10 mut`, `4/4 ×2`) · `70482698e3` (`B138`, `83` ф., `+885/-469`, `10/10 mut`, `7/7 ×2`) · `ff527443ee` (`B139`, `60` ф., `+683/-88`, `14/14 mut`, `2× PASS`):** raw `rgba`/teal/indigo/gradient → tokens, фикс ложно-зелёного битого SHA `WizardVerifyStage.tsx:63`, `M9/M10`, **`CSS fg color: var(--teal) = 0`** (`informedConsent.css:20` уже `var(--teal-text)`, `bottomNavTrigger.css:50`); `cbct-clipped-voxel-badge` (`>0` only, `15.7:1`), `Int16Array` 1 alloc, MultiFrame/LOD parity, `cbctRomexisHud` `10 мм`; **`0` прод-затенений `clinicProfileDraft?.timezone`** (`71/74 → 5/5`, `106` импортёров `effectiveClinicTimezone`) + `2` алиаса + `7` `toLocaleDateString` в `patients/` + UTC `consentConfirmedAt`; `54` прод ф. + `BUTTON_CLASSES.primary` (`buttonTokens.ts:15-16`) → `--primary-fg`/`--on-teal` (`ocean 2.14:1`, `emerald 1.92:1`, `cyber_xray 1.41:1`, `#0d9488 3.74:1`). *(В активной очереди `12/12`: `B142`, `B144..B153`, `DocsSync-Wave15`.)*
> - **✅ `598a3b7a06` (`B137`, `21` ф., `8/8 mut`, `51/51 ×2`) · `ac2ca74277` (`B133`, `17` ф., `10/10 mut`) · `22aa05ea11` (`B134`, `17` ф., `9/10 mut`) · `1590511011` (`B135`, `26` ф., `8/8 mut`):** `RadiologyReferralPreviewPane:75` QR (`w-16 h-16 p-2 data-preserve-white`), `"1 142"` → `0` (динамич. `Intl`+`formatPlural`), `ImagingStudyListEmptyState:93`; `DenteButton`/`DenteCheckbox`/`uiPrimitives.css` → `--primary-fg` (`components/ui/ = 0` `text-white`), `DiagnosticsCbctSection` Day-1 без `3 800 ₽`/`Picasso/Ez3D`, `VisitAnamnesisTab` `pCTA 2→1` + динамический счётчик; `EgiszAuditLogDrawer.tsx` без `DEMO_AUDIT_LOGS` (`0` хитов, честный empty state), `PediatricBraveryDiplomaPreview:306`, `PediatricResorptionTimeline:125`, `FamilyWallet*`; `effectiveClinicTimezone.ts` (`24` ф., Zustand v5 SSR). **✅ `B139` (`ff527443ee`):** `bg-[var(--primary)]+text-white` (1-line, `c15675ac3b`) **`66/90 → 29` хитов** (остатки: `23` TS/TSX ф. у `B150`, `40+` `components/**/*.css` у `B153`).
> - **✅ `844665fdae` (`B130`, `37` ф., `9/9 mut`) · `1c6a43eca6` (`B132`, `10` ф., `10/10 mut`):** `84 → 0` `teal-\d+`/bare accent в `7` папках (`settings/schedule/treatment-plans/documents/communications/ui/dsd`, `18` darkroom/print, `0` `bg-primary+text-white`); `batch39`, ICS range, `BookingTelegram1Tap.tsx`, `-4` dead CSS.
> - **✅ `04d667cc2a` (`B124`) · `f52be7b399` (`B129`) · `3ee9104156` (`B128`) · `b87121016c` (`B126`) · `f4616c0bbf` (`B123`) · `db88bc0c28` (`B118`) · `37b45109e2` (`B127`):** `0` non-print `#0f172a` в `styles/`; `0` accent/teal/hex в `11` доменах `B129`, `5` папках `B128`, `6` папках `B118` (`308→0`, `-8 !important`), `visit/` (`104+` ф., `15` CSS), `25` ф. `patients/` (**2FP `git rm DrawerHeader.tsx`**); `radiology/` `135→3` ф., `cbctTunerStyles @layer components`, `0` `#0d9488`, `MobileFilterPopover >=44px`. *(Очередь 4-State PNG дополнить `B118/123/124/126/127/128/129`.)*
> - **✅ `05f63fd76e` (`Batch125`, `12` ф., `+757/-67`, `11/11 mut`, RLS):** честные цены быстрых комплексов Дня 1 в `PricelistStudioModal.tsx` и `usePricelistStudioState.ts` (`0n` + `unresolvedServices`), выровнены `orthoProstheticPresets.ts`/`pricelistCatalogPresets.ts`/`orthoPresets.ts` (`A16.07.048/.047/.003`).
> - **✅ `41fd0eca2f` (`Batch114`, `74` ф., `+995/-218`, `9/9 mut`) + `19cc664a6b` (`Batch122`, `26` ф., `+965/-118`, `12/13 mut`, `45/45 ×2`) + `5c14a5b05f` (`Batch115`, `12` ф., `11/11 mut`):** `0` primary/tints/`teal-*` в `74` booking/topBar/help/wallet/dsd/egisz/emr/endo/gnatho/hygiene/dms (`--dbw-primary-text`, `44px` gnatho mobile); `effectiveTimezone` в `network-hq` (`resolveActiveBranchTimeZone`), ortho darkroom `--palette-graphite-*`, `0` analytics/copilot low tints, сняты Arbat & ellipses, усилены `batch83`/`batch36`; graphite `DoctorCbctSettingsModal.tsx` (`6.5 мм`), `fastPrintPart06 #0f766e`, 2FP снос `DdiSafetyAlertData` и dead CSS (`toothDrawerAnesthesia.css`, `inventoryPackageWriteoff.css`).
> - **✅ `9664fc8c80` (`B106`, `64` ф., `10/10 mut`) + `c9a26f6607` (`B108`, `22` ф., `10/10 mut`) + `b5b8e8634e` (`B103`, `78` ф., `9/9 mut`) + `b9877fc08e` (`B99`, `101` ф., `12/12 mut`) + `2efacfea4a` (`B98`, `108` ф., `9/9 mut`):** `0` accent fg/тинтов/hex в `catalog/payroll/chat/finance` (A4 `#0f766e`), `auth/network-hq/autopilot/medlegal/tg/vk` (`clinicTimezone` + `max-md:min-h-[44px]`), `ui/marketing/treatment-plans/workspace/BeforeAfter` (**`chartsTokens.css` 11 тем+`oled`**, A4 warranty `#0f766e`), `portal/selfCheckin/tgMiniApp/A4` (`--tg-accent-fg` 11 тем+`oled`, `>=44px`, `#0f766e`, `-4` uppercase), `lab/sanpin/recalls` (`-6 !important`).
> - **✅ `65f19ec286` (`B107`, `8` ф., `10/10 mut`) + `3ace3ec242` (`B100`, `15` ф., `9/10+1 rm`) + `b6c923aee8` (`B94`, `20` ф., `10/10 mut`) + `e46d43edec` (`B96`, `42` ф., `9/10 mut`) + `d09fcf79e3` (`B104+105`):** darkroom `--palette-graphite-*` и фикс hover leak (`DoctorCbctPreviewCanvas`), `pickChairMarkerInk` AA на креслах + darkroom slider tokens (`6→0` copy-slop warns), `390px` `copilot-history-trigger` + `0` ortho accent/dark-slate/SVG hex, `0` accent fg/тинтов в `radialMenu`/`VoiceOverlay` + `multiline` `22` карт, `git rm toothDrawerDosageGauge.css` + `escapePriority+2`.
> - **✅ `413804c5ab` (`Batch95`, `81` ф., `9/9 mut`) + `17f0abef24` (`Batch92`, `141` ф., `9/9 mut`):** `0` accent fg/тинтов в `billing/inventory/cashbox/split` (+`quick-writeoff-package` SSOT, `0` dark-only CSS) и `shell/omnibar/leads/comms/diag/imaging` (Leads Empty State и `multiline`).
> - **✅ `65970f5231` (`Batch82`, `82` ф., `8/8 mut`):** `copilot/**` — `0` `primary`/`teal` fg, bg-тинты 11 тем (`--teal-soft`/`--teal-surface`), `-16 !important`, dark-slate/hex → `0`.
> - **✅ `a608a51b95` (`Batch85`, `76` ф., `12/12 mut`):** `documents/**` + `surgery/**` + `DentePatientLocaleQuickSwitcher` — тема `oled`, `-7 !important`, сохранён A4 чёрный-на-белом.
> - **✅ `710aa92bee` (`Batch87`, `148` ф., `10/10 mut`):** `settings-onboarding/**` + `settings/**` — `0` `primary`/`teal` fg/tint, нейтральный бейдж `ClinicSecretVaultInput`, `THEME_OPTIONS` swatches.
> - **✅ `a4e4ff45bf` (`Batch88`, `225` ф., `9/9 mut`):** `patients/**` + `schedule/**` — `0` `primary`/`teal` fg/tint/dark-slate, `-5 !important`, `touch 44px`.
> - **✅ `1c05d90889` (`Batch89`, `14` ф., `9/9 mut`) + `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`) + `e9c5e7ed5c` (`Batch93`, `14` ф., `10/10 mut`):** `multiline` в `QuickServiceBundlesSection`, `OnlineSelfBookingCard`/`AdminTelephonyCard` токены и `ё`, чистка панели консультаций.
> - **Живой замер `apps/web/src` (non-test, `git grep c15675ac3b`):** `text-[var(--primary)] = 35 ф. / 89 хитов` · `text-[var(--teal)] = 2 ф. / 2 хита` · `bg-[var(--primary)]/ = 7 ф. / 7 хитов` · `bg-[var(--teal)]/ = 0/0` · `text-teal-\d+ = 10/19` · `components/ui/ text-white = 0` · `bg-[var(--primary)]+text-white` (1-line) = **`29` хитов** (`buttonTokens.ts:15-16` переведён на `--primary-fg`; `pillActive` `:31-32` использует `--teal`/`--teal-soft`/`--primary-text` с fallback `#0f766e`/`#ccfbf1`) · CSS: `!important = 161/2015` (baseline `1873`), `fg color: var(--primary) = 0`, **`fg color: var(--teal) = 0`**, `max-width: 768px = 158/181` · `clinicProfileDraft?.timezone = 5/5` (`0` прод-затенений; **`106`** импортёров `effectiveClinicTimezone`) · `var(--ok-fg, #059669) = 10` хитов (`8` ф., у `B147`) · `buttonMatrix.test.ts:117` (`"Проверяем PIN..."` в `c15675ac3b`). *Новые хвосты `B136..B141`:* **`B147`** (`8` ф. `var(--ok-fg, #059669)` + `informedConsent.css` 2FP), **`B150`** (`23` TS/TSX ф. `bg-[var(--primary)]+text-white`), **`B153`** (`40+` `components/**/*.css`), **`B152`** (`FamilyWalletTaxSection.tsx:89,452` `effectiveTimezone`, `ClinicalProtocolsCatalogModal.tsx:41` `count: 0` до lazy-load, `dicomProgressiveLod.ts`/`CbctDataPanel.tsx` без `clippedVoxelCount`), `EndodonticStudioModal`/`OdontogramModule`/`ShiftStudioModal`/`QuickClinicalInsertBar` (прямое чтение без `activeBranch`). *Прочие хвосты:* прод-баг `nameFormatters.ts:102`, `ScheduleFilterChips.tsx:52`, `constants.ts:84` (`"MAX (1С)"`), `FamilyMemberRowItem.tsx:78`, `FamilyWalletHistoryRow.tsx:50`, `MobilePatientHistoryTab.tsx:63-64`, `PatientTimelineFilters.tsx:62,91`, `NetworkStatusIndicator.tsx:369`, `ZtlFixationSelector.tsx:125-128`, `PediatricMobileBottomBar`, `desktopErgonomicsArtisan.test.tsx` (`2`), `batch39DarkSlateTokensContrast.test.tsx:296`, `confirmationTicketAndNotice.test.tsx:16`. *(Закрыты и запушены: `B137 598a3b7a06`, `B141 9b038bc201`, `B136 3402fc31aa`, `B138 70482698e3`, `B139 ff527443ee`!)*
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** `analytics/` `90` WCAG (`0/0` non-test).
> - **✅ `5b984f34a8` (`Batch74`, `38` ф., `8/8 mut`):** `17` `cabinetStyles/*.css`, фикс специфичности **`html.dark:not([data-theme="light"])`** + `5` недостающих тем (`AA>=4.5:1`), последние `6` `--primary-rgb` → `0`, `implant`/`surgery` `primary-text`, атомарная `ё` в `9` файлах. *Хвост:* `3` `border-color: var(--pc-primary, #0d9488)` фолбэка (`cabinetConsentsAndHotline.css:63`, `cabinetInvoices.css:88,128`).
> - **✅ `10fb211e0a` (`Batch75`, `25` ф., `10/10 mut`):** `4` Day-1 источника цен визита/одонтограммы → `null`/`«—»`, `requiresManualPricing` → `ChairsideBillingItemRow`, `ChairsidePackageHeader pCTA=1`, `multiline` в `ChairsideExpressGrid`. *Хвост:* `47` строк `h-auto` в `visit/`.
> - **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** 5-шаговый трек `call_center_operator`, монтаж `CbctProblemReportModal` в шапке и мобильном меню, darkroom-токены в Light/`sakura`/`warm_sand`. *Хвосты:* `R`/`T` (`area`/`arrow_label`) без drawing handlers (`CbctMeasurementFlyout.tsx:38,40,55,57`); `MissingPriceAlertHub`/`SplitCatalogPanel`/`clinicalProcedureCatalogService` без явного `orgId`.
> - **✅ `b9db03cc9b` (`Batch78`, `24` ф., `8/8 mut`):** общий `apps/web/src/lib/abortError.ts` в `8` вызывающих (клоны в `useCbctDicomLoader.ts:58`, `agentRouterCore.ts:167`).
>
> **Предыдущий срез `2026-12-30` (`HEAD = d360033497`, `+9` коммитов поверх `b66134a7e3`: `B52/51/54/58/53/61/57/59/48` + `Scout b7434746`):**
> - **✅ `7978ace329` (`Batch61`, `42` ф., `22/22 ×2`, `11/11 mut`) + `abd98dcf65` (`Batch53`, `16` ф., `93 ×2`, `9/9 mut`):** `41` CSS (`-99` slate hex, `-16` rgba, `-13` fg `var(--teal)`, `-5` `#0d9488`, **`-15 !important`**), `cyber_xray` **`1.43:1 → 5.36:1`**; `12` ф. `visit/surgery/` → `text-[var(--primary-text)]` (`0/0`), `--primary-rgb`, `ё`, `createDefaultPassportRecord` без `0/0n`.
> - **✅ `d360033497` (`Batch48`, `31` ф., `9/9 mut`) + `2b66bf51d6` (`Batch57`, `15` ф., `12/12 mut`) + `00a7cb07f6` (`Batch59`, `21` ф., `10/10 mut`) + `351f5b5443` (`Batch58`, `48` ф., `-40` файлов):** мобильный `CopilotStudioHeaderAndTabs` (`>=44px`), `SettingsStaffTab` fail-closed `"unknown"`, `b2bDeadFormsAndFakeCards6G 6/6`, fail-closed комплексы и орто-двойной demo-lock, `backendPresetId`.
> - **✅ `2442fe9bf0` (`Batch52`) + `a6c9b0805d` (`Batch51`) + `259ffabdfa` (`Batch54`):** SQL-матчинг `clinical-bundles/apply`, `clinicTimezone` в телефонии/ЗТЛ/портале/эндо-печати, снос `"Soft Overdraft"` в `endo/`, `surgeryRegistry A16.07.011`.
> - **Очередь 4-State PNG:** `B48`, `B53`, `B57`, `B61` (+ `B40/42/43/46/49/50`).
> - **🎯 Очередь `Batch69` (`Scout b7434746`, топ-10 модулей `text-[var(--primary)]` + dark-slate):** `radiology (>=155)`, `copilot (>=127)`, `settings-onboarding (>=99)`, `documents (>=64 + 79 dark-slate)`, `settings (>=82)`, `patients (>=80)`, `schedule (>=78)`, `analytics (72)`, `visit (>=77)`, `orthodontics (46) / billing (30) / surgery (29)`.
> - **🔍 Техдолг `Scout b7434746`:** `6+` клонов `stripForbiddenAdminSecret` (`jaccard=1.000`), `11` монолитов `cognitive >= 300` (`parseDicomSliceHeader 1329`, `executeCopilotToolSideEffects 1310`), `5` остаточных файлов крафт-пакетов (`hardwareScannerEngine:633`, `ScannerHeader:24`, `PrinterSanpinForm:85,89`, `InventoryOperationsQuickGroup:59,94`, `sanpinCatalogData:133`), проверить `VkChannelPanel.tsx:239` и `clinicalNormPresetsSlice.ts:93`.
>
> **Предыдущий срез `2026-12-30` (`HEAD = 2965c01f0a` — `B35/B39+41/B44/B42/B40/B46/B43/B50/B49/B47`):**
> - **✅ `7c6129ab09` (`Batch49`, `17` ф., `18/18 ×2`, `7/7 mut`) + `2965c01f0a` (`Batch47`, `18` ф., `9/9 mut`):** `MessengerBridgesSettingsCard`/`TelegramChannelPanel`/`TelegramStudioModal` подключены к `/api/bots/configs` и `/api/telegram/bot/verify` (`git rm 9` сирот `BotOnboardingWizard`); `cashboxAccessGuard.ts` (`8n`) + exec RBAC в `financialPnl.ts`.
> - **✅ `bbd8b42efe` (`Batch35`, `35` ф., `73/73 ×2`, `8/8 mut`) + `a432ef77be` (`Batch39+41`, `80` ф.):** `6` Gaussian → `1` SSOT, `26` `botStudio*` + `photoCollage.css` (`0` dark hex, `-6 !important`), `41` dark-slate CSS (`-186`, `-8 !important`) + `43` teal-text CSS (`11`-темный AA + `--palette-teal-300` + `-3 !important`) + `dentalLabWorkflowExport.ts:66` `#115e59`.
> - **✅ `700174535f` (`Batch40`, `144/144 ×2`, `10/10 mut`) + `f74319b59c` (`Batch42`, `78/78`, `10/10 mut`) + `f6bce888b3` (`Batch46`, `46/46+60/60 ×2`, `10/10 mut`) + `f6add7b72f` (`Batch43`, `96/96 ×2`, `10/10 mut`) + `86cb5ea941` (`Batch44`) + `6b78c07c4b` (`Batch50`):** честные цены комплексов Дня 1 + стабильный `QuickBookingDrawer` `key`; `404`-only `onboardingStore` + SSOT RFC 5545 ICS/`clinicTimezone`; `null` vs `0n` в имплантации/хирургии; ортодонтия без `2/30/1/14/24` + `804н` (`A22.07.002`); `«списание в минус»` в API/web/shared + `generateEndoCardPrintHtml.ts:52,56,74` `#115e59`.
> - **🟡 В работе (`in-flight` в worktree, НЕ закоммичены):** `W0b-R4` (`07ffd00a`), `B48`, `B51`, `B52`, `B53` (`visit/surgery` `15` ф. → `text-[var(--primary-text)]`), `B54`, `B55`, `B56`, `B57`, `B58`. **Очередь 4-State PNG:** `B40/B42/B43/B46/B49/B50`.
>
> **Предыдущий срез `2026-12-29 22:15Z` (`HEAD = 0cb698353b` — `Batch34` + `Batch38` + `Batch36` + `Batch24` + `Batch30`):**
> - **✅ `0cb698353b` (`Batch34`):** `34` канонические услуги `@dental/shared` SSOT (`0` дублей ID/кода в `50` пресетах); **`6649db3086` (`Batch30`):** `useSettingsPricesLogic` `404`-only fallback (`0` `503` loop) + org-switch `attemptedOrgKeyRef`; **`6eabe3c947` (`Batch36`):** AA-токены вместо `color: var(--primary*)` (`mobileRadiology.css`, `mobileLabContact.css`; остаток tracked non-test CSS `color: var(--teal)` = `223/357` после `Batch41`); **`8c35109495` (`Batch38`):** `AlignerCaseTracker` + `createDefaultOrthoProtocolState` + `ё` + `FinanceShiftChannelsStrip.tsx:106` `font-sans tabular-nums` + `useMaxSettings.ts:106`; **`f954b0633b` (`Batch24`):** `BurnedInAnnotation` warning (`0px` при `"NO"`, без `disabled`), WA бренд, EGISZ `DRAFT-PREVIEW`, `OneC` test sync. *(Примечание: `Batch33` был уже запушен в `d7f513ded5`, а `B35/39/40/41/42/43/44/46/50` запушены в `bbd8b42efe..6b78c07c4b` — см. верхний срез.)*
>
> **Предыдущий срез `2026-12-29 20:18Z` (`HEAD = c178900ea1` — `Batch20` + `Batch28` + `R4 ACCEPT 9.7/10` + `Batch21..27`):**
> - **✅ `c178900ea1` (`Batch28`, `7` ф., `23/23+39/39 ×2`, `9/9 mut`):** `DesktopResilienceSection.tsx ↔ updatesBridge.ts ↔ before-quit` (`autoInstallOnAppQuit=false`, `Win32 1223`, `re-entrancy`; хвост: дрейф типов `getStartupProgress`).
> - **✅ `d7ee8a825a` (`Batch20`, `9` ф., `6/6 ×2`, `9/9 mut`):** `TreatmentPlanStudioModal.tsx` `scrollIntoView` для `tab-clinical-bundles`, `stripBundleTitlePrefix` / `formatBundleAddedNotice`, `WhatsappChannelPanel.tsx` `"Параметры каналов"`, полный `seriesInstanceUid` без `...` (хвосты: `10` `"Пакет: ..."` в `shared/clinical/bundles/`, `Estelite` в `endoClinicalIntegrationBridge.ts:264`, Day-1 цены `StudioClinicalBundlesTab.tsx:299,324`, `OmnichannelOperatorDeskView.tsx:232` без `key`).
> - **✅ `c5c38617d8` (`R4`, `21` ф., `ACCEPT 9.7/10` | `Текст 9.6/10`):** `tourShortcutTruncated:false`, меню `Ещё` (`pointerdown`/`Escape`/фокус/`aria-haspopup="menu"`), `shiftDotToTextGapPx:6`, `MaxChannelPanel` (`"Команда и права"`/`"Параметры каналов"`, `17/17 ×2`, `3/3 mut`; миноры: `"138  платежей"`, повтор MAX, `Прием→Приём`).
> - **✅ `cd5f0fd617` (`Batch27`, `30` ф.) + `47fc187ccb` (`Batch25`, `9` ф.) + `2ef7c116ca` (`Batch23`, `13` ф.) + `9a109cafae` (`Batch22`, `12` ф.) + `249bfa4752` (`Batch21`, `9` ф.):** `11`-темный WCAG AA (`sanpin`/`datamatrix`), `staffMessengerContainer.css` (`-6 !important`), `roleOnboardingCatalog.ts:358` без `"12"`, `css #1e293b 84/127→76/115`, `botStudioModal.css`/`photoCamera.css`/`PhotoCalibrationDrawer.tsx` (`29` CSS в `telegram/styles/studio/` + `18` строк `photoCollage.css` открыто), `MaterialBomItemRow.tsx` (Vite `HTTP 500` снят!), `21` правка `несъемн→несъёмн` (`53/104` остаётся).
>
> **Предыдущий срез `2026-12-29 19:41Z` (`HEAD = da0bf17d77`):**
> - **✅ Закоммиченные UI/темы/модалки/роли волны (`a9fcaa40e2..da0bf17d77`):** **`da0bf17d77` (`Batch18`, `11` ф.):** `01-tokens.css` `10` WCAG AA alpha падений → `0` в `6` тёмных темах (`emerald`, сохранён `--primary + #fff`), динамические `.length` счётчики ролей (`13/5/8`), `StudioCuratorAssignmentTab` (`ROLE_DISPLAY_NAMES`, `"Сохраняю…"`, `"договорённости"`, cleanup таймера), `SignatureModalFooter`, чистка `checkoutFiscalFeedback.css`/`list-redesign.css`/`cards-chips.css` (`57/57 + 7/7 ×2`, `8/8 mut`); **`bcf2b9c2fb` (`Batch14`, `59` ф.):** `34` CSS + `7` TSX модалки `<=88dvh` (`flex min-h-0/shrink-0`), скрыт фейковый `+7800` (`BookingSlotsErrorFallback.tsx`), `sanitizeTelHref` (`ChairsidePatientQuickBar.tsx:79`), дебренд `leads/`+`recalls/`, полный хеш УКЭП (`8/8 mut`); **`cc96b2a667` (`Batch13`, `16` ф.):** BOM/decimal, дубль «Закрыть», `44px` кнопки дублей, `"АКТИВЕН"`, `"Альвожил"`, TS `sanitizeTelHref` (`9/9 mut`); **`ee29313814` (`Batch19`, `7` ф.):** demo-gate цен `generateWarrantyPassportRecord` + `resolveOptionalKopecks`, `2` `"несъемн"`, дрейф прайса `33` vs `6/7`; **`e5e703532f` (`Batch16`, `10` ф.):** `Raster3dToothLayer` standalone `useId()` (`32` vs `384`), `cephProfileFilters.ts` (`-240L`), `deriveAdaptiveMetalBaselineLevels`; **`a9fcaa40e2` (`Batch15`, `10` ф.):** `CbctCompareWorkspace 994L→446L` (`+5` модулей, `registrationRegion`, `Wits=null`).
> - **🟡 Открытые UI-хвосты после `Batch18`:** `sanpin` `3.37/3.76:1`, `color: var(--primary/--teal-dark)` (`40+/27` ф.), `27+` `#1e293b` fallback (первые `20` в работе `Batch27`), `roleOnboardingCatalog.ts:358` (`"12"`), `usePatientWhatsappSend.ts:36` (`"клиника DENTE"`), `@dente.clinic` в ICS UID (`bookingCalendarExportUtils:34`, `publicBookingCalendarUtils:44`, `patientPortalEngine:167`), `"несъемн"` = `129` строк прод-кода (`apps/{api,web}/src` + `packages/shared/src`).
>
> **Предыдущий срез `2026-12-29` (`HEAD = 733a39daaf`, Batch 9 — `Day-1 UX` ПОЛНОСТЬЮ ПРИНЯТА + `6d9fd84c71`!):**
> - **✅ `Inventory + Schedule` — `r3 ACCEPT 9.5/10 UI, 9.6/10 Copy`** (`9bb5b4c8`, `docs/proofs/day1-ux-wave-r3/`, `22` PNG, `0` non-503 ошибок, `0` xOverflow, `allMd5PairsDistinct: true`).
> - **✅ `Cashbox + PricelistStudio` — `r5 ACCEPT 9.7/10 UI, 9.7/10 Copy`** (`14790989` / **`733a39daaf`**, `docs/proofs/day1-ux-wave-r5/`, `10` PNG, `0` console/page/HTTP/xOverflow ошибок, `coldMobilePricelist: true`, `A16.07.049` `несъёмных`, `Детский комплекс 4 200 ₽`, `Плательщик: Пациент`, `SlidersHorizontal` + fade; после `r4 REJECT 8.6/8.8`).
> - **✅ `6d9fd84c71` (`39` ф., `+2375/-270`):** выделен `TopBarNotices`, `tour pCTA=1`, `dental3d` safe-area, `ClinicInnSearchBlock`, `recalls` safe fetch, `doctorWorkbenchApi` no-4xx-retry, `css_important 1878 → 1873`. **Восстановлены `docs/proofs/`:** `print-locale-kpi-presets` (`9` ф.), `i2-i18n-rtl` (`6` ф.).
> - **Открыто (UI/мобильные хвосты):** `GlobalToast` / `ScheduleMobileFilterChips.tsx` (2FP, `237997da`), `CbctMprGridMobileNav.tsx` (`237997da`), `VisitBillingHeader.tsx:59` (`221a7ee5`).
>
> **Предыдущий срез `2026-12-29` (`HEAD = d40cf95168`, `7` коммитов локально ждут TLS `schannel`/`openssl`; архив `2026-12-27`, `§4` и `§5` → [`_archive/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK_ARCHIVE.md`](./_archive/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK_ARCHIVE.md)):**
> - **В работе на `2026-12-29` (НЕ `✅ DONE`!):** `47c3a68d` (`V11.2 M0..M3 + 92 мм + zero-stretch 1:1`), `d48a7dd5`, `fc9c4595` (`12` PNG на ревью критика), `ClinicMaterialStack UiWiring`, `V11.2 VLM Blind`, `f4c4d118`, `d52d2d98`.
> - **UI-долг из `Scout 843faefb`:** `hidden md/sm:block 75/102` (`[ПРОВЕРЕНО: ЧИСТО]`: `TreatmentPlansTab`, `HygieneStudioModal`, `GnathoTmjStudioModal`, `DoctorPayrollReport`, `OnlineBookingHeader`); `CbctMprGridMobileNav:51-54,76,154`, `CuratorQueueFiltersBar:64` (`pCTA=2`), `DicomServerConfigPanel:39` (fake connected), `DentalLabStudioModal:113-115` (`ROT-037`).
> - **Недавний закрытый срез `2026-12-28` (`HEAD = 98bbb7a64d`, `ACCEPT 9.5/9.5` по 3 UI-волнам):**
> - **✅ `6169b1e4d2` (`patient-more-implants` R3, `56` ф., `+2747/-320`):** **`ACCEPT 9.5/9.5`**, Batch 1 unlayered CSS `14/14`, `68/68` probe, `mono-money 8 → 6`, `52/52 ×2`.
> - **✅ `b5eae6bc4e` (`max769-reschedule` R3, `46` ф., `+1561/-180`):** **`ACCEPT 9.5/9.5`** — Modal Depth=1 (`RescheduleSheet`), `768px` ЗТЛ toolbar + cards (`0` `ZrO2`/`e.max`/trunc), `ROMI` totals помещаются (`811 <= 900`), `131/131 ×2`.
> - **✅ `f306f9d11f` (`dente-money-sans`, `110` ф., `+344/-322`):** `.dente-money` SSOT `font-sans tabular-nums` (`web_font_mono_money_slashed_zero: 206 → 8`, `TOTAL_MONO=0`, `80/80 ×2`).
> - **✅ `449cf420ca` (`#finance` / `#cashbox` / `#loyalty` R4, `82` ф., `+2634/-237`):** **`ACCEPT 9.5/9.5`** — `sans tabular-nums` `0` mono, `0` `54-ФЗ`, свёрнутый `(i)`-баннер (`ContextualScreenHint.tsx`), sync статуса смены, `768px` 2 полосы шапки, `18×18` чекбокс `shrink-0`, sticky CTA на `390×844` (`Оплатить ...`), `47/47 ×2`.
