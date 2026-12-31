# Архив 1:1 — `DOCUMENTS_LIFECYCLE.md`

> Парный архив к [`DOCUMENTS_LIFECYCLE.md`](../DOCUMENTS_LIFECYCLE.md). Перенесено без потерь (`missingNonEmptyLines = 0`). В рутинной работе НЕ читать.

---

## 📦 Архивный блок (Batch 3, `2026-12-29`) — перенос 1:1 из `.agents/DOCUMENTS_LIFECYCLE.md`

<!-- archived-range: L164-L479 -->
## 📸 7. Red Team Инквизиция и 4-State Visual Proof

1. Тотальная ликвидация блокировок кнопок (Мандат 8e):
   * Все кнопки в `apps/web/src/components/documents/` очищены от искусственного атрибута `disabled={...}` (включая печать, экспорт, подписание, сохранение, отправку SMS).
   * Защита от дублирующих нажатий реализована через неблокирующий debounced клик, атрибут `aria-busy` и тактильный индикатор `Loader2`.
2. Консолидация канонических SSOT и зачистка дубликатов (Мандаты 8s, 8bd):
   * Физически удалены (`git rm`) мертвые дубликаты и сироты: `DocumentsStandaloneLauncher.tsx` (77 строк), `LauncherDocumentsContractsSection.tsx` (101 строка), несмонтированный компонент `PatientContractsSection.tsx` и папка `patientContracts/` (содержавшие птичий язык «ПП РФ № 736»).
   * Канонические эталоны (SSOT): `ConsentStudioModal.tsx`, `DocumentsStudioModal.tsx`, `DirectDocumentsLauncher.tsx`, `FnsTaxCertificateModal.tsx`, `DocumentsView.tsx`.
   * Ликвидирован захардкоженный `0 ₽` по Коду 2 в шаблоне `documentsCatalogData.ts`: суммы Кода 1 и Кода 2 рассчитываются динамически из реальных услуг пациента на основе канонического классификатора `@dental/shared/resolveTaxDeductionCategoryShared`.
   * Искоренен советский канцелярит и птичий язык (Мандат 8x, Мандат 8ap): шифр «КНД 1151156» заменен на человеческий клинический язык «Справка для налогового вычета (13% НДФЛ)» и «Справка об оплате медицинских услуг» в `EgiszCertificatesHubModal.tsx`, `CabinetTaxSheet.tsx`, `TreatmentPlanTab.tsx`, `TaxDeductionHeader.tsx`, `TaxDeduction13Banner.tsx`.
3. Машинное покрытие тестами:
   * Все 22 тестовых файла в `apps/web/src/components/documents/__tests__/` (199 тестов) и бэкенд-тесты `ndflTaxService.test.ts` завершаются с Exit Code 0 (0 сбоев).
   * Машинные гейты: `npm run check:encoding`, `npm run check:stub-overrides`, `npm run check:fetch-response`, `npm run check:dynamic-imports` — Exit Code 0.
4. 4-State Visual Proof (Live App Capture):
   * Все 4 состояния сняты на живом Vite-сервере и лично отсмотрены через `read_file` по 8 осям контроля:
     - `docs/proofs/documents/01_documents_studio_pc_light_1440x900.png` (143 KB) — десктоп светлая тема, нулевой клиппинг, ровно 1 Primary CTA.
     - `docs/proofs/documents/02_documents_studio_pc_dark_1440x900.png` (133 KB) — десктоп тёмная тема, 100% токены `var(--paper)`, WCAG AAA контраст.
     - `docs/proofs/documents/03_documents_studio_mobile_light_390x844.png` (168 KB) — iPhone светлая тема, нативный Bottom Sheet Apple HIG с drag handle 36×5px и тач-зоной $\ge 44$px.
     - `docs/proofs/documents/04_documents_studio_mobile_dark_390x844.png` (143 KB) — iPhone тёмная тема, 0px горизонтального скролла.
5. Хирургическая зачистка дефектов ЭМК и клинических протоколов (DEF-EMR-01...08, Мандат 8x, Мандат 8bd):
   * Физически удалены через `git rm` 7 несмонтированных файлов-дубликатов в `apps/web/src/components/emr/record/` (`RecordModalHeader.tsx`, `RecordModalBody.tsx`, `RecordNavTabs.tsx`, `RecordCompletenessBar.tsx`, `RecordMoreMenu.tsx`, `useMedicalRecordModal.ts`, `recordModalTypes.ts`).
   * DEF-EMR-01: AI-инструмент генерации протокола SOAP канонизирован как `generate_clinical_protocol_entry` (`generateClinicalProtocolEntryTool` / `generateClinicalProtocolTool`) в `calculatorRegistry.ts`, `clinicalProtocolTool.ts`, `systemPromptBuilder.ts`, `swarmRoles.ts`, `toolDispatcher.ts`.
   * DEF-EMR-02: В `packages/shared/src/documents/renderers/examinationRenderers.ts` ликвидирован синтетический мок зуба 1.6 при пустом массиве дневников. Обеспечен честный пустой стейт без галлюцинаций.
   * DEF-EMR-03: `FastClinicalPrintEngine.tsx` очищен от фиктивных хардкод-данных (UUID, фейковые диагнозы) и канцелярита (`form043u` -> `medical_card`).
   * DEF-EMR-04: В компонентах таймлайна пациента (`PatientHistoryTab.tsx`, `usePatientHistory.ts`) внедрен чистый клинический интерфейс `onExtractRecord` / `handleExtractRecord`.
   * DEF-EMR-05: В `usePatientDocumentsLogic.ts` и `VisitActionFooter.tsx` стейт `"form043u"` переведен на канонический `"medical_card"`.
   * DEF-EMR-06: Экспортные генераторы приведены к чистым именам `generateMedicalRecordXmlCda`, `generateMedicalRecordJsonExport`, `generateMedicalRecordPlainText` в `apps/web/src/components/emr/export/`.
   * DEF-EMR-07: Добавлены чистые клинические алиасы `clinicalServiceProtocols`, `synthesizeProtocolFromClinicalService`, `enrichDiaryFromClinicalServices` в `packages/shared/src/emr/`.
   * DEF-EMR-08: Канонический SSOT генератора бланка зафиксирован в `apps/web/src/components/emr/record/html/recordHtmlGenerator.ts` с заголовком «Медицинская карта приёма № ...».
   * 4-State Visual Proof (Live App EMR/SOAP):
     - `docs/proofs/emr/01_visit_soap_emk_pc_light_1440x900.png` (188.2 KB) — десктоп светлая тема, вкладка «Дневник приёма», 0px клиппинга, чистый клинический язык.
     - `docs/proofs/emr/02_visit_soap_emk_pc_dark_1440x900.png` (200.9 KB) — десктоп тёмная тема, 100% тёмные токены, WCAG AAA контраст.
     - `docs/proofs/emr/03_visit_soap_emk_mobile_light_390x844.png` (201.2 KB) — iPhone 390×844 светлая тема, Natural Thumb Zone, навигационный бар Apple HIG.
     - `docs/proofs/emr/04_visit_soap_emk_mobile_dark_390x844.png` (198.7 KB) — iPhone 390×844 тёмная тема, 0px горизонтального скролла.

---

6. Red Team Инквизиция Домена 3: Документооборот, ИДС, Договоры и Налоговые справки (Мандаты 8e, 8n, 8x, 8am, 8bd):
   * **Разблокировка 0 ₽ бланков договоров (`financialGuards.ts:232`):** Проверка `if (payload.estimatedTotalRub === 0) return null;` перенесена ДО проверки обязательности ФИО заказчика. Бланк с нулевой суммой пропускается сервером для ручного заполнения пациентом в регистратуре без 409/403 ошибок.
   * Искоренение советских шифров и нормативных актов из UI (Мандат 8x):
     - В `deepClinicalTypes.ts`: заменено `"Стандарт Минздрава 1051н"` на `"Информированное согласие на лечение"`.
     - В `chairsideConsentEngine.ts`: заменено `"ЛИЧНОЕ СОГЛАСИЕ В ПРИСУТСТВИИ ПАЦИЕНТА В КРЕСЛЕ (ст. 20 323-ФЗ, Приказ МЗ РФ № 1051н)"` на `"ЛИЧНОЕ СОГЛАСИЕ ПАЦИЕНТА У КРЕСЛА"`.
     - В `documentsCatalogData.ts`: заменено `"СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ ДЛЯ НАЛОГОВЫХ ОРГАНОВ РФ (ФОРМА ПО КНД 1151156)"` на `"СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ ДЛЯ НАЛОГОВОГО ВЫЧЕТА (13% НДФЛ)"`.
   * Унификация геометрии кнопок по Мандату 8am и Apple HIG:
     - В `PaidContractRequiredFieldsPanel.tsx`: удален инлайн `style={{ minHeight: "44px" }}`, класс заменен на `min-h-[44px] sm:min-h-[36px] h-11 sm:h-9 rounded-xl`.
     - В `CatalogExpressBar.tsx`, `CatalogToolbarActions.tsx`, `CatalogCard.tsx`: кнопки приведены к стандарту `min-h-[44px] sm:min-h-[36px] h-11 sm:h-9 rounded-xl` с единым Primary CTA.
   * **Физический снос мертвых файлов (`git rm`):**
     - `apps/web/src/components/documents/FnsTaxCertificateModal.tsx` (рудиментарный сиротский реэкспорт).
     - `apps/web/src/components/documents/surgicalOperationProtocolPrintEngine.ts` (1-строчный сиротский реэкспорт).
     - `apps/web/src/components/documents/DocumentQuickRoleScenarios.tsx` (сирота над `roleScenarios`).
   * 4-State Visual Proof (Live App Домен 3):
     - `docs/proofs/documents/01_documents_catalog_pc_light_1440x900.png` (139.6 KB) — ПК светлая тема, каталог пакетов, чистый клинический язык, 0px клиппинга.
     - `docs/proofs/documents/02_documents_tax_deduction_pc_dark_1440x900.png` (143.6 KB) — ПК тёмная тема, справка для налогового вычета (13% НДФЛ), 100% тёмные токены.
     - `docs/proofs/documents/03_documents_intake_mobile_light_390x844.png` (164.1 KB) — iPhone 390×844 светлая тема, Bottom Sheet Apple HIG, тач-таргеты $\ge 44$px.
     - `docs/proofs/documents/04_documents_intake_mobile_dark_390x844.png` (141.1 KB) — iPhone 390×844 тёмная тема, 0px горизонтального скролла.


7. Хирургическое устранение дефектов документооборота и согласий (DEF-DOC-01...05, Мандаты 8e, 8n, 8am, 8ap):
   * **DEF-DOC-01 (`DirectConsentLauncher.tsx`):** Мокап пациента («Иванов Иван Иванович») изолирован строго под `isDemoShowcaseMode()`. В стандартном боевом режиме поля остаются чистыми либо гидрируются из активного контекста URL и CustomEvent `dente:open-consent` / `dente:open-consents`.
   * **DEF-DOC-02 (`ConsentStudioModal.tsx`):** При пакетном подписании (`handleBatchSign` и `handlePaperConfirm`) в тело POST-запросов к `/api/patients/:patientId/consents` передается точный `consentType: docId`. В бэкенде `effectiveKind` фиксирует реальный тип (терапия, эндодонтия, хирургия, имплантация, анестезия и др.), исключая взаимное перезатирание статусов согласий под generic-пакетом.
   * **DEF-DOC-03 (`taxCertificateEngine.ts`):** Функция `buildTaxCertificateDocumentData` теперь принимает и разделяет `code01Kopecks` и `code02Kopecks`, динамически вычисляя суммы обычного и дорогостоящего лечения (имплантация, остеопластика по ПП РФ № 458), ликвидировав захардкоженный ноль по Коду 2.
   * **DEF-DOC-04 (`useCanvasSigner.ts`, `consentCatalogData.ts`):** Внедрена валидация формата подписи `renderSignatureElementHtml`. Строки формата `data:image/` или Base64 рендерятся в тег `<img src="..." alt="Подпись" />`, а `<svg` — как векторный SVG, полностью ликвидировав вывод буквенного мусора вместо подписи.
   * **DEF-DOC-05 (`DocumentsStudioModal.tsx`, `ConsentSignersRow.tsx`):** Сигнатура `showToast` расширена до `(message: string, type?: "success" | "error" | "info") => void` с семантической дифференциацией цветов тостов (успех — изумрудный, ошибка — розовый, инфо — бирюзовый).
   * 4-State Visual Proof (Live App Capture):
     - `docs/proofs/documents/01_consent_studio_pc_light_1440x900.png` (95 KB) — ПК светлая тема, 0px клиппинга, ровно 1 Primary CTA.
     - `docs/proofs/documents/02_consent_studio_pc_dark_1440x900.png` (96 KB) — ПК тёмная тема, 100% тёмные токены, WCAG AAA контраст.
     - `docs/proofs/documents/03_consent_studio_mobile_light_390x844.png` (121 KB) — iPhone 390×844 светлая тема, Bottom Sheet Apple HIG, Natural Thumb Zone.
     - `docs/proofs/documents/04_consent_studio_mobile_dark_390x844.png` (122 KB) — iPhone 390×844 тёмная тема, 0px горизонтального скролла.
     - `docs/proofs/documents/01_documents_studio_pc_light_1440x900.png` (140 KB) — ПК светлая тема студии документов, бланк А4.
     - `docs/proofs/documents/02_documents_studio_pc_dark_1440x900.png` (132 KB) — ПК тёмная тема студии документов.
     - `docs/proofs/documents/03_documents_studio_mobile_light_390x844.png` (164 KB) — iPhone 390×844 светлая тема студии документов.
     - `docs/proofs/documents/04_documents_studio_mobile_dark_390x844.png` (141 KB) — iPhone 390×844 тёмная тема студии документов.

---

8. Хирургическая ликвидация дефектов документооборота и зачистка сирот (DEF-DOC-06...11, Мандаты 8bd, 8be, 8bf, 8ap):
   * **DEF-DOC-06 (`DocumentsView.tsx`):** Загрязнение советскими номерами приказов `dental_medical_card_043u` устранено в пользу канонического `DENTAL_MEDICAL_CARD_KIND` (`"dental_medical_card"`).
   * **DEF-DOC-07 (`DocumentsView.tsx`, `documentsView/types.ts`):** `Record<string, any>` заменен на строго типизированный интерфейс `DocumentsViewProps` (Мандат 8be).
   * **DEF-DOC-08 (`useDigitalSignature.ts`):** Ликвидирован захардкоженный пустой SHA-256 хеш (`e3b0c442...`). Реализовано честное вычисление дайджеста содержимого документа через `crypto.subtle`.
   * **DEF-DOC-09 (`useDigitalSignature.ts`):** Искоренен фиктивный ID пациента `"patient"`. Внедрен строгий guard-check `if (!patientId) ...` с уведомлением через `GlobalToast`.
   * **DEF-DOC-10 (`FastClinicalPrintEngine.tsx`):** Ликвидирована россыпь кастов `any`. Внедрены доменные типизированные структуры: `ClinicSummary`, `PrintServiceItem[]`, `ToothNumber[]`, `ClinicalDiagnosis[]`, `PlanStageSummary[]`, `FiscalDataSummary`.
   * **DEF-DOC-11 (`apps/api/src/db/schema/documents.ts`):** Токсичный заголовок `(STOMX REVERSE)` и поле `stomxId` канонизированы в нейтральный `externalTemplateId` с сохранением обратной совместимости по Мандату 8ap.
   * **Физический снос 11 файлов/каталогов (`git rm`):** `partisanMedicalInsertTemplate.tsx`, `partisanInsert/` (6 файлов), сиротский реэкспорт `components/documents/OrthodonticVisitProtocolWidget.tsx`, скрипты генерации `generate_contract_pp736_docx.py`, `generate_act_acceptance_docx.py`, `generate_egisz_refusal_docx.py`, `generate_official_ids_docx.py`, `inspect_docx.cjs`, `probe_docs_nav.cjs`, `_probe_docs.mjs`, `lab_docs_commit_msg.txt`.
   * 4-State Visual Proof (Live App Каталог Документов):
     - `docs/proofs/documents/01_documents_catalog_pc_light_1440x900.png` (133 KB) — ПК светлая тема, 1 Primary CTA «✓ Распечатать пакет приёма и подписать», 0px клиппинга.
     - `docs/proofs/documents/02_documents_catalog_pc_dark_1440x900.png` (137 KB) — ПК тёмная тема, 100% тёмные токены `var(--paper)`, WCAG AAA контраст.
     - `docs/proofs/documents/03_documents_catalog_mobile_light_390x844.png` (153 KB) — iPhone 390×844 светлая тема, Apple HIG Bottom Sheet с drag handle, тач-таргеты $\ge 44$px.
     - `docs/proofs/documents/04_documents_catalog_mobile_dark_390x844.png` (147 KB) — iPhone 390×844 тёмная тема, 0px горизонтального скролла.

---

9. Хирургическая ликвидация легаси-редактора визитов и консолидация SSOT ЭМК (DEF-EMR-01...04, Мандаты 8bd, 8be, 8bf, 8e, 8am):
   * **DEF-EMR-01 (Физический снос устаревшего `VisitSoapEditor`):** Удален устаревший компонент `apps/web/src/components/visit/VisitSoapEditor.tsx` и весь каталог `apps/web/src/components/visit/soapEditor/` (39 файлов) через `git rm`. Единым каноническим инлайн-редактором дневников визита в ЭМК утвержден `RecordNewDiaryInlineForm.tsx` в связке с `RecordDiariesTab.tsx`.
   * DEF-EMR-02 (1-кликовый шлюз ЭМК в карточке пациента): В тулбар шапки `PatientCardModal.tsx` добавлена нативная кнопка быстрого перехода `[ЭМК]` (`data-testid="btn-patient-open-emr-studio"`), открывающая `MedicalRecordStudioModal` с полной гидратацией данных пациента.
   * DEF-EMR-03 (Зачистка госпитального балласта в схеме БД): Из `visitsSchema.ts` удалены нестоматологические рудименты ЛОР/стационара (`custom_examination_form_catalogs` с `FORM_043U` и `non_dental_examination_forms`). Оформлена миграция `0237_purge_hospital_examination_catalogs.sql`, `check:migration-drift` подтверждает 100% паритет.
   * DEF-EMR-04 (4-State Visual Proof): Сняты и верифицированы реальные скриншоты на живом приложении:
     - `docs/proofs/emr/01_patient_card_emr_button_pc_light_1440x900.png` (85.9 KB) — ПК светлая тема карточки пациента с кнопкой [ЭМК]
     - `docs/proofs/emr/02_patient_card_emr_button_pc_dark_1440x900.png` (86.4 KB) — ПК тёмная тема карточки пациента с кнопкой [ЭМК]
     - `docs/proofs/emr/03_emr_studio_inline_diaries_pc_dark_1440x900.png` (96.7 KB) — ПК тёмная тема студии ЭМК с инлайн-формой SOAP
     - `docs/proofs/emr/04_emr_studio_inline_diaries_pc_light_1440x900.png` (95.1 KB) — ПК светлая тема студии ЭМК с инлайн-формой SOAP
     - `docs/proofs/emr/05_emr_studio_mobile_light_390x844.png` (136.2 KB) — iPhone 390×844 светлая тема студии ЭМК (Apple HIG)
     - `docs/proofs/emr/06_emr_studio_mobile_dark_390x844.png` (138.2 KB) — iPhone 390×844 тёмная тема студии ЭМК (Apple HIG)

---

10. Хирургическая ликвидация дефектов картотеки пациентов, справок ФНС, семейного баланса и реколлов (DEF-PAT-01...05, Мандаты 8bd, 8be, 8bf, 8ap, 8am):
   * DEF-PAT-01 (Честные справки ФНС КНД 1151156 без синтетического хардкода): В `TaxDeductionRegistryView.tsx` полностью ликвидированы захардкоженные фиктивные даты (`"1985-05-15"`, `"1990-08-20"`) и чеки (`"109823"`, `"389210921"`). Внедрен асинхронный резолвер `resolveParamsForItem(item)` с реальной загрузкой из API (`/api/documents/${item.id}`) и четким предупреждением врача при отсутствии подтвержденных оплат. В `taxRegistryPresets.ts` демо-данные синхронизированы с реалистичными структурами платежей.
   * DEF-PAT-02 (Суверенный бренд DENTE в тегах пациентов): Создан канонический файл `packages/shared/src/patients/dentePatientTagsCatalog.ts` с типом `DentePatientTagPreset` и `DENTE_PATIENT_TAG_PRESETS`. Рудимент `stomxPatientTagsCatalog.ts` с токсичным брендом удален с диска (`git rm`).
   * DEF-PAT-03 (Единый SSOT семейного баланса): Ликвидирован устаревший компонент-дубль `PatientFamilyCard.tsx` и весь каталог `apps/web/src/components/patients/patientFamilyModules/` (9 файлов). Отображение семейных связей и лимитов в `PatientGeneralInfoTab.tsx` и `PatientOverviewTab.tsx` консолидировано вокруг канонического `PatientFamilyAndInsuranceWidget.tsx` и `FamilyWalletModal.tsx`.
   * DEF-PAT-04 (Физический снос 10 файлов-сирот реколлов): Удалены неиспользуемые компоненты: `DirectRecallsLauncher.tsx`, `PatientRecallsDropdownMenu.tsx`, `PatientRecallsFastPresets.tsx`, `PatientRecallsStatusChips.tsx`, `PatientRecallsTableActions.tsx`, `PatientRecallsTableRow.tsx`, `PatientRecallsTableView.tsx`, `PatientRecallsToolbar.tsx`, `PatientRecallsViewToggle.tsx`, `RecallStudioModal.tsx`.
   * DEF-PAT-05 (Канонический Stacking Context и Zero-Clipping): Модалка карточки пациента `PatientCardModal.tsx` переведена на `z-[10050]`, а дочерние окна (`FamilyWalletModal`, `TaxDeductionCertificateModal`, `PediatricBraveryDiplomaModal`, `DmsStudioModal`, `ClinicalPhotoProtocolModal`, `MedicalRecordStudioModal`) — на `z-[10060]`. Это полностью устранило наслоение плавающей кнопки Копайлота (`z-index: 9998`) на кнопку «Сохранить» в мобильном интерфейсе (Zero-Clipping).
   * 4-State Visual Proof (Live App Карточка Пациента):
     - `docs/proofs/patients/01_patient_card_modal_pc_light_1440x900.png` (88.0 KB) — ПК светлая тема карточки пациента, 1 Primary CTA «Сохранить» (`var(--teal)`), представители семьи с бейджами согласий.
     - `docs/proofs/patients/02_patient_card_modal_pc_dark_1440x900.png` (88.3 KB) — ПК тёмная тема, 100% тёмные токены `var(--paper-strong)`, WCAG AAA контраст.
     - `docs/proofs/patients/03_patient_card_mobile_light_390x844.png` (116.9 KB) — iPhone 390×844 светлая тема (Apple HIG Bottom Sheet), кнопка «Сохранить» без обрезаний.
     - `docs/proofs/patients/04_patient_card_mobile_dark_390x844.png` (118.9 KB) — iPhone 390×844 тёмная тема, 0px горизонтального скролла.

11. Хирургическая ликвидация сирот студии согласий, потёмкинских стабов и восстановление автономии врача (DEF-DOC-12...15, Мандаты 8bd, 8be, 8bf, 8e, 8x, 8ap):
    * DEF-DOC-12 (Физический снос сирот студии согласий): Удалены 406 строк мертвого несмонтированного кода в `apps/web/src/components/consents/studio/` (`ConsentBatchSignActions.tsx`, `ConsentDocumentViewer.tsx`, `ConsentSignaturePad.tsx`) через `git rm`. Каноническая работа с соглашениями и документами ведется через `DocumentsStudioModal.tsx`, `documents/studio/` и `ConsentSignersRow.tsx`.
    * **DEF-DOC-13 (Ликвидация Потёмкинского стаба и дубликатов `consentSsotEngine.ts`):** Фиктивная функция `detectConsentScopeMismatch(params: any): any` и дублированный словарь `STATUTORY_CONSENT_KEY_LABELS` заменены на канонический реэкспорт строго типизированной реализации из `consentSummaryHelper.ts` (`detectConsentScopeMismatch`, `ConsentScopeMismatchParams`, `ConsentScopeMismatchResult`).
    * DEF-DOC-14 (Восстановление Автономии врача по Мандату 8e): В `DocumentsA4PrintPreview.tsx` снят блокирующий атрибут `disabled={Boolean(documentCreateSavingKind)}` с Primary CTA кнопки «Сохранить бланк». Сохранен индикатор `aria-busy` и внедрен неблокирующий guard clause в обработчик `onCreateDocument`.
    * DEF-DOC-15 (Искоренение советского канцелярита и номеров приказов по Мандатам 8x и 8ap): В печатных бланках `anesthesiaSheet.ts` и `consentSheet.ts` сырые ссылки на приказ 1051н заменены на благородный клинический текст «Информированное добровольное согласие» и «Информированное согласие». В `consentSummaryHelper.ts` бюрократические ссылки заменены на «По клиническим показаниям».
    * 4-State Visual Proof (Live App Студия документов и ИДС):
      - `docs/proofs/documents/01_documents_studio_pc_light_1440x900.png` (146 KB) — ПК светлая тема, 1 Primary CTA «Распечатать пакет приёма и подписать», 0px клиппинга, чистый клинический язык.
      - `docs/proofs/documents/02_documents_studio_pc_dark_1440x900.png` (137 KB) — ПК тёмная тема, 100% тёмные токены `var(--paper)`, WCAG AAA контраст.
      - `docs/proofs/documents/03_documents_studio_mobile_light_390x844.png` (55 KB) — iPhone 390×844 светлая тема, Bottom Sheet Apple HIG, тач-таргеты >= 44x44px.
      - `docs/proofs/documents/04_documents_studio_mobile_dark_390x844.png` (47 KB) — iPhone 390×844 тёмная тема, 0px горизонтального скролла.

---

12. Red Team Инквизиция ЭМК, протоколов SOAP и дневников врача (DEF-EMR-01...03, Мандаты 8e, 8n, 8x, 8ap, 8bd):
    * **DEF-EMR-01 (`cbctReportHtmlTemplate.ts:267`):** Устранен хардкод «043/у», заменен на нейтральное клиническое наименование «Медицинская карта».
    * **DEF-EMR-02 (`useMedicalRecordSave.ts`):** Внедрен канонический идентификатор черновика `RECORD_DIARY_DRAFT` (с обратной совместимостью через алиас).
    * **DEF-EMR-03 (`MedicalRecordStudioModal.tsx:246, 290`):** Устаревшие `data-legacy-testid="btn-print-043-card"` и `"badge-043-draft-status"` переведены на семантические `btn-print-medical-record` и `badge-emr-draft-status`.
    * **Физический снос 7 файлов мертвых дубликатов (`git rm`):**
      - `apps/web/src/components/emr/protocolGenerator/EmrProtocolSoapPanels.tsx`
      - `apps/web/src/components/emr/protocolGenerator/soapPanels/EmrProtocolSoapCards.tsx`
      - `apps/web/src/components/emr/protocolGenerator/soapPanels/EmrProtocolComplianceAudit.tsx`
      - `apps/web/src/components/visit/emk/EmkSomaticCard.tsx`
      - `apps/web/src/components/emr/protocolGenerator/emrProtocolEngine.ts`
      - `apps/web/src/components/emr/protocolGenerator/protocolGeneratorPresets.ts`
      - `apps/web/src/components/emr/protocolGenerator/index.ts`
      Каталог `apps/web/src/components/emr/protocolGenerator` полностью ликвидирован. Единый канонический SSOT клинических протоколов зафиксирован в `@dental/shared/src/emr` (`packages/shared/src/emr/emrProtocolPresets.ts`).
    * 4-State Visual Proof (Live App ЭМК Студия):
      - `docs/proofs/emr/01_emr_studio_pc_light_1440x900.png` (112.6 KB) — ПК светлая тема студии ЭМК, печать А4 с водяным знаком «ЧЕРНОВИК», 1 Primary CTA «✓ Сохранить и подписать карту приёма» (#0d9488), 0px клиппинга.
      - `docs/proofs/emr/02_emr_studio_pc_dark_1440x900.png` (84.7 KB) — ПК тёмная тема студии ЭМК, вкладка «Паспортная часть», 100% тёмные токены, WCAG AAA.
      - `docs/proofs/emr/03_emr_studio_mobile_light_390x844.png` (51.5 KB) — iPhone 390×844 светлая тема (Apple HIG Bottom Sheet), тактильный Drag Handle, тач-таргеты >= 44x44px.
      - `docs/proofs/emr/04_emr_studio_mobile_dark_390x844.png` (59.0 KB) — iPhone 390×844 тёмная тема, вкладка «Жалобы и Анамнез», 0px горизонтального скролла.

---

13. Red Team Фиксер: Тотальная депаразитизация канцелярита «043/у», сленга «1 клик» и Multi-Tooth SOAP Proofs (DEFECT-EMR-01..06, Мандаты 8e, 8n, 8x, 8zg, 8bd):
    * **[DEFECT-EMR-01] (`apps/api/src/routes/dayConfirmations.ts:678`):** Сленг «Подтвердить в 1 клик:» заменен на естественный русский язык пациента «Подтвердить запись:».
    * **[DEFECT-EMR-02] (`apps/api/src/routes/surgery/index.ts:335`):** Убран мусорный хвост «, 1 клик» из складской проводки списания карпул анестетика.
    * **[DEFECT-EMR-03] (`apps/web/src/components/common/ClinicalErrorBoundary.tsx:24`):** Канцелярский заголовок `workspaceName = "Приём 043/у"` заменен на профессиональный медицинский термин `workspaceName = "Медицинская карта приёма"`.
    * **[DEFECT-EMR-04] (`apps/web/src/lib/protocols/patientMemosAndPhoto.ts:143, 237, 247, 261`):** Зачищен канцелярит «Форма 043/у» -> «ВЕДОМОСТЬ ФОТОПРОТОКОЛА ПРИЁМА:», «медицинской карты» и убран сленг «в 1 клик» из генератора печатных памяток.
    * **[DEFECT-EMR-05] (`apps/web/src/services/audit/staffActionAuditService.ts:62, 80`):** Заменено «Открытие амбулаторной карты 043/у» на «Открытие медицинской карты пациента» в сервисе телеметрии и аудита действий персонала.
    * **[DEFECT-EMR-06] (`apps/web/src/services/hardware/hardwarePresets.ts:18, 399, 401`):** Зачищен бюрократический код «Формы 043/у» -> «медицинской карты», бейдж аппаратного пресета фотопротокола переведен в «Медкарта».
    * **Ликвидация мертвых дампов Stomt (`apps/web/src/components/emr/templates/dump/`):** Подтверждена 100% ликвидация 6 устаревших файлов-дампов без следа в репозитории.
    * Анатомическая целостность протоколов (@dental/shared): Протоколы терапии и спец-отделений `emrProtocolCatalogTherapy.ts` и `emrProtocolCatalogSpecialty.ts` соединены с `emrProtocolPresets.ts` (29/29 shared unit-тестов PASS).
    * 4-State Visual Proof (Live App EMR Clinical Protocols & SOAP):
      - `docs/proofs/emr/01_emr_soap_pc_light_1440x900.png` (93.9 KB) — ПК светлая тема: 448 шаблонов СтАР, FDI чипы зубов, чистый медицинский язык «Медицинская карта приёма № ЭМК-2026-043», 1 Primary CTA noble teal «Сохранить и подписать карту приёма», 0px клиппинга.
      - `docs/proofs/emr/02_emr_soap_pc_dark_1440x900.png` (96.1 KB) — ПК тёмная тема: глубокие сланцевые токены, WCAG AAA контраст, 0px белых пятен.
      - `docs/proofs/emr/03_emr_soap_mobile_light_390x844.png` (171.4 KB) — iPhone 390×844 светлая тема: тактильный Drag Handle, скругление 24px, Natural Thumb Zone нижняя плашка с Primary CTA «Подписать карту» >= 44x44px.
      - `docs/proofs/emr/04_emr_soap_mobile_dark_390x844.png` (171.4 KB) — iPhone 390×844 тёмная тема: 100% тёмные токены, идеальная типографика без наездов.
      - `docs/proofs/emr/05_emr_wheeler_odontogram_pc_light_1440x900.png` (207.3 KB) — Wheeler 2.5D анатомическая одонтограмма, MODBL изоляция поверхностей, быстрый ввод формулы.
      - `docs/proofs/emr/06_emr_wheeler_odontogram_pc_dark_1440x900.png` (264.1 KB) — Wheeler 2.5D одонтограмма в тёмной теме.
    * Тестовое покрытие и компилятор:
      - 29/29 тестов PASS в `packages/shared` (`emrProtocolEngine.test.ts`, `therapyProtocolEngine.test.ts`).
      - 46/46 тестов PASS в `apps/web` (`emrDiaryAutonomy.test.ts`, `diaryDraftResilience.test.ts`, `redTeamVisitDiaryAutonomyAndSingleCta.test.tsx`).
      - 17/17 тестов PASS в `apps/api` (`diaryMultiToothPersistence.test.ts`, `diaryRefusalText.test.ts`, `diarySigningCeremony.test.ts`).
      - `tsc --noEmit` Exit Code 0 во всех затронутых целевых файлах.

---

14. Red Team Фиксер: Декомпозиция DocumentsStudioModal, ликвидация всех ошибок компилятора в Документах и ЕГИСЗ (Мандаты 8b, 8e, 8n, 8am, 8be, 8bm, 8bd):
    * Декомпозиция DocumentsStudioModal (< 550 строк): Физически смонтированы и зафиксированы модули `types.ts`, `hooks/index.ts`, `hooks/useDocumentStudioSignAndIssue.ts`, `hooks/useTaxDeduction.ts`, `studio/DocumentsA4Preview.tsx`, `studio/generateA4PrintHtml.ts`, `lib/queryClient.ts`.
    * **[TS4104 Fix] (`apps/web/src/components/egisz/cdaR2/fnsTaxTypes.ts:42` & `EgiszCertificatesHubModal.tsx`):** Массив платежей `payments` типизирован как `readonly payments: readonly FnsTaxPaymentItem[];`, интерфейсы приведены к `exactOptionalPropertyTypes: true`.
    * **[TS7053 / TS7006 / TS7030 Fix] (`components/documents/`):** Безопасный доступ к `sourceStatus` без невалидных кастов в `documentFilterAutonomy.ts`, `DocumentTemplatesCatalog.tsx`, `DocumentRegistryRow.tsx`; типизация параметров в `XrayReferralFields.tsx`; явный возврат `undefined` в `MobileDocumentPreviewSheet.tsx`; строгая индексация реквизитов в `a4ClinicPatientDefaults.ts`.
    * **[exactOptionalPropertyTypes Fix] (`primaryIntakeModal/`):** Пропсы `existingDocuments`, `onCreateDocument`, `onOpenDocument`, `onSelectDocumentKind` объявлены с `?: T | undefined;` в `types.ts`, `usePrimaryIntakeModalState.ts`, `PrimaryIntakeDocumentActions.tsx`, `PrimaryIntakeDocumentItem.tsx`.
    * **[fflate Module Fix] (`apps/web/src/types/modules.d.ts`):** В декларацию `fflate` добавлена строгая сигнатура `zipSync(data: Record<string, Uint8Array>, opts?: unknown): Uint8Array;`.
    * **[Test Fixtures Parity]:** Фикстура `mockPatient` дополнена копеечным балансом `balanceKopecks: 0n` по Мандату 8bm, фикстура `facts` дополнена полями схемы `documentAuditFactsSchema`, устранен невалидный `paper_handwritten` в пользу `paper_signed`.
    * Машинные гейты (Machine Gates):
      - `npx tsc -p apps/web/tsconfig.json --noEmit 2>&1 | Select-String "components/documents|components/egisz"`: **СТРОГО 0 ОШИБОК**.
      - Тесты `canonicalDocumentsModalsAndSections.test.tsx`, `documentLegalAuditFactsModal.test.tsx`, `documentLegalIssueModal.test.tsx` завершаются с Exit Code 0 (PASS).
    * 4-State Visual Proof (Live App Documents Studio):
      - `docs/proofs/documents/01_documents_studio_pc_light_1440x900.png` (146.7 KB) — ПК светлая тема: 0px клиппинга, лист А4, ровно 1 Primary CTA noble teal.
      - `docs/proofs/documents/02_documents_studio_pc_dark_1440x900.png` (136.3 KB) — ПК тёмная тема: 100% тёмные токены `var(--paper)`, WCAG AAA контраст.
      - `docs/proofs/documents/03_documents_studio_mobile_light_390x844.png` (178.8 KB) — iPhone 390×844 светлая тема: Apple HIG Bottom Sheet, drag handle 36×5px, тач-таргеты >= 44x44px.
      - `docs/proofs/documents/04_documents_studio_mobile_dark_390x844.png` (236.3 KB) — iPhone 390×844 тёмная тема: 0px горизонтального скролла, Natural Thumb Zone CTA.

---

15. Red Team Фиксер-Хирург Домена 13: Ликвидация системных дефектов документооборота, ACID-транзакции и защита копеек (DEF-DOC13-01...06, Мандаты 8e, 8n, 8am, 8bm, 8bo, 8zp, 8zr):
    * DEF-DOC13-01 (Точный расчет копеек в справке 13% НДФЛ — Мандат 8bm):
      В `apps/web/src/components/documents/taxCertificateEngine.ts:611-623` ликвидирован целочисленный срез копеек через BigInt-деление `/ 100n` (отбрасывавший дробные суммы, например, 50 копеек). Внедрен точный перевод: `Number(code01KopecksBi) / 100`, `Number(code02KopecksBi) / 100`, `Number(totalKopecksBi) / 100`, `Number(eligibleCode01KopecksBi) / 100`, `Number(estimatedRefund13KopecksBi) / 100`. Копеечная точность покрыта тестом `redTeamDomain13TaxAndButtonsProof.test.ts` (PASS).
    * DEF-DOC13-02 (Ликвидация float reduce и строгого неравенства в финансовых гвардах сервера — Мандат 8bm):
      В `apps/api/src/documents/documentGuards/financialGuards.ts:356-445` функция `paidAmountRubForDocument` переведена со сложения чисел с плавающей точкой `.reduce((total, p) => total + p.amountRub, 0)` на точное целочисленное сложение копеек `sumPaymentsRub` через `sumKopecks` и `parseKopecks` из `@dental/shared`. В строках 131-155 строгие проверки `payloadTotalRub !== facts.plannedAmountRub` заменены на сравнение в копейках `!moneyRubEquals(parseKopecks(payloadTotalRub), facts.plannedAmountRub)`, что исключило отказ в выдаче документов из-за погрешностей IEEE-754.
    * DEF-DOC13-03 (Неделимость ACID: объединение цепочек мутаций в транзакции — Мандат 8bo):
      - `apps/api/src/routes/documents/issue.ts:245-316`: выдача документа (`issueGeneratedDocumentInDb`), погашение возвратов (`settleRefundedPaymentsForPatient`) и синхронизация согласия (`syncDocumentToPatientConsent`) объединены в единую атомарную транзакцию `await db.transaction(async (tx) => { ... })`.
      - `apps/api/src/routes/documents/void.ts:131-160`: аннулирование документа (`voidGeneratedDocumentInDb`) и возврат платежей в кассу (`settleRefundedPaymentsForPatient`) объединены в транзакцию `tx`.
      - `apps/api/src/routes/documents/signature.ts:290-376`: сохранение подписи документа, вставка в `documentSignatures` и обновление `patientConsents` объединены в неделимую транзакцию `tx`.
      - `apps/api/src/db/documentQuery.ts`: функции `issueGeneratedDocumentInDb` и `voidGeneratedDocumentInDb` принимают опциональный `tx` в `options`.
      - `apps/api/src/db/billing/refundSettlements.ts`: `applyPaymentRefundSettlementsInDb` принимает `tx`.
      - `apps/api/src/routes/consents/queries.ts`: `syncDocumentToPatientConsent` принимает `tx`.
    * DEF-DOC13-04 (Защита от дублей и сквозная идемпотентность — Мандат 8zp):
      В `apps/api/src/plugins/idempotencyPlugin.ts:77` добавлен канонический маршрут `/^\/api\/documents(?:\/[^/]+\/(?:issue|void|signature|sign-ukep))?$/` в `enforceForPaths`. В `apps/web/src/components/documents/hooks/useDocumentStudioSignAndIssue.ts:254-455` клиент передает обязательный заголовок `Idempotency-Key` (UUID) при создании и выдаче документов и согласий.
    * DEF-DOC13-05 (Матрица кнопок и токены Мандата 8am):
      - `DocumentIssueModalFooter.tsx`: кнопки стандартизированы под Desktop Standard `h-9 px-3.5 rounded-lg text-sm font-medium`, Mobile `min-h-[44px] h-11 px-4 rounded-xl`, Primary CTA `bg-[var(--primary)] text-white`.
      - `DocumentVoidModalFooter.tsx`: удалены инлайновые `minHeight: 44px`, кнопка аннулирования оформлена как семантический Destructive (`border border-[var(--danger)] text-[var(--danger)] hover:bg-[var(--danger-soft)]`).
      - `DocumentAuditModalFooter.tsx`: устранена микро-кнопка, внедрены токены `min-h-[44px] sm:min-h-[36px] h-11 sm:h-9 px-3.5` и Primary CTA `bg-[var(--primary)]`.
      - `DocumentUkepSignButton.tsx`: устранена задержка высот, хардкодные цвета заменены на семантические токены `var(--danger)`, `var(--ink-muted)`, Primary CTA `bg-[var(--primary)] text-white`.
    * DEF-DOC13-06 (Сохранение дробных клинических доз — Мандат 8e):
      В `apps/api/src/db/documentQuery.ts:667` ликвидирован `Math.round`: `quantity: Number(item.quantity) || 1`. Дробные дозы (1.5 карпулы артикаина или 0.5 челюсти) больше не округляются до целых.
    * Машинные гейты (Machine Gates):
      - `node --import tsx --test apps/api/src/documents/*.test.ts`: 78/78 тестов PASS (Exit Code 0).
      - `node --import tsx --test apps/api/src/documents/redTeamDomain13FixerProof.test.ts`: 4/4 теста PASS (Exit Code 0).
      - `npx vitest run apps/web/src/components/documents/__tests__/redTeamDomain13TaxAndButtonsProof.test.ts`: 1/1 тест PASS (Exit Code 0).
      - `npx vitest run apps/web/src/components/documents/__tests__/`: 33/33 теста PASS (Exit Code 0).
      - `npx tsc -p apps/api/tsconfig.json --noEmit` и `npx tsc -p apps/web/tsconfig.json --noEmit`: 0 ошибок компилятора.
      - `npm run check:encoding` и `npm run check:buttons`: Exit Code 0.

---

16. Red Team Фиксер-Хирург: Ликвидация системных язв ЭМК, целостность SHA-256 протокола и суверенитет автономии врача (DEF-DOC14-01...06, Мандаты 8e, 8v, 8x, 8be, 8bd):
    * DEF-DOC14-01 (Целостность SHA-256 хеша дневника приёма — Мандаты 8e, 8v):
      В `apps/api/src/services/clinical/signingModules/diaryHashCalculator.ts` в вычисление детерминированного SHA-256 хеша включена секция жалоб (`complaint`, 'S' в SOAP). Из хеша исключен санитарно-технический штрихкод инструментального лотка (`instrumentTrayBarcode`), так как СанПиН-лотки относятся к фоновому циклу автоклавирования, а не к неизменному тексту медицинского протокола приёма. При изменении жалоб хеш гарантированно обновляется.
    * DEF-DOC14-02 (Ликвидация блокировки исправления дневников по статусу автоклава — Мандаты 8e, 8v):
      В `apps/api/src/routes/diary/revisions/diaryReviseTransaction.ts` и `diaryReviseHandler.ts` ликвидировано блокирующее исключение `InvalidTrayBarcode`. Брак цикла стерилизации лотка в автоклаве — это фоновая отчетность медсестры в журнале СанПиН, которая не должна блокировать врачу у кресла внесение исправлений в протокол приёма («Исправленному верить»).
    * DEF-DOC14-03 (Чистый клинический стандарт рецептов без канцелярита и фейковых дат — Мандат 8x):
      В `apps/api/src/routes/prescriptions/prescriptionCreateService.ts` и `prescriptionCreateHandler.ts` префикс номера карты пациента заменен с архаичного `043/у-` на канонический `ЭМК-${patient.id.slice(0, 8).toUpperCase()}`. Ликвидирован синтетический фолбек даты рождения `"1990-01-01"`. При отсутствии даты рождения сервер возвращает структурированную ошибку 422 `PatientBirthDateRequired`.
    * DEF-DOC14-04 (Дедупликация лекарственных аллергий в личном кабинете):
      В `apps/api/src/routes/portal/profile/portalProfileMedicalRecords.ts` внедрена проверка существующих записей в `patientDrugAllergies` перед вставкой, что предотвращает дублирование одних и тех же аллергенов при повторном сохранении анкеты здоровья.
    * DEF-DOC14-05 (Динамический подписант справки ФНС для налогового вычета — Мандат 8n):
      В `apps/api/src/routes/portal/portalTaxCertRoutes.ts` хардкод `"Главный бухгалтер клиники"` заменен на динамическое получение должностного лица: подписант из настроек организации (`signatoryName`), либо главный врач/руководитель из учетных записей сотрудников, либо `signatoryTitle`.
    * DEF-DOC14-06 (Искоренение as any в шаблонах протоколов — Мандат 8be):
      В `apps/api/src/routes/templates.ts` полностью убран каст `as any` при сохранении специализации шаблона. Внедрена строгая валидация и нормализация через `DentalSpecialty`.
    * Машинные гейты (Machine Gates):
      - `npm run typecheck -w @dental/api`: Exit Code 0 (0 ошибок компилятора).
      - `npx tsx --test apps/api/src/tests/routes/prescriptions.test.ts`: 9/9 тестов PASS (Exit Code 0).
      - `npx tsx --test apps/api/src/services/clinical/DiarySigningCeremonyService.test.ts`: 7/7 тестов PASS (Exit Code 0).
      - `npx tsx --test apps/api/src/tests/routes/visitSoapMultiToothAndDiaryHashAudit.test.ts`: 3/3 теста PASS (Exit Code 0).
      - `npx tsx --test apps/api/src/tests/clinical/clinicalEmrLifecycle.test.ts`: 21/21 тест PASS (Exit Code 0).

---

17. Red Team Фиксер-Хирург: Профиль пациента, ИДС, Семейный кошелек и Справки ФНС (DEF-PAT17-01...05, Мандаты 8bm, 8be, 8x, 8ap, 8bo):
    * DEF-PAT17-01 (Целочисленный BigInt расчет 13% вычета ФНС — Мандат 8bm):
      В `apps/api/src/services/familyWallet/familyFnsTaxService.ts:343` ликвидированы `Math.round` и float-деление. Расчет возврата переведен на целочисленный `BigInt`: `Number((BigInt(totalEligibleKopecks) * 13n) / 100n)` с переводом через `kopecksToRubles`, исключив расхождения в копейках.
    * DEF-PAT17-02 (Строгая типизация транзакции согласий без any — Мандат 8be):
      В `apps/api/src/routes/consents/queries.ts:246-258` тип параметра `tx?: any` заменен на канонический союз `DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]`, устранен слепой каст `as typeof db`.
    * DEF-PAT17-03 (Изоляция расходов пациента в справке ФНС — Приказ № ЕА-7-11/824@):
      В `apps/api/src/routes/portal/portalTaxCertRoutes.ts:220` расчет медицинских расходов ограничен строго запрашивающим пациентом (`targetPatientIds = [patientId]`). Исключено незаконное смешивание оплат других членов семьи под именем одного заявителя.
    * DEF-PAT17-04 (Семантический нейминг флагов ИДС без номеров приказов — Мандаты 8x, 8ap):
      В `apps/web/src/components/consents/consentSsotEngine.ts:54`, `consentSummaryHelper.ts` и `consentTemplates.ts` внедрен чистый флаг `CONSENT_PRIMARY_INSPECTION` («Информированное добровольное согласие на первичный осмотр и обследование») с сохранением обратной совместимости по алиасу `CONSENT_INSPECTION_1051N`.
    * DEF-PAT17-05 (Автоматическая преемственность главы семьи — Мандат 8bo):
      В `apps/api/src/routes/family/familyGroupWriteRoutes.ts:311` при удалении текущего главы семейного кошелька роль главы автоматически передается следующему совершеннолетнему члену группы с сохранением прав списания `ensureFamilyMemberSpendAuthorization`, предотвращая возникновение «безголовых» групп и ошибок 422/400.
    * Машинные гейты (Machine Gates):
      - `npx tsx --test apps/api/src/tests/routes/redTeamFixerSurgeonPatientDomain.test.ts`: 4/4 тестов PASS (Exit Code 0).
      - `npx tsx --test apps/api/src/services/familyWallet/__tests__/familyWalletService.test.ts`: 5/5 тестов PASS (Exit Code 0).
      - `npx tsx --test apps/api/src/tests/routes/patientPortal.test.ts apps/api/src/tests/routes/portalRoutes.test.ts`: 11/11 тестов PASS (Exit Code 0).
      - `npx vitest run apps/web/src/tests/informedConsent.test.ts`: 12/12 тестов PASS (Exit Code 0).
      - `tsc --noEmit` Exit Code 0 во всех модифицированных файлах API и Web.
      - `npm run check:encoding`: Exit Code 0 (20048 файлов проверено).

---

18. Red Team Фиксер-Хирург: Ликвидация коммерческого загрязнения в XML ФНС, запрет ручных расчетов денег и депаразитизация дев-сленга (DEF-DOC18-01...03, Мандаты 8x, 8ap, 8bm, 8am, 8zg):
    * DEF-DOC18-01 (Суверенный бренд Dente в XML ФНС — Мандаты 8x, 8ap):
      В `xmlBuilderCore.ts:51`, `ndflXmlGenerator.ts:260` и `familyTaxBatchEngine.ts:497` ликвидирован чужой бренд `DentalMIS_FNS_Gateway_v2.4.0`. Утверждена суверенная марка `Dente_FNS_Gateway_v1.0.0`.
    * DEF-DOC18-02 (Ликвидация ручного деления / 100 при передаче суммы договора — Мандат 8bm):
      В `useDocumentStudioSignAndIssue.ts:332` ручной расчет `options.totalAmountKopecks > 0 ? options.totalAmountKopecks / 100 : 0` заменен на канонический хелпер `kopecksToRubles(options.totalAmountKopecks)` из `@dental/shared`. По правилу бойскаута также очищены сопутствующие деления в `useDocumentsStudioModel.ts` и `usePaidContractStore.ts`.
    * DEF-DOC18-03 (Искоренение дев-сленга «1click» и «в 1 клик» — Мандаты 8am, 8zg):
      В `CatalogExpressBar.tsx:27` селектор `data-testid="btn-fast-print-intake-package-1click"` переведен в семантический `data-testid="btn-fast-print-intake-package-instant"`. В `PatientDocumentsTab.tsx:99` комментарий очищен в пользу «Мгновенное прикрепление документов».
    * Машинные гейты (Machine Gates):
      - `node --import tsx --test packages/shared/src/documents/__tests__/ndflXmlGenerator.test.ts`: 14/14 тестов PASS (Exit Code 0).
      - `node --import tsx --test apps/api/src/documents/*.test.ts`: 116/116 тестов PASS (Exit Code 0).
      - `npx vitest run apps/web/src/components/documents/__tests__/`: 202/202 теста PASS (Exit Code 0).
      - `npm run check:diff`: Exit Code 0 (DIFF SAFETY PASSED, 0 костылей).
      - `npm run build -w @dental/shared` и `npm run typecheck -w @dental/shared`: Exit Code 0.

---

19. Red Team Фиксер-Хирург: Домен 21 — Информированные согласия (ИДС), договоры, цифровая подпись ПЭП (63-ФЗ), водяные знаки и BOLA/IDOR изоляция (DEF-DOC21-01...04, Мандаты 8e, 8n, 8bm, 8bo, 8az):
    * DEF-DOC21-01 (Двухрежимные фоновые водяные знаки «ЧЕРНОВИК» и «ПОДПИСАНО ВРАЧОМ» — Мандат 8e):
      В `apps/api/src/documents/templates/baseDocument.ts` внедрены векторные полупрозрачные водяные знаки под углом -32°:
      - При `document.status === "draft"` в тело документа внедряется `<div class="watermark-draft" aria-hidden="true">ЧЕРНОВИК</div>` с точной полупрозрачностью и поддержкой `-webkit-print-color-adjust: exact`.
      - При `document.status === "issued"` в тело документа внедряется `<div class="watermark-signed" aria-hidden="true">ПОДПИСАНО ВРАЧОМ</div>`.
      - При аннулировании (`voided`) водяные знаки не накладываются, блокируя нелегитимное использование.
    * DEF-DOC21-02 (Полноценная поддержка простой электронной подписи ПЭП 63-ФЗ в визуальных штампах — Мандат 8e):
      В `apps/api/src/documents/templates/signatureRenderUtils.ts` и `apps/api/src/routes/documents/sharedDocUtils/archiveAndPdfRenderer.ts` режим `simple_electronic_signature` включен в распознавание электронных подписей `isSigned`/`isElectronicallySigned`. Для ПЭП автоматически формируется идентификатор `ПЭП-${document.id.slice(0, 8).toUpperCase()}` и генерируется официальный штамп подписи (`gost-stamp-simple` с гербом и отметкой МИС DENTE Clinical CRM) согласно 63-ФЗ.
    * DEF-DOC21-03 (Абсолютная ликвидация BOLA/IDOR в маршрутах чтения и выгрузки документов — Мандаты 8e, 8n):
      В `apps/api/src/routes/documents/html.ts`, `pdf.ts` и `query.ts` внедрен шлюз `extractPortalPatient(request)`. Если запрос отправлен пациентом портала, доступ к документу разрешается ТОЛЬКО при точном совпадении `document.patientId === portalPatient.patientId` (иначе немедленный 403 Forbidden). В листинге `GET /api/documents` выборка для пациента портала принудительно ограничивается его собственными документами.
    * DEF-DOC21-04 (Гарантированная фиксация следа ПЭП в document_signatures при подписании черновиков — Мандат 8bo):
      В `apps/api/src/routes/documents/signature.ts` внутри атомарной ACID-транзакции `db.transaction(async tx => ...)` добавлена вставка в таблицу `schema.documentSignatures` для документов, находившихся в статусе `draft`, что устранило потерю юридически значимого следа подписи пациента по 63-ФЗ.
    * Машинные гейты (Machine Gates):
      - `npx tsx --test apps/api/src/documents/redTeamDomain21WatermarkBolaPep.test.ts`: 4/4 тестов PASS (Exit Code 0).
      - `npx tsx --test apps/api/src/documents/*.test.ts`: 120/120 тестов PASS (Exit Code 0).
      - `npm run typecheck -w @dental/api`: Exit Code 0 (0 ошибок компилятора TypeScript).
      - `npm run check:encoding`: Exit Code 0 (20021 файлов проверено, без UTF-8 BOM и mojibake).

---

20. Red Team Fixer 4A: Контур 3 — XSS-санитизация, разблокировка чистых бланков, точность КНД 1151156 и A4 Dark-Mode изоляция (Мандаты 8e, 8bm, 8d, 8am, 8az):
    * **Единая XSS/SVG-санитизация в `@dental/shared` (`packages/shared/src/utils/strings.ts`):**
      Внедрены и экспортированы `escapeHtml`, `sanitizeSignatureSvg` (удаляет `<script>`, `on*` атрибуты и `javascript:` URI, оставляя валидный SVG-росчерк) и `sanitizeImageDataUrl` (`data:image/png|jpeg|webp` + безопасный HTTP(S)). Применены во всех клиентских HTML-генераторах: `paidContract/{contractHtmlGenerator,contractHtmlServices,contractHtmlRequisites}.ts`, `consents/consentCatalogData.ts`, `documents/studio/{generateA4PrintHtml,useCanvasSigner}.ts` и `taxCertificateEngine.ts` (включая `fiscalDocumentNumber`, `fiscalSign`, `code`, `chiefDoctorOrDirector`).
    * **Разблокировка пустых бланков (`apps/api/src/documents/renderDocument.ts`):**
      Флаги `isBlankPaidContract` и `isBlankInformedConsent` вычисляются до проверки заполненности реквизитов клиники — регистратор может мгновенно распечатать чистый типовой бланк договора или ИДС даже при незаполненном юрпрофиле; в `generateInformedConsentTemplate` и `consentTemplates.ts` пустые поля оформляются строками подчёркивания `____`.
    * **Честный движок КНД 1151156 (`taxCertificateEngine.ts`, `DocumentsStudioModal.tsx`, `consentTextRenderer.ts`):**
      Расчёт налогового вычета 13% переведён на целочисленные копейки (`percentageOfKopecks(..., 1300)` вместо `* 0.13`); удалены фейковый подписант `"Смирнов А.В."` (заменён на `"________________________"`) и `receiptsCount || 1` (`receiptsCount ?? 0`); даты рендерятся в часовом поясе клиники (`Europe/Moscow` / `Intl.DateTimeFormat("sv-SE")`) вместо UTC `toISOString().slice(0, 10)`. В `DocumentsStudioModal` добавлен `key={modalPatientKey}` для сброса черновиков при смене пациента, динамический `new Date().getFullYear()`, и удалён fallback `DEFAULT_CLINIC_REQUISITES` в боевом режиме (`!isDemo`).
    * **A4 Dark Mode и Mobile HIG (`documentsStudio.css`, `DocumentsStudioFooter.tsx`):**
      Лист `.dente-a4-paper-sheet` защищён атрибутом `data-preserve-white="true"` (белая бумага `#ffffff` и контрастный текст `#0f172a` даже в Dark Mode), `z-index` снижен с `100000` до канонического `100`, на мобильных `<=768px` нижняя панель отступает на высоту таб-бара (`64px`) с однострочным скроллом вторичных кнопок (`flex-nowrap`).
    * **Переписанные честные runtime-тесты 6Г (`11` наборов web + `renderDocument.test.ts` API):**
      Полностью искоренены `readFileSync`/`existsSync`/`typeof`/size-assert заглушки в 11 web-наборах (`documentsSSOTSuite`, `documentsStudioSSOT`, `canonicalDocumentsModalsAndSections`, `clinicalVisitPackageDecomposition`, `documentLegalAuditStatic`, `patientBlankContractAndProfileAutonomyWave65`, `taxCertificateAndPrescriptionZeroMock`, `consentSSOTSuite`, `periodontalMandateSizeAndGate`, `surgeryInlineTab`, `redTeamAntiMockZeroStubsInquisition`), добавлены регрессионные проверки на XSS, `receiptsCount === 0`, разблокировку пустых бланков и `data-preserve-white="true"`.

---

---

## 📦 Архив 1:1 — `.agents/DOCUMENTS_LIFECYCLE.md` (`Wave35..2026-12-27`, перенесено `Batch412` `2026-12-31`)

> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 19923c1e2f`, `DocsSync-Wave35` / `Batch349` — `B338`, `B335`, `B337`, `B336` ✅ поверх `Wave34` `B326`/`B327`/`B329`):*
> - **✅ `19923c1e2f` (`B338`, `14` ф., `6/6 mut`, `6/6 ×2`, `HEAD`) · `e8d2550b2a` (`B335`, `10` ф., `6/6 mut`) · `0f22bacca3` (`B337`, `11` ф., `8/8 mut`) · `677c6be572` (`B336`, `18` ф., `11/11 mut`):** в `B338` очищены реквизиты и случайные `DENTE`-строки в `11` файлах `portal/patientCabinet/*` (акт, чек, ИДС, план, выписка, рецепты, памятки; `web_stomat_nondemo` `44f/51h → 41f/48h`); `StudioWarrantyPassportTab.tsx:108,473` переведён на `"Реестр гарантий"` (`web_reestr_garantiy → 0/0`) и `addCalendarMonthsInClinicTz`, `TreatmentPlanContractClinicPatientInfo.tsx:114` использует `extractCityFromAddress`; в `consentsCardStyles.ts:44` `var(--radius-full) → 9999px`; в `B336` очищены `consents{Dropdown,PackageBanner,Preview}Styles.ts` и `packages/shared/src/documents/templateVariables/clinicVariables.ts`.
> - **🟡 Открыто (`Wave35`):** `StudioWarrantyPassportTab.tsx:570,600` (`"Гарантийный сертификат качества DENTE"`, `"Зарегистрировать в БД"`) и `warrantyCertificateHtml.ts:54` (`"DENTE • ГАРАНТИЯ"`) — чинит `B350`; `DocumentsWarrantiesSection`/`TreatmentPlanPassportAccordion` + оставшиеся `3` `"Стоматологическая клиника"` — в WT у `B351`; `consentsCardStyles.ts:14-15` (избыточные hex-фолбэки `#d97706`/`#059669` на живых алиасах `--amber`/`--emerald`); `web_stomat_nondemo` (`HEAD 41f/48h`); `web_ooo_pure_nondemo` (`8f/9h`); `web_g_moskva_nondemo` (`HEAD 9f/15h` / `WT 9f/16h`); `api_plus_180` (`HEAD 5f/6h` / `WT 1f/1h`); `warrantyCycleService.ts:545` (`HEAD 1f/1h` / `WT 0/0`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 487e12fc01`, `DocsSync-Wave34` / `Batch340` — `B326`, `B327`, `B329` ✅):*
> - **✅ `c6bf69a78e` (`B326`, `13` ф., `12/12 mut`, `6/6 ×2`) · `0048780df1` (`B327`, `11` ф., `8/8 mut`, `4/4 ×2`) · `454a65a697` (`B329`, `7` ф., `14/14 mut`, `56/56 shared`, `@dental/shared` rebuilt):** SSOT `useEffectiveClinicName` (`5f/9h`) подключён к `4` PDF/CSV экспортам (`DoctorPayrollReport`, `ExecutiveAnalyticsStudioModal`, `ExecutiveDashboard`, `PnlActionFooter`); убраны пустые и висячие шапки печати (`RadiologyReferralPreviewPane`, `radiologyReferralPrintTemplate`, `printableRosterSchedule`, `DoctorShiftRosterModal`, `parentMemoPrint`, `DocumentsA4Preview`) с `escapeHtml`; `SelfCheckinSignatureCanvas` переиспользует чернила/A4-экспорт `PublicBudgetSignaturePad` (`#0f1e1b`) + `MutationObserver`, в `PublicConsentSignPage` добавлены `AbortController` и защита от гонок; в `packages/shared/src` очищены `"ООО «Денте Стоматология»"` (`beforeAfterComparator.ts`) и `"ООО Денте Премиум"` (`clinicVariables.ts`) → **`0/0`**, добавлена HTML/URL-очистка `<img>` в `photoPresentationExporter.ts`.
> - **🟡 Открыто (`Wave34`):** `web_stomat_nondemo` = **`HEAD 44f/51h` / `WT 41f/49h`** (all-prod `HEAD 46f/55h` / `WT 43f/53h`); `web_phantom_clinic_pure_nondemo` = `8f/9h`; `web_g_moskva_nondemo` = **`HEAD 10f/16h` / `WT 9f/16h`**; `web_reestr_garantiy` (`HEAD 1f/1h` `StudioWarrantyPassportTab.tsx:108`, `WT 0/0`); `api_plus_180` (`5f/6h`); `warrantyCycleService.ts:545` (`setUTCMonth`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 54e0e3bfa2`, `DocsSync-Wave33` — `B315`, `B316`, `B318`, `B319` ✅):*
> - **✅ `54e0e3bfa2` (`B319`, `20` ф., `12/12 mut`, `HEAD`) · `217de19966` (`B316`, `9` ф., `10/10 mut`, `5/5 ×2`) · `a11af6de86` (`B315`, `24` ф., `14/14 mut`, `10/10 ×2`) · `54570ff029` (`B318`, `12` ф., `11/11 mut`):** в `B316` добавлен серверный SSOT `buildConsentShareLegalCopy` (`apps/api/src/routes/consents/hash.ts` + `index.ts`) для всех `15` видов согласий (`GET /api/public/consents/share-info`) и theme-aware `PublicBudgetSignaturePad.tsx` с тёмной перекраской `#0f1e1b` для A4 PDF; в `B319` `labOrderMarkInstalledDb.ts` и `warrantyPassportHandler.ts` переведены на `calculateWarrantyTerms` + `addCalendarMonths*` (убит `setUTCMonth` overflow) и очищены `11` PURE + `2` дочерних рендерера (`OdontogramPrintHeader`, `TreatmentPlanContract*`, `SignatureLegalAndConflicts`, `StudioWarrantyPassportTab`, `PatientMemoPrintModal`, `fastPrintDiaryBuilder`); в `B315` очищены `18` фантомных имён клиник (`consentCatalogData`, `generateEndoCardPrintHtml`, `financialReportPdfExporter`, `PediatricParentMemoModal`, `RadiologyReferralModal`, `cbct*`, `emergencyRescueEngine`, `escPosReceiptBuilder`); в `B318` очищен `ActRequisitesTable.tsx` и восстановлена `ё` в `pkgCPrintsFinancePhantoms6G.test.ts`.
> - **🟡 Открыто (`Wave33`):** `web_phantom_clinic_pure_nondemo` = **`44f/52h` WT** (`all_prod = 46f/56h`); `web_g_moskva_prod` = **`10f/17h`** (вкл. `TreatmentPlanContractClinicPatientInfo.tsx:114`); `StudioWarrantyPassportTab.tsx:108` (`"Реестр гарантий DENTE CRM"`) и `:473` (`+180 * 24h`); `warrantyCycleService.ts:545` (`setUTCMonth`); `api_plus_180_prod` = `5f/6h` (вкл. `warrantyPassportHandler.ts:285`, `createCertificateRoute.ts:170`, `readCertificateRoutes.ts:84,203`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 4a9d8c10e8`, `DocsSync-Wave31` — `B294`, `B296`, `B299`, `B308`, `B306`, `B303` ✅):*
> - **✅ `4a9d8c10e8` (`B303`, `17/17 mut`, `4/4 ×2`, `7/7 ×2`, `HEAD`) · `46c152cbf2` (`B306`, `12/12 mut`, `6/6 ×2`) · `1076a0427b` (`B294`, `8/8 mut`, `5/5 ×2`) · `d5bf8b168c` (`B299`, `10/10 mut`, `5/5 ×2`) · `beaeb57f12` (`B296`, `10/10 mut`, `4/4 ×2`) · `52d01520d5` (`B308`, `10/10 mut`, `5/5 ×2`):** в `B303` сняты фантомные названия клиник в `clinicBranches`, `onboardingContracts`, `onboardingV2Routes`, `ClinicBrandingProvider`, `onboardingStore`, `actRequisitesResolver`, `PublicBudgetAcceptedCard`/`PublicBudgetVerificationCard` и убраны висячие разделители в `ActClinicHeader`/`ActClassicAndMinimalHeader`; в `B306` очищены `PublicConsentSignPage.tsx` (фантом + `21` фолбэк) и `dentalLabCatalogData.ts` (`LAB_MATERIAL_ID_ALIASES`, обезличенный `SEED_LAB_ORDERS`, `LAB_FAST_PRESETS`); `documentBrandingStore.ts:108` дефолт `clinicName: ""` + `409 ClinicNameRequired` на завершении онбординга (`onboarding/index.ts:187-203`); `ImplantPassportCard.tsx:151-196` приоритезирует `qrPublicPath`/`qrToken` без фолбэка `"PASSPORT"` и скрывает QR при пустом токене; `DentalLabStudioModal.tsx:74-106` передаёт `cementationProtocol: null` (`@dental/shared`-ready); `PublicWarrantyVerificationPage.tsx` (`AbortController`, `clinicTimezone`, WCAG, склонения) + лимит `5/мин` + `clinicTimezone` в `/api/public/warranty*` (`readCertificateRoutes.ts:260,350,363,411,424`).
> - **🟡 Открыто / Живой скан диска vs `HEAD`:** `"Стоматологическая клиника"` в `apps/web/src` = **`HEAD 78f/100h` → `WT 58f/69h` (`56f/65h` non-demo)**; **сданы, в очереди коммита L1 (`не запушены`):** `B310` (`fb542b3f`: `DentalLabRegistryPanel.tsx` + `DentalLabStudioModal.tsx:205` `clinicTimezone`; Blast-Radius: `useDentalLabStudioState.ts:789` `isOrderOverdue` без TZ), `B311`; в WT `B315`/`B316`; `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 10bb5f43f8`, `DocsSync-Wave30` — `B287`, `B277`, `B284` ✅):*
> - **✅ `9a1664d932` (`B287`, `13` ф., `14/14 mut`, `5/5 ×2`, `84/84` regress) · `671a3904be` (`B277`, `11/11 mut`) · `43d3f6b3d6` (`B284`, `10/10 mut`, `5/5 ×2`, `4-state PNG pending`):** `visitCdaExport.ts` переиспользует `resolveVisitClinicContactInTx`; `warranty/createCertificateRoute.ts` ставит `setWhere` по `patientId` + `throw 409` при конфликте (`ROT-058` safe); обнулены дефолты материала/оттенка/цементации (`labOrderMarkInstalledDb`, `warrantyPassport*`, `readCertificateRoutes`); очищены archive/blacklist бейджи (`PatientArchiveReasonService.ts`); публичный `PublicImplantPassportPage.tsx` (`/implant-passport/<code>`, 152-ФЗ минимум полей, скрыт пустой `clinicDisplayName`).
> - **🟡 В очереди коммита WT / Хвосты `B294` (не в `HEAD`!):** `apps/api/src/routes/onboarding/index.ts:187-198` (`409 ClinicNameRequired` + `batch294OnboardingName6G.test.ts`); проверить `ClinicBrandingProvider.tsx`, `actRequisitesResolver.ts`, `useDoctorPayrollTabData.ts`, `onboardingV2Routes.ts`, `clinicBranches.ts`, `onboardingStore.ts`, `TelephonyDrawerSomaticAlerts.tsx`, `IncomingCallQuickBookingSection.tsx`, `ActClinicHeader.tsx`, `ActClassicAndMinimalHeader.tsx`. Живой `"Стоматологическая клиника"` в `apps/web/src` non-demo = **`81f/103h`** (`allprod 83f/107h`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = a8ac398881`, `DocsSync-Wave29` — `B270`, `B272`, `B273`, `B278`, `B286` ✅):*
> - **✅ `1e67f145aa` (`B270`, `10/10 mut`, `7/7 ×2`, `@dental/shared` rebuilt) · `af2096b913` (`B272`, `6/6 mut`, `31/31 ×2`) · `26de0f58d0` (`B273`, `10/10 mut`, `101/101` regress) · `bc1dc2168e` (`B278`, `15/15 mut`) · `8cf8ca06fd` (`B286`, `10/10 mut`):** Layer-0 клиники/лабораторные паспорта (`labWarrantyAndA4Formatter`), маркетинг-согласия (nested `operatorLegalName`, без двойного `escapeHtml`), `409 ClinicNameRequired` на пробельное имя; починены `prescriptions`, `waveMedLegalShield` (`null laboratoryName`), `patientArchiveReasons323Fz` (`withTxLocalRlsTesterRole`), `patientCardBody` (явный `doctorId: null`); детерминированный активный врач и филиал визита в `egiszRoutes`, `setWhere patientId` + `409` в `createCertificateRoute`; очистка `9` web-файлов и 3-hop печати прайса; `brand?.trim()` в `ImplantPassportCard`.
> - **🟡 Открыто (`Wave29`):** `PatientArchiveReasonService.ts:648,650,651` (эмодзи/ALL CAPS); `"Стоматологическая клиника"` в `apps/web/src` прод (`85f/110h`, `83f/106h` non-demo); `telegramCareRequestsAndCallbacks.ts:165,205` (`actorUserId: null`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5f988ce2e8`, `DocsSync-Wave28` — `B259`, `B264`, `B267`, `B255` ✅):*
> - **✅ `139cd206f3` (`B259`, `8/8 mut`, `6/6 ×2`, `67/67` regress) · `585c54076b` (`B264`, `10/10 mut`, `7/7 ×2`) · `bf9112e506` (`B267`, `9/9 mut`, `4/4 ×2`) · `78fd9f8ca0` (`B255`, `9/9 mut`, `3/3 ×2`):** **`"Стоматологическая клиника"`/`"ООО Стоматология"` в прод `apps/api/src/` вне demo/login-демо → `0/0`** (`409 ClinicNameRequired` в согласиях, допсоглашении, гарантийном паспорте, ДМС, 1С, YML/ProDoctorov/booking; `""` в public QR); сняты `043/у` и эмодзи в `patientArchiveReasonsAndBlacklistsQuery.ts` и `patientMergeExecutor.ts:363` (+ рекурсивное сжатие `D→B→A→C`); `ndflTaxService.ts` переведён на `toStrictSafeKopecks`/`kopecksFromStrictNumber`.
> - **🟡 Открыто (`Wave28`):** `PatientArchiveReasonService.ts:648,650,651` (`"⛔ ЧЕРНЫЙ СПИСОК (Запрет записи)"` / `"⛔ АРХИВ (Запись заблокирована)"` / `"📁 АРХИВ"`); `"Стоматологическая клиника"` в прод `apps/web/src/` (`90` ф. / `116` хитов вне тестов/демо); `treatmentPlan/*` `actorUserId` (`WT`/`B276–B278`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 5d0b5266e8`, `DocsSync-Wave27` — `B257`, `B256`, `B258` ✅):*
> - **✅ `5d0b5266e8` (`B257`, `4` ф., `10/10 mut KILLED`, `7/7 ×2`, `warrantyRoutes 8/8`, `HEAD`) · `703e02fd68` (`B256`, `10/10 mut KILLED`, `4/4 ×2`):** `warranty/createCertificateRoute.ts` (BOLA pre-check `patients`+`visits` через `throw WarrantyReferenceNotFoundError` + constraint-scoped `23503`), `prescriptions/prescriptionNumberHelper.ts` (удалён случайный `users LIMIT 1`, требуется активный `isMedicalWorker` + `evaluateClinicalAccess`), `reclamationRoutes.ts:209-225` (явный `doctorId: null` сохраняется как `null`), `PatientArchiveReasonService` (`0` `043/у`).
> - **🟡 Открыто (`Wave27`):** `patientMergeModules/patientMergeExecutor.ts:363-364` (`043/у` в `legalBasis`) и `patientArchiveReasonsAndBlacklistsQuery.ts:192` (`043/у` + UI через `emergencyBookingCheck.ts`, в работе `B267`), `warranty/createCertificateRoute.ts:260` (`onConflictDoUpdate` с другим `patientId`), pre-existing сбои тестов: `prescriptions.test.ts` (`7/9`, регистратор на слоте `DOCTOR_ID` → честно `404 DoctorNotFound`), `waveMedLegalShieldPepConsentsAndWarranties.test.ts:705` (устаревший ассерт `"CAD/CAM"`), `patientCardBody.test.ts:251,253,256`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 09ee664131`, `DocsSync-Wave25` — `B244`, `B248`, `B241`, `B249`, `B247` ✅):**
> - **✅ `09ee664131` (`B247`, `12/12 mut`, `4/4 ×2`, `waveL4L6 7/7`, `HEAD`) · `63edbdbbee` (`B249`, `5/5 mut`, `54/54 ×2`) · `7f1cad8f96` (`B244`, `9/9 mut`, `8/8 ×2`) · `31b650ce08` (`B241`, `8/8 mut`):** в `egiszRoutes.ts`/`outboxRowFormatter.ts` случайный `users LIMIT 1` заменён на `resolveEgiszDoctorIdInTx` (`409 DoctorRequired/ClinicNameRequired`), очищены VKK-фантомы клиники/докладчика/`(FDI)` (`vkkProtocolBuilderService.ts`); `prescriptions.test.ts` и `warrantyRoutes.test.ts` переведены на `issueStaffSession` + `FORCE RLS`; `DentePrintHeader.tsx:2,78,84` переведён на SSOT `sanitizePrintImageUrl` (устранён double-escape `&amp;amp;`); `clinicTimeZone` проброшен в печатный фискальный QR Tag `1196` (`kktReceiptPrinter.ts:231,336,393`, `receiptKktSender.ts:63-64`).
> - **🟡 Открыто (`B252`/`B255`/`B257`/`B259` в работе + хвосты `B248`/`B247`):** **`B259`** (`13` прод-файлов `"Стоматологическая клиника"`, топ-6: `consents/hash.ts:67`, `generateInvoiceHandler.ts:165-166`, `warrantyPassportHandler.ts:296`, `dmsClaimsRegistryHelpers.ts:258`, `enterpriseData1cPgRepo.ts:201`, `implantPassportQueryAndClaimRepo.ts:311`, плюс `2` login handler'а — `15` вне тестов/демо); `egiszRoutes.ts:226-233,468`; `warranty/createCertificateRoute.ts:150-227` (`B257`), `prescriptions/prescriptionNumberHelper.ts:74-75` (`B257`); diff-план объединения `sanitizeClinicLogoUrl` (`packages/shared/src/utils/strings.ts:83`) с `sanitizePrintImageUrl` (`B252`); `ndflTaxService.ts:581..1169` (`B255`); `PatientArchiveReasonService.ts:129,140,426,483,737`, `patientArchiveReasonsAndBlacklistsQuery.ts:192`, `patientMergeExecutor.ts:354,364` (`043/у`/`834н`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B230`, `B234`, `B237` `aac167613b` ✅):*
> - **✅ `9b4f0bf956` (`B230`, `9/9 mut`, `5/5 ×2`, `34/34 regress`) · `3a43653ced` (`B234`, `17` ф., `10/10 mut`, `7/7 ×2`, `@dental/shared` rebuilt) · `aac167613b` (`B237`, `6/6 mut`, `waveL4L6 7/7 PASS`):** в `pdnComplianceAndLnaService.ts` убраны фантомы `"Руководитель клиники"`/`"Стоматологическая клиника"` (`409 PdnClinicNameRequired`, `dpo_full_name: null`); единый SSOT `sanitizePrintImageUrl` (`htmlSanitizer.ts` → `strings.ts` → `index.ts`), санитизация `printableHtmlTemplate` (`beforeImageUrl`/`afterImageUrl`) и `DentePrintEngine.ts:597` (`sanitizeClinicLogoUrl`), `filmstripTypes.ts` + `useImagingExport.ts` на `clinicTimezone`; `outboxRowSender.ts:100-188` — `!policyResult.allowed` (`skipped_patient_opt_out`) вынесена выше `SignedDiaryRequired`.
> - **🟡 Открыто (`B234`/`B237` хвосты):** **`25` файлов** в `apps/api/src` с фантомом `"Стоматологическая клиника"` (вкл. `apps/api/src/services/medlegal/vkkProtocolBuilderService.ts:571` и `:152` `"Лечащий врач (докладчик без права голоса)"`, `consents/hash.ts:67`, `egiszRoutes.ts:465`, `outboxRowFormatter.ts:154`, `generateInvoiceHandler.ts:165`, `financialPnl.ts:583`, `warrantyPassportHandler.ts:296`, `yandexMedicineYmlFeed.ts:173`, `prodoctorovSlotsSync.ts:257`, `publicBookingMutations.ts`); `apps/api/src/db/settings/clinicProfileQueries.ts` допускает пустое `name` при создании клиники (позже ловит `409 PdnClinicNameRequired`); `NON_DIARY_OUTBOX_DOC_TYPES` (`"1151156"`) при `egisz_opt_out` тоже уходит в `skipped_patient_opt_out`; `DentePrintHeader.tsx:124-126` (`<img src={resolvedLogo} />` мимо `sanitizeClinicLogoUrl`); `packages/shared/src/utils/strings.ts:87` (`sanitizeClinicLogoUrl` дублирует regex без base64url `_-`); `packages/shared/dist` в `.gitignore`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B216`, `B220`, `B224`, `B213` ✅):*
> - **✅ `3d630a8d9b` (`B216`, `12/12 mut`, `FORCE RLS 5/5 ×2`):** сняты фантомные фолбэки клиники и руководителя в `taxDeductionXmlBuilder` (`409` при пустом юрлице), `3` клона кода вычета сведены на `normalizeTaxDeductionCode`.
> - **✅ `240b5891a9` (`B220`, `9/9 mut`, `29/29 PASS`) · `7e1590c177` (`B224`, `12/12 mut`, `64/64 PASS`) · `bf768ff0d6` (`B213`, `11/11 mut`):** `/decomposer` `pdfEmbeddedImageExtractor.ts` (`1255L → 32L` + `4` DAG, фикс `/Encrypt`, DoS-бюджет); XSS-санитизация `imagingPrintTemplate.ts` без фантомного заголовка клиники + `clinicTimezone` в `ScanHistoryRow`/`DicomViewerModal`; календарная валидность `DD.MM.YYYY`.
> - **🟡 В работе `WT` (`B230`, НЕ в `HEAD`!):** `pdnComplianceAndLnaService.ts` (`409 PdnClinicNameRequired`, `dpoLabel ?? "не указан"` вместо `"Руководитель клиники"` / `"Стоматологическая клиника"`), `FiscalReceiptFactory.ts:493`; открыт тест `waveL4L6TaxEgiszMdlpAndPdnVkk.test.ts:1326` (`L5.1` EGISZ opt-out retry).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B207` + `B204` + `B193` + `B189` + `B199` + `B196` ✅):*
> - **✅ `59f8aefa34` (`B207`, `10/10 mut`, `shared rebuilt`, `FORCE RLS 3/3 ×2`) · `1fe619fd4d` (`B193`, `10/10 mut`, `FORCE RLS 3/3 ×2`) · `fdd70630ba` (`B204`, `7/7 mut`, `FORCE RLS 3/3 ×2`):** не-семейный `ndflTaxService.ts` и семейный `familyFnsTaxService.ts` читают `payment_fiscal_line_allocations` (код `2`, дедуп возвратов, `normalizeTaxDeductionCode`/`bigIntKopecksToSafeNumber`); убраны фантомные org/signatory фолбэки `portalTaxCertRoutes.ts`. *Хвост `B212`:* `taxDeductionXmlBuilder.pure.ts:44-51`.
> - **✅ `1764d1b833` (`B189`, `10/10 mut`, `8/8 ×2`) · `3f71e01f04` (`B199`, `8/8 mut`) · `908614c0da` (`B196`, `8/8 mut`):** `06-print-a4.css` teal `#0f766e` без `!important`, очищены гарантийные фантомы (`useWarrantyCertificateBuild.ts`, `useWarrantyRemediationState.ts`, `useWarrantyPassportState.ts`), `rot037:675`; `12` ф. `visit/` на `effectiveClinicTimezone`; `DeliveryQueueList.tsx` `line-clamp-2`.
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 05c5c04813`, `DocsSync-Wave20` — `B181` + `B174` + `B177` + `B184` + `B188` + `B190` ✅):**
> - **✅ `05c5c04813` (`Batch188`, `9/9 mut`, `81/81 regress`):** `PatientMemoPrintModal` и `VisitSummaryModalContent` переведены на `effectiveClinicTimezone` SSOT (`activeBranch > profile > draft`).
> - **✅ `d3ecc3352a` (`Batch190`, `10/10 mut`, `54/54 PASS`):** сняты последние `10` CSS self-ref (`0/1136` во всём CSS) в `apps/web/src/components/documents/styles/fastPrint/fastPrintPart01..03.css` + `fastPrintPart04.css:22` (`--paper-canvas`). *В работе `B198`:* legacy `--line`/`--muted`/`--paper-soft` фолбэки в `fastPrintPart01..04.css`.
> - **✅ `734960a86f` (`Batch181`, `16/16 mut`):** сняты легаси header-схемы `organizationid` в `prescriptions.ts:41` и `egisz/n3HealthRoutes.ts` (`0` left в `apps/api/src/routes`).
> - **✅ `e296cd9f06` (`Batch174`, `12/12 mut`, `4/4 ×2`):** сброшены `6` семантических `-fg` токенов (`--ok-fg`, `--warn-fg`, `--bad-fg`, `--info-fg`, `--primary-text`, `--teal-text`) в `apps/web/src/styles/layers/06-print-a4.css` (экран A4 и `@media print`, WCAG AA/AAA); `prescriptionCoreBehaviors.test.ts:135` обновлён `20 → 19` (`+solcoseryl` негатив); очищены фантомные заглушки гарантий + схлопывание пустых строк (`warrantyCertificateHtml.ts`, `warrantyPatientMemo.ts`, `warrantyRemediationActHtml.ts`, `useWarrantyCertificateBuild.ts`, `useWarrantyRemediationState.ts`).
> - **✅ `f58e6f3176` (`Batch177`, `9/9 mut`):** `#0f766e` в `packages/shared/src/clinical/informedConsentEngine.ts`, `packages/shared/src/crypto/visualSignatureStamp.ts`, `packages/shared/src/photoProtocol/photoPresentationExporter.ts`.
> - **🟡 В работе:** **`B189`** (`06-print-a4.css:992` `.patient-finance-card-value` `#0d9488`, `warranty/warrantyPassport/hooks/useWarrantyRemediationState.ts:116`, `useWarrantyPassportState.ts:89-90`, `useWarrantyCertificateBuild.ts:49`, `rot037Uuidv7ShortCodeRegression.test.tsx:675`).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6258a17a4e`, `DocsSync-Wave19` — `B169/161/162/164/173` + `Wave18`):*
> - **✅ `b35fa0e63c` (`Batch169`, `14/15 mut`, `@dental/shared` rebuilt):** P0 ст. 219 НК РФ — исключены немедицинские розничные товары из КНД 1151156 (`familyFnsTaxService.ts`, `BIGINT`-пропорция смешанных чеков, `ё`/граница слова «нить» в `serviceCodeClassifier.ts`, `taxPaymentSnapshot.ts`).
> - **✅ `7ba8ae2a6f` (`Batch173`, `9/9 mut`) · `e3f052b40c` (`Batch162`, `11/11 mut`) · `aae88d40d7` (`Batch161`, `14/14 mut`) · `723b98ba47` (`Batch164`, `12/12 mut`):** штампы ЭП переведены на `#0f766e` (`5.23:1`, `apps/api/src` non-test `#0d9488 = 0`, `#64748b` `4.55:1`); очищены `7` фантомных названий клиник в Rx/warranty/presentation; `ReceiptPrintPayments` защищён `print:text-emerald-800`; `useConsentContextBuilder` и `VisitSummaryModal` переведены на `effectiveClinicTimezone` SSOT.
> - **🟡 Открытые хвосты (`Wave19`):** `apps/web/src/styles/layers/06-print-a4.css` (сброс `--ok-fg`/`--warn-fg`/`--bad-fg`/`--info-fg`/`--primary-text`/`--teal-text` в `@media print` → `B174` в работе); `apps/web/src/components/prescriptions/__tests__/prescriptionCoreBehaviors.test.ts:135` (`20→19`, `B174` в работе); `PatientMemoPrintModal.tsx:77,80-83` (inline-TZ + `"Стоматологическая клиника"`); `VisitSummaryModalContent.tsx:436-438` (inline-TZ).
>
> *Предыдущий срез синхронизации `2026-12-30` (`HEAD = ce3ffb7ec8`, `DocsSync-Wave18`)*
> - **✅ `9664dea5df` (`Batch152`, `17` ф., `10/10 mut`, `paidContractEngine 31/31 ×2`) · `2d997337c6` (`Batch160`, `11/11 mut`, `FORCE RLS`) · `8dd0eef119` (`Batch158`, `12/12 mut`) · `526d63a243` (`Batch157`, `11/11 mut`):** сквозной `organizationId` для двойного demo-lock в `PaidServiceContractForm` / `usePaidContractStore` / `primaryVisitPackageGenerator` / `FinancialDocumentForms`, `referenceDate` в `buildTaxCertificateHtml`; `POST /api/egisz/outbox/:outboxId/retry` → `EgiszAuditLogDrawer.tsx`; матрица 152-ФЗ на вложениях (`ACTIVE_PATIENT_DOC_OPS_ROLES`, `isNull(visitId)`, `owner_non_medical` на `POST /visits/:id/attachments`); `exportReconciliationProtocol.ts` → `_______________`. *Открыты (`B173`):* `frozenPdfService.ts:231-232`, `signingEngine.ts:62-63` (`#0d9488`), `apps/api/src/routes/egisz/outbox/outboxActionHandlers.ts:13,22` (`organizationid` header).
> - **Предыдущий срез (`HEAD = origin/main = 567f3a5026`, `DocsSync-Wave17`):**
> - **✅ `17587c5918` (`Batch154`, `16` ф., `14/14 mut`, `7/7 ×2`) · `e27b8ce04e` (`Batch153`, `13/13 mut`) · `567f3a5026` (`Batch156`, `7/7 mut`):** честный `"БЛАНК-________"` в `blankPrintActions.ts`, удалён клон `warrantyIdUtils.ts` `generateUuidV7`, **`7` мест `Math.random()`/`randomUUID` → RFC 9562 UUIDv7** (LAN HTTP safe), обновлён `legalDocumentsInquisition.test.ts:43`; печатный A4 `dentalLabWorkflowExport.ts` сохранён на AAA `#115e59` + `documentsStudio.css`; `EgiszBlankPermissionsWidget.tsx` переведён на `useEffectiveClinicTimezone()`. *Новые хвосты:* `PrescriptionPrintSheet.tsx:79` (`"Стоматологическая клиника"`), `warrantyRemediation.ts:71` (`"ООО «Стоматологическая клиника ДЕНТЕ»"`), `usePresentationState.ts:70` (`'Стоматологическая клиника'`), `canonicalDocumentsModalsAndSections.test.tsx:82,130`, `sterilizationBatchingAndErgonomicsInquisitor.test.ts:108,133`.
> - **✅ `2b816665fa` (`Batch140`, `13` ф., `+959/-82`, `11/11 mut`) · `9b038bc201` (`Batch141`, `14` ф., `17/17 mut`) · `70482698e3` (`Batch138`, `83` ф., `10/10 mut`):** двойной demo-lock + пустой `contractNumber` в `contractDefaultParties.ts:15-21`, `contractDefaultFactory.ts`, `contractHtmlGenerator.ts`, `contractTextGenerator.ts`, очищены `6` брендов в `defaultClinicalSnippets.ts` (**`packages/shared/dist` пересобран!**); в `informedConsent.css:20` убран fg `var(--teal)` → `var(--teal-text)` (кандидат 2FP у `B147`); `effectiveClinicTimezone` в `DocumentsStudioModal`, `FastClinicalPrintEngine`, `OrthodonticPatientCardForm`, `RadiationDoseSheetForm`, `useMinorConsentState`, `usePaidContractStore`, `useDocumentStudioSignAndIssue`, `useDocumentsStudioModel`, `useSickLeaveFormState`, `DocumentsA4Preview`, `EgiszJournalTab`, `TreatmentPlanContractPrint`, `MedLegal*` + UTC `consentConfirmedAt`. **Хвосты `B140`/`B138`:** `paidContractEngine.test.ts:115,197` + `usePaidContractStore.ts:80` / `primaryVisitPackageGenerator.ts:18` без `organizationId` (**`B152`**), `2` демо-источника (`contractDefaultParties.ts` vs `demoClinicLegalRequisites.ts`), `FamilyWalletTaxSection.tsx:89,452` (`B152`).
> - **✅ `598a3b7a06` (`Batch137`, `21` ф., `8/8 mut`, `51/51 ×2`):** `RadiologyReferralPreviewPane.tsx:75` QR (`w-16 h-16 p-2 data-preserve-white="true"` quiet zone), **`"1 142"` = `0`**.
> - **✅ `22aa05ea11` (`Batch134`, `17` ф., `9/10 mut`, `2× PASS`) · `1590511011` (`Batch135`, `26` ф., `8/8 mut`):** в **`EgiszAuditLogDrawer.tsx`** выжжены `DEMO_AUDIT_LOGS` (`4` фантомных пациента + `2` врача + `3` `РЭМД-77-2026-*`, **`0` хитов** в `apps/`, честный empty state), **`PediatricBraveryDiplomaPreview.tsx:306`** (`"Этим дипломом награждается"`), **`PediatricResorptionTimeline.tsx:125`**; в `B135` добавлен `effectiveClinicTimezone.ts` (`useSyncExternalStore`, `24` ф.). **Хвосты (`B146`):** `EgiszAuditLogDrawer.tsx:212` («Повторить отправку» шлёт только тост `:211`), `EgiszBlankPermissionsWidget.tsx` не грузит `/api/egisz/outbox` (`0` хитов в `components/integrations/`), `EgiszModulesIntegration.test.ts:84`.
> - **✅ `642519b37e` (`Batch131`, `17/17 mut`):** `clinicTimezone` в `packages/shared/src/cda/c14n.ts` и `*.example` в `representativeVariables.ts` (`batch131OfflineBatchAndC14nTz6G.test.ts`).
> - **✅ `3ee9104156` (`B128`) + `f52be7b399` (`B129`) + `f4616c0bbf` (`B123`):** A4 `#0f766e`, QR `data-preserve-white`, убран фейковый placeholder Смирнова; **хвосты:** старые имена файлов `DoctorForm043TemplatesSection.tsx`/`DoctorPrescriptions107*` (`B130`, `0` шифров в UI).
> - **✅ `5ee9cbadc1` (`Batch121`, `10` ф., `10/10 mut`) + `5c14a5b05f` (`Batch115`, `11/11 mut`):** `escapeHtml` и честные пустые плейсхолдеры в ДМС-актах (`dmsBilateralActPrintable.ts`, `registryActBuilder.ts`, `registryHtmlBuilder.ts`), очищен `DEFAULT_CLINIC_PROFILE` (`dmsInsurersCatalog.ts:229-236`); `fastPrintPart06.css:56` (`#0f766e`).
> - **✅ `b9877fc08e` (`B99`) + `b5b8e8634e` (`B103`) + `9664fc8c80` (`B106`) + `c9a26f6607` (`B108`) + `216b985d79` (`B113`):** A4 print `#0f766e` (`warranty`, `ServiceReceipt`/`CashReceiptA4`), `clinicTimezone` в согласиях, убраны примеры «Арбат» из `representativeVariables.ts` и `messageTemplates.ts`.
> - **Открытые хвосты документов:** прочие `exampleValue` в `representativeVariables.ts`; `apps/web/src/components/documents/paidContract/contractDefaultParties.ts:68-69,88` (`Arbat` за `isDemo`).
> - **✅ `a608a51b95` (`Batch85`, `76` ф., `+854/-261`, `12/12 mut`):** `documents/**` + `surgery/**` + `DentePatientLocaleQuickSwitcher` — `0` fg/tint/dark-slate, тема `oled`, `-7 !important`, сохранён A4 чёрный-на-белом, `Плетёный`. *Уточнено:* `surgicalOperationProtocol/css.ts` использует `#0f766e` (не `#0d9488`).
> - **✅ `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** снят дефолт `volumeMl ?? 1.7` (`soapDiaryRenderer.ts`) и фейк-дефолты `clinicalProtocolTool.ts`, дебренд `cadespluginFacade` / `patientTimelineEngine` / `exocadProjectGenerator` (`DENTE` non-comment в `packages/shared/src`: `33 → 18` ф.).
> - **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** в `apps/api/src/ai/clinicalNotes/soapDiaryRenderer.ts` фантомные фолбэки заменены на `"—"`.
> - **✅ `6fc1b8c8f4` (`Batch80`, `15` ф., `8/8 mut`):** `generateCareMemo` и `patientCareInstructionsEngine.ts` очищены от `dente.ru` QR-фолбэка, `7` локалей напоминаний дебрендированы.
> - **✅ `5b984f34a8` (`Batch74`, `38` ф., `8/8 mut`):** атомарная `ё` в `OrthodonticPatientCardForm.tsx` и фикс `17` `cabinetStyles/*.css`.
> - **Открытые хвосты:** `apps/web/src/tests/knowledgeBaseHub.test.ts` (`--accept-test-removal`); `scripts/check-staged-safety.mjs:449` (фильтр `soap` в `ANTI_BLIND_DEV_JARGON` даёт ложный триггер на имя TS-параметра `soap` вне UI); **`DENTE` в `packages/shared/src` = `33` брендированных файла** (`45` non-comment, `257` raw → `B91 ⏳`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = d360033497`):**
> - **✅ `259ffabdfa` (`Batch54`, `8` ф., `67/67 ×2`, `7/7 mut`):** `apps/web/src/components/endo/studioModules/generateEndoCardPrintHtml.ts` переведён на `clinicTimezone` (предыдущий хвост `:22` закрыт!).
> - **✅ `a6c9b0805d` (`Batch51`, `14` ф., `127/127 ×2`, `12/12 mut`):** проброс `clinicTimezone` в печать/календарь/ЗТЛ (`BookingCalendarExport`, `BookingConfirmationDetails/View`, `DentalLabReadyInClinicModal`, `useLabOrdersModals`).
> - **Открытые CSS-хвосты документов (`2026-12-30`):** `apps/web/src/styles/dente-redesign.css:20,40-43` (`!important` на `.compact-top-button` и `.document-payload-collapsed-content` в `layer(legacy)` перебивает `layer(overrides)` `apps/web/src/styles/modules/dente/documents.css:2,10,17-24,27-32`); `apps/web/src/styles/documentStyles/documentsPayloadCard.css:53-60` (тёмный оверрайд `var(--teal-text)`).
>
> **Предыдущий срез синхронизации `2026-12-30` (`HEAD = 6b78c07c4b`):**
> - **✅ `a432ef77be` (`Batch41`) + `6b78c07c4b` (`Batch50`) — печатный HTML WCAG AA (`#115e59`):** добавлен `:root { --primary: #115e59; }` в `apps/web/src/components/lab/dentalLabWorkflowExport.ts:66` (`a432ef77be`) и в `apps/web/src/components/endo/studioModules/generateEndoCardPrintHtml.ts:52,56,74` (`6b78c07c4b`). **Хвост `clinicTimezone`:** `generateEndoCardPrintHtml.ts:22` всё ещё вызывает `new Date().toLocaleDateString("ru-RU", ...)` без `clinicTimezone`.
> - **✅ `f6add7b72f` (`Batch43`):** контракт `POST /api/orthodontics/:patientId/aligners/issue-set` (`apps/api/src/routes/orthodontics/alignerRoutes.ts:63`) больше не подставляет дефолты `2/30/1/14/24` и пробрасывает `clinicTimezone` (`96/96 ×2`, `10/10 mut`).
> - **✅ `f74319b59c` (`Batch42`):** SSOT RFC 5545 ICS + `clinicTimezone` (`BookingCalendarExport.tsx`, `patientCabinetAppointments.ts`, `AppointmentsTab.tsx`, `OverviewCalendarButtons.tsx`). **Остаток:** `patientCareInstructionsEngine.ts:292,299,304` (`https://dente.ru/m/` и `https://dente.ru/memo/`).
>
> **Предыдущий срез синхронизации `2026-12-29 19:41Z` (`HEAD = da0bf17d77`):**
> - **✅ `cc96b2a667` (`Batch13`):** снят дубль «Закрыть» (`DocumentAuditFactsModal.tsx` / `DocumentAuditModalFooter.tsx`), `44px` кнопки дублей (`PatientPotentialDuplicatesList.tsx`), `"АКТИВЕН"` (`PatientAnonymousIntakeCard.tsx`).
> - **✅ `bcf2b9c2fb` (`Batch14`):** сохранён полный хеш УКЭП, дебренд `leads/`+`recalls/`, `sanitizeTelHref` (`ChairsidePatientQuickBar.tsx:79`). *Остаток:* `usePatientWhatsappSend.ts:36` (`"клиника DENTE"`), `@dente.clinic` в `bookingCalendarExportUtils.ts:34`, `publicBookingCalendarUtils.ts:44`, `patientPortalEngine.ts:167`.
> - **✅ `e9d660dc35` (`Batch17`):** убран `crypto.randomUUID()` fallback в `remdApiSubmissions.ts` + `useClinicalSemdState.ts`.
> - **✅ `ee29313814` (`Batch19`):** исправлены `2` опечатки `"несъемн"` (`consentTemplates.ts`, `protocolsTryInAndTemp.ts`; остаток `129` строк прод-кода в `apps/{api,web}/src` + `packages/shared/src`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 65e7bb526b`, Batch 11: `263b1bab8b` + `d8d979a522` + `c0522137a6` + `65e7bb526b` + Batch 10):**
> - **✅ `65e7bb526b` (`ROT-037` + `ROT-044` в документах/портале/ЗТЛ/гарантиях):** SSOT `formatLabOrderCode` + `formatShortEntityCode` в `27` web-файлах (`CatalogPrimaryModals`, `useTaxPaymentsMapper`, `useDocumentsStudioModel`, `MobileDocumentMiniBlankCard`, `DocumentAuditClinicalLinksSection`, `useUkepSigningEngine`, `documentsTaxCertificate`, `patientCabinetMapper`, `useWarrantyCertificateBuild`, `useWarrantyPassportState`, `lab/*`, `LabOrderCardItem`, `useOrthopedicsChairsideActions`, `RadiologyModule`); фикс `"EYJVCM"` на HMAC-SHA256 в `labBarcodeQr.ts:113-126` (plain-токены и `DDL 0316` QR сохранены `[ПРОВЕРЕНО: ЧИСТО]`); `106/106 ×2, 6/6 mut` (осталось `9` хитов `ROT-037` в `apps/web/src`, в работе `00f73c4c`).
> - **✅ `d8d979a522` (СЭМД, пустые процедуры, чистка `043/у` в пресете, выровнены тест-сьюты):**
>   * **`useClinicalSemdState.ts`:** `selectedTooth` переведён с `46` на `null`, добавлен `createEmptySemdProcedure` (убран хардкод `"B01.065.001"`), неполные процедуры СЭМД помечаются в `clinicalPreflightClinicalSig.ts` / `EgiszXmlPreviewTab.tsx`.
>   * **`packages/shared/src/legal/clinicalPresets/anesthesiaAndGeneralConsents.ts:140`:** убран `043/у` → `"бумажной медицинской карты приёма"`.
>   * **Тесты документов:** `documentsSSOTSuite.test.tsx`, `documentsStudioSSOT.test.tsx`, `hardcodedYearsAndFakeInnRegression.test.tsx` выровнены (в `d8d979a522` — `7 suites ×2, 5/5 mut`).
> - **✅ `263b1bab8b` + `c0522137a6` (убраны фантомные актёры, реальное имя клиники в детском дипломе):** `templateRenderAndPreviewRoutes.ts`, `archiveAndPdfRenderer.ts`, `pediatricDiplomaRoutes.ts` (имя орг. из БД в `c0522137a6`), `outboxRowMapper.ts`, `JournalRecordsTable.tsx`, `JournalTableRow.tsx` (`phantomActorsEgiszFinanceEmergencyConsents6G.test.ts`, `documentsUkepSigning.test.ts`, `helium175AuditFixes.test.ts`, `pediatricRoutes.test.ts`).
> - **🟡 Открытые остатки (проверено на диске `2026-12-29`):**
>   * **Read-only аудит `043/у` в шаблонах/пресетах:** `packages/shared/src/legal/clinicalConsents/specializedAndRefusalConsents.ts:384` (`"Амбулаторная карта 043/у"`), `:547` (`"Приказ МЗ РФ № 834н / 043/у"`).
>   * **`EgiszRemdHubModal`:** `handleAddDiagnosis`, `handleAddProcedure`, `setSelectedTooth` объявлены в `useClinicalSemdState.ts:95,129,131` и прокинуты в `useEgiszRemdState.ts:186,191,193`, но не используются в UI (`EgiszRemdHubModal.tsx` — нет редактора СЭМД).
>   * **`#egisz-certificates`:** отсутствует в `resolveStudioOverlay` (`apps/web/src/router/routeResolver.ts:625-700`) и `WorkspaceOverlayStudio` (`packages/shared/src/navigation/workspaceRoutes.ts:25-138`), **`0` UI-кнопок открытия** (но смонтирован в `renderDocumentsAndSystemSurface.tsx:76,284`, `routeResolver.ts:931`, `modalOrchestratorStore.ts:306`) — в работе `1faa7510`!
>   * **`outboxRowMapper.ts:340-342`:** фантомы `id: ... || "patient"` и `birthDate: ... || "1990-01-01"` (в работе `ac0df818`!); `remdApiSubmissions.ts` (файл находится в `apps/web/src/components/egisz/packageSender/remdApiSubmissions.ts`, строка `:47` на диске — `docTypeNsiCode`, `"patient"` в `:47` не обнаружен — сверить!).
>   * **`ImplantPassportCard.tsx:186,189` + `OrthopedicPassportA4Modal.tsx:41` + `postOpEmergencyWizard.ts:184`:** `phantom-actor-fallback: 4 > 2` (роняет `scripts/tests/quality-ratchet.test.mjs:360`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 2da1607bd0`, Batch 10: `478619d26f` + `bdce8fc346` + `b1f49443f6` + `ed6573c577` + `7fe9bc791b`):**
> - **✅ `bdce8fc346` + `ed6573c577`:** **`СанПиН 2.6.1.1192-03` = `0` прод-хитов** (отменён `01.09.2025` → **`СанПиН 2.6.4115-25`**, `Приложение № 11` вместо № 4, `НРБ-99/2009` действует!; мигрированы `2` движка в `bdce8fc346` + `25` файлов в `ed6573c577`, снят `Vatech`/`Planmeca` fallback, замещён `K02.1` в `useClinicalSemdState.ts`, `printExtractTemplate.ts` и `MedicalRecordExtractDrawer.tsx`).
> - **✅ `478619d26f` + `bdce8fc346`:** убраны `043/у` и `стоматологического больного` из `8` радиологических движков + `patientTimelineEngine.ts` + бренд `Dente` в `planningReport.ts` (`271/271 ×2`).
> - **✅ `b1f49443f6` + `7fe9bc791b`:** снят фантом `"Врач-стоматолог"` в ИДС/памятке/выписке/PDF/Outbox (`PatientMemoPrintModal`, `VisitSummaryModal`, `ConsentItemRow`, `useConsentActions`, `useConsentAddendumActions`, `useConsentBackendSync`, `patientMemosAndPhoto`, `archiveAndPdfRenderer`, `outboxRowFormatter`, `pediatricDiplomaRoutes`, `templateRenderAndPreviewRoutes`).
> - **🟡 Открыто:** `JournalTableRow.tsx:110`, `A16.07.003.001` (`11` файлов), имплант гарантия (`10/5/24м`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 733a39daaf`, Batch 9: `94957bad96` + `9cc4802f56` + `47187a5c14` + `13b02412ea`):**
> - **✅ `94957bad96`:** в `ReportA4PrintableSheet.tsx:34-38` убран фантом `0.024` DAP и висящие `·` (пустая строка → `"— dGy*cm² [DAP]"`), `clinicTimezone` в смену/кошелёк. **Открыто:** `useReportStudioState.ts:81,95,128,136,144,152,160` (незакоммиченный diff `221a7ee5` по `dapDoseDgyCm2: 0.024`).
> - **✅ `47187a5c14` + `9cc4802f56`:** `OrthopedicPassportSpecsTable.tsx` очищен от `100% биосовместимо`/Chamfer (`OrthopedicPassportSpecsTable.test.tsx`); nullable lab batch/name (`labWarrantyAndA4Formatter.ts`) и `null` cert lot (`createCertificateRoute.ts`).
> - **✅ `13b02412ea`:** актуализированы коды `emrOrder804nProtocols.ts` (`.002/.008/B01`, `emrProtocolEngine.test.ts`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = ccb6a03272`, Batch 8: `5d29405c8f` + `bdc04628d0` + `527ca08adc` + `59b53248f0` + `303b7ae31e`):**
> - **✅ `bdc04628d0` + `59b53248f0`:** договорные гарантии — убраны безусловные обещания «пожизненной гарантии» и `DENTE VIP` across `shared`/`api`/`web`, динамический `2 года (клиника)`, поправлена мёртвая кнопка `WarrantyServiceMemoForm.tsx`.
> - **✅ `303b7ae31e` + `5d29405c8f` + `527ca08adc`:** nullable лаборатория/серия (убраны `ПАРТИЯ-`/`"б/н"`/`CAD/CAM` в `labOrderMarkInstalledDb`, `readCertificateRoutes`); SSOT `formatDoctorSpecialtyLabelForCda` + `SPECIALTY_LABELS`; 5-й срез печати (`МК-2026`/`DENTE`). **Открыто:** рассинхрон гарантии клиники на импланты (`10 лет` vs `5 лет` vs `24 мес` в `6` файлах incl. `contractClauses.ts`, `labWarrantyAndA4Formatter.ts`, `anesthesiaAndGeneralConsents.ts`, `WarrantyModalFooter.tsx`).
>
> **Предыдущий срез синхронизации `2026-12-29` (`HEAD = 327eea15e6`, Batch 6: `d4a7a33e43` + `327eea15e6` + `93477db098` + `6f5f15c160` + Batch 3):**
> - **✅ `d4a7a33e43` (`9b61180d`):** `addCalendarMonthsYmd`/`InClinicTz` SSOT (`packages/shared/src/time/clinicTime.ts`), `formatShortEntityCode` (`TreatmentPlanContractPrint.tsx`, `labWarrantyAndA4Formatter.ts`), `null` для неизвестных имплантов (`ImplantPassportCard.tsx`, `implantTorqueSpecs.ts`, `catalog.ts`), `contractsAndPrescriptionsMockPurity.test.ts` (`+46`).
> - **✅ `327eea15e6` (`eb154f7f`):** акты списания/утилизации `printDisposalAct.ts`, `printMaterialWriteoffAct.ts`, `clinicLegalInfo.ts`, `clinicalWriteoff.statutoryActs.test.ts`.
> - **✅ `93477db098` (`a900b4f8`) + `6f5f15c160`:** `MobileDocumentItemCard.tsx` и `MobileDocumentPreviewSheet.tsx` переведены на единые денежные форматтеры; `publicOrigin.ts` SSOT (`documents/{html,issue,signature}.ts`, `consents/index.ts`, `passportRoute.ts`).
> - **Открытые хвосты (`2026-12-29`):** `5` прод `.setMonth(` в `apps/api/src` (`manageDocumentsConsentsTool.ts:442`, `cronScheduleParser.ts:85`, `installationRoute.ts:724`, `createCertificateRoute.ts:65`, `implantPassport.pure.ts:77`) — в работе у `a43d6056`; `radiologyLegalWatermark.ts:250` — в работе у `Fixer-RadWarehouse-BlastRadius3`.
> - **Предыдущий срез (`HEAD = 16f39c65ab`, Batch 3: `7ad467bd2f` + `f52338bb17`, 1:1 архив `§7` → `88.2 → 26.2 KB`, `missingNonEmptyLines = 0`!):**
> - **✅ `7ad467bd2f` (`PkgB-Part1`, `14` ф.):** очищены дефолты ЭЛН и введена строгая UTC-арифметика дней (`dentalIcd10DurationNorms.ts`, `sickLeaveStateDefaults.ts`, `useSickLeaveFormState.ts`, `IncapacityPeriodCard.tsx`, `DiagnosisParametersFields.tsx`, `sickLeaveElnEngine.test.ts`).
> - **✅ `f52338bb17` (`PkgC`, `27` ф.):** `EgiszCertificatesHubModal.tsx`, `printFnsTaxTemplate.ts`, `useTelegramPortalCabinet.ts`, `CabinetAppointmentsTab.tsx`, `doctorPayslip*`, `renderDoctorShiftStatementHtml.ts`, `renderEncashmentStatementHtml.ts`.
>
> **Срез синхронизации `2026-12-28` (`7083cd8d06` — выдача гарантийного паспорта):** `warrantyPassportIssueHandler.ts` выполняет `auditMedicalAccessFromRequest` (`ISSUE_WARRANTY_PASSPORT`) атомарно внутри `runIssueTx(tx)` и санирует `500` через `publicApiErrorMessage` (убрана утечка `details: err.message`).
> **Срез синхронизации `2026-12-28` (`61102cf80c` — подписание дневника без утечки `500`):** в `apps/api/src/routes/diary/signingRoutes.ts`, `signing/diaryLockHandler.ts` и `signing/handleSigningError.ts` обработка `DiarySigningError` перенесена на `WeakMap` + `defineTenantMutation.onHandlerError` (строго после отката PG18 TX, добавлена ветка `PinRejected → 403`), а единый SSOT `sendDiaryNotSavedReply(reply)` убирает утечку `err.message` на `500 DiaryNotSaved` (также в `crud/diaryUpsertHandler.ts`).
> **Срез синхронизации `2026-12-28` (`#5 503aaf84` — очистка Класса B в печатных шаблонах и ИДС):** вычищены `E.max` / `Prettau` / `E.max Press` / `Bio-Oss` / `043/у` в `contractClauses.ts:426`, `templates/index.ts:267`, `orthoAndDiagnosticConsents.ts:56,86,173,182`, `patientMemosConsents.ts:107`, `templateGenerators.ts:357` (`OUTPATIENT_CARD_TEMPLATE:303-311` сохранён); синхронизированы `wave137StaffTasks.test.ts:99,313` (`documentTemplatesEngine` + `wave137` PASS `×2`). *Остаток вне волны:* `patientMemosConsents.ts:166,189,190` (`Cola/Fanta`, `Sensodyne/Biorepair/Elmex`, `Tooth Mousse/R.O.C.S.`), `contractClauses.ts:364,374` (`043/у`), `orthoAndDiagnosticConsents.ts:323` (`043-1/у`).
> *Ранее (`HEAD = e1f01f034c`):*
> - **Очистка не-SKU брендов в пресетах договоров и ИДС (`e1f01f034c` + свежий срез):** `packages/shared/src/legal/legalContractsAndConsents.ts`, `packages/shared/src/legal/clinicalConsents/surgeryAndImplantConsents.ts` и `packages/shared/src/legal/clinicalPresets/orthoAndProstheticConsents.ts:84` (`(Acry-Free)` → «безакриловые термопластичные материалы») очищены от коммерческих брендов без потери клинического смысла; в `apps/api/src/scripts/seedTemplates.ts:224,232,342` заменены `Acry-Free`/`Impregum`/`Ivoclar`/`Bausch`/`ClinCheck` с сохранением миграционного алиаса в `LEGACY_TEMPLATE_TITLE_ALIASES` (проверено `seedTemplatesAliases.test.ts`).
> - **Унификация `generateHtml` и фикс двойного `escapeHtml` (`8d37b87cdf`):** `primaryIntakePackage/generateHtml.ts ↔ primaryIntakePackagePrintEngine.ts` и `clinicalPackage/generateHtml.ts ↔ clinicalPackagePrintEngine.ts` сведены в единый SSOT (`titlePatientSuffix` + `escapeHtml`), убран двойной `escapeHtml` в `primaryIntakePackage/contractSheet.ts` (`41/41 ×2`, `4/4` мутантов убиты).
> - **Единый формат дат в ИДС и печатной карте (`@dental/shared` `normalizeDateOnlyString` + `formatDateRu`):** `apps/web/src/components/consents/consentTemplates.ts` (`formatConsentDateForDisplay` в 5 точках: `{{BIRTH_DATE}}`, `{{DATE}}`, `lines[]`, `generateMinorConsentPrintHtml`, `generateSingleConsentTemplatePrintHtml` — ISO → `ДД.ММ.ГГГГ`, ручной текст экранируется без потерь); `packages/shared/src/emr/recordPrint/recordMathFormatting.ts` (`formatPatientAge` через `parseStrictCalendarDate`: поддержка `YYYY-MM-DD` и `DD.MM.YYYY`, `0` `"NaN"`).
> - **Обновлено `2026-12-27` (`22d7c5b5` W4+W5 + `52039f52` W12 + `addd782fdb` + Fixer-WebKktFn):** `formatRecordDateDisplay` во всех 3 секциях медкарты; `RecordPassportTab.tsx:103` → `<DenteDateInput>`; **`visualSignatureStamp.ts`** (11 TZ РФ, `24→00`); **`formatClinicLicenseLine`** (`informedConsent1051nModules/constants.ts`: `FALLBACK_CLINIC_LICENSE_* = ""`, `0` `ЛО41-01137-77`), **`form043uRenderer.ts`**, **`ndfl/xmlBuilderCore.ts`**, **`sharedStyles.ts`**, **`cda/signature.ts`**, **`cadespluginFacade.ts`**, **`gostCmsPkcs7Engine.ts`** — `0` фейковых УЦ Минцифры / дат сертификата / московских лицензий в проде. **`DEFAULT_CLINIC_LEGAL_REQUISITES`** (`treatment-plans/engine/contracts/documentContracts.ts`), **`formsContractAndConsents.ts`** (`clinicOgrn`, `clinicLegalName`, `clinicWebsite`), **`informedConsent1051nModules/{schemas,consentPayloadGenerator,consentTextRenderer,refusalRenderer}.ts`**, **`radiationDoseSheetRenderer.ts`** — пустые дефолты `""` / пропуск `________________` (демо-реквизиты вынесены в `apps/web/src/utils/demoModeModules/demoClinicLegalRequisites.ts`); **`autoclaveJournalPrintHtml.ts`** — `"____ г."` для пустого бланка или реальный год из `clinicTimezone` (`blankDateOptions`). В `5` файлах `apps/web/src` (`clinicalPackage/helpers.ts`, `primaryIntakePackage/helpers.ts`, `surgicalOperationProtocol/helpers.ts`, `surgicalPackagePrintEngine.ts`, `ClinicalSupportModals.tsx`) лицензия `ЛО41-01137-77/*` и демо-реквизиты строго изолированы за `isDemoShowcaseMode()`.

