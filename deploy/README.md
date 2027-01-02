# DENTE Dental CRM — 24/7 Cloud VPS Deployment Pack

Комплект автономного развертывания облачной инфраструктуры для частной стоматологической клиники.

Обеспечивает круглосуточную (24/7) работу онлайн-записи пациентов, Telegram WebApp, личного кабинета пациента (PWA) и портала зуботехнической лаборатории (ЗТЛ), даже если рабочий компьютер в клинике выключен ночью.

---

## 🏗️ Архитектура системы

```
                              [ Интернет / Пациенты / Врачи ]
                                             │
                       ┌─────────────────────┴─────────────────────┐
                       │                   HTTPS                   │
                       ▼                                           ▼
          https://booking.yourdomain.com              https://my.yourdomain.com
          (Онлайн-запись & Telegram WebApp)           (Личный кабинет пациента PWA)
                       │                                           │
                       └─────────────────────┬─────────────────────┘
                                             │
                                             ▼
                               ┌───────────────────────────┐
                               │   Caddy v2 Reverse Proxy  │
                               │  - Автовыпуск Let's Encrypt│
                               │  - HTTP/3 QUIC & HSTS     │
                               │  - Сжатие Zstd / Gzip     │
                               └─────────────┬─────────────┘
                                             │
                    ┌────────────────────────┴────────────────────────┐
                    │                                                 │
                    ▼                                                 ▼
        ┌───────────────────────┐                         ┌───────────────────────┐
        │    booking-server     │                         │      cloud-relay      │
        │ - 24/7 API записи     │                         │ - WebSocket шлюз      │
        │ - PWA бэкенд          │                         │ - ТЛС туннель клиники │
        │ - Очередь броней      │                         │ - WSS /edge           │
        └───────────┬───────────┘                         └───────────┬───────────┘
                    │                                                 │
                    ▼                                                 ▼
        ┌───────────────────────┐                         ┌───────────────────────┐
        │   Redis (Очередь)     │                         │   ПК в клинике        │
        │ Ночные записи при     │                         │ (DENTE CRM Локально)  │
        │ выключенном сервере   │◄─────── Синхронизация ──┤ Включается утром      │
        └───────────────────────┘                         └───────────────────────┘
```

---

## ⚡ Быстрый старт за 3 шага

### Шаг 1. Подготовка сервера (VPS)
Купите любой стандартный VPS (Ubuntu 22.04 или 24.04 LTS).
- **Минимальные требования:** 1 vCPU, 1 GB RAM, 15 GB NVMe SSD.
- Направьте A-записи в DNS вашего домена на IP адрес VPS:
  * `@` -> `IP_ВАШЕГО_VPS`
  * `booking` -> `IP_ВАШЕГО_VPS`
  * `my` -> `IP_ВАШЕГО_VPS`
  * `lab` -> `IP_ВАШЕГО_VPS`
  * `relay` -> `IP_ВАШЕГО_VPS`

### Шаг 2. Копирование и запуск настройки
Подключитесь по SSH к VPS, скопируйте папку `deploy/` и запустите первичную настройку:
```bash
# Перейдите в папку deploy
cd deploy

# Запустите автонастройку (установка Docker, Docker Compose, UFW файрвол)
sudo ./setup-vps.sh
```

### Шаг 3. Конфигурация и запуск
```bash
# 1. Создайте файл конфигурации
cp .env.example .env

# 2. Отредактируйте переменные (укажите ваш домен и почту)
nano .env

# 3. Запустите стек одной командой
./deploy.sh
```

Caddy автоматически выпустит бесплатные SSL-сертификаты Let's Encrypt / ZeroSSL, поднимет HTTP/3 QUIC и запустит сервисы.

---

## 🌐 Доступные виртуальные хосты

После развертывания клиника получает 4 готовых боевых эндпоинта:

1. **`https://booking.yourdomain.com`**
   - Интерактивный онлайн-виджет записи пациентов.
   - Поддерживает мобильные экраны, сайт клиники (встраивание через `<iframe>`) и Telegram WebApp.
   - Если компьютер клиники выключен (ночью) — запись сохраняется в постоянную очередь Redis и подтверждается утром.

2. **`https://my.yourdomain.com`**
   - Личный кабинет пациента (Progressive Web App — PWA).
   - Вход по номеру телефона и SMS OTP.
   - История визитов, интерактивные планы лечения, электронные чеки и заказ справки на налоговый вычет 13% НДФЛ.
   - Поддерживает установку на экран смартфона («Добавить на экран Домой»).

3. **`https://lab.yourdomain.com`**
   - Портал зуботехнической лаборатории (ЗТЛ).
   - Просмотр нарядов врачей-ортопедов, зубных формул и сроков сдачи коронок/протезов.
   - Быстрое изменение статусов («Моделирование», «Фрезеровка», «Готово»).

4. **`wss://relay.yourdomain.com/edge`**
   - Защищенный WebSocket шлюз для связи локального сервера клиники с облаком.
   - Позволяет клинике за NAT работать без «белого» статического IP адреса.

---

## 🔌 Подключение локального сервера клиники

В файле `apps/api/.env` локального сервера клиники укажите:
```ini
CLOUD_RELAY_URL=wss://relay.yourdomain.com/edge
RELAY_SECRET=тот_же_секрет_что_и_в_deploy_env
```
При запуске сервер клиники автоматически установит исходящий туннель к вашему VPS.

---

## 🛠️ Команды управления

```bash
./deploy.sh status    # Проверка статуса контейнеров и портов
./deploy.sh logs      # Просмотр логов всех сервисов в реальном времени
./deploy.sh restart   # Перезапуск всех сервисов
./deploy.sh down      # Остановка всех сервисов
./deploy.sh test      # Тест внутренних эндпоинтов (Healthcheck)
./backup-s3.sh        # Ручной запуск резервного копирования очереди и сертификатов
```

---

## 🔒 Безопасность

- **Файрвол UFW:** Открыты только порты 22 (SSH), 80 (HTTP) и 443 (HTTPS/QUIC). Порты баз данных и внутренних микросервисов изолированы внутри Docker сети.
- **Заголовки безопасности:** Автоматические HSTS (`max-age=31536000`), CSP, `X-Content-Type-Options: nosniff`.
- **Защита от сбоев:** При перезагрузке VPS контейнеры поднимаются автоматически (`restart: always`).

---

## 🇷🇺 Боевой кластер РФ (152-ФЗ): `deploy/rf-prod/`

Файл `deploy/docker-compose.prod.yml` предназначен только для лёгкого VPS (онлайн-запись `booking-server`, туннель `cloud-relay`, `caddy`, `redis`). Полный продакшен-кластер с медицинской БД (`dente-api-1/2`, PG18 с `FORCE RLS`, PgBouncer, Valkey, WAL-G и отдельным Control Plane без ПДн) находится в `deploy/rf-prod/`:

- `deploy/rf-prod/docker-compose.prod.yml` — узел 1 (мед. контур `dente_tenant_med`).
- `deploy/rf-prod/docker-compose.control-plane.yml` — узел 2 (Zero-PHI `dente_control_plane` + `cloud-relay`).
- `deploy/rf-prod/.env.prod.example` — шаблон переменных окружения без реальных секретов.

Ключевые переменные окружения для `dente-api`:

| Переменная | Назначение |
| --- | --- |
| `PG_TENANT_APP_USER` / `PG_TENANT_APP_PASSWORD` | Выделенная runtime-роль PG18 (`NOSUPERUSER NOBYPASSRLS`) для обязательного `FORCE RLS` |
| `DENTE_PROCESS_ROLE` | Роль процесса API: `all`, `api` или `worker` |
| `DENTE_DISABLE_MDNS` | `1` отключает mDNS-обзор в облачных контейнерах |
| `DENTE_DISABLE_LAN_DISCOVERY` | `1` или `true` отключает UDP/mDNS LAN-ответчик |
| `DISABLE_LAN_MESH` | `true` отключает UDP multicast LAN Mesh (`:4101`) |
| `TRUST_PROXY` / `DENTE_TRUST_PROXY` | `TRUST_PROXY=1` (Fastify) и `DENTE_TRUST_PROXY=true` (`whitelabelRoutes`) за доверенным Caddy |
| `DENTE_LICENSE_PUBLIC_KEYS_JSON` | JSON-словарь `{ "<keyId>": "<SPKI PEM>" }` или массив `[{ "keyId": "...", "publicKeyPem": "..." }]` публичных ключей Ed25519 для офлайн-сертификатов лицензий |
| `DENTE_LICENSE_PUBLIC_KEY_PEM` / `DENTE_LICENSE_PUBLIC_KEY_ID` | Одиночный публичный ключ Ed25519 SPKI PEM и его идентификатор (по умолчанию `"default"`, должен совпадать с `DENTE_SAAS_LICENSE_KEY_ID` на узле 2) |
| `DENTE_LOW_SPEC` / `DENTE_BACKUP_MODE` | Профиль 4 ГБ ОЗУ (`0` или `1`) и режим резервного копирования (`off`, `none`, `disabled`, `local`, `s3`, `both`). Для `s3`/`both` без `DENTE_ALLOW_LEGACY_BACKUP_KEY_DERIVATION=1` обязательна 12-словная BIP-39 фраза `DENTE_CLOUD_BACKUP_MNEMONIC` |
| `DENTE_LAN_MESH_SECRET` / `DENTE_SYNC_REPLICATION_SECRET` / `DENTE_MOBILE_COMPANION_SECRET` / `DENTE_PBX_BRIDGE_SECRET` | Выделенные межсервисные секреты (пробрасываются в `dente-api-1`/`dente-api-2` и проверяются `preflight-env-check.mjs` при заполнении) |
| `DENTE_PUBLIC_ORIGIN` / `DENTE_ALLOWED_PUBLIC_ORIGINS` | Канонический HTTPS-origin для QR/SMS/ссылок согласий |
| `DENTE_EMBED_FRAME_ANCESTORS` | Канонический список родительских `https://` origin для `/embed/*` в `deploy/rf-prod/Caddyfile` (по умолчанию `'self'`, wildcard `*` и `https:` запрещены; устаревший `ALLOWED_IFRAME_ORIGINS` удалён) |
| `RU_TRUSTED_CA_BUNDLE_PATH` | Путь к публичному PEM-файлу сертификатов Минцифры РФ (в Compose задано `create_host_path: false`, а `deploy.sh` отказывает при отсутствующем файле или каталоге) |
| `SMS_GATEWAY_PROVIDER` / `SMS_GATEWAY_API_KEY` / `SMS_GATEWAY_LOGIN` / `SMS_GATEWAY_PASSWORD` | Настройка SMS-OTP в `booking-server` (`smsru` или `smsc`). Без провайдера и ключей возвращается `503`; при голом `SMS_GATEWAY_API_KEY` без `SMS_GATEWAY_PROVIDER` — честный `501` |
| `BOOKING_TRUST_PROXY` | Доверенный прокси для `booking-server` (число хопов, например `1` за Caddy, или список CIDR; слепой `true` отклоняется fail-closed) |

Заметки по безопасности `demo.dentecrm.ru` и `docker-compose.telegram-bot.yml`:

- `dente-api-demo` в `deploy/rf-prod/docker-compose.prod.yml` вынесен в опциональный профиль `--profile demo` с изолированной БД `DEMO_DATABASE_URL` (без доступа к `dente-tenant-db-net` / `pg18-tenant`) и `DENTE_BACKUP_MODE=off`. Обратите внимание: `apps/api/src/security/bypass.ts` намеренно блокирует demo-токены при `NODE_ENV=production` даже с `DENTE_DEMO_MODE=1`, поэтому публичный интерактивный демо-стенд требует отдельного изолированного sandbox-хоста или явного архитектурного решения по режиму песочницы.
- `deploy/docker-compose.telegram-bot.yml` запускает `telegram-bot-api` с `DENTE_BACKUP_MODE=off`, `DENTE_PROCESS_ROLE=api`, `TRUST_PROXY=1`, `user: "1000:1000"`, `read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]` и `no-new-privileges:true`.

Перед каждым выкатом запустите профильный preflight и проверку прав runtime-роли БД:

```bash
node deploy/rf-prod/scripts/preflight-env-check.mjs --profile rf_phi --env-file deploy/rf-prod/.env.prod
node deploy/rf-prod/scripts/preflight-env-check.mjs --profile rf_phi --env-file deploy/rf-prod/.env.prod --check-db-role
node deploy/rf-prod/scripts/preflight-env-check.mjs --profile rf_cp --env-file deploy/rf-prod/.env.cp
node deploy/rf-prod/scripts/preflight-env-check.mjs --profile sealed_vps --env-file deploy/sealed-vps/.env
```

Профиль `rf_phi` запрещает наличие `RELAY_MANIFEST_ED25519_PRIVATE_KEY` на узле 1 (медицинский контур ПДн).
