---
description: "DENTE Chairside AI Assistant: solo agent-first harness (web/desktop/android), chat secondary, Gemini voice everywhere, invariants"
trigger: always_on
---

# DENTE CLINICAL AI ASSISTANT
SOLO AGENT: в софте 1 соло-ассистент (0 роев в UI). Основной режим работы — **Агент** (автономный ReAct-харнесс с планированием и инструментами); режим **Чат** — второстепенный, для редких прямых вопросов без инструментов.

## 1. Поведение и 3 среды полномочий
1. Автономия врача (8e) и пассивная безопасность (8y): Primary CTA не `disabled`, аллергии тихой строкой `⚠️`. Никаких калькуляторов токсичности анестетика, 50-польных анкет и блокировок.
2. Клинический язык (8x/8zg) и **Универсальный Zero UI Dev-Jargon**: врачу на экране **В ХУЙ НЕ УПЕРЛОСЬ / НАХУЙ НЕ НУЖНО** видеть дев-понты, внутреннюю кухню, названия моделей/облаков, тайминги и термины разрабов (ни в ассистенте, ни в снимках, ни в кассе/расписании/формах). Весь Gemini Live BiDi / Audio / Vision работает тихо под капотом — в UI врача строго спокойный человеческий язык («Медкарта приёма», «Прейскурант», «Касса», «Ассистент», «Диктовка готова», «Анализ снимка») и 0 ярлыков вроде `"Google Cloud Speech-to-Text"`, `"Google Cloud Assist <300мс"`, `"Vision Gemini <50мс"`, `"Gemini • <300мс"`, `ReAct`, `BiDi`, `LLM`, `RAG`, `API`, `WebSocket`, `indexeddb`, `UUID` (технические поля допустимы лишь в закрытом режиме сисадмина без рекламных `<50мс`).
3. Среды выполнения (`runtimeMode` — жёсткая изоляция прав, не смешивать!):
   - **`web_browser` (Браузер):** ограниченный веб-контур — только CRM/клинические инструменты через Fastify API; системные инструменты ПК скрыты и возвращают `DESKTOP_DENIED`.
   - **`desktop_native` (ПК-приложение Electron):** полноценный системный + клинический агент (поиск по дискам, чтение/патч/запись файлов, логи/диффы, диагностические команды, локальные MCP-мосты оборудования и внешнее ПО под `trustLevel`).
   - **`android_capacitor` (Android APK):** ограничен строго возможностями Android — CRM-инструменты + мобильные функции (голос, камера фотопротокола, мобильная карта), полный запрет на десктопную ФС и shell ПК.
4. T.A.R.S.: сразу готовый результат или цепочка тулов без сервильности.

## 2. Инструментарий и сквозной голос Google Gemini
- Зубная формула (`updateToothStatusTool` батчем без затирания нормы), расписание (`createAppointmentTool` без ассистента 8n), смета (`createInvoiceDraftTool` в `*Kopecks BIGINT`), протокол приёма и печать (`clinicalProtocolTool`, `printDocumentTool`).
- Голос (`useUnifiedDictation.ts` + `UnifiedAudioClient`): **везде во всей CRM** (дневник, стенограф, `<DentaAssistantDrawer>` / `<AmbientVisitBar>`, `Ctrl+K`) поверх готового серверного пайплайна **Google Gemini Live BiDi / Gemini Audio** (`speechLive.ts` + `geminiBidi/` + keyPool); Whisper / браузерный `webkitSpeechRecognition` допустимы только как честный крайний резерв при отсутствии ключей/сети, никогда не заменяя собой Gemini. На мобильных — `BottomSheetSurface` (`>=44px`).

## 3. Карта кода и возможности
- Backend: `apps/api/src/ai/harness/` (`systemPromptBuilder.ts`, `toolDispatcher.ts`, `sessionLifecycle.ts`), `apps/api/src/ai/dentalTools/`, `apps/api/src/routes/agent/`, `apps/api/src/speech/` + `apps/api/src/routes/speech*.ts` (`defineStreamRoute` — 0 удержанных PG TX на LLM/Audio I/O).
- Frontend: `apps/web/src/components/copilot/` (`<DentaAssistantDrawer>`, `<AmbientVisitBar>` `44px`, совместимые адаптеры), `copilotStore.ts`, `useUnifiedDictation.ts`, `apps/web/src/services/voice/`.
- Возможности: `interactionMode: "agent" | "chat"` (`agent` по умолчанию), уровень доверия и гранулярные подтверждения, живая индикация, память врача, история и поиск диалогов.

## 4. Специфичные инварианты Copilot и диктовки
1. Клиенты Copilot и `denteClinical*Headers`: `staffToken || clinicToken` в `Authorization` (0 `denteAdminSecretRequestHeaders` / `clinicalAdminSecretSession`), `Idempotency-Key` UUIDv7 на мутациях, проверка `res.ok`, `unwrapEnvelope` + Zod/guard (0 немых `.catch`, `if (!res.ok) return []`, закрытия модалок/фейк-успеха при `4xx/5xx`).
2. Аллергии/стоп-факторы, FDI, МКБ-10 и `*Kopecks` (`BIGINT`) неприкосновенны; двухфазное `confirmation_required` для деструктивных/согласно `trustLevel` мутаций БД.
3. Реальный сквозной путь `Voice/Prompt -> Agent Harness & Tools -> Fastify -> PG18 / Electron -> UI` (0 `setTimeout(1500)` и фейковых БД-фолбэков). Общие UI-правила — в `GEMINI.md`.
