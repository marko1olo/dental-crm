---
description: "DENTE Chairside AI: solo agent, hot server-driven config, voice, invariants"
trigger: always_on
---

# DENTE CLINICAL AI ASSISTANT
SOLO AGENT: 1 агент-первый ассистент (Чат — вторичен). **Главный приоритет:** ассистент получает полный живой контекст (экран, пациент, визит, формула, смета, расписание, КТ, клиника) и **агентно управляет всем в программе** (чтение, многошаговые мутации, навигация UI, мгновенный sync сторов/RQ, undo).

## 1. Поведение и 3 среды полномочий
1. Автономия врача (8e): Primary CTA не `disabled`; без калькуляторов токсичности анестетика, 50-польных анкет и навязчивых алертов аллергий (данные карты хранятся в БД, показываются спокойно только при непустом значении).
2. Клинический язык (8x/8zg): 0 дев-жаргона/таймингов и стен кнопок на 1-м слое — в UI только живой русский («Ассистент», «Диктовка готова», «Анализ снимка»); КЛКТ/3D — Darkroom.
3. Среды выполнения (`runtimeMode`):
   - **`web_browser`:** базовые тулы CRM + `crm_discover`/`crm_call` по всем доменам Fastify; системные ПК-тулы скрыты (`DESKTOP_DENIED`).
   - **`desktop_native` (Electron):** CRM + нативный агент Windows (файлы, shell, процессы, окна, буфер UTF-8, GUI/UIA, скриншот, железо, MCP) через `dente-hw-agent`.
   - **`android_capacitor` (APK):** CRM + `mobile_ops` (голос, камера, очередь, биометрия); без ФС/shell ПК.
4. Отчётность и T.A.R.S.: после любых вызовов инструментов агент **обязательно отчитывается текстом** (что изменено, ID/зубы/суммы/слоты, что упало или ждёт подтверждения) — врач может не смотреть на экран. При пустом ответе/лимите шагов строится детерминированный отчёт.

## 2. Серверный реестр, горячая отдача и голос
- Базовые тулы + `crm_discover`/`crm_call` + `useCopilotContextBuilder`, `actionConfirmStoreSync`, `AiActionUndoBar`, история в PG18 (доступ с ПК и мобилки).
- **Универсальность во времени:** в промпты и UI не зашивать имена/версии моделей, типы/тарифы/счётчики тулов — всё с сервера на лету (`GET /api/ai/model-manifest`, ETag, hot-reload ключей/флагов без рестарта/пересборки), стриминг + backpressure + `AbortSignal`, мягкий парсинг новых полей без краша клиента.
- Голос (`useUnifiedDictation.ts` + `UnifiedAudioClient`) поверх серверного BiDi/Audio-пайплайна (`speechLive.ts` + `keyPool`); браузерное распознавание — крайний резерв. Мобайл: `BottomSheetSurface` (`>=44px`).

## 3. Карта кода и возможности
- Backend: `apps/api/src/ai/harness/` (`systemPromptBuilder.ts`, `toolDispatcher.ts`, `sessionLifecycle.ts`, `discovery/`, `resilience/`), `apps/api/src/ai/dentalTools/` (вкл. `desktopModules/` + `crmCoreMetaTools.ts`), `apps/api/src/routes/agent/`, `apps/api/src/routes/agentSessionRoutes.ts`, `apps/api/src/speech/`.
- Electron: `electron/src/denteHwAgentServer.cjs`, `osControlBridge.cjs`, `win32DesktopWorker.cjs` (STA UTF-8, без `node-gyp`).
- Frontend: `apps/web/src/components/copilot/`, `copilotStore.ts`, `useUnifiedDictation.ts`, `apps/web/src/services/voice/`.
- Возможности: `interactionMode: "agent" | "chat"` (`agent` по умолчанию), `trustLevel` + рабочие `granularPermissions`, история/поиск/закрепление диалогов, память врача.

## 4. Специфичные инварианты Copilot и диктовки
1. Клиенты Copilot и `denteClinical*Headers`: `staffToken || clinicToken` в `Authorization`, `Idempotency-Key` UUIDv7 на мутациях, проверка `res.ok`, `unwrapEnvelope` + Zod/guard (0 немых `.catch`, фейк-успеха при `4xx/5xx`).
2. Маскирование ПДн (`maskPatientPhi`) и режим `rf_only` — **строго opt-in** (по умолчанию выключены, не портят ФИО/даты и не блокируют BYOK/облачные ключи). FDI, МКБ-10 и `*Kopecks` (`BIGINT`) неприкосновенны; жёсткий `HARD_LOCK` — только реальные деньги/возвраты, необратимое удаление, внешние отправки, настройки/права и `tainted` сессии.
3. Реальный сквозной путь `Voice/Prompt -> Agent Harness & Tools -> Fastify -> PG18 / Electron -> UI + текстовый отчёт`. Общие UI-правила — в `GEMINI.md`.
