# 📄 Outpatient Documents, Legal Forms & PDF Lifecycle

> **Срез синхронизации `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57` — `B570` `6ed7393b52` ✅ + `Audit51-RO`):**
> - **✅ В `HEAD = a075257be3` (`Wave57`):** **`B570` (`6ed7393b52`)** — доработаны фильтры выданных документов и профильных медзаписей портала (`portalDocumentsRoutes.ts`, `portalProfileMedicalRecords.ts`, `portalProfileQueries.ts`), `pepSigner.ts`, эффективный черновик визита (`buildEffectiveDraft.ts`, `visitDraftCompleteHandler.ts`), подтверждён post-commit snapshot `pending_retry` (`signature.ts:820-827`) и `PORTAL_ALLOWED_DOC_KINDS` (`23` вида).
> - **🔴 Открыто (`Wave56/57`):** **`docTypeCode` `UI→БД→API→XML`** — `packages/shared/src/documents/ndfl/xmlBuilderCore.ts:204,242,655,723` (`|| "21"`) и `ndflXmlGenerator.ts:179,194` (`docTypeCode: "21"`); `Audit51-RO` — `timelineRoutes.ts:103,313-322,365` (`GET /portal` светит паспорт/СНИЛС/ИНН неклиническим ролям) и `patientMergeReconciliation.ts:89-125` (потеря `cross_org_emr_consents=revoked`); `recordAnamnesisHtml.ts:7,25` (`ё→е`, «ребёнок»/«приём» — сверка копирайта по `dente-editorial-copy`); `packages/shared/dist` протух.
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f202bd9dd6`, `DocsSync-Wave56` — `B561` `620c5b86e4` ✅, `B567` `9810500fea` ✅, `B574` `9e73e11dd8` ✅):*
> - **✅ В `HEAD = f202bd9dd6` (`Wave56`):** **`B561` (`620c5b86e4`, `14/14 mut`)** — снят слепой дефолт **`docTypeCode: "21"`** (`409/422`) в `familyFnsTaxService`, `taxDeduction*`, `useFnsTaxState`, `useUkepSigningEngine`, `documentsTaxCertificate`, починен импорт `resolveValidIanaTimeZone` в `taxCertificateEngine.ts`; **`B567` (`9810500fea`, `8/8 mut, 115/115 shared`)** — добавлен опциональный `verificationClass` в `documentIssueSignatureAttestationSchema`; **`B574` (`9e73e11dd8`)** — `DocumentsStudioFooter` `max-md:hidden`/`md:hidden` (убран дубль `data-testid`), `documentsStudio.css` в `@layer components`, удалён дубль `diplomaSheet.css` в `PediatricBraveryDiplomaPreview`.
> - **🔴 Открыто (`Wave56`):** `packages/shared/src/documents/ndfl/xmlBuilderCore.ts:204,242,655,723` (`|| "21"`) + `packages/shared/src/documents/ndflXmlGenerator.ts:179,194` (`docTypeCode: "21"`); `packages/shared/dist` протух (`123` устаревших, вкл. `B561`/`B567` shared-файлы!).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = 51fd27245b`, `DocsSync-Wave55` — `B555` `17bf268011` ✅, `B558` `04fa2bd2e9` ✅):*
> - **✅ В `HEAD = 51fd27245b` (`Wave55`):** **`PORTAL_ALLOWED_DOC_KINDS`** (`apps/api/src/routes/documents/query.ts:97-120` — белый список **`23` видов документов** для портала, строго `status === "issued"`, служебные журналы исключены); **420-ФЗ / ЕГИСЗ** (`statutoryForms.ts`, `statutoryLegalFormsService.ts` — остаются `draft` до подписания, дефолт биометрии `false`, явный чекбокс 420-ФЗ в `ConsentSignersRow.tsx`); **`taxXmlStatus`/`taxXmlWarning` + замороженный `GET /:id/tax-xml`** (в `issue.ts:345-389,476` и Docs Studio «Повторить XML» + `/audit-facts` гидратация, RFC5987 UTF-8 fallback, `clinicTimezone`); **post-commit snapshot `pending_retry`** (`signature.ts:820-827`); аудит доступа в `taxXml`/`ndfl`/`auditFacts`.
> - **🔴 Открыто / T.A.R.S. сверка (`DocsSync-Wave55`):** **`documentIssueSignatureAttestationSchema`** (`packages/shared/src/schemas/paymentRefundAndGeneratedDocSchemas.ts:465` + `signature.ts:566-570`) жёстко требует `z.literal(true)` на 4 полях аттестации. **Коррекция `T.A.R.S.`:** `documentsTaxCertificate.ts:115-127,151` УЖЕ парсит `resolvedPassportDocTypeCode` (`21/03/07/10/12/14` или `undefined`, на `:137` — `ogrn: clinicOgrn`). **`B560` (`ROT-AUDIT43-04`):** `0` писателей `6` полей `docTypeCode` в `taxCertificateEngine` vs `"21"` хардкоды + `ndflTaxService` без `tx` + `recordAnamnesisHtml` («прием»).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = da60af9aff`, `DocsSync-Wave54` — `B543+B548` `5d9eb29bed` ✅, `B549` `4c31c142a5` ✅, `B551` `b658e85987` ✅ + `Audit42-RO` & `Audit43-RO`):*
> - **🔴 Открыто из `Audit43-RO` (`Batch560`) + опровержения:** **`ROT-AUDIT43-04` [Major]** — `taxCertificateEngine.ts:755-762,806` ищет 6 полей `docTypeCode`, у которых **`0` писателей** в UI/API, тогда как 4 прод-файла хардкодят `"21"` (`useDocumentStudioSignAndIssue.ts:990`, `useFnsTaxState.ts:61`, `taxDeductionPayer.pure.ts:12`, `familyFnsTaxService.ts:582,917`), плюс `Math.round(it.amountKopecks)` (`:911`) и пустая `license.date` (`:1029`); **`ndflTaxService.ts:440-459,906,1003-1007,1388`** (без `tx` теряет `country_fiscal_codes`, `.toFixed(2) ₽`); **`recordAnamnesisHtml.ts:7,25`** («прием» → «приём», RU-only). **Опровержения `Audit43-RO`:** `auditFacts.ts:64`, `ndflCalculator.ts:87,202` и `taxXml.ts:349,374` **УЖЕ имеют `auditMedicalAccessFromRequest`** (снята устаревшая претензия `Audit42-RO` по 323-ФЗ!); **`executeIdempotentMutationTx` + `/pep-sms/verify` (`signature.ts:313-348`) `[ПРОВЕРЕНО: ЧИСТО]`** (4xx/429 не кешируются, `attemptCount` коммитится).
> - **✅ В `HEAD = da60af9aff` (`Wave54`):** **`B543` (`5d9eb29bed`, `9/10 mut`)** — `pepSigner`/`pepOtpService`/`pepOtpCore` и `budgetLinkHandler`/`budgetSigningService` (`Audit39` #1/#2); **`B549` (`4c31c142a5`)** — вывод `taxXmlStatus`/`taxXmlWarning` и `btn-retry-tax-xml` в `ConsentSignersRow.tsx:31,52,175-196`, `DocumentsStudioModal.tsx:182,549` и `useDocumentStudioSignAndIssue.ts:570-574,711-726` *(опровергает `Audit41-RO §3.1` «0 UI-читателей»!)*; **`B551` (`b658e85987`, `6/8 mut, M5/M8 SURVIVED defense-in-depth`)** — `signUkep.ts` (честный `signer_role` + `200 pending_retry` на `ENOSPC`), `taxCertificateEngine.ts` (строгий `docTypeCode`/`signatoryRole`/`requireSafeKopecksNumber`, `null` snapshot).
> - **🔴 Открыто (`Audit42-RO` `ROT-AUDIT42-06/12` + находки воркеров, `B555`/`B558`):** **`issue.ts:345-389`** (`taxXmlStatus = "unavailable"` при `taxXmlSourceSnapshot === null` — проверить гидратацию в UI при повторном открытии); **`statutoryForms.ts:162,244` + `statutoryLegalFormsService.ts:259,277,292,484-530,581-628`** (галочки 420-ФЗ и причина отказа ЕГИСЗ не пишутся в PG18, владелец `serviceCatalogItemId`, нет `countryCode === "RU"` гейта, `useDocumentStudioSignAndIssue.ts:304` хардкодит `allowClinicalPhotoBiometrics: true`); **портал/снимки/аудит:** `html.ts:119-127` & `pdf.ts:175-184,345,420` (портал видит черновики, fallback на `draftHtml`, `signerRole: "patient"`), `signature.ts:164,548,690,752,800` (`8→7`, авто-принятие ПЭП, post-commit штамп), `taxXml.ts:118-139,314-318` / `ndflCalculator.ts` / `auditFacts.ts` (нет `auditMedicalAccessFromRequest` и проверки `archived`, нет `encoding=utf-8` UI); **«Повторить XML»:** `useDocumentStudioSignAndIssue.ts:479,532,944,976,990,1012` (идёт в `POST` мимо замороженного `GET /api/documents/:id/tax-xml`, UTC `.slice(0,10)`, `docTypeCode: "21"`/`powerOfAttorneyNumber` не собираются в UI/БД — см. `useFnsTaxState.ts:61`, `ndflXml/types.ts:39`), `DocumentsStudioModal.tsx:306` (`toLocaleTimeString` без `clinicTimezone`), `useTaxDeductionCertificate.ts:39,58` (`filename*`). **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit42-RO`):** `documents/create.ts` и `void.ts` возвращают `4xx` до любых записей в БД; `pdf.ts:102` `buildTreatmentPlanPdfDispositionHeader` (`clinicTz` + RFC 5987).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = b32fc0b29c`, `DocsSync-Wave53` — `B542` `1cae33ec6b` ✅, `B539` `c50c7f89aa` ✅, `B546` `448d06edde` ✅ + `Audit41-RO`):*
> - **✅ В `HEAD = b32fc0b29c` (`Wave53`):** **`B542` (`1cae33ec6b`)** — гуманизация `ConsentPackageBatchBanner`; **`B539` (`c50c7f89aa`)** — мультивалютность `QuickClinicalInsertBar`; **`B546` (`448d06edde`)** — `printerAndSerialBridge` (sandbox/temp/CP866/POSIX) и юр-гейт сайта (`A40-29`). *(Также `7354c170fa` `Batch535` уже в `HEAD`!)*
> - **🟡 Сдано в WT (`Batch543`) / 🔵 В работе (`B548`):** `pepSigner`/`pepOtpService`/`pepOtpCore` (`Audit39` #2, `Batch543`); **`ROT-AUDIT41-11`** (`issue.ts:468-469` — `0` UI-читателей `taxXmlStatus`/`taxXmlWarning`, `signUkep.ts:532,564` `signerRole`/post-commit snapshot, `taxCertificateEngine.ts:478,788,893` `docTypeCode`/`signatoryRole`/`requireSafeKopecksNumber`, `B548`). **`SnilsOmsFields.tsx:14-69`** (СНИЛС/ИНН/13%, используется в `PatientInsuranceSection.tsx:6,80` — кандидат `jurisdiction/RU`).
>
> *Предыдущий срез синхронизации `2027-01-02` (`HEAD = f59bebb2c6`, `DocsSync-Wave52` — `7354c170fa` `Batch535` уже в `HEAD`!):*
> - **🟡 `Batch535` (сдан, `17/17 mut KILLED`, коммитится L1):** `documents/{issue,signUkep,taxCertificateEngine}.ts` (`Audit37-RO`); **новые хвосты:** `wave10` timebomb **`validTo: 2027-01-01`**, `batch417` (`26 !== 52`), `roles7And8` `marketer` **`403 vs 200`** (`documents/query.ts:222`).
> - **✅ Закрыто в `Wave52` (`d86fd0204f..f59bebb2c6`):** **`B525` (`f59bebb2c6`, `16/16 mut`):** `validateRussianInn`, черновик **КНД 1151156** + adult/relationship guard, не-`RUB` `CabinetTaxSheet/Tab`; **`B531` (`12a65f2d19`, `11/11 mut`):** `clinicTimezone`+locale в `TreatmentPlanContractSignatures`, `BigInt` в `actFinancialCalculations`; **`B532` (`e946c20853`, `9/9 mut`):** сохранён **`signatureSvg`** при `sms_otp`, вычищены `257/у` и `ФФД 1.2` из `clinicalTriageEngine` *(нужен rebuild `packages/shared/dist`!)*, 2FP `git rm` `signPortalConsentInCabinetApi`.
> - **🔴 Открыто (`Audit38/39-RO`):** **`Audit39-RO` Critical (`IN PROGRESS Batch543`):** **`pepSigner.ts:108-129,165-205,229` / `pepOtpService.ts:64,66,95` / `pepOtpCore.ts:81-106,154`** (`qr_touch`/`paper` без верификации, `enforceCooldown: false`, `0n → null` SHA-256, фейк `"127.0.0.1"`, UUID prefix match, `"sent"` вместо `"queued"`). **`Audit38-RO`:** `RadiologyModule` (`Form043`). Остаются открыты `Audit37-RO` (`documents/issue.ts`, `documents/signUkep.ts`, `taxCertificateEngine.ts`, `DocumentSmsSigningPanel.tsx`).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = 81c128f16e`, `DocsSync-Wave51` — `B509`, `B510`, `B515`, `B516`, `B519`, `B524` ✅ + `Audit35/36/37-RO`):*
> - **✅ `B524` (`6a77866270`):** закрыт `ROT-PORTAL-CONSENT-HTML-409` (HTML snapshot в `portalDocumentsRoutes`).
> - **🔴 Новое `Audit37-RO`:** `documents/issue.ts:365-372` (`status: "issued"` при сбое XML КНД 1151156), `documents/signUkep.ts:348-355` (fallback на клиентские поля сертификата при ошибке DER CMS), `taxCertificateEngine.ts:220` (`Europe/Moscow`), `DocumentSmsSigningPanel.tsx:167` (`+7 999 123-45-67`).
> - **✅ Закрыто в `Wave51`:** **`B516` (`5cac6b5439`):** `clinicTimezone` в справках 3-НДФЛ (`documentsTaxCertificate.ts`), убран `.limit(1)` чужой партии в `warrantyPassportHandler`; **`B519` (`0430c8ca99`):** потолок **НДФЛ код 01 = `150 000 ₽`** (скрыт для не-RUB), `17` ф. visit/contract/act/schedule (без хардкода `RUB`/`+7`/`toLocaleString`); **`B509` (`f27a4c7b80`):** `ReceiptPrint` → `vat_22` 2026 & `VAT_RATE_LABELS_RU`; **`B510` (`c698b28002`) & `B515` (`a2718ec9b9`):** `D-W3b` закрыт.
> - **🔴 Открыто (`Audit36-RO`):** **`ROT-PORTAL-CONSENT-HTML-409` [Blocker]** (`portalDocumentsRoutes.ts:302-322` пишет `issued` без snapshot → `409` в просмотрщике), **`ROT-PORTAL-TAX-AND-UKEP-HONESTY` [Major]** (`CabinetTaxSheet.tsx:274` фейк «Подписано УКЭП клиники», `portalTaxCertRoutes.ts` пустой ИНН + `renderClinicalExtractHtml` без `orderBy`), **`TreatmentPlanTab.tsx:194-200`** (13% без лимита 150к и без `sessionToken`); хвост `DIARY_043_DRAFT` = **`6 ф. / 7 х.`** (`apps/web/src` non-test).
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — `B441` `6bee23dd7d` ✅, `B446` `fff5cca1de` ✅, `B453` `c84856343a` ✅ + `Audit26-RO`):**
> - **✅ Закрыто в `Wave46`:** **`B441` (`6bee23dd7d`, `4/4 mut`)** — zero-DDL `clinic.legal.tax_office_code`, фикс бага Drizzle `jsonb` leading-zero, 5-ступ. прогрессивный `BigInt` НДФЛ с 0-drift балансировкой и межгодовыми предупреждениями; **`B446` (`fff5cca1de`, `5/5 mut`)** — блок голого `admin` и перезаписи подписанного дневника не-подписантом; **`B453` (`c84856343a`)** — сохранены `GET /api/settings/branding` (`brandingRoutes.ts:14-31`, `stampUrl`) и `GET /api/licensing/status` (`licensingRoutes.ts:35-38`), подтверждены `registrar` `settings.read`/`finance.write` (`permissionMatrix.ts:196,198`).
> - **🔴 Открыто из `Audit26-RO` & Hard Locks:** печатные формы с `.toFixed(2) ₽` и пропусками `ё` (`shiftClosingActTemplate.ts:41-64` `12` вызовов, `printDisposalAct.ts:79,82`, `printMaterialWaybill.ts:70`, `printMaterialWriteoffAct.ts:89,92`, `patientMerger.ts:142`); расхождение `medlegalRbac.ts:294` (`=== "solo_doctor"`) vs `cashboxAccessGuard.ts:23-26` (`{"solo_doctor", "one_chair"}`); `DDL 0365+` `tax_office_code`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 58209cc9f0`, `DocsSync-Wave45` — `B443` `58209cc9f0` ✅, `B448` `da5cd24a94` ✅ + `Audit25-RO`):*
> - **✅ Закрыто в `Wave45`:** `B443` (`58209cc9f0`: `pepOtpCore` scope к целевой сущности, `signingEngine` блок `in_clinic_kiosk + sendSmsLink`, `signingAndEvidenceRoutes` `channel` mismatch + `5× requireStaffToken: true`, `cryptoProNativeRoutes.ts:347-353` уже был `allowClinicTokenWithoutStaff: false, requireStaffToken: true`, `DOCUMENT_DRAFT` replay, `hashtextextended` & `16 MB` preview); `B448` (`da5cd24a94`: снят `clinicToken` с части роутов `templates`/`outpatient`/`warranty`).
> - **🔴 Остатки (`B448` + `Audit25-RO`):** `templateRenderAndPreviewRoutes.ts:182` и `documents/{html,pdf,query}.ts` (`extractPortalPatient`, `allowClinicTokenWithoutStaff: true`), `ClinicLicenseInputs.tsx:41-52` (`type="text"` вместо `DenteDateInput`), `formNumber: "043/у"` в `documentStateHydrator.ts:67` / `useDocumentMedicalCardValues.ts:145` / `usePatientIntakeLogic.ts:404` (свести с `medicalCardCatalogData.ts:56`); `0` видимых UI-утечек шифров в `apps/web/src` (`Audit25-RO`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B417` `ebb07e337f` ✅, `B420` `e44641004f` ✅, `B434` `d90f4e5777` ✅ + `Audit17`/`22`/`24-RO`; фиксер `Batch449`):**
> - **🔴 Критический стык `B417` (`Audit24-RO` `ROT-B417-UKEP-FAKE-VALIDTO`, уточняет заметку `Audit22` по `signUkep.ts`!):** `useUkepSigningEngine.ts:168-169` фабрикует `validFrom`/`validTo` (`+365d`) при отсутствии дат от CryptoPro, а **`signUkep.ts:318-323`** вызывает `validateCertificateStatus` **ДО** `extractGostCmsMetadata(derBuffer)` (`:355-369`) — просроченный сертификат проходит как действительный на год! Плюс `useTreatmentContractActions.ts:306` дублирует `postUkepDocumentSignature` без `encodeURIComponent`, `submitUkepSignature.ts:9-15` без `certificateIssuer`/`signedAt`; `useUkepSigningEngine.ts:75,85,108,209-213` (двойной вызов `detectCryptoPro`, UTC-сдвиг даты, `staffFullName: ""`); `consentIntegrityHash.ts:198..228`; `braveryDiplomaGenerator.ts:238` (`Math.random()`); при `401/403` без `staffToken` нужен CTA «Ввести PIN врача». Копирайт `useUkepSigningEngine`/`useTreatmentContractActions`: **`7.5/10`** (убрать слово-штамп результата).
> - **✅ Закрыто в `Wave44`:** **`B417` (`ebb07e337f`, `14/14 mut`, запушено в `origin/main`!)** (`requireStaffToken` + DER CN в `signUkep`, `DentePrintEngine`/OTP под брендом клиники, печать офлайн-черновиков и честные ошибки; хвост `taxOfficeCode` [`useEgiszRemdState.ts:119`, `familyTaxBatchEngine.ts:98`] → **`B441`**, signing/SanPiN хвосты → **`B443`**); **`B420` (`e44641004f`)** (remote OTP + `FOR UPDATE` signing packet, межгодовой гард НДФЛ); **`B434` (`d90f4e5777`, `18/18 mut`)** (3-фазная идемпотентность CryptoPro sign строго вне PG TX, RBAC-first + eviction).
> - **🔴 Открыто из `Audit22` / `Audit17`:**
>   - **Critical:** **`DOCUMENT_DRAFT` офлайн-очередь теряется** (`useDocumentStudioSignAndIssue.ts` `5` вызовов → `syncConflictResolver.ts:9` маппит в `"visit"`, `endpoint` игнорируется); **`tax_office_code` Layer-0 PG18 gap** (`ndflXmlGenerator.ts:149-151`, `fnsSchema1151156.ts:387`, `taxDeductionCorrectionService.ts:78-82`, API игнорирует `clinicProfile.taxOfficeCode`).
>   - **Major:** `pepOtpCore.ts:101-109,217-229` (OTP не привязан к `targetEntityType/Id`); `signingEngine.ts:183,238` + `signingAndEvidenceRoutes.ts:849` (`in_clinic_kiosk + sendSmsLink: true`, доверие `body.channel`); `signature.ts:258` (`"Код ПЭП DENTE"`); `useDocumentsStudioModel.ts:422` (`"Врач-стоматолог терапевт"`) и `:430-450` (смешивает прошлые годы при пустом `yearSummary`); `cryptoProNativeRoutes.ts:305,309,461-505,876-885` (слепая подпись без `documentId`+`documentKind`, `clinicToken`, `debug → 403`); `formulaHtmlRenderer.ts` (`#0284c7`, `uppercase`); `DocumentsView.tsx` (`subTab`); `templateRenderAndPreviewRoutes.ts:832` (`БЛ-${randomInt}`).
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit22`/`24-RO`):** `void.ts`, `taxXml.ts`, `html.ts`, `templateRenderAndPreviewRoutes` sanitize, `formulaHtmlRenderer:40` XSS fixed, `signingAndEvidenceRoutes` `clinicBrand`/OTP/`FOR UPDATE`, `useDocumentsStudioModel` `taxOfficeCode`, `Idempotency-Key` авто-инжект `apiAuthFetch.ts:428-433`, `Math.random()` в `cryptoProCliEngine.ts`/`consentIntegrityHash.ts` только в комментариях. *(Прежний маркер `signUkep.ts` переоткрыт `Audit24-RO` выше.)*
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B421` `4ac9f67c0c` ✅, `B424` `f459b7e121` ✅, `B429` `8794e7c7ea` ✅ + `B417` ожидает коммита):*
> - **✅ Закрыто в `Wave43`:** **`B429` (`8794e7c7ea`, `10/10 mut`)** смонтировал **`DiaryRequiresResignBanner`** в `VisitEmkTab`/`VisitEmkCompletionSection`, `MedicalRecordStudioModal`, `RecordDiariesTab` и `CryptoProSigner` (закрыт UI-пробел `requiresResign` из `B413`!) и выровнял прогрессивный НДФЛ в `doctorPayslipHtmlExporter.ts`; **`B424`** пробросил `taxOfficeCode` в `useDocumentsStudioModel.ts`, `useFnsTaxState.ts`, `useEgiszRemdState.ts`, `familyTaxBatchEngine.ts`; **`B421`** перевёл `forms043_1u.ts` на `Missing → []` и `BigInt`.
> - **🔴 Открыто (`taxOfficeCode` Layer-0 PG18 gap):** `taxDeductionPrepareService.ts:51-58` (`409 TaxOfficeCodeMissing`), `packages/shared/src/documents/ndflXmlGenerator.ts:149-151` (`cleanClinicInnDigits.slice(0, 4) : "0000"`), `taxDeductionCorrectionService.ts:78-82` (`"7700"`).
> - **🟡 Ожидает коммита:** **`B417`** (`signUkep`, `DentePrintEngine`/`signingAndEvidenceRoutes`, `useDocumentStudioSignAndIssue`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B418` `f310d100e9` ✅, `B411` `4964ce9987` ✅, `B409` `1e70494c89` ✅ + `B417` ожидает коммита + `Audit12`):*
> - **✅ Закрыто в `Wave42`:** `B418` (`DocumentsView` CSS/офлайн-очередь/i18n); `B411` (экранирование HTML формулы и `sanitizePrintHtml`); `B409` (CryptoPro preflight `403`/SNILS/`0o700`).
> - **🟡 Ожидает коммита:** **`B417`** (`signUkep`, `DentePrintEngine`/`signingAndEvidenceRoutes`, `useDocumentStudioSignAndIssue`).
> - **🔴 Открыто `Audit12` + хвосты:** `ROT-RBAC-CLINIC-TOKEN` в `documents/void.ts:44,76-114`, `documents/taxXml.ts:63,115-160`, `documents/signature.ts:166-205` (SMS ПЭП на любой `phone`), `cryptoProNativeRoutes.ts:305,309,461-505`; `ROT-MEDLEGAL-OTP` (`signingAndEvidenceRoutes.ts:698-775`); `ROT-NDFL-XARY` (`ndflTaxService.ts:622,812,829-838`); `taxOfficeCode` в `useDocumentsStudioModel.ts`.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = cb8a86cb03`, `DocsSync-Wave41` / `Batch412` — `Audit07` `READ-ONLY`):*
> - **🟡 (а) В активном фиксе роя `B417` (`Audit07`, `НЕ запушен`):** **`signUkep.ts:138,236,369`** (`allowClinicTokenWithoutStaff: true` пропускает неклинические документы мимо матрицы ролей, фантомный подписант `"Врач-стоматолог"`/`"Бухгалтер"` в штампе УКЭП, org-only replay; *порядок `403 → PKCS#7` на `:190-296` уже ЧИСТ!*); **`DentePrintEngine.ts:529` & `signingAndEvidenceRoutes.ts:505`** (брендинг `"DENTE"` / SMS `"DENTE"`); **`useDocumentStudioSignAndIssue.ts:206-252,272,341,396,433,452,465,575,624`** (ложный `success` при `!res.ok` на `pdn_consent`/`egisz_refusal`, тупик печати в офлайне, коллизии номеров `ДОГ-.../ИВА` и `СПР-.../001`, `clinicInn.slice(0,4)`).
> - **🔴 (б) Очередь `P1/P2` (`Audit07`):** **XSS `ROT-DOCS-XSS-FORMULA-TITLE`** (`formulaHtmlRenderer.ts:37` неэкранированный `${title}` + `templateRenderAndPreviewRoutes.ts:36-44,61-63` `PRE_RENDERED_HTML_TEMPLATE_TOKENS` без `sanitizePrintHtml`); `warrantyPassportHandler.ts:43-52` (локальный allowlist ролей мимо `PERMISSIONS`); `cryptoProCliEngine.ts:686-699` (PIN в argv, tmp без `mkdtemp`/`0o600`, `rawError` пути в логах) + `cryptoProNativeRoutes.ts:435-464,479-483` (`isCryptoProInstalled` до `403`, нет `idempotency_keys`, не передаётся `isMedicalWorker`, пустой `allowedSnils`); `signUkep.ts:300-310` (доверие `validFrom`/`validTo` из body до DER CMS); `templateRenderAndPreviewRoutes.ts:832` (случайный `"БЛ-*"`); `06-print-a4.css:445-449` (обесцвечивание рамок в `#e2e8f0` при печати из Dark Mode); `formulaHtmlRenderer.ts:27-79` (синий `#0284c7` / `rounded`); `documentAutonomyConstants.ts:39-46` (только 6 статусов → утечка EN ключей); **`ROT-CONTRACT-DECREE-659-VS-736`** (`RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md` §5.1 `ПП РФ № 736` vs `contractAndActTemplates.ts:347-352` `№ 659` с `2026-09-01`); `ROT-QR-0316-WP-PREFIX` (`WP-<org>-ЛО-<year>-<num>` до выпуска сертификата).
> - **✅ `[ПРОВЕРЕНО: ЧИСТО]` (`Audit07`):** `signUkep.ts:190-296` `403 → PKCS#7`; `sanitizeClinicLogoUrl`; `0316` baseline QR compat; A4 white-sheet shield в 3 SSOT; `taxXml.ts` `Windows-1251`. *(Не открывались: `signature.ts` после `:120`, `signingAndEvidenceRoutes.ts` после `:800`, `quadrantRenderer`/`formulaLegendRenderer`/`fdiPediatricRenderer`.)*
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = d1feb2c019`, `DocsSync-Wave36` / `Batch358` — `B342`, `B343`, `B345`, `B350`, `B351`, `B353`, `B354` ✅ поверх `Wave35`):*
> - **✅ `fc020bcff3` (`B342`, `8` ф., `8/8+1/1 mut`) · `be9851db1b` (`B353`, `10` ф., `10/10 mut`) · `df6d6dfc45` (`B350`, `14` ф., `8/8 mut`) · `f0ea8ab442` (`B351`, `32` ф., `8/8 mut`) · `9e8c641025` (`B345`, `23` ф., `11/11 mut`) · `1b33178102` (`B343`, `11` ф., `10/10 mut`) · `3a5b14eec0` (`B354`, `11` ф., `9/9 mut`):** последние `setUTCMonth`/`setMonth` и `5` гарантийных `+180d` (`api`/`web`) → **`0/0`**, CRLF/NUL reject в `publicOrigin.ts`; убраны `DENTE`/`БД`/`...` в паспорте гарантии и HTML (`warrantyCertificateHtml.ts:58` динамическая буква `clinicEmblemLetter`), последние `3` не-демо имени клиники (`web_stomat_nondemo → 38f/45h`); `ConsentScopeMismatchBanner` + `pediatricModal` (`28 → 0`); дебренд `templateGenerators`, `patientTimelineEngine` (`clinicTimezone`) и `patientRelationshipsSchema`.
> - **🟡 Открыто (`Wave36`, `HEAD = d1feb2c019`):** `readCertificateRoutes.ts:90,122-123,208,227` жёсткие `120/24` мес; `pdnComplianceAndLnaService.ts` `setUTCFullYear` (WT `B352`); `warrantyCertificateHtml:58` (добив WT `B355`); `consentsCardStyles.ts:14-15`; `web_stomat_nondemo` (`38f/45h`); `web_ooo_pure_nondemo` (`8f/9h`); `web_g_moskva_nondemo` (`9f/15h`); `api_plus_180` (`1f/1h` `reputationShieldEngine.ts`); `telegramCareRequestsAndCallbacks.ts:165,205` (`1f/2h` `actorUserId: null`).
>
> 📦 **Архив 1:1 (`Batch412`, `2026-12-31`):** срезы `Wave35..2026-12-27` перенесены без потерь (`missingNonEmptyLines = 0`) в [`.agents/_archive/DOCUMENTS_LIFECYCLE_ARCHIVE.md`](./_archive/DOCUMENTS_LIFECYCLE_ARCHIVE.md). В рутинной работе архив **НЕ читать**!

> 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [⚖️ Стандарт документов РФ (.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md)](file:///C:/Clinic_MVP/dental-crm/.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md) | [📚 Портал Документации (docs/README.md)](file:///C:/Clinic_MVP/dental-crm/docs/README.md)
Здесь описан жизненный цикл медицинских, юридических и финансовых документов в DENTE CRM: Карта приёма, ИДС (1051н), Рецепты (107-1/у), Справки ФНС (КНД 1151156), Договоры, Акты выполненных услуг (804н), электронные подписи (ПЭП / УКЭП КриптоПро) и безбарьерная печать (Мандаты 8e и 8n). Все печатные формы строго подчиняются [Стандарту документов РФ](file:///C:/Clinic_MVP/dental-crm/.agents/RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md).

---

## 🎯 СТРАТЕГИЧЕСКИЙ ПРИОРИТЕТ №1: СОЛО-ВРАЧ И НЕБОЛЬШАЯ КЛИНИКА (1–3 КРЕСЛА, МАНДАТ 8n)

> 🎯 ДО БОЛЬШИХ СЕТЕВЫХ КЛИНИК НАМ ЕЩЁ РАСТИ И РАСТИ!
> 
> Наш главный пользователь — соло-врач на аренде кресла (ИП, самозанятый) и небольшая клиника на 1–3 установки.
> 1. Вся документарная цепочка ориентирована на нулевое трение: моментальная печать договора со строками `_____` без 403 Forbidden, печать карты Карта приёма со штампом «ЧЕРНОВИК» на любом этапе, отсутствие требований обязательного ассистента или согласования начмеда.
> 2. Закон отсутствия тупиков (Zero Dead-Ends): отсутствие подключенного модуля УКЭП КриптоПро или ЕГИСЗ не блокирует выдачу пациенту бумажных бланков с синей подписью врача.

---

## 🧭 1. Политика безбарьерной печати и свободы черновиков (Мандат 8e)

В частной стоматологической клинике администратор и врач не должны наталкиваться на системные запреты при оформлении документов пациента.

### 🛡️ Нормативные инварианты:
1. Печать бланка договора до приёма пациента (Регистратура без 403-ошибок):
   * Регистратор имеет право распечатать официальный договор на оказание платных медицинских услуг (Постановление Правительства РФ № 736) с суммой 0 ₽ и строками прочерков `_______` для ручного заполнения паспортных данных пациентом до врачебного осмотра.
   * Система НИКОГДА не блокирует печать договора отсутствием заполненного плана лечения или отсутствием прикрепленного ассистента.
2. Печать Карта приёма и смет в любой момент (Черновик vs Подписано):
   * Врач имеет право распечатать Форму Карта приёма, дневник визита, план лечения или предварительную смету на любом этапе приёма:
     * Приём в процессе (isDraft: true / status: "draft"): Документ печатается с полупрозрачным водяным знаком под углом -32° `«ЧЕРНОВИК»` и статусной плашкой `«ЧЕРНОВИК (ПРИЁМ НЕ ЗАКРЫТ)»`.
     * Приём завершен (status: "signed" / "completed"): Документ печатается со штампом `«ПОДПИСАНО ВРАЧОМ»` и реквизитами цифровой подписи (УКЭП).
3. Версионный аудит («Исправленному верить»):
   * Отсутствуют необратимые 24-часовые блокировки на исправление карты. При необходимости внесения клинических уточнений врач нажимает «Редактировать дневник».
   * Каждое сохранение инкрементирует счетчик ревизий `revisionCount`. При печати выводится юридическая отметка: `«ИСПРАВЛЕННОМУ ВЕРИТЬ (РЕДАКЦИЯ N)»` с фиксацией ФИО врача, даты и времени правки.
4. Автоматизированная верификация жизненного цикла ЭМК:
   * Полный жизненный цикл протокола SOAP, валидация формулы FDI (11–48 / 51–85), частичные черновики, подписание ПЭП и генерация печатных бланков A4 покрыты 20 тестами в [`apps/api/src/tests/clinical/clinicalEmrLifecycle.test.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/tests/clinical/clinicalEmrLifecycle.test.ts).
   * Подробный реестр проверок и 4-состоятельных визуальных пруфов зафиксирован в [`docs/testing/CLINICAL_EMR_TEST_REGISTRY.md`](file:///C:/Clinic_MVP/dental-crm/docs/testing/CLINICAL_EMR_TEST_REGISTRY.md).

---

## 📋 2. Реестр официальных форм и документов системы

DENTE CRM компилирует и хранит следующие классы официальной документации РФ:

### 1. Карта приёма (Медицинская карта стоматологического пациента)
* Нормативная база: Приказ Минздрава России от 15.12.2014 № 834н (Код формы по ОКУД 3108805).
* Состав разделов:
  * Паспортная часть: ФИО, пол, дата рождения, возраст (лет/месяцев), паспортные данные, СНИЛС, полис ОМС/ДМС, телефон, адрес регистрации и проживания, лечащий врач.
  * Анамнез жизни и заболевания: соматическая патология, аллергологический анамнез, гепатит/ВИЧ, перенесенные вмешательства, прием антикоагулянтов/бисфосфонатов.
  * Стоматологический статус: прикус, состояние слизистой оболочки рта (СОПР), десневых сосочков, височно-нижнечелюстного сустава (ВНЧС).
  * Зубная формула (FDI 11–48): кариес (C), пульпит (P), периодонтит (Pt), пломба (Pl), коронка (K), имплантат (Импл), корень (R), отсутствующий (A).
  * Индексы: КПУ/DMFT (интенсивность кариеса), CPITN/PSR (пародонтальный скрининг ВОЗ по 6 секстантам).
  * Дневники визитов (SOAP): Subjective (жалобы), Objective (локальный статус, ЭОД в мкА, перкуссия), Assessment (диагноз МКБ-10), Plan/Procedure (протокол лечения, анестезия, материалы, рекомендации).

### 2. Информированные добровольные согласия (ИДС) по Приказу Минздрава РФ № 1051н
* Нормативная база: Ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ, Приказ Минздрава России от 12.11.2021 № 1051н.
* Канонические шаблоны:
  * `CONSENT_THERAPY` (ИДС-01-ТЕР): лечение кариеса, пульпита, периодонтита, эндодонтия, эстетическая реставрация.
  * `CONSENT_SURGERY_IMPLANT` (ИДС-02-ХИР): простое и сложное удаление зубов, синус-лифтинг, костная аугментация, дентальная имплантация.
  * `CONSENT_ORTHODONTICS` (ИДС-03-ОРТ): лечение брекет-системами, элайнерами, ретенционный период.
  * `CONSENT_ORTHOPEDICS` (ИДС-04-ОРТОПЕД): несъемное (коронки, виниры, мосты) и съемное протезирование.
  * `CONSENT_HYGIENE_BLEACHING` (ИДС-05-ГИГ): ультразвуковой скейлинг, Air-Flow, глубокое фторирование, клиническое отбеливание.
  * `CONSENT_ANESTHESIA` (ИДС-06-АНЕСТ): местная инфильтрационная, проводниковая и интралигаментарная анестезия.
  * `CONSENT_PERSONAL_DATA` (СОГЛ-ПД-152): согласие на обработку персональных данных (ФЗ № 152-ФЗ).
* Динамическая подстановка переменных: `{{PATIENT_NAME}}`, `{{BIRTH_DATE}}`, `{{PASSPORT}}`, `{{DOCTOR_NAME}}`, `{{CLINIC_NAME}}`, `{{DIAGNOSIS_ICD}}`, `{{TOOTH_NUMBERS}}`, `{{DATE}}`.

### 3. Рецептурные бланки (Приказ Минздрава РФ № 1094н / 4н)
* Форма № 107-1/у: Стандартный рецептурный бланк на лекарственные препараты общего назначения:
  * Антибиотики широкого спектра (Амоксиклав / Аугментин 875/125 мг, Ципролет 500 мг).
  * Нестероидные противовоспалительные средства (Нимесил 100 мг, Ибупрофен 400 мг, Кеторол 10 мг).
  * Антисептики и ротовые ванночки (Хлоргексидин 0.05%, Мирамистин 0.01%).
* Форма № 148-1/у-88: Препараты предметно-количественного учета (ПКУ).
* Форма № 148-1/у-04(л): Льготные рецепты.
* Быстрые клинические сеты (DENTAL_FAST_PRESCRIPTION_SETS):
  * «После удаления / хирургии» (Амоксиклав + Нимесил + Супрастин).
  * «Противовоспалительный» (Ибупрофен + Хлоргексидин).
  * «Антисептический / полоскания» (Мирамистин + Стоматофит).

### 4. Справка об оплате медицинских услуг для ФНС (КНД 1151156)
* Нормативная база: Приказ ФНС России от 08.11.2023 № ЕА-7-11/824@, пп. 3 п. 1 ст. 219 НК РФ.
* Кодификатор видов лечения:
  * Код услуги 01: Обычное стоматологическое лечение (терапия, гигиена, удаление, несложное протезирование). Совокупный лимит социального налогового вычета — 150 000 ₽ (возврат до 19 500 ₽).
  * Код услуги 02: Дорогостоящее стоматологическое лечение (Постановление Правительства РФ № 458: дентальная имплантация, костно-пластические и реконструктивные операции на челюстях). Сумма вычета не ограничена (возврат 13% от полной суммы расходов).
* 1-клик генерация: Автоматическая группировка оплат пациента за налоговый период, подстановка ИНН, паспортных данных налогоплательщика и формирование печатного бланка КНД 1151156 со штрихкодом.

### 5. Договоры, сметы и акты выполненных услуг (Приказ 804н)
* Договор на платные медицинские услуги: Двусторонний/трехсторонний договор с пациентом / заказчиком (родителем).
* 3-уровневая презентационная смета: План лечения (Эконом / Оптимум / Премиум) со скрытием микро-расходников (`isMicroConsumable`).
* Акт выполненных услуг: Формируется автоматически при закрытии приёма по услугам Номенклатуры 804н с фиксацией гарантийных сроков и срока службы.

---

## 🔐 3. Электронная подпись и целостность документов

```mermaid
graph LR
    A[HTML Шаблон с контекстом] --> B[Векторная подпись ПЭП пациента]
    B --> C[Подпись УКЭП врача ГОСТ 34.10]
    C --> D[Генерация SHA-256 хэша документа]
    D --> E[Фиксация в generated_documents.issuedSnapshotSha256]
    E --> F[Защищенный PDF / Экспорт XML CDA в ЕГИСЗ]
```

### 1. Простая электронная подпись (ПЭП) пациента:
* Реализована через векторный графический планшет (`InformedConsentModal.tsx`, `signaturePadMath.ts`).
* Захват координат точек пера/пальца с расчетом скорости (`calculatePointVelocity`) и динамической толщины штриха (`calculateStrokeWidth`).
* Формирование векторного SVG (`exportSignatureToSvg`) и растрового Base64 PNG.
* Альтернативный контур: отправка 4-значного OTP-кода по SMS / мессенджеру с фиксацией номера телефона, IP-адреса и отметки времени.

### 2. Усиленная квалифицированная электронная подпись (УКЭП) врача:
* Интеграция с криптопровайдером КриптоПро CSP (ГОСТ Р 34.10-2012 / ГОСТ Р 34.11-2012) через браузерный плагин `cadesplugin` или виртуальный крипто-мост.
* Извлечение личных сертификатов врача (`getPersonalCertificates`), подписание Base64 дайджеста документа (`signBase64WithCertificate`).
* Формирование синего штампа электронной подписи:
  * Номер сертификата, владелец (ФИО врача), срок действия сертификата, хэш подписи.

### 3. Гарантия неизменности (SHA-256 Snapshot Locking):
* При переходе документа в статус `issued` система вычисляет хэш SHA-256 полного скомпилированного HTML-документа:
  ```typescript
  const issuedSnapshotSha256 = crypto.createHash("sha256").update(compiledHtml, "utf8").digest("hex");
  ```
* Хэш сохраняется в таблице `generated_documents` вместе с метаданными аттестации подписи `DocumentIssueSignatureAttestation` (ID пользователя, роль, IP-адрес).
* Любая попытка изменить выданный документ нарушает соответствие хэша и отвергается системой.

---

## 🖨️ 4. Серверный конвейер печати и конвертации HTML-to-PDF

Серверный генератор (`apps/api/src/routes/documents/sharedDocUtils/archiveAndPdfRenderer.ts`) использует Chromium-совместимый движок браузера в безголовом (headless) режиме:

### ⚙️ Этапы выполнения:
1. **Сбор контекста (`resolveDocumentRenderContext`):** Загрузка реквизитов организации, лицензии клиники, паспортных данных пациента, истории визита и расчетных сумм.
2. Компиляция HTML: Внедрение стилей ГОСТ Р 7.0.97-2016, шрифтов PT Astra Serif / PT Astra Sans (метрические аналоги Times New Roman / Arial для свободного распространения в РФ), штампов и водяных знаков.
3. **Поиск исполняемого файла (`findPdfBrowserPath`):**
   * Windows: `C:\Program Files\Microsoft\Edge\Application\msedge.exe` или `C:\Program Files\Google\Chrome\Application\chrome.exe`.
   * Linux: `/usr/bin/chromium-browser` или `/usr/bin/google-chrome`.
4. Запуск процесса печати:
   ```bash
   msedge.exe --headless=new --disable-gpu --run-all-compositor-stages-before-draw --print-to-pdf-no-header --print-to-pdf=/tmp/output.pdf /tmp/input.html
   ```
5. Валидация целостности PDF:
   * Проверка минимального размера файла ($\ge 512$ байт).
   * Проверка 4-байтовой сигнатуры заголовка: `pdf.subarray(0, 4).equals(Buffer.from("%PDF"))`.
6. Очистка временных файлов: Удаление временных HTML-файлов из изолированной директории.

---

## 🏛️ 5. Интеграция с ЕГИСЗ (РЭМД / ФРЭМД СЭМД 834н)

Карта приёма и протоколы приёмов поддерживают выгрузку в Федеральный реестр электронных медицинских документов (РЭМД ЕГИСЗ):
* Формат: структурированный медицинский документ CDA R3 XML по валидированной схеме Минздрава России.
* Автоматическое маппирование диагнозов МКБ-10, кодов услуг Номенклатуры 804н, СНИЛС врача и пациента, OID медицинских организаций по реестру ФРМО.
* Подписание присоединенной/отсоединенной электронной подписью УКЭП в формате CMS/PKCS#7.

---

> 📦 **Архив 1:1 (Batch 3, 2026-12-29):** закрытые логи Red Team Инквизиции и 4-State Visual Proof `§7` (бывш. `L164–L479`) перенесены без потерь в [`.agents/_archive/DOCUMENTS_LIFECYCLE_ARCHIVE.md`](./_archive/DOCUMENTS_LIFECYCLE_ARCHIVE.md). В рутинной работе архив НЕ читать.

## 🔗 6. Перекрестные ссылки на архитектурные документы

* **[INDEX.md](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md)** — Главный индекс документации DENTE CRM.
* **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Клинические правила, одонтограмма, эндодонтия, пародонтология, RVG и СанПиН 3.3686-21.
* **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** — Полный реестр клинических шаблоны приёма по МКБ-10, пакетов услуг 804н и СанПиН.
* **[BILLING_AND_FINANCE.md](file:///C:/Clinic_MVP/dental-crm/.agents/BILLING_AND_FINANCE.md)** — Идемпотентность оплат, семейные балансы и касса 54-ФЗ.
* **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Каталог Fastify API эндпоинтов клинического и финансового контуров.
* **[FRONTEND_VIEWS_MAP.md](file:///C:/Clinic_MVP/dental-crm/.agents/FRONTEND_VIEWS_MAP.md)** — Карта представлений фронтенда и компонентов React.
