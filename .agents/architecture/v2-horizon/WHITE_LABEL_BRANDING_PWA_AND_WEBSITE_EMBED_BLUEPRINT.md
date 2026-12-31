# Оформление под брендом клиники, мобильные приложения и встраивание на сайт (`BL-1..BL-5`)

> **Статус:** Архитектурный чертёж (объединяет разрозненные контуры `F10-B` и `G1` в единую систему).
> **Срез `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B417` `ebb07e337f` ✅, `B420` `e44641004f` ✅ + `Audit21`/`23`):** в `B417` выровнены `DentePrintEngine`/OTP под брендом клиники и `clinicBrand` (с сохранением в `B420` signing packet). **Открыто (`Audit21`/`23`):** `deploy/services/booking-server/public/patient/manifest.json:6-8` (`#0f172a` / `#0284c7` / `"54-ФЗ"`), `booking/index.html:667` (`ReferenceError: clearNotice`), `patient/sw.js:24-35` (кэш PHI `/api/portal/data` без logout wipe), `booking-server/package-lock.json` отсутствует; **DDL `0365+`:** `0332 theme_color '#0F766E'`. **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit21`):** `apps/website` (`siteCatalog`/`legalDocuments`/`PartnerCabinetIsland`/`SelfServiceCheckoutIsland`).
> *Предыдущий срез `2026-12-30` (`HEAD = d3ecc3352a`, `DocsSync-Wave20` — `B175` + `B184` + `B186` + `B190` ✅):*
> - **✅ `f8405ae013` (`Batch175`, `9/9 mut`, `5/5 ×2`):** `#0f766e` на `apps/web/public/manifest.json`, `manifest.webmanifest`, `apps/web/index.html`, `offline.html`, `android/app/src/main/res/values/styles.xml`, `tier1-feature-coverage.test.ts:892`.
> - **🟡 Остаётся DDL:** `apps/api/drizzle/0332_g1_m7_whitelabel_pwa_push_and_migration_trojan.sql:11` (`DEFAULT '#0D9488'` → `'#0F766E'`, ждёт решения владельца).
>
> *Предыдущий срез `2026-12-30` (`HEAD = da32d733e5`, `DocsSync-Wave19` — `B162` ✅ + `Wave18`):*
> - **✅ `e3f052b40c` (`Batch162`, `11/11 mut`, `@dental/shared` rebuilt):** Layer-0 `#0f766e` в `packages/shared/src/settings/domains/clinicBranches.ts` и `packages/shared/src/whitelabel/contracts.ts`.
> - **🟡 Открытые хвосты (`Wave19`):** `apps/api/drizzle/0332_g1_m7_whitelabel_pwa_push_and_migration_trojan.sql:11` (`DEFAULT '#0D9488'` → нужна DDL-миграция на `'#0F766E'`, ждёт решения владельца); `apps/web/public/manifest.json:13`, `apps/api/src/tests/e2e/tier1-feature-coverage.test.ts:892`, `android/app/src/main/res/values/styles.xml:6` в `HEAD` всё ещё `#0d9488` (`B175` в работе).
>
> *Предыдущий срез `2026-12-29` (`HEAD = c435e18f2a`)*
> - **✅ `c435e18f2a` (`9` ф., `+413/-35`):** `PublicBookingLinkPanel.tsx` и `BookingLinkShareCard.tsx` генерируют `/embed/:slug/booking` с origin-checked `DENTE_EMBED_RESIZE` snippet (`brandingQuickWinsAndEmbed6G.test.tsx`). *Открытый хвост:* 4-State PNG развёрнутого блока `BookingLinkShareCard`.
> - **✅ `c72fde3aa1` (`13` ф.):** вынесены SSOT `DEFAULT_CLINIC_MOBILE_APP_*` в `packages/shared/src/whitelabel/contracts.ts`, подключены в `ClinicMobileAppAndLicenseCard.tsx`; нейтральные пресеты в `ClinicGeneralInfoSection.tsx`.
> - **✅ `f28dfcde6d` (`PkgA`, `15` ф., `+925/-47`):** (1) разблокирован `/embed` `<iframe>` с COEP-free порталами (`apps/web/nginx.conf`, `deploy/rf-prod/Caddyfile`, `edgeProxyFrameContract.ts`); (2) добавлен `/p/:slug/` резолвер (`publicPortalRoute.ts`, `PublicPortalSurfaceContainer.tsx`, `TopLevelSurfaceRouters.tsx`, `routeResolver.ts`, `publicPortalRoute.test.ts`); (3) fail-close APK queue (`apkBuilderService.ts`); (4) `PublicBookingWidget.tsx`, `bookingEmbedDispatchUtils.ts`, `publicBookingHandlers.ts`, `waveG1G3G4AndM7.test.ts`, `whitelabelBrandingQuickWins6G.test.ts`, `brandingQuickWinsAndEmbed6G.test.tsx`.
> - **✅ `b1327ea76c`:** `apps/api/src/routes/whitelabel/whitelabelRoutes.ts` (`500` leak → `publicApiErrorMessage(err, 500)`).
> - **Открытые хвосты (`2026-12-29`):** `apps/api/src/routes/whitelabel/whitelabelRoutes.ts:496-497` (`#0D9488`/`#F8FAFC` fallback в GET + preserve цвета при падении GET; *уточнено с `:525-526` по диску*), `e9ec720d` закрыл clean-clone warn `apps/api/src/lib/publicOrigin.ts` (`6` импортов в API вкл. `whitelabelRoutes.ts:20`) и Sber open-redirect (`sberbankEcomAdapter.ts` `[ПРОВЕРЕНО: ЧИСТО]`), остаток — `deploy/rf-prod/.env.prod.example` (`DENTE_PUBLIC_ORIGIN`/`PUBLIC_APP_ORIGIN`/`PUBLIC_APP_URL`/`APP_URL`/`DENTE_ALLOWED_PUBLIC_ORIGINS`), `apps/web/src/tests/bookingPolicyAndPatientState6G.test.tsx:112` vs `BookingAntiSpamCard.tsx:60` (`"Минимум часов до приёма"` vs `"Когда закрывать запись"`), `BookingLinkShareCard` (4-State PNG развёрнутого блока).
> - **`[ПРОВЕРЕНО: ЧИСТО]` (`Scout 843faefb`):** `bookingEmbedDispatchUtils:116-237`, `manifestBuilderService:38-60`, `lifecycleHooks:115-128`, `licensingRoutes:118`.
>
> **Дата:** `2026-12-27 (Wave 3, HEAD = 00f41f7d16 → a9b0f39be8)` | **`00f41f7d16`**: `buildSmartMobileShortName` вынесен в SSOT `packages/shared/src/utils/strings.ts`, `whitelabelRoutes.ts` обновлён. **`29020f5766`**: восстановлен `canReadMobileAppSettingsRole` в `ClinicMobileAppAndLicenseCard.tsx`. **`3592eedcd2`**: тема в `7` локалях + `.dente-rtl-mirror-icon`. *Ранее (`18:15`):* `HEAD = 81d9bdd7b2` (`BL-1..BL-3` quick wins запушены в `83e6f59fe7`; **`branding-quickwins` R2 принят и запушен в `81d9bdd7b2` (`flash ACCEPT 9.7/9.7`)**; в `BL-2` остаётся серверный `/public/booking/:slug`, а `ClinicBrandingAndSaveBar.tsx:35,43` — в работе у `6708168e`!) | **Актуальный DDL:** `0359` (следующий свободный слот — `0360`).
> **Живой статус quick wins (`83e6f59fe7` + `81d9bdd7b2`):** выполнены BCP-47 `lang`/`dir` (`ar-AE → rtl`), WCAG-контраст монограммы, fail-closed `DENTE_WHITELABEL_STORAGE_DIR` в prod, `0` `"receipt@clinic.local"` (4 адаптера эквайринга → `400 ACQUIRING_FISCAL_INVARIANT_ERROR`), `useConsentContextBuilder.ts` (`0` `"DENTE"`/`ЛО41-`, `formatClinicDate`), `CSP frame-ancestors` строго на `/embed/*`, `postMessage` origin validation, `PublicBookingLinkPanel.tsx` (убран фолбэк `"Клиника DENTE"`), `ClinicBrandingUploadCard.tsx` (`PLACEHOLDER_CLIPPED 3→0`, `"https://site.ru/file.png"`), `BookingLinkShareCard.tsx` (`INPUT_VALUE_CLIPPED → 0`, `UI_TEXT_LEAK_UUID=0` через `<details>`, `gapBeforeDividerPx=20`, `8` PNG `docs/proofs/branding-quickwins/`). **Не реализованы и остаются в `BL-2`/`BL-1`:** серверный `/public/booking/:slug` и передача `publicSlug` в `PublicBookingLinkPanel.tsx`, а также замена устаревшего `"PNG или SVG"` в `ClinicBrandingAndSaveBar.tsx:35,43` (`6708168e`).
> **Связанные документы:** [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md), [`08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md`](./08H_INTEGRATIONS_ECOSYSTEM_RF_CIS_GLOBAL_OUT_OF_THE_BOX.md), [`08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md`](./08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md), [`GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md`](./GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md), [`UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md`](./UI_TOOLKIT_COMPLETION_AND_DESIGN_SYSTEM_BLUEPRINT.md), [`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](./06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md).

Клиника один раз задаёт название, логотип, цвета, контакты и адреса своих сайтов — и эти данные без повторного ввода автоматически работают на всех 7 поверхностях: внутри рабочей программы, в печатных документах А4, в сообщениях пациентам, в мобильном приложении для пациентов, в мобильном приложении для сотрудников, в окне онлайн-записи на сайте и на собственном адресе вида `lk.myclinic.ru`.

---

## 1. Живой аудит кода: что уже есть и где оно разорвано (`HEAD = 17636c9f4f`)

Не проектируем дубли с нуля — в репозитории уже работают два полезных ядра (`F10-B` и `G1`), но они не связаны друг с другом и с интерфейсом настроек, а три критических канала сломаны на стыке сервера и фронтенда.

### 1.1. Три несвязанных хранилища бренда

| Контур | Живые файлы | Где хранится | Главный разрыв |
|---|---|---|---|
| **A. Оформление документов и портала (`F10-B`)** | [`clinicBrandingService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/settings/clinicBrandingService.ts), [`brandingRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/settings/brandingRoutes.ts), [`ClinicBrandingProvider.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/providers/ClinicBrandingProvider.tsx) | `organizations.workspace_feature_flags.brandingV1` + зеркало в `clinics` (`brand_logo_url`, `stamp_image_url`, `portal_accent_hex`) + 4 ключа `clinic_settings_v2` (`clinic.brand.*` в `packages/shared/src/settings/domains/clinicBranches.ts:31,40,123,132`) | В `apps/web/src/components/settings/` **ноль** вызовов `ClinicBrandingProvider` и `saveClinicBrandingSettingsApi`. `ClinicBrandingAndSaveBar.tsx:31-45` в `SettingsClinicLegalSection.tsx:67` прячет 2 текстовых поля ссылок внутрь свёрнутого `<details>`. Загрузчик `ClinicBrandingUploadCard.tsx:279` смонтирован только в `features/settings-onboarding/sections/clinic/ClinicAndBranchesSection.tsx:76`. |
| **B. Мобильное приложение (`G1`)** | [`g1M7WhiteLabelAndMigration.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/g1M7WhiteLabelAndMigration.ts#L19-L62), [`whitelabelRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/whitelabel/whitelabelRoutes.ts), [`manifestBuilderService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/manifestBuilderService.ts), [`iconSlicerService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/iconSlicerService.ts), [`apkBuilderService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/apkBuilderService.ts) | Таблица `clinic_mobile_apps` (`clinic_slug`, `app_name`, `short_name`, `theme_color`, `background_color`, `icon_source_storage_key`, `android_package_id`, `rustore_url`, `vapid_public_key`) | Полностью оторвана от `clinicBrandingService.ts` и `ClinicBrandingProvider.tsx`. `ClinicMobileAppAndLicenseCard.tsx:314-315` при сохранении подставляет фиксированные `#0D9488` и `#F8FAFC` — в карточке нет выбора цвета, загрузки логотипа и превью иконки. |
| **C. Локальный кэш печати** | [`documentBrandingStore.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/documentBrandingStore.ts#L135), [`DentePrintHeader.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/print/DentePrintHeader.tsx) | `Zustand persist` (`dente_doc_branding_v1`) в `localStorage` браузера | Третий источник правды: может расходиться между компьютерами регистратуры и кабинетами врачей. |

### 1.2. Доказанные разрывы, из-за которых брендинг и виджет не работают у живой клиники

1. **Заблокированный `<iframe>` для сайтов клиник:** [`BookingLinkShareCard.tsx:53`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/booking/BookingLinkShareCard.tsx#L53) выдаёт клинике HTML-код `<iframe src="${bookingUrl}" width="100%" height="700"...>`, но **все три слоя** блокируют его отображение:
   - [`lifecycleHooks.ts:127,207`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/serverModules/lifecycleHooks.ts#L127) — `X-Frame-Options: DENY` и `Content-Security-Policy: frame-ancestors 'none'`;
   - [`apps/web/nginx.conf:16,26,48,55`](file:///C:/Clinic_MVP/dental-crm/apps/web/nginx.conf#L16) — `X-Frame-Options: DENY` и `frame-ancestors 'none'`;
   - [`deploy/rf-prod/Caddyfile:21,23`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/Caddyfile#L21) — `X-Frame-Options: DENY` и `frame-ancestors 'none'`.
   - При этом в [`bookingEmbedDispatchUtils.ts:125`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/booking/engine/bookingEmbedDispatchUtils.ts#L125) уже есть `postMessage` (`DENTE_BOOKING_COMPLETED`), но с небезопасным `targetOrigin: "*"`, без авто-подстройки высоты (`ResizeObserver`) и без `<script>`-загрузчика.
2. **Ссылка на запись показывает красивый адрес, а копирует сырой UUID:** [`BookingLinkShareCard.tsx:36-46`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/settings/booking/BookingLinkShareCard.tsx#L36-L46) подменяет UUID на транслитерированный слаг только в поле предпросмотра (`displayPreviewUrl`), а в буфер обмена копирует исходный `bookingUrl` с UUID.
3. **Несуществующий маршрут `/p/:clinicSlug/`:** [`manifestBuilderService.ts:44`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/manifestBuilderService.ts#L44) ставит `start_url` и `scope` равными `/p/${clinicSlug}/`, [`patientPushService.ts:292`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/pwa/patientPushService.ts#L292) пытается регистрировать [`sw-patient.js`](file:///C:/Clinic_MVP/dental-crm/apps/web/public/sw-patient.js) на этот `scope`, но ни [`publicPortalRoute.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/lib/publicPortalRoute.ts), ни [`TopLevelSurfaceRouters.tsx`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/router/TopLevelSurfaceRouters.tsx), ни [`routeResolver.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/router/routeResolver.ts) не разбирают путь `/p/:clinicSlug/`. При запуске из корня `scope` падает на `/`, и два портала разных клиник на одном домене не изолированы.
4. **Неподключённая витрина `clinic_mobile_apps` в портале:** в `apps/web/src/components/portal/` **ноль** живых вызовов `table-tent`, `icon-180` и `icon-192` вне тестов.
5. **Отрезанная мультиязычность манифеста PWA:** [`packages/shared/src/whitelabel/contracts.ts:111-112`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/whitelabel/contracts.ts#L111-L112) и [`manifestBuilderService.ts:55-56`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/manifestBuilderService.ts#L55-L56) закрепляют `lang: z.literal("ru")` и `dir: z.literal("ltr")` — это ломает `es-ES`, `en-US`, `kk-KZ`, `uz-Latn-UZ`, `de-DE` и правое направление `ar-AE`.
6. **Сборка Android без обработчика очереди:** [`apkBuilderService.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/apkBuilderService.ts) честно отказывается подделывать APK без PKCS12-ключа (`signing_key_missing`) и создаёт заготовки `twa-manifest.json`, `AndroidManifest.xml`, `assetlinks.json`. Но [`whitelabelRoutes.ts:659`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/whitelabel/whitelabelRoutes.ts#L659) вызывает `enqueueClinicApkBuild` без `externalRunner`, а в `apps/api/src/` **ноль** потребителей статуса `"queued"` — задача висит в очереди бесконечно. Роуты `.well-known/assetlinks.json` и `.well-known/apple-app-site-association` отсутствуют (`0` совпадений в `apps/api/src/routes/portal/` и `deploy/`).
7. **Ноль поддержки своих доменов (`custom_domain` / `on_demand_tls`):** по всему репозиторию `0` совпадений `on_demand_tls`, `allow-domain`, `customDomain` и `custom_domain`. В [`deploy/rf-prod/Caddyfile`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/Caddyfile) прописаны только 10 статических поддоменов `*.dentecrm.ru`.
8. **Сжатие логотипа до 48–140 px:** [`ClinicBrandingUploadCard.tsx:28`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/features/settings-onboarding/sections/clinic/ClinicBrandingUploadCard.tsx#L28) ограничивает `MAX_DATA_URL_LENGTH = 1950`, потому что [`clinicBrandingService.ts:89`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/settings/clinicBrandingService.ts#L89) режет `logoUrl` до `2000` символов. При этом загрузчик принимает `image/svg+xml` (`:148`), хотя бэкенд отвергает `data:image/svg+xml` (`:100`). Кроме того, [`iconSlicerService.ts:35-38`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/iconSlicerService.ts#L35-L38) без `DENTE_WHITELABEL_STORAGE_DIR` пишет PNG во временный `os.tmpdir()`, который очищается при перезапуске контейнера.
9. **Нехватка контраста в монограмме иконки:** `clinicBrandingService.ts:183-196` проверяет WCAG `>= 4.5:1`, а [`iconSlicerService.ts:165`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/whitelabel/iconSlicerService.ts#L165) всегда рисует белый текст `#FFFFFF` поверх любого `themeColor` — светлый фирменный цвет клиники делает буквы нечитаемыми.

### 1.3. Карта хардкода бренда для перевода на единый профиль клиники

| Поверхность | Файлы и строки в `HEAD` | Что сейчас захардкожено | Целевое поведение |
|---|---|---|---|
| **Заголовок вкладки и вход** | `apps/web/index.html:12,18,238`, `apps/web/src/i18n/dictionaries/*/common.ts:2`, `apps/web/src/components/auth/AuthHub.tsx:168`, `apps/web/src/components/auth/staffPinPad/StaffPinPadContainer.tsx:14`, `apps/web/src/appModules/AppNavigationShell.tsx:313` | `"DENTE"`, `"Dental CRM \| Управление клиникой"`, `appName: "DENTE"` во всех 7 локалях | До входа на домене клиники — имя из предпросмотра (`public` конфиг); после входа — `displayName` клиники (при пустом — нейтральный запасной вариант). |
| **Статический манифест и Service Worker** | `apps/web/public/manifest.webmanifest:3-4,15`, `apps/web/public/sw.js:465` | `"DENTE Dental CRM"`, `"DENTE"`, `icon.svg`, push-заголовок `"DENTE CRM"` | Для `/p/:slug/` и `/staff/:slug/` — динамический манифест и заголовок уведомления с `displayName` клиники. |
| **Юридические и клинические бланки А4** | `apps/web/src/components/documents/clinicalPackage/helpers.ts:15-19`, `primaryIntakePackage/helpers.ts:18-25`, `surgicalOperationProtocol/helpers.ts:30-32`, `surgicalPackagePrintEngine.ts:184-188` | Дублирующиеся фолбэки `"ООО «Стоматологическая клиника ДЕНТЕ»"`, `"ЛО41-01137-77/00584930"` (под `isDemoShowcaseMode()`, но размазаны по 4 файлам) | Один общий строитель реквизитов из `legalName`, `licenseNumber`, `legalAddress`, `stampUrl` (вне демо — честные прочерки для печати). |
| **Утечка вне демо в согласиях** | `apps/web/src/components/visit/consents/hooks/useConsentContextBuilder.ts:32,48,51` | Строка `:32` **без** `isDemoShowcaseMode()` подставляет `"Стоматологическая клиника «DENTE»"`; `:48` держит `ЛО41-01137-77/00368421` под `isDemo`; `:51` форматирует дату без `clinicTimezone` | Перевести на единый профиль клиники; при пустом имени — прочерк, даты — через `clinicTimezone`. |
| **Подвал печатных форм А4** | `apps/web/src/components/print/DentePrintEngine.ts:483,529` | `"Документ сформирован в DENTE · Электронная верификация подлинности"` | Скрывать упоминание платформы при `hidePoweredByDente = true` на старших тарифах. |
| **Чеки эквайринга** | `apps/api/src/services/acquiring/{alfaBank,tbankEacq,tochkaBank,yookassaV3}Adapter.ts` (`:138,:216,:319,:157`) | `"receipt@clinic.local"` при пустом email пациента | Брать `receiptFallbackEmail` из профиля клиники (реальный рабочий ящик для чеков) либо явно требовать email/телефон согласно правилам провайдера. |
| **SMS и шаблоны сообщений** | `apps/api/src/services/communications/bridges/messengerBridgeFactory.ts:58,513`, `templateEngine/templateDictionary.ts:71` | Ключ `integrations.sms.sender` оторван от `displayName`; пример `"DENTE2026"` | Связать с профилем бренда: проверенное буквенное имя отправителя для SMS отдельно от `displayName` для WhatsApp/Telegram/MAX/Email. |
| **Окно программы для Windows** | `electron/main.cjs:567,674`, `electron/src/ctViewerBridge.cjs:320,460`, `electron/src/secondDisplayController.cjs:15,70` | `"DENTE Dental CRM — Desktop Standalone"`, `"DENTE 3D MPR Студия КТ"` | После входа вызывать `setTitle` с `displayName` клиники; кэшировать имя и иконку локально для офлайн-старта. |
| **Системные интеграции и логи** | `apps/web/src/services/telephony/CallKitBridge.ts:71`, `apps/web/src/services/logging/clientLogger.ts:541,582` | `"DENTE Dental CRM"` | В `CallKitBridge` передавать `displayName` клиники; в технической телеметрии оставить название платформы. |

---

## 2. Единый контракт: 1 место настройки → все 7 поверхностей

### 2.1. Разделение имён (критично для законов и вёрстки)

Нельзя смешивать юридическое название с витринным в одном поле `name`:

| Поле | Ограничение | Где используется | Пример |
|---|---|---|---|
| `legalName` | до 200 знаков | Договор, акт, ИДС, справка ФНС, кассовый чек, реквизиты | `ООО «Эстетик Дент»` |
| `displayName` | 2–60 знаков | Шапка CRM, портал пациента, окно записи, заголовок вкладки, Electron, Email/мессенджеры, ТВ-табло | `Эстетик Дент` |
| `shortName` | 2–12 знаков | Подпись иконки на экране «Домой» iOS/Android (без обрезки `…`) | `Эстетик` |
| `smsSenderId` | до 11 лат. символов | Зарегистрированное у оператора имя отправителя SMS | `EstetikDent` |
| `localizedNames` | `{ "es-ES": ..., "en-US": ..., "kk-KZ": ... }` | Мультиязычные порталы, памятки и окна записи по `patient.preferred_locale` | `{ "en-US": "Esthetic Dent" }` |

### 2.2. Канонический профиль бренда (`ClinicBrandProfile`)

- **Медиа-файлы (без мыла в `1950` символов!):** логотип светлой темы (`logoLightAssetId`), логотип тёмной темы (`logoDarkAssetId`), квадратная иконка 512×512 для приложения (`appIconAssetId`), оттиск печати (`stampAssetId`), факсимиле подписи (`signatureAssetId`). Хранение — в постоянном объектном хранилище (`DENTE_WHITELABEL_STORAGE_DIR` / S3) с версионным хэшем в URL (`?v=<rev>`), а не в `os.tmpdir()` и не в `localStorage`.
- **Цвета и автоматическая проверка читаемости:** `primaryHex` + `backgroundHex` с автоматической проверкой контраста `>= 4.5:1` (переиспользуем `resolveWcagBrandPalette` из `clinicBrandingService.ts:183-196` и распространяем её на `buildDefaultMonogramSvg`!). Если клиника выбрала слишком светлый фирменный цвет (например, жёлтый `#fde047`), система подбирает тёмный текст `#0f172a` для кнопок/иконки либо мягко предлагает более глубокий оттенок, а для **тёмной темы** строит отдельный безопасный акцент `inkAccentDark` (по примеру `DARK_MODE_INK_ACCENTS` в `ClinicBrandingProvider.tsx:287-293`), чтобы кнопки не слепили неоном.
- **Контакты и реквизиты:** телефон, email (в том числе `receiptFallbackEmail`), адрес, часы работы, сайт, соцсети/мессенджеры, номер медицинской лицензии. **Филиальный слой:** каждый филиал наследует профиль организации и может переопределить только адрес, телефон, часы работы и короткое имя филиала (единый логотип и цвет сети сохраняются автоматически).
- **Тарифная настройка:** `hidePoweredByDente` (убирает строку «Работает на платформе…» из подвала А4, окна записи и портала на старших тарифах).

### 2.3. Карта распространения на 7 поверхностей

```mermaid
flowchart LR
    SSOT["1 экран настройки<br/>ClinicBrandProfile (PG18)"] --> W["1. Рабочая программа<br/>(шапка, вкладка, цвета)"]
    SSOT --> P["2. Печать А4 и ИДС<br/>(legalName, логотип, печать)"]
    SSOT --> M["3. SMS / WhatsApp / MAX / Email<br/>(smsSenderId, displayName)"]
    SSOT --> PA["4. Приложение пациентов<br/>(/p/:slug/ + Web Push + Mini App)"]
    SSOT --> SA["5. Приложение сотрудников<br/>(/staff/:slug/ + отдельный вход)"]
    SSOT --> EMB["6. Встраивание на сайт<br/>(запись, врачи, прайс, фото, QR)"]
    SSOT --> D["7. Свой домен и Windows<br/>(lk.myclinic.ru, заголовок окна)"]
```

---

## 3. Мобильные приложения для пациентов и сотрудников: честная 2-уровневая схема

Не обещаем клинике «собственное приложение в App Store за 5 минут и 0 ₽» — это невозможно из-за правил Apple и Google.

### Уровень 1 — сразу, 0 ₽, без ожидания модерации (95% клиник)

1. **Отдельные устанавливаемые веб-приложения (два независимых `scope` и две разные иконки!):**
   - **Для пациентов:** `/p/:slug/` → `GET /api/portal/:slug/manifest.webmanifest?v=<rev>`, `start_url: "/p/:slug/?source=pwa"`, `scope: "/p/:slug/"`, иконки `180/192/512/512-maskable` PNG из `iconSlicerService.ts`, сервисный воркер `sw-patient.js` (0 кэширования `/api/*` и медкарт).
   - **Для сотрудников:** `/staff/:slug/` → `GET /api/staff-app/:slug/manifest.webmanifest?v=<rev>`, `start_url: "/staff/:slug/?source=pwa"`, `scope: "/staff/:slug/"`, отдельная подпись (`shortName` + «Команда» или отдельная цветовая метка), быстрый вход по PIN/биометрии.
   - Обязательно добавить `lang` и `dir` из активной локали клиники (`ru-RU`/`es-ES`/`en-US`/`kk-KZ`/`uz-Latn-UZ`/`de-DE`/`ar-AE`), сняв жёсткий `z.literal("ru")` в `contracts.ts:111-112`!
2. **Превью ссылок при отправке в Telegram, WhatsApp и VK:** лёгкий серверный ответ HTML для `/p/:slug/`, `/book/:slug/` и `/get-app/:slug/` отдаёт настоящие `<title>` и OpenGraph теги (`og:title`, `og:description`, `og:image` на сгенерированную картинку `1200×630` с логотипом и цветом клиники) до запуска React — тогда ссылка от клиники в чате выглядит как фирменная карточка, а не «Dental CRM | Управление клиникой».
3. **Уведомления и мессенджеры:** Web Push (iOS 16.4+ с установленной иконкой на экран «Домой», Android Chrome/Яндекс Браузер) со строгой очисткой врачебной тайны (`webPushService.ts`, ст. 13 323-ФЗ — только время визита и `displayName` клиники), плюс привязка того же портала как Telegram Mini App и MAX Mini App.

### Уровень 2 — нативная публикация в магазинах (клиники и сети от 10 кресел)

- Генератор фирменного пакета под **Capacitor** (нативный доступ к камере, пушам RuStore/FCM/APNs, биометрии — в отличие от простого TWA из текущего `apkBuilderService.ts`, который годится только как облегчённая обёртка для Android).
- Внешний сборочный воркер забирает задачи `queued` (закрываем дыру `whitelabelRoutes.ts:659`), подписывает ключом самой клиники и публикует `.well-known/assetlinks.json` (Android App Links) и `.well-known/apple-app-site-association` (iOS Universal Links).
- **Жёсткое юридическое ограничение Apple (`App Store Review Guidelines 4.2.6` и `4.3`):** Apple отклоняет шаблонные приложения для разных бизнесов, загруженные с одного общего аккаунта разработчика поставщика. Поэтому сборка `.ipa` для App Store и `.aab` для Google Play / RuStore **всегда** публикуется **в собственных developer-аккаунтах самой клиники** (оплата ежегодного взноса Apple \$99/год и прохождение модерации — на стороне клиники; мы готовим пакет сборки и пошаговую инструкцию). На малых клиниках `1–5` кресел честно рекомендуем Уровень 1.

---

## 4. Встраивание на свой сайт и свой домен (`Tilda / WordPress / Битрикс / Webflow / Taplink`)

Клиника не должна нанимать программиста: в настройках она добавляет адрес своего сайта (`https://myclinic.ru`), выбирает нужный блок и вставляет одну строчку кода.

### 4.1. Два безопасных способа вставки

1. **Окно в странице (`<iframe>` + авто-высота):**
   - Специальные маршруты `/embed/:slug/{booking,doctors,pricelist,portfolio}` — **без** навигации CRM, **без** `staffToken` и **без** кук сотрудников.
   - На `/embed/*` отключается `X-Frame-Options: DENY` и выставляется точный заголовок `Content-Security-Policy: frame-ancestors 'self' https://myclinic.ru https://www.myclinic.ru` из списка проверенных доменов клиники (`allowed_embed_origins`). Все остальные экраны CRM (`/`, `/#shift`, `/api/*` кроме публичного API) сохраняют строгий `frame-ancestors 'none'`.
   - `ResizeObserver` внутри окна шлёт родительской странице `{ type: "DENTE_EMBED_RESIZE", height }` строго на разрешённый `targetOrigin` (заменяем `"*"` из `bookingEmbedDispatchUtils.ts:125`!), чтобы на Tilda и WordPress не было двойного скролла.
2. **Лёгкая кнопка-загрузчик (`<script async src="https://app.dentecrm.ru/embed/v1/widget.js" data-clinic="ulybka" data-mode="popup"></script>`):**
   - Размер до `8 КБ` gzip, без внешних библиотек; привязывается к кнопкам с `data-dente-open="booking"`, открывает аккуратную панель записи и сам пробрасывает метки рекламы (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `referrer`) в заявку.

### 4.2. Пять готовых блоков для сайта и ресепшена

| Блок | Публичный маршрут / API | Ключевые правила безопасности и данных |
|---|---|---|
| **1. Онлайн-запись** | `/embed/:slug/booking` → `GET /api/public/booking/:slug/doctors`, `/available-slots`, `/next-open-date`, `POST /book` | Реальные свободные окна из PG18, выбор филиала/врача, лимит запросов по IP и слагам, защита от спама (скрытое поле + подтверждение телефона по политике клиники), 0 утечки данных других пациентов. |
| **2. Витрина врачей** | `/embed/:slug/doctors` | Только сотрудники с флагом `is_public_profile = true`: фото, специализация, стаж, краткое описание, ближайшие свободные окна и кнопка «Записаться к врачу». |
| **3. Публичный прайс** | `/embed/:slug/pricelist` | Только позиции с `is_public_visible = true` и валютой `clinic.currency_code`. **Запрещено** отдавать себестоимость, процент зарплаты врача, расходники, внутренние заметки и черновые услуги. |
| **4. Портфолио «ДО / ПОСЛЕ»** | `/embed/:slug/portfolio` | **Строго по 152-ФЗ:** карточка попадает на сайт **только** если у записи есть отдельное явное согласие пациента на публикацию (`public_showcase_consent_at IS NOT NULL`, `revoked_at IS NULL`). Автоматическая очистка EXIF/GPS метаданных при загрузке, запрет передачи ФИО, даты рождения и номера карты пациента в публичный JSON. При отзыве согласия фото исчезает из кэша немедленно. |
| **5. Печатные QR-коды** | `GET /api/settings/branding/qr-pack` | Готовые векторные и А4 макеты для стойки ресепшена, кассовых чеков и визиток: «Установить приложение клиники», «Записаться повторно», «Оставить отзыв». |

### 4.3. Свой домен клиники (`lk.myclinic.ru`, `book.myclinic.ru`)

1. Владелец вводит домен `lk.myclinic.ru` в настройках.
2. Система показывает 2 простые записи для панели регистратора домена: `TXT _dente-verify.lk.myclinic.ru = <token>` (подтверждение владения — защита от захвата чужого домена!) и `CNAME lk.myclinic.ru → clinics.dentecrm.ru`.
3. Фоновая проверка подтверждает обе записи (`domain_status = 'verified'`). Только после этого включается `on_demand_tls`:
   - В [`deploy/rf-prod/Caddyfile`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/Caddyfile) добавляется блок `https://` с `tls { on_demand }` и глобальным `on_demand_tls { ask http://cloud-relay:4050/internal/tls/allow-domain }`.
   - Внутренний эндпоинт `/internal/tls/allow-domain?domain=...` доступен **только** из приватной сети Docker/VPC (не открыт наружу!), сверяет точное совпадение домена в реестре `verified` доменов, отклоняет IP-адреса, `localhost`, служебные домены и несозданные поддомены (`404`), плюс ограничивает частоту попыток, чтобы злоумышленник не исчерпал лимит Let's Encrypt.

---

## 5. Интерфейс мастера оформления в Настройках (`dente-editorial-copy`)

Один спокойный экран в **Настройки → Оформление и сайт клиники** (вместо 3 разбросанных карточек `ClinicBrandingAndSaveBar`, `ClinicBrandingUploadCard` и `ClinicMobileAppAndLicenseCard`):

1. **Левая колонка (3–4 понятных шага, без технического жаргона):**
   - *Шаг 1. Название и логотип:* «Название для пациентов», «Короткое имя для иконки (до 12 букв)», «Юридическое название для договоров и чеков» (подтягивается из реквизитов), загрузка логотипа для светлой и тёмной темы + иконки 512×512 (показываем реальное предупреждение о качестве), выбор фирменного цвета с автоматической проверкой читаемости текста.
   - *Шаг 2. Приложение для пациентов и команды:* адрес вида `/p/ulybka-clinic/`, переключатель включения, макет QR для стойки ресепшена; блок публикации в магазинах свёрнут в раздел «Для крупных сетей».
   - *Шаг 3. Виджет для вашего сайта:* выбор блока (запись / врачи / прайс / фото «До и после»), список разрешённых адресов сайта (`https://myclinic.ru`), копирование готового кода и понятные карточки вставки без программиста:
     - *Tilda:* «Добавить блок → Другое → HTML-код (T123) → вставьте скопированный код → Опубликовать».
     - *WordPress:* «Блок «Произвольный HTML» → вставьте код → Обновить страницу».
     - *Битрикс / Webflow / Taplink:* короткая инструкция по 3 шага.
   - *Шаг 4. Свой домен (при необходимости):* проверка владения и статус защищённого подключения (`Проверяется` / `Работает`).
2. **Правая колонка — 4 живых предпросмотра рядом (с переключением светлой и тёмной темы):**
   - Иконка и экран телефона пациента (с `shortName` и реальным цветом/логотипом).
   - Окно онлайн-записи на сайте.
   - Шапка печатного листа А4 / ИДС (с `legalName` и лицензией).
   - Сообщение пациенту (SMS/WhatsApp/MAX без медицинских подробностей).
3. **Запрет тех-жаргона в интерфейсе (`8zg`):** в видимом тексте мастера не использовать `CSP`, `CORS`, `manifest`, `tenant`, `SDK`, `iframe`, `webhook`, `white-label`, `SSL-терминация`. Писать: «код окна записи», «разрешённые адреса вашего сайта», «короткое имя на экране телефона», «проверка владения доменом», «оформление под брендом клиники».

---

## 6. Целевая схема БД (`DDL 0360+`, без правок миграций в этой задаче)

Не плодим параллельную таблицу — расширяем существующую `clinic_mobile_apps` и добавляем таблицы доменов/медиа/публичного портфолио с обязательными `ENABLE + FORCE ROW LEVEL SECURITY`, `uuidv7()`, `ON DELETE RESTRICT` для юридических сущностей и регистрацией слагов/доменов через `public_route_index` (HMAC pepper из `DDL 0353`):

1. **`organizations` / `clinics` (минимальное расширение):**
   - `clinics.display_name_override TEXT`, `clinics.branch_phone_override TEXT`, `clinics.branch_hours_override TEXT` (наследование бренда с филиальными переопределениями).
2. **`clinic_brand_profiles` (новый SSOT вместо 3 копий `brandingV1` / `clinic_settings_v2` / `dente_doc_branding_v1`):**
   - `id UUID PK`, `organization_id UUID UNIQUE`, `legal_name_snapshot TEXT`, `display_name TEXT`, `short_name TEXT CHECK (char_length(short_name) <= 12)`, `slogan TEXT`, `sms_sender_id TEXT`, `receipt_fallback_email TEXT`, `localized_names_json JSONB`, `primary_hex CHAR(7)`, `dark_accent_hex CHAR(7)`, `background_hex CHAR(7)`, `logo_light_asset_id UUID`, `logo_dark_asset_id UUID`, `app_icon_asset_id UUID`, `stamp_asset_id UUID`, `signature_asset_id UUID`, `hide_powered_by BOOLEAN`, `staff_pwa_enabled BOOLEAN`, `brand_revision INTEGER NOT NULL DEFAULT 1`, `allowed_embed_origins TEXT[] NOT NULL DEFAULT '{}'`.
3. **`clinic_brand_assets` (метаданные постоянных медиа-файлов вместо обрезки `1950` символов):**
   - `id UUID PK`, `organization_id UUID`, `kind TEXT CHECK (kind IN ('logo_light','logo_dark','app_icon','stamp','signature','og_card'))`, `storage_key TEXT`, `mime_type TEXT CHECK (mime_type IN ('image/png','image/webp','image/jpeg'))`, `width_px INTEGER`, `height_px INTEGER`, `sha256 CHAR(64)` (исходный SVG всегда конвертируется в чистый PNG через `sharp` после проверки санитайзером — наружу никогда не отдаётся сырой загруженный SVG!).
4. **`clinic_custom_domains`:**
   - `id UUID PK`, `organization_id UUID`, `hostname TEXT UNIQUE`, `purpose TEXT CHECK (purpose IN ('patient_portal','booking','staff_app'))`, `verification_txt_token TEXT`, `status TEXT CHECK (status IN ('pending_dns','verified','failed','revoked'))`, `verified_at TIMESTAMPTZ`, `last_checked_at TIMESTAMPTZ`, `last_error TEXT`.
5. **Публичные флаги в каталогах (для виджета сайта):**
   - `service_catalog_items.is_public_visible BOOLEAN NOT NULL DEFAULT false` (ни одна услуга не попадает в публичный прайс автоматически!).
   - `users.is_public_profile BOOLEAN NOT NULL DEFAULT false`, `public_bio TEXT`, `public_photo_asset_id UUID`.
   - `patient_photo_protocols.public_showcase_consent_at TIMESTAMPTZ`, `public_showcase_revoked_at TIMESTAMPTZ`, `public_showcase_caption TEXT` (запрет публикации на сайте без отдельного согласия 152-ФЗ).

---

## 7. Основные API-контракты

| Маршрут | Тип фабрики | Назначение |
|---|---|---|
| `GET /api/settings/brand-profile`, `PATCH /api/settings/brand-profile` | `defineTenantQuery` / `defineTenantMutation` | Единое чтение и сохранение бренда (синхронизирует `clinic_mobile_apps`, `clinics`, `organizations`, инкрементирует `brand_revision` и сбрасывает кэш иконок/OG-карточки). |
| `POST /api/settings/brand-profile/assets` | `defineStreamRoute` (`sharp` вне PG TX) | Загрузка логотипа/иконки/печати до `3 МБ`, санитайзер SVG, рендер PNG `180/192/512/512-maskable` + `og-card 1200×630` с авто-контрастом монограммы. |
| `POST /api/settings/brand-profile/domains`, `POST .../verify`, `DELETE .../:id` | `defineTenantMutation` / `defineStreamRoute` | Добавление, DNS-проверка (`TXT` + `CNAME` вне PG TX) и отзыв своего домена. |
| `GET /api/portal/:slug/manifest.webmanifest`, `GET /api/staff-app/:slug/manifest.webmanifest` | `definePublicRoute` | Динамические манифесты с `lang`/`dir` из `clinicLocale`, `ETag` по `brand_revision`. |
| `GET /api/public/embed/:slug/{config,doctors,pricelist,portfolio}` | `definePublicRoute` + rate-limit | Публичные данные без ПДн (строго по `is_public_visible`, `is_public_profile`, `public_showcase_consent_at`). |
| `GET /internal/tls/allow-domain?domain=` | Внутренняя сеть `cloud-relay` | Ответ `200`/`404` для Caddy `on_demand_tls` строго по таблице подтверждённых доменов. |

---

## 8. Поэтапный план волн (`BL-1..BL-5`) и критерии приёмки

| Волна | Объём работ | Зависимости | Критерий приёмки (DoD) |
|---|---|---|---|
| **`BL-1` — Единый профиль и зачистка хардкода (`0360`)** | Слить `brandingV1`, `clinic_mobile_apps`, `clinic.brand.*` и `dente_doc_branding_v1` в `clinic_brand_profiles` + `clinic_brand_assets` (с сохранением совместимых ответов старых маршрутов); снять жёсткий `z.literal("ru")`/`"ltr"` в манифесте; добавить авто-контраст монограммы в `iconSlicerService.ts`; вынести хранилище из `os.tmpdir()`; починить `useConsentContextBuilder.ts:32`, 4 дубля `ЛО41-` и `receipt@clinic.local`. | DDL `0360` | `check:migration-drift = 0`, unit + PG18 тесты на контраст, SVG XSS-отказ, `ar-AE` RTL манифест и обратную совместимость `GET /api/settings/branding`. |
| **`BL-2` — Живые маршруты PWA (`/p/:slug/` и `/staff/:slug/`) + OpenGraph** | Подключить `/p/:slug/` и `/staff/:slug/` в `publicPortalRoute.ts`, `TopLevelSurfaceRouters.tsx`, `routeResolver.ts`; настроить отдачу `og:*` HTML и `1200×630` превью-карточки; привязать `ClinicBrandingProvider` к корню, заголовкам окон `electron/main.cjs` + офлайн-кэш логотипа; исправить копирование UUID в `BookingLinkShareCard.tsx`. | `BL-1` | Живые переходы `/p/demo/` и `/staff/demo/`, проверка `scope` SW, `og:*` карточкой в тесте, 4-State PNG `1440×900` и `390×844` Light/Dark. |
| **`BL-3` — Встраиваемые виджеты на сайт + `frame-ancestors`** | Добавить маршруты `/embed/:slug/{booking,doctors,pricelist,portfolio}`, `<script>`-загрузчик `widget.js` (`<= 8 КБ`), `ResizeObserver` + безопасный `targetOrigin` вместо `"*"`, динамический `CSP frame-ancestors` только на `/embed/*` в Fastify/Nginx/Caddy, публичные флаги в каталоге/врачах/портфолио (согласие 152-ФЗ + очистка EXIF). | `BL-1` | E2E тест встраивания с чужого тестового домена (разрешённый рендерится, неразрешённый получает блокировку); тест отзыва согласия удаляет фото из `/portfolio`. |
| **`BL-4` — Мастер оформления в Настройках (`F10-B`)** | Единый экран с 4 живыми предпросмотрами (телефон, виджет на сайте, А4/ИДС, сообщение пациенту), загрузчик PNG/WebP/SVG с честными подсказками, пошаговые вставки Tilda/WordPress/Битрикс/Webflow/Taplink, пакет QR-кодов. | `BL-1..BL-3` | `check:copy-slop = 0`, `check:ui-purity = 0`, 4-State PNG + вердикт `flash`-критика `>= 9.5/10` (`Текст / dente-editorial-copy`). |
| **`BL-5` — Свои домены (`on_demand_tls`) и нативный генератор сетей** | Таблица `clinic_custom_domains`, DNS-проверка `TXT` + `CNAME`, `Caddyfile` + приватный `/internal/tls/allow-domain`, `.well-known/{assetlinks.json,apple-app-site-association}` и отдельный сборочный воркер Capacitor для аккаунтов разработчика самих клиник. | `BL-2`, `BL-3` | Тест защиты от захвата домена/SSRF, проверка `on_demand_tls` в тестовом Caddy, честная документация для сетей по Apple `4.2.6`/`4.3`. |

---

## 9. Честные риски и защита от поломок

1. **Правила Apple App Store (`4.2.6` / `4.3`):** нельзя публиковать 100 однотипных приложений клиник из одного аккаунта поставщика. Решение: Уровень 1 (PWA + мини-приложения) покрывает 95% клиник без магазинов; Уровень 2 (Capacitor `.ipa`/`.aab`) собирается только для собственных developer-аккаунтов клиник.
2. **XSS и атаки через SVG-логотипы:** загруженный SVG может нести `<script>`, `foreignObject`, `on*`, внешние `href`, `<!ENTITY>` или «бомбу» размеров. Решение: строгий `sanitizeIconSourceBuffer` + ограничение пикселей `sharp` (`25M`) + **всегда** конвертировать в растровый PNG/WebP при сохранении и никогда не отдавать пользовательский SVG как `image/svg+xml` в браузер.
3. **Устаревший кэш Service Worker при смене логотипа/названия или выходе:** после смены бренда `brand_revision` автоматически обновляет `?v=<rev>` в ссылках на иконки, `ETag` манифеста и отправляет сигнал обновления кэша оболочки; при выходе сотрудника/пациента чистятся локальные данные (`clearOfflineClinicCaches`, `DENTE_PORTAL_LOGOUT`) без потери очереди неотправленных записей.
4. **Офлайн-запуск программы на Windows с логотипом клиники:** при первом входе и каждом обновлении бренда Electron сохраняет компактную копию `logoLight`/`logoDark`/`displayName` локально рядом с профилем рабочей станции — даже без интернета заголовок окна и печать А4 открываются с фирменным знаком клиники.
5. **Захват чужого домена и SSRF в `on_demand_tls`:** запрещён выпуск сертификатов без предварительного подтверждения `TXT`-записи; проверка `/internal/tls/allow-domain` закрыта от внешнего интернета, проверяет точное совпадение и имеет жёсткий лимит запросов.
6. **152-ФЗ в блоке «ДО / ПОСЛЕ» на сайте:** запрет автоматического вывода фото из карты пациента. Только отдельное датированное согласие на публикацию, обезличенное описание, удаление EXIF/GPS и мгновенное снятие при отзыве.
7. **Мульти-филиальность:** единая организация (`legalName`, цвет, логотип) + переопределения адреса, телефона и графика работы на уровне конкретного филиала (`clinics.*_override`), чтобы пациент не записался не в то отделение.
8. **Первый день пустой клиники (`Zero-Seed`):** если логотип, цвет и название ещё не заполнены — никаких битых картинок, выдуманных `ЛО41-`, `"ООО «ДЕНТЕ»"` или `"receipt@clinic.local"`; показываем чистую монограмму с авто-контрастом и аккуратную кнопку «Добавить логотип и цвет».
