# 🏛️ АРХИТЕКТУРА И ИНСТРУМЕНТАЛЬНЫЙ ХАРНЕСС ИИ-АССИСТЕНТА DENTE (AI HARNESS & ARCHITECTURE SPECIFICATION)

> **Навигация:** [Главный индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [Конституция ИИ-правил (.agents/AI_ASSISTANT_RULES.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md) | [Стенографист (.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md) | [Спецификация харнесса (.agents/AI_ASSISTANT_HARNESS_SPEC.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_HARNESS_SPEC.md) | [Реестр инструментов (.agents/AI_ASSISTANT_TOOL_REGISTRY.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_TOOL_REGISTRY.md) | [Десктопный харнесс и MCP (.agents/AI_ASSISTANT_DESKTOP_MCP.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_DESKTOP_MCP.md) | [Мультиагентный режим (.agents/AI_ASSISTANT_SUBAGENT_SWARM.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_SUBAGENT_SWARM.md) | [Правила ИИ (rules/ai_assistant.md)](file:///C:/Clinic_MVP/dental-crm/.agents/rules/ai_assistant.md) | [Высшая конституция (THE_HAMMER_MASTER_PROMPT.md)](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) | [Общая архитектура (.agents/ARCHITECTURE.md)](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)
> **Обновлено:** `2026-12-30` (синхронизировано с живым `apps/api/src/ai/`, `dentalTools/`, `modelManifestV2.ts` и принципом Part 20 Timeless Server-Driven Runtime).
> Канонический статус: центральная техническая спецификация когнитивного ядра, агентного харнесса, диктовки, динамического реестра инструментов и интеграционных шин ИИ в DENTE Dental CRM.

---

## 1. Общий архитектурный ландшафт и 3 контура взаимодействия

ИИ в DENTE работает не как изолированный чат-бот, а как единый агент поверх живого контекста CRM (экран, пациент, визит, формула, смета, расписание, снимки, настройки):

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ УРОВЕНЬ 1: РАБОТА У КРЕСЛА (БЫСТРЫЙ ПУТЬ)                                              │
│ • Голосовой стенографист диктовки зубной формулы FDI (11–48 / 51–85) и дневника приёма │
│ • Спокойная фиксация нормы и отмеченных врачом стоп-факторов (без алертов аллергий)    │
│ • Черновик счёта и пакета услуг из прейскуранта клиники                                │
└─────────────────────────────────────────┬──────────────────────────────────────────────┘
                                          │ Двухсторонний контекстный снимок
┌─────────────────────────────────────────▼──────────────────────────────────────────────┐
│ УРОВЕНЬ 2: КОНТЕКСТНЫЕ ШТОРКИ И МОДАЛКИ (ПЛАНИРОВАНИЕ И СМЕТЫ)                         │
│ • Помощник планов лечения: 3 варианта (Эконом, Оптимум, Премиум)                       │
│ • Контекстный Copilot Studio: диалог с врачом и ReAct-цепочки по клиническому случаю   │
│ • Подготовка памяток для пациента (мессенджеры и печать A4)                            │
└─────────────────────────────────────────┬──────────────────────────────────────────────┘
                                          │ Фоновые асинхронные задачи
┌─────────────────────────────────────────▼──────────────────────────────────────────────┐
│ УРОВЕНЬ 3: ФОНОВЫЙ БЭК-ОФИС (РЕГИСТРАТУРА И ДИАГНОСТИКА)                               │
│ • Анализ прицельных снимков (RVG), ОПТГ и КЛКТ (в т.ч. Vision-каскад с сервера)        │
│ • Оценка риска неявки пациента по реальной истории визитов                             │
│ • Пакетный импорт и сопоставление CSV/XLSX-прайс-листов с каталогом услуг              │
│ • Триаж входящих обращений из каналов связи (Telegram, WhatsApp, MAX)                  │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## ⚡ 2. ГИБРИДНЫЙ ПАЙПЛАЙН: 7-GATES CLINICAL TRIAGE, LOCAL HEURISTICS & CLOUD LLM FAILOVER

Для обеспечения отказоустойчивости, соблюдения Mandate 8e (Zero Blocking) и защиты бюджета токенов внедрен строгий двухуровневый шлюз:

```
                  ┌─────────────────────────────────────────┐
                  │   Входящий текст / Голосовая диктовка   │
                  └────────────────────┬────────────────────┘
                                       │
                                       ▼
                  ┌─────────────────────────────────────────┐
                  │ 1. ДЕТЕРМИНИРОВАННЫЙ ЛОКАЛЬНЫЙ АЛГОРИТМ │
                  │  (Local NLP / Regex / Грамматика FDI)   │
                  │  Время отклика: < 5 мс | Затраты: 0 ₽   │
                  └────────────────────┬────────────────────┘
                                       │
                         Успешно извлечены сущности?
                                ╱             ╲
                            ДА ╱               ╲ НЕТ / Сложный контекст
                              ▼                 ▼
             ┌────────────────────────┐  ┌───────────────────────────────────┐
             │ Применение в CRM Store │  │ 2. ОБЛАЧНЫЙ ИИ-ИНФЕРЕНС (LLM POOL) │
             │   (useVisitStore / DB) │  │  Multi-Key Failover Gemini / OpenAI│
             └────────────────────────┘  │  Анализ контекста, EBM-синтез    │
                                         └──────────────────┬────────────────┘
                                                            │
                                                            ▼
                                         ┌───────────────────────────────────┐
                                         │ Вызов инструментов Dental Tools   │
                                         │ с валидацией Chairside Sentinel   │
                                         └───────────────────────────────────┘
```

### Ключевые файлы реализации:
- **`packages/shared/src/ai/clinicalTriageEngine.ts`**: 7-ступенчатый движок триажа (`evaluateClinicalTriage`) и фильтр вывода (`sanitizeClinicalAiOutput`).
- **`packages/shared/src/ai/dentalStylesAndPhonetics.ts`**: 3 стиля общения врача (`STYLE_PROMPTS`), реакция на критику снимков, фонетический маппинг брендов (`PHONETIC_BRAND_MAP`) и черный список токсичных препаратов (`WITHDRAWN_DRUGS_AND_PRACTICES`).
- **`packages/shared/src/ai/clinicalCognitiveCore.ts`**: 21 закон Мастер-матрицы клинического мышления, расчет анестезии и протоколы ESE/СтАР.
- **Локальные парсеры намерений** (`apps/web/src/lib/`; прежний `aiOrchestrator.ts` удалён): проверяют `smartBookingParser.ts`, `smartPatientParser.ts`, `smartVisitParser.ts`, `smartPriceParser.ts`.
- **`apps/api/src/ai/dictationParser/index.ts`**: Канонический бэкендовый детерминированный разбор диктовок и речи у кресла.
- **`apps/api/src/ai/router/keyPoolManager.ts`**: Ротационный пул API-ключей Google Gemini с автоматическим обходом лимитов (`429 RateLimit`) и падением в резервные провайдеры.

---

## 3. Инструментальный харнесс (`dentalToolsRegistry` — динамический реестр)

Единый реестр инструментов собирается динамически в `apps/api/src/ai/dentalTools/index.ts` (функция `getDentalTools(runtimeMode)` фильтрует схемы по среде `web_browser` | `desktop_native` | `android_capacitor`, а мета-поиск `crm_discover` / `crm_call` открывает операции по доменам CRM через Okapi BM25 с проверкой RBAC и `solo_doctor`).

> **Принцип Part 20 (Timeless Server-Driven Runtime):** точное число инструментов и доменов не фиксируется в промптах и клиентском UI — актуальный состав и схемы отдаются с сервера в рантайме (`dentalToolsRegistry`, `apps/api/src/ai/dentalTools/crmCoreMetaTools.ts`, `GET /api/ai/model-manifest`).

### Основные группы инструментов (`apps/api/src/ai/dentalTools/`):

| Категория | Канонические инструменты (`toolName`) | Назначение | Уровень доступа / Подтверждение |
|---|---|---|---|
| **Планирование и поиск** | `manage_task_plan`, `crm_discover`, `crm_call`, `mcp_gateway`, `mobile_ops` | Многошаговый план, BM25-поиск операций CRM, шлюз к MCP-серверам и мобильным действиям | Зависит от целевой операции и RBAC |
| **Клинический** | `patient_search`, `get_patient_emr_and_odontogram`, `search_clinic_services_and_prices`, `generate_clinical_protocol_entry`, `translate_patient_complaint`, `compare_dental_materials`, `multidisciplinary_concilium` | Чтение ЭМК и прейскуранта, дневник приёма, перевод жалоб в МКБ-10, сравнение материалов и междисциплинарный разбор | Read-Only (калькуляторы токсичности анестезии и бланки `043/у` снесены по мандатам `8x`/`8y`) |
| **Мутации CRM** | `update_tooth_status`, `record_treatment`, `create_appointment`, `update_appointment_status_or_reschedule`, `create_invoice_draft`, `print_document`, `manage_patient`, `manage_treatment_plans`, `manage_billing_and_cashbox`, `manage_documents_and_consents`, `manage_inventory_and_lab`, `manage_clinical_specialties`, `manage_staff_and_analytics`, `manage_communications`, `manage_clinic_settings_and_catalog` | Изменения одонтограммы, визитов, расписания, счетов, кассы, склада, лаборатории, документов и настроек | State Mutation (двухфазное подтверждение по `trustLevel` и `HARD_LOCK` для денег/удалений/внешних отправок) |
| **Настройка и миграция** | `configure_clinic_setup`, `import_clinic_data_file`, `migration_*` | Настройка клиники, импорт CSV/XLSX/JSON и конвейер миграции данных | State Mutation / Dry-Run |
| **Рабочая станция (`desktop_native`)** | `read_clinical_file`, `read_local_clinical_file`, `write_clinical_file`, `replace_file_content`, `search_workstation_files`, `list_patient_study_directory`, `open_patient_dropzone_folder`, `run_workstation_command`, `manage_task`, `schedule`, `launch_workstation_app`, `capture_workstation_screen`, `call_local_mcp_tool`, `list_local_mcp_tools`, `read_local_mcp_resource`, `desktop_windows`, `desktop_clipboard`, `desktop_input`, `desktop_ui_tree`, `desktop_processes`, `desktop_system_status` | Работа с ФС, снимками, процессами, окнами, буфером, UIA и локальным MCP-мостом оборудования | Только `desktop_native` (в вебе и Android возвращается `DESKTOP_DENIED`) |

*(Удалённые легаси-имена `calculateAnesthesiaTool` и `generateForm043Tool` в `apps/api/src/` отсутствуют; старые псевдонимы формы `generate_form_043` в `normalizeToolName` сводятся к `generate_clinical_protocol_entry`.)*

### Двухфазное подтверждение (`Two-Phase Execution Guard`):
Фронтенд Copilot (`apps/web/src/components/copilot/`, `copilotStore.ts`; прежнего `copilotActionRunner.ts` нет) перехватывает вызовы со статусом `destructive: true`. В интерфейсе появляется нативная плашка подтверждения:
```tsx
// Карточка подтверждения в чате ассистента
<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-card)] p-3">
  <div className="text-xs font-semibold text-[var(--ink)]">Требуется подтверждение врача:</div>
  <div className="text-xs text-[var(--muted)]">{toolCall.titleRu}</div>
  <div className="mt-2 flex gap-2">
    <button onClick={() => confirmToolCall(toolCall.callId)} className="h-8 rounded-lg bg-[var(--teal)] px-3 text-xs font-medium text-white">
      ✓ Подтвердить
    </button>
    <button onClick={() => rejectToolCall(toolCall.callId)} className="h-8 rounded-lg border border-[var(--line)] px-3 text-xs text-[var(--muted)]">
      ✕ Отклонить
    </button>
  </div>
</div>
```

---

## 4. Фоновый клинический контроль (проактивные оповещения)

*(Прежний каталог `apps/api/src/services/agent/chairsideSentinel/` снесён; проактивные карточки и проверки живут в `apps/api/src/db/schema/aiOps.ts` — таблица `proactive_clinical_alerts`, а также в `apps/api/src/routes/agent/agentProactiveAndNudgeRoutes.ts`.)*

Инварианты поведения у кресла (мандаты `8e`, `8y`):
1. Спокойное отображение соматики и аллергий только если они заполнены в карте (без блокирующих алертов и калькуляторов токсичности анестезии).
2. Физиологическая норма по умолчанию занимает 0px шума.
3. Перевод выполненных манипуляций в позиции прейскуранта и структурированный дневник визита без бюрократических шифров в UI.

---

## 🎙️ 5. РЕЧЕВОЙ СТЕНОГРАФИСТ ПРИЁМА (CHAIRSIDE VOICE STENOGRAPHER)

Специализированный контур бесконтактной работы врача в перчатках:

1. **Грамматика зубов FDI SSOT (`packages/shared/src/ai/toothGrammarSsot.ts`)**:
   - Распознавание русской медицинской речи: «шестнадцать кариес медиальная», «сорок семь пульпит каналы обработаны», «два один скол коронки».
   - Нормализация поверхностей зуба: `M` (медиальная), `O` (окклюзионная), `D` (дистальная), `B` (вестибулярная), `L` (язычная/небная).
2. **Аудио-шлюз AssemblyAI / Whisper (`apps/api/src/speech/gateway/assemblyAiClient.ts`)**:
   - Потоковая передача аудиофайлов через WebSocket с шумоподавлением звуков стоматологического наконечника и слюноотсоса.
3. Бесшовная вставка в ЭМК:
   - Распарсенный текст автоматически заполняет поля жалоб, объективного статуса и выполненного лечения без ручного переключения вкладок.

---

## 📋 6. КОПАЙЛОТ ПЛАНОВ ЛЕЧЕНИЯ (TREATMENT PLAN COPILOT)

Модуль планирования (`apps/web/src/services/ai/treatmentPlanCopilot.ts` и `apps/api/src/ai/treatmentPlanPersonalize.ts`):

1. Генерация 3 тарифов лечения:
   - Эконом: Базовые функциональные протоколы (металлокерамика, стандартные композиты, открытый синус-лифтинг с отечественными биоматериалами).
   - Оптимум (Канонический стандарт): Диоксид циркония, премиальные имплантаты, послойная эстетическая реставрация.
   - Премиум: E.max виниры, навигационная хирургия по хирургическим шаблонам 3D, цифровой дизайн улыбки (DSD).
2. Прозрачность ценообразования:
   - Все расчеты ведутся строго в целых копейках (`amountKopecks`), исключая ошибки округления с плавающей точкой.
3. Пациентская персонализация:
   - Автоматическое очищение плана от пугающих пациента микро-расходников (валики, коффердам, перчатки) при сохранении их в технической карте списания склада (BOM).

---

## 🩻 7. АНАЛИЗАТОР СНИМКОВ (IMAGING AI ANALYSIS)

Интеграция с радиологическим модулем (`apps/api/src/ai/visiograph.ts`, `visionAnalyzer.ts`):

1. Радиовизиография (RVG):
   - Автоматическое определение периапикальных деструктивных изменений кости (гранулемы, радикулярные кисты).
   - Контроль плотности обтурации корневых каналов гуттаперчей до физиологического апекса (индекс дефекта обтурации).
2. **3D КЛКТ MPR Viewer (`ImagingView.tsx`)**:
   - Измерение плотности костной ткани по шкале Хаунсфилда (HU) в зоне планируемой имплантации.
   - Детекция нижнечелюстного канала (n. alveolaris inferior) и дна гайморовой пазухи с предупреждением о риске перфорации.
3. Хранение в БД:
   - Результаты аннотаций сохраняются в таблицу `imagingAnnotations` с привязкой к координатам среза и номеру зуба FDI.

---

## 8. Схема данных в PostgreSQL 18 (живые таблицы)

Точные определения таблиц находятся в файлах `apps/api/src/db/schema/copilot.ts`, `apps/api/src/db/schema/aiOps.ts` и `apps/api/src/db/schema/imaging.ts` (ниже приведён краткий индекс без дублирующего SQL):

| Таблица PG18 | Файл схемы Drizzle | Назначение |
|---|---|---|
| `copilot_sessions` | `apps/api/src/db/schema/copilot.ts` | Сессии диалога, `last_seq`, `hlc_ts`, `run_status`, `tainted_labels` |
| `copilot_messages` | `apps/api/src/db/schema/copilot.ts` | Сообщения диалога, `seq`, `device_id`, `runtime_mode`, `tool_calls` |
| `copilot_event_log` | `apps/api/src/db/schema/copilot.ts` | Append-only журнал событий кросс-девайс синхронизации (`afterSeq`) |
| `copilot_pending_actions` | `apps/api/src/db/schema/copilot.ts` | Двухфазные подтверждения инструментов |
| `copilot_hitl_cards` | `apps/api/src/db/schema/copilot.ts` | Карточки подтверждения черновиков ответов во входящих каналах |
| `ai_usage_ledger` | `apps/api/src/db/schema/aiOps.ts` | Учёт вызовов, токенов, `estimated_cost_kopecks` (`BIGINT`), `routing_tier`, `privacy_mode` |
| `proactive_clinical_alerts` | `apps/api/src/db/schema/aiOps.ts` | Проактивные клинические оповещения |
| `ai_jobs`, `imaging_annotations`, `radiology_ai_findings`, `radiology_ai_reports` | `apps/api/src/db/schema/imaging.ts` | Задания распознавания, аннотации снимков и отчёты анализа |

*(Старые имена из раннего черновика `ai_recognition_jobs` и `ai_telemetry_logs` в текущей схеме Drizzle отсутствуют; их место заняли `ai_jobs` и `ai_usage_ledger`.)*

---

## 8.1. Канонический хост копайлота и кокпита

1. Единый хост и шторка (`CopilotGlobalHost`, `CopilotStudioModal`, `ChairsideCopilotHUD`):
   - `apps/web/src/components/copilot/CopilotGlobalHost.tsx` (`163L`), `CopilotStudioModal.tsx` (`27L`) и `ChairsideCopilotHUD.tsx` (`698L`) — единая точка входа ассистента (всего `149` prod `.ts/.tsx` файлов в `apps/web/src/components/copilot/`).
   - Устаревший `styles/copilotTrigger.css` удалён; стили разложены по `apps/web/src/components/copilot/hudStyles/`, `actionStyles/` и `cardsStyles/`.
   - На мобильных (`<=768px`) используется `BottomSheetSurface` (`rounded-t-[24px]`, тач-цели `>=44px`).

2. Двухфазное подтверждение (`CopilotActionConfirm`):
   - Определяется `trustLevel` и политикой `HARD_LOCK` (реальные деньги/возвраты, необратимое удаление, внешние отправки, настройки/права и `tainted` сессии); чтение и обычные черновики не блокируют врача.

---

## 8.2. Серверные роуты Fastify (`apps/api/src/routes/agent/`)

Актуальные файлы плагинов Fastify (прежние `actionRoutes.ts`, `proactiveRoutes.ts`, `actionConfirmationHandler.ts`, `clinicalToolRoutes.ts`, `proactiveStreamRoutes.ts`, `daemonSchedulerRoutes.ts`, `clinicalFallbackRouter.ts`, `geminiFormatter.ts` и `aiRbacGuard.ts` в дереве `apps/api/src/` отсутствуют):
- `apps/api/src/routes/agent/agentChatRoutes.ts` — диалог, потоковый SSE и выбор `runtimeMode`.
- `apps/api/src/routes/agent/agentToolsAndActionRoutes.ts` (`358L`) — каталог инструментов, запуск и двухфазные подтверждения (`defineStreamRoute`).
- `apps/api/src/routes/agent/agentProactiveAndNudgeRoutes.ts` (`742L`) — проактивные оповещения, очереди и nudge-карточки.
- `apps/api/src/routes/agent/agentSettingsAndMemoryRoutes.ts` — настройки, `trustLevel` и память врача.
- `apps/api/src/routes/agent/agentC1C4Routes.ts` — навыки, правила, хуки и MCP-конфигуратор.
- `apps/api/src/routes/agent/agentV2V5BrainRoutes.ts` — расширенный контур когнитивных маршрутов.
- `apps/api/src/routes/agent/copilotByokVault.ts` — хранилище ключей клиники.
- Права проверяются через общий реестр `PERMISSIONS` (`apps/api/src/security/permissionsModules/`), а инструменты прейскуранта лежат в `apps/api/src/ai/dentalTools/databaseModules/servicePriceListTool.ts`.
- Исторические визуальные доказательства: `docs/proofs/copilot_ai/` (`7` PNG).

---

## 🧠 8.3. ЛОГИЧЕСКИЙ КРИТИК ОПЕРАЦИОННОЙ РЕАЛЬНОСТИ И МАТРИЦА 5 НЕУДОБНЫХ ВОПРОСОВ (МАНДАТ 8av)

Перед написанием любого кода, проектированием экранов или утверждением ответов ассистент и инженер ОБЯЗАНЫ провести автономный контр-допрос по 5 осям:
1. Пакетные макро-потоки вместо поштучных шагов: врач отмечает группу находок на формуле, ассистент формирует комплексный пакет (дневник приёма + смета) с одной кнопкой утверждения.
2. Инверсия 99% нормы и 1% патологий (Zero-Noise Invariant): Здоровые состояния занимают ровно 0px площади (`return null`). Запрещен визуальный мусор вида «аллергий не обнаружено» у здоровых пациентов.
3. Сквозной естественный ввод (голос, свободный текст) вместо кликабельного рабства: Автоматический разбор свободной клинической речи в одонтограмму, дневник и кассу.
4. Полная гидратация состояния без пустых экранов и амнезии: Мгновенное слияние данных визита и долговременной одонтограммы пациента при открытии шторки.
5. Принцип анти-цербера: Главная кнопка действия всегда кликабельна без блокировок из-за второстепенных полей.

---

## 8.4. Серверный манифест моделей, очистка рассуждений и ротация ключей (Part 20)

1. **Серверная маршрутизация без хардкода в промптах и UI (`apps/api/src/ai/modelManifestV2.ts`):**
   - Актуальные профили моделей (тяжёлое рассуждение/зрение, быстрый профиль у кресла, быстрый триаж, opt-in `rf_only` и локальные self-hosted модели) живут в серверном манифесте и отдаются клиенту через `GET /api/ai/model-manifest` с горячим обновлением (`ETag`, без рестарта и пересборки).
   - В системных промптах (`apps/api/src/ai/harness/systemPromptBuilder.ts`) и клиентском UI запрещено зашивать имена/версии конкретных моделей и фиксированные счётчики инструментов.
2. **Изоляция и очистка Chain-of-Thought (`stripReasoning`):**
   - Исключена утечка тегов `<think>...</think>`, `<thought>...</thought>`, `<reasoning>...</reasoning>` в пользовательский интерфейс.
   - `StreamingReasoningFilter` разделяет поток в реальном времени: размышления уходят в `thought_delta`, а чистый ответ — в `text_delta`.
   - `generateStructuredJson` очищает текст от CoT перед валидацией JSON по Zod-схеме.
3. Пулы ключей и защита от ограничений (`keyPoolManager.ts`):
   - Экспоненциальный бэкофф при `429`: $60\text{с} \times 2^{(failures - 1)}$ до 16x.
   - Переключение на следующий свободный ключ из пула при `429` без остановки интерфейса.
   - Разделение ошибок `402`: при исчерпании квоты модели временно ставится пауза на модель, а API-ключ остаётся активным для других моделей.

---

## 9. Связанные документы

Архитектура связана со следующими документами проекта:
- **[THE_HAMMER_MASTER_PROMPT.md](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)** — Разделы VII, XI, XIV: Приоритет автономии врача, ЦРМ != симулятор реальности, суверенитет соло-врача.
- **[AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)** — Высшая конституция правил и 15 законов мышления модели.
- **[ai_assistant.md](file:///C:/Clinic_MVP/dental-crm/.agents/rules/ai_assistant.md)** — Проектные правила мудрого соло-ассистента DENTE у кресла врача.
- **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Клинический движок правил и прейскурант медицинских услуг.
- **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** — Реестр клинических протоколов ЭМК (SOAP).
- **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Каталог Fastify-маршрутов домена `/api/ai/*`.
- **[UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md)** — Стандарты выкатных шторок (Drawers) и отсутствие блокирующих модалок.
- **[DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md)** — Реестр таблиц `ai_recognition_jobs` и `imaging_annotations`.
