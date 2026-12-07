# GTM, ПРОДУКТОВЫЙ САЙТ, БЕСПЛАТНЫЕ WHITE-LABEL ПРИЛОЖЕНИЯ И ДИСТРИБУЦИЯ DENTE CRM

> **Статус:** Производственный архитектурный и GTM-чертеж (v2-horizon / GTM Contour `G1 → G4`, актуализирован **`07.12.2026`** после закрытия `F10-B`, `M5`, `V2.9-D`, `V3-B1/B2`, `B8`, **`G2 apps/website` (`✅ DONE`)** и **`G1+G3/G4 Control Plane + DDL 0332` Backend/Shared/CloudRelay (`✅ DONE`, `Horizon-G1G3G4-M7`)**)
> **Готовность зависимостей в `HEAD` (`07.12.2026`):** `ClinicBrandingProvider` (`F10-B` ✅), `sharp@^0.35.3` ✅, `LicensingService` Ed25519 (`B8` ✅), `apps/cloud-relay/` (`✅ DONE`), `apps/website/` (`✅ DONE`, 27 SSG-маршрутов), **`DDL 0332` (`clinic_mobile_apps`, `push_subscriptions` под `FORCE RLS` + PRI `trg_sync_pri_clinic_mobile_apps`, `/api/portal/:slug/manifest.webmanifest` + 0-PHI WebPush + `sw-patient.js` + `patientPushService.ts` + APK Builder + `/demo` + `dente_control_plane` SaaS Checkout/DPA/Partner 20% ✅ DONE)**! Остаётся подключение UI кабинета/настроек под 4-State Proof и продовый деплой `.ru` доменов / `demo.dentecrm.ru` / signing keystore.
> **Связанные документы:**  
> - [00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — диспетчер эшелонов и арбитраж DDL  
> - [AI_REVENUE_RETENTION_AND_OMNICHANNEL_AUTOPILOT_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/AI_REVENUE_RETENTION_AND_OMNICHANNEL_AUTOPILOT_BLUEPRINT.md) — каскад каналов (`push -> telegram -> max -> whatsapp -> vk -> sms`), абонементы, ДР-триггеры, `revenue_attribution_events`  
> - [02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/02_BACKEND_MIGRATION_LIVE_AUDIT_AND_V3_HORIZONS.md) — `LicensingService` (`B8`, `0315`, Ed25519), `Omni-Migrator 2.0` (`M5`), `routeFactories`, `FORCE RLS`  
> - [03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/03_FRONTEND_ONBOARDING_LIVE_AUDIT_AND_V3_HORIZONS.md) — `ClinicBrandingProvider` (`F10-B`), `PublicPortalSurfaceContainer`, `TelegramMiniAppView` (`F6`), `V3-F6`  
> - [RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/RF_MEDLEGAL_SHIELD_AND_PATIENT_PROTECTION_BLUEPRINT.md) — `152-ФЗ`, `323-ФЗ`, `38-ФЗ`, `54-ФЗ`, КНД `1151156`  
> - [CRMS_WEBSITES_AND_OFFERS_ATLAS.md](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/CRMS_WEBSITES_AND_OFFERS_ATLAS.md) — конкурентный дамп сайтов и офферов CRM (включая `docs/competitive-audit/sites-dump/`)

---

## §0. Целевая архитектура: 4 рычага роста для соло-разработчика

> **Атрибуция (`[USER-DIRECTIVE]` vs `[ARCHITECT-ADDITIONS]` для «Неона»):** В этот документ вшиты прямые директивы владельца продукта (`[USER-DIRECTIVE]`): бесплатное White-Label приложение для клиник (`iOS WebPWA + Push` без `$99/год` + быстрая автосборка Android `.apk`), выбор/владение доменом `.ru`, продающий сайт с встроенным живым `/demo`, боевая РФ-стратегия дистрибуции после пилотов на знакомых клиниках и полный дамп сайтов конкурентов (`2a45da23`). Дополнительно вписаны системные контуры (`[ARCHITECT-ADDITIONS]`): NAT-туннель через `cloud-relay` для локальных ПК клиник, B2B Поручение на обработку ПДн (`152-ФЗ` ч. 3 ст. 6) в чекауте и ИИ-управление брендингом.

Конкуренты на рынке РФ/СНГ продают «брендированное мобильное приложение для клиники» за отдельную подписку `5 000–15 000 ₽/мес` или разовый сбор `50 000–150 000 ₽`, заставляют клиники ждать модерацию в магазинах и регистрировать платный аккаунт Apple Developer (`$99/год`, осложнённая оплата из РФ). При этом их собственные сайты прячут продукт за формой «Оставьте телефон для звонка менеджера».

DENTE закрывает это системно на базе уже существующей архитектуры (`ClinicBrandingProvider`, `PublicPortalSurfaceContainer`, `isDemoShowcaseMode()`, `LicensingService` с Ed25519, `Omni-Migrator 2.0`, `cloud-relay`):

1. **Бесплатные White-Label приложения для каждой клиники за 60 секунд (`0 ₽` маржинальной стоимости):**
   - **iOS + Desktop + Android Fallback (Instant PWA + Safari Web Push `16.4+`):** динамический `manifest.webmanifest`, персонализированные иконки, цвета из `F10-B` (`ClinicBrandingProvider`), установка «На экран Домой» без App Store и без `$99/год` Apple Developer; бесплатные WebPush-уведомления через `VAPID`.
   - **Android Native Branded APK (Бесплатная автосборка под клинику + RuStore / прямая QR-установка):** автоматизированный pipeline подстановки `applicationId`, названия, иконки, цвета и URL клиники в тонкий Capacitor/TWA-shell + подпись клиник-специфичным keystore и раздача прямо по QR-коду со стойки ресепшена (`/api/portal/:clinicSlug/app.apk` или RuStore для крупных клиник).
2. **Доменная, DNS и 152-ФЗ инфраструктурная гигиена:** разделение основного РФ-домена (`.ru`), резервных глобальных доменов и изоляция субдоменов (`root` лендинг, `demo` песочница, `app` облако/порталы, `relay` телеметрия/лицензирование).
3. **Продающий сайт с живым интерактивным `/demo` без регистрации и автопокупкой лицензии:** вместо «Оставьте заявку на звонок» — встроенная в первый экран живая 2.5D зубная формула Wheeler, калькулятор потерь клиники на реальных триггерах, запуск полнофункционального `/demo` мгновенно поверх `isDemoShowcaseMode()` и автоматический self-service биллинг (карта/СБП через ЮKassa ИЛИ автосчёт на ООО/ИП по ИНН через DaData → автогенерация Ed25519-ключа в `LicensingService`).
4. **Боевой Go-To-Market (GTM) в РФ для соло-основателя:** как после первых пилотов на 3–5 знакомых клиниках выйти на поток подключений с околонулевым CAC через реферальных партнёров (установщики КТ/кресел, приходящие сисадмины клиник, инженеры ЦТО ККТ, зуботехнические лаборатории, бесплатный аудит «сколько ваша текущая CRM теряет денег на незакрытых планах и ДР»).

---

## §1. Бесплатные White-Label клиентские приложения для клиники (Android APK + iOS WebPWA)

### 1.1. Бизнес-логика и экономика (`0 ₽` за клинику)

| Параметр | Конкуренты РФ | Архитектура DENTE |
|---|---|---|
| **Цена для клиники** | +5 000–15 000 ₽/мес или 50 000+ ₽ за сборку | **0 ₽** (включено в базу как киллер-фича удержания и вирусного роста) |
| **Время запуска для клиники** | 2–6 недель ручной сборки и ревью | **< 60 секунд** (PWA мгновенно после сохранения бренда `F10-B`; Android APK по кнопке «Собрать APK») |
| **Apple App Store (`$99/год`)** | Требуется юрлицо + оплата зарубежной картой + риск отклонения за «шаблонное приложение» (Guideline 4.2/4.3) | **Не требуется:** Safari `iOS 16.4+` / `iPadOS 16.4+` WebAPK (`display: "standalone"`) + нативный **Safari Web Push (APNs via VAPID)** |
| **Android установка** | Google Play (блокировки оплаты/верификации для РФ) | **Двойной контур:** (1) мгновенный WebAPK из Chrome/Яндекс.Браузера; (2) реальный подписанный `.apk` файл для скачивания по QR у администратора + опциональная публикация в **RuStore** |
| **Кодовая база UI** | Отдельное нативное приложение или тяжёлый форк | **100% единый код `PatientAppShell` (`V3-F6`)** поверх `PublicPortalSurfaceContainer` и `ClinicBrandingProvider` |

---

### 1.2. Контур А — iOS & Cross-Platform Instant White-Label PWA + Web Push (`iOS 16.4+`)

1. **Динамический манифест per-clinic:**
   - Публичный маршрут `GET /api/portal/:clinicSlug/manifest.webmanifest` (`definePublicRoute`, строго без авторизации, `Cache-Control: public, max-age=300, stale-while-revalidate=600`).
   - Отдаёт JSON-манифест `application/manifest+json`, собранный из настроек клиники (`ClinicBrandingProvider` `F10-B` + таблица `clinic_mobile_apps`):
     - `name`: полное название клиники (например, `Стоматология ДентаЛюкс`);
     - `short_name`: до 12 символов (под иконку iOS SpringBoard);
     - `start_url`: `"/p/" + clinicSlug + "/?source=pwa"` (строго внутри `scope: "/p/" + clinicSlug + "/"`, чтобы разные клиники не конфликтовали на одном домене);
     - `scope`: `"/p/" + clinicSlug + "/"`;
     - `display`: `"standalone"`;
     - `background_color` & `theme_color`: брендовые цвета клиники (`var(--paper)` / `--primary` клиники);
     - `icons`: 192x192 (`image/png`), 512x512 (`image/png`), `512x512` `purpose: "maskable"` (автогенерация PNG скругления/отступов при загрузке логотипа клиники в Настройках — через `sharp` или Canvas в worker-задаче без тяжёлых рантайм-аллокаций).
2. **Динамический HTML-контейнер и iOS meta-теги (`<head>` для `/p/:clinicSlug/*`):**
   - Серверная или edge-подстановка (SSR-инжекция в `index.html` для префикса `/p/:clinicSlug` либо отдельный лёгкий entrypoint) гарантирует наличие клиник-специфичных мета-тегов ДО исполнения JS (иначе iOS Safari кеширует стандартный заголовок DENTE вместо названия клиники!):
     - `<link rel="manifest" href="/api/portal/${clinicSlug}/manifest.webmanifest">`
     - `<link rel="apple-touch-icon" sizes="180x180" href="/api/portal/${clinicSlug}/icon-180.png">`
     - `<meta name="apple-mobile-web-app-capable" content="yes">`
     - `<meta name="apple-mobile-web-app-title" content="${shortName}">`
     - `<meta name="apple-mobile-web-app-status-bar-style" content="default">`
3. **Service Worker (`sw-patient.js`) в `scope: "/p/" + clinicSlug + "/"` и изоляция общего устройства:**
   - Обрабатывает событие `push` (`event.waitUntil(self.registration.showNotification(title, options))`) и `notificationclick` (переход в конкретный экран `/p/:clinicSlug/visits` или `/p/:clinicSlug/loyalty`).
   - Офлайн-кэш (только оболочка и последний загруженный паспорт улыбки/ближайший визит — запрещено кэшировать чувствительные медицинские документы/PDF без шифрования на общем устройстве).
   - **Изоляция при выходе и двух клиниках на одном домене:** портал изолирует Outbox-очередь строго по пространству имён `dente_portal_outbox_v1:${clinicSlug}`, а кнопка «Выйти» гарантированно выполняет `caches.delete(...)`, очищает IndexedDB-ключ этой клиники и вызывает **`pushSubscription.unsubscribe()` + `POST /api/portal/:clinicSlug/push/unsubscribe`**, чтобы после выхода со смартфона родственника чужие напоминания о визитах не приходили на этот браузер!
4. **Интерактивный iOS Onboarding Sheet (`IosInstallGuideSheet`):**
   - Определяет `isIosSafari && !isStandalone`.
   - Показывает 2-шаговую визуальную инструкцию на русском с живой иконкой клиники:
     1. «Нажмите **Поделиться** (иконка квадрата со стрелкой вверх) внизу Safari» → «Выберите **На экран «Домой»**».
     2. После открытия из иконки (`display-mode: standalone`) появляется мягкая кнопка **«Включить напоминания о визитах»** — iOS разрешает `Notification.requestPermission()` и `pushManager.subscribe({ applicationServerKey })` ТОЛЬКО после установки на Home Screen и строго по user gesture (тапу)!

---

### 1.3. Контур Б — Бесплатный генератор нативных Android APK (`Android White-Label Factory`)

#### Почему APK важнее одного только PWA в РФ
В РФ многие пациенты используют системные браузеры Xiaomi/Samsung/Huawei, где Chrome WebAPK прячется глубоко в меню «Добавить на гл. экран», тогда как файл `.apk` по QR-коду (или ссылка на RuStore) воспринимается клиникой и пациентом как «настоящее собственное приложение клиники».

#### Архитектура сборки (дешёвый конвейер без ручного кода)
1. **Единый шаблонный проект `apps/patient-android-template/` (Capacitor + WebView Wrapper + Firebase Messaging / UnifiedPush):**
   - Не содержит бизнес-логики внутри нативного кода — является тонким защищённым контейнером вокруг `https://{clinicDomain}/p/{clinicSlug}/?source=android_apk` с:
     - Нативным SplashScreen + адаптивной иконкой;
     - Нативным каналом Push-уведомлений (`FCM` для телефонов с Google Play Services + `RuStore Push SDK` fallback для Huawei/устройств без GMS);
     - Deep-links (`dente-{clinicSlug}://` и App Links) для возврата после оплаты СБП QR из банковского приложения (`СберБанк Онлайн`, `Т-Банк`, `ВТБ`) обратно в кабинет клиники!
     - Биометрической блокировкой/PIN по желанию пациента.
2. **Параметризованная конвейерная сборка (`ApkBuilderWorker`):**
   - Входные параметры из записи `clinic_mobile_apps` (только проверенные Zod-валидатором, 0 инъекций в Gradle!):
     - `applicationId`: `ru.dentecrm.clinic.${sanitizedSlug}` (regex `^[a-z][a-z0-9_]{2,30}$`);
     - `appName`: отображаемое название на рабочем столе Android;
     - `primaryColorHex`: `#RRGGBB`;
     - `portalBaseUrl`: фиксированный HTTPS-origin + `/p/${clinicSlug}/`;
     - `icon512PngPath`: проверенный PNG без скриптов;
     - `clinicKeystoreEncrypted`: уникальный для клиники Android Keystore (`PKCS12`), сгенерированный один раз (`keytool -genkeypair`), зашифрованный мастер-ключом (AES-256-GCM) и сохранённый в БД/object storage — критично, чтобы обновления APK клиники ставились поверх старого без «Конфликт подписи пакета»!
   - **Механизм без прожорливой компиляции на основном сервере клиники:**
     - Вариант 1 (Cloud SaaS / Build Worker — основной): очередь задач на лёгком облачном билд-раннере (или GitHub Actions `workflow_dispatch` / выделенный контейнер с cached Gradle + Android SDK) собирает release APK за 35–55 секунд (`./gradlew assembleRelease`), подписывает `apksigner` ключом клиники и кладёт артефакт в S3/CDN + обновляет `clinic_mobile_apps.apk_download_url` и `apk_sha256`.
     - Вариант 2 (Быстрый патчер бинарного APK без полного Gradle — для мгновенной отдачи `< 5 сек`): предсобранный baseline APK + `apktool` / `aapt2` ресурс-патчер подменяет `strings.xml` (`app_name`, `portal_url`), `colors.xml` и `mipmap-*/ic_launcher.png`, пересобирает manifest/resources и подписывает уникальным keystore клиники! *(В v2 начинать с честного cached Gradle CI/worker, как нехрупкого стандарта).*
3. **Раздача пациентам в клинике за 0 ₽:**
   - В кабинете администратора (Настройки → Мобильное приложение клиники) сразу генерируется **готовый A4-тейблтент PDF** для ресепшена:
     - Логотип клиники;
     - «Скачайте наше приложение — ваши снимки, гарантии, бонусы и запись без звонка»;
     - Единый **Smart QR-код** (`/p/:clinicSlug/get-app`):
       - С iPhone → открывает `/p/:clinicSlug` с карточкой 2-тапной установки на экран «Домой» + Web Push;
       - С Android → предлагает быструю кнопку «Скачать приложение (.apk)» (или кнопку «Открыть в RuStore», если клиника ввела свой `rustore_app_url`) ИЛИ мгновенно открыть как Web-приложение.
   - Примечание по безопасности Android: так как Google Play защищает от сторонних APK диалогом «Установка из неизвестных источников», на экране скачивания APK показывается честная 2-шаговая мини-подсказка («Разрешите установку из браузера в открывшемся окне — это безопасно, официальное приложение клиники»), а для клиник с трафиком > 500 визитов/мес даётся пошаговый чеклист бесплатной публикации их `.aab`/`.apk` в **RuStore** (верификация через Госуслуги/СберБизнес ООО клиники бесплатна).

---

### 1.4. Схемы БД (PG18, линейный слот `0332` совместно с `M7`, `FORCE RLS`) и Privacy Guard (`323-ФЗ`)

> [!IMPORTANT]
> В линейной очереди [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) контуру `G1` выделен единый координируемый слот **`0332`** (совместно с `M7`), чтобы исключить любые коллизии с `0315..0331`. Все тенантные таблицы ниже имеют `organization_id UUID NOT NULL` + `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`. Control-Plane SaaS таблицы (`§3.4` и `§9.1`) **никогда** не смешиваются с тенантной медБД!

#### Таблица 1: `clinic_mobile_apps` (Конфигурация White-Label приложения клиники)
```sql
CREATE TABLE clinic_mobile_apps (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  clinic_slug TEXT NOT NULL CHECK (clinic_slug ~ '^[a-z0-9][a-z0-9-]{1,48}$'),
  app_name TEXT NOT NULL,
  short_name TEXT NOT NULL,                  -- макс 12 символов для SpringBoard/Android
  primary_color_hex TEXT NOT NULL DEFAULT '#0d9488',
  background_color_hex TEXT NOT NULL DEFAULT '#ffffff',
  icon_192_url TEXT,
  icon_512_url TEXT,
  android_package_id TEXT,                   -- например ru.dentecrm.clinic.dentalux
  android_version_code INTEGER NOT NULL DEFAULT 1,
  android_version_name TEXT NOT NULL DEFAULT '1.0.0',
  apk_build_status TEXT NOT NULL DEFAULT 'not_built'
    CHECK (apk_build_status IN ('not_built', 'queued', 'building', 'ready', 'failed')),
  apk_download_url TEXT,
  apk_sha256 TEXT,
  apk_keystore_encrypted BYTEA,              -- AES-256-GCM зашифрованный PKCS12 keystore клиники
  apk_last_error TEXT,
  apk_built_at TIMESTAMPTZ,
  rustore_app_url TEXT,
  vapid_public_key TEXT NOT NULL,            -- per-clinic или platform VAPID public key
  vapid_private_key_encrypted BYTEA,         -- если per-clinic VAPID
  is_pwa_enabled BOOLEAN NOT NULL DEFAULT true,
  is_push_enabled BOOLEAN NOT NULL DEFAULT true,
  show_powered_by_badge BOOLEAN NOT NULL DEFAULT true, -- вирусная плашка "Работает на DENTE" (отключаемо в Pro/White-Label Pro)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT clinic_mobile_apps_org_uq UNIQUE (organization_id),
  CONSTRAINT clinic_mobile_apps_slug_uq UNIQUE (clinic_slug),
  CONSTRAINT clinic_mobile_apps_pkg_uq UNIQUE (android_package_id)
);
```

#### Таблица 2: `push_subscriptions` (Токены WebPush VAPID + Android FCM / RuStore Push)
```sql
CREATE TABLE push_subscriptions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  platform TEXT NOT NULL
    CHECK (platform IN ('web_push_ios', 'web_push_android', 'web_push_desktop', 'android_fcm', 'android_rustore')),
  endpoint TEXT NOT NULL,                    -- URL для WebPush или device token для FCM/RuStore
  p256dh_key TEXT,                           -- обязателен для web_push_*
  auth_secret TEXT,                          -- обязателен для web_push_*
  device_label TEXT,                         -- безопасная метка: "iPhone Safari", "Android Chrome"
  user_agent_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_delivered_at TIMESTAMPTZ,
  last_failed_at TIMESTAMPTZ,
  last_error_code TEXT,                      -- например '410_GONE', 'NotRegistered'
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT push_subscriptions_org_endpoint_uq UNIQUE (organization_id, endpoint)
);

CREATE INDEX idx_push_subscriptions_patient_active
  ON push_subscriptions (organization_id, patient_id)
  WHERE is_active = true AND revoked_at IS NULL;
```

#### Privacy & Security Guardrails для Push (`323-ФЗ` ст. 13 и `152-ФЗ`):
1. **Ноль врачебной тайны (PHI) на заблокированном экране смартфона!**
   - Текст Push-уведомления проходит через строгий санитайзер `sanitizePushPayload` до отправки в APNs / FCM / RuStore (ведь серверы Google/Apple находятся вне РФ!):
     - **ЗАПРЕЩЕНО в `title` / `body`:** диагнозы (`МКБ-10`), номера зубов (`№46`), названия процедур (`удаление`, `имплантация`, `пульпит`), фамилии других пациентов, суммы долга.
     - **РАЗРЕШЕНО:** только обезличенный сервисный триггер, например:  
       `title`: `Напоминание от ДентаЛюкс`  
       `body`: `Ждём вас завтра в 14:30. Нажмите, чтобы подтвердить визит или посмотреть детали в защищённом кабинете.`
     - Всё детальное содержимое (какой зуб, план лечения, снимки) пациент видит только **после открытия кабинета** по авторизованной HTTPS-сессии с сервером клиники (`152-ФЗ`).
2. **Авто-инвалидация мёртвых токенов:** при HTTP `404`/`410` от WebPush endpoint или `UNREGISTERED` от FCM подписка мгновенно помечается `is_active = false`, `revoked_at = now()`, чтобы `SmartChannelResolver` в ту же секунду переключился на следующий канал (`telegram -> max -> whatsapp -> vk -> sms`).
3. **Маршрутизация Fastify (`routeFactories`):**
   - `GET /api/portal/:clinicSlug/manifest.webmanifest` → `definePublicRoute` (резолвинг `clinic_slug -> organization_id` строго через `public_route_index` `0316` / `tenant_cell_directory`, **0 `withSuperuserBypass`**!)
   - `GET /api/portal/:clinicSlug/get-app` → `definePublicRoute` (через `public_route_index`)
   - `POST /api/portal/:clinicSlug/push/subscribe` и `DELETE /api/portal/:clinicSlug/push/unsubscribe` → `defineTenantMutation` (после верификации сессии пациента, внутри `READ WRITE` транзакции с `SET LOCAL app.current_tenant`)
   - `POST /api/settings/mobile-app/build-apk` → `defineTenantMutation` (`admin`/`owner` RBAC, постановка задачи в `apk_build_status = 'queued'`, внешний вызов билд-раннера строго **вне открытой транзакции БД!**)
4. **Работа с локальным Windows `.exe` за NAT без белого IP (`[ARCHITECT-ADDITIONS]` — `cloud-relay` Bridge):**
   - Большинство небольших стоматологий ставят DENTE Desktop (`.exe`) на локальный компьютер в клинике без выделенного статического IP. Чтобы их бесплатное White-Label PWA/APK и Push-уведомления работали из интернета у пациента дома, локальный сервер клиники держит исходящий mTLS/WebSocket-туннель к `relay.dentecrm.ru` (`apps/cloud-relay`): релей маршрутизирует авторизованные запросы `/p/:clinicSlug/*`, отдаёт статичный манифест/иконки из кеша клиники и доставляет Push/СБП-коллбэки до клиники даже без открытия портов на роутере.
5. **ИИ-настраиваемость (`[USER-DIRECTIVE]`):** владелец или старший админ может одной фразой в ассистенте («Поменяй цвет нашего приложения на бирюзовый, обнови короткое название и поставь в очередь сборку Android APK») вызвать `manage_mobile_app_branding_tool` (`AI_CONFIGURATOR_SKILLS_RULES_AND_MCP_BLUEPRINT.md`) с мгновенным превью и обновлением QR-тейблтента.

---

## §2. Доменная стратегия, DNS, TLS, 152-ФЗ и товарный знак

### 2.1. Какой домен, где покупать и как владеть в РФ

| Критерий | Решение для DENTE CRM | Почему именно так (риски и защита) |
|---|---|---|
| **Основной боевой домен (РФ)** | Короткий домен в зоне **`.ru`** (например `dentecrm.ru` / `denteapp.ru` / `dente-crm.ru` — проверить чистоту по ФИПС до покупки!) | 1) Высочайшее доверие у врачей, владельцев клиник, бухгалтерии и ФНС; 2) Не зависит от продления зарубежных регистраторов картами Visa/MC; 3) Максимальная доставляемость в Яндекс/VK/Mail.ru и мессенджерах РФ. |
| **Регистратор основного `.ru` домена** | **REG.RU** или **RU-CENTER (NIC.RU)** напрямую на **ИП / ООО / паспорт РФ основателя** (полная верификация аккаунта + 2FA через TOTP) | **Критично:** НЕ регистрировать домен на знакомого/фрилансера/маркетолога! Запретить «WHOIS приватность с подставным владельцем» на этапе передачи в ООО — владелец домена в реестре `.RU` определяется по паспорту/ИНН администратора. Включить **Registrar Lock** (запрет переноса без нотариуса/паспорта). |
| **Резервные домены (защита бренда + выход в СНГ/мир)** | Дубль имени в **`.com` / `.app`** у надёжного международного регистратора (**Porkbun** или **Cloudflare Registrar**) + защита ключевых опечаток в `.ru` | В СНГ (Казахстан, Узбекистан, Беларусь) и при международном росте `.com`/`.app` конвертируют лучше, а покупка сразу закрывает киберсквоттинг после роста узнаваемости. |
| **Проверка товарного знака (ФИПС / Роспатент)** | Перед покупкой домена и печатью POSM проверить слово `DENTE` / `ДЕНТЕ` в **42 классе МКТУ** (SaaS/ПО) и **44 классе** (медицина/стоматология) через открытый реестр ФИПС / сервисы поиска ТЗ. | **Анти-грабли:** если в 42 классе РФ уже есть зарегистрированный ТЗ `DENTE` для мединформационных систем — домен и бренд могут отсудить с компенсацией до `5 млн ₽` (ст. 1515 ГК РФ). Если 42 класс занят — сразу добавить устойчивый отличительный элемент (например `DENTEFLOW` / `DENTEHUB` / `DENTEPRO` / `ДЕНТЕ ПУЛЬС`) до запуска рекламы! |

---

### 2.2. DNS, TLS и 152-ФЗ: почему нельзя проксировать медицинский трафик через Cloudflare

1. **Проблема Cloudflare / зарубежных CDN на боевом контуре РФ:**
   - В РФ с 2024–2026 годов периодически включается ТСПУ-троттлинг / блокировка ECH и зарубежных CDN-узлов (включая Cloudflare) — это мгновенно положит API, кассы и медкабинеты клиник!
   - Кроме того, **ч. 5 ст. 18 152-ФЗ** требует первичной локализации ПДн граждан РФ на серверах в РФ: проксирование POST-запросов с ПДн пациентов через зарубежный edge-прокси (дешифрующий TLS за рубежом) создаёт прямой регуляторный риск Роскомнадзора.
2. **Правильная гибридная схема DNS и хостинга:**
   - **DNS-провайдер:** Яндекс Cloud DNS / Selectel DNS / REG.RU DNS (резервирование NS в РФ, низкий TTL `300s`).
   - **Серверы приложений с ПДн (API, Облако клиник, Пациентские порталы, Cloud Relay, БД PG18):** только серверы в РФ (Selectel / Yandex Cloud / Timeweb Cloud, ЦОД Москва/СПб с аттестатом 152-ФЗ УЗ-2/УЗ-1).
   - **TLS-сертификаты:** Let's Encrypt ACME HTTP-01 / DNS-01 (через API Selectel/REG.RU) или сертификат **НУЦ Минцифры РФ** как резерв для гос-интеграций (ЕГИСЗ/СФР).

---

### 2.3. Карта субдоменов и жёсткая изоляция кук/CORS

| Субдомен | Назначение | Стек | Куда указывает и правила изоляции |
|---|---|---|---|
| `dentecrm.ru` (+ `www` 301→root) | **Публичный продающий сайт**, блог, кейсы, прайс, калькулятор потерь, SEO-страницы миграций | Статический/SSR `Astro` + React-острова (CDN/Nginx РФ) | `0` ПДн пациентов, `0` cookie от облачной CRM. |
| `demo.dentecrm.ru` | **Интерактивное живое демо без регистрации** | `apps/web` + `apps/api` в `isDemoShowcaseMode() = true` | Эфемерные песочницы с автосбросом; отдельный origin, чтобы `localStorage`/cookie демо никогда не пересекались с боевой клиникой! |
| `app.dentecrm.ru` | **Облачная версия DENTE + Пациентские кабинеты (`/p/:clinicSlug`)** | `apps/web` + `apps/api` (Selectel/YC РФ, PG18 `FORCE RLS`) | Поддержка CNAME custom domains клиник (`lk.clinica.ru → app.dentecrm.ru`) для крупных центров с авто-ACME TLS. |
| `relay.dentecrm.ru` | **Контрольный шлюз `cloud-relay` для коробочных десктопов (Electron), лицензий `LicensingService` (`B8`) и сборочного воркера APK** | `apps/cloud-relay` + Control Plane DB | Только шифрованный канал, Ed25519 проверка ключей, бекапы `DENTETB2` (шифрованные клиентом AES-GCM до отправки), `Zero PHI` в открытом виде. |
| `docs.dentecrm.ru` | **Публичная база знаний, регламенты, оферта, Политика ПДн, инструкции по 54-ФЗ/ЕГИСЗ** | Статика (Markdown → HTML) | Укрепляет SEO («как сдать КНД 1151156 в стоматологии», «как перейти с IDENT») + снижает нагрузку на поддержку. |

---

### 2.4. Конкретная инфраструктура РФ к закупке, `Selectel/YC S3 MediaVault`, `cloud-relay` и Бюджет (`1 → 50 → 500` клиник) `[USER-DIRECTIVE]`

> **Зачем этот раздел:** чтобы не гадать при запуске сайта, облачных клиник, мобильной фотозагрузки извне клиники и рассылок — ниже точная спецификация серверов/сервисов РФ (под `152-ФЗ`), маршрутов `apps/cloud-relay` и реальной экономики соло-основателя.

#### 1. Минимальный и масштабируемый стек закупки в РФ (Selectel / Yandex Cloud / Timeweb Cloud, ДЦ Москва/СПб с аттестатом `152-ФЗ` УЗ-2):

| Узел / Сервис | Конфигурация Day 1 (`0–30` клиник) | Конфигурация Scale (`50–500` клиник) | Что крутится и правила 152-ФЗ | Ориентир бюджета (РФ) |
|---|---|---|---|---|
| **Узел 1: Public Edge (`website + demo + cloud-relay + licensing`)** | 1 VPS (`4 vCPU`, `8 GB RAM`, `80 GB NVMe`) | 2 реплики (`4–8 vCPU`, баланс) + Managed Redis для rate-limit | `dentecrm.ru` (Astro), `demo.dentecrm.ru`, **`apps/cloud-relay` (`relay.dentecrm.ru`, `DCR1`)**, `LicensingService` (`B8`) | `~1 500–2 500 ₽/мес` (старт) |
| **Узел 2: Cloud Clinic Core (`app.dentecrm.ru`)** | 1 VPS (`4 vCPU`, `8–16 GB RAM`, `160 GB NVMe`) + ежедневный `pg_basebackup` | Managed PostgreSQL 18 (Primary + Async Standby в РФ) + API-ноды | Мультитенантная медБД (`FORCE RLS`), строго в ДЦ РФ (`152-ФЗ`), никогда не делить один инстанс PG с публичным `/demo`! | `~2 500–4 500 ₽/мес` (старт) |
| **Object Storage S3 (`Selectel S3` / `Yandex Object Storage`)** | Пай-эз-ю-гоу (`0 → 100 ГБ` старт) | Бакеты с lifecycle (холодный архив через 1 год для старых КЛКТ) | 1) Шифрованные бэкапы `DENTETB2` локальных клиник;<br>2) **Прямая загрузка (`Presigned PUT/GET`)** облачных фотопротоколов, STL-сканов и PDF без забивания RAM API;<br>3) Собранные White-Label `.apk` | `~200–1 500 ₽/мес` (`~2–3 ₽/ГБ`) |
| **Эфемерный Android APK Build Worker** | On-demand VPS / GitHub self-hosted runner на дешёвом сервере (`4 vCPU / 8 GB RAM`) с кэшем Gradle | Очередь из `2–3` воркеров на дешёвых spot/cloud VPS | Собирает подписанные White-Label `.apk` за `35–55 сек`, складывает в S3 | `~800–1 500 ₽/мес` (или запуск по вебхуку) |
| **Внешние РФ-сервисы и TLS** | REG.RU/NIC.RU (`.ru`), DaData (до 10K ИНН/день бесплатно), ЮKassa (комиссия по факту), `sms.ru` по факту, Let's Encrypt DNS-01 (`*.dentecrm.ru`) | То же + НУЦ Минцифры + Диадок/СБИС ЭДО для авто-актов | 0 фиксированных скрытых подписок на этапе пилота! | `~300 ₽/мес` фикс + % от оплат |
| **Лёгкий мониторинг и алерты в ТГ** | Uptime + `/api/health` + статус `DCR1` релея + остаток диска NVMe (1 контейнер/скрипт, без тяжёлого Elastic) | VictoriaMetrics / Prometheus + Grafana + алертинг в Telegram-бота основателя | Алерт за 10 мин до переполнения диска, падения релея или 5xx всплеска | `0 ₽` (поверх Узла 1) |

#### 2. Расширение `ALLOWED_RELAY_ROUTES` в `apps/cloud-relay/src/chunkProtocol.ts:379` (Критичный разрыв `B8`!):
Сейчас белый список `apps/cloud-relay` пропускает **только 20 путей** и **НЕ пропускает**:
- **Мобильный фотопротокол / QR-мост со смартфона через релей (`[USER-DIRECTIVE]`):** `/api/photo-bridge` (`session`, `upload`, `poll`);
- **Бесплатные White-Label клиентские PWA и Push:** `/api/portal/:slug/manifest.webmanifest`, `/api/portal/push`;
- **Публичные сметы, ПЭП-подписи и рассрочки:** `/api/public/budget`, `/api/public/consents`, `/api/installments`, `/api/warranty`;
- **Вебхуки РФ-каналов и агрегаторов (маршрутизация к конкретной коробке строго по непрозрачному `:routeToken` через `public_route_index` без утечки `organization_id` в URL):** `/api/telegram/webhook/:routeToken`, `/api/max/webhook/:routeToken`, `/api/vk/webhook/:routeToken`, `/api/integrations/sberhealth`, `/api/integrations/napopravku`.
Все эти префиксы **обязаны быть добавлены в `ALLOWED_RELAY_ROUTES`** с сохранением `sanitizeRelayHeaders` (вырезание `x-organization-id` / `x-dente-admin-secret`, но с разрешённым пропуском подлинных webhook-заголовков, таких как `X-Telegram-Bot-Api-Secret-Token` и HMAC-подписи) и нулевым хранением медданных (`zero PHI at rest` на Узле 1).

---

## §3. Продающий сайт, встроенное `/demo` без звонков и Self-Service биллинг

### 3.1. Архитектура сайта: отказ от «Оставьте номер, вам перезвонит менеджер»

> **Ключевой принцип GTM для соло-основателя:** пока 10 конкурентов заставляют главного врача заполнять форму на 5 полей и ждать звонка в рабочее время, сайт DENTE позволяет **потыкать живую зубную формулу за 3 секунды прямо на первом экране**, мгновенно открыть **полноценный приём в `/demo` без ввода телефона**, посчитать упущенную выручку на калькуляторе и **оплатить лицензию за 2 минуты** (картой/СБП или счётом по ИНН).

#### Рекомендуемый стек в монорепозитории: `apps/website/`
- **Фреймворк:** `Astro` (статическая генерация HTML + 0 КБ лишнего JS на контентных страницах → PageSpeed 98–100 и быстрое SEO в Яндексе) + React 19 **Islands** (`client:visible` / `client:idle`) для:
  1. Интерактивной 2.5D зубной формулы Wheeler (облегчённый view-only/interactive demo-остров из shared UI, без загрузки всей CRM);
  2. Калькулятора потерянной выручки;
  3. Мастера самообслуживания и покупки тарифа (`SelfServiceCheckoutIsland`).

---

### 3.2. Структура продающих блоков и обязательные интерактивные узлы

1. **Первый экран (Hero) — удар по боли за 5 секунд:**
   - **Заголовок (без клише):** «Стоматологическая CRM, где врач ведёт приём за 30 секунд, а клиника не теряет повторные визиты и планы лечения».
   - **Sub-offer (снятие всех страхов миграции и законов):** «Перенесём пациентов, снимки и цены из IDENT / DentalPRO / 1С / Excel за 1 вечер. Работает в клинике без интернета (ПК), на Mac/iPad/Android, со встроенным КНД 1151156, 54-ФЗ и ЕГИСЗ».
   - **2 CTA-кнопки:**
     - **Primary (`#0d9488`):** «Открыть живую программу (без регистрации)» → переводит на `demo.dentecrm.ru` с предвыбором роли (`Я врач` | `Я владелец / главный врач` | `Я администратор`).
     - **Secondary:** «Посмотреть тарифы и скачать для ПК» → якорь на калькулятор/прайс.
   - **Правый интерактив прямо на Hero:** мини-стенд с **живой 2.5D зубной формулой Wheeler** + 3 переключателя (`Норма` | `Имплантат + Коронка` | `3-Tier Смета`) — посетитель кликает по зубу прямо на сайте до перехода в `/demo` и сразу видит принципиальную разницу качества с таблицами конкурентов!

2. **Калькулятор потерь клиники (интерактивный конвертор в заявку/демо):**
   - 3 ползунка: `Количество кресел (1–15)`, `Средний чек (₽)`, `Первичных пациентов в месяц`.
   - Прозрачная формула расчёта (с честным дисклеймером «расчётная оценка по типовым утечкам клиник»):
     - Зависшие комплексные планы (не дожатые после КТ/консультации);
     - Пустые окна от отмен в последний день (без автозаполнения листа ожидания);
     - Пропущенные 6-мес профосмотры / просроченные гарантии / «спящие» с бонусами и депозитами.
   - Итог: «Ваша клиника недополучает ~X ₽/мес. Подключите возвратный контур в DENTE — первая оплата окупает год лицензии».

3. **Раздел «Переход с вашей CRM без потери ни одного снимка» (SEO + Omni-Migrator 2.0 `M5`):**
   - Отдельные посадочные страницы под запросы конкурентов (с учётом дампа `CRMS_WEBSITES_AND_OFFERS_ATLAS.md`):
     - `/migrate/ident` («Переезд с IDENT на DENTE за 1 день»)
     - `/migrate/dentalpro` («Переход с DentalPRO без потери зубных формул и ОПТГ»)
     - `/migrate/1c-med` («Замена 1С:Стоматология для клиник 1–10 кресел»)
     - `/migrate/macdent` | `/migrate/medflex-sqns` | `/migrate/excel`
   - Показывает честную матрицу миграции: Пациенты + Телефоны → История визитов → Зубная формула → Снимки (DICOM/JPEG) → Остатки депозитов/бонусов → Прайс.

4. **Раздел «Бесплатное приложение ВАШЕЙ клиники за 60 секунд»:**
   - Живой превью-генератор прямо на сайте: посетитель вводит название своей клиники (например «Дента Плюс») и выбирает цвет → справа экран iPhone и Android мгновенно перерисовывается с её иконкой, пуш-напоминанием, паспортом улыбки и справкой 13% в 1 тап + плашка **«0 ₽ вместо 10 000 ₽/мес у конкурентов»**.

5. **Блок доверия для РФ-владельцев и главврачей (по шаблонам `Planet DDS /ai-governance-and-data-privacy` + `Jane App` + `StomX`):**
   - Прозрачная архитектура локальности (работает на компьютере в клинике даже при обрыве интернета + авто-бэкап с шифрованием);
   - Безопасность: `152-ФЗ` (РФ-серверы, разграничение ролей, журнал доступа, блокировка PHI в мессенджерах и push, пациентские снимки и диктовки НЕ идут на дообучение чужих ИИ, врач всегда проверяет/правит черновик до подписи);
   - Налоговые справки `КНД 1151156` за 5 секунд, честный фискальный учёт `54-ФЗ`, пакетная зарплата врачей без Excel-ошибок и **встроенный Anti-Exfiltration DLP-щит базы пациентов** (маскировка номеров в списках, журнал просмотров/звонков, 2FA на экспорт — клиенты не утекают вместе с уволившимся администратором!).
   - **Мультивалютный режим РФ + СНГ (`RUB | KZT | BYN | UZS`):** единая база для России и клиник Казахстана/Беларуси/Узбекистана (с переключаемым регуляторным профилем и миграцией из MacDent / DentApp без костылей).

6. **Конкретные отстройки от конкурентов (верифицировано по дампу `40` сайтов в `CRMS_WEBSITES_AND_OFFERS_ATLAS.md`):**
   - **Никаких звонков и сканов паспорта на старте:** `DentalPRO`, `IDENT`, `1С`, `Renovatio`, `МедЛок`, `SQNS` закрывают живой продукт формой заявки менеджерам, а `IDENT` требует скан паспорта и договора на email. DENTE запускает `/demo` сразу + открывает триал без карты (`Open Dental` / `StomX` / `Oryx $0` модель).
   - **Удар по «налогу на аддоны и внедрение»:** прямой TCO-баттл (`Curve vs. Dentrix` модель) — в `DentalPRO` база `8 892–13 180 ₽/мес` + `40 000 ₽` за внедрение при `< 6 мес` + `17 000 ₽/мес` за AI-снимки + `10 900 ₽/мес` за AI-звонки; в DENTE 2.5D-одонтограмма, голос и ассистент встроены изначально (`Built In, Not Bolted On`), ассистенты/админы — `0 ₽`, 3 минуты Excel-импорта прайса прямо внутри триала (`Attio Import2` механика) + зачёт остатка лицензии старой МИС (`32top /compensation`).
   - **Живой `Changelog` (как `StomX` / `Linear`) + промо-дожим в триале (`HELLO30`):** на сайте видна дата последнего релиза и список улучшений, а при оплате в течение 7-дневного триала автоматически даётся скидка первого года без менеджера.
   - **6 готовых SEO-кластеров:** (1) ВЧ-хабы (`CRM для стоматологии`, `программа для частного кабинета`), (2) `/tariffs`, `/demo`, `/compare`, `/pereezd-s-ident|dentalpro|1c`, (3) функциональные лендинги (`/features/zubnaya-formula`, `plany-lecheniya`, `raspisanie`, `kassa-i-zarplata`, `sklad-i-ztl`, `ai-assistant`, `egisz-i-152fz`), (4) ролевые `/suitable/*`, (5) денежные кейсы `/cases/*` («До/После» минус стоимость подписки как у `IDENT`), (6) база знаний РФ (`КНД 1151156`, `ЕГИСЗ`, `МДЛП`, `54-ФЗ`, формулы ЗП).

---

### 3.3. Живое встроенное `/demo` без регистрации (`isDemoShowcaseMode()`)

1. **Механизм быстрого старта:**
   - Клик по «Открыть живую программу» с сайта передаёт ролевой query-параметр (`?role=solo_doctor|owner|admin&preset=implant|ortho|therapy`) на `demo.dentecrm.ru`.
   - При первом заходе создаётся лёгкая изолированная сессия песочницы (`tenantSlug: demo_<nanoid>`, предзаполненная реалистичной клиникой РФ на ~30 пациентов, заполненным расписанием на сегодня, 3-Tier планами, панорамными снимками, готовыми диаграммами выручки и активным Solo AI-ассистентом).
   - **Защита от ботов и нагрузки (`4 ГБ RAM` / бюджет, `MINE-07`):**
     - Никакого спавна нового Docker/PG-инстанса на юзера! Используется общий демонстрационный шаблон, где базовые справочники/снимки общие read-only, а пользовательские правки живут в выделенном demo-tenant с TTL 2 часа (cleanup cron). Поверх IP rate-limit (`30 req/min`) в `/demo` включены: (а) **предзаписанные детерминированные ответы и `Tier 0` для частых сценариев**; (б) максимум **`3` живых LLM-запроса** на браузерную сессию через `Sealed AI Gateway Relay` (честный глобальный потолок **`<= 500 ₽/день`** на весь `/demo`, `0` реальных ключей в демо-контуре, `0` платных SMS/WABA/4–6 ОПТГ запусков!).
2. **Плавающий Demo-Banner вверху (не перекрывает Primary CTA!):**
   - Переключатель ролей на лету: `[ Соло-врач (1 кресло) | Главврач / Владелец | Администратор ]`;
   - 3 подсказки-квеста (сворачиваемые): «1. Отметьте имплантат в зубной формуле → 2. Откройте 3-Tier смету → 3. Посмотрите Матрицу лидов и Отчёт по потерям»;
   - Кнопка **«Внедрить в свою клинику (14 дней бесплатно)»** → ведёт прямо в мастер создания реального аккаунта или скачивания десктоп-версии с уже выбранным тарифом.

---

### 3.4. Self-Service тарифы, автосчёт по ИНН, СБП и автовыдача Ed25519 лицензий (`LicensingService` `B8`)

```
[Сайт: Выбор тарифа + кол-ва кресел]
   ├── Вариант 1: Триал 14 дней (Телефон OTP + ИНН или Email) → мгновенная выдача trial-ключа Ed25519 + скачивание Desktop / вход в app.dentecrm.ru
   ├── Вариант 2: Оплата картой / СБП (ЮKassa Webhook) → Webhook (defineWebhookRoute, verify HMAC/IP) → генерация Ed25519 лицензии → email + ЛК
   └── Вариант 3: Безнал на ООО/ИП (Ввод ИНН → автоподстановка реквизитов через DaData + SMS/TG OTP телефона → PDF-счёт с QR для клиент-банка) →
                  мгновенная выдача временного 14-дневного ключа («Ожидаем зачисление», лимит 1 неоплаченный grace-период на ИНН/телефон против абуза, далее без потери данных переход в `Read-Only + Export` по `MINE-22` и `323-ФЗ`!) → автоматическая сверка оплаты (выписка/Т-Банк/Точка API) → продление Ed25519 ключа
```

> **Юридический контур B2B (`[ARCHITECT-ADDITIONS]` — `152-ФЗ` ч. 3 ст. 6):** При регистрации/оплате любого тарифа с облаком или `cloud-relay` чекаут автоматически формирует и фиксирует акцепт (1) Лицензионного договора-оферты (EULA, реестр ПО РФ), и (2) двустороннего **Поручения на обработку персональных данных** между клиникой (Оператором) и DENTE (Обработчиком) с реквизитами из DaData + готовностью выгрузки закрывающего акта в ЭДО (Диадок/СБИС) или PDF. Без этого клиника в РФ юридически не имеет права подключать облачный пациентский портал!

> **Экономика токенов ИИ в тарифах (`Margin Shield` — `[USER-DIRECTIVE]`):** Поскольку облачные LLM/голос платформы оплачивает DENTE, каждый тариф жёстко включает справедливую месячную квоту (при нашей токено-экономии 5–10× и локальном GigaAM/Tier-0 роутинге себестоимость типовой клиники 1–3 кресла укладывается в `~150–350 ₽/мес`). При превышении квоты клиника без остановки приёма либо докупает пакет минут/операций в 1 тап через СБП, либо вводит свой BYOK-ключ без наценки!

#### Предварительные таблицы Control Plane (`apps/cloud-relay` / `0316+` SaaS schema — НЕ смешивать с tenant medical DB!):
```sql
CREATE TABLE website_checkout_orders (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  order_number TEXT NOT NULL UNIQUE,         -- например "DNT-2026-000142"
  contact_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  clinic_inn TEXT,                           -- для автосчёта ООО/ИП (DaData)
  clinic_legal_name TEXT,
  clinic_kpp TEXT,
  tariff_code TEXT NOT NULL
    CHECK (tariff_code IN ('solo_1_3', 'clinic_pro', 'network_enterprise')),
  seats_count INTEGER NOT NULL CHECK (seats_count BETWEEN 1 AND 200),
  billing_period_months INTEGER NOT NULL CHECK (billing_period_months IN (1, 3, 6, 12, 24)),
  deployment_mode TEXT NOT NULL CHECK (deployment_mode IN ('desktop_local', 'cloud_saas', 'hybrid')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('sbp_yookassa', 'card_yookassa', 'invoice_b2b')),
  amount_kopecks BIGINT NOT NULL CHECK (amount_kopecks > 0),
  referral_partner_code TEXT,                -- код партнёра или реферальной клиники (b2b_clinic_referrals)
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'awaiting_bank_transfer', 'paid', 'provisioned', 'cancelled', 'refunded')),
  provider_payment_id TEXT,
  invoice_pdf_url TEXT,
  issued_license_id UUID,                    -- ссылка на лицензию B8 LicensingService (Ed25519)
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE b2b_clinic_referrals (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  referrer_organization_id UUID,             -- NULL если внешний партнёр (сисадмин, ЦТО ККТ, дилер КТ)
  partner_type TEXT NOT NULL
    CHECK (partner_type IN ('clinic_owner', 'it_freelancer', 'equipment_dealer', 'kkt_engineer', 'ztl_lab', 'dental_speaker')),
  partner_name TEXT NOT NULL,
  partner_phone TEXT NOT NULL,
  partner_code TEXT NOT NULL UNIQUE,         -- например "IVANOVA-CT" или "DENTALUX"
  reward_type TEXT NOT NULL CHECK (reward_type IN ('free_month_credit', 'revenue_share_20pct', 'flat_bounty_kopecks')),
  reward_value BIGINT NOT NULL,              -- копейки или проценты * 100
  attributed_orders_count INTEGER NOT NULL DEFAULT 0,
  total_earned_kopecks BIGINT NOT NULL DEFAULT 0,
  total_paid_out_kopecks BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

## §4. Боевая GTM-стратегия в РФ для соло-основателя (от 5 пилотов к потоку без отдела продаж)

### 4.1. Фаза 0: 3–5 знакомых клиник → не «дружеский отзыв», а твёрдый финансовый кейс

Главная ошибка соло-разработчиков в B2B медтехе: поставить программу знакомым бесплатно «по-братски» и через 2 месяца не иметь ни денег, ни измеримых фактов для новых клиник.

**Протокол пилота (жёсткий чеклист до выхода на рынок):**
1. **Фиксация Базовой Линии в День 0 (до переключения на DENTE):**
   - Записать за прошлые 3 месяца: (а) средний чек, (б) % неявок / пустых окон, (в) сумму незакрытых планов лечения после консультаций/КТ, (г) сколько часов администратор тратил на прозвон, справки КНД 1151156 и подсчёт ЗП врачей.
2. **Условие бесплатного/льготного пилота (честный бартер):**
   - Клиника получает тариф бесплатно/с пожизненной скидкой 50% и миграцию под ключ **в обмен на 3 вещи**:
     1. 2 честных 15-минутных созвона в неделю в первый месяц (выявляем и чиним реальное трение у кресла за сутки — главное преимущество соло-разраба перед гигантами с тикет-системой);
     2. Подписанное право использовать реальные обезличенные цифры (например, «+280 000 ₽ вернули из старых планов за 45 дней») + 2-минутное видео/фото главврача в кабинете с экраном DENTE;
     3. Минимум **2 тёплых знакомства** («Дай контакт двух знакомых владельцев клиник или своего зубного техника/поставщика») после того, как система принесёт первый измеримый результат.
3. **Автоматический отчёт окупаемости внутри DENTE:**
   - Вкладка владельца сама использует `revenue_attribution_events` (`AI_REVENUE...`) и в конце месяца формирует карточку: «DENTE принесла клинике **184 500 ₽** через заполненные отмены и возврат пациентов при стоимости лицензии X ₽». Главврач сам скринит это и кидает в чат знакомых стоматологов!

---

### 4.2. «С кем дружить/бухать и кому платить»: 5 каналов дистрибуции с минимальным CAC

Таргет в Яндексе/ВК по запросу «CRM для стоматологии» перегрет гигантами (клик дорогой, цикл сделки долгий). Соло-разработчик побеждает **через тех людей, которым владельцы клиник уже доверяют свои деньги и компьютеры**:

| № | Кто это (Профиль) | Почему владелец клиники его слушает | Что вы ему предлагаете (Win-Win) | Как на него выйти (конкретно) |
|---|---|---|---|---|
| **1** | **Продавцы и сервис-инженеры стоматологического оборудования (КЛКТ, микроскопы, установки, автоклавы)** | Когда открывается новая клиника или ставят КТ за 3–6 млн ₽, главный врач спрашивает у инженера/менеджера: *«А какая программа нормальная, чтобы с КТ/визиографом нормально дружила и не тупила?»* | **20% lifetime** от платежей клиники (или `5 000–15 000 ₽` разовый бонус за подключение) + **приоритетная интеграция их рентгена/интраорального сканера** в DENTE. Инженер выглядит как герой, который спас клинику от тормозящей CRM! | Региональные дилеры/сервисники (Авито/Телеграм-чаты ремонтников стомат-оборудования, стенды на Dental-Expo/региональных выставках, просто заехать в офис локального медтех-дилера). |
| **2** | **Приходящие сисадмины / 1С-ники / IT-аутсорсеры медклиник** | В каждом городе есть 5–15 человек, которые «обслуживают компы» сразу в 10–30 частных стоматологиях. Они ненавидят глючные базы конкурентов и любят софт, который **не падает, ставится из единого инсталлятора, умеет локально в бекап и не жрёт ОЗУ**. | Отдавать им **лидов на локальную установку/настройку сети и ККТ** за 100% их чека + **20–25% партнёрских** с каждой подписки. Плюс для них: лёгкий перенос и `check:health` в 1 экране. | Фриланс-площадки, локальные ИТ-агентства по автоматизации медицины, мастера, которые настраивают сети в клиниках ваших первых 5 пилотов. |
| **3** | **Инженеры ЦТО ККТ (Эвотор, Атол, Штрих-М, онлайн-кассы)** | Клиника вызывает их при открытии или когда старая CRM «отваливается от кассы перед проверкой». | Прозрачная, железобетонная локальная интеграция с АТОЛ/Штрих/СБП + партнёрская ссылка (`partner_code`) с бонусом за рекомендацию. | В том же городе обойти 5–10 ЦТО ККТ и оставить живую демку на флешке/QR + условие 20% рекуррентных выплат. |
| **4** | **Владельцы зуботехнических лабораторий (ЗТЛ) и дилеры имплантов/расходников** | Каждая ЗТЛ работает с **20–100 клиниками** в регионе. Имплантологические торгпреды знают всех владельцев лично, ездят по клиникам каждый день и постоянно сидят с ними на ужинах/конференциях. | Для ЗТЛ — удобный бесплатный кабинет/портал приёма нарядов из DENTE (меньше потерянных слепков и переделок) + партнёрский % с подключённых клиник. | Через ваших первых 5 пилотных клиник: познакомиться лично с их ЗТЛ и их региональными менеджерами по имплантам (Osstem, Dentium, Straumann, Neobiotech и локальные бренды). |
| **5** | **Курсы и учебные центры для главных врачей, кураторов лечения и админов** | На курсах по «консультированию и продажам планов лечения» врачам показывают 3-тарифные планы и презентацию на iPad. Сегодня им приходится верстать это руками в PowerPoint/PDF! | Бесплатные учебные аккаунты для студентов курса + **встроенные шаблоны их методики** (3-Tier планы + Wheeler 2.5D) внутри DENTE + 20% партнёрка спикеру/школе. | Найти в VK/Telegram 10–15 практиков-преподавателей по стоматологическому менеджменту (не инфоцыган-миллионников, а живых главврачей-наставников с группами по 200–2000 врачей) и дать им готовый инструмент для учеников. |

#### Партнёрский Мини-Кабинет Дилера / Интегратора (`app.dentecrm.ru/partner` — `[ARCHITECT-ADDITIONS]`):
Чтобы сисадмины, инженеры ЦТО ККТ, дилеры КЛКТ и ЗТЛ реально приводили клиники потоком, они получают минималистичный кабинет поверх таблицы `b2b_clinic_referrals`:
- Персональная ссылка + генератор промокода (`-20%` на первый платёж для приведённой клиники);
- Статусы подключённых клиник в реальном времени (`зарегистрировалась → на триале → оплатила → продлила`, строго **`0` ПДн/медицины**);
- Прозрачный баланс рекуррентных выплат в `*Kopecks` (`20%` от каждого продления) и быстрый вывод вознаграждения на расчётный счёт ИП или карту самозанятого (НПД).

---

### 4.3. Прямые механики захвата клиник (без «холодных звонков» роботом)

1. **Троянский конь «Бесплатный аудит упущенной выручки из вашей текущей базы» (`Omni-Migrator 2.0` + `Retention Audit`):**
   - Оффер владельцу клиники (в Telegram/WhatsApp или на встрече):  
     *«Вы работаете в IDENT/DentalPRO/Excel. Дайте выгрузку или доступ на 15 минут — наша утилита без поломки вашей программы построит **PDF-отчёт по вашей реальной базе**: сколько у вас пациентов с незакрытыми планами лечения > 60 дней, сколько пропало на этапе после КТ и сколько упущено на профосмотрах в рублях. Отчёт останется у вас бесплатно, даже если не перейдёте».*
   - Когда владелец видит на СВОЕЙ базе конкретную цифру *«42 пациента, 1 850 000 ₽ заморожено в планах с весны»* и то, что DENTE уже умеет разложить их по **Матрице лидов** и аккуратно вернуть каскадом `Push → TG → MAX → WhatsApp` — продавать саму CRM почти не нужно!
2. **Вирусная петля `Powered by DENTE` на каждом пациенте и враче:**
   - В бесплатном White-Label приложении пациента, на странице онлайн-записи, в 3-Tier презентации плана (которую пациент иногда носит показать в соседнюю клинику «сравнить цены»!) и в PDF справки КНД 1151156 в самом низу аккуратная ссылка: *«Клиника работает на DENTE — посмотреть демо»* (для тарифов с максимальной оплатой плашку можно скрывать галочкой `show_powered_by_badge`).
   - Межклиническая рефералка (`b2b_clinic_referrals`): **«Приведите клинику коллеги — оба получите 1 месяц бесплатно (или скидку `10 000 ₽` на годовой ключ)»**.
   - **Виджет Онлайн-Записи 2.0 (`OnlineBookingWidget`) как пассивный лидогенератор бренда:** каждая клиника, встроившая красивый виджет записи DENTE на свой сайт и в ВКонтакте (`V3-F3`, без «дыр» в расписании), несёт аккуратную нижнюю ссылку «Онлайн-запись работает на DENTE» — коллеги-стоматологи и админы конкурентов сами видят удобство записи и приходят на `/demo`.
3. **Умная партизанская тактика на стоматологических выставках (Dental-Expo / региональные форумы):**
   - Не тратить бюджет на дорогой стенд `500 000+ ₽` на старте! Приходить с iPad + ноутбуком в залы лекций для главврачей/управляющих, за 10 секунд показывать **живую 2.5D зубную формулу Wheeler + Матрицу лидов + бесплатное приложение клиники с их названием прямо на их айфоне за 30 секунд**. Вместо визиток — QR на **моментальное `/demo` на их телефоне + готовый макет их приложения**.
4. **Контент-маркетинг с нулевым «инфобизнесом»:**
   - Telegram-канал / YouTube Shorts / VK Клипы основателя формата «Строю CRM без тормозов и 1С, прямо из кода и реальных клиник»:
     - 30-секундные разборы болей: «Как мы сделали выдачу справки 13% КНД 1151156 в 1 тап вместо 20 минут мучений админа»;
     - «Почему мы отдаём собственное мобильное приложение клиники бесплатно вместо 10 000 ₽/мес»;
     - «Как клиника на 3 кресла вернула X ₽ со старых КТ».

---

## §5. Дорожная карта реализации (`G1 → G4`) и жёсткие инварианты

| Волна | Скоуп и таблицы/файлы | Зависимости | Критерий приёмки (DoD) |
|---|---|---|---|
| **G1 (White-Label PWA + WebPush)** | **`✅ Backend/Shared/SW + UI DONE` (`DDL 0332`, `Horizon-G1G3G4-M7` + `UX-G1G3M7`):** `clinic_mobile_apps`, `push_subscriptions`, PRI `trg_sync_pri_clinic_mobile_apps`, `iconSlicerService` (`sharp`), `/api/portal/:clinicSlug/manifest.webmanifest`, RFC 8291/8292 `0-PHI` WebPush + auto-revoke на logout/`410`, `sw-patient.js`, `patientPushService.ts` + **`PushOptInBanner.tsx`**, **`IosInstallGuideSheet.tsx` (`BottomSheetSurface`)**, **`usePortalPwaPush.ts`** и ревокация на `DENTE_PORTAL_LOGOUT` в `OverviewTabView.tsx`/`modal/index.tsx` (`g1g3WhiteLabelPwaAndPush6G 7/7 PASS`, `01..03_*` PNG `ACCEPT`). Далее по порталу: тотальная переработка дизайна `V3-F10C` | `F10-B` (`ClinicBrandingProvider`), `V3-F10C` (`PatientCabinet`), `R1/R2` | Установка на iOS 16.4+ с брендовой иконкой и именем клиники за 2 тапа; приходящий WebPush **строго без PHI** (`323-ФЗ`), клик открывает визит; `410_GONE` мгновенно переводит каскад на `telegram/max`. |
| **G2 (Продуктовый сайт + `/demo` + Домены РФ)** | **`✅ DONE` локально (`apps/website/`, `VisualQA-L1 ACCEPT`):** Vite 6 MPA SSG + React 19 Islands (`WheelerHeroIsland`/`LossCalculatorIsland`/`WhiteLabelPhonePreviewIsland`/`SelfServiceCheckoutIsland`), `27` маршрутов, `6/6 PASS`, **`/demo` API (`demoSandboxService` TTL 2ч ✅ DONE в `Horizon-G1G3G4-M7`)**; осталось: прод-регистрация `.ru`, DNS в РФ и выкат `demo.dentecrm.ru` | Конкурентный атлас `CRMS_WEBSITES_AND_OFFERS_ATLAS.md`, `M5` лендинги | `0` ПДн в сайте/CDN, PageSpeed Mobile >= 90, кликабельная 2.5D формула на Hero (`6.63 KB gz`), `/demo` без ввода телефона с 3 ролями; осталось домен/DNS РФ и продовый стенд `demo.dentecrm.ru`. |
| **G3 (Self-Service Billing + Автосборка Android APK)** | **`🟡 Backend/Control-Plane DONE` (`Horizon-G1G3G4-M7`, `8/8 cloud-relay PASS`):** `dente_control_plane` DDL (`website_checkout_orders`, `b2b_clinic_referrals`, `trade_in_credits`, `legal_dpa_acceptances`), `saasBillingService` (ИНН/СБП/Trade-In 20%/152-ФЗ DPA/Ed25519 `DENTE1.*`), `apkBuilderService` (AES-256-GCM keystore, fail-closed `signing_key_missing`), `ALLOWED_RELAY_ROUTES` §9.2 (`chunkProtocol.ts`) | `B8 LicensingService`, `apps/cloud-relay`, `apps/patient-android-template/` | Оплата СБП или триал автоматически генерирует валидный Ed25519 ключ; подключение keystore и облачного воркера сборки отдаёт подписанный `.apk` за < 60с. |
| **G4 (GTM-машина и Trojan Audit)** | **`🟡 Engine/PDF & Partner Backend DONE` (`Horizon-G1G3G4-M7`):** `trojanRevenueAuditPdfService` (`*Kopecks BIGINT`, 152-ФЗ маскировка, `%PDF-1.4`) поверх `M5/M7` + `20%` партнёрская программа и выплаты в `saasBillingService` (`2/2 cloudRelayG1 PASS`); остаётся коммерческий запуск пилотов | `M5/M7 Omni-Migrator 2.0`, `R1–R5` | Работающий отчёт упущенной выручки из чужих дампов, автоматическое начисление партнёрских бонусов (`*Kopecks BIGINT`) и запуск 3–5 пилотных клиник. |

### Чеклист жёстких ограничений (Guardrails)
1. **Запрет PHI в Push-уведомлениях (`323-ФЗ`):** никакой стоматологической конкретики, диагнозов, номеров зубов или сумм долга в payload APNs/FCM/WebPush.
2. **Запрет зарубежного MITM-проксирования медицинского трафика (`152-ФЗ` + ТСПУ):** `app.*` и `relay.*` обслуживаются напрямую из сертифицированных ДЦ в РФ без прокладки через зарубежные CDN.
3. **Запрет фейкового демо на реальной БД клиник:** `demo.dentecrm.ru` жёстко изолирован по origin и `isDemoShowcaseMode()` от любых продакшен-клиник; любые внешние SMS/WABA/ККТ-отправки в демо заблокированы.
4. **Деньги и лицензии:** все суммы в `website_checkout_orders` и `b2b_clinic_referrals` строго в `*Kopecks BIGINT`; выдача ключа и учёт оплаты — только идемпотентно внутри `READ WRITE` транзакции через `routeFactories` + Ed25519 подпись `LicensingService`.
5. **Чистота 3-Shell и анти-матрешки (`GEMINI.md`):** Android APK и iOS PWA оборачивают единый `PatientAppShell` (`V3-F6`), соблюдающий `>=44x44px` touch targets, BottomSheet depth=1 и отсутствие дев-жаргона на экране пациента.


---

## §6. Производственная спецификация `apps/website/` (`Astro 5` + Wheeler 2.5D Island + SEO-кластеры vs 40 конкурентов)

> **Цель раздела:** превратить общую концепцию `§3` в готовый производственный чертёж пакета `apps/website/` внутри монорепозитория `C:\Clinic_MVP\dental-crm`, с точным контрастом против всех 40 проанализированных сайтов в [`CRMS_WEBSITES_AND_OFFERS_ATLAS.md`](file:///C:/Clinic_MVP/dental-crm/docs/competitive-audit/CRMS_WEBSITES_AND_OFFERS_ATLAS.md).

### 6.1. Структура пакета `apps/website/` и бюджет производительности (`PageSpeed >= 95`)

```text
apps/website/
├── astro.config.mjs                 # output: "static", integrations: [react(), sitemap(), tailwind()]
├── package.json                     # Astro 5 + React 19 + @dental/shared (только типы/прайс/формула)
├── src/
│   ├── layouts/
│   │   └── BaseLayout.astro         # 0 КБ JS, JSON-LD SoftwareApplication/FAQPage, Yandex.Metrika (consent-safe)
│   ├── pages/
│   │   ├── index.astro              # Главная: Hero + WheelerHeroIsland + TCO-баттл + Калькулятор + White-Label превью
│   │   ├── tariffs.astro            # Открытая сетка (Соло 0/1-3 кресла / Клиника / Сеть) + SelfServiceCheckoutIsland
│   │   ├── demo.astro               # Мгновенный роутер на https://demo.dentecrm.ru/?role=... (3 роли, 0 форм)
│   │   ├── trust.astro              # 152-ФЗ РФ-серверы, локальность без интернета, AI Privacy (шаблон Planet DDS)
│   │   ├── changelog.astro          # Живой публичный Changelog из релиз-тегов (механика StomX / Linear)
│   │   ├── pereezd-s-[vendor].astro # SSG 6 SEO-лендингов: ident | dentalpro | 1c | macdent | stomx | infodent
│   │   ├── features/[slug].astro    # 7 функциональных страниц (zubnaya-formula, plany-lecheniya, kassa-i-zarplata...)
│   │   ├── suitable/[role].astro    # 5 ролевых страниц (solo-vrach, glavvrach, vladelets, admin, ortodont)
│   │   ├── cases/[slug].astro       # Кейсы «До/После за вычетом тарифа» (формат IDENT)
│   │   └── partner.astro            # Посадочная для сисадминов / дилеров КЛКТ / ЦТО ККТ / ЗТЛ (20% lifetime)
│   ├── islands/                     # СТРОГО React 19 Islands с ленивой гидратацией!
│   │   ├── WheelerHeroIsland.tsx          # client:load (<= 38 КБ gz): живая 2.5D одонтограмма Wheeler + 3-Tier смета
│   │   ├── LossCalculatorIsland.tsx       # client:visible: калькулятор утечек + TCO-сравнение vs DentalPRO/IDENT
│   │   ├── WhiteLabelPhonePreviewIsland.tsx # client:visible: введи название клиники + цвет -> превью iPhone/Android
│   │   └── SelfServiceCheckoutIsland.tsx  # client:visible: тариф + DaData ИНН + СБП ЮKassa + Trade-In + 152-ФЗ DPA
│   └── data/
│       ├── competitorMigrations.ts  # Точные матрицы переноса и TCO по 6 конкурентам (ident/dentalpro/1c/...)
│       └── tariffsConfig.ts         # Единая сетка в *Kopecks BIGINT (синхронизирована с Control-Plane API)
```

**Инженерные правила сборки `apps/website/`:**
1. **Нулевой JS на статических страницах:** `/trust`, `/changelog`, `/cases/*`, `/features/*` (кроме островов) отгружаются чистым HTML+CSS (`0 КБ` JS, `FCP < 0.7s` на 3G/4G РФ).
2. **Wheeler 2.5D React Island (`WheelerHeroIsland.tsx`, `<= 38 КБ` gzip):**
   - Использует облегчённый pure-SVG рендер верхнего/нижнего сегмента из нашего `Wheeler 2.5D` с обязательным **`const archUid = useId().replace(/:/g, "")`** (мандат `8ar` — ноль битых `#id`/`url(#...)` клипов!).
   - 3 кликабельных сценария прямо в Hero без загрузки всей CRM: **`Физиологическая норма`** | **`Имплантат + коронка на 36`** | **`План Эконом / Оптимум / Премиум`** — клик по зубу `36` мгновенно пересчитывает 3-тарифную смету справа (гибрид визуальной магии `Linear` + стоматологического сторителлинга `UNIVERSE-Дента`!).
   - **Ноль дев-жаргона (`8zg`):** на всём сайте запрещены слова `ReAct`, `BiDi`, `LLM`, `RAG`, `IndexedDB`, `UUID`, `WebSocket`, `043/у`, `804н`, `54-ФЗ` в заголовках кнопок — только живой язык клиники (*«Медкарта приёма»*, *«Прейскурант»*, *«Касса»*, *«Работает даже без интернета»*).

---

### 6.2. Точная матрица отстройки от 40 конкурентов (`CRMS_WEBSITES_AND_OFFERS_ATLAS.md`)

| Конкурент (из дампа 40 сайтов) | Главная боль / барьер на сайте конкурента | Прямой контр-удар на сайте DENTE (`apps/website/`) |
|---|---|---|
| **DentalPRO** (`dental-pro.online`) | База `8 892–13 180 ₽/мес` (при 60 мес!) + `40 000 ₽` внедрение (`< 6 мес`) + `17 000 ₽/мес` AI-снимки + `10 900 ₽/мес` AI-звонки + демо только через менеджера `8:00–17:00` | **TCO-баттл на `/pereezd-s-dentalpro` и в калькуляторе:** всё встроено в базу (`Built In, Not Bolted On` как у `Oryx`), `0 ₽` внедрение, `0 ₽` за White-Label приложение, мгновенный вход в `/demo` 24/7 без менеджера, автоперенос SimplePlan/FinPlan и формулы `100/101/102` через `Omni-Migrator 2.0`. |
| **IDENT** (`dent-it.ru`) | Демо только Windows-установщик на email + «пришлите скан паспорта/ИНН и подписанный договор» + отсечение соло-врачей («минимум 2 кресла и админ») | **Страница `/pereezd-s-ident`:** мгновенное браузерное `/demo` + нативный Desktop/Mac/iPad/Android, **соло-режим 1 кресла без обязательного ассистента**, покупка по СБП или автосчёту по ИНН за 2 минуты без сканов паспорта, прямой Read-Only перенос MS SQL `IDENT` с сохранением `SalaryPrice` и авансов (тег `1215` без дубля чека ККТ!). |
| **1С:Медицина / БИТ** (`stoma1c.ru`) | Скрытые цены в конфигураторе, коробка `51 600 ₽` + клиентские лицензии + привязка к 1С-франчайзи за каждый чих | **Страница `/pereezd-s-1c`:** `0` франчайзи, прямой OData `$metadata` импорт любой допиленной 1С (`DeletionMark eq false`), работа на старом ПК `4 ГБ ОЗУ / HDD` без тормозов 1С. |
| **Инфодент / D4W / ArchiMed+** (`sdsys.ru`, `d4w.ru`) | Закрытый прайс через ТЗ, устаревший Delphi UI (на `d4w.ru` видны PHP Notice!), заложники локального Firebird `WIN1251` | **Страница `/pereezd-s-infodent`:** прямой Read-Only импорт Firebird `.fdb/.fbk` (`WIN1251` + очистка RTF `CLHIST`), современный интерфейс 120 FPS + локальный режим без интернета (как привыкли в клинике!). |
| **StomX / Medesk / МИС 32top** (`stomx.ru`, `mis.32top.ru`) | У `StomX` старый дизайн 2015 года и нет веб-демо; у `Medesk` слабая стоматология; у `32top` нет локальной офлайн-работы | Перенимаем их лучшие механики (вечный честный бесплатный/соло старт + живой `Changelog` + кресельная прозрачность + **Trade-In зачёт остатка старой МИС** по модели `32top /compensation`), но бьём глубиной 2.5D Wheeler, бесплатным White-Label приложением и офлайн-режимом. |
| **MacDent** (`macdent.kz`) | Лидер РК, но тарифы прячет в WhatsApp-бот и внедрение `~$200` | **Страница `/pereezd-s-macdent`:** открытая цена в `KZT / RUB`, перенос базы без оплаты внедрения, готовый мультивалютный режим СНГ (`RUB | KZT | BYN | UZS`). |
| **Западные SOTA (`Linear`, `Cal.com`, `Arcade`, `Attio`, `Jane App`)** | Лучшие в мире конверсионные механики self-serve | Вшиваем в DENTE напрямую: живой продукт в Hero (`Linear/Cal.com`), 3-ролевой вход в `/demo` (`Arcade`), **бесплатная загрузка реального прайса Excel прямо на триале (`Attio Import2`)**, честный блок AI Privacy (`Planet DDS / Jane App`) и промо-дожим `-25%` при оплате за 7 дней триала (`Altegio HELLO30`). |

---

### 6.3. SEO-посадочные `/pereezd-s-[vendor]` (6 обязательных SSG-страниц)

Каждая из 6 страниц (`/pereezd-s-ident`, `/pereezd-s-dentalpro`, `/pereezd-s-1c`, `/pereezd-s-macdent`, `/pereezd-s-stomx`, `/pereezd-s-infodent`) генерируется статически из типизированного словаря `src/data/competitorMigrations.ts` и содержит 5 обязательных конверсионных блоков:
1. **Hero с конкретной болью вендора** (например для IDENT: *«Переезд с IDENT на DENTE за 1 выходной — сохраняем наряды, формулу, `SalaryPrice` и авансы без повторного чека ККТ»*).
2. **Честная матрица переноса** (что переносится автоматически из конкретной СУБД/API вендора: пациенты, врачи, история визитов, зубная формула, планы, счета, авансы/долги, снимки DICOM, незакрытые наряды ЗТЛ).
3. **Оффер `Trojan Revenue Audit`:** *«Не уверены, стоит ли переезжать? Загрузите тестовую выгрузку — за 60 секунд получите бесплатный PDF „Сколько денег заморожено в вашей текущей базе“»*.
4. **Калькулятор экономии + Trade-In компенсация остатка лицензии:** при переходе с оплаченной годовой подписки конкурента дарим до `3–6` месяцев DENTE бесплатно по скану акта/счёта конкурента.
5. **JSON-LD `FAQPage`** с реальными поисковыми вопросами главврачей (*«Пропадут ли рентген-снимки из EzDent/Sidexis?»*, *«Что будет с внесёнными авансами пациентов по 54-ФЗ?»*, *«Нужно ли останавливать клинику?»*).

---

## §7. Производственная изоляция и авто-очистка `/demo` (`demo.dentecrm.ru`)

> **Принцип:** Посетитель нажимает `Открыть живую программу` на сайте и через **`< 2 секунд`** уже кликает по реальным зубам, расписанию и кассе — **без телефона, без SMS, без почты и без единого шанса затронуть боевую БД клиник или слить бюджет на SMS/LLM!**

### 7.1. Архитектура «Shared Read-Only Base + Ephemeral Overlay (`TTL 2ч`)»

```mermaid
flowchart LR
    USER["Посетитель с сайта<br/>?role=solo_doctor|owner|admin"] --> EDGE["Caddy TLS 1.3<br/>demo.dentecrm.ru<br/>Rate Limit 30 req/min"]
    EDGE --> API["DENTE Demo API<br/>(isDemoShowcaseMode() = true<br/>Отдельный PG-инстанс на Узле 1!)"]

    API -->|"Чтение тяжелых ассетов (0 копирования!)"| RO["Shared Read-Only Media Bucket<br/>Общие ОПТГ / КЛКТ / фотопротоколы<br/>(~120 МБ шаблон на ВСЕХ юзеров)"]
    API -->|"Клон лёгких строк (~180 КБ) за < 120 мс"| OV["Ephemeral Demo Tenant<br/>org_id = demo_<nanoid><br/>TTL = 2 часа (cleanup cron 15m)"]
    API -->|"Блокировка внешних сливов"| FW["Demo Outbound Firewall<br/>SMS/WABA/TG/ККТ/ЕГИСЗ -> Mock Sink<br/>LLM -> max 3 запроса/сессию + кэш"]
```

### 7.2. Жёсткие инженерные инварианты песочницы `demo.dentecrm.ru`
1. **Физическая изоляция от боевых клиник (`152-ФЗ`):**
   - `demo.dentecrm.ru` крутится на **Узле 1 (Public Edge)** со своей отдельной мини-БД PostgreSQL 18 (`dente_demo_sandbox`), **НИКОГДА** не деля инстанс PG18 с `app.dentecrm.ru` (Узел 2).
   - Отдельный домен (`demo.dentecrm.ru`) гарантирует `0` пересечений `localStorage`, IndexedDB Outbox и `HttpOnly` кук с рабочими аккаунтами клиник.
2. **Мгновенное клонирование шаблона с «динамическим сегодня» (`< 120 мс`):**
   - В БД живёт 1 эталонный шаблон `demo_template_v1` (30 реалистичных вымышленных пациентов РФ, 4 врача, 12 приёмов, 3-Tier планы, активные гарантии, 5 карточек в `LeadJourneyMatrixView`, готовая аналитика выручки).
   - При первом заходе `POST /api/demo/session` (`definePublicRoute`, без логина!) клонирует только текстовые строки в новый `organization_id = uuidv7()` (с **автосдвигом дат расписания на текущее «сегодня»** в часовом поясе браузера, чтобы календарь всегда выглядел живым!) и возвращает подписанный `demoToken` (`exp: 2h`).
   - **Общие read-only DICOM и фото:** `imaging_studies.storage_key` в клонированной демо-клинике ссылается на неизменяемый read-only префикс `shared-demo-assets/` — на `100` одновременных посетителей тратится **`0` лишних мегабайт диска**!
3. **Защита бюджета от ботов и DDoS (`4 ГБ–8 ГБ RAM` Узла 1):**
   - **Лимит активных песочниц:** максимум `100` живых демо-тенантов одновременно (при превышении вытесняется самый старый неактивный `LRU` — защита диска и RAM).
   - **TTL-сборщик мусора и защита PG от TOAST/dead-tuple bloat (`demoCleanupCron` каждые `15 мин`):** удаляет все `organizations WHERE is_demo_sandbox = true AND demo_expires_at < now()` батчами без длинной блокировки, при `autovacuum_vacuum_scale_factor = 0.05` (частый мягкий `VACUUM` вместо раздувания таблиц!).
   - **Zero-Cost Outbound Firewall (`isDemoShowcaseMode() === true`):**
     - `SMS (sms.ru)`, `WhatsApp WABA`, `Telegram Bot` (внешним чатам), `ЕГИСЗ`, `ККТ АТОЛ/Штрих`, `ЮKassa`: жёстко перенаправляются в `DemoMockSink` с красивым визуальным тостом в UI (*«В демо-режиме реальное SMS не отправляется — так сообщение увидит пациент»*).
     - **Защита ИИ-бюджета (`<= 500 ₽/день` общий кап + защита от ботов):** на 1 демо-сессию/IP разрешено до **`3`** живых вызовов `SOTA_FAST_CASCADE` (`max_tokens <= 400`) **только после подтверждённого реального интерактива в браузере (signed interaction token)**, а 3 предзаготовленных сценария квеста в демо-баннере отвечают из детерминированного кэша за `0 ₽`! При достижении глобального дневного потолка `500 ₽/день` демо автоматически переходит в кэш-режим без падения интерфейса.
     - **Rate Limit (Caddy + Fastify):** `30 req/min` на `/24` IPv4 (`/64` IPv6) для мутаций, `3` новых демо-сессии в час на IP.
4. **Плавающий Demo-Banner с переключателем 3 ролей (соблюдая `8am`, `0` перекрытий CTA):**
   - Тонкая полоса `h-10` в самом верху (`z-30`, не перекрывает Primary CTA и `MobileBottomNav`): переключение `[ Соло-врач (1 кресло) | Главврач / Владелец | Администратор ]` на лету меняет RBAC и `ClinicCapabilities` в той же сессии + кнопка **`Начать 14 дней бесплатно`** (пробрасывает выбранную роль сразу в чекаут/онбординг!).


---

## §8. Производственный конвейер бесплатных White-Label приложений (`G1 / G3`)

### 8.1. Авто-нарезка иконок на `sharp@^0.35.3` из `ClinicBrandingProvider` (`F10-B`)

Библиотека **`sharp@^0.35.3`** уже установлена в `apps/api/package.json:49`. Когда владелец клиники загружает логотип в Настройках бренда (`F10-B`), фоновая задача (строго **вне PG TX**, ограничение входного файла `<= 5 МБ`, запрет SVG с `<script>`/`<foreignObject>`) автоматически нарезает и кладёт в `MediaVault` / `Selectel S3` 5 детерминированных PNG-ассетов с `sha256` в имени файла (`Cache-Control: public, max-age=31536000, immutable`):

| Выходной файл | Размер | Инженерные правила рендера (`sharp`) | Где используется |
|---|---:|---|---|
| `icon-180.png` | `180×180` | **Обязательно `.flatten({ background: backgroundColorHex })`!** iOS Safari рендерит прозрачный альфа-канал у `apple-touch-icon` как чёрный квадрат — плоская заливка `background_color_hex` + отступ `12%` спасает логотип! | `<link rel="apple-touch-icon" sizes="180x180" ...>` |
| `icon-192.png` | `192×192` | `fit: "contain"`, подложка `backgroundColorHex`, отступ `10%`, PNG compressionLevel `9` | `manifest.webmanifest` (`purpose: "any"`) |
| `icon-512.png` | `512×512` | `fit: "contain"`, подложка `backgroundColorHex`, отступ `10%` | `manifest.webmanifest` (`purpose: "any"`), Android Splash |
| `icon-512-maskable.png` | `512×512` | **W3C Maskable Safe-Zone (`80%`):** логотип масштабируется в центральный круг `384×384` поверх сплошного `primaryColorHex` / `backgroundColorHex`, чтобы круглые/каплевидные маски Xiaomi/Samsung/Pixel не резали края логотипа! | `manifest.webmanifest` (`purpose: "maskable"`), Android Adaptive Icon |
| `favicon-32.png` | `32×32` | Чёткий даунскейл `lanczos3` | Вкладка браузера `/p/:clinicSlug` |

### 8.2. Динамический `manifest.webmanifest`, iOS `16.4+` Guided Install и VAPID WebPush (`0 ₽`, `0 PHI`)

1. **Серверная подстановка `<head>` для `/p/:clinicSlug/*` (критично для iOS Safari!):**
   - `Caddy` / Fastify-роут раздачи портала `/p/:clinicSlug/*` инжектит в HTML **до исполнения React** теги именно этой клиники (чтение из лёгкого `BoundedTtlMap` кэша `TTL 5 мин`, сброс при обновлении бренда):
     ```html
     <title>{{appName}}</title>
     <link rel="manifest" href="/api/portal/{{clinicSlug}}/manifest.webmanifest" />
     <link rel="apple-touch-icon" sizes="180x180" href="/api/portal/{{clinicSlug}}/icon-180.png?v={{iconHash}}" />
     <meta name="apple-mobile-web-app-capable" content="yes" />
     <meta name="apple-mobile-web-app-title" content="{{shortName}}" />
     <meta name="theme-color" content="{{primaryColorHex}}" />
     ```
2. **Контракт `IosInstallGuideSheet` + VAPID WebPush (`web-push`):**
   - Детектор `isIosSafari && !window.matchMedia('(display-mode: standalone)').matches` показывает спокойную 2-шаговую карточку `BottomSheetSurface` (`rounded-t-[24px]`, `>= 44px` кнопки) с живой иконкой `icon-180.png` клиники.
   - Внутри установленного standalone-приложения кнопка **«Включить напоминания»** строго по `onClick` вызывает `Notification.requestPermission()` → `reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` → `POST /api/portal/:clinicSlug/push/subscribe`.
   - **Санитайзер `sanitizePushPayload` (`323-ФЗ`):** regex + allowlist-проверка ДО вызова APNs/FCM/RuStore — **0 кодов МКБ-10, 0 номеров зубов, 0 названий процедур, 0 сумм долга**! При HTTP `404`/`410` подписка помечается `is_active = false, revoked_at = now()`, и `SmartChannelResolver` (`R2`) мгновенно переключается на `telegram → max → whatsapp → vk → sms`.

### 8.3. Фоновая фабрика подписанного Android `.apk` (`ApkBuilderWorker` + RuStore + QR-тейблтент)

1. **Единый тонкий шаблон `apps/patient-android-template/` (Capacitor 8 + WebView + FCM + RuStore Push SDK):**
   - Оборачивает `https://{portalHost}/p/{clinicSlug}/?source=android_apk` без дублирования бизнес-логики (`100%` общий `PatientAppShell`).
   - Встроенный **Deep-Link возврата из банков СБП** (`AndroidManifest.xml` intent-filter `dente-{sanitizedSlug}://payment-return` + App Links `https://{portalHost}/p/{clinicSlug}/payment-return`), чтобы после оплаты в СберБанк Онлайн / Т-Банке / ВТБ пациент возвращался прямо в чек в приложении клиники!
   - Поддержка **2 пуш-транспортов**: `FCM` (если есть Google Play Services) + **`RuStore Push SDK`** (для Huawei/Honor и телефонов без GMS в РФ).
2. **Изолированный конвейер сборки (`ApkBuilderWorker`, `35–55 сек`, `0` нагрузки на боевой API):**
   - **Валидация параметров (0 Gradle/Shell-инъекций!):** `clinicSlug` строго `/^[a-z][a-z0-9_]{2,30}$/`, `primaryColorHex` строго `/^#[0-9a-fA-F]{6}$/`, `appName` санитизируется XML-экранированием (`escapeAndroidXml`).
   - **Постоянный `PKCS12` Keystore на клинику:** при первой сборке `keytool -genkeypair -keystore clinic.p12 -storetype PKCS12 -keyalg RSA -keysize 2048 -validity 10000` шифруется через `KeyRing` (`AES-256-GCM`, `v1:<kid>:...`) и сохраняется в `clinic_mobile_apps.apk_keystore_encrypted`. Все последующие обновления версии (`android_version_code++`) подписываются тем же ключом — у пациентов апдейт ставится поверх без ошибки *«Пакет конфликтует с существующим»*!
   - **Сборка и публикация (`.apk` + `.aab` для RuStore):** Docker-воркер с прогретым кэшем Gradle/SDK выполняет `./gradlew assembleRelease bundleRelease` → `apksigner verify` → считает `SHA-256` → загружает в `Selectel/YC S3` (`s3://dente-public-assets/apk/{clinicSlug}/app-v{code}.apk` и `.aab`) → обновляет `apk_build_status = 'ready'`, `apk_download_url`, `apk_sha256`. Экспорт `.aab` критичен против предупреждений Play Protect при sideloading: при публикации в **RuStore** (бесплатная верификация ООО клиники через Госуслуги/СберБизнес) приложение скачивается без единого пугающего диалога безопасности; если же клиника ещё не опубликовалась в RuStore — Smart QR на iOS и сомнительных прошивках по умолчанию приоритетно предлагает моментальную PWA-установку.
   - **Инвариант компактного `.apk` (`8.81 МБ`) и On-Demand STT как в Telegram (`[USER-DIRECTIVE]`):** пациентские White-Label APK и базовая сборка врача принципиально **НЕ включают** тяжелые ONNX/Whisper веса (сборка остаётся `35–55 сек`, бинарник `~8.81 МБ`). Офлайн-распознавание речи в мобильном кабинете врача на iOS использует системный `Apple SFSpeechRecognizer` (`0 МБ`), а на Android докачивается отдельно On-Demand (`sherpa-onnx 40–75 МБ` / `whisper.cpp base` с блокировкой тяжёлых моделей при RAM `< 6 ГБ`); фотопротокол с камеры уходит напрямую в фоновый `Confidence-Gated Triage` (`CLINICAL_AI_BRAIN §2.6.1 & §7.3.1`).
   - **Раздача за `0 ₽`:** в Настройках клиники мгновенно доступен **A4 PDF тейблтент на ресепшен** со Smart QR (`/p/:clinicSlug/get-app`: iPhone → Guided PWA; Android → прямое скачивание `.apk` или кнопка `RuStore`, если клиника указала `rustore_app_url`) + 1-страничная инструкция бесплатной публикации `.apk` в **RuStore** через кабинет юрлица (Госуслуги/СберБизнес).

---

## §9. Control-Plane SaaS Биллинг, Боевой Деплой РФ (`Selectel / Yandex Cloud`), `cloud-relay` и Юнит-Экономика

### 9.1. Физическая изоляция Control-Plane БД (ВНЕ тенантной медБД!) и Self-Service Биллинг

> **🛑 ЖЁСТКОЕ АРХИТЕКТУРНОЕ ПРАВИЛО:** Таблицы SaaS-продаж, биллинга подписок DENTE, партнёрских выплат и акцептов оферт живут в **отдельной базе данных `dente_control_plane`** (на Узле 1 рядом с `apps/cloud-relay` и `LicensingService`), а НЕ в мультитенантной медБД `dente_medical_prod` (Узел 2 с `FORCE RLS`). Это исключает смешение финансового контура вендора DENTE с ПДн пациентов клиник (`152-ФЗ`) и упрощает DR-бэкап.

#### Полный состав таблиц `dente_control_plane`:
1. `website_checkout_orders` (см. `§3.4` — заказы на триал / СБП ЮKassa / безнал ООО/ИП, строго `*Kopecks BIGINT`).
2. `b2b_clinic_referrals` (см. `§3.4` — партнёры: дилеры КЛКТ, сисадмины, ЦТО ККТ, ЗТЛ, спикеры; рекуррентный баланс `20%` в `*Kopecks BIGINT`).
3. **Дополнения Control Plane (`trade_in_credits`, `legal_dpa_acceptances`, `partner_payouts`):**
   ```sql
   -- 1. Акцепт оферты EULA и Поручения на обработку ПДн (152-ФЗ ч. 3 ст. 6) при чекауте
   CREATE TABLE legal_dpa_acceptances (
     id                    UUID PRIMARY KEY DEFAULT uuidv7(),
     checkout_order_id     UUID NOT NULL REFERENCES website_checkout_orders(id) ON DELETE CASCADE,
     clinic_inn            TEXT NOT NULL,
     clinic_legal_name     TEXT NOT NULL,
     eula_version          TEXT NOT NULL,              -- напр. '2026-12-v1'
     eula_sha256           TEXT NOT NULL,
     dpa_152fz_version     TEXT NOT NULL,              -- Договор поручения ПДн
     dpa_152fz_sha256      TEXT NOT NULL,
     accepted_by_email     TEXT NOT NULL,
     accepted_by_phone     TEXT NOT NULL,
     accepted_ip           INET NOT NULL,
     accepted_user_agent   TEXT NOT NULL,
     signed_pdf_s3_key     TEXT,                       -- Архив сформированного Поручения ПДн
     edo_operator          TEXT CHECK (edo_operator IN ('diadoc', 'sbis', 'pdf_only')),
     accepted_at           TIMESTAMPTZ NOT NULL DEFAULT now()
   );

   -- 2. Trade-In компенсация остатка оплаченной старой МИС (аналог 32top /compensation)
   CREATE TABLE trade_in_credits (
     id                        UUID PRIMARY KEY DEFAULT uuidv7(),
     checkout_order_id         UUID NOT NULL REFERENCES website_checkout_orders(id) ON DELETE CASCADE,
     competitor_vendor_code    TEXT NOT NULL,          -- 'ident' | 'dentalpro' | '1c' | 'stomx' | 'sqns' | 'macdent'
     proof_document_s3_key     TEXT NOT NULL,          -- Скан оплаченного счёта/акта конкурента
     remaining_months_claimed  INTEGER NOT NULL CHECK (remaining_months_claimed BETWEEN 1 AND 12),
     granted_bonus_months      INTEGER NOT NULL DEFAULT 0 CHECK (granted_bonus_months BETWEEN 0 AND 6),
     status                    TEXT NOT NULL DEFAULT 'pending_review'
       CHECK (status IN ('pending_review', 'approved', 'rejected')),
     reviewed_at               TIMESTAMPTZ,
     created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
   );

   -- 3. Реестр выплат дилерам / сисадминам / ЗТЛ (Портал /partner)
   CREATE TABLE partner_payouts (
     id                    UUID PRIMARY KEY DEFAULT uuidv7(),
     referral_id           UUID NOT NULL REFERENCES b2b_clinic_referrals(id) ON DELETE RESTRICT,
     amount_kopecks        BIGINT NOT NULL CHECK (amount_kopecks > 0),
     payout_kind           TEXT NOT NULL CHECK (payout_kind IN ('self_employed_npd', 'ip_bank_transfer', 'license_credit')),
     recipient_requisites  TEXT NOT NULL,              -- Шифрованный через KeyRing расчётный счёт / ИНН НПД
     npd_receipt_url       TEXT,                       -- Чек «Мой налог» для самозанятого
     status                TEXT NOT NULL DEFAULT 'requested'
       CHECK (status IN ('requested', 'paid', 'rejected')),
     paid_at               TIMESTAMPTZ,
     created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
   );
   ```

#### Сквозной поток чекаута (0 менеджеров, 2 минуты до рабочей лицензии):
1. **DaData ИНН автозаполнение (`POST /api/billing/lookup-inn`):** вводим ИНН → получаем название ООО/ИП, КПП, ОГРН, юрадрес, ФИО директора (бесплатный лимит DaData `10 000` запросов/день).
2. **Акцепт `152-ФЗ` + EULA:** чекбокс акцепта Лицензионного договора и Поручения на обработку ПДн (`152-ФЗ` ч. 3 ст. 6) → запись в `legal_dpa_acceptances` (IP, SHA-256 текста, реквизиты из DaData) + генерация PDF с печатью/ЭДО.
3. **Оплата и выдача Ed25519 лицензии (`LicensingService` `B8`):**
   - **СБП / Карта (ЮKassa):** `POST /api/yookassa/webhook` (`defineWebhookRoute`, проверка IP-сети ЮKassa `185.71.76.0/27`, `185.71.77.0/27`, `77.75.153.0/25`, `77.75.156.11/32`, `77.75.156.35/32` + обратный `GET /v3/payments/{id}` с идемпотентностью!) → статус `paid` → мгновенный выпуск подписанного `Ed25519` ключа лицензии (`B8`) + начисление `20%` партнёру в `b2b_clinic_referrals`!
   - **Счёт на ООО/ИП с ГОСТ-QR:** генерация PDF-счёта с QR-кодом ГОСТ Р 56042-2014 (`ST00012|Name=...|PersonalAcc=...|BIC=...`) + **5-дневный временный Ed25519 ключ строго после SMS-OTP и антифрод-проверки `<= 1` неоплаченного временного ключа на `clinic_inn` (`MINE-22`)**, чтобы честные клиники начинали работу в ту же минуту, а перебор ИНН ради вечного бесплатного триала был невозможен!
   - **Trade-In остатка старой МИС:** при оплате годовой лицензии загрузка акта/счёта `DentalPRO`/`IDENT`/`1С` продлевает срок действия Ed25519 ключа на `+1..6` месяцев бесплатно.
   - **Портал дилеров `app.dentecrm.ru/partner`:** показывает воронку приведённых клиник (`зарегистрировалась → на триале → оплатила → продлила`, строго **`0` ПДн пациентов и `0` медицинских данных**!), рекуррентные начисления в `*Kopecks` и кнопку вывода на ИП / самозанятого НПД.

---

### 9.2. Точный diff расширения `ALLOWED_RELAY_ROUTES` в `apps/cloud-relay/src/chunkProtocol.ts:379-400`

В живом коде `apps/cloud-relay/src/chunkProtocol.ts:379-400` сейчас разрешено ровно `20` путей. Для работы мобильного фотопротокола (QR-мост), White-Label PWA/Push, публичных смет/ПЭП, рассрочек, гарантий и РФ-вебхуков за NAT клиники без белого IP требуется добавить ровно **`12`** префиксов (с сохранением `sanitizeRelayHeaders` `:438-449`, вырезающего `x-organization-id` и `x-dente-admin-secret`!):

```typescript
// apps/cloud-relay/src/chunkProtocol.ts (дополнение к текущим 20 маршрутам на строках 379-400)
export const ALLOWED_RELAY_ROUTES_ADDITIONS = [
	// 1. Мобильный фотопротокол и QR-скан документов со смартфона (H6 / V3-F3)
	{ path: "/api/photo-bridge", exact: false },
	// 2. Бесплатные White-Label клиентские PWA, орто-фоточекины, иконки, Smart QR и WebPush (G1 / G3 / V3-A3)
	{ path: "/api/portal/manifest", exact: false }, // и /api/portal/:slug/manifest.webmanifest (через нормализатор)
	{ path: "/api/portal/push", exact: false },
	{ path: "/api/portal/get-app", exact: false },
	{ path: "/api/portal/ortho/checkins", exact: false },
	// 3. Публичные 3-Tier сметы/телеметрия, ПЭП-согласия, рассрочки и гарантии (F10-B / L1 / R5)
	{ path: "/api/public/budget", exact: false },
	{ path: "/api/public/budgets", exact: false },
	{ path: "/api/public/consents", exact: false },
	{ path: "/api/installments", exact: false },
	{ path: "/api/warranty", exact: false },
	// 4. Вебхуки РФ-мессенджеров, агрегаторов и ЮKassa (R1 / R2 / G3)
	{ path: "/api/max/webhook", exact: false },
	{ path: "/api/vk/webhook", exact: false },
	{ path: "/api/integrations/sberhealth", exact: false },
	{ path: "/api/integrations/napopravku", exact: false },
	{ path: "/api/integrations/prodoctorov", exact: false },
	{ path: "/api/integrations/yandex-maps", exact: false },
] as const;
```

> **Анти-грабля по `/api/portal/:clinicSlug/*`:** В текущей проверке `isRouteAllowedForRelay` (`chunkProtocol.ts:415-419`) проверяется только статический префикс `startsWith`. Поскольку `clinicSlug` — динамический сегмент (`/api/portal/dentalux/manifest.webmanifest`, `/api/portal/dentalux/icon-180.png`, `/api/portal/dentalux/push/subscribe`, `/api/portal/dentalux/get-app`), в `isRouteAllowedForRelay` необходимо добавить строгий regex-allowlist для сегмента клиники:
> `^\/api\/portal\/[a-z][a-z0-9_-]{1,40}\/(manifest\.webmanifest|icon-(180|192|512)(-maskable)?\.png|favicon-32\.png|get-app|push\/(subscribe|unsubscribe)|ortho\/checkins)$`
> — **НИКОГДА** не открывать голый префикс `{ path: "/api/portal", exact: false }` целиком, чтобы не расширить поверхность атаки релея!

---

### 9.3. Боевой деплой РФ (`Selectel / Yandex Cloud`): `deploy/docker-compose.prod.yml` и `deploy/Caddyfile` (`TLS 1.3`)

На `04.12.2026` текущие `deploy/Caddyfile` (`24L`, проксирует только `bot.dente-clinic.ru`) и `deploy/docker-compose.prod.yml` (`145L`, содержит только `caddy`, `cloud-relay`, `booking-server`, `redis`) отстают от целевой 5-субдоменной архитектуры РФ (`152-ФЗ`). Ниже — **целевой боевой конфиг Узла 1 (Public Edge + Control Plane + Demo) и Узла 2 (Cloud Clinic Core)** в ДЦ Москва/СПб (`Selectel` / `Yandex Cloud`, аттестат 152-ФЗ УЗ-2, **0 зарубежных Cloudflare/CDN-прокси на ПДн!**):

#### 1. Целевой `deploy/Caddyfile` (`TLS 1.3`, HTTP/3 QUIC, строгая изоляция 5 субдоменов)
```caddyfile
{
	email {$ACME_EMAIL}
	# DNS-01 через Selectel / REG.RU API (поддержка wildcard и custom domains клиник)
	servers {
		protocols h1 h2 h3
	}
}

(security_headers) {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}
}

# 1. Публичный сайт Astro (0 ПДн, 0 CRM-кук)
www.dentecrm.ru {
	redir https://dentecrm.ru{uri} permanent
}

dentecrm.ru {
	import security_headers
	encode zstd gzip
	root * /srv/website-dist
	file_server
	header /_astro/* Cache-Control "public, max-age=31536000, immutable"
	handle /api/billing/* {
		reverse_proxy control-plane-api:4100
	}
	handle /api/yookassa/webhook {
		reverse_proxy control-plane-api:4100
	}
}

# 2. Изолированное живое /demo (отдельный origin + отдельная БД dente_demo_sandbox!)
demo.dentecrm.ru {
	import security_headers
	encode zstd gzip
	tls {
		protocols tls1.3
	}
	handle /api/* {
		reverse_proxy demo-api:3200
	}
	handle {
		root * /srv/web-dist
		try_files {path} /index.html
		file_server
	}
}

# 3. Облако боевых клиник + Бесплатные White-Label пациентские порталы (/p/:clinicSlug)
app.dentecrm.ru {
	import security_headers
	encode zstd gzip
	tls {
		protocols tls1.3
	}
	# Инжекция per-clinic meta-тегов iOS manifest/icon до исполнения JS (Узел 1 -> Узел 2 / Cell Router по WireGuard/VPC)
	handle /p/* {
		reverse_proxy clinic-core-api:3000
	}
	handle /api/* {
		reverse_proxy clinic-core-api:3000 {
			flush_interval -1 # обязательный мгновенный стрим SSE для AI/голоса и WebSocket без буферизации!
		}
	}
	handle {
		root * /srv/web-dist
		try_files {path} /index.html
		file_server
	}
}

# 4. NAT-туннель для локальных Electron .exe клиник, лицензий B8 и шифрованных бэкапов
relay.dentecrm.ru {
	import security_headers
	tls {
		protocols tls1.3
	}
	reverse_proxy cloud-relay:4000 {
		flush_interval -1
	}
}

# 5. Статическая база знаний и правовые документы (152-ФЗ, КНД 1151156, оферта)
docs.dentecrm.ru {
	import security_headers
	encode zstd gzip
	root * /srv/docs-dist
	file_server
}
```

#### 2. Целевая топология `deploy/docker-compose.prod.yml` (разнесение Узел 1 vs Узел 2)
```yaml
# УЗЕЛ 1 (Public Edge: 4 vCPU / 8 GB RAM / 80 GB NVMe, Selectel/YC РФ)
# Сервисы:
#   - caddy (TLS 1.3 + HTTP/3 + раздача статики apps/website и docs)
#   - cloud-relay (apps/cloud-relay, DCR1 64 KiB, ALLOWED_RELAY_ROUTES +32 пути, 0 PHI at rest)
#   - control-plane-api (LicensingService Ed25519, ЮKassa СБП, DaData ИНН, /partner, trade_in)
#   - pg-control-plane (PG18: dente_control_plane — ТОЛЬКО SaaS-биллинг и лицензии!)
#   - demo-api + pg-demo-sandbox (PG18: dente_demo_sandbox — эфемерные демо TTL 2ч + cron 15m)
#   - redis (rate-limit + очередь сборок APK)
#
# УЗЕЛ 2 (Cloud Clinic Core: 4-8 vCPU / 16 GB RAM / 160+ GB NVMe, аттестат 152-ФЗ УЗ-2)
# Сервисы:
#   - clinic-core-api (apps/api, --max-old-space-size=2048, pg.Pool max=10, FORCE RLS)
#   - pg-medical-prod (PG18: dente_medical_prod — ТОЛЬКО медданные клиник + ежедневный WAL/basebackup -> S3 cold)
#   - apk-builder-worker (изолированный on-demand контейнер с кэшем Gradle + Android SDK, 0 доступа к медБД!)
```

---

### 9.4. Конфигурация `Selectel S3` / `Yandex Object Storage` (`hot/cold` бакеты + CORS для Presigned PUT)

Для облачных клиник, мобильного фотопротокола (`ChairsidePhotoQrBridgeModal`) и шифрованных бэкапов `DENTETB2` заводятся **3 раздельных бакета** в РФ-регионе (`ru-1` Selectel / `ru-central1` Yandex Cloud):

| Бакет S3 (РФ) | Класс хранения / Lifecycle | Доступ | Назначение |
|---|---|---|---|
| `dente-media-hot-ru` | **Standard (Hot)** → через **`365` дней** авто-перевод в **Cold/Ice** (экономия `-70%` на старых КЛКТ!) | Private + Presigned PUT/GET (`TTL 10 мин`) | Фотопротокол, ОПТГ, КЛКТ (DICOM), STL-сканы, PDF смет/справок |
| `dente-backups-cold-ru` | **Cold** + Object Lock (`WORM` 30 дней против ransomware!) + авто-удаление старше 90 дней (кроме ежемесячных) | Private (только `DENTETB2` с клиентским AES-256-GCM до отправки!) | Шифрованные DR-бэкапы локальных и облачных клиник |
| `dente-public-assets-ru` | **Standard** + CDN/Caddy кэш | Public Read (`0` ПДн!) | Иконки White-Label (`icon-180/192/512.png`), подписанные `.apk`, общие read-only демо-снимки (`shared-demo-assets/`) |

**Обязательная политика CORS на бакете `dente-media-hot-ru` (иначе мобильный браузер и iPad заблокируют прямой `Presigned PUT` фотопротокола!):**
```json
[
  {
    "AllowedOrigins": [
      "https://app.dentecrm.ru",
      "https://relay.dentecrm.ru"
    ],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": [
      "Content-Type",
      "Content-Length",
      "Content-MD5",
      "x-amz-checksum-sha256",
      "x-amz-server-side-encryption"
    ],
    "ExposeHeaders": ["ETag", "x-amz-request-id"],
    "MaxAgeSeconds": 3600
  }
]
```

---

### 9.5. Юнит-экономика РФ для соло-основателя (`10 → 100 → 1 000` клиник с `Margin Shield`)

Расчёт построен на реальных ценах РФ-инфраструктуры (`Selectel / Yandex Cloud`), среднем чеке (ARPU) **`5 500 ₽/мес`** (микс: 50% соло/1–3 кресла `3 900 ₽`, 40% клиники `6 500 ₽`, 10% сети `12 000+ ₽`) и встроенном **`Margin Shield`** на ИИ-токены (`Tier-0` детерминизм + локальный GigaAM/квота + BYOK-перелив):

| Статья экономики (в месяц) | **10 клиник** (Старт после пилотов) | **100 клиник** (Устойчивый поток) | **1 000 клиник** (Лидер сегмента РФ) | Комментарий и защита маржи |
|---|---:|---:|---:|---|
| **Выручка (MRR, ARPU `5 500 ₽`)** | **`55 000 ₽`** | **`550 000 ₽`** | **`5 500 000 ₽`** | При оплате за 12 мес кассовый поток ещё выше |
| **Инфраструктура РФ (VPS/PG18/Relay/APK Worker)** | `5 500 ₽` | `24 000 ₽` | `145 000 ₽` | 60% клиник на локальном Electron `.exe` почти не нагружают облачный PG18! |
| **Object Storage S3 (`hot + cold`, `~15 ГБ`/облачн. клиника)** | `500 ₽` | `4 500 ₽` | `42 000 ₽` | Lifecycle в Cold через 365 дн. режет цену хранения в `3×` |
| **ИИ-токены + голос (`Margin Shield`, `~220 ₽`/клинику в квоте)** | `2 200 ₽` | `22 000 ₽` | `220 000 ₽` | Жёсткая квота в тарифе + `Tier-0` 0-token + докупка пакета СБП / BYOK при перерасходе (`0` убыточных китов!) |
| **Эквайринг ЮKassa СБП (`0.4–0.7%`) + ЭДО/SMS OTP** | `1 100 ₽` | `9 500 ₽` | `85 000 ₽` | Основной безнал ООО/ИП идёт по счёту под `0%` эквайринга, СБП — `0.7%` |
| **Партнёрские выплаты (`20%` на ~40% приведённых клиник)** | `4 400 ₽` | `44 000 ₽` | `440 000 ₽` | Рекуррентный канал (сисадмины, ЦТО ККТ, дилеры КЛКТ, ЗТЛ) без фикс-ФОТ отдела продаж! |
| **Итого прямые расходы (COGS + Partner Share)** | **`13 700 ₽`** | **`104 000 ₽`** | **`932 000 ₽`** | **0 ₽** за White-Label PWA/APK и Push (`VAPID`), **0 ₽** за внедрение (`Omni-Migrator 2.0`) |
| **Валовая прибыль до налогов (УСН 6% / ИТ-льгота)** | **`41 300 ₽`** | **`446 000 ₽`** | **`4 568 000 ₽`** | **Gross Margin: `75%` (10 кл.) → `81%` (100 кл.) → `83%` (1 000 кл.)!** |
| **Точка безубыточности инфры (`Break-Even`)** | **2 платные клиники** | — | — | Уже с 2-й платной клиники вся инфраструктура РФ полностью окупается! |

---

### 9.6. Финальный чеклист анти-граблей для исполнителей волн `G1–G4`
1. **Никогда не хранить `website_checkout_orders` / `b2b_clinic_referrals` в тенантной медБД!** Control Plane — строго отдельная БД `dente_control_plane` на Узле 1.
2. **Никогда не проксировать `app.dentecrm.ru` и `relay.dentecrm.ru` через Cloudflare / зарубежный CDN!** Прямой TLS 1.3 из ДЦ РФ (защита от блокировок ТСПУ и штрафов по ч. 5 ст. 18 `152-ФЗ`).
3. **Никогда не оставлять прозрачный фон у `icon-180.png` (`sharp`) и не забывать Safe-Zone `80%` у `icon-512-maskable.png`!** Иначе iOS покажет чёрный квадрат, а Android обрежет логотип клиники.
4. **Никогда не терять `apk_keystore_encrypted` клиники и не открывать голый `/api/portal` целиком в `ALLOWED_RELAY_ROUTES`!** Keystore хранится шифрованным `KeyRing` навсегда; релей пропускает только явный regex-allowlist публичных портальных маршрутов.
5. **Никогда не давать ботам сжечь ИИ-баланс на `demo.dentecrm.ru`:** `max 5` живых вызовов `SOTA_FAST_CASCADE` на сессию/IP + `DemoMockSink` на SMS/WABA/ККТ/ЕГИСЗ + TTL-очистка песочниц каждые `15` минут.
6. **Ноль дев-жаргона (`8zg`) на сайте и в приложении пациента:** никаких `LLM`, `ReAct`, `BiDi`, `IndexedDB`, `UUID`, `043/у`, `804н`, `54-ФЗ` на кнопках и промо-экранах — только спокойный клинический язык и доказуемые деньги клиники.
