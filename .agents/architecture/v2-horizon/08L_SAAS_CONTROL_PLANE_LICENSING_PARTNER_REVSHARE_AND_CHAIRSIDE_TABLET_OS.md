# 🏛️ ТОМ 08L — ZERO-PHI SAAS CONTROL PLANE, ОФЛАЙН-ЛИЦЕНЗИРОВАНИЕ, B2B-БИЛЛИНГ, ПАРТНЁРСКАЯ REVSHARE-СЕТЬ И ПЛАНШЕТНЫЙ CHAIRSIDE OS (`W58–W60`)

> **Эшелон XII — Волны `W58 → W60` (Машина масштабирования от 1 до 5 000+ клиник без ручного биллинга, без «заблокированных кресел» и с партнёрским каналом дилеров оборудования)**
> **Срез синхронизации `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `Audit60-RO F-06/F-08/F-09/F-12/F-13/F-16`):**
> - **🔴 Открыто (`Audit60-RO`):** **`F-06` [Major]** `DENTE2.` теряет `monthlyAiTokenQuota`, игнорирует `features`, `Number(bigint)` без safe-guard (`licensingService.ts`), Zod-дрейф `DENTE1.`, нет `issuedAt <= expiresAt`; **`F-08` [Major]** раннее продление в `controlPlaneRepository.ts` сжигает оплаченный остаток периода; **`F-09` [Major]** `trade_in_credits.status='applied'` (`control-plane DDL 0003+`) + расхождение canary kill-switch **`2% vs 10%`**; **`F-12` [Minor]** маркетинг `persisted: false` и потеря `utmTerm`; **`F-13` [Minor]** `/partner` без pre-launch гейта + RU-only ИНН; **`F-16` [Minor/UX]** `AbVariantPages.tsx:407` безусловная скидка `−20%` после подтверждения, StomX `15 мин vs 2 ч`, `CHANGELOG` `2026.10` / ноябрь. *(Примечание: `apps/website/PLACEHOLDERS_CHECKLIST.md` в стоп-зоне `Batch622` — не трогать!)*
>
> **Срез синхронизации `2026-12-31` (`HEAD = 7d9972d529`, `DocsSync-Wave43` — `B423` `e0849a7426` ✅, `B432` `9abc0bebd2` ✅, `B433` `7d9972d529` ✅):**
> - **✅ Закрыто в `Wave43` (поверх `Wave42`):** `B423` (`10/10 mut`: канонический DPA hash, HMAC replay token, `DISTINCT` tenant kill-switch, SemVer updater guard); **`B432` (`19/19 mut`: интерактивный `PartnerCabinetIsland.tsx` + `partnerClient.ts` с проверкой ИНН, `TariffsAndDemoPages.tsx`, `apps/website/dist` пересобран `222 703 B`)**; **`B433` (`7d9972d529`: канонический DPA SHA-256 `[ПРОВЕРЕНО: ЧИСТО]`)**.
> - **🔴 Открыто:** **`apps/control-plane/drizzle/0003_*`** отсутствует (kill-switch audit DDL — на диске только `0001_control_plane_baseline.sql` и `0002_fleet_releases.sql`); **`apps/cloud-relay/src/server.ts:1566-1584,1605-1620`** (`GET /api/control-plane/checkout/:orderId` и `GET /api/control-plane/partner/:partnerCode` без `isControlPlaneRateLimited`).
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = aad1a8953b`, `DocsSync-Wave42` — `B407` `75070b2510` ✅, `B426` `aad1a8953b` ✅ + `Audit11`):**
> - **✅ `75070b2510` (`B407`, `15/15 mut`) · `aad1a8953b` (`B426`, `12/12 mut`):** `checkout maxChairs=200` и guard сохранения `mobile-app`; `invalidateConfirmed` на всех полях checkout, честная подпись «СБП», удалён мёртвый `acceptedMarketing`, статус заказа в `sessionStorage`, скрыта `pay.dentecrm.ru`.
> - **🔴 Открыто `Audit11` (P1/P2):** `controlPlaneRepository.ts:375-381,410-414,430-455,469-473,509-693` (пустой `orderAccessToken` при replay, нет продлений/возвратов/выплат, не сохраняются UTM/A/B и согласия 152-ФЗ); `controlPlaneRowMappers.ts:37-41,83-128` (`dpaTextSha256` от строки-ярлыка); `controlPlaneTenantQueries.ts:110-137` (осиротевший slug `clinic_mobile_apps_global`); `controlPlaneReleaseQueries.ts:212-238,288-356` (глобальный canary kill-switch DoS одной клиникой, без аудита); `releaseManager.ts:465-469,550-559` (downgrade через `!==`); `releaseRoutes.ts:70-99,132-151` (`nonce`, `403/401`, `Retry-After`, ИНН); `TariffsAndDemoPages.tsx:287-305` (нет UI партнёра), `controlPlaneTypes.ts:15-37` (`https://pay.dentecrm.ru` отсутствует в Caddyfile); `apps/website/PLACEHOLDERS_CHECKLIST.md` синхронизирован.
>
> **Синхронизация шапки `2026-12-29 22:18Z` (`HEAD = d7f513ded5`):** `apps/control-plane/` **УЖЕ СУЩЕСТВУЕТ на диске** (`22` файла: `drizzle/0001_control_plane_baseline.sql`, `0002_fleet_releases.sql`, `controlPlanePool.ts`, `controlPlaneRepository.ts`, `licenseTokenV2.ts`, `releaseManager.ts`, `saasBillingStore.ts`, `trustedProxyIp.ts`, `4` теста) — прежняя пометка `2026-12-14/27` «`apps/control-plane/` НЕ существует» устарела (актуальный статус см. `00_MASTER_EXECUTION_ORDER.md` и `README.md`). Актуальный RBAC/лицензионный срез `ClinicMobileAppAndLicenseCard.tsx` см. в [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
> **Исторический статус (`2026-12-14`, Anti-Paper-Done — до создания `apps/control-plane/`):** `🔴 P1 OPEN` *(см. актуальную строку выше!)* | **Карточки:** `H-31` (`W58 + W59`) и `H-32` (`W60`) в [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md)
> **Реальная телеметрия кода (`MINE-40`):** единственные фрагменты в `HEAD` находятся в `apps/cloud-relay/src/{controlPlane/controlPlaneSchema.ts,saasBilling/saasBillingService.ts,server.ts}`, где: (1) вся биллинговая база и `payouts[]` живут **в RAM** (`BoundedTtlMap` на `2000` записей и массив в памяти — всё теряется при рестарте!); (2) `saasBillingService.ts:21` содержит запрещённый `NODE_ENV === "test"` (`test-env-sniff`); (3) `controlPlaneSchema.ts:48,59,70` использует **`ON DELETE CASCADE`** на финансовых инвойсах/лидах/выплатах, без `DEFAULT uuidv7()` и с `number` копейками; (4) `server.ts:776-781` лимитирует Control Plane по `req.socket.remoteAddress`, что за Caddy сбивает всех администраторов в один IP!
> **Почему этот том критичен к релизу:** В томах `08A–08K` мы закрыли клиническое ядро, КЛКТ Darkroom, 3D-гибрид одонтограммы, PG18 `FORCE RLS`, 54-ФЗ/КНД/152-ФЗ, интеграции РФ/СНГ и полевой GTM. Но как только подключаются первые 15–50 клиник, стартапы без выделенного **Zero-PHI Control Plane** тонут в ручных Excel-таблицах оплат, кривых продлениях лицензий, конфликтах с дилерами-интеграторами и катастрофах вида «клиника забыла оплатить счёт в пятницу — в субботу утром у врача заблокировалась касса с живым пациентом в кресле». Том `08L` проектирует промышленную коммерческую и операционную надстройку DENTE CRM (строго в PG18 `dente_control_plane`, без RAM-симуляций!).

---

## 1. ВОЛНА `W58` — ZERO-PHI `dente_control_plane`: ИЗОЛИРОВАННАЯ БД УПРАВЛЕНИЯ ФЛОТОМ, ТАРИФАМИ И B2B-БИЛЛИНГОМ

### 1.1. Архитектурная Красная Линия: 0 байт PHI в Control Plane (`152-ФЗ` / `420-ФЗ`)
- База `dente_control_plane` физически и логически **полностью отделена** от тенантной медицинской БД `dente_tenant_med` (отдельный кластер/схема, отдельные миграции `apps/control-plane/drizzle/`, **КАТЕГОРИЧЕСКИ ВНЕ `apps/api/drizzle/`**, чтобы никогда не смешивать медицинскую `FORCE RLS`-схему с коммерческим управлением!).
- В `dente_control_plane` **ЗАПРЕЩЕНО** хранить ФИО пациентов, телефоны пациентов, диагнозы, снимки, записи расписания или любые медданные. Там живут ТОЛЬКО сущности B2B-клиник: юридические реквизиты (`ИНН/КПП/ОГРН` или `БИН`/`ПИНФЛ`), контакт владельца/бухгалтера, активный тариф, количество кресел, лимиты ИИ-квот, метаданные установленных версий `.exe`/сервера (Zero-PHI Telemetry), статусы платежей, закрывающие документы ЭДО и партнёрская атрибуция.
- При аудите РКН или M&A due diligence (`W42`) инспектор получает документальное доказательство: коммерческая и биллинговая инфраструктура DENTE физически не имеет доступа к врачебной тайне и ПДн пациентов.

### 1.2. Полная SQL-Схема Ядра `dente_control_plane` (PG18 `uuidv7()`, `BIGINT` Копейки)
```sql
-- 1. Организации-клиенты (B2B-тенант) и их шард/инстанс
CREATE TABLE cp_tenants (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  slug TEXT NOT NULL UNIQUE,
  legal_name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('RU','KZ','UZ','BY','AM','KG','EU','UAE')),
  tax_id TEXT NOT NULL, -- ИНН / БИН / ПИНФЛ
  deployment_mode TEXT NOT NULL CHECK (deployment_mode IN ('cloud_ru','hybrid_exe','local_exe','dedicated_vpc')),
  cell_id TEXT NOT NULL DEFAULT 'cell-ru-msk-01', -- Шард для Scale 5000 (W32)
  active_chairs_limit INT NOT NULL DEFAULT 1 CHECK (active_chairs_limit >= 1),
  status TEXT NOT NULL CHECK (status IN ('trial','active','grace_soft','grace_hard','readonly_archive','churned')),
  grace_until TIMESTAMPTZ,
  partner_id UUID REFERENCES cp_partners(id) ON DELETE RESTRICT,
  partner_attributed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Тарифные планы и модульные аддоны (в минорных единицах BIGINT!)
CREATE TABLE cp_plans (
  code TEXT PRIMARY KEY, -- 'solo_doctor', 'clinic_base', 'clinic_pro', 'network_hq'
  title_ru TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'RUB',
  base_price_minor BIGINT NOT NULL CHECK (base_price_minor >= 0),
  per_chair_price_minor BIGINT NOT NULL DEFAULT 0,
  included_chairs INT NOT NULL DEFAULT 1,
  included_ai_tokens_monthly BIGINT NOT NULL DEFAULT 1500000,
  included_storage_gb INT NOT NULL DEFAULT 50,
  features_json JSONB NOT NULL -- { cbct_3d, ai_voice_bidi, lab_exchange, network_hq, egisz, sms_gateway }
);

-- 3. Подписки и история смены тарифов (без CASCADE!)
CREATE TABLE cp_subscriptions (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  tenant_id UUID NOT NULL REFERENCES cp_tenants(id) ON DELETE RESTRICT,
  plan_code TEXT NOT NULL REFERENCES cp_plans(code) ON DELETE RESTRICT,
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly','quarterly','annual')),
  chairs_purchased INT NOT NULL CHECK (chairs_purchased >= 1),
  addons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  auto_renew BOOLEAN NOT NULL DEFAULT true,
  discount_bps INT NOT NULL DEFAULT 0 CHECK (discount_bps BETWEEN 0 AND 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. B2B-Счета, Оплаты и Закрывающие ЭДО-акты (Диадок / СБИС / ЮKassa / Р/С РФ)
CREATE TABLE cp_invoices (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  tenant_id UUID NOT NULL REFERENCES cp_tenants(id) ON DELETE RESTRICT,
  subscription_id UUID REFERENCES cp_subscriptions(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL UNIQUE, -- DN-2026-000142
  payment_method TEXT NOT NULL CHECK (payment_method IN ('bank_wire_ru','tbank_card','yookassa_sbp','kaspi_b2b','stripe_global')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'RUB',
  status TEXT NOT NULL CHECK (status IN ('draft','issued','paid','overdue','voided','refunded')),
  paid_at TIMESTAMPTZ,
  edo_provider TEXT CHECK (edo_provider IN ('diadoc','sbis','none')),
  edo_document_id TEXT,
  edo_signed_at TIMESTAMPTZ,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Криптографические Ed25519-лицензии для Local / Hybrid .exe
CREATE TABLE cp_license_tokens (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  tenant_id UUID NOT NULL REFERENCES cp_tenants(id) ON DELETE RESTRICT,
  key_id TEXT NOT NULL, -- kid из KeyRing для ротации ключей без даунтайма
  machine_fingerprint_hash TEXT, -- SHA-256 привязки (мягкая привязка: разрешает 2 активных узла Active+Warm Standby!)
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_until TIMESTAMPTZ NOT NULL, -- Обычно period_end + 14 дней запаса
  hard_readonly_after TIMESTAMPTZ NOT NULL, -- period_end + 30 дней
  payload_json JSONB NOT NULL,
  ed25519_signature TEXT NOT NULL,
  revoked_at TIMESTAMPTZ
);
```

### 1.3. Священное Правило Медицинского Биллинга: «Никогда Не Ломай Приём Пациента Из-За Просрочки Оплаты» (`4-Stage Graceful Degradation`)
Блокировать стоматологическую клинику в момент, когда в кресле сидит пациент с открытой полостью зуба — это **смерть репутации на всём рынке РФ за один день** (главврачи мгновенно разносят такой кейс по закрытым Telegram-чатам владельцев клиник). Поэтому в DENTE жёстко зашита **4-ступенчатая гуманная деградация**:
1. **Дни `-7..0` до окончания периода (`active`):** тихое напоминание в карточке биллинга + автоматический счёт PDF и отправка в Диадок/СБИС/бухгалтеру в Telegram/Email (врачи на приёме этого вообще не видят!).
2. **Дни `+1..+14` просрочки (`grace_soft`):** **100% клинических функций (расписание, ЭМК, одонтограмма, КЛКТ, касса, печать) работают без единого ограничения!** Только у роли `owner` / `accountant` показывается спокойная плашка «Счёт просрочен на N дн. — оплатить за 30 сек по СБП или загрузить платёжку». При загрузке PDF-платёжки с печатью банка система мгновенно даёт автоматический **«Доверительный платёж» на 5 рабочих дней** до зачисления банковского перевода!
3. **Дни `+15..+30` просрочки (`grace_hard`):** отключаются только платные внешние шлюзы с прямыми переменными затратами DENTE (облачный ИИ-релей `Sealed AI Gateway`, исходящие SMS/WhatsApp-рассылки, новые ИИ-анализы КЛКТ). Расписание, приём пациентов, локальная оффлайн-диктовка, касса и печать документов **продолжают работать**!
4. **После дня `+30` (`readonly_archive`):** база НИКОГДА не удаляется и не берётся в заложники! Клиника переходит в честный режим **«Только чтение + 100% бесплатный экспорт `DENTETB2` и Excel/PDF»** — владелец всегда может забрать свои медицинские данные по закону, а при оплате доступ восстанавливается за 10 секунд.

### 1.4. Офлайн-Лицензирование `.exe` (`LicenseTokenV2` + Ed25519 + Защита от Перевода Часов `MINE-24`)
- Локальный сервер `DenteClinicServerSvc` проверяет подписанный JSON-токен `LicenseTokenV2` локально по публичному ключу `Ed25519` (вшит в бинарник + ротируется через `KeyRing` в `ModelManifestV2`).
- **Симметрия с `MINE-24` (CMOS clock skew):** при запуске `.exe` сохраняет монотонный водяной знак `last_seen_utc_ms` в защищённой таблице PG18. Если батарейка BIOS на старом компьютере регистратуры села на `2009-01-01`, лицензия **не падает с фальшивым «истекла»**, а сравнивается с водяным знаком и при появлении интернета синхронизируется с `Date`-заголовком `relay.dentecrm.ru`!
- **Мягкая привязка к железу (Anti-Brick):** разрешается до **2 одновременно активных узлов на 1 филиал** (`Primary .exe` + `Warm Standby` `HYB-01..04`) и мгновенная самообслуживаемая «Перепривязка сервера при замене ПК» в личном кабинете владельца (до 3 раз в год без звонка в техподдержку!).

---

## 2. ВОЛНА `W59` — ПАРТНЁРСКИЙ И РЕФЕРАЛЬНЫЙ REVSHARE-ДВИЖОК (КАНАЛ МАСШТАБИРОВАНИЯ №1 НА РЫНКЕ РФ/СНГ)

### 2.1. Почему дилеры оборудования и интеграторы обгонят контекстную рекламу в 5×
Главврачи стоматологий слабо верят баннерам в Яндекс.Директе, но **безусловно доверяют тем, кто уже продал им КЛКТ-аппарат (Vatech / KaVo / Planmeca), стоматологические установки, настраивает им 1С/ККТ или консультирует по росту прибыли клиники**. Внедряя автоматическую партнёрскую платформу прямо в `dente_control_plane`, мы превращаем 200+ региональных интеграторов и сервисных инженеров в нашу армию продаж с нулевым фиксированным ФОТ!

### 2.2. Прозрачная модель RevShare и таблицы `cp_partners` / `cp_partner_ledger`
```sql
CREATE TABLE cp_partners (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  partner_type TEXT NOT NULL CHECK (partner_type IN ('equipment_dealer','it_integrator','clinic_consultant','referral_clinic')),
  legal_name TEXT NOT NULL,
  tax_id TEXT NOT NULL,
  referral_code TEXT NOT NULL UNIQUE, -- Например: 'VATECH-URAL', 'DR-IVANOV'
  revshare_bps INT NOT NULL DEFAULT 2500 CHECK (revshare_bps BETWEEN 500 AND 4000), -- 25.00% recurring!
  lifetime_months INT NOT NULL DEFAULT 24, -- 24 месяца рекуррентных выплат (или 0 = пожизненно для Gold)
  tier TEXT NOT NULL DEFAULT 'silver' CHECK (tier IN ('referral','silver','gold','platinum')),
  payout_requisites_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE cp_partner_ledger (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  partner_id UUID NOT NULL REFERENCES cp_partners(id) ON DELETE RESTRICT,
  tenant_id UUID NOT NULL REFERENCES cp_tenants(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL REFERENCES cp_invoices(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('commission_accrued','clawback_refund','payout_settled')),
  amount_minor BIGINT NOT NULL, -- Положительный для начисления, отрицательный для возврата/выплаты
  hold_until TIMESTAMPTZ, -- 14-дневный холд на случай возврата платежа клиентом
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, entry_type) -- Идемпотентность: 0 двойных начислений!
);
```

### 2.3. Анти-Фрод и Самообслуживание Партнёра
1. **Защита от «саморефералов»:** автоматическая сверка `cp_partners.tax_id !== cp_tenants.tax_id` и запрет начисления комиссии при совпадении аффилированного ИНН/плательщика (для реферальной программы «Клиника → Клиника» начисляется честный бонус «+1 бесплатный месяц обоим» после первой реальной оплаты приглашённой клиники, а не кэшбэк самому себе!).
2. **Портал партнёра (`partners.dentecrm.ru`):**
   - Генератор персональных реферальных ссылок + брендированный калькулятор потерь клиники (`Trojan Revenue Audit PDF`, `W56`) с контактами партнёра на обложке!
   - Живая воронка подключённых клиник (`Заявка → Триал → Переезд IDENT → Оплатила → Активна`), статус холда и кнопка «Сформировать акт сверки и вывести на р/с» (с авто-выгрузкой акта для ИП/ООО на УСН/самозанятых).
   - **Комиссия за миграцию (`100%` партнёру):** если интегратор сам переносит клинику с IDENT/Инфоклиники через наш `Omni-Migrator 3.0` (`W43` + `W54`), он оставляет 100% оплаты за настройку себе + получает `25%` пожизненного recurring с подписки DENTE. Это делает продажу DENTE в 3 раза выгоднее продажи коробочных конкурентов!

---

## 3. ВОЛНА `W60` — ПРОМЫШЛЕННЫЙ CHAIRSIDE TABLET OS (IPAD / ANDROID 10–13" У КРЕСЛА) И МГНОВЕННАЯ СМЕНА ВРАЧА НА ОБЩЕМ ТЕРМИНАЛЕ

### 3.1. Реальная боль клиник на 2–15 кресел, которую игнорируют 95% CRM
В реальной клинике **за одним компьютером или планшетом в кабинете в течение дня работают 2–3 разных врача и 2 ассистента** (утренняя смена 08:00–14:30, вечерняя 15:00–21:00, плюс консультации ортопеда/хирурга в соседнем кресле). В обычных CRM врачи либо держат 1 общий логин «admin» (убивая аудит `152-ФЗ`, подпись в ЕГИСЗ и расчёт личной ЗП!), либо тратят по 40 секунд на ввод длинного email + пароля перед каждым пациентом.

### 3.2. `ChairsideQuickSwitch` — Мгновенное Переключение Сотрудника за 1.2 Секунды (PIN / NFC / Бейдж)
- **Архитектура «Device Session + Staff Fast-Lock»:**
  - Рабочее место (ПК в кабинете №2 или iPad на пантографе) привязывается к клинике один раз администратором (`deviceToken`, привязан к `cabinetId`).
  - На экране блокировки (или по горячей клавише `Ctrl+Shift+L` / кнопке смены врача в `AppTopBar`) показываются **плитки врачей и ассистентов, у которых сегодня смена в этом кабинете** (крупные сенсорные кнопки `>= 64×64px` для перчаток!).
  - Врач вводит личный **4–6-значный PIN** (или прикладывает дешёвый USB/NFC RFID-брелок Mifare/EM-Marine за 150 ₽, работающий как HID-клавиатура!) → сервер проверяет PIN (Argon2id/scrypt + rate-limit `5 попыток / 15 мин` против перебора!) и выдаёт короткоживущий `staffToken` именно этого врача!
  - **Изоляция черновиков при смене врача (`Zero-Leak Draft`):** если предыдущий врач забыл закрыть вкладку, несохранённый черновик дневника **автоматически досохраняется в его Outbox с его `authorStaffId`**, экран мгновенно очищается от ПДн предыдущего пациента (`0` утечек между сменами!), и новый врач сразу попадает в своё расписание кабинета!
  - **Режим «Врач + Ассистент в паре» (`Co-Pilot Chairside Pairing`):** ассистент со своего недорогого Android-планшета (10–12 тыс. ₽) открывает тот же активный визит (`GET /api/visits/:id` + WS-подписка): пока врач работает в полости рта, ассистент тапами в 2 касания отмечает поверхности на 3D-одонтограмме (`W57C`), фотографирует этапы лечения в фотопротокол (`W05`) и добавляет позиции в смету — изменения мгновенно (через `WS lastSeq`, `< 150 мс`) появляются на экране врача и в ЭМК!

### 3.3. Спецификация Планшетного Режима (`1024×768` / `1180×820` iPad Landscape & Portrait, Touch-First в Перчатках)
1. **Сенсорная эргономика в нитриловых перчатках:**
   - В перчатках точность касания ниже на 30%, а случайные касания краёв ладонью частые. На планшете автоматически включается `html.tablet-chairside-shell` (определяется строго по `max-width: 1180px` + touch capability, **НИКОГДА не ломая сенсорные ПК `>= 1280px`!** — соблюдение запрета на глобальный `(pointer: coarse)` из `.agents/rules/mobile_hig.md`!):
     - Минимальный размер интерактивных кнопок и штампов одонтограммы: **`48×48px`** (зазор `>= 8px`).
     - **Режим «Показать Пациенту» (`PatientMirrorMode`, 1 тап в шапке визита И прямо из конструктора «План лечения»):** мгновенно сворачивает все технические панели, цены-себестоимости, внутренние заметки врача и финансовые KPI — на весь экран планшета выводится чистый **«Паспорт Улыбки» (`W45`)**: 3D-гибрид одонтограммы пациента (`W57C`, опционально в ракурсе «Со стороны пациента»), фото До/После, выбранные срезы КЛКТ без шумных ползунков и 3 наглядных варианта плана лечения («Эконом / Оптимум / Премиум» с понятным сроком и гарантией). Врач просто поворачивает планшет к пациенту в кресле и закрывает комплексный план на 150 000–600 000 ₽ на месте, а пациент подписывает ИДС и план прямо пальцем/стилусом на стекле (`Canvas Signature → SHA-256 + timestamp → PDF A4`)!
     - Выход из «Режима Пациента» защищён 1-секундным PIN врача (или FaceID/TouchID на iPad/Android) — пациент физически не сможет случайно открыть чужую карточку или кассу, пока держит планшет в руках!

---

## 4. 🚨 ГДЕ НЕЛЬЗЯ КОСЯЧИТЬ В `W58–W60`

1. **НИ ОДНОГО БАЙТА PHI В `dente_control_plane`!** На CI добавить автоматический гейт `check:control-plane-zero-phi`, проверяющий, что в `apps/control-plane/**` отсутствуют импорты схем `patients`, `visits`, `odontogram`, `documents`, `clinical_*` и поля `fullName`/`phone`/`snils`/`diagnosis`.
2. **НИКАКОГО RAM-БИЛЛИНГА, `ON DELETE CASCADE` И `NODE_ENV === "test"`!** Заменить RAM-остатки в `apps/cloud-relay/src/saasBilling/saasBillingService.ts` и `CASCADE` в `controlPlaneSchema.ts:48,59,70` на реальную PG18 БД `dente_control_plane` с `ON DELETE RESTRICT`, `DEFAULT uuidv7()`, `BIGINT` копейками, DI для тестов и rate-limiter по доверенному `x-forwarded-for` (вместо `req.socket.remoteAddress` за Caddy).
3. **НИКОГДА НЕ БЛОКИРОВАТЬ ЗАВЕРШЕНИЕ ОТКРЫТОГО ВИЗИТА И КАССУ В ПЕРВЫЕ 30 ДНЕЙ ПРОСРОЧКИ!** Автотест обязан имитировать просрочку `grace_soft` (день +10) и `grace_hard` (день +20) и доказывать, что `POST /api/visits`, `POST /api/payments`, `GET /api/odontogram` и печать чека возвращают `200 OK` без единого блокирующего модального окна!
4. **ИДЕМПОТЕНТНОСТЬ ПАРТНЁРСКИХ НАЧИСЛЕНИЙ И CLAWBACK!** Повторная доставка вебхука оплаты `cp_invoices` не должна начислять двойную комиссию (`UNIQUE(invoice_id, entry_type)`), а полный/частичный возврат платежа клинике обязан автоматически создавать компенсирующую запись `clawback_refund` в `cp_partner_ledger` в той же транзакции!
5. **БЕЗОПАСНОСТЬ PIN-ПЕРЕКЛЮЧЕНИЯ (`ChairsideQuickSwitch`):** PIN никогда не хранится в открытом виде и никогда не проверяется на клиенте; при 5 неверных вводах подряд PIN-вход для данного `staffId` на устройстве замораживается на 15 минут с записью в WORM `audit_events` (`auth.pin_lockout`), оставляя штатный вход по полному паролю/2FA.
6. **ОЧИСТКА ПАМЯТИ ПРИ СМЕНЕ ВРАЧА И В `PatientMirrorMode`:** При переключении врача все in-memory сторы React Query и 5 Zustand v5 сторов (`W22`) обязаны мгновенно сбрасываться (`queryClient.clear()` + `resetAllClinicalStores()`), чтобы ни один фрагмент карты предыдущего пациента не мелькнул на экране следующего врача даже на 1 кадр!

---

## 5. МАТРИЦА ПРИЁМКИ (DOD) ДЛЯ `W58–W60`

- [ ] Изолированная БД `dente_control_plane` + `apps/control-plane/drizzle/0001_initial_cp.sql` + CI-гейт `check:control-plane-zero-phi` (`EXIT 0`).
- [ ] Подписанный `LicenseTokenV2` (Ed25519 + `KeyRing` + `MINE-24` монотонный водяной знак) + автотесты всех 4 стадий деградации (`active → grace_soft → grace_hard → readonly_archive`) и «Доверительного платежа».
- [ ] Автоматический B2B-биллинг (счёт PDF + СБП/карта + статусы ЭДО Диадок/СБИС) + партнёрский леджер `cp_partner_ledger` с анти-фродом и идемпотентным `clawback_refund`.
- [ ] `ChairsideQuickSwitch` (PIN + USB/NFC HID + сброс всех 5 Zustand-сторов + автосейв черновика) + `PatientMirrorMode` с подписью ИДС/плана на планшете + 4-State & Tablet (`1180×820`) PNG + 2× `flash`-критик (`ACCEPT`).

---

## 6. ЗАЩИЩЁННЫЙ ОБЛАЧНЫЙ ДЕМО-ТЕНАНТ С УДАЛЁННЫМ `REVOKE` (`W58-DEMO`, `2026-12-28`)

> **Постановка владельца (`2026-12-28` голосовое ТЗ):** потенциальный клиент просит дать демо-версию владельцу, администраторам и врачам — нужно исключить кражу исходников и бизнес-логики ИТ-отделом клиента (в т.ч. с помощью ИИ-агентов) и сохранить возможность **мгновенно отключить доступ удалённо**.

### 6.1. Почему локальный `.exe` для демо НЕ защищается (факт)
- Отданный на диск клиента локальный Electron `.exe` с полным локальным Fastify + PG18 + фронтом **принципиально вскрывается** (asar/JS-дамп, дамп локальной БД, перехват localhost-трафика, декомпиляция любым локальным LLM-агентом без цензуры). Никакие «инструкции для ИИ» в комментариях или оффлайн-токены от этого не спасают (`0%` реальной защиты).

### 6.2. Архитектура единственно честной защиты (Cloud-Isolated Demo Tenant)
1. **Физическая изоляция от клиентов и кода:** демо крутится **только на наших серверах** (`https://demo.dentecrm.ru`, отдельный `cp_tenants` со статусом `demo_prospect`), **0** исходников бэкенда, промптов, API-ключей и PG-кластеров на ПК клиента.
2. **Тонкий десктопный клиент (если нужен ярлык на Windows):** опционально отдаётся пустой тонкий Electron-оболочка / PWA-ярлык, который ходит исключительно на `https://demo.dentecrm.ru` (без локального API/PG18/`dente-migrate`).
3. **Управляемый доступ и мгновенный `Revoke`:**
   - одноразовая пригласительная ссылка с `TTL` (напр. `48 ч` / `7 дн.`), лимитом активных устройств и привязкой к `prospect_id` (переиспользование `licenseAuthGuard.ts` `DGT1.` + `TOKEN_REVOKED`/`DEVICE_REVOKED` для `planTier: "demo"`);
   - кнопка **`Отозвать демо-доступ`** в Control Plane (`revoked_at` → мгновенный `401` на все REST/WS/AI-запросы за `<= 1 с`, без ожидания истечения токена);
   - жёсткие лимиты AI-токенов, скачиваний PDF/экспорта и частоты запросов (запрет массового выкачивания справочников/шаблонов, запрет `DENTETB2` дампа в демо-роли).
4. **Чистота данных и авто-сброс:** строго синтетические пациенты (`isDemoShowcaseMode()` + `trainingSandboxIsolation`), видимый водяной знак организации («Демо-доступ · <Клиника-проспект> · до ДД.ММ.ГГГГ») для отслеживания сливов скриншотов, автоматический ночной сброс/вайп демо-данных.
5. **Открытый статус:** на `2026-12-28` реализованы частичные опоры (`trainingSandboxService.ts`, `fleetControlService.ts`, `licenseAuthGuard.ts`), а единый `demo_prospect` контур (`TTL` + `Revoke` UI + тонкий режим) требует создания `apps/control-plane/` (`H-55`).
