# 🔐 DENTE CRM — ТОМ `08W`: Пароли, PIN-коды, «Забыл пароль», Токены, Мульти-сессии и Управление доступом

> **Срез синхронизации `2027-01-01` (`HEAD = 0d63a15986`, `DocsSync-Wave47` — Auth Wave 3a `B451` `9fc519c54d` ✅ + Wave 3d `B457` `b267ad9e76` ✅ + `B461`/`B464` + `Audit29-RO`):**
> - **✅ Финальный срез `allowClinicTokenWithoutStaff: true` (`apps/api/src`, non-test `batch_search`):** **`19 ф. / 22 х.`** (все внутри `routes/`; с тестами `+5 ф. / 5 кодовых хитов + 1 коммент`; коммит `B457` указывал `20f/25h`; было `c84856343a`: `101/127`, `Audit14`: `221/316`). Полная таблица из `19` файлов — в [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md).
> - **✅ Закрыто в `Wave47`:** **`B451`** (`35` ф.), **`B457`** (`45` ф., `50` файлов, `+972/-94`), **`B461`** (явная ошибка `missing_organization` в `sendInvalidSession`), **`B464`** (`one_chair ≠ solo_doctor` в `ExecutiveDashboard`/`marketingPromoHandlers`).
> - **🔴 Открыто (`Audit28/29-RO`):** **`SettingsAccessTab.tsx:36-45`** (`pCTA = 2..3`), **`roleMatrixConstants.ts`** (`13`/`14` ролей + мёртвый `billing.discounts_unlimited`), **`ROT-ONE-CHAIR-VS-SOLO-REMAINING`** (`marketingChannelRoutes:91` `B475`, `AnalyticsHeaderBar:37`, `pnlRevenueModel:81`, `rebookingRoutes:223,713`, `appointmentsCreateQuery:300`, `onboarding/index:204`, `onboardingV2Routes:483`), `batch451Audit25AuthWave36G.test.ts:271` (`ownerToken`), **`gitleaks MISSING`**, **`.git/config`: `PLAINTEXT_PAT_PRESENT`**.
>
> *Предыдущий срез синхронизации `2027-01-01` (`HEAD = c84856343a`, `DocsSync-Wave46` — Auth Wave 1 `B445` `68242e9c26` ✅ + Wave 3b `B452` `89e69ff5b0` ✅ + Wave 3c `B453` `c84856343a` ✅):*
> - **✅ Срез `allowClinicTokenWithoutStaff: true` (non-test `git grep`):** было `58209cc9f0` = `180 ф. / 256 х.` → **`HEAD = c84856343a`: `101 ф. / 127 х.`** (весь `apps/api/src` non-test: `101 ф. / 127 х.`, с тестами `105 ф. / 132 х.`) → **`WT`: `20 ф. / 26 х.`** (с тестами `24 ф. / 31 х.`).
> - **✅ Закрыто в `Wave46`:** **`B445`** (`requireStaffToken` на `15` ф. + `wsBroker` инвалидация сессий/настроек + fail-closed `one_chair != solo_doctor` + 3-слойный RBAC drift); **`B452`** (`56` ф., сохранены `/mobile-companion/event`, `/asterisk/ami-event` и вебхуки); **`B453`** (`10` ф., сохранены `GET /api/settings/branding` и `GET /api/licensing/status`; проверены `registrar` `settings.read`/`finance.write` и `wave10RoutesAndStrictSchemas.test.ts:374`, где `pairVerify` выдаёт `clinicToken` при `staffToken === null`).
> - **🔒 Hard Locks (подтверждено на диске):** **`cashboxAccessGuard.ts:23-26`** (`{"solo_doctor", "one_chair"}`) vs **`medlegalRbac.ts:294`** (`=== "solo_doctor"`), `clinicalWorkloadReportsRoutes`, `senior_admin` invites, `accountant` `/accounting-periods`, **`gitleaks MISSING`** в `PATH`, **`.git/config`: `PLAINTEXT_PAT_PRESENT` (ротировать PAT и перенести в Credential Manager)**.
>
> *Предыдущий срез синхронизации `2026-12-31` (`HEAD = 1e70494c89`, `DocsSync-Wave42` — `B406` `036636fcd5` ✅, `B415` `aa770b9d9b` ✅, `B409` `1e70494c89` ✅ + `Audit11`/`Audit12`):**
> - **✅ `036636fcd5` (`B406`) · `aa770b9d9b` (`B415`) · `1e70494c89` (`B409`):** полный межарендаторный вайп IDB/голоса; fail-closed OTP DB `503` без SMS; `evaluateClinicalAccess`, `recoveryRoutes` (GCM leak), scoped PIN rate-limit reset.
> - **🔴 Открыто `Audit11`/`Audit12`:** **`ROT-RBAC-CLINIC-TOKEN` (P0)** — `unifiedAuthPerimeter.ts:266-271,672-691` + **`allowClinicTokenWithoutStaff: true` (`221` ф. / `316` хитов в `routes/`, `225/321` в `apps/api/src/`; `Audit12`: `226/321`)** (дыры: `documents/{void,taxXml,signature}`, `telegramAccountVerify2faRoute`, `cryptoProNativeRoutes`, `workstationsRoutes`, `commissionAndAuthorityRoutes GET`, `invoiceCrudHandlers GET`); `booking-server/server.js:390-405,436-484` (4-значный OTP и сброс fail-счётчика).
>
> *Предыдущий срез синхронизации `2026-12-30` (`Wave32`, `HEAD = 4b672721c6`):*
> - **✅ `8d73db0ca5` (`B312`, `10/10 mut`, `6/6 ×2`):** дедуп `budget getSecretKey`, строгий `assertNonBannedSecret` в `budgetTokenManager.ts`, `lanMeshAutoJoinService.ts` и `lanMeshOrchestrator.ts`.
> - **🟡 Открыто / WT (`не запушено`):** в WT `B318` (`batch318YandexVkHostAndWebhook6G.test.ts`) переводит `yandexCalendar.ts` и `vk/botRoutes.ts` на `resolveSafePublicOrigin` (`webcal://` → **`0/0`** в WT) и fail-closed `VK_CONFIRMATION_TOKEN`; живые остатки в `apps/api/src`: `2` legacy fallback `process.env.AUTH_SECRET` (`labPortalTokenSecurity.ts:62`, `labScanDirectUpload.ts:102`), `43f/95h` `createHmac` в прод-коде, `actorUserId: null` в `telegramCareRequestsAndCallbacks.ts:165,205`.
> - **Hard Locks:** `senior_admin` invites, `accountant` `/accounting-periods`, `DEFAULT_CLINIC_MODE`, `clinicalWorkloadReportsRoutes`, `DDL 0365`, `DeepSeek 4.1`, `MINE-11`, `backups/`, **plaintext GitHub PAT rotation**, **`gitleaks MISSING` в `PATH`**.
>
> **Срез синхронизации `2026-12-29` (`HEAD = 53503f2cf8`, Batch 10–11):**
> - **✅ Усилена защита локального TLS/хранилища и TG-авторизации:** `f2ae5688cf` + `5d421a8460` + `dc964d0838` (Electron `writeBufferDurableSync` + `0o600` + `lstatSync` в 11 писателях вкл. `desktopSecretVault`, `aiSecretsAndConnectivityBridge`, `ipcValidation 85/90`), `7fe9bc791b` + `263b1bab8b` + `c0522137a6` (X.690 `derInt` + `serial > 0` в Electron и `installer/{shared,windows}/lan-tls-bootstrap.mjs` + parity-тест), `c0522137a6` (`scheduleMutationGuard` `401/403/400/ok`), `53503f2cf8` (`FaqZeroTokenResolver` `escapeHtml`, `clinicName` в `createDenteTelegramLinkCode`).
> - **🔐 P0 открыто (владельцу):** plaintext GitHub PAT в `.git/config` `origin` URL — вынести в Credential Manager и выполнить ротацию.
>
> **Предыдущий срез синхронизации `2026-12-27 (HEAD = 7357a2bceb)`:**
> - **✅ `08W-B` `DDL 0355` (`810c88bd81` APPLIED)** + **`34cd795c56` (`ACCEPT 9.6/10`, 16 ф.)**: закрыт мастер безопасного увольнения — **`memberRoutes.ts`** возвращает 17-польный `offboardingSummary` (`GET /api/settings/staff/:staffId/offboarding-summary` + `POST /api/settings/staff/:staffId/offboarding/reassign`), смонтирован живой **`StaffOffboardingSummaryBanner.tsx`** + `staffOffboardingHelpers.ts` + `StaffSecurityStatusAndSessions.tsx` + `settingsApi.ts` (`0` orphan routes, 4-State PNG `docs/proofs/staff-offboarding/`).
> - **Открытый UI-хвост:** `StaffProfileCard` формат даты `mm/dd/yyyy` (проверить перевод на `DenteDateInput`).
> **Статус:** БОЕВОЙ SSOT-ЧЕРТЁЖ (`2026-12-24`, утверждён Создателем).
> **Назначение:** Полная продуктовая, UX и инженерная архитектура аутентификации, восстановления доступа (в Облаке и на офлайн Мастер-ПК), управления сессиями/токенами, PIN-доступа у кресла и безопасного увольнения персонала для стоматологических клиник РФ (от `solo_doctor` на 1 ПК до сети на 50+ сотрудников).
> **Связанные тома:** [`08V` (Топология 4 режимов и LAN)](./08V_CLINIC_DEPLOYMENT_TOPOLOGY_UX_MIGRATION_AND_HEALTH_SPEC.md) | [`08G` (152-ФЗ и Безопасность)](./08G_SECURITY_152FZ_CHAOS_SOAK_AND_EXPANSION.md) | [`DATABASE.md`](../../DATABASE.md) | [`GEMINI.md`](../../../GEMINI.md) (`8e`, `8n`, `8bo`, `8zg`).

---

## 1. Аудит текущей кодовой базы (подтверждённые факты `[ФАЙЛ:СТРОКА]` на `2026-12-24`)

1. **Сломанная форма смены собственного PIN ([`ProfilePinSection.tsx:12-19,68-90`](../../../apps/web/src/components/settings/profile/ProfilePinSection.tsx#L12-L90)):**
   - Состояние `oldPin` проверяется в `handleUpdatePin` (`if (!oldPin || !newPin || !confirmPin)`), но **в JSX отсутствует `<DenteInput>` для `oldPin`** — форма физически неработоспособна.
   - Валидатор режет PIN строго до 4 цифр (`!/^\d{4}$/`), хотя бэкенд ([`passwordRoutes.ts:574`](../../../apps/api/src/routes/auth/passwordRoutes.ts#L574)) и админка ([`StaffSecurityPinSection.tsx:11`](../../../apps/web/src/components/settings/staff/security/StaffSecurityPinSection.tsx#L11)) поддерживают **4–12 цифр**.
   - Если у нового сотрудника ещё нет PIN (`!user?.pinCodeHash`), [`passwordRoutes.ts:606`](../../../apps/api/src/routes/auth/passwordRoutes.ts#L606) возвращает `401 «Пользователь не найден или PIN не установлен»` — сотрудник не может сам установить первый PIN.
2. **Полное отсутствие «Забыли пароль?» и восстановления владельца:**
   - В `apps/api/src` `0` эндпоинтов `forgot-password` / `reset-password` / recovery-кодов.
   - В [`UserLoginContainer.tsx`](../../../apps/web/src/components/auth/userLogin/UserLoginContainer.tsx) и [`ClinicLogin.tsx`](../../../apps/web/src/components/auth/ClinicLogin.tsx) отсутствует кнопка «Забыли пароль?».
   - При утере пароля единственного `owner` в `solo_local` / `server_host` клиника попадает в глухой локаут (обход существует только через `.env` `ADMIN_SETUP_KEY` + ручной `curl`).
3. **Само-кик сотрудника при смене собственного пароля или PIN:**
   - [`passwordRoutes.ts:521-527`](../../../apps/api/src/routes/auth/passwordRoutes.ts#L521-L527) (`POST /api/auth/user/update-password`) и [`passwordRoutes.ts:644-650`](../../../apps/api/src/routes/auth/passwordRoutes.ts#L644-L650) (`POST /api/auth/user/update-pin`) вызывают `revokeAllStaffSessionsForUser` **без `exceptSessionId`** (хотя [`memberRoutes.ts:261-263`](../../../apps/api/src/routes/settings/staff/memberRoutes.ts#L261-L263) и [`sessionRoutes.ts:366`](../../../apps/api/src/routes/auth/sessionRoutes.ts#L366) уже поддерживают `exceptSessionId`). Сотрудник получает `401` на следующем клике после успешной смены.
4. **Отсутствие `owner`-guard в `POST /api/auth/staff/set-pin`:**
   - В [`passwordRoutes.ts:230-276`](../../../apps/api/src/routes/auth/passwordRoutes.ts#L230-L276) любой `ADMIN_ROLES` может перезаписать PIN владельца клиники (`owner`), в то время как [`memberRoutes.ts:215-221`](../../../apps/api/src/routes/settings/staff/memberRoutes.ts#L215-L221) запрещает это.
5. **Конфликт мульти-устройств и слепота по активным сессиям:**
   - Таблица `staff_sessions` ([`staffSessionService.ts:128-151`](../../../apps/api/src/security/staffSessionService.ts#L128-L151)) и эндпоинты `GET /api/auth/sessions` + `POST /api/auth/sessions/revoke-all` уже существуют, но:
     - `issueStaffSession` всё ещё перезаписывает единичный `users.currentSessionId` (риск выбивания ПК при входе с телефона);
     - в UI (`Profile` и [`StaffSecurityStatusAndSessions.tsx`](../../../apps/web/src/components/settings/staff/security/StaffSecurityStatusAndSessions.tsx)) нет списка устройств и точечного отзыва `DELETE /api/auth/sessions/:sessionId`;
     - при 5 ошибках PIN ([`loginRateLimiter.ts:17-18`](../../../apps/api/src/routes/auth/loginModules/loginRateLimiter.ts#L17-L18)) на 5 минут блокируется доступ без кнопки «Войти по паролю вместо PIN» и без админского «Снять блокировку PIN».
6. **Рассинхрон валидации и небезопасный ручной сброс:**
   - [`ClinicLogin.tsx:61`](../../../apps/web/src/components/auth/ClinicLogin.tsx#L61) проверяет минимум `6` знаков, а сервер — `8` символов.
   - В [`StaffSecurityPasswordSection.tsx`](../../../apps/web/src/components/settings/staff/security/StaffSecurityPasswordSection.tsx) нет генератора временного пароля, одноразовой ссылки сброса и флага `mustChangePassword` при следующем входе.

---

## 2. Целевая архитектура 4 сценариев «Забыл пароль / PIN» (0 локаутов, 0 `curl`)

### 2.1. Сотрудник забыл пароль (многокресельная клиника)
- **На экране входа (`UserLogin`):** ссылка **«Забыли пароль?»** открывает чистый пошаговый экран (0 технического жаргона):
  - **Канал 1 (Облако / настроенный Telegram-бот или SMTP):** ввод Email/телефона → отправка одноразовой ссылки или 6-значного кода (TTL `15 мин`, хранение строго `SHA-256`, rate-limit `3 запроса / 60 мин` на `(org, email)` и IP, **всегда нейтральный ответ** «Если аккаунт найден и канал доставки настроен, мы отправили инструкцию» — защита от перебора email). После установки нового пароля все чужие сессии отзываются.
  - **Канал 2 (LAN без интернета / не настроена почта):** кнопка **«Запросить сброс у администратора»** → создаётся уведомление/задача для владельца/старшего администратора (в т.ч. без раскрытия данных посторонним).
  - **Действие администратора (в карточке сотрудника → Безопасность):**
    - кнопка **«Сгенерировать временный пароль»** (криптостойкий генератор `crypto.getRandomValues`, показывается ровно 1 раз + кнопка копирования в буфер через SSOT `clipboard`) либо **«Выдать одноразовую ссылку сброса (15 мин)»**;
    - выставляется флаг `mustChangePassword = true` — при первом входе сотрудник обязан задать личный пароль, который администратор уже не знает;
    - строгий `owner`-guard: менять пароль/PIN владельца может **только сам владелец** (`403` для любых других ролей, включая `admin` / `senior_admin` / `system_admin`).

### 2.2. Сотрудник забыл PIN у кресла или словил 5-минутный lockout
- **На `StaffPinPad` и `DoctorPrivacyShield`:**
  - кнопка **«Забыли PIN? Войти по паролю»** — ввод личного пароля мгновенно пускает врача к карте пациента, сбрасывает счётчик блокировки `loginRateLimiter` и предлагает задать новый PIN;
  - при 4–5 неудачных попытках показывается понятный обратный отсчёт и прямая кнопка перехода на вход по паролю (а не глухая красная стена).
- **В карточке сотрудника (админ / главврач / владелец):**
  - кнопка **«Снять блокировку PIN»** (`POST /api/auth/staff/:staffId/unlock-pin`, с `owner`-guard и записью в `audit_events`) — чтобы не держать пациента в кресле 5 минут;
  - в «Моём профиле → Безопасность» сотрудник может задать **первый PIN** (подтвердив текущим паролем) или сменить существующий PIN (подтвердив старым PIN **либо** текущим паролем), единый диапазон **4–12 цифр** везде (`UI ⇄ API`).

### 2.3. Владелец / Соло-врач забыл пароль в Облаке
- Самообслуживание через подтверждённый Email владельца и/или привязанный Telegram владельца (15-минутный одноразовый токен, `SHA-256`, rate-limit, полный отзыв всех сессий после сброса).

### 2.4. Владелец / Соло-врач забыл пароль на локальном Мастер-ПК (`solo_local` / `server_host`, интернета нет!)
- **Уровень 1 — Аварийный ключ восстановления (12 слов BIP-39):**
  - переиспользуем SSOT [`bip39AndKdf.ts`](../../../apps/api/src/services/cloudBackup/bip39AndKdf.ts) (правило `8bs` — 0 велосипедов!);
  - генерируется 1 раз при создании клиники (и перевыпускается в «Настройки → Безопасность») с кнопкой **«Распечатать лист восстановления (A4) и убрать в сейф»** (через `DentePrintEngine`);
  - в БД (`organizations.owner_recovery_key_hash`) хранится только Argon2/Scrypt хэш, никогда открытые слова;
  - вводится прямо на экране «Забыли пароль?» → «Восстановить по листу из сейфа» → задаёт новый пароль владельца, ротирует все сессии и предлагает перевыпустить новый лист.
- **Уровень 2 — Физический локальный сброс на самом Мастер-ПК (Electron `desktop_native`):**
  - работает **строго** при запросе с `127.0.0.1` через `dente-hw-agent` после подтверждения прав администратора ОС (Windows UAC / macOS Authorization) — **никогда** по сети LAN с других кабинетов!
  - каждая операция фиксируется в `audit_events` (`action: "owner_local_physical_reset"`).

---

## 3. Иерархия 3 типов токенов, мульти-сессии и защита от потери черновика

| Тип токена | Назначение | Срок жизни | Хранилище и отзыв | Жёсткое правило безопасности |
|---|---|---|---|---|
| **1. `clinicToken` (Токен терминала / кабинета)** | Привязывает общий ПК в кабинете или на ресепшене к клинике | До `30` дней (ротируется) | `staff_sessions` / реестр терминалов клиники, отзыв в «Настройки → Безопасность» | **Zero-Trust:** сам по себе НЕ даёт читать медкарты, бить чеки, смотреть P&L или менять настройки — только экран PIN-входа (`StaffPinPad`) и базовый LAN sync |
| **2. `staffToken` (Персональная сессия сотрудника)** | Личная работа врача/админа с ПК, планшета или телефона | Настраивается политикой клиники (`12ч` / `7д` / `30д`, дефолт `12ч`) | Таблица `staff_sessions` (SSOT: `deviceLabel`, `ipAddress`, `userAgent`, `lastSeenAt`, `expiresAt`, `revokedAt`) + `BoundedTtlMap` + WS + Push | **Мульти-устройства:** до `5` устройств одновременно (вход с телефона НЕ выбивает ПК в кабинете!). При смене своего пароля/PIN — `exceptSessionId` + бесшовная ротация текущего токена без само-кика |
| **3. Сервисные API-ключи / токены интеграций** | 1С, виджет записи, вебхуки, Telegram/WhatsApp боты, `dente-hw-agent` | Бессрочный или с `expiresAt`, с явными `scopes` | `integration_api_keys` (в БД только `SHA-256` + маскированный префикс `dnt_live_...`), 1-клик отзыв | Полная изоляция от человеческих сессий; отзыв не выбивает врачей, смена пароля врача не ломает 1С/ботов |

### Защита от потери черновика при истечении токена (`401 SessionExpired`)
- Если во время заполнения дневника/плана лечения/кассы истёк `staffToken`, приложение **НЕ** делает жёсткий редирект на `/login` (и не теряет набранный текст!).
- Поверх текущего экрана поднимается компактная модалка повторной авторизации (`ReauthOverlay`: PIN-код или пароль), обновляет `staffToken` в памяти и автоматически переотправляет отложенную мутацию из `dente_clinic_outbox_v1`.

### Переключение смены на общем ПК ресепшена / кабинета
- На общем компьютере регистратуры 2 администратора переключаются за 2 секунды через `ChairsideQuickSwitch` по персональному PIN — без закрытия расписания и без работы «под чужой учёткой», чтобы каждый возврат и удаление записи имели честного `actorUserId` в `audit_events`.

---

## 4. Единая политика безопасности клиники и безопасное увольнение

### 4.1. Настройки безопасности клиники (4 тумблера, 0 бюрократии)
1. **Автоблокировка экрана у кресла (PIN-шторка `DoctorPrivacyShield`):** `Выкл` / `5 мин` / `15 мин` / `30 мин` (для `solo_doctor` по умолчанию `Выкл`, чтобы не мешать; для многокресельной клиники — `15 мин`).
2. **Длительность сессии:** `12 часов (одна смена)` / `7 дней` / `30 дней`.
3. **Одновременные устройства сотрудника:** `До 5 устройств (ПК + планшет + телефон)` / `Только 1 устройство`.
4. **Аварийный лист восстановления (12 слов):** статус («Сохранён» / «Не распечатан») + кнопка «Перевыпустить и распечатать A4» + кнопка экстренного сброса всех сессий клиники («Выйти на всех устройствах клиники» через ротацию `KeyRing`).

### 4.2. Безопасное увольнение / блокировка сотрудника (`isActive = false`)
При деактивации сотрудника система **в одной транзакции + post-commit** гарантированно:
1. Отзывает все строки в `staff_sessions` (`revokedReason: "staff_deactivated"`), инвалидирует `staffSessionCache`, рвёт все WebSocket-соединения (`wsBroker.disconnectUser`) и отзывает WebPush-подписки.
2. **Отвязывает Telegram-чат сотрудника** (чтобы уволенный сотрудник больше не получал уведомления о пациентах — 152-ФЗ!).
3. **Не блокируя саму деактивацию** (правило `8e`), возвращает и показывает мягкую сводку: «У сотрудника осталось N будущих записей в расписании» с кнопкой перехода к их переносу; исторические подписи в медкартах, счетах и нарядах ЗТЛ сохраняются нетронутыми.

### 4.3. Защита от перебора паролей (не только PIN)
- В `universalLoginHandlers.ts` и `clinicLoginHandlers.ts` действует двойной rate-limit на базе `BoundedTtlMap`:
  - по `(normalizedIdentity)` — `10` неудачных попыток за `15` мин → пауза `15` мин (останавливает распределённый перебор одного аккаунта с разных IP, **не блокируя всю клинику за общим NAT-роутером**);
  - по `IP` — `30` неудачных попыток за `15` мин (защищает от массового сканирования списка сотрудников).

---

## 5. План исполнения по волнам (без коллизий и без DDL-заторов)

### Волна `08W-A` (0 DDL — немедленное исполнение)
1. **Починка `ProfilePinSection.tsx` + `passwordRoutes.ts`:**
   - добавить ввод текущего PIN **или** текущего пароля (если PIN ещё не установлен или забыт), унифицировать `4–12` цифр;
   - убрать само-кик в `POST /api/auth/user/update-password` и `POST /api/auth/user/update-pin` (`exceptSessionId: currentSessionId`);
   - закрыть `owner`-guard в `POST /api/auth/staff/set-pin` (`403`, если не-`owner` трогает `owner`);
   - выровнять валидацию пароля `ClinicLogin.tsx` (`8` символов).
2. **Восстановление доступа & PIN-разблокировка (0 DDL):**
   - `POST /api/auth/staff/:staffId/unlock-pin` (админ/главврач/владелец снимает 5-минутный бан PIN, `owner`-guard + аудит);
   - в `StaffSecurityPasswordSection.tsx` — кнопка «Сгенерировать пароль» (криптостойкий генератор + копирование через SSOT `clipboard`);
   - в `StaffSecurityPinSection.tsx` — кнопка «Снять блокировку PIN»;
   - в `StaffPinPad` и `DoctorPrivacyShield` — кнопка «Забыли PIN? Войти по паролю»;
   - в `UserLogin` и `ClinicLogin` — понятный экран «Забыли пароль?» (инструкции по роли + запрос сброса у администратора клиники, 0 `curl`/`ADMIN_SETUP_KEY`).
3. **Управление активными устройствами и безопасная деактивация:**
   - `DELETE /api/auth/sessions/:sessionId` (точечный отзыв своей сессии, либо сессии сотрудника для владельца/админа с `owner`-guard) + `GET /api/staff/:staffId/sessions`;
   - новый `ProfileSessionsSection.tsx` в «Моём профиле → Безопасность» (живой список устройств + «Завершить» + «Выйти на остальных устройствах» — закрывает `GET /api/auth/sessions` и `POST /api/auth/sessions/revoke-all` в боевом UI);
   - живой список устройств с точечным отзывом в `StaffSecurityStatusAndSessions.tsx`;
   - автоматическая отвязка Telegram-привязки сотрудника при деактивации (`active: false`).
4. **Двойной rate-limit на парольный вход** (`universalLoginHandlers.ts` + `clinicLoginHandlers.ts`: per-identity + per-IP на `BoundedTtlMap`).
5. **6Г-тесты (PG18 `2×` + Web DOM) и `2× flash` 4-State PNG Proof** в `docs/proofs/08w-auth-passwords-pins-sessions/`.

### Волна `08W-B` (DDL **`0355_auth_recovery_tokens_and_security_policy.sql`** — строго единственным DDL-воркером после `08W-A`)
1. Таблица `auth_recovery_tokens` (`FORCE RLS`, `SHA-256`, 15-мин TTL, single-use) + `users.must_change_password` + `organizations.owner_recovery_key_hash` + `organizations.security_policy` (`autoLockMinutes`, `sessionTtlHours`, `maxConcurrentDevices`).
2. Полный self-service reset (Email / Telegram / 12-словный BIP-39 лист A4 + локальный loopback UAC-сброс в Electron `dente-hw-agent`).
3. Отвязка `verifyActiveStaffSession` от одиночного `users.currentSessionId` в пользу мульти-устройств `staff_sessions` (по `security_policy.maxConcurrentDevices`).
4. Модалка бесшовной переавторизации `ReauthOverlay` при `401 SessionExpired` с сохранением черновика и авто-повтором из `dente_clinic_outbox_v1`.
5. Мастер безопасного увольнения (сводка будущих записей + перенос + полный отзыв токенов/Telegram).
