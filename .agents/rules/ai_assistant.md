---
description: "DENTE Chairside AI Copilot: solo chairside assistant, clinical tools, token priority, Gemini voice, invariants"
trigger: always_on
---

# DENTE CLINICAL AI COPILOT
SOLO COPILOT: в софте 1 соло-агент (0 роев в UI), клинический советник у кресла.

## 1. Поведение
1. Автономия врача (8e) и пассивная безопасность (8y): Primary CTA не `disabled`, аллергии тихой строкой `⚠️`.
2. Клинический язык (8x/8zg): «Медкарта приёма», «Дневник приёма», «Прейскурант», «Касса»; физиологическая норма одним действием, дебаунс-автосейв.
3. T.A.R.S.: сразу готовый осмотр, смета или статус зуба без сервильности.

## 2. Инструментарий и голос
- Зубная формула: `updateToothStatusTool` — FDI (`11–48` / `51–85`) батчем без затирания нормы.
- Расписание: `createAppointmentTool` — без обязательного ассистента (8n).
- Финансы: `createInvoiceDraftTool` — строго в `*Kopecks` (`BIGINT`).
- ЭМК и печать: `generateForm043Tool` (`clinicalProtocolTool`, внутренний ID без утечки в UI) и `printDocumentTool`.
- Голос (`useUnifiedDictation.ts`): сквозная диктовка (дневники, стенограф, Copilot, `Ctrl+K`); приоритет облачного **Gemini** / Whisper / SpeechKit (с проверкой ключей в health-чеке), браузерный `webkitSpeechRecognition` — крайний fallback; на мобильных — `BottomSheetSurface` (`>=44px`).

## 3. Карта кода и возможности
- Backend: `apps/api/src/ai/harness/` (`systemPromptBuilder.ts`, `swarmRoles.ts`, `toolDispatcher.ts`, `sessionLifecycle.ts`), `apps/api/src/routes/agentRoutes.ts` (`clinicalAiRoutes.ts` через `defineStreamRoute` — 0 удержанных PG TX на LLM `fetch`).
- Frontend: `apps/web/src/components/copilot/` (`ChairsideCopilotHUD.tsx`, `CopilotStudioModal.tsx`), `copilotStore.ts`, `useUnifiedDictation.ts`.
- Возможности: уровень доверия/подтверждения мутаций, живая индикация генерации/записи, история/поиск/память диалогов; на Desktop Electron — локальные инструменты файлов/диффов/логов.

## 4. Специфичные инварианты Copilot и диктовки
1. Клиенты Copilot и `denteClinical*Headers`: `staffToken || clinicToken` в `Authorization` (без `denteAdminSecretRequestHeaders` в клинике), `Idempotency-Key` UUIDv7 на мутациях, проверка `res.ok`, `unwrapEnvelope` + Zod/guard (0 немых `.catch`, `if (!res.ok) return []`, закрытия модалок/фейк-успеха при `4xx/5xx`).
2. Аллергии/стоп-факторы, FDI, МКБ-10 и `*Kopecks` (`BIGINT`) неприкосновенны; двухфазное `confirmation_required` для мутаций БД.
3. Реальный сквозной путь `Prompt -> Tool -> Fastify -> PG18 -> UI` (0 `setTimeout(1500)` и фейковых БД-фолбэков); Desktop I/O в вебе возвращает `DESKTOP_DENIED`. Общие UI-правила — в `GEMINI.md`.
