# 🏥 DENTE CRM — Том 08V: Продуктовая Архитектура Установки, 4 Режимов Работы, Потребления Ресурсов, Бесшовных Переездов и Самодиагностики Локальной Сети

> **Срез `2027-01-02` (`HEAD = 3d9be9f536`, `DocsSync-Wave60` — `B619` `3d9be9f536` ✅ + `Audit60-RO F-01/F-02/F-03`):**
> - **✅ В `HEAD = 3d9be9f536` (`Batch619`, `14` ф., `98/98 PASS`, `11/11 mut`):** атомарный откат `workstation.json` + `runtime.json` при сбое LAN TLS, `0` `.passthrough()` в `ipcSchemas.cjs`, `dente:run-vault-backup` SSRF/CA/nodeRole харденинг, allowlist портов/принтеров `denteHwAgentServer.cjs`.
> - **🔴 Открыто (`Audit60-RO` 2-нодовый `rf-prod` + `demo.dentecrm.ru`):** **`F-01` [Blocker]** `deploy/docker-compose.prod.yml` (`CLOUD_RELAY_URL=http://cloud-relay:4050` при `NODE_ENV=production` молча обнуляется `normalizeRelayBaseUrl` в `booking-server/utils.js`!); **`F-02` [Blocker]** `demo.dentecrm.ru` (`bypass.ts` блокирует `demo` в prod, `X-Dente-Demo-Tenant` не читается API, в `dente-rf-caddy` нет `DEMO_*_UPSTREAM`/`WEBSITE_UPSTREAM`, нет `pg18-demo`/cron 2ч-сброса, **`RU_TRUSTED_CA_BUNDLE_PATH`** `create_host_path: false`); **`F-03` [Critical]** `docker-compose.control-plane.yml` (отсутствуют секреты + `preflight-env-check.mjs:78-79`); **`F-11`** (`electron/src` → `0` вызовов `control-plane`); **`A59-23` (`Hard Lock` `electron/updater/*`)**, **`A59-24`** (`28/34` мёртвых методов `preload.cjs`).
>
> **Статус:** `📐 ACTIVE PRODUCT & INFRA SSOT` | **Дата:** `2026-12-30` (`Wave32`, `HEAD = 4b672721c6`; **✅ `8d73db0ca5` (`B312`):** `assertNonBannedSecret` в `lanMeshAutoJoinService.ts`, `lanMeshOrchestrator.ts` и `budgetTokenManager.ts`; **🟡 WT `B320` (`не запушено`):** тест `https://` в `lanMesh` и очистка `photoBridgeRoutes`; **✅ `263b1bab8b`:** X.690 `derInt` + `serial > 0` исправлены в `installer/{shared,windows}/lan-tls-bootstrap.mjs` (`1000× X509`); **✅ `c0522137a6`:** поведенческий parity-тест `shared ↔ windows` `derInt` в `installer/tests/crossOsInstallerParity08V.test.ts` (`+90L`); *ограничение упаковки:* `installer/windows/DenteSetup.iss:97` копирует `lan-tls-bootstrap.mjs` standalone в `{app}\scripts`; **✅ `7fe9bc791b`:** X.690 `derInt` + `serial > 0` в `electron/src/lanTlsAndDiscovery.cjs`; **Hard Locks:** `DDL 0365`, `DEFAULT_CLINIC_MODE`, `backups/`, PAT rotation, `gitleaks MISSING`) | **Связанные тома:** [`HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md`](./HYBRID_OFFLINE_LAN_CLOUD_SYNC_AND_DB_TOPOLOGY_ARCHITECTURE.md), [`08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md`](./08N_ELECTRON_LAN_WARM_STANDBY_AND_MOBILE_OFFLINE_SPEC.md), [`08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md`](./08O_OMNI_OFFLINE_5_PLATFORMS_ARCHITECTURE.md), [`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](./06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md).
> **Назначение:** Отвечает не только на вопрос «как это устроено внутри БД», но и на главный продуктовый вопрос: **как живой врач / главврач / администратор без сисадмина это скачивает, выбирает, понимает за 30 секунд, сколько памяти жрёт каждый компьютер, как локальная сеть сама проверяет своё здоровье и как клиника безболезненно переезжает между всеми 4 режимами по мере роста.**

---

## 1. Как объяснять врачу и главврачу (0 IT-слов — только про бизнес клиники)

Врачу плевать на слова `PostgreSQL`, `PgBouncer`, `mDNS`, `Local Root CA`, `IndexedDB`, `Force RLS` и `Multi-Master`. Ему важны **3 человеческих вопроса**:
1. *«Где лежат мои пациенты и снимки — у меня в клинике или у вас на сервере?»*
2. *«Если пропадёт интернет — клиника встанет или продолжит принимать и пробивать чеки?»*
3. *«Сколько компьютеров/кабинетов будет работать одновременно?»*

### 1.1. Умный подбор режима за 2 вопроса вместо «4 страшных серверных карточек»
На экране первого запуска `DENTE.exe` (`PreLoginTopologyStep.tsx`) вместо того чтобы сразу вываливать терминологию, мы показываем **понятный человеческий выбор с рекомендацией**:

| Что видит врач в UI (Заголовок + Подзаголовок) | Техническая роль (`nodeRole`) | Кому реально подходит | Где живёт база и как идёт работа |
|---|---|---|---|
| **1. «Один компьютер — работаю автономно»** *(Для частного кабинета на 1 ПК. Всё хранится на этом компьютере, работает даже без интернета)* | `solo_local` | Частнопрактикующий врач, 1 кресло / 1 ноутбук | Локальный PG18 (`127.0.0.1:5432`) + Fastify на этом ПК. При появлении интернета — авто-бэкап в облако/на флешку |
| **2. «Главный компьютер клиники»** *(Для клиники 2–15 кабинетов. База хранится на этом ПК, остальные кабинеты и планшеты подключаются к нему по Wi-Fi/кабелю — интернет не обязателен)* | `server_host` | Ресепшен или выделенный ПК клиники (2–15 компов) | Локальный PG18 + LAN HTTPS `:4443` + Local Root CA + 6-значный PIN/QR для подключения кабинетов. **Желательно >= 8 ГБ ОЗУ и SSD**, но выживает и на 4 ГБ |
| **3. «Подключить этот компьютер к клинике»** *(Для кабинета врача или 2-го ресепшена. Базу не ставит, память не тратит — найдёт Главный ПК в сети и подключится по 6-значному коду)* | `client_workstation` *(+ опция `Warm Standby`)* | Любой 2-й..15-й ПК в кабинетах врачей | **0 локального PG18!** Только лёгкий интерфейс + `dente-hw-agent` (`~25 МБ`) для местного визиографа/принтера. Если на этом ПК включить галочку **«Сделать резервным ПК»**, он в фоне держит свежую копию базы и подхватит клинику за `< 90 сек`, если сгорит Главный ПК |
| **4. «Облако DENTE (работа через интернет)»** *(Заходите с любого компьютера, планшета или из дома. Резервные копии и обновления делаем мы. Для филиалов можно включить локальный резерв на случай обрыва интернета)* | `cloud_saas` *(+ опция `branch_cache`)* | Клиники без желания держать свой сервер, сети 2–30 филиалов, работа из браузера | Единый защищённый облачный PG18 РФ (`FORCE RLS` + `PgBouncer`). В браузере — **0 установки**; при необходимости ККТ/визиографа ставится только 10-МБ утилита `dente-hw-agent`. Для филиалов — галочка **«Локальный резерв при обрыве интернета»** (`Branch Offline Lease 0334`) |

> **Критическое правило UX выбора (Анти-ошибка первого входа):**
> - Если пользователь открыл **браузер** (`https://app.dentecrm.ru`) — он **НЕ видит** Шаг 0 выбора локальной БД! Он сразу регистрируется/входит в Облако (1 минута до живого расписания).
> - Если пользователь скачал **`DENTE.exe`** — программа **САМА за 1.5 секунды в фоне сканирует локальную сеть** (UDP `:4101` + mDNS `_dente._tcp`):
>   - **Если в сети УЖЕ найден Главный компьютер клиники** — на первом экране сверху всплывает спокойный акцентный баннер: **«В вашей сети уже работает Главный компьютер клиники («Стоматология Улыбка»). Подключить этот кабинет по 6-значному коду?»** — врач/ассистент не может случайно создать вторую отдельную базу на 2-м ПК!
>   - **Если в сети Главного ПК нет** — подсвечиваются два главных сценария: «Один компьютер / Главный компьютер клиники» и «Войти в Облако DENTE».

---

## 2. Сколько реально жрёт Мастер-ПК vs Не-мастер ПК (Реальные цифры из `resourceLeaseArbitrator.cjs`)

Данные сверены 1:1 с [resourceLeaseArbitrator.cjs:28-110](file:///C:/Clinic_MVP/dental-crm/electron/src/resourceLeaseArbitrator.cjs#L28-L110) и [pg18ProcessManager.cjs](file:///C:/Clinic_MVP/dental-crm/electron/src/pg18ProcessManager.cjs):

### 2.1. Таблица потребления RAM, CPU и диска по ролям

| Роль компьютера | Что реально запущено в RAM | RAM на 4 ГБ ПК (`potato`) | RAM на 8 ГБ ПК (`standard`) | RAM на 16+ ГБ ПК (`pro`) | Место на диске (без КЛКТ / с КЛКТ) |
|---|---|---|---|---|---|
| **Чистый браузер (`cloud_saas`)** | Вкладка Chrome/Edge + IndexedDB Outbox | `~180–280 МБ` | `~220–350 МБ` | `~250–450 МБ` | `~20–50 МБ` кэш браузера |
| **Браузер + `dente-hw-agent`** *(ККТ/визиограф/сканер)* | Вкладка браузера + `dente-hw-agent` (`:4190`) | `~210–310 МБ` | `~250–380 МБ` | `~280–480 МБ` | `~60 МБ` утилита |
| **Кабинет в LAN (`client_workstation`, НЕ мастер)** | Electron UI + `dente-hw-agent` (**PG18 = 0 МБ, API = 0 МБ!**) | **`~240–340 МБ`** | `~280–400 МБ` | `~320–480 МБ` | `~250 МБ` само `.exe` |
| **Кабинет + `Warm LAN Standby` (резервный ПК)** | Как `client_workstation` + фоновый пуллер копий (раз в 15–30 мин, троттлинг `<= 15 МБ/с`, PG18 выключен до аварии!) | **`~260–380 МБ`** | `~300–430 МБ` | `~350–500 МБ` | `~250 МБ` `.exe` + копия БД (`100–400 МБ`) + горячие снимки (`1–10 ГБ`) |
| **Мастер-ПК (`solo_local` или `server_host`, 2–15 ПК)** | PG18 (`127.0.0.1:5432`) + Fastify API (`:4443`) + Electron UI + `dente-hw-agent` | **PG18:** `shared_buffers=128MB`, `max_conn=15`, `poolMax=5` (`~190–260 МБ`)<br>**API:** cap `640 МБ` (в покое `~140–220 МБ`)<br>**UI:** `~220 МБ`<br>**Итого: `~550–700 МБ` в покое, пик `<= 1.15 ГБ`** *(КЛКТ/бэкап выгружаются по `ResourceLeaseArbitrator`, если свободно `< 400 МБ`!)* | **PG18:** `256MB`, `max_conn=25`, `poolMax=8` (`~350–450 МБ`)<br>**API:** cap `1024 МБ` (`~200–320 МБ`)<br>**UI:** `~260 МБ`<br>**Итого: `~800–1050 МБ`** | **PG18:** `256MB`, `effective_cache=2GB`, `poolMax=10` (`~450–650 МБ`)<br>**API:** cap `1536 МБ` (`~250–450 МБ`)<br>**UI + резидентный STT:** `~600 МБ`<br>**Итого: `~1.3–1.7 ГБ`** | База PG18 за 1–5 лет: **`100–350 МБ`** (текст/карты/касса).<br>Фото/RVG: `~2–10 ГБ/год`.<br>КЛКТ (если хранятся локально): `50–150 ГБ/год` (авто-вынос старых `>90 дн.` на NAS/S3 с оставлением скаут-превью `<= 1 МБ`) |
| **Облачный сервер (твой VPS/выделенный сервер РФ)** | PG18 + PgBouncer (`transaction` mode) + Fastify API + Caddy + Valkey/Direct `LISTEN` + S3 WAL-G | — | **Старт (до ~30–50 клиник):** `4 vCPU / 8–16 ГБ RAM / 160 ГБ NVMe` (`~6–12 тыс. ₽/мес`) | **Рост (50–300 клиник на 1 Cell-Pod):** `8–16 vCPU / 32–64 ГБ RAM / NVMe RAID` + реплика (`~20–45 тыс. ₽/мес`) | `~150–350 МБ` БД на клинику; тяжёлые КЛКТ/фото строго в Object Storage S3 РФ (`~2 ₽/ГБ/мес`), НЕ в БД! |

### 2.2. Железное правило приоритетов на слабом ПК (`4 ГБ ОЗУ + HDD`)
В `resourceLeaseArbitrator.cjs:88-96` жёстко прошита иерархия выживания (если свободной RAM ОС `< 400 МБ`):
- **Приоритет 0 (Неприкосновенный):** Касса и ККТ (`kkt_fiscal`) — никогда не выгружается, пробивает чек всегда.
- **Приоритет 1:** PG18 и Fastify API (`api_pg18`) — не выгружается.
- **Приоритет 2:** Голосовая диктовка / AI (`stt_on_device`) — выгружается через `30 сек` простоя.
- **Приоритет 3 (Первые на паузу):** Просмотрщик КЛКТ, ночной/фоновый бэкап (`<= 15 МБ/с`), докачка старых медиа — мгновенно ставятся на паузу, чтобы не вешать приём и кассу!

---

## 3. Как происходит установка с нуля (Реальные 60 секунд без сисадмина)

### Сценарий А: Клиника выбирает Облако (быстрее всего — 0 установки)
1. Открывают `https://app.dentecrm.ru` в Chrome/Edge/Safari (ПК, Mac, планшет, телефон).
2. Регистрируют клинику → автоматически создаётся изолированный тенант (`organization_id`, `FORCE RLS`).
3. Сразу работают в расписании, ЭМК, кассе, ИИ-ассистенте.
4. Когда нужно подключить физическую ККТ (АТОЛ/Штрих-М), визиограф или печать на термопринтер — в «Настройки → Оборудование» нажимают **«Скачать помощник для оборудования (12 МБ)»** (`dente-hw-agent`), ставят в 2 клика; браузер с `https://app.dentecrm.ru` безопасно общается с локальным `127.0.0.1:4190` через Chrome PNA (`Access-Control-Allow-Private-Network: true`) и одноразовый pairing-токен.

### Сценарий Б: Соло-врач или локальная клиника на 2–15 ПК (`DENTE-Setup.exe`)
1. **Компьютер №1 (Главный ПК / ресепшен):**
   - Запускает `DENTE-Setup.exe` (внутри уже лежит portable `PG18` + `Fastify` + `Web` — интернет не нужен).
   - Программа проверяет сеть (`1.5 сек`): других серверов DENTE нет → предлагает «Один компьютер» или «Главный компьютер клиники».
   - При выборе «Главный компьютер клиники» за `10–20 сек` автоматически:
     1. Инициализирует PG18 строго на `127.0.0.1:5432` (наружу порт БД **НЕ открыт**!) с профилем под реальный объём RAM (`potato`/`standard`/`pro`).
     2. Генерирует **Local Clinic Root CA** + TLS-сертификат на `dente.local`, `*.lan.dentecrm.ru` и все текущие LAN IPv4 (при смене IP роутером переподписывается за `< 50 мс`).
     3. Проверяет профиль Windows Firewall (если сеть «Общественная» — одной кнопкой переводит в «Частную» и открывает только `TCP 4443` HTTPS и `UDP 4101` автопоиск) + регистрирует службу автозапуска `DenteClinicServerSvc`.
     4. Выдаёт на экране **крупный 6-значный код (PIN) + QR-код** для подключения остальных компов и планшетов.
2. **Компьютеры №2..15 (Кабинеты врачей / 2-й ресепшен):**
   - Ставят тот же `DENTE-Setup.exe` (или открывают QR на iPad/Android).
   - На первом экране программа сама находит Главный ПК по UDP `:4101` / mDNS → вводим 6-значный код → за 3 секунды скачивается и доверяется сертификат `Local Clinic Root CA`, записывается `workstation.json` (`nodeRole = "client_workstation"`, **PG18 не запускается**), и кабинет уже в общем расписании с синхронизацией `< 100 мс`!
   - На 2-м компьютере ресепшена / главврача включаем тумблер **«Сделать резервным ПК (Warm Standby)»** — он тихо держит свежую копию базы.

---

## 4. Все 5 сценариев переезда и переключения режимов (0 потерь, 0 простоя)

В интерфейсе в **«Настройки → Сеть и режим работы»** (только для `owner` / `system_admin`) живёт единый **Мастер смены режима** — никакой ручной правки конфигов!

| # | Переезд (`Откуда → Куда`) | Как проходит (технически и глазами врача) | Время простоя | Защита от split-brain / потерь |
|---|---|---|---|---|
| **1** | **1 ПК (`solo_local`) → Главный ПК клиники (`server_host`, 2–15 ПК)** | **0 переезда БД!** База уже на этом ПК. Программа просто включает LAN HTTPS `:4443`, генерирует Local Root CA, открывает Firewall и показывает 6-значный код для новых кабинетов. | **`0 сек`** | PG18 остаётся на `127.0.0.1:5432`, API переходит на `0.0.0.0:4443` |
| **2** | **Локальная клиника (`solo_local`/`server_host`) → Облако DENTE (`cloud_saas`)** | 1. **Тёплая предзагрузка медиа (`0` простоя):** в фоне льются фото/КЛКТ (`DENTEMV1`, SHA-256 дедуп, `<= 15 МБ/с`).<br>2. **Короткая пауза `< 30 сек`:** локальный сервер встаёт в `read-only`, потоково выгружается шифрованный `DENTETB2` (сохраняя пароли, PIN, сессии, кассу) в облачный Cell-Pod.<br>3. **Parity Gate:** сверка `COUNT(*)` и `SUM(*kopecks)` до копейки.<br>4. **Переключение:** локальный узел получает `fencing_epoch += 1` и уходит в read-only «Архив», все компы автоматически переключаются на `https://app.dentecrm.ru`! | **`< 30 сек`** | Если Parity Gate не сошёлся — мгновенный `ROLLBACK`, клиника продолжает работать локально как ни в чём не бывало |
| **3** | **Облако DENTE (`cloud_saas`) → Свой сервер в клинике (`server_host` / «Локальный Ковчег»)** | Обратный протокол `DENTETB2` + `DENTEMV1`: облачный тенант на `< 30 сек` переходит в `migration_read_only_freeze`, локальный ПК клиники принимает и проверяет `AuthTag` + `Parity Gate`, инкрементирует `fencing_epoch`, облачный тенант замораживается (старые вкладки получают `409 NodeFencedMovedToLocal` и подсказку адреса нового Главного ПК). | **`< 30 сек`** | Право клиники забрать свою базу к себе в любой момент («Анти-Блокировка» — мощный аргумент продаж!) |
| **4** | **Облако → Облако + Локальный резерв филиала (`branch_cache`)** | Включается 1 тумблером на главном ПК филиала: он начинает подтягивать `sync_change_log` и каждые 5 минут обновлять криптографический `Branch Offline Lease` (`0334`) для безопасного списания депозитов при обрыве интернета. | **`0 сек`** | Эскроу-квота `0334` в PG18 математически запрещает двойное списание депозита двумя филиалами |
| **5** | **АВАРИЯ: сгорел диск/БП Главного ПК → Промоут `Warm LAN Standby`** | Через `30 сек` недоступности Главного ПК на резервном ПК загорается жёлто-красный баннер **«Главный компьютер не отвечает — перевести клинику на этот ПК?»**. По клику поднимается PG18 из последнего `DENTETB2` + дельт `sync_change_log`, `fencing_epoch += 1`, перехватывается LAN discovery, остальные кабинеты переподключаются автоматически. | **`< 90 сек`** *(RPO `0–15 мин`, с дельтами `< 30 сек`)* | Если старый сгоревший ПК починят и включат через неделю — его старый `fencing_epoch` автоматически заблокирует приём записей, не давая затереть новые данные! |

---

## 5. Как локальная сеть и облако проверяют своё здоровье (Self-Healing Network Watchdog)

Врач и админ НЕ должны узнавать, что «отвалилась сеть» или «закончилось место на диске», когда перед ними стоит пациент с картой у кассы. В системе работает **постоянный фоновый Watchdog** с **понятным светофором в TopBar** (в норме — тихая зелёная точка **`0px` визуального шума**, раскрывается только по клику или при реальной проблеме!):

### 5.1. 8 автоматических проверок здоровья (каждые 15–60 сек, 0 нагрузки на CPU)

| # | Что проверяется | Интервал | Зелёный (Норма) | Жёлтый / Красный (Действие без сисадмина) |
|---|---|---|---|---|
| **1** | **Доступность Главного ПК / Облака (`GET /api/health`) + RTT пинг** | 10–15 сек | `< 80 мс` LAN / `< 250 мс` Cloud | **Авто-лечение:** при обрыве `dente.local` мгновенно пробует последний известный IPv4 и UDP `:4101` re-discovery! Если ПК сменил DHCP IP — кабинет сам переподключается за 2 сек без звонка в поддержку! При полном обрыве — включает буфер `IndexedDB Outbox` и показывает «Нет связи с главным ПК · Записи сохраняются локально (3)» |
| **2** | **TLS-сертификат Local Root CA & срок действия** | при старте + раз в 6 ч | Валидный SAN покрывает текущий IPv4 + `dente.local` | Если роутер выдал новый IP — Главный ПК за `< 50 мс` переподписывает leaf-сертификат тем же Local Root CA; клиенты не видят ошибки сертификата |
| **3** | **WebSocket живой канал (`WSS` + `PG LISTEN/DIRECT` / Valkey)** | heartbeat 25 сек | Подключён, задержка `< 200 мс` | Авто-реконнект с jitter + `GET /api/sync/pull?sinceSeq=...`, чтобы ни одна новая запись в расписании не потерялась за время обрыва |
| **4** | **Очередь офлайн-операций (`dente_clinic_outbox_v1` & `DLQ`)** | в реальном времени | `pending = 0`, `dlq = 0` | При появлении связи — авто-досылка с `UUIDv7 Idempotency-Key`; если есть конфликт расписания/зависший элемент — спокойный бейдж с кнопкой «Разобрать (1)» |
| **5** | **Актуальность `Warm LAN Standby` / последнего бэкапа (`DENTETB2`)** | раз в 15 мин | Копия свежее `< 30 мин` (LAN) / `< 24 ч` (S3/USB) | Если резервный ПК выключен `> 2 ч` или бэкап не прошёл — жёлтое предупреждение владельцу: «Резервная копия не обновлялась 4 часа — проверьте резервный ПК / место на диске» |
| **6** | **Свободное место на диске (`DiskSpaceSentinel`) и память RAM (`MemoryGovernor`)** | раз в 60 сек | Свободно `> 5 ГБ`, RAM ОС `> 400 МБ` | `< 2 ГБ` диска — предупреждение «Освободите место или вынесите старые КЛКТ в архив»; `< 400 МБ` RAM — автоматическая пауза КЛКТ/бэкапа (касса и PG18 неприкосновенны) |
| **7** | **Локальный `dente-hw-agent` (`:4190`) + ККТ / ФН (`tag 1097/1098`)** | раз в 30 сек | Агент онлайн, ФН в норме, ОФД уходит | Если ФН копит чеки без ОФД `> 3 дней` (из 30 законных) — жёлтое уведомление админу; если агент не запущен — кнопка «Запустить помощник оборудования» |
| **8** | **Фенсинг-эпоха (`fencing_epoch`) и версия схемы БД** | при коннекте | Эпоха совпадает, схема совпадает | Если старый Главный ПК ожил после промоута Standby — мгновенный стоп-экран «Клиника уже переведена на новый Главный ПК — синхронизировать этот компьютер как кабинет» (**0% риска split-brain!**) |

---

## 6. Что фиксим прямо сейчас в коде (2 параллельных Фиксера)

1. **Фиксер A (`8db88821` — Облако на 100+ клиник, `✅ DONE`):** `PgBouncer` transaction mode + `DATABASE_DIRECT_URL` (`getDirectPool()`, `migrate`, `poolWatchdog`, `daemonScheduler`, `auditPartitionLifecycle`, `tenantSnapshotSerializer`, `backupRoutes`) в `deploy/rf-prod/`, zero-dep `valkeyPubSubBridge.ts` + fail-closed `websocketBroker.ts`, батч-очистка `sync_change_log` с защитой `offsite_cloud_backup*` / `cloud_vault_replica*` до 365д и сохранением `sync_tombstones`, WFQ round-robin `TaskQueueService`, Chrome PNA (`Access-Control-Allow-Private-Network: true`) для `Браузер на HTTPS ↔ dente-hw-agent :4190`, несекретная телеметрия `deploymentMode`/`pgBouncerMode`/`wsPubSubMode` в `/api/health` (`primaryIp: "cloud"`).
   - **Честный бэклог (найдено `8db88821`):** (а) отдельного cloud-side push endpoint'а для заливки `DENTETB2` + `DENTEMV1` от Мастер-ПК прямо в `apps/cloud-relay/src/relayRouteAllowlist.ts` пока нет (клиентский `autoBackupVaultRunner.cjs` шлёт на локальный `/api/settings/backup/create` или `pg_dump`); (б) в `waveB4OfflineSyncLanAndWsStress.test.ts` 2/4 предсуществующих сбоя (`odontogram_state` схема отклоняет `statusCode` → `OUTBOX_SCHEMA_VALIDATION_FAILED`).
2. **Фиксер B (`a0d60ff4` — Локальный ПК, LAN 2–15 ПК, Warm Standby & Health, `✅ DONE`):** 2FP-ревизия подтвердила, что обе пары демонов (`warmStandbySyncDaemon`/`warmLanStandbyDaemon`, `branchCacheLeaseDaemon`/`branchCacheNodeDaemon`) — чистая композиция база+обёртка (в `ipcHandlers.cjs` фоллбэк-фабрики переведены на канонические обёртки), авто-скан LAN на Шаге 0 (`08V §1.1`), `PreLoginTopologyStep → IPC → workstation.json` (`0` PG18 на `client_workstation`/`cloud_saas`), единый 6-зн. PIN + пиннинг `Local Root CA` (`session.setCertificateVerifyProc`) + фоллбэк `dente.local → UDP :4101 → https://<ip>:4443`, 4 ГБ `potato`-профиль (`128MB/15`, `apiMaxOldSpaceMb=640`, `gzip=1`, `<= 15 МБ/с`), фикс портов `4000/4100 → 4443` + аудит `5432/5438` в `installer/macos/setup-dente-network-macos.sh`.
   - **Честный бэклог Cross-OS и оффсайт-бэкапов (найдено `a0d60ff4`):**
     * `cloudBackupEngine.ts` + `gfsRotationAndRestore.ts` (`AES-256-GCM` + S3 GFS `7/4/12`) имеют `0` живых вызовов; в `backupRoutes.ts` нет роута аплоада шифрованного `DENTETB2`/дельт в облако; `createOnlineManifestSyncWatcher` не запускает досыл бэкапов от `solo_local`/`server_host`.
     * `installer/macos/{install-macos.sh,service-bootstrap.mjs,README.md}` и `installer/README.md` — legacy порт `4000` (требуется миграция на `:4443`); в `electron/electron-builder.json:77-190` уже есть `win`/`mac`/`linux` таргеты, и папка `installer/linux/` уже содержит `10` файлов (строка устаревала в обе стороны — проверено Scout `76c9f4d8`, `2026-12-27`), но **нет `publish:`**, code-signing и notarization; `installer/windows/DenteSetup.iss:6-8` хранит `https://dente.clinic` и `0.1.0`.

---

## 7. Дистанционная обновляемость всей DENTE CRM (`ROT-UPD-001..006`, волны `U1..U5`, `2026-12-27`)

Полный сквозной рентген Scout `76c9f4d8` (зафиксирован по живому коду):
1. **Desktop `Electron` (`ROT-UPD-001/002/005`):** `electron/electron-builder.json:10-17` НЕ включает `updater/**/*.cjs` и `bin/dente-migrate.cjs` (`ipcHandlers.cjs:92` безусловно зовёт `require("../updater/abSlotManager.cjs")` → гарантированный `MODULE_NOT_FOUND` в упакованном `.exe`!); 3 конкурирующих автомата (`active_slot.json`, `boot-slot-state.json`, `update-in-progress.flag`); 2 конфликтующих Windows-инсталлятора (NSIS vs Inno Setup `DenteSetup.iss:179-203` с P0-дырой `GetTickCount()`, общим `AdminSecret` и `POSTGRES_PASSWORD=dental`). **Целевая схема:** единый `active_slot.json` + тонкий `<3 МБ` `DenteLauncher.exe` (читает слот, ждёт `/api/health/ready` 30с, сам откатывает при 2 сбоях) + **2-уровневые пакеты** (`delta` UI/API `~10–15 МБ` vs `full runtime` через `electron-updater` generic provider + `.blockmap` + EV Authenticode) + **`server_host` LAN Update Mirror** (`https://dente.local:4443/api/updates/mirror/*` для кабинетов без интернета) + `Quiet Upgrade Window 03:00` (`Warm Standby` обновляется *после* `server_host`!) + `.dente-update` для `air_gapped`.
2. **Web / PWA (`ROT-UPD-003`):** `apps/web/src/hooks/useAppUpdate.ts:352-515` — сирота + муляж (не распаковывает ZIP, откат меняет лишь `localStorage`); `apps/web/public/sw.js:304,319` безусловно зовёт `skipWaiting()`/`clients.claim()` (рвёт живой визит!); дубль `apps/web/src/service-worker.ts`; `lazyWithRetry.ts:127-134` перезагружает страницу без проверки `isDirty`; нет `X-Dente-Client-Version` и сохранения старых `/assets/*` на 7 дней.
3. **Android APK (`ROT-UPD-003`):** `mobileOta.ts:294-308` генерит синтетический HTML ZIP без Ed25519/canary/PG18 (in-memory!). Нужно строгое разделение: WebView-бандл OTA (`minNativeVersionCode`, Ed25519, auto-rollback 10с) vs нативный APK (`RuStore App Update SDK` + прямой SHA-256 APK).
4. **Серверный флот и Control Plane (`ROT-UPD-004/006`):** `fleetControlService.ts:448-458` считает `canaryRollbackRateBps` внутри 1 `organizationId` (глобальный kill-switch слеп!); в `control-plane` нет `_cp_migrations`, `release_artifacts`/`release_rollouts`/`tenant_release_pins`; нет `deploy/rf-prod/deploy.sh` (перенести паттерн `sealed-vps/deploy.sh` + проверку `walg-last-successful-push < 900s` + строго `expand-and-contract` DDL); нет `.github/workflows/release.yml`; 6 разных версий (`0.1.0`..`2026.12.0`) и несовместимые enum каналов (`otaTypes.ts:33` vs `v3b5/index.ts:5`).
5. **Очередь волн:** **`U1` P0 — ✅ DONE (`895d97c896`, `21` ф., `6/6` мутантов):** `electron-builder.json`, `DenteSetup.iss` CSPRNG, `releaseContracts.ts` SSOT, `/api/health`, `relayClient.ts`, `preload.cjs`. **`U1b + U2 Web` — ✅ DONE (`5a9a3364f4`, `24` ф., `6/6` мутантов, `19/19 ×2` web + `10/10 ×2` api + `6/6 ×2` installer + `13/13` PS + `4/4 ×2` waveS5a):** вычищены `"dental"` DB password фолбэки (`installer/{shared,windows,linux,macos}`), `diagnosticsBundleRoutes.ts` переведён на `getApiAppVersion()`, убран `skipWaiting()` в `public/sw.js` + **`git rm apps/web/src/service-worker.ts`**, `lazyWithRetry.ts` с `hasDirtyVisitDraft()`, `bootErrorBoundary.tsx` с `DENTE_SHELL_CACHE_CLEARED`, сквозной `X-Dente-Client-Version` + CORS `allowedHeaders`/`exposedHeaders`, честный `useAppUpdate.ts`, **`silent-catch = 0`** (`pwaUpdateReload.ts` → `clientLogger.warn`). **`U2` бэкенд — ✅ DONE (`6e61d6b042`):** `deploy/rf-prod/deploy.sh` + `deploy.test.mjs` (`7/7` + `bash -n`, `ROT-UPD-006`) и `_cp_migrations` SHA-256 ledger (`5/5`, `ROT-UPD-004`). **`U3` Control Plane + Relay + CI — ✅ DONE (`a5c3b25b9c`, `21` ф., `5/5` мутантов, `control-plane 24/24 ×2`, `cloud-relay 21/21 ×2`, `fleet 5/5 ×2`, `tsc=0`):** `0002_fleet_releases.sql`, глобальный TUF-lite `releaseManager.ts` + kill-switch, HTTP-роуты релизов в `cloud-relay`, `web_assets_archive` volume в `docker-compose.prod.yml`/`nginx.conf`, `.github/workflows/release.yml`. Далее **`U4`** (`DenteLauncher` + единый `active_slot.json` + LAN Update Mirror + `.dente-update` + `windows-latest` Authenticode) → **`U5`** (Android signed Ed25519 OTA + RuStore + `Настройки → Обновления` + Fleet Console). *(Хвосты из `U1b+U2`: `workspaceRouteErrorBoundary.tsx:126` слепой `50ms` reload, `AppBootState.tsx:63` прямой `window.location.reload()`, `outboxEnvelope.ts:24` `"2.5.0"` vs `0.1.0`, `scripts/lib/ui-purity-rules.mjs:2927,2932` упоминает удалённый `service-worker.ts`.)*
