# 08R — Единый защищённый ИИ-шлюз на Linux VPS (Sealed AI Gateway): архитектура, модель угроз, Runbook и досье реализации

> **Срез `2026-12-31` (`HEAD = 60bf0c3d8e`, `DocsSync-Wave44` — `B435` `7013baf2e3` ✅, `B436` `7459eb43dd` ✅ + `Audit19`/`21`/`23`):**
> - **✅ `7459eb43dd` (`B436`, `26/26 mut`):** добавлен **`isTransientSealedGateway429`** под контракт `cloud-relay` (`speechGatewayResolver.test.ts 8/8 PASS`), атомарный fingerprint `keyRotationEngine`, `agent.write` на `POST /api/ai/models/network-online`. **✅ `7013baf2e3` (`B435`, `14/14 mut`):** hardening `Audit09` AI security/gateway/manifest + `unwrapApiEnvelope` в `modelManifestClient`.
> - **🔴 Открыто (`B436` Blast-Radius → `B447` + `Audit21`):** `?key=` в URL (`transcriptionEngine.ts:395`, `bidiConnectionManager.ts:605`, `geminiLiveStt.ts:392`, `geminiLiveTranslate.ts:182`), `assemblyAiClient.ts` без `abortSignal`; **`cloud-relay /health?clinicId=` oracle без rate-limit** и `GET /api/control-plane/{checkout,partner}` (`Audit21`). **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit23`):** `cloud-relay` `RES_END` SHA-256, `/edge` fail-closed, `manifestSigner.ts:801-1153`.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B232` ✅ + `B231` ✅; архив `Wave21..23`, `2026-12-27`, `§0`, `§1.1`, `§1.3`, `§4.3–4.4` перенесён 1:1 в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md)):*
> - **✅ `cf5426a173` (`B232`, `8/8 mut`, `4/4 ×2`, `route-factories OK`):** в `outboundCircuitBreaker.ts` добавлены SSOT `createResponseCloseAbortScope` и `attachResponseStreamAbortGuard` (`reply.raw` `"close"`+`"finish"` против бага Node.js `v24.13.0` на keep-alive `POST`, где `request.raw` шлёт `"close"` при `writableEnded === false`); переведены `7` `raw.once("close")` хендлеров и `5` AI/imaging `AbortSignal.timeout` файлов на `combineAbortSignals`.
> - **✅ `423a799c02` (`B231`, `9/9 mut`, `6/6 ×2`):** `apps/web/src` прод `AbortSignal.timeout` вне `combinedAbortSignal.ts` → **`0/0`**.
> - **🟡 Открыто:** `defaultAudioModel` (`aiGateway.ts:1018-1020,1093 → manifestSigner.ts:605`, fail-closed вместо `""`); `agentChatRoutes.ts:989` (`request.raw.on("close")` без снятия слушателя — в работе `B240`), `imagingHelpers.ts:147`, `migrationBundleInteractiveRoutes.ts:373-374`; остаток runtime `AbortSignal.timeout` в `apps/api/src` (`15` прод-файлов на `HEAD` вместе с комментариями/шаблонами, `B240`).
> - **Живой статус реализации:** `relayRouteAllowlist.ts:22` исправлен; созданы `geminiLiveProxy.ts`, `egressProxy.ts`, `usagePersistence.ts`, `sealedGatewayTransport.ts` и `deploy/sealed-vps/{docker-compose.yml,Caddyfile,dente-ai-gateway.service,deploy.sh}`; в `apps/api/Dockerfile` добавлены `ca-certificates`, в `deploy/rf-prod/` — сеть `dente-api-egress-net`, `RU_TRUSTED_CA_BUNDLE_PATH` и TLS-проверки.


> **Статус:** Архитектурный проект и проверенное досье для реализации (Read-Only разведка завершена)
> **Дата:** `2026-12-21` (ветка `main`)
> **Принцип SSOT (`8bf`):** Расширение существующего `@dental/cloud-relay` (`apps/cloud-relay/`), без создания дублирующего сервиса-клона.
> **Связанные документы:** [`05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md), [`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md), [`AI_ASSISTANT_RULES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)

---

## 0–1. Резюме и карта кода (архив `2026-12-21`)

> 📦 Предреализационное резюме (`§0`), таблица аудита каркаса (`§1.1`), карта прямых обходов (`§1.2`) и первичный аудит секретов клиентов (`§1.3`) перенесены **1:1 без потерь** в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md).
> **Инвариант:** единственный дефолтный маршрут для всех ИИ- и голосовых запросов — VPS-шлюз `@dental/cloud-relay` (`1–2 vCPU`, `1–2 ГБ ОЗУ`, Caddy auto-TLS + `deploy/sealed-vps/`); на клиентах (`web`/`electron`/`android`) ноль платформенных ключей, прямые вызовы допустимы только в явном пользовательском BYOK / `ollama`.

---

## 2. Минимальная топология на простом Linux VPS

Kubernetes, Helm и микросервисные кластеры **не требуются**. Вся система работает на обычном Ubuntu 24.04 / Debian 12 VPS (`1–2 vCPU`, `1–2 ГБ ОЗУ`, `20 ГБ NVMe`) с **Caddy** (авто-TLS Let's Encrypt / ZeroSSL) и **одним** контейнером / systemd-процессом `@dental/cloud-relay`.

### 2.1. Два варианта развёртывания

| Вариант | Состав | Когда выбирать | Ориентировочный бюджет |
|---|---|---|---|
| **Вариант А (1 зарубежный VPS)** | 1 VPS (EU: Финляндия / Германия / Нидерланды, `1–2 vCPU`, `1–2 ГБ ОЗУ`). Напрямую ходит к OpenAI / Gemini / Anthropic / Groq и опционально к РФ-провайдерам. | Если с целевых клиник в РФ HTTPS/WSS до домена VPS проходит стабильно и без потерь пакетов. Минимальная задержка и 0 лишних хопов. | `~4–6 € / мес` |
| **Вариант Б (рекомендуемый для РФ без VPN)** | **RU Ingress VPS** (`1 vCPU`, `1 ГБ ОЗУ`, Selectel / Yandex Cloud, СПб или Москва) с Caddy + `@dental/cloud-relay` → **зашифрованный WireGuard-туннель** (либо outbound SOCKS5/HTTP CONNECT прокси с auth) → лёгкий **EU/US Egress узел** (`1 vCPU`, `512–1024 МБ ОЗУ`). Трафик `/rf-gateway/v1/*` выходит **напрямую из РФ** к Yandex / GigaChat / SaluteSpeech (не покидает РФ!). | Надёжная работа у **всех** клиник РФ без VPN, устойчивость к ТСПУ/блокировкам зарубежных API, физическая локализация РФ-трафика в РФ (`152-ФЗ`). | `~350–600 ₽` (RU) + `~3–5 €` (EU egress) / мес |

> Альтернатива внутри Варианта Б без второго приложения: на EU-узле поднимается только штатный WireGuard (`wg0`) или минимальный authenticated SOCKS5 (`microsocks`/`dante`/`3proxy` поверх WG). Вся логика, ключи, лимиты, биллинг и авто-TLS остаются **в одном** процессе `@dental/cloud-relay`.

### 2.2. Диаграмма топологии (Вариант Б — рекомендуемый)

```mermaid
flowchart LR
    subgraph Client["Клиенты клиники (0 платформенных ключей!)"]
        WEB["Web SPA / PWA"]
        EXE["Electron .exe + local API"]
        APK["Android APK"]
    end

    subgraph RU["RU Ingress VPS (1-2 vCPU, 1-2 ГБ ОЗУ)"]
        CADDY["Caddy auto-TLS\nflush_interval -1\nHTTP/2 + WSS"]
        RELAY["@dental/cloud-relay\n(512-1024 МБ RAM)\nAuth + Revocation + Quotas\nModel Allowlist + Zero-PHI"]
        STORE["SQLite WAL / PG18 control-plane\n(revocations, usage, licenses)"]
        CADDY --> RELAY
        RELAY <--> STORE
    end

    subgraph Egress["EU/US Egress (WireGuard / SOCKS5)"]
        WG["wg0 / SOCKS5 CONNECT"]
    end

    subgraph GlobalAI["Зарубежные API (только через шлюз)"]
        GEM["Google Gemini HTTP + Live BiDi WS"]
        OAI["OpenAI / Groq / Anthropic"]
    end

    subgraph RFAI["Суверенные API РФ (напрямую из РФ)"]
        YA["YandexGPT / SpeechKit"]
        SB["GigaChat / SaluteSpeech"]
    end

    WEB -- "HTTPS / WSS\n(без VPN, короткоживущий токен)" --> CADDY
    EXE -- "HTTPS / WSS\n(Ed25519 + nonce)" --> CADDY
    APK -- "HTTPS / WSS\n(короткоживущий токен)" --> CADDY

    RELAY -- "/ai-gateway/v1/*\n/ai-gateway/gemini/*\n/ws/gemini-live" --> WG
    WG --> GEM
    WG --> OAI
    RELAY -- "/rf-gateway/v1/*\n(прямой выход из РФ)" --> YA
    RELAY -- "/rf-gateway/v1/*\n(прямой выход из РФ)" --> SB
```

### 2.3. Каноническая таблица маршрутов шлюза

| Маршрут | Метод / Протокол | Назначение | Политика 152-ФЗ | Прокси/Выход |
|---|---|---|---|---|
| `/ai-gateway/v1/chat/completions` | `POST` (JSON / SSE) | OpenAI-совместимый чат, tool calls, streaming SSE | `standard` (обезличенный промпт) | Через egress (при `AI_GATEWAY_EGRESS_PROXY_URL`) |
| `/ai-gateway/v1/embeddings` | `POST` (JSON) | Эмбеддинги для клинического RAG | `standard` | Через egress |
| `/ai-gateway/v1/audio/transcriptions` | `POST` (multipart/binary/JSON) | Пакетное STT (Whisper / Gemini Audio) | `standard` | Через egress |
| `/ai-gateway/v1/vision/triage` | `POST` (JSON) | Анализ фотопротокола, ОПТГ, КЛКТ, цефалометрии | `standard` | Через egress |
| `/ai-gateway/gemini/v1beta/models/:modelAction` | `POST` (JSON / SSE) | Нативный Gemini REST (`:generateContent`, `:streamGenerateContent`) — строго allowlist моделей и действий | `standard` | Через egress |
| `/ws/gemini-live` | `WSS` (WebSocket BiDi) | Потоковый мост к Google Gemini Live BiDi (STT + Live Translate). API-ключ подставляется **только на стороне VPS-шлюза**! | `standard` | Через egress (`ws` Agent SOCKS5/HTTP CONNECT) |
| `/rf-gateway/v1/chat/completions` | `POST` (JSON / SSE) | YandexGPT / GigaChat (единый нормализованный интерфейс) | **`rf_only` compliant** | **Строго напрямую из РФ** (минуя foreign egress!) |
| `/rf-gateway/v1/audio/transcriptions` | `POST` (multipart/binary) | Yandex SpeechKit / Sber SaluteSpeech | **`rf_only` compliant** | **Строго напрямую из РФ** |
| `/rf-gateway/v1/vision/triage` | `POST` (JSON) | GigaChat-2-Max / Vision РФ | **`rf_only` compliant** | **Строго напрямую из РФ** |
| `/v1/manifest` (алиасы: `/manifests/model-manifest-v2.json`, `/ai-gateway/v1/manifest.v2.json`) | `GET` (ETag `304`) | Подписанный Ed25519 `ModelManifestV2` с живым статусом моделей, `manifestSeq`, `serverNowIso` | Публичный подписанный | Локально из RAM |
| `/v1/usage` | `GET` | Текущий расход, остаток дневной/месячной квоты, RPM/TPM для своей клиники (`orgId`/`licenseId` из токена) | Авторизованный Zero-PHI | Локально из стора |
| `/health` | `GET` | Liveness probe (`200 OK`, версия, uptime, без секретов) | Публичный | Локально |
| `/ready` | `GET` | Readiness probe (проверка ключей, манифеста, стора отзывов и опционального egress TCP-чека) | Публичный (или internal) | Локально |

> Старые алиасы `/ai-gateway/chat/completions`, `/ai-gateway/audio/transcriptions`, `/ai-gateway/vision/triage` сохраняются для обратной совместимости (как тонкий редирект/алиас на `/ai-gateway/v1/*` в том же обработчике).

---

## 3. Модель угроз и защита от кражи ключей и абьюза

### 3.1. Почему на клиенте ноль провайдерских ключей (даже зашифрованных)

Любой ключ внутри Electron `.exe`, `app.asar`, Android APK или веб-бандла — даже скрытый или зашифрованный симметричным ключом — расшифровывается в оперативной памяти клиентского процесса во время HTTP/WS-запроса и тривиально извлекается через DevTools, mitmproxy, `frida` или дамп памяти. Поэтому:
- Клиент (`apps/web`, `electron`, `android`) **никогда** не получает и не хранит `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY`, `YANDEX_API_KEY`, `GIGACHAT_API_KEY`, `SALUTESPEECH_API_KEY`.
- Единственный секрет на стороне клиента — либо **короткоживущий подписанный токен сессии/устройства** (`TTL <= 24 ч`), либо **персональный Ed25519-ключ конкретного рабочего места/клиники**, который можно мгновенно отозвать без перевыпуска ключей провайдеров.

### 3.2. Аутентификация, привязка устройства и отзыв

Поддерживаются два взаимосовместимых режима входа на VPS-шлюзе:
1. **Сервер клиники / Electron main (`server-to-gateway`, Ed25519 + Anti-Replay):**
   - Заголовки: `X-Dente-License-Id`, `X-Dente-Org-Id`, `X-Dente-Device-Id`, `X-Dente-Timestamp`, `X-Dente-Nonce`, `X-Dente-Signature`.
   - Проверка подписи над `METHOD\nPATH\nTIMESTAMP\nNONCE\nDEVICE_ID\nSHA256(BODY)`.
   - Окно рассинхронизации часов `±300 с` (MINE-24): при `401 CLOCK_SKEW_EXCEEDED` клиент читает `X-Dente-Server-Time` / `serverNowIso`, калибрует offset и делает ровно 1 повтор со свежим `nonce`.
   - Для WebSocket `/ws/gemini-live`: **запрещены токены/ключи в URL query string** (утекают в access-логи!). Передача идёт либо в заголовках `Upgrade`-запроса (для Node/`ws` клиентов), либо первым JSON-фреймом `auth` с таймаутом `5 с` (для браузерных WebSocket, не поддерживающих кастомные заголовки).
2. **Короткоживущий подписанный токен сессии (`Authorization: Bearer DGT1.<payloadB64>.<sigB64>`):**
   - Выпускается Control Plane / сервером клиники (подпись Ed25519), содержит `{ sub, orgId, licenseId, deviceId, planTier, residency, iat, exp, jti }`, `exp - iat <= 24 ч` (рекомендуемо `1–4 ч`).
   - Проверяется **100% без обращения к внешним сервисам** по публичному ключу `KeyRing` (поддержка `kid` для ротации ключей).
3. **Список отзыва (`revocation list`):**
   - Хранение отозванных `licenseId`, `deviceId` и `jti` в персистентном сторе (SQLite WAL на автономном VPS или `dente_control_plane` PG18) + быстрый кэш в RAM (`BoundedTtlMap` с мгновенным сбросом через admin API `POST /internal/revocations`).
   - При перезапуске VPS список отзыва, зарегистрированные лицензии и накопленный расход за месяц/сутки **не сбрасываются**.

### 3.3. Защита от перепродажи, абьюза, SSRF и утечек

| Угроза | Защита на VPS-шлюзе |
|---|---|
| **Перепродажа / слив токена** | Двухуровневый лимит `RPM / TPM`: на `orgId`/`licenseId` **и** на `deviceId`. Плюс жёсткий дневной потолок (`dailyCapMicroUsd`) и месячный бюджет (`monthlyTokenBudget` / `maxCostKopecks`). Превышение → `429` с заголовком `Retry-After` и честным кодом `LICENSE_QUOTA_EXCEEDED` / `RATE_LIMIT_EXCEEDED`. |
| **SSRF / произвольный прокси** | **Полный отказ** от клиентских `baseUrl` / `endpointUrl` / произвольных путей. Клиент передаёт только `model` и `provider` (опционально). Сервер проверяет: (1) `model` входит в **строгий allowlist** активного манифеста (`403 MODEL_NOT_ALLOWED`); (2) действие для `/ai-gateway/gemini/*` — строго `generateContent` или `streamGenerateContent` (regex `^[a-zA-Z0-9._:-]+$`); (3) URL апстрима формируется **только** из серверного словаря `DEFAULT_PROVIDER_ENDPOINTS` / доверенного env-конфига; (4) `rf_only` проверяется по `new URL(endpointUrl).hostname` (а не подстрочным regex!). |
| **Атака на RAM (OOM) / Slowloris** | Жёсткие потолки: JSON chat/embeddings `<= 2 МБ`, Vision `<= 10 МБ`, Audio upload `<= 25 МБ`, макс. число одновременных WS-сессий (`per-org: 4`, `global: 200`), макс. длительность одной WS-сессии (`30 мин`), макс. размер WS-фрейма (`256 КБ`), read/header timeouts (`15 с`), upstream timeout (`45 с` chat / `120 с` batch audio). |
| **Replay-атака** | Обязательный уникальный `X-Dente-Nonce` (кеш `BoundedTtlMap` с TTL `600 с` > `2 * maxClockSkewSec` и лимитом `100_000` записей; при `jti` — привязка к `exp`). |
| **Логирование ПДн / секретов** | Строгий запрет логировать тело запроса/ответа, сырое аудио, промпты, `Authorization`, `X-Dente-Signature`, query string WS и ключи провайдеров. В лог попадают только `{ licenseId, orgId, deviceId, route, provider, modelId, statusCode, stream, promptTokens, completionTokens, audioSeconds, costMicroUsd, latencyMs }`. |
| **Списание квоты за ошибки** | **Не списывать** стоимость/токены за ответы апстрима `4xx/5xx` и отменённые до первого чанка запросы. Учёт `costMicroUsd` идёт атомарно только после успешного ответа или реально переданных SSE-чанков. |
| **Тихая подмена модели при 429/5xx** | При `429`, `402`, `502`, `503`, `504` или падении egress-прокси шлюз возвращает **честный HTTP/WS-статус** (`Retry-After`, `code`, `retryable: true`, `provider`), **никогда** молча не подменяя модель. Переход на резервную модель или BYOK выполняется только явно на уровне оркестратора (с видимым уведомлением врачу) либо если клиника явно разрешила fallback/BYOK. |

---

## 4. Структура сервера и бюджет ресурсов (`512–1024 МБ` на 1 vCPU VPS)

### 4.1. Выбор единого SSOT

**Решение:** **расширять `apps/cloud-relay/`** (не создавать параллельный `deploy/sealed-gateway/`).
Причины:
- `apps/cloud-relay` уже содержит рабочий `Dockerfile`, `AiGatewayRouter`, `LicenseAuthGuard`, `ManifestSignerService`, `rfPolicyRouter`, `ed25519Auth`, `BoundedTtlMap`, логирование и интеграционные тесты (`sealedAiGatewayW04.test.ts`, `relayAllowlistSsotAndFailClosed.test.ts`).
- Вынос только конфигов развёртывания (Docker Compose / Caddyfile / `.env.example` / `systemd` unit) в `deploy/sealed-vps/` сохраняет 1 кодовую базу и 0 дублирования логики аутентификации и квот.

### 4.2. Минимальное дерево файлов (расширение `apps/cloud-relay` + тонкий деплой-пакет)

```text
apps/cloud-relay/src/
  main.ts                          # Точка входа (graceful shutdown)
  server.ts                        # HTTP + WS upgrade (/edge и /ws/gemini-live)
  relayRouteAllowlist.ts           # Фикс опечатки = [] = [
  routes/
    aiGateway.ts                   # /ai-gateway/v1/*, /ai-gateway/gemini/*, /rf-gateway/v1/*, /v1/manifest, /v1/usage
    geminiLiveProxy.ts             # [NEW] WSS BiDi proxy /ws/gemini-live с backpressure и auth-фреймом
  services/
    licenseAuthGuard.ts            # + deviceId, short-lived DGT1 tokens, revocation list
    manifestSigner.ts              # Фикс baseUrl (/ai-gateway/v1, /rf-gateway/v1) + реальные sha256
    rfPolicyRouter.ts              # + anthropic, model allowlist, hostname check, native path builders
    egressProxy.ts                 # [NEW] Переиспользование SOCKS5/HTTP CONNECT логики для fetch + ws
    usagePersistence.ts            # [NEW] Персистентный стор (PG18 или SQLite WAL для автономного VPS)

deploy/sealed-vps/
  docker-compose.yml               # 1 контейнер cloud-relay + 1 контейнер caddy (общий лимит <= 1 ГБ RAM)
  Caddyfile                        # Auto-TLS, flush_interval -1, WS, security headers, без логов Authorization
  .env.example                     # Все обязательные ключи и лимиты (без значений по умолчанию для секретов!)
  dente-ai-gateway.service         # Альтернатива без Docker (systemd + Hardening)
  deploy.sh                        # Preflight, pull/build, rolling restart, /health + /ready проверка
```

### 4.3–4.4. Конфиги развёртывания (`deploy/sealed-vps/`) и бюджет ОЗУ

> 📦 Полные эталонные листинги `docker-compose.yml` и `Caddyfile` перенесены **1:1 без потерь** в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md). Боевые файлы лежат в [`deploy/sealed-vps/docker-compose.yml`](../../../deploy/sealed-vps/docker-compose.yml) (`caddy:2.9-alpine` `128m` + `cloud-relay:4050` `768m` / `--max-old-space-size=512`, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, том `gateway_state:/var/lib/dente-gateway`) и [`deploy/sealed-vps/Caddyfile`](../../../deploy/sealed-vps/Caddyfile) (ACME/ZeroSSL, HSTS, `flush_interval -1` на `/ai-gateway/*`, `/rf-gateway/*`, `/ws/gemini-live`, таймауты `180s`/`120s`, сжатие `/v1/manifest`, `404` по умолчанию).
> **Расчёт ОЗУ (укладывается в `1 ГБ` VPS):** ОС + WireGuard `~150–200 МБ`, `caddy` `~35–60 МБ`, `cloud-relay` `~90–220 МБ` → итого в бою **`~300–480 МБ`**, пик не выше `900 МБ`. Запуск и проверка: `docker compose -f deploy/sealed-vps/docker-compose.yml up -d --wait && curl -fsS https://$GATEWAY_DOMAIN/health && curl -fsS https://$GATEWAY_DOMAIN/ready`.

### 4.5. Эталонный `.env.example` (все секреты без дефолтов)

```env
GATEWAY_DOMAIN=relay.dentecrm.ru
ACME_EMAIL=ops@dentecrm.ru

# Auth & Signing (обязательно сгенерировать через crypto.randomBytes / ed25519)
CLOUD_RELAY_TOKEN=
CLOUD_RELAY_TRUSTED_PROXY_CIDRS=127.0.0.1/32,172.16.0.0/12,10.0.0.0/8
DENTE_CONTROL_PLANE_ADMIN_SECRET=
RELAY_MANIFEST_ED25519_PRIVATE_KEY=
RELAY_MANIFEST_ED25519_PUBLIC_KEY=
GATEWAY_SESSION_TOKEN_PUBLIC_KEYS_JSON={}
CLOUD_RELAY_CLINIC_PUBLIC_KEYS_JSON={}

# Provider Keys (живут ТОЛЬКО на VPS-шлюзе, 0 на клиенте!)
GEMINI_API_KEY=
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
GROQ_API_KEY=
YANDEX_API_KEY=
YANDEX_FOLDER_ID=
GIGACHAT_API_KEY=
SALUTESPEECH_API_KEY=

# Egress Proxy (Вариант Б: выход зарубежного трафика через WG/SOCKS5; /rf-gateway/* его игнорирует!)
AI_GATEWAY_EGRESS_PROXY_URL=
# Пример: socks5://user:pass@10.8.0.2:1080  или  http://user:pass@10.8.0.2:3128

# Limits & Spend Fuses
GLOBAL_DAILY_SPEND_CAP_MICRO_USD=500000000
AI_GATEWAY_MAX_CONCURRENT_WS=200
AI_GATEWAY_MAX_WS_PER_ORG=4
AI_GATEWAY_WS_MAX_DURATION_MS=1800000
AI_GATEWAY_ALLOWED_MODELS_JSON=

# Optional Control Plane DB (если без отдельной PG18 — SQLite WAL в /var/lib/dente-gateway)
CONTROL_PLANE_DATABASE_URL=
```

### 4.6. Потоковая передача без буферизации в RAM

- **SSE (`/ai-gateway/v1/chat/completions`, `/rf-gateway/v1/chat/completions`, `:streamGenerateContent`):**
  - Читать чанки через `upstreamRes.body.getReader()`.
  - Писать в `res` строго с **backpressure**:
    ```ts
    if (!res.write(value)) {
      await once(res, "drain", { signal: upstreamAbortController.signal });
    }
    ```
  - Парсинг usage в SSE выполнять через строковый буфер по границам `\n` (чтобы JSON, разорванный между TCP-чанками, не терял `usage`).
  - Немедленный `upstreamAbortController.abort()` при `res.on("close")` (если `!res.writableEnded`).
- **Non-streaming ответы и бинарные аудио-аплоады:**
  - Заменить `await upstreamRes.arrayBuffer()` на `Readable.fromWeb(upstreamRes.body).pipe(res)` для крупных ответов; для JSON usage перехватывать только если `content-length <= 512 КБ`.
  - Для `/audio/transcriptions` стримить `req` в `upstream` либо жёстко ограничивать параллелизм (`maxConcurrentAudioUploads = 8`), чтобы `8 × 25 МБ = 200 МБ` никогда не выбили контейнер по OOM.
- **WebSocket BiDi (`/ws/gemini-live`):**
  - Пробрасывать текстовые и бинарные фреймы в обе стороны без накопления полных аудиосессий.
  - Контроль `ws.bufferedAmount > 256 * 1024`: временный `sourceWs.pause()` до `drain`/снижения буфера.
  - Обрыв любой стороны немедленно закрывает вторую с корректным кодом и освобождает слот в `activeWsByOrg`.
  - Подстановка `?key=${encodeURIComponent(geminiKey)}` выполняется **только** при открытии исходящего сокета с VPS к `generativelanguage.googleapis.com`; наружу ключ никогда не отражается (даже в текстах ошибок/заголовков/close reason).

### 4.7. Альтернатива без Docker (`systemd` unit) и скрипт проверки

- **Файл `deploy/sealed-vps/dente-ai-gateway.service`:** запуск `node --max-old-space-size=512 /opt/dente/apps/cloud-relay/dist/main.js` от непривилегированного пользователя `dente` с `EnvironmentFile=/etc/dente/gateway.env`, `NoNewPrivileges=true`, `ProtectSystem=strict`, `ReadWritePaths=/var/lib/dente-gateway`, `PrivateTmp=true`, `MemoryMax=768M`, `Restart=always`, `RestartSec=3`.
- **`deploy/sealed-vps/deploy.sh`:** (1) проверка наличия обязательных переменных (без пустых ключей), (2) сборка образа/dist, (3) перезапуск с `docker compose up -d --wait`, (4) smoke-проверка `curl -fsS https://$GATEWAY_DOMAIN/health` и `/ready` + проверка `chronyc tracking` (против рассинхрона часов `MINE-24`).

---

## 5. Предреализационное досье Батчей 1–5 (архив)

> 📦 Подробный перечень задач Батчей 1–5 (строки `461–518`; ключевые модули и `deploy/sealed-vps/` уже в репозитории) перенесён 1:1 в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md).

## 6. План негативных, граничных и Red-Team тестов

Все тесты обязаны проверять **реальный SUT** (без `source-grep` / фантомных моков) и проходить с `Exit 0`:

1. **SSRF и allowlist моделей:** запрос с `model: "unapproved-model"`, попыткой path traversal (`../../admin`), подменой `baseUrl` в теле JSON, или `endpointUrl` на `169.254.169.254` / `127.0.0.1` → жёсткий `403`, **0 исходящих соединений**.
2. **Кража, истечение и отзыв токена:**
   - Просроченный `DGT1` токен → `401`.
   - Валидный по подписи, но отозванный `licenseId`/`deviceId`/`jti` (в т.ч. **после рестарта** процесса!) → `401/403`.
   - Повторный `X-Dente-Nonce` в окне 600 с → `401 NONCE_REPLAYED`.
   - Токен/ключ в URL query string на `/ws/gemini-live?key=...` → немедленный отказ `401`.
3. **Калибровка часов (MINE-24):** сдвиг часов клиента на `+10 мин` → первый запрос `401 CLOCK_SKEW_EXCEEDED` с `X-Dente-Server-Time`, прозрачный пересчёт и успех со второй попытки с новым nonce.
4. **Квоты, RPM/TPM и честный биллинг:**
   - Превышение per-device или per-org RPM → `429` с `Retry-After`.
   - Превышение дневной/месячной квоты → `429 LICENSE_QUOTA_EXCEEDED` (в т.ч. проверка, что **2 конкурентных** запроса не пробивают лимит).
   - Ответ апстрима `429` / `500` / `503` → **0 списания** токенов/стоимости в леджере и **отсутствие тихой подмены модели**.
5. **152-ФЗ `rf_only` жёсткая изоляция:**
   - Попытка отправить `gemini-*` / `claude-*` / `gpt-*` с лицензией `rf_only` или на `/rf-gateway/v1/*` → `403 RF_ONLY_POLICY_VIOLATION`, **0 байт** на зарубежный egress-прокси.
   - Запрос на `/rf-gateway/v1/*` при заданном `AI_GATEWAY_EGRESS_PROXY_URL` → проверка, что egress-агент **не вызывается**.
6. **Стриминг, backpressure и обрывы:**
   - Обрыв клиента посреди SSE-стрима → немедленный `abort` апстрим-запроса (не висит 45 с!).
   - Медленный клиент на SSE/WS → срабатывает `drain`/`bufferedAmount` backpressure без роста RSS.
   - Обрыв JSON-чанка `usage` ровно посередине → корректный парсинг без потери биллинга.
   - Превышение `2 МБ` (chat) / `25 МБ` (audio) / `4` одновременных WS на организацию → `413` / `429` / close `1008`.
7. **Падение egress-прокси:** при недоступном `AI_GATEWAY_EGRESS_PROXY_URL` → честный `502 UPSTREAM_ERROR` (`retryable: true`) без утечки прокси-пароля в лог или тело ответа.
8. **Утечка ключей в клиентские сборки:** автоматический скан `apps/web/dist/**`, `electron/**` (`app.asar` при сборке) и логов шлюза на отсутствие паттернов `AIza`, `sk-proj-`, `sk-ant-`, `sk-mod-`, `clop_vk_`, `gsk_`, `Authorization`, `x-goog-api-key`.

---

## 7. Проверенные боевые апстримы (`2026-12-26`): dl.new, Modular Cloud, Cloptima, Google AI Studio / Vertex Express & Keenable MCP

> **ПРАВИЛО БЕЗОПАСНОСТИ (0 секретов в Git):** реальные API-ключи (`sk-mod-o-*`, `clop_vk_*`, `dl_sk_*`, `keen_*`, `AQ.*`, `AIza*`, `gsk_*`, `tvly-*`) хранятся **исключительно** в серверном `.env` / gitignored `local-secrets/ai.env` / секрет-менеджере VPS-шлюза (`apps/cloud-relay/`) и **НИКОГДА** не попадают в репозиторий, клиентский код или логи (`maskKeysInText`, `sanitizeProviderErrorMessage` и `sanitizeString` маскируют все перечисленные форматы ДО обрезки текста).
> **Полный реестр провайдеров, матрица каскадов, перенос `llm_stack_export_20261226` и архитектура TTS-голоса ассистента:** [`08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md`](./08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md).

### 7.0. dl.new — высококвотный KV-cache контур (`DeepSeek V4.1 Flash 1214`, 10M токенов/нед на ключ)

- **Base URL:** OpenAI-совместимый `https://api.dl.new/v1` (также доступен Anthropic-формат `https://api.dl.new/anthropic`)
- **Аутентификация:** `Authorization: Bearer <DL_NEW_API_KEY>` (формат `dl_sk_<id>_<hash>_<sig>`, пул `DL_NEW_API_KEYS` — `2` ключа, сброс недельной квоты каждый Пн `00:00 UTC`)
- **Основная модель:** `deepseek/deepseek-v4.1-flash-1214` / `deepseek-v4.1-flash-1214`
- **Критическое требование:** `10M` бесплатных токенов/неделю на ключ достигаются при **`>= 95.5%` KV-cache hit**, поэтому обязательны побайтово замороженный префикс (`compactStaticPrefix` + Frozen Core `tools[]`) и **липкая привязка ключа к `sessionId` (sticky hash)**; при `429`/`402`/`5xx` — автоматический failover на второй ключ `dl.new`, затем на 13-ключевой пул **Modular Cloud**. В режиме `rf_only` (`152-ФЗ`) физически заблокирован (`403 RF_ONLY_POLICY_VIOLATION`).

### 7.1. Modular Cloud — основной резервный/масштабируемый контур агентного харнесса (`DeepSeek V4.1 Flash 1214`)

Проверено живым запросом (`2026-12-24`):
- **Base URL:** `https://api.modular.com/v1` (OpenAI-совместимый протокол)
- **Эндпоинты:**
  - `GET https://api.modular.com/v1/models` (`$0.00`, проверка здоровья пула ключей)
  - `POST https://api.modular.com/v1/chat/completions` (JSON + SSE + OpenAI `tools` / `tool_choice`)
- **Аутентификация:** `Authorization: Bearer <MODULAR_API_KEY>` (формат `sk-mod-o-<org>-<hex>`)
- **Живой каталог моделей (8 моделей, проверено на всех 13 ключах пула `200 OK`):**
  1. **`deepseek/deepseek-v4.1-flash-1214`** — **основная модель агентного харнесса DENTE** (в ответе возвращает `model: "deepseek-ai/DeepSeek-V4.1-Flash-1214"`, живая проба `tool_calls`: `HTTP 200`, `1891 ms`, корректный JSON-вызов `patient_search`, авто-кэширование `prompt_tokens_details.cached_tokens`, `completion_tokens_details.reasoning_tokens` и `message.reasoning_content`!).
  2. `deepseek/deepseek-v4.1-flash-1017` — резервная ревизия DeepSeek Flash.
  3. `qwen/qwen3.8-27b` — быстрый резерв / дешёвый суммаризатор для Tier-2 компакции.
  4. `zai-org/glm-5.3` и `zai-org/glm-5.3-flash` — резервный агентный/быстрый пул.
  5. `MiniMaxAI/MiniMax-M3.1-Flash` — ультрабыстрый (`~496 ms`), также поддерживает `cached_tokens` и `reasoning_tokens`.
  6. `google/gemma-4-31b-it` — открытый универсальный резерв.
  7. `black-forest-labs/FLUX.2-klein-4B` — генерация изображений (не для чат-харнесса).
- **Стратегия мульти-ключевого пула (`MODULAR_API_KEYS`, алиас `MODULAR_CLOUD_API_KEYS`):**
  - В проде загружаем весь пул через `MODULAR_API_KEYS=<key1>,...,<keyN>` (`13 × $10 = $130` стартовый бюджет) в `KeyPoolManager`.
  - **ВАЖНО ДЛЯ KV-CACHE (НЕ крутить round-robin внутри одной сессии!):** привязывать `sessionId` к **липкому ключу (sticky hash `hash(sessionId) % healthyKeys.length`)**, переключая на следующий ключ **только** при `429` / `402` (исчерпан `$10` баланс) / `5xx`! Хаотичный round-robin между 13 аккаунтами разрушает per-org KV-кэш на стороне Modular!
  - При получении `402` / `insufficient_quota` ключ отправляется в длительный cooldown (`24 ч`) + алерт администратору шлюза о расходе `$10` бакета; `429` → короткий экспоненциальный cooldown (`15–60 с`).
  - Обязательно снимать `reasoning_content` с завершённых прошлых ходов (до последнего `user`), чтобы не раздувать контекст лишними 2k–8k токенами рассуждений.

### 7.2. Cloptima AI Gateway — мультимодальный, Vision и Voice STT контур (Gemini 3.5 / 3.8 / 4)

Проверено живым запросом (`2026-12-24`):
- **Base URL:** `https://api.cloptima.ai/v1/ai` (OpenAI-совместимый шлюз с жёстким бюджетным контуром)
- **Эндпоинты:**
  - `GET https://api.cloptima.ai/v1/ai/models` (`$0.00`, показывает точный allowlist конкретного виртуального ключа!)
  - `POST https://api.cloptima.ai/v1/ai/chat/completions` (`10–55 ms` overhead шлюза, заголовки `x-cloptima-budget-mode: hard`, `x-cloptima-upstream-ttfb-ms`, `prompt_tokens_details.cached_tokens`, `cache_write_tokens`)
- **Аутентификация:** `Authorization: Bearer <CLOPTIMA_AI_TOKEN>` (формат `clop_vk_<token>`, пул `CLOPTIMA_API_KEYS` / алиас `CLOPTIMA_AI_TOKENS`, рекомендуемый `User-Agent: dente-crm/1.0`)
- **Два класса виртуальных ключей в пуле (`CLOPTIMA_API_KEYS`):**
  - **Лёгкий пул:** `vertex_ai/gemini-3.5-flash-lite`, `gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-3.8-flash` — быстрая диктовка/полировка, дешёвый Tier-2 суммаризатор, chairside-подсказки (`$20` bonus).
  - **Полный пул (16 моделей):**
    - Флагманы и рассуждения / сложный Vision (КЛКТ / ОПТГ / ТРГ критик): `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-4-argon`, `gemini-3.1-pro-preview`, `gemini-3.8-flash`, `gemini-3.7-flash`, `gemini-3.6-flash`.
    - **Голос и живой STT:** `gemini-3.5-transcribe`, `gemini-3.5-transcribe-live`.
    - **Изображения и эмбеддинги (RAG):** `gemini-2.5-flash-image`, `gemini-embedding-001`.
- **Маршрутизация ролей по слотам (`ModelManifestV2`):**
  - `chairside_fast` / основной ReAct-агент → **dl.new `deepseek/deepseek-v4.1-flash-1214`** → **Modular `deepseek/deepseek-v4.1-flash-1214`** (резерв: Cloptima `gemini-3.8-flash` / `gemini-3.5-flash`).
  - `clinical_reasoning` / тяжёлый разбор → **Modular `deepseek/deepseek-v4.1-flash-1214`** / **Cloptima `gemini-4-neon` / `gemini-4-hydrogen`**.
  - `clinical_vision` / `flagship_vision_critic` (КЛКТ/ОПТГ/ТРГ/фотопротокол) → **Cloptima `gemini-4-carbon` / `gemini-4-neon` / `gemini-3.8-flash`** → Google AI Studio Flash-Lite/Helium.
  - `stt_cloud_live` / batch STT → **Cloptima `gemini-3.5-transcribe-live` / `gemini-3.5-transcribe`** → Google AI Studio → Groq Whisper.
  - `embeddings` (RAG) → **Cloptima `gemini-embedding-001`**.
  - `subagent_offload` (Tier-2 LLM-компакция) → **Cloptima `vertex_ai/gemini-3.5-flash-lite`** или **Modular `qwen/qwen3.8-27b` / `MiniMaxAI/MiniMax-M3.1-Flash`**.

### 7.3. Google AI Studio / Vertex Express (`AQ.*`, 13 ключей) и Keenable AI-Search MCP (`300 000`/мес)

- **Google AI Studio / Vertex Express (`GOOGLE_API_KEYS`, 13 уникальных ключей формата `AQ.<50 симв.>`):**
  - Обеспечивает бесплатный пул: `1 300 RPD` умных 1M-ctx моделей (`gemini-helium`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3-flash-preview`), `13 000 RPD` Flash-Lite (`3.5`/`3.1`), `374 400 RPD` Gemma 4 (`26b`/`31b`, text-only `<=12K` in), **`5 200 RPM / 260 000 RPD` Google Decisions API** (`gemini-decision-2`/`1`, `0` output tok) и **`520 RPD` Gemini TTS** (`gemini-3.8-flash-tts` и др., строго с изолированным кулдауном).
- **Keenable AI-Search MCP (`KEENABLE_API_KEYS`, 3 уникальных ключа = `300 000` бесплатных AI-поисков/мес):**
  - MCP Streamable HTTP: `https://api.keenable.ai/mcp` (заголовок `X-API-Key: <key>`), REST fallback `/v1/search` + `/v1/fetch` (`mode=pro`), резерв `Tavily` → `DDGS`.
  - Подключается строго за **152-ФЗ Zero-PHI скраббером** (0 ФИО/телефонов/СНИЛС/UUID наружу), SSRF-белым списком и обязательной `tainted_labels` маркировкой результатов (подробнее — [`08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md §4`](./08S_LLM_STACK_PROVIDERS_ROUTING_AND_VOICE_INTEGRATION.md)).

### 7.4. Переменные окружения VPS-шлюза (шаблон без секретов — полный эталон в `local-secrets/ai.env.example`)

```env
# dl.new (2-key pool, 10M free tok/week per key @ 95.5% KV-cache hit; sticky per sessionId)
DL_NEW_BASE_URL=https://api.dl.new/v1
DL_NEW_API_KEYS=<DL_NEW_KEY_1>,<DL_NEW_KEY_2>
DL_NEW_PRIMARY_MODEL=deepseek/deepseek-v4.1-flash-1214

# Modular Cloud (13-key pool, sticky per sessionId for KV-cache hit rate; alias: MODULAR_CLOUD_API_KEYS)
MODULAR_BASE_URL=https://api.modular.com/v1
MODULAR_API_KEYS=<MODULAR_KEY_1>,<MODULAR_KEY_2>
MODULAR_PRIMARY_MODEL=deepseek/deepseek-v4.1-flash-1214

# Cloptima AI Gateway (Gemini 3.5/3.8/4 + Transcribe + Embeddings; alias: CLOPTIMA_AI_TOKENS)
CLOPTIMA_BASE_URL=https://api.cloptima.ai/v1/ai
CLOPTIMA_API_KEYS=<CLOPTIMA_KEY_1>,<CLOPTIMA_KEY_2>

# Google AI Studio / Vertex Express (13 keys AQ.* format) + Groq (7) + AgentRouter (2)
GOOGLE_API_KEYS=<GOOGLE_KEY_1>,<GOOGLE_KEY_2>
GROQ_API_KEYS=<GROQ_KEY_1>,<GROQ_KEY_2>
AGENTROUTER_API_KEYS=<AGENTROUTER_KEY_1>,<AGENTROUTER_KEY_2>

# Keenable AI-Search MCP (3 keys = 300k/month; Zero-PHI barrier required) + Tavily reserve
KEENABLE_MCP_URL=https://api.keenable.ai/mcp
KEENABLE_API_KEYS=<KEENABLE_KEY_1>,<KEENABLE_KEY_2>,<KEENABLE_KEY_3>
TAVILY_API_KEY=<TAVILY_API_KEY>
```
