# 08R — Единый защищённый ИИ-шлюз на Linux VPS (Sealed AI Gateway): архитектура, модель угроз, Runbook и досье реализации

> **Срез `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B210` + `B202` ✅ поверх `B192` + `B195`):**
> - **✅ `06829fa3b2` (`B210`, `9/9 mut`, `relay tsc OK`):** единый SSOT `RELAY_RF_CLOUD_PROVIDERS` (`rfPolicyRouter.ts`, `manifestSigner.ts`, `sber → gigachat`), `clearTimeout` + `scrubValidationErrorText` (`modelAdapters.ts`), `removeEventListener` (`agentRouterCore.ts`), fallback `AbortSignal.any` (`outboundCircuitBreaker.ts`). *Хвост:* проверить порядок `fallbackRoutes` в `manifestSigner.ts:912-945`.
> - **✅ `e804716e80` (`B202`, `6/6 mut`):** `resolveSealedAiGatewayRoute` фильтрует `deprecatedModels`/`recordedUnavailable` (`rf_only` text/vision parity, пустая строка вместо `"yandexgpt-lite"`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = d134816f1d`, `DocsSync-Wave21` — `B192` + `B195` ✅):**
> - **✅ `d134816f1d` (`B192`, `8/8 mut`, `relay tsc OK`, `HEAD`):** динамический `resolveSlotDescriptor` в `apps/cloud-relay/src/services/manifestSigner.ts` (`RF_SAFE_SLOT_PROVIDERS` + `FOREIGN_CLOUD_MODEL_RE` по границе слова — фикс ложного `"gpt"` в `"yandexgpt-lite"`), честный `AI_VOICE_PROBE_UNSUPPORTED` в `networkIntegrationTesters.ts` (+ фикс утечки `groq` BYOK в Google). *В работе `B202`:* `apps/api/src/ai/modelManifestV2.ts:1170` (`rf_only`).
> - **✅ `d81bec34c4` (`B195`, `9/9 mut`, `7/7 suites PASS`):** WebTruth Anthropic BYOK (`/v1/messages` + OpenAI-compat `/v1/chat/completions`, `maskKeysInText` + `clearTimeout` в `validateUniversalApiKeyLive`). *Хвосты:* `modelAdapters.ts:855-914`, `anthropic-workspace-id` / нативный `/v1/messages` SSE.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 6b78c07c4b`, сверка `ce76e653cc`):*
> - **✅ `ce76e653cc` (hot-reload allowlist в `apps/cloud-relay`):** добавлен `refreshAllowedModels()` (`apps/cloud-relay/src/routes/aiGateway.ts:574,605,626`) — список разрешённых моделей перечитывается на лету при обновлении `ModelManifestV2` без перезапуска процесса (`smartFallbacksAndGoogle13KeyPool6G.test.ts`).
> - **🟡 Хвост `defaultAudioModel` (`aiGateway.ts:1018-1020,1093` → `manifestSigner.ts:605`):** при отсутствии `stt_live`-маршрута `getDefaultAudioModelId() ?? ""` отдаёт пустую строку `""` (проверить fail-closed ответ с явным кодом ошибки вместо пустого `model`).
>
> **Предыдущий срез `2026-12-27 (20:35)` (`HEAD = d7a5c39509`, ветка `main`):** **`c157e7ac1e`** выровнял `manifestSigner.ts:372` (`stt_live`) **и** `:600` (`stt_cloud_live`) с `DEFAULT_ALLOWED_MODELS` (`smartFallbacksAndGoogle13KeyPool6G.test.ts 11/11 ×2`, `relay tsc = 0`); **`a5c3b25b9c`** добавил `apps/cloud-relay/src/controlPlane/releaseRoutes.ts` (`fleetReleasesRoutesU3.test.ts`, `cloud-relay 21/21 ×2`). *Проверка в работе у `1e8f1c3b`:* `providerKeyPool.ts:62` (`BUDGET_OR_QUOTA_403_RE` на decimal-точку в `$7000.00`). Ранее **`ec8809ae00`** (`25` ф., `8/8` мутантов): `geminiLiveProxy.ts` сверяет `DEFAULT_ALLOWED_MODELS` ДО открытия upstream WS (`1008 MODEL_NOT_ALLOWED`, `0` биллинга до `upstreamOpened`) + снимает listeners на teardown; `providerKeyPool.ts` + `aiGateway.ts` классифицируют `402/403 budget/quota exceeded` в глобальный cooldown (1ч/24ч) и вырезают сырой `litellm`/`OpenrouterException` в `UPSTREAM_BUDGET_EXCEEDED`; `rfPolicyRouter.ts` изолирует `Cloptima k1=3 / k2=16` и контуры `audio`/`tts`/`live`. Закрытое предреализационное досье (`§1.2` и `§5`) — в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md). В живом томе сохранены 100% команд Runbook (`docker-compose`, `Caddyfile`, `.env.example`, `systemd`, `deploy.sh`), модель угроз и боевые апстримы. **Фактический статус в `HEAD`:** `relayRouteAllowlist.ts:22` исправлен; созданы `geminiLiveProxy.ts`, `egressProxy.ts`, `usagePersistence.ts`, `sealedGatewayTransport.ts` и `deploy/sealed-vps/{docker-compose.yml,Caddyfile,dente-ai-gateway.service,deploy.sh}`. Коммитом `9a835380ed` добавлены `ca-certificates` в `apps/api/Dockerfile`, сеть `dente-api-egress-net` + опциональный mount публичного `RU_TRUSTED_CA_BUNDLE_PATH` (CA Минцифры) в `deploy/rf-prod/docker-compose.prod.yml` и TLS-проверки в `deploy/rf-prod/scripts/preflight-env-check.mjs`.


> **Статус:** Архитектурный проект и проверенное досье для реализации (Read-Only разведка завершена)
> **Дата:** `2026-12-21` (ветка `main`)
> **Принцип SSOT (`8bf`):** Расширение существующего `@dental/cloud-relay` (`apps/cloud-relay/`), без создания дублирующего сервиса-клона.
> **Связанные документы:** [`05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md), [`06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md), [`AI_ASSISTANT_RULES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)

---

## 0. Краткое резюме (`ДО → ПОСЛЕ`)

- **Найдено в текущем коде:** В `apps/cloud-relay/` уже заложен рабочий каркас W04 (`AiGatewayRouter`, `LicenseAuthGuard`, `ManifestSignerService`, `AiGatewayCostGuard`, `rfPolicyRouter`), однако **де-факто он не является единственным маршрутом по умолчанию**: большинство путей `apps/api/src/ai/**` и **100% путей `apps/api/src/speech/**`** (включая Gemini Live BiDi WebSocket, Gemini Batch Audio, Whisper cascade, Polish, Vision cascade, Visiograph, Neural Commentary, Pricelist AI parser) продолжают ходить напрямую к провайдерам с сырыми ключами из `keyPool`.
- **Критические дыры, подтверждённые по `[ФАЙЛ:СТРОКА]`:**
  1. `executeSealedAiGatewayRequestWithClockCalibration` ([`modelManifestV2.ts:849`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/modelManifestV2.ts#L849)) имеет **0 боевых вызовов**; даже при `enforceSealedRelay: true` клиент отправляет сырой ключ провайдера (`Authorization: Bearer <provider-key>`), а не подписанные Ed25519-заголовки.
  2. `resolveSealedAiGatewayRoute` ([`modelManifestV2.ts:768-778`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/modelManifestV2.ts#L768-L778)) в режиме `anonymized_cloud` **не подставляет** `manifest.sealedRelayBaseUrl` при пустом `DENTE_AI_GATEWAY_URL`, тихо возвращая `usedSealedRelay: false`.
  3. В `apps/cloud-relay/` отсутствуют WebSocket BiDi-прокси (`/ws/gemini-live`), нативные маршруты `/ai-gateway/gemini/*`, `/ai-gateway/v1/embeddings`, `/rf-gateway/v1/*`, `/v1/usage`, провайдер `anthropic`, allowlist моделей, исходящий egress-прокси (SOCKS5/HTTP CONNECT), backpressure на SSE/WS, персистентность квот/отзывов и корректный дефолт `rfRelayBaseUrl` (конфликт с проверкой `isRfOrLocalUrl`).
  4. В `apps/cloud-relay/src/relayRouteAllowlist.ts:22` найден синтаксический дефект `= [] = [`.
  5. В `apps/cloud-relay/src/services/manifestSigner.ts:125-279` указаны синтетические `sha256` для STT-пакетов.
  6. В `apps/web/src/**` зашитые платформенные ключи (`VITE_*KEY*`, `AIza*`, `sk-proj-*`) **не обнаружены**; в Electron (`electron/src/aiSecretsAndConnectivityBridge.cjs`) хранятся только локально введённые BYOK-ключи под DPAPI (`safeStorage`), но необходимо гарантировать отсутствие платформенных ключей в дистрибутиве и `app.asar`.
- **Целевое состояние (`ПОСЛЕ`):** Единственный дефолтный маршрут для **всех** ИИ- и голосовых запросов (chat/SSE, tool calls, embeddings, vision/CBCT/Ceph, polish, Gemini Batch Audio, Gemini Live BiDi WebSocket) — наш лёгкий Linux VPS-шлюз на базе `@dental/cloud-relay` (`1–2 vCPU`, `1–2 ГБ ОЗУ`, бюджет процесса `512–1024 МБ`, Caddy auto-TLS + Docker Compose или `systemd`, без Kubernetes). Клиенты не хранят ни одного провайдерского ключа (даже зашифрованного). Прямые запросы к провайдерам остаются **исключительно** в режиме явного пользовательского BYOK / ручного fallback.

---

## 1. Фактическая карта текущего кода (`[ФАЙЛ:СТРОКА]`)

### 1.1. Что уже реализовано (здоровое зерно — переиспользовать)

| Узел | Файл | Что уже работает | Выявленные дефекты / пробелы |
|---|---|---|---|
| **HTTP AI Gateway** | [`apps/cloud-relay/src/routes/aiGateway.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/routes/aiGateway.ts#L1-L725) | `GET /manifests/model-manifest-v2.json`, `/ai-gateway/v1/manifest.v2.json`, `POST /ai-gateway/{,v1/}{chat/completions,audio/transcriptions,vision/triage}`, abort upstream при обрыве клиента (`L518-L525`), таймаут `45s` (`L197`), ETag `304` (`L254-L262`), Zero-PHI аудит-логи (`L605-L619`). | `L90-L102`: буферизация до `20 МБ` в RAM на запрос. `L499-L507`: двойной `JSON.parse`. `L575`: `res.write(value)` без `drain` backpressure. `L624`: `await upstreamRes.arrayBuffer()` целиком в RAM. `L595,L642`: списывает квоту даже при `upstreamRes.status >= 400`. `L481-L494`: нет `Retry-After` при `429`. Нет `embeddings`, `gemini/*`, `/ws/gemini-live`, `/rf-gateway/v1/*`, `/v1/usage`, `outbound egress proxy` (`L199-L208`). |
| **Ed25519 Auth & Anti-Replay** | [`apps/cloud-relay/src/services/licenseAuthGuard.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/licenseAuthGuard.ts#L1-L285) | Проверка `X-Dente-License-Id`, `X-Dente-Timestamp` (±300 с), `X-Dente-Nonce` (`BoundedTtlMap` 100k / 10 мин), `X-Dente-Signature` (SHA-256 тела + каноническая строка). | `L124-L128`: реестр лицензий и nonce живут **только в RAM** — нет загрузки/синхронизации с `dente_control_plane`, нет API отзыва (`revocation list`), нет привязки `orgId` + `deviceId`, нет короткоживущих сессионных токенов. |
| **Signed ModelManifestV2** | [`apps/cloud-relay/src/services/manifestSigner.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/manifestSigner.ts#L1-L566) | Генерация/подпись Ed25519, `manifestSeq` против отката, переподпись каждые 5 с (`L448`), 8 STT-пакетов + 8 LLM-маршрутов. | `L400-L403`: `sealedRelayBaseUrl` и `rfRelayBaseUrl` оба по умолчанию указывают на `https://relay.dentecrm.ru/ai-gateway` (без `/v1` и **без `/rf-gateway/v1`** — прямое противоречие `aiPrivacyFirewall.ts:416-419` и `modelManifestV2.ts:77-78`!). `L130,150,170,190,210,230,250,270`: синтетические `sha256` заглушки у STT-пакетов. |
| **152-ФЗ Policy & Cost Guard** | [`apps/cloud-relay/src/services/rfPolicyRouter.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/rfPolicyRouter.ts#L1-L452) | `rf_only` блокирует зарубежные провайдеры (`403 RF_ONLY_POLICY_VIOLATION`), 4 уровня квот (per-request `max_tokens`, RPM/TPM, daily per-license cap, global cap), Zero-PHI billing ledger. | `L10-L16, L197-L204`: **нет `anthropic`**. `L87-L93`: проверка зарубежных хостов по regex-подстроке, а не по `new URL(url).hostname`. `L144-L150`: `claude-*` ошибочно маппится на `gemini`! `L182-L185`: `customBase` слепо доклеивает `/chat/completions` или `/audio/transcriptions` (ломает Yandex/GigaChat/Gemini native). **Нет allowlist моделей** (принимается любая строка до 160 символов). `L255-L272`: счётчики и леджер только в RAM. |
| **Allowlist туннеля** | [`apps/cloud-relay/src/relayRouteAllowlist.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/relayRouteAllowlist.ts#L22) | Единый список разрешённых маршрутов туннеля. | **Синтаксическая ошибка** в `L22`: `export const RELAY_ROUTE_ALLOWLIST: readonly RelayRouteAllowlistEntry[] = [] = [` — требует немедленного исправления. |
| **Relay WS & HTTP Server** | [`apps/cloud-relay/src/server.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/server.ts#L1-L1135) | Порт, graceful shutdown, `trust proxy` через `resolveClientIpWithTrustedProxies`, Ed25519 для `/edge`, Control Plane API. | `L325`: WebSocket upgrade пропускает **только `/edge`** (нет `/ws/gemini-live`!). `L1106-L1135`: `loadCloudRelayServerConfigFromEnv()` **не передаёт** `aiGateway` config (ключи провайдеров, `providerBaseUrls`, `licenses`, приватный ключ манифеста, прокси)! `L1118`: порт по умолчанию `4050`, а в `deploy/rf-prod/Caddyfile:68,100` — `4000`. |
| **Egress Proxy Utilities (в `apps/api`)** | [`apps/api/src/ai/network/networkShield.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/network/networkShield.ts#L1-L554), [`apps/api/src/speech/keys/proxyAndTunnel.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/keys/proxyAndTunnel.ts#L1-L625) | Готовые SOCKS5 / HTTP CONNECT / `undici` `ProxyAgent` и WS-агенты с TLS SNI и маскированием паролей. | Не подключены в `apps/cloud-relay/` (вынести общий модуль или переиспользовать без дублирования велосипедов). |
| **Manifest & Privacy Firewall (в `apps/api`)** | [`apps/api/src/ai/modelManifestV2.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/modelManifestV2.ts#L668-L965), [`apps/api/src/ai/privacy/aiPrivacyFirewall.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/privacy/aiPrivacyFirewall.ts#L311-L504) | `executeSealedAiGatewayRequestWithClockCalibration` (`L849`) с автокалибровкой CMOS clock skew; жёсткая проверка `isRfOrLocalUrl` (`L416-L419`, только `/rf-gateway/*`). | `modelManifestV2.ts:768-778`: отсутствует fallback на `manifest.sealedRelayBaseUrl` в режиме `anonymized_cloud`. `executeSealedAiGatewayRequestWithClockCalibration` никем не вызывается в проде. |
| **Deploy / Caddy** | [`deploy/rf-prod/Caddyfile`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/Caddyfile#L96-L123), [`deploy/rf-prod/docker-compose.control-plane.yml`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/docker-compose.control-plane.yml#L82-L123), [`deploy/docker-compose.prod.yml`](file:///C:/Clinic_MVP/dental-crm/deploy/docker-compose.prod.yml#L47-L84) | `flush_interval -1` на `/ai-gateway/*`, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, изоляция Zero-PHI сети от медБД. | В обоих `docker-compose*.yml` **не проброшены** env-переменные ИИ-шлюза (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY`, `YANDEX_API_KEY`, `GIGACHAT_API_KEY`, `RELAY_MANIFEST_ED25519_PRIVATE_KEY`, `AI_GATEWAY_EGRESS_PROXY_URL`, `GLOBAL_DAILY_SPEND_CAP_MICRO_USD`). В `Caddyfile` нет отдельных блоков `/rf-gateway/*` и `/ws/gemini-live`. В `preflight-env-check.mjs:37-55` нет проверок ключей шлюза. |

### 1.2. Историческая карта прямых обходов (`2026-12-21`)

> 📦 Таблица предреализационной разведки (строки `40–66`) перенесена 1:1 в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md).

### 1.3. Аудит утечек секретов на клиентах (`apps/web`, `electron`)

- **`apps/web/src/**`:** Проверка регулярным выражением `VITE_.*KEY|VITE_.*TOKEN|VITE_.*SECRET|x-goog-api-key|sk-proj-|AIza` подтвердила **0 зашитых платформенных ключей**. Единственные совпадения — UI настроек BYOK ([`CopilotSettingsModelRouting.tsx:16-250`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx#L16-L250)), типы стора ([`copilotStoreTypes.ts:95`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStoreTypes.ts#L95)) и тесты.
- **Замечание по BYOK в вебе:** В [`CopilotSettingsModelRouting.tsx:245`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx#L245) указано «Хранится локально на рабочем месте», при этом [`copilotStore.ts:328`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStore.ts#L328) сливает `byokApiKey` с ответом удалённых настроек (`remoteSettings.byokApiKey`), а [`copilotStoreDefaults.ts:151-161`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStoreDefaults.ts#L151-L161) сохраняет его в объекте настроек. Необходимо исключить попадание `byokApiKey` в `localStorage`/незашифрованный sync и хранить его только в защищённом контуре (DPAPI в Electron или write-only зашифрованный `clinic_secret_vault` на сервере).
- **`electron/**`:** [`aiSecretsAndConnectivityBridge.cjs:19-28, 229-249`](file:///C:/Clinic_MVP/dental-crm/electron/src/aiSecretsAndConnectivityBridge.cjs#L229-L249) и [`managedProcessLifecycle.cjs:267`](file:///C:/Clinic_MVP/dental-crm/electron/src/managedProcessLifecycle.cjs#L267) расшифровывают локально введённые ключи из `ai-sealed-keys.dpapi.bin` и передают в `childEnv` встроенного Fastify API. Это допустимо **только для явного пользовательского BYOK**. Платформенные ключи DENTE **категорически запрещено** упаковывать в `.exe`, `app.asar` или `vault.secrets.bin` — на диске клиента живут только Ed25519-ключи/короткоживущие токены устройства клиники.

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

### 4.3. Эталонный `docker-compose.yml` (1–2 vCPU, 1–2 ГБ ОЗУ)

```yaml
services:
  caddy:
    image: caddy:2.9-alpine
    container_name: dente-gateway-caddy
    restart: unless-stopped
    read_only: true
    cap_drop: [ALL]
    cap_add: [NET_BIND_SERVICE]
    security_opt: [no-new-privileges:true]
    mem_limit: 128m
    cpus: "0.5"
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=32m
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    environment:
      - GATEWAY_DOMAIN=${GATEWAY_DOMAIN:?GATEWAY_DOMAIN is required}
      - ACME_EMAIL=${ACME_EMAIL:?ACME_EMAIL is required}
    depends_on:
      cloud-relay:
        condition: service_healthy
    networks: [gateway-net]

  cloud-relay:
    build:
      context: ../..
      dockerfile: apps/cloud-relay/Dockerfile
    image: ${DENTE_CLOUD_RELAY_IMAGE:-dente-cloud-relay:vps}
    container_name: dente-gateway-relay
    restart: unless-stopped
    user: "1000:1000"
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    mem_limit: 768m
    cpus: "1.0"
    expose:
      - "4050"
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=64m
    volumes:
      - gateway_state:/var/lib/dente-gateway
    env_file:
      - .env
    environment:
      - NODE_ENV=production
      - NODE_OPTIONS=--max-old-space-size=512
      - CLOUD_RELAY_HOST=0.0.0.0
      - CLOUD_RELAY_PORT=4050
      - GATEWAY_STATE_DIR=/var/lib/dente-gateway
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:4050/health >/dev/null 2>&1 || exit 1"]
      interval: 15s
      timeout: 4s
      retries: 3
      start_period: 10s
    networks: [gateway-net]

volumes:
  caddy_data:
  caddy_config:
  gateway_state:

networks:
  gateway-net:
    driver: bridge
```

**Расчёт ОЗУ (укладывается в `1 ГБ` VPS с запасом на ОС):**
- ОС (Ubuntu/Debian + WireGuard/systemd): `~150–200 МБ`
- `caddy` (`mem_limit: 128m`): реально `~35–60 МБ`
- `cloud-relay` (`--max-old-space-size=512`, `mem_limit: 768m`): реально `~90–220 МБ` под потоковым SSE/WS
- Итого в бою: **`~300–480 МБ`**, пик под нагрузкой — не выше `900 МБ`.

### 4.4. Эталонный `Caddyfile`

```caddyfile
{
	email {$ACME_EMAIL}
	admin off
	cert_issuer acme
	cert_issuer zerossl
}

{$GATEWAY_DOMAIN} {
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		-Server
	}

	log {
		output stdout
		format json
		level WARN
	}

	handle /ai-gateway/* {
		reverse_proxy cloud-relay:4050 {
			flush_interval -1
			header_up X-Real-IP {remote_host}
			header_up X-Forwarded-Proto https
			transport http {
				read_timeout 180s
				write_timeout 180s
			}
		}
	}

	handle /rf-gateway/* {
		reverse_proxy cloud-relay:4050 {
			flush_interval -1
			header_up X-Real-IP {remote_host}
			header_up X-Forwarded-Proto https
			transport http {
				read_timeout 120s
				write_timeout 120s
			}
		}
	}

	handle /ws/gemini-live {
		reverse_proxy cloud-relay:4050 {
			flush_interval -1
			header_up X-Real-IP {remote_host}
			header_up X-Forwarded-Proto https
		}
	}

	handle /v1/manifest {
		encode zstd gzip
		header Cache-Control "public, max-age=300, must-revalidate"
		reverse_proxy cloud-relay:4050
	}

	handle /manifests/model-manifest-v2.json {
		encode zstd gzip
		header Cache-Control "public, max-age=300, must-revalidate"
		reverse_proxy cloud-relay:4050
	}

	handle /v1/usage {
		reverse_proxy cloud-relay:4050
	}

	handle /health {
		reverse_proxy cloud-relay:4050
	}

	handle /ready {
		reverse_proxy cloud-relay:4050
	}

	handle {
		respond "Not Found" 404
	}
}
```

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
