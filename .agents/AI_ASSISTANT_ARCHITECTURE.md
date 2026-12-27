# 🏛️ АРХИТЕКТУРА И ИНСТРУМЕНТАЛЬНЫЙ ХАРНЕСС ИИ-АССИСТЕНТА DENTE (AI HARNESS & ARCHITECTURE SPECIFICATION)

> 🧭 **Навигация:** [🗺️ Главный Индекс (.agents/INDEX.md)](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [📜 Конституция ИИ-Правил (.agents/AI_ASSISTANT_RULES.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md) | [🎙️ Стенографист и Sentinel (.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_CHAIRSIDE_SENTINEL.md) | [⚡ Спецификация Харнесса (.agents/AI_ASSISTANT_HARNESS_SPEC.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_HARNESS_SPEC.md) | [🛠️ Реестр 29 Инструментов (.agents/AI_ASSISTANT_TOOL_REGISTRY.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_TOOL_REGISTRY.md) | [🖥️ Десктопный Харнесс и MCP (.agents/AI_ASSISTANT_DESKTOP_MCP.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_DESKTOP_MCP.md) | [🐝 Мультиагентный рой (.agents/AI_ASSISTANT_SUBAGENT_SWARM.md)](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_SUBAGENT_SWARM.md) | [⚙️ Правила ИИ (rules/ai_assistant.md)](file:///C:/Users/Admin/.gemini/config/rules/ai_assistant.md) | [🔨 ВЫСШАЯ КОНСТИТУЦИЯ (THE_HAMMER_MASTER_PROMPT.md)](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md) | [🏗️ Общая Архитектура (.agents/ARCHITECTURE.md)](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md)  
> Канонический статус: Центральная техническая спецификация когнитивного ядра, агентного харнесса, протоколов диктовки, арсенала стоматологических инструментов и интеграционных шин искусственного интеллекта в DENTE Dental CRM.

---

## 🏛️ 1. ОБЩИЙ АРХИТЕКТУРНЫЙ ЛАНДШАФТ И 3 КОНТУРА ВЗАИМОДЕЙСТВИЯ

ИИ в DENTE не является внешней изолированной «игрушкой» или чат-ботом на отдельной странице. Он глубоко интегрирован во все 3 слоя взаимодействия клиники по принципу 3-Tier Interaction Doctrine (`.agents/UI_STANDARDS.md`):

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ TIER 1: HOT PATH / CHAIRSIDE COCKPIT (0–1 КЛИК / ВРАЧ У КРЕСЛА)                         │
│ • Голосовой стенографист диктовки зубной формулы FDI (11–48 / 51–85) и SOAP дневника    │
│ • Автоматический расчёт дозировок анестетиков по массе тела и соматике (артикаин/адреналин)│
│ • Фоновый мониторинг рисков Chairside Sentinel (аллергии, стоп-факторы, норма в 1 клик) │
│ • Быстрый кассовый чек с формированием пакета услуг из прейскуранта          │
└─────────────────────────────────────────┬──────────────────────────────────────────────┘
                                          │ Двухсторонний контекстный снепшот
┌─────────────────────────────────────────▼──────────────────────────────────────────────┐
│ TIER 2: WARM CONTEXT / COPILOT DRAWERS & MODALS (1 КЛИК / ПЛАНИРОВАНИЕ И СМЕТЫ)         │
│ • TreatmentPlanCopilot: Генерация 3 сценариев (Эконом, Оптимальный, Премиум)           │
│ • Контекстный Copilot Drawer: Интерактивный диалог с врачом по клиническому случаю    │
│ • Валидация протоколов эндодонтии и ортопедии с детекцией слепых зон и рисков          │
│ • Персонализация пост-визитных памяток для пациента (Telegram / печать)                │
└─────────────────────────────────────────┬──────────────────────────────────────────────┘
                                          │ Фоновые асинхронные задачи
┌─────────────────────────────────────────▼──────────────────────────────────────────────┐
│ TIER 3: COLD BACKOFFICE / RECEPTION & RADIOLOGY (ФОН / РЕГИСТРАТУРА И ДИАГНОСТИКА)     │
│ • Распознавание радиовизиограмм (RVG) и томограмм КЛКТ (детекция кариеса, апексов)     │
│ • Предиктивный скоринг риска неявки пациента (No-Show Risk Engine по реальной истории)  │
│ • Интеллектуальный импорт и матчинг Excel-прайс-листов с каталогом услуг     │
│ • Интеллектуальный триаж входящих обращений в мессенджерах (Telegram, WhatsApp, MAX)    │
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

## 🛠️ 3. ИНСТРУМЕНТАЛЬНЫЙ ХАРНЕСС (DENTAL TOOL ARSENAL — 29 ИНСТРУМЕНТОВ)

Единый реестр стоматологических и системных инструментов определен в `apps/api/src/ai/dentalTools/index.ts`. Инструменты строго типизированы через схемы Zod / OpenAI Function Calling.

### Реестр инструментов по категориям:

| Категория | Имя инструмента (`toolName`) | Назначение | Уровень доступа / Деструктивность |
|---|---|---|---|
| **Клинический** | `calculateAnesthesiaTool` | Расчет предельных карпул артикаина/мепивакаина по массе и соматике | Read-Only (Безопасно) |
| **Клинический** | `checkSomaticRisksTool` | Проверка аллергий, стоп-факторов и лекарственных взаимодействий | Read-Only (Безопасно) |
| **Клинический** | `chairsideEmergencyTool` | Алгоритмы неотложной помощи у кресла (анафилаксия, коллапс, токсичность) | Read-Only (Безопасно) |
| **Клинический** | `getPatientEmrTool` | Чтение истории визитов, аллергостатуса и зубов из ЭМК | Read-Only (Безопасно) |
| **Клинический** | `generateForm043Tool` | Генерация дневника первичного/повторного приёма по стандарту SOAP | Read-Only (Безопасно) |
| **Клинический** | `translatePatientComplaintTool` | Перевод обывательской жалобы пациента на строгий диагноз МКБ-10 | Read-Only (Безопасно) |
| **Клинический** | `compareDentalMaterialsTool` | Сравнение физико-химических свойств пломбировочных и костных материалов | Read-Only (Безопасно) |
| **Клинический** | `multidisciplinaryConciliumTool` | Симуляция междисциплинарного консилиума (терапевт + ортопед + хирург) | Read-Only (Безопасно) |
| **Клинический** | `searchServicesTool` | Поиск услуг в прейскуранте клиники и справочнике услуг | Read-Only (Безопасно) |
| **CRM** | `updateToothStatusTool` | Обновление клинического состояния зуба в одонтограмме | **State Mutation (Требует подтверждения)** |
| **CRM** | `createAppointmentTool` | Создание слота записи пациента в сетке расписания | **State Mutation (Требует подтверждения)** |
| **CRM** | `createInvoiceDraftTool` | Формирование черновика счета и кассового чека | **State Mutation (Требует подтверждения)** |
| **CRM** | `printDocumentTool` | Отправка бланка (ИДС, договор, акт) на печать | **State Mutation (Требует подтверждения)** |
| **Рабочая станция** | `readClinicalFileTool` | Чтение локального протокола/DICOM со срезом строк (`startLine`, `endLine`) | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `writeClinicalFileTool` | Безопасная запись выписок, протоколов и бинарных снимков | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `listPatientStudyDirectoryTool`| Листинг папки снимков пациента с авто-классификацией модальностей | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `openPatientDropzoneFolderTool`| Открытие папки снимков пациента в Проводнике Windows | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `runWorkstationCommandTool` | Выполнение команд с `WaitMsBeforeAsync` и уходом в фон | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `manageTaskTool` | Менеджер фоновых задач (`list`, `status`, `kill`, `send_input`) | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `scheduleTool` | Планировщик однократных таймеров и периодических cron-задач | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `launchWorkstationAppTool` | Запуск Romexis, EzDent, EasyDent, Sidexis, 3Shape, Exocad | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `captureWorkstationScreenTool` | Захват снимка экрана или ROI датчика для мультимодального анализа | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `callLocalMcpToolTool` | Вызов инструментов локальных серверов MCP (Атол, Штрих-М, TWAIN) | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `listLocalMcpToolsTool` | Каталог доступных локальных инструментов оборудования MCP | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `readLocalMcpResourceTool` | Чтение телеметрии и ресурсов локального оборудования MCP | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `searchWorkstationFilesTool` | Поиск файлов по glob, regex или расширению в каталогах клиники | Системный вызов (`desktop_native`) |
| **Рабочая станция** | `configureClinicSetupTool` | Настройка параметров клиники, путей к оборудованию и системных интеграций | **State Mutation (Требует подтверждения)** |
| **Рабочая станция** | `importClinicDataFileTool` | Импорт прейскурантов, номенклатуры или остатков склада из CSV/XLSX/JSON | **State Mutation (Требует подтверждения)** |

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

## 🛡️ 4. CHAIRSIDE SENTINEL ENGINE (СТРАЖ БЕЗОПАСНОСТИ У КРЕСЛА)

Фоновый страж безопасности реализован в виде декомпозированного графа правил `apps/api/src/services/agent/chairsideSentinel/`:

1. **`allergyAndDrugRules.ts`**:
   - Контроль перекрестной аллергии между бета-лактамами (пенициллины, цефалоспорины).
   - Запрет НПВП (аспирин, кеторолак) при язвенной болезни в фазе обострения и дефектах гемостаза.
   - Запрет адреналиносодержащих анестетиков (1:100 000) при некомпенсированной артериальной гипертензии, феохромоцитоме и тиреотоксикозе (автоматическая рекомендация: Мепивакаин 3% без вазоконстриктора).
2. **`somaticGuardRules.ts`**:
   - Оценка рисков дентальной имплантации при сахарном диабете (уровень HbA1c > 7.5% требует предварительной компенсации у эндокринолога).
   - Риск бисфосфонатного остеонекроза челюсти (MRONJ) при приеме золедроновой кислоты или деносумаба.
   - Физиологическая норма по умолчанию (`NORM_SOMATIC_MARKERS`): если соматический анамнез пуст или отмечен флаг «Здоров», система выставляет статус «✓ Соматически сохранен» без вывешивания красных алертов.
3. **`protocolCompletenessRules.ts`**:
   - Автоматическая трансляция манипуляций в позиции прейскуранта клиники (например: `A16.07.002.001` — Наложение пломбы светового отверждения).
   - Генерация клинического протокола медицинской карты (ЭМК) по стандарту SOAP (Subjective, Objective, Assessment, Plan).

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

## 🗄️ 8. СХЕМА ДАННЫХ И ТЕЛЕМЕТРИЯ (POSTGRESQL 18)

Вся активность ИИ персистируется в PostgreSQL 18 для обеспечения прозрачного клинического и финансового аудита:

```sql
-- Таблица сессий ИИ-Копайлота
CREATE TABLE copilot_sessions (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id),
    doctor_id UUID REFERENCES staff(id),
    patient_id UUID REFERENCES patients(id),
    title VARCHAR(255) NOT NULL DEFAULT 'Сессия приёма',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Таблица сообщений диалога и ReAct-трейсов
CREATE TABLE copilot_messages (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    session_id UUID NOT NULL REFERENCES copilot_sessions(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL, -- 'user', 'assistant', 'system'
    content TEXT NOT NULL,
    thoughts JSONB,
    tool_calls JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Таблица Human-in-the-Loop (HitL) карточек проактивных предложений
CREATE TABLE copilot_hitl_cards (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id),
    patient_id UUID REFERENCES patients(id),
    visit_id UUID REFERENCES visits(id),
    doctor_id UUID REFERENCES staff(id),
    category VARCHAR(50) NOT NULL, -- 'clinical_soap', 'sanpin_kraft', 'billing_anomaly', 'recall_gap'
    title VARCHAR(255) NOT NULL,
    description TEXT,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(30) NOT NULL DEFAULT 'pending', -- 'pending', 'approved', 'rejected'
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

-- Таблица отложенных действий и двухфазного подтверждения
CREATE TABLE copilot_pending_actions (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    session_id UUID REFERENCES copilot_sessions(id) ON DELETE CASCADE,
    tool_name VARCHAR(100) NOT NULL,
    payload JSONB NOT NULL,
    requires_confirmation BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(30) NOT NULL DEFAULT 'pending', -- 'pending', 'confirmed', 'cancelled'
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Таблица заданий распознавания ИИ
CREATE TABLE ai_recognition_jobs (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id),
    patient_id UUID REFERENCES patients(id),
    imaging_study_id UUID REFERENCES imaging_studies(id),
    job_type VARCHAR(50) NOT NULL, -- 'rvg_caries', 'cbct_bone_density', 'dictation_emk'
    status VARCHAR(30) NOT NULL DEFAULT 'pending', -- 'pending', 'processing', 'completed', 'failed'
    input_payload JSONB NOT NULL,
    result_payload JSONB,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Таблица телеметрии и аудита вызовов LLM
CREATE TABLE ai_telemetry_logs (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id),
    staff_id UUID REFERENCES staff(id),
    prompt_tokens INT NOT NULL,
    completion_tokens INT NOT NULL,
    model_name VARCHAR(100) NOT NULL,
    latency_ms INT NOT NULL,
    endpoint VARCHAR(100) NOT NULL,
    has_clinical_alert BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 🧭 8.1. КАНОНИЧЕСКИЙ SSOT КЛИНИЧЕСКОГО КОПАЙЛОТА И КОКПИТА (MANDATES 8b, 8e, 8al, 8bf)

1. **Единый канонический SSOT хоста и шторки (`CopilotGlobalHost`, `CopilotStudioModal`, `ChairsideCopilotHUD`):**
   - Устранен архитектурный дубликат: устаревший каталог `apps/web/src/components/ai/` (включая `DentalAgentCockpit.tsx` и `dentalAgentCockpitLogic.ts`) и легаси-сервисы `apps/web/src/services/ai/assistant/` физически искоренены из репозитория (`git rm`).
   - `CopilotGlobalHost.tsx` (в `AppShell.tsx:368`) является единственной точкой входа и плавающей кнопкой вызова ассистента в клинической системе.
   - Студия копайлота (`CopilotStudioModal.tsx`) и кресельный кокпит (`ChairsideCopilotHUD.tsx`) реализуют суверенный интерфейс solo-ассистента: эргономичные Bottom Sheets на смартфонах (390×844) со скруглением 24px, тактильным Drag Handle 36×5px и тач-таргетами $\ge 44$px по Apple HIG.
   - Стили триггера вынесены в чистый модуль `styles/copilotTrigger.css` без деструктивных перезаписей.

2. **Сужение 2-фазного Guard (`CopilotActionConfirm`) по Мандату 8e:**
   - 2-фазный барьер подтверждения ограничен СТРОГО деструктивными операциями (удаление зуба, списание кассы, аннулирование чека).
   - Врачебные протоколы (дневник приёма / ЭМК, назначение услуг из прейскуранта, расчет смет) применяются мгновенно в 1 клик как черновики без блокирующих подтверждений.

3. Модульная архитектура и здоровый бюджет строк (целевой 200–300 строк):
   - Компоненты копайлота структурированы в связные функциональные модули (целевой диапазон 200–300 строк, максимум $\le 500$ строк для сложных панелей).
   - Запрещен искусственный «файловый шредер» (микрофрагментация логики на микро-файлы <100 строк), сохраняя целостность стейта и читаемость кода.

---

## ⚡ 8.2. СЕРВЕРНЫЙ РАНТАЙМ FASTIFY И ИНСТРУМЕНТАЛЬНЫЕ МОДУЛИ (МАНДАТЫ 8b, 8ap, 8an)

1. Декомпозиция Fastify-контроллеров Copilot (Мандат 8b):
   - **`actionRoutes.ts` (121 строка)**: Тонкий роутер подтверждения действий врача, делегирующий исполнение в специализированные модули:
     * `actionConfirmationHandler.ts` (224 строки) — Двухфазный барьер подтверждения, сессионная история и ReAct Stream Closure.
     * `clinicalToolRoutes.ts` (158 строк) — Прямые вызовы инструментов дневника приёма, рецептов, 3-уровневых планов и аудита лекарственных взаимодействий (DDI).
   - **`proactiveRoutes.ts` (18 строк)**: Мастер-плагин, объединяющий фоновую реактивность и демоны:
     * `proactiveStreamRoutes.ts` (397 строк) — Постоянный SSE-хаб, очереди HitL-карточек, триаж и 1-клик аппрув/реджект.
     * `daemonSchedulerRoutes.ts` (189 строк) — Планировщик демонов (ZTL Look-Ahead, EMR Savior, Retention Hunter, Gap-Filler) и запуск Autonomous ReAct Engine.

2. Очищение от бюрократических приказов и точный биллинг (Мандат 8ap):
   - Канонический прейскурант переведён на чистый доменный язык: `priceCatalogServices.ts` с обязательной фиксацией стоимости в целочисленных копейках (`priceKopecks`, `BIGINT`).
   - Добавлены канонические стоматологические инструменты: `get_patient_outpatient_record`, `calculate_services_estimate`, `draft_soap_diary`.
   - Устранён баг ложного перехвата в `clinicalFallbackRouter.ts`: удалено голое слово «статус», блокировавшее проверку кассовой смены `crm.check_cashier_shift`.

3. Верификация и машинные гейты (October 2026 Audit):
   - Ликвидация RBAC 403 Forbidden: Права `agent.read`, `agent.write`, `workstation.read`, `workstation.write` зафиксированы в `aiRbacGuard.ts` и `permissions.ts` для врачебного и административного контуров.
   - Google Gemini REST ReAct Fix: В `geminiFormatter.ts` поле `functionResponse.name` строго приведено к зарегистрированному имени инструмента (`block.name`), ликвидируя `400 Invalid argument`.
   - Two-Phase Confirmation Engine: Протестирован и доказан в бою контур `POST /api/v1/copilot/confirm` со стримингом SSE `tool_confirmation_required` и мгновенной фиксацией состояния в PostgreSQL 18.
   - Сквозные Unit & E2E тесты: 62 целевых теста (`CopilotDrawer`, `ChairsideCopilotHUD`, `CopilotVoiceStenographer`, `aiRbacGuard`, `voiceAndTelephonyAutonomyInquisition`) проходят со 100% успехом (Exit Code 0).
   - 4-State Visual Proofs: 7 подтвержденных скриншотов в `docs/proofs/copilot_ai/` (PC Light/Dark 1440x900, Mobile Light/Dark 390x844 Bottom Sheet, Chairside HUD, Voice Stenographer).
   - TypeScript компиляция в скоупе агента: 0 ошибок.

---

## 🧠 8.3. ЛОГИЧЕСКИЙ КРИТИК ОПЕРАЦИОННОЙ РЕАЛЬНОСТИ И МАТРИЦА 5 НЕУДОБНЫХ ВОПРОСОВ (МАНДАТ 8av)

Перед написанием любого кода, проектированием экранов или утверждением ответов ассистент и инженер ОБЯЗАНЫ провести автономный контр-допрос по 5 осям:
1. Пакетные макро-потоки в 1 клик вместо процедурного онанизма поштучных шагов: Врач отмечает группу находок на формуле, ассистент мгновенно формирует комплексный пакет (SOAP + смета) с одной кнопкой утверждения.
2. Инверсия 99% нормы и 1% патологий (Zero-Noise Invariant): Здоровые состояния занимают ровно 0px площади (`return null`). Запрещен визуальный мусор вида «аллергий не обнаружено» у здоровых пациентов.
3. Сквозной естественный ввод (голос, свободный текст) вместо кликабельного рабства: Автоматический разбор свободной клинической речи в одонтограмму, дневник и кассу.
4. Полная гидратация состояния без пустых экранов и амнезии: Мгновенное слияние данных визита и долговременной одонтограммы пациента при открытии шторки.
5. Принцип анти-цербера: Главная кнопка действия всегда кликабельна без блокировок из-за второстепенных полей.

---

## 🔄 8.4. КАСКАДЫ МОДЕЛЕЙ, БОЕВАЯ РОТАЦИЯ КЛЮЧЕЙ И ОЧИСТКА РЕЗОНИНГА (STOMCHAT & DVACHBOT ARCHITECTURE)

Архитектура инференса DENTE CRM вобрала в себя многолетний опыт боевых систем stomchat и dvachbot:
1. Иерархический каскад LLM (`modelManifestV2.ts` `SEED_MODEL_MANIFEST_V2` + `modelCapabilitiesRegistry.ts` SSOT):
   - Smart / Reasoning / Vision: `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gpt-6.2-sol` — глубокий анализ, ортопантомограммы, хирургия.
   - Ultra-Fast Triage (`POST /v1beta/decisions`): `gemini-decision-2` → `gemini-decision-1` (`googleDecisionsClient.ts`).
   - Chairside Fast & High-Throughput: `deepseek-v4.1-flash`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`.
   - Резерв 152-ФЗ (`rf_only`, opt-in): `yandexgpt-lite`, `GigaChat-2`, `GigaChat-2-Max`, локальные Ollama/vLLM/SGLang (`localSelfHostedConfirmedRf: true`).
2. **Изоляция и выкос Chain-of-Thought (`stripReasoning`)**:
   - Исключена утечка тегов `<think>...</think>`, `<thought>...</thought>`, `<reasoning>...</reasoning>` в пользовательский интерфейс.
   - `StreamingReasoningFilter` разделяет поток в реальном времени: reasoning уходит в `thought_delta` / UI-аккордеон размышлений, а чистый ответ — в `text_delta`.
   - `generateStructuredJson` автоматически очищается от CoT перед валидацией JSON по Zod-схеме.
3. Пулы ключей и защита от банов (Key Pool Cooldown & Pacing):
   - Экспоненциальный бэкофф при 429: $60\text{с} \times 2^{(failures - 1)}$ до 16x.
   - Мгновенная ротация: при 429 запрос переключается на следующий свободный ключ из пула без падения интерфейса.
   - Разделение ошибок 402: при исчерпании бюджетного пула банится модель на 1800с, а API-ключ остается активным для других моделей.

---

## 🔗 9. ИНТЕРТЕКСТУАЛЬНЫЕ СВЯЗИ И НАВИГАЦИОННАЯ КАРТА

Данная архитектура напрямую связана со следующими документами проекта:
- **[THE_HAMMER_MASTER_PROMPT.md](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)** — Разделы VII, XI, XIV: Приоритет автономии врача, ЦРМ != симулятор реальности, суверенитет соло-врача.
- **[AI_ASSISTANT_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/AI_ASSISTANT_RULES.md)** — Высшая конституция правил и 15 законов мышления модели.
- **[ai_assistant.md](file:///C:/Clinic_MVP/dental-crm/.agents/rules/ai_assistant.md)** — Проектные правила мудрого соло-ассистента DENTE у кресла врача.
- **[CLINICAL_RULES.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_RULES.md)** — Клинический движок правил и прейскурант медицинских услуг.
- **[CLINICAL_PROTOCOLS_REGISTRY.md](file:///C:/Clinic_MVP/dental-crm/.agents/CLINICAL_PROTOCOLS_REGISTRY.md)** — Реестр клинических протоколов ЭМК (SOAP).
- **[API_ROUTES_CATALOG.md](file:///C:/Clinic_MVP/dental-crm/.agents/API_ROUTES_CATALOG.md)** — Каталог Fastify-маршрутов домена `/api/ai/*`.
- **[UI_STANDARDS.md](file:///C:/Clinic_MVP/dental-crm/.agents/UI_STANDARDS.md)** — Стандарты выкатных шторок (Drawers) и отсутствие блокирующих модалок.
- **[DATABASE.md](file:///C:/Clinic_MVP/dental-crm/.agents/DATABASE.md)** — Реестр таблиц `ai_recognition_jobs` и `imaging_annotations`.
