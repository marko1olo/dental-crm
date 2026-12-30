# Архив 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK

> **Дата архивации:** `2026-12-30` (`HEAD = 52dafa8885`, ветка `main`; первичная архивация `2026-12-27`, `HEAD = 5e86eafbb8`). Источник: [`08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`](../08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md).
> **Правило сохранности:** все разделы ниже перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать — открывать только при сверке исторических срезов, DDL или закрытых досье.

---

<!-- ARCHIVED_FROM: 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md:3-8 (Wave24 archive) -->
> **Архивный фрагмент:** `08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`, строки `3–8` — Заголовки `Wave23` (`1f9a74d5df`) и `2026-12-27 (20:35)` (`d7a5c39509`)

> **Срез `2026-12-30` (`HEAD = 1f9a74d5df`, `DocsSync-Wave23` — `B215` + `B223` + `B226` ✅; предыдущие срезы `Wave22`/`Wave21`/`ce76e653cc` перенесены 1:1 в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md)):**
> - **✅ `3423bb5d44` (`B215`, `9/9 mut`, `relay tsc OK`) · `3d1ffcc4c9` (`B223`, `9/9 mut`, `shared+relay tsc OK`):** SSOT `scrubSecretErrorText` (`keyPoolManager.ts:106`, raw+urlEncoded) в `agentRouterCore.ts` и `modelAdapters.ts`; сохранён приоритет `spec.fallbackRoles` (`manifestSigner.ts`) и `keptDefaultLead` ограничен `primaryRoutes`; приоритет явного провайдера в `photoTriageVisionService.ts`; `AbortSignal.any` `0/0` вне 3 SSOT (`outboundCircuitBreaker.ts`, `combinedAbortSignal.ts`, `httpClient.ts`).
> - **🟡 Открыто:** `defaultAudioModel` (`aiGateway.ts:1018-1020,1093 → manifestSigner.ts:605`, fail-closed вместо `""`), `raw.once("close")` в `agentC1C4Routes.ts:866` / `speech.ts:706` (`B232`), `AbortSignal.timeout` (`api 22/42`).
>
> **Предыдущий срез `2026-12-27 (20:35)` (`HEAD = d7a5c39509`, ветка `main`):** **`c157e7ac1e`** выровнял `manifestSigner.ts:372` (`stt_live`) **и** `:600` (`stt_cloud_live`) с `DEFAULT_ALLOWED_MODELS` (`smartFallbacksAndGoogle13KeyPool6G.test.ts 11/11 ×2`, `relay tsc = 0`); **`a5c3b25b9c`** добавил `apps/cloud-relay/src/controlPlane/releaseRoutes.ts` (`fleetReleasesRoutesU3.test.ts`, `cloud-relay 21/21 ×2`). *Проверка в работе у `1e8f1c3b`:* `providerKeyPool.ts:62` (`BUDGET_OR_QUOTA_403_RE` на decimal-точку в `$7000.00`). Ранее **`ec8809ae00`** (`25` ф., `8/8` мутантов): `geminiLiveProxy.ts` сверяет `DEFAULT_ALLOWED_MODELS` ДО открытия upstream WS (`1008 MODEL_NOT_ALLOWED`, `0` биллинга до `upstreamOpened`) + снимает listeners на teardown; `providerKeyPool.ts` + `aiGateway.ts` классифицируют `402/403 budget/quota exceeded` в глобальный cooldown (1ч/24ч) и вырезают сырой `litellm`/`OpenrouterException` в `UPSTREAM_BUDGET_EXCEEDED`; `rfPolicyRouter.ts` изолирует `Cloptima k1=3 / k2=16` и контуры `audio`/`tts`/`live`. Закрытое предреализационное досье (`§1.2` и `§5`) — в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md). В живом томе сохранены 100% команд Runbook (`docker-compose`, `Caddyfile`, `.env.example`, `systemd`, `deploy.sh`), модель угроз и боевые апстримы. **Фактический статус в `HEAD`:** `relayRouteAllowlist.ts:22` исправлен; созданы `geminiLiveProxy.ts`, `egressProxy.ts`, `usagePersistence.ts`, `sealedGatewayTransport.ts` и `deploy/sealed-vps/{docker-compose.yml,Caddyfile,dente-ai-gateway.service,deploy.sh}`. Коммитом `9a835380ed` добавлены `ca-certificates` в `apps/api/Dockerfile`, сеть `dente-api-egress-net` + опциональный mount публичного `RU_TRUSTED_CA_BUNDLE_PATH` (CA Минцифры) в `deploy/rf-prod/docker-compose.prod.yml` и TLS-проверки в `deploy/rf-prod/scripts/preflight-env-check.mjs`.

---

<!-- ARCHIVED_FROM: 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md:17-58 (Wave24 archive) -->
> **Архивный фрагмент:** `08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`, строки `17–58` — Предреализационное резюме `§0`, аудит каркаса `§1.1` и клиентских секретов `§1.3` (`2026-12-21`)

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

### 1.3. Аудит утечек секретов на клиентах (`apps/web`, `electron`)

- **`apps/web/src/**`:** Проверка регулярным выражением `VITE_.*KEY|VITE_.*TOKEN|VITE_.*SECRET|x-goog-api-key|sk-proj-|AIza` подтвердила **0 зашитых платформенных ключей**. Единственные совпадения — UI настроек BYOK ([`CopilotSettingsModelRouting.tsx:16-250`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx#L16-L250)), типы стора ([`copilotStoreTypes.ts:95`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStoreTypes.ts#L95)) и тесты.
- **Замечание по BYOK в вебе:** В [`CopilotSettingsModelRouting.tsx:245`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx#L245) указано «Хранится локально на рабочем месте», при этом [`copilotStore.ts:328`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStore.ts#L328) сливает `byokApiKey` с ответом удалённых настроек (`remoteSettings.byokApiKey`), а [`copilotStoreDefaults.ts:151-161`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStoreDefaults.ts#L151-L161) сохраняет его в объекте настроек. Необходимо исключить попадание `byokApiKey` в `localStorage`/незашифрованный sync и хранить его только в защищённом контуре (DPAPI в Electron или write-only зашифрованный `clinic_secret_vault` на сервере).
- **`electron/**`:** [`aiSecretsAndConnectivityBridge.cjs:19-28, 229-249`](file:///C:/Clinic_MVP/dental-crm/electron/src/aiSecretsAndConnectivityBridge.cjs#L229-L249) и [`managedProcessLifecycle.cjs:267`](file:///C:/Clinic_MVP/dental-crm/electron/src/managedProcessLifecycle.cjs#L267) расшифровывают локально введённые ключи из `ai-sealed-keys.dpapi.bin` и передают в `childEnv` встроенного Fastify API. Это допустимо **только для явного пользовательского BYOK**. Платформенные ключи DENTE **категорически запрещено** упаковывать в `.exe`, `app.asar` или `vault.secrets.bin` — на диске клиента живут только Ed25519-ключи/короткоживущие токены устройства клиники.

---

<!-- ARCHIVED_FROM: 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md:47-49 (Wave24 archive) -->
### 1.2. Историческая карта прямых обходов (`2026-12-21`)

> 📦 Таблица предреализационной разведки (строки `40–66`) перенесена 1:1 в [`_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md`](./_archive/08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK_ARCHIVE.md).

<!-- ARCHIVED_FROM: 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md:208-376 (Wave24 archive) -->
> **Архивный фрагмент:** `08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`, строки `208–376` — Полные листинги `§4.3 docker-compose.yml` и `§4.4 Caddyfile` (живые файлы уже созданы в `deploy/sealed-vps/docker-compose.yml` и `deploy/sealed-vps/Caddyfile`)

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

---

<!-- ARCHIVED_FROM: 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md:3-14 -->
> **Архивный фрагмент:** `08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`, строки `3–14` — Заголовки `Wave22` (`59f8aefa34`), `Wave21` (`d134816f1d`) и `ce76e653cc`

> **Срез `2026-12-30` (`HEAD = 59f8aefa34`, `DocsSync-Wave22` — `B210` + `B202` ✅ поверх `B192` + `B195`):**
> - **✅ `06829fa3b2` (`B210`, `9/9 mut`, `relay tsc OK`):** единый SSOT `RELAY_RF_CLOUD_PROVIDERS` (`rfPolicyRouter.ts`, `manifestSigner.ts`, `sber → gigachat`), `clearTimeout` + `scrubValidationErrorText` (`modelAdapters.ts`), `removeEventListener` (`agentRouterCore.ts`), fallback `AbortSignal.any` (`outboundCircuitBreaker.ts`). *Хвост:* проверить порядок `fallbackRoutes` в `manifestSigner.ts:912-945`.
> - **✅ `e804716e80` (`B202`, `6/6 mut`):** `resolveSealedAiGatewayRoute` фильтрует `deprecatedModels`/`recordedUnavailable` (`rf_only` text/vision parity, пустая строка вместо `"yandexgpt-lite"`).
>
> *Предыдущий срез `2026-12-30` (`HEAD = d134816f1d`, `DocsSync-Wave21` — `B192` + `B195` ✅):*
> - **✅ `d134816f1d` (`B192`, `8/8 mut`, `relay tsc OK`, `HEAD`):** динамический `resolveSlotDescriptor` в `apps/cloud-relay/src/services/manifestSigner.ts` (`RF_SAFE_SLOT_PROVIDERS` + `FOREIGN_CLOUD_MODEL_RE` по границе слова — фикс ложного `"gpt"` в `"yandexgpt-lite"`), честный `AI_VOICE_PROBE_UNSUPPORTED` в `networkIntegrationTesters.ts` (+ фикс утечки `groq` BYOK в Google). *В работе `B202`:* `apps/api/src/ai/modelManifestV2.ts:1170` (`rf_only`).
> - **✅ `d81bec34c4` (`B195`, `9/9 mut`, `7/7 suites PASS`):** WebTruth Anthropic BYOK (`/v1/messages` + OpenAI-compat `/v1/chat/completions`, `maskKeysInText` + `clearTimeout` в `validateUniversalApiKeyLive`). *Хвосты:* `modelAdapters.ts:855-914`, `anthropic-workspace-id` / нативный `/v1/messages` SSE.
>
> *Предыдущий срез `2026-12-30` (`HEAD = 6b78c07c4b`, сверка `ce76e653cc`):*
> - **✅ `ce76e653cc` (hot-reload allowlist в `apps/cloud-relay`):** добавлен `refreshAllowedModels()` (`apps/cloud-relay/src/routes/aiGateway.ts:574,605,626`) — список разрешённых моделей перечитывается на лету при обновлении `ModelManifestV2` без перезапуска процесса (`smartFallbacksAndGoogle13KeyPool6G.test.ts`).
> - **🟡 Хвост `defaultAudioModel` (`aiGateway.ts:1018-1020,1093` → `manifestSigner.ts:605`):** при отсутствии `stt_live`-маршрута `getDefaultAudioModelId() ?? ""` отдаёт пустую строку `""` (проверить fail-closed ответ с явным кодом ошибки вместо пустого `model`).

---
<!-- ARCHIVED_FROM: 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md:40-66 -->
> **Архивный фрагмент:** `08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`, строки `40–66` — Раздел 1.2. Историческая карта прямых обходов Sealed Relay (снимок 2026-12-21)

### 1.2. Полная карта прямых обходов Sealed Relay (`[ФАЙЛ:СТРОКА]`)

| Домен | Файл и строки | Куда ходит сейчас | Чем аутентифицируется | Статус |
|---|---|---|---|---|
| **Core Router** | [`apps/api/src/ai/router/agentRouterCore.ts:281-283, 349, 431-439, 693-695, 902-903`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/agentRouterCore.ts#L281-L283) | При `enforceSealedRelay !== true` — напрямую в `DEFAULT_AGENTROUTER_BASE_URL` (`https://agentrouter.org/v1`, [`routerTypes.ts:5`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/routerTypes.ts#L5)) или `generativelanguage.googleapis.com` ([`routerTypes.ts:7-8`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/routerTypes.ts#L7-L8)). | Сырой ключ из `this.keyPool` (`Bearer <provider-key>`), **даже при `enforceSealedRelay: true` (`L349`)!** | **КРИТИЧЕСКИЙ ОБХОД** |
| **Clinical Model Router** | [`apps/api/src/ai/clinicalModelRouter.ts:65-69, 271-304`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/clinicalModelRouter.ts#L271-L304) | В `rf_only` — напрямую в `gigachat.devices.sberbank.ru` / `llm.api.cloud.yandex.net` вместо `manifest.rfRelayBaseUrl`. В `L65-L69` — замаскированный тихий `catch` (`return Boolean(err && false)`). | Ожидает локальные `GIGACHAT_API_KEY` / `YANDEX_API_KEY`. | **ОБХОД `rf_only` + ТИХИЙ CATCH** |
| **Agent Harness** | [`apps/api/src/ai/harness/sessionLifecycle.ts:501-506`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/harness/sessionLifecycle.ts#L501-L506) | Единственный боевой вызывающий, ставящий `enforceSealedRelay: true`! | Но попадает в `agentRouterCore.ts:349`, который требует сырой ключ из `keyPool`. | **ЧАСТИЧНО (сломан транспорт)** |
| **C1–C4 Offload** | [`apps/api/src/ai/c1c4/offloadAndMarginShield.ts:235, 338-354`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/c1c4/offloadAndMarginShield.ts#L338-L354) | Вызывает `resolveSealedAiGatewayRoute`, но **не передаёт** `enforceSealedRelay: true` в `llmClient.createChatCompletion` (`L338`). | Из-за бага `modelManifestV2.ts:768-778` при пустом env идёт напрямую. | **ОБХОД** |
| **Scheduled Tasks** | [`apps/api/src/ai/c1c4/scheduledTasksService.ts:527-548`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/c1c4/scheduledTasksService.ts#L527-L548) | Вызывает `resolveSealedAiGatewayRoute`, передаёт `model`/`provider` в `llmExecutor`, но теряет `baseUrl`. | Зависит от внешнего `llmExecutor`. | **УТЕЧКА `baseUrl`** |
| **Vision Cascade (КЛКТ / ОПТГ / Цефалометрия)** | [`apps/api/src/ai/vision/visionCascadeClient.ts:94-134, 192-212`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/visionCascadeClient.ts#L94-L134) + [`visionTypes.ts:11-13`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/visionTypes.ts#L11-L13) | Игнорирует `resolveSealedAiGatewayRoute` (хотя вызывающие [`cbctImplantCriticService.ts:297`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/cbctImplantCriticService.ts#L297), [`cbctInitialScoutService.ts:231,422`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/cbctInitialScoutService.ts#L231), [`opgMultimodalBatchService.ts:165`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/opgMultimodalBatchService.ts#L165), [`cephAnalysisAndCriticService.ts:289`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/aesthetic/cephAnalysisAndCriticService.ts#L289), [`radiology3dCriticService.ts:131`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/radiology3d/radiology3dCriticService.ts#L131) его вызывают!) — ходит напрямую в `api.groq.com` / `generativelanguage.googleapis.com`. | Сырой ключ из `selectProviderKey`. | **КРИТИЧЕСКИЙ ОБХОД** |
| **Photo Triage Vision** | [`apps/api/src/ai/vision/photoTriageVisionService.ts:180-182, 225-240`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/photoTriageVisionService.ts#L180-L182) | При пустом `decision.baseUrl` подставляет прямые `GROQ_BASE_URL` / `GEMINI_BASE_URL`. В `rf_only` (`L225-L240`) шлёт сырые `YANDEX_API_KEY` / `GIGACHAT_API_KEY` через `Bearer` (неверный префикс для Yandex `Api-Key`). | Сырые ключи провайдеров. | **ОБХОД + БАГ `Bearer` для Yandex** |
| **Visiograph** | [`apps/api/src/ai/visiograph.ts:83, 104-108`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/visiograph.ts#L83) | Напрямую `api.groq.com/openai/v1/chat/completions` и `generativelanguage.googleapis.com/v1beta/openai/chat/completions`. | Сырой `candidate.value` из `keyPool`. | **ПРЯМОЙ ОБХОД** |
| **Neural Commentary Cascade** | [`apps/api/src/ai/treatmentPlan/neuralCommentaryCascade.ts:53-126`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/treatmentPlan/neuralCommentaryCascade.ts#L53-L126) | Жёсткий список прямых URL Groq/Gemini/GigaChat/YandexGPT. | Сырые ключи из `keyPool` без `enforceSealedRelay`. | **ПРЯМОЙ ОБХОД** |
| **Visit Draft** | [`apps/api/src/ai/visitDraft.ts:93-96, 101`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/visitDraft.ts#L93-L96) | Прямые URL OpenAI / Groq / Gemini. | `DENTAL_SPEECH_POLISH_API_KEY` / `keyPool`. | **ПРЯМОЙ ОБХОД** |
| **Treatment Plan Personalize** | [`apps/api/src/ai/treatmentPlanPersonalize.ts:246-249, 254`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/treatmentPlanPersonalize.ts#L246-L249) | Прямые URL OpenAI / Groq / Gemini. | `DENTAL_SPEECH_POLISH_API_KEY` / `keyPool`. | **ПРЯМОЙ ОБХОД** |
| **Pricelist AI Parser** | [`apps/api/src/pricelist/analyzer/aiParser.ts:645, 666`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/pricelist/analyzer/aiParser.ts#L645) | Напрямую `https://api.groq.com/openai/v1/chat/completions`. | Сырые ключи Groq. | **ПРЯМОЙ ОБХОД** |
| **Gemini Live STT (WS)** | [`apps/api/src/speech/geminiLiveStt.ts:31-32, 360-363`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiLiveStt.ts#L31-L32) | Напрямую `wss://generativelanguage.googleapis.com/...BidiGenerateContent?key=${apiKey}` (**ключ в query string**!). | Сырой ключ из `keyPool`. | **КРИТИЧЕСКИЙ ОБХОД** |
| **Gemini Live Translate (WS)** | [`apps/api/src/speech/geminiLiveTranslate.ts:128-129, 175`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiLiveTranslate.ts#L128-L129) | Напрямую `wss://generativelanguage.googleapis.com/...BidiGenerateContent?key=${encodeURIComponent(apiKey)}`. | Сырой ключ из `keyPool`. | **КРИТИЧЕСКИЙ ОБХОД** |
| **Gemini BiDi Bridge (WS)** | [`apps/api/src/speech/geminiBidi/bidiConnectionManager.ts:330-333`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiBidi/bidiConnectionManager.ts#L330-L333) | Напрямую `wss://generativelanguage.googleapis.com/...BidiGenerateContent?key=${apiKey}`. | Сырой ключ из `keyPool`. | **КРИТИЧЕСКИЙ ОБХОД** |
| **Gemini Batch Audio** | [`apps/api/src/speech/geminiBatchTranscribe.ts:455, 558, 623`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiBatchTranscribe.ts#L558) | Напрямую `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`. | Сырой ключ в query string. | **КРИТИЧЕСКИЙ ОБХОД** |
| **Whisper Cascade** | [`apps/api/src/speech/whisperCascade.ts:273, 361, 457`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/whisperCascade.ts#L273) | Напрямую `api.groq.com`, `api.openai.com`, `api.cloudflare.com`. | Сырые ключи из `keyPool`. | **ПРЯМОЙ ОБХОД** |
| **Transcription Engine** | [`apps/api/src/speech/gateway/transcriptionEngine.ts:222, 294, 339, 470, 486`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/gateway/transcriptionEngine.ts#L222) | Напрямую `api.deepgram.com`, `api.cloudflare.com`, `generativelanguage.googleapis.com`, `api.groq.com`, `api.openai.com`. | Сырые ключи из `keyPool`. | **ПРЯМОЙ ОБХОД** |
| **Groq Whisper Provider** | [`apps/api/src/services/speech/groqWhisperProvider.ts:32`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/speech/groqWhisperProvider.ts#L32) | Напрямую `https://api.groq.com/openai/v1/audio/transcriptions`. | Сырой ключ из `keyPool`. | **ПРЯМОЙ ОБХОД** |
| **Speech Polish** | [`apps/api/src/speech/polish.ts:100-108, 399-410, 473-484`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/polish.ts#L100-L108) | Напрямую OpenAI / Groq / Gemini; вызывает `agentRouterClient.createChatCompletion` без `enforceSealedRelay: true` и с сырым `apiKey`. | `DENTAL_SPEECH_POLISH_API_KEY` / `keyPool`. | **ПРЯМОЙ ОБХОД** |
| **WS Route `/api/speech/live`** | [`apps/api/src/routes/speechLive.ts:363-367, 535-541`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/speechLive.ts#L363-L367) | Читает `x-gemini-api-key` от клиента и передаёт напрямую в `GeminiBidiBridge`. | Допускает BYOK-заголовок; нет маршрутизации через `/ws/gemini-live` шлюза. | **ТРЕБУЕТ РЕФАКТОРИНГА** |
| **Call Intelligence Analyzer** | [`apps/api/src/services/telephony/callIntelligenceAnalyzer.ts:388`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/telephony/callIntelligenceAnalyzer.ts#L388) | Проверяет `isRfOrLocalAiTarget("google", "https://generativelanguage.googleapis.com")`. | Требует проверки downstream-транспорта через общий Sealed Transport. | **ПРОВЕРИТЬ ПРИ МИГРАЦИИ** |


---

<!-- ARCHIVED_FROM: 08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md:461-518 -->
> **Архивный фрагмент:** `08R_SEALED_VPS_AI_GATEWAY_ARCHITECTURE_AND_RUNBOOK.md`, строки `461–518` — Раздел 5. Предреализационное факт-досье задач Батчи 1–5 (relayRouteAllowlist, geminiLiveProxy, egressProxy, usagePersistence, sealedGatewayTransport, deploy/sealed-vps созданы)

## 5. Точное 1:1 Verbatim Факт-Досье задач для Фиксеров

### Батч 1 — Ядро VPS-шлюза (`apps/cloud-relay/`) — **Риск: ВЫСОКИЙ (P0)**

1. [`apps/cloud-relay/src/relayRouteAllowlist.ts:22`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/relayRouteAllowlist.ts#L22): исправить синтаксическую ошибку `= [] = [` на `= [` (синхронизировать с зеркалом в `apps/api/src/services/cloudRelay/relayRouteAllowlist.ts`!).
2. [`apps/cloud-relay/src/services/manifestSigner.ts:400-403`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/manifestSigner.ts#L400-L403): исправить дефолты на `https://relay.dentecrm.ru/ai-gateway/v1` и `https://relay.dentecrm.ru/rf-gateway/v1` (привести в 1:1 соответствие с `apps/api/src/ai/modelManifestV2.ts:77-78` и `aiPrivacyFirewall.ts:416-419`). Заменить синтетические `sha256` заглушки в `DEFAULT_RELAY_STT_PACKAGES` (`L130..L270`) реальными проверяемыми хэшами из артефактов или явным флагом `pending_release`.
3. [`apps/cloud-relay/src/services/rfPolicyRouter.ts:10-16, 87-93, 144-150, 182-185, 197-204, 255-272`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/rfPolicyRouter.ts#L10-L272):
   - Добавить провайдер `anthropic` (`https://api.anthropic.com/v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01`, маппинг `claude-*`).
   - Заменить regex `FOREIGN_HOST_PATTERNS` на строгий разбор `new URL(endpointUrl).hostname`.
   - Добавить **строгий allowlist разрешённых моделей** (`ALLOWED_MODELS` из конфига/манифеста) — отказ `403 MODEL_NOT_ALLOWED`.
   - Убрать слепую склейку `/${kind}` к `customBase` — использовать per-provider path builders (для `yandexgpt`, `gigachat`, `salutespeech`, `gemini` native, `anthropic`, OpenAI-compat).
   - Устранить `rf_only` обход: запросы с `/rf-gateway/v1/*` **физически** запрещают выход через `AI_GATEWAY_EGRESS_PROXY_URL`.
4. [`apps/cloud-relay/src/services/egressProxy.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/egressProxy.ts) *(новый модуль)*: переиспользовать SOCKS5 / HTTP CONNECT логику из `networkShield.ts` (`undici` `ProxyAgent`/`Agent` + `ws` Agent) для исходящего трафика зарубежных провайдеров.
5. [`apps/cloud-relay/src/services/licenseAuthGuard.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/licenseAuthGuard.ts#L124-L285):
   - Добавить поддержку `deviceId`, `orgId` и короткоживущих подписанных токенов `Authorization: Bearer DGT1.<payload>.<sig>` (Ed25519 `KeyRing` с `kid`).
   - Добавить проверку списка отзыва (`revokedLicenses`, `revokedDevices`, `revokedJti`) + `POST /internal/revocations` (защищён `DENTE_CONTROL_PLANE_ADMIN_SECRET`).
6. [`apps/cloud-relay/src/services/usagePersistence.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/services/usagePersistence.ts) *(новый модуль)*: персистентное хранение суточных/месячных счётчиков, лицензий и отзывов (PG18 `dente_control_plane` если задан `CONTROL_PLANE_DATABASE_URL`, иначе встроенный JSON/SQLite WAL в `GATEWAY_STATE_DIR`).
7. [`apps/cloud-relay/src/routes/aiGateway.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/routes/aiGateway.ts#L1-L725):
   - Добавить маршруты: `POST /ai-gateway/v1/embeddings`, `POST /ai-gateway/gemini/v1beta/models/:modelAction`, `/rf-gateway/v1/{chat/completions,audio/transcriptions,vision/triage}`, `GET /v1/manifest`, `GET /v1/usage`, `GET /ready`.
   - Исправить: убрать двойной `JSON.parse` (`L499-L507`); добавить `drain` backpressure в SSE (`L575`); добавить строковый буфер для SSE usage; добавить `Retry-After` при `429`; **не списывать квоту** на `upstreamRes.status >= 400`; заменить `arrayBuffer()` (`L624`) на стриминг для крупных ответов; ограничить параллелизм аудио-загрузок (`maxConcurrentAudioUploads`) и раздельные лимиты тела (`2 МБ` chat / `10 МБ` vision / `25 МБ` audio).
8. [`apps/cloud-relay/src/routes/geminiLiveProxy.ts`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/routes/geminiLiveProxy.ts) *(новый модуль)* + [`apps/cloud-relay/src/server.ts:325, 1106-1135`](file:///C:/Clinic_MVP/dental-crm/apps/cloud-relay/src/server.ts#L325):
   - Разрешить WS upgrade на `/ws/gemini-live` (проверка токена в заголовке или первом `auth`-фрейме за `5 с`, бан токенов в query string!).
   - Проксировать фреймы к `wss://generativelanguage.googleapis.com/...BidiGenerateContent?key=<server-key>` через `egressProxy`, с лимитами сессий (`4/org`, `200 global`, `30 мин`, `256 КБ` фрейм) и `bufferedAmount` backpressure.
   - В `loadCloudRelayServerConfigFromEnv()` пробросить **всю** конфигурацию `aiGateway` (ключи провайдеров, `egressProxyUrl`, манифест-ключ, allowlist моделей, лимиты, лицензии).

### Батч 2 — Единый Sealed-транспорт в ядре API (`apps/api/src/ai/`) — **Риск: ВЫСОКИЙ (P0)**

1. Новый SSOT-хелпер `apps/api/src/ai/sealedGatewayTransport.ts`: единая функция построения подписанных заголовков/токена для VPS-шлюза (переиспользовать `executeSealedAiGatewayRequestWithClockCalibration` из [`modelManifestV2.ts:849`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/modelManifestV2.ts#L849) — **0 сырых провайдерских ключей** при `routingMode !== "custom_byok"`!).
2. [`apps/api/src/ai/modelManifestV2.ts:768-778`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/modelManifestV2.ts#L768-L778): в `anonymized_cloud` подставлять `manifest.sealedRelayBaseUrl` по умолчанию при пустом `DENTE_AI_GATEWAY_URL`, чтобы `usedSealedRelay` всегда был `true` для `server_managed`.
3. [`apps/api/src/ai/clinicalModelRouter.ts:65-69, 271-304`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/clinicalModelRouter.ts#L65-L304): убрать замаскированный тихий `catch` (`return Boolean(err && false)`); в `rf_only` маршрутизировать через `manifest.rfRelayBaseUrl` (`/rf-gateway/v1`), если не задан локальный `ollama` или явный BYOK.
4. [`apps/api/src/ai/router/agentRouterCore.ts:281-283, 349, 431-439, 693-695, 902-903`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/agentRouterCore.ts#L281-L283): сделать Sealed Relay **дефолтом для всех `server_managed` вызовов** (независимо от того, передал ли caller `enforceSealedRelay: true`!). Прямой вызов провайдера — **только** при явном `isByok: true` с ключом клиники или `provider === "ollama"`. В режиме Sealed Relay **не выбирать** ключ из `this.keyPool` (`L349`) — подписывать запрос через `sealedGatewayTransport.ts`.
5. [`apps/api/src/ai/router/modelAdapters.ts:816-843`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/modelAdapters.ts#L816-L843): запретить принудительную подмену `baseUrl` на `getGeminiBaseUrl()` для любых `server_managed` запросов.

### Батч 3 — Перевод Vision и standalone ИИ-вызовов (`apps/api/src/ai/`, `pricelist/`) — **Риск: СРЕДНИЙ (P1)**

1. [`apps/api/src/ai/vision/visionCascadeClient.ts:94-134, 192-212`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/visionCascadeClient.ts#L94-L134) + вызывающие (`cbctImplantCriticService.ts:297`, `cbctInitialScoutService.ts:231,422`, `opgMultimodalBatchService.ts:165`, `cephAnalysisAndCriticService.ts:289`, `radiology3dCriticService.ts:131`): передавать `routeDecision.baseUrl` + использовать `sealedGatewayTransport` вместо прямых `GROQ_BASE_URL` / `GEMINI_BASE_URL` и `keyPool`.
2. [`apps/api/src/ai/vision/photoTriageVisionService.ts:180-182, 225-240`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/photoTriageVisionService.ts#L180-L182): убрать прямой fallback на `GROQ_BASE_URL` / `GEMINI_BASE_URL`; `rf_only` пускать через `/rf-gateway/v1/vision/triage` (исправив баг `Bearer` для Yandex).
3. [`apps/api/src/ai/visiograph.ts:83, 104-108`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/visiograph.ts#L83): перевести на `agentRouterClient` / `sealedGatewayTransport` (прямой ключ только при BYOK).
4. [`apps/api/src/ai/treatmentPlan/neuralCommentaryCascade.ts:53-126`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/treatmentPlan/neuralCommentaryCascade.ts#L53-L126): убрать хардкод прямых URL, пускать через `manifest.sealedRelayBaseUrl` / `manifest.rfRelayBaseUrl`.
5. [`apps/api/src/ai/visitDraft.ts:93-96`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/visitDraft.ts#L93-L96), [`apps/api/src/ai/treatmentPlanPersonalize.ts:246-249`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/treatmentPlanPersonalize.ts#L246-L249), [`apps/api/src/pricelist/analyzer/aiParser.ts:645, 666`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/pricelist/analyzer/aiParser.ts#L645): перевести на `agentRouterClient` с дефолтным Sealed Relay.
6. [`apps/api/src/ai/c1c4/offloadAndMarginShield.ts:338-354`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/c1c4/offloadAndMarginShield.ts#L338-L354) и [`scheduledTasksService.ts:527-548`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/c1c4/scheduledTasksService.ts#L527-L548): явно пробрасывать `baseUrl` и `enforceSealedRelay: !route.isByok`.

### Батч 4 — Перевод всего голосового конвейера HTTP + WS BiDi (`apps/api/src/speech/`) — **Риск: ВЫСОКИЙ (P0)**

1. [`apps/api/src/speech/geminiLiveStt.ts:31-32, 360-363`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiLiveStt.ts#L31-L32), [`geminiLiveTranslate.ts:128-129, 175`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiLiveTranslate.ts#L128-L129), [`geminiBidi/bidiConnectionManager.ts:330-333`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiBidi/bidiConnectionManager.ts#L330-L333): по умолчанию подключаться к `wss://<gatewayHost>/ws/gemini-live` с Ed25519/DGT1-аутентификацией (без `?key=`!). Прямой `wss://generativelanguage.googleapis.com` оставить **только** при явно переданном пользовательском BYOK-ключе.
2. [`apps/api/src/routes/speechLive.ts:363-367, 535-541`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/speechLive.ts#L363-L367): передавать `x-gemini-api-key` только в явном BYOK-режиме клиники; дефолт — мост через `/ws/gemini-live` VPS-шлюза.
3. [`apps/api/src/speech/geminiBatchTranscribe.ts:558, 623`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/geminiBatchTranscribe.ts#L558), [`whisperCascade.ts:273, 361, 457`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/whisperCascade.ts#L273), [`gateway/transcriptionEngine.ts:222, 294, 339, 470, 486`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/gateway/transcriptionEngine.ts#L222), [`services/speech/groqWhisperProvider.ts:32`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/speech/groqWhisperProvider.ts#L32): дефолт — `POST /ai-gateway/v1/audio/transcriptions` (или `/ai-gateway/gemini/v1beta/models/...` для batch диаризации), `rf_only` — `POST /rf-gateway/v1/audio/transcriptions`. Прямые вызовы — только BYOK.
4. [`apps/api/src/speech/polish.ts:100-108, 399-410, 473-484`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/polish.ts#L100-L108): перевести на `agentRouterClient` через Sealed Relay (убрать прямую передачу ключей из `keyPool`).

### Батч 5 — Клиент, Electron и упаковка деплоя — **Риск: НИЗКИЙ/СРЕДНИЙ (P1)**

1. [`apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx:245`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/settings/CopilotSettingsModelRouting.tsx#L245) и [`apps/web/src/store/copilotStore.ts:328`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStore.ts#L328) + [`copilotStoreDefaults.ts:151-161`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/store/copilotStoreDefaults.ts#L151-L161): убрать сохранение/слияние `byokApiKey` в клиентском сторе настроек; при вводе BYOK отправлять его write-only на сервер клиники (в зашифрованный `clinic_secret_vault` / Electron DPAPI). При UI-правке — обязательный 4-State PNG.
2. [`electron/src/aiSecretsAndConnectivityBridge.cjs`](file:///C:/Clinic_MVP/dental-crm/electron/src/aiSecretsAndConnectivityBridge.cjs) и [`managedProcessLifecycle.cjs:267`](file:///C:/Clinic_MVP/dental-crm/electron/src/managedProcessLifecycle.cjs#L267): явно документировать и загейтить, что DPAPI-хранилище предназначено **исключительно** для BYOK-ключей клиники; добавить проверку в сборку `.exe`, запрещающую упаковку платформенных ключей.
3. Создать `deploy/sealed-vps/` (`docker-compose.yml`, `Caddyfile`, `.env.example`, `dente-ai-gateway.service`, `deploy.sh`).
4. [`deploy/rf-prod/docker-compose.control-plane.yml:103-112`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/docker-compose.control-plane.yml#L103-L112), [`deploy/rf-prod/Caddyfile:68, 96-123`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/Caddyfile#L96-L123) и [`deploy/rf-prod/scripts/preflight-env-check.mjs:37-55`](file:///C:/Clinic_MVP/dental-crm/deploy/rf-prod/scripts/preflight-env-check.mjs#L37-L55): пробросить недостающие env-переменные шлюза, согласовать порт `4050` (или явно `4000` везде), добавить блоки `/rf-gateway/*` и `/ws/gemini-live`.

---


