# Архив CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT

> **Дата архивации:** `2026-12-27` (`HEAD = 837b4754ac`, ветка `main`). Источник: [`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`](../CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md).
> **Правило сохранности:** все разделы ниже перенесены **дословно 1:1 без потери строк**. В рутинной работе архив не читать — открывать только при сверке деталей исторических срезов, DDL или полных листингов.

---

<!-- ARCHIVED_FROM: CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md:127-191 -->
> **Архивный фрагмент:** `CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`, строки `127–191` — Раздел 1. Исторический форензик-аудит живого кода (03.12.2026, HEAD = 2a1fc4585d)

## Раздел 1. Верифицированный форензик-аудит живого кода (`03.12.2026`, `HEAD = 2a1fc4585d` + `Horizon-V1`)

### 1.1. Что реально закрыто в `B5`, `Horizon-V1`, `F5` и `F6` (`[ПРОВЕРЕНО: ЗДОРОВОЕ ЯДРО, НЕ СНОСИТЬ]`)

Прямой аудит графа вызовов (`codebase-memory`: `103 671` узлов, `1 099` узлов / `3 245` рёбер в `apps/api/src/ai`) и полное чтение обновлённых модулей подтверждают, что следующие 8 слоёв представляют собой **зрелый производственный фундамент**, поверх которого (а не вместо которого!) строятся волны `V2 → V6`:

| Подсистема | Верифицированные файлы (`[ФАЙЛ:СТРОКА]`) | Что реально работает на `03.12.2026` и неприкосновенно |
|---|---|---|
| **1. 152-ФЗ Privacy Firewall & Quota Ledger (`B5` + `V1`)** | [`aiPrivacyFirewall.ts:1-880`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/privacy/aiPrivacyFirewall.ts#L1-L880), [`aiQuotaService.ts:1-364`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/privacy/aiQuotaService.ts#L1-L364), [`aiOps.ts:19-130`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/aiOps.ts#L19-L130) | `AsyncLocalStorage` контекст (`runWithAiPrivacyContext`), обратимая сессия `AiPrivacySession` (`[ФИО_1]`, `[ТЕЛ_1]`, `[ДР_1]`, `[СНИЛС_1]`, `[ПАСПОРТ_1]`, `[ПОЛИС_1]`, `[АДРЕС_1]`, `[EMAIL_1]` + `knownPiiNames` + `createStreamingRestorer()`), бинарная чистка метаданных (`stripBinaryPiiMetadata`: 20 DICOM-тегов + JPEG `APP1..APP13/COM` + PNG `tEXt/iTXt/zTXt/eXIf`), таблицы PG18 `ai_usage_ledger` и `proactive_clinical_alerts` (`DDL 0313`, `FORCE RLS`). |
| **2. Шифрованный BYOK-сейф & Cloud/On-Prem SSRF (`S1-B` + `V1`)** | [`copilotByokVault.ts:26-223`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/agent/copilotByokVault.ts#L26-L223), [`modelAdapters.ts:184-406`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/modelAdapters.ts#L184-L406) | 0 plaintext BYOK-ключей в `doctor_preferences` — хранение в `clinic_encrypted_secrets` (`KeyRing v1:<kid>:`) с мягкой автомиграцией старых ключей и `settings_audit_log`. SSRF-валидатор чётко разделяет `cloud_saas` (строгий бан private/loopback) и `on_prem` (allowlist портов `80/443/1234/8000/8080/8178/11434` для локальных провайдеров при абсолютном бане `169.254.*` и `fd00:ec2::254`). |
| **3. Единый шлюз `AgentRouterClient` + РФ-адаптеры LLM (`V1`)** | [`agentRouterCore.ts:139-260`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/agentRouterCore.ts#L139-L260), [`rfProviderAdapters.ts:1-1006`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/router/rfProviderAdapters.ts#L1-L1006), [`clinicalModelRouter.ts:118-311`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/clinicalModelRouter.ts#L118-L311) | Все ИИ-модули (`visitDraft`, `polish`, `neuralCommentaryCascade`, `treatmentPlanPersonalize`) сведены к единому шлюзу с `OutboundCircuitBreaker`, ротацией пула ключей и `recordAiUsage`. Нативные протоколы `yandexgpt` (IAM/Api-Key + `modelUri`), `gigachat` (с OAuth2 кэшем токена), `ollama` (`/api/chat` и `/v1/chat/completions`). Удалён сломанный порог `text.length > 300` — введён семантический классификатор `isClinicallyComplexQuery`. |
| **4. ReAct-харнесс, 3-Env изоляция и Dynamic Tool Subset (`F5` + `V1`)** | [`sessionLifecycle.ts:209-700`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/harness/sessionLifecycle.ts#L209-L700), [`systemPromptBuilder.ts:164-337`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/harness/systemPromptBuilder.ts#L164-L337), [`dentalTools/index.ts:175-260`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/dentalTools/index.ts#L175-L260), [`toolDispatcher.ts:43-275`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/harness/toolDispatcher.ts#L43-L275) | Потоковый SSE ReAct loop с обратимым восстановлением ПДн на границе чанков, Stuck Sentinel, 2-фазная таблица `copilot_pending_actions`, автокомпактификация, `selectRelevantDentalTools` по 7 доменам (`0` схем на приветствие, 3–6 схем вместо 29 на первый шаг), `interactionMode: "agent" | "chat"`, изоляция `web_browser / desktop_native / android_capacitor`. |
| **5. Единая UI-оболочка Ассистента и Ambient Bar (`F5`)** | [`DentaAssistantDrawer.tsx:1-580`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/DentaAssistantDrawer.tsx#L1-L580), [`AmbientVisitBar.tsx:1-310`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/AmbientVisitBar.tsx#L1-L310), [`ambientVisitProposal.ts:1-365`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/ambientVisitProposal.ts#L1-L365), [`useUnifiedDictation.ts:1-373`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/hooks/useUnifiedDictation.ts#L1-L373) | Каноническая выдвижная шторка `DentaAssistantDrawer` (`580/620px` PC, `88vh` BottomSheet Mobile, 0 дев-жаргона `8zg`), полоса `AmbientVisitBar` (`>= 44px`) с Ghost Staging-чипами, удалением отдельных зубов и откатом `undoVisit()`, чистый `useUnifiedDictation` (без утечки `clinicalAdminSecretSession`), гидратация через `clinicEventBus`. |
| **6. Клиентский Web Audio DSP + Глоссарий STT и грамматика FDI** | [`audioFilters.ts:1-647`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/services/voice/audioFilters.ts#L1-L647), [`dentalFilterGraph.ts:10-108`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/audio/audioStreamManager/dentalFilterGraph.ts#L10-L108), [`dentalPrompt.ts:21-699`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/dentalPrompt.ts#L21-L699), [`toothGrammarSsot.ts:1-473`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/ai/toothGrammarSsot.ts#L1-L473), [`whisperCascade.ts:26-129`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/whisperCascade.ts#L26-L129) | 4 пресета DSP (HPF 100–130 Гц, LPF 6.5–7.2 кГц, 2 Notch на турбину 4.5/6.0 кГц, компрессор, лимитер `tanh`), ~1000 терминов для biasing, SSOT-грамматика FDI `11–48 / 51–85` и поверхностей `MODBL`, анти-галлюцинаторный blacklist Whisper и `safetyCheckNeuralPolish`. |
| **7. Обновлённый VLM Vision-бэкенд и CLAHE-препроцессор (`V1`)** | [`visionAnalyzerCore.ts:41-227`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/visionAnalyzerCore.ts#L41-L227), [`visionTypes.ts:5-184`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/visionTypes.ts#L5-L184), [`imagePreprocessor.ts:13-51`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/ai/vision/imagePreprocessor.ts#L13-L51), [`aiAnalysisRoutes.ts:121-491`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/aiAnalysisRoutes.ts#L121-L491) | `sharp` `CLAHE 8×8` + Unsharp Mask + лимит `24 МБ`, `Gemini-first → meta-llama/llama-4-scout-17b-16e-instruct`, нормализатор `normalizeVisionBox` (`[ymin,xmin,ymax,xmax]` / `{x,y,w,h}` в `[0..1]`), санитизатор `sanitizeVisionClinicalText` (`8zg`), персистенция `attentionZones` в `imaging_annotations` и `radiology_ai_findings` (`defineStreamRoute` с короткими `runReadTx`/`runWriteTx` вне LLM I/O). |
| **8. Потоковая раздача ассетов (`F6`) и DICOM SCP-приёмник (`H1+H2`)** | [`publicAssetsRoutes.ts:1-381`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/publicAssetsRoutes.ts#L1-L381), [`dicomReceiverRoutes.ts:87-437`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/radiology/dicomReceiverRoutes.ts#L87-L437) | Вынос `439 МБ` тяжёлых ассетов (вкл. `134.81 МБ` ONNX) из `apps/web/public/` в `apps/api/data/`, HTTP `206 Range` + `ETag` + `realpath` защита от path-traversal. Живой DICOM C-STORE SCP и `dicomStudyIngestService.ingestBuffer(...)` (готовая точка подписки для фонового Vision pre-inference!). |

---

### 1.2. Бинарный форензик физических ONNX-моделей (`abychkov_fdi.onnx` и `liodon_best.onnx`) после переезда в `apps/api/data/models/opg/`

В коммите `121953f7fa` (`F6`) бинарные файлы моделей переместились из `apps/web/public/models/opg/` в `apps/api/data/models/opg/`, **но сами бинарники, их тензорные контракты и юридический статус не изменились**. Ниже зафиксированы точные данные прямого Protobuf-разбора (`ModelProto → GraphProto`):

| Характеристика | `liodon_best.onnx` | `abychkov_fdi.onnx` | Критические инженерные и юридические выводы |
|---|---|---|---|
| **Текущий путь и размер (`03.12`)** | `apps/api/data/models/opg/liodon_best.onnx` (`10 605 711` байт = **`10.11 МБ`**) | `apps/api/data/models/opg/abychkov_fdi.onnx` (`130 754 966` байт = **`124.70 МБ`**) | Из APK вынесены (`F6 ✅`), но рядом с `models_manifest.json` по-прежнему лежат в git-репозитории и раздаются на публичном `GET /api/models/*` (`publicAssetsRoutes.ts:364`). |
| **ONNX IR / Opset / Сложность** | `IR v9`, `ai.onnx:20`, `pytorch`, **`318` узлов**, `196` весов | `IR v8`, `ai.onnx:17`, **`1 621` узел**, `497` весов | `ai.onnx:20` требует `onnxruntime >= 1.18`. `abychkov_fdi` в **5.1× тяжелее** по узлам и в **12.3× больше** по весам (FP32) — на `4 ГБ ОЗУ` в браузерном WASM даёт пик `> 500 МБ` и OOM вкладки. |
| **Входной тензор (`inputs`)** | `images`: `FLOAT32 [1, 3, 640, 640]` (фиксированный квадрат) | `images`: `FLOAT32 ["batch", 3, "height", "width"]` (динамические H/W, stride 32) | Оба требуют RGB `NCHW` `[0..1]` letterbox; для панорамного ОПТГ (`~2:1`) квадрат `640×640` сжимает межзубные промежутки — для нового детектора нужен прямоугольный вход `640×1280` (или `512×1024`). |
| **Выходной тензор (`outputs`)** | `output0`: `FLOAT32 [1, 7, 8400]` (`4` bbox + `3` класса на `dim=1`, `nms: False`) | `output0`: `FLOAT32 ["batch", N, 36]` (`4` bbox + `32` класса FDI на **`dim=2`**!) | **Ловушка транспонированных осей:** `[1, C+4, N]` против `[1, N, C+4]` и отсутствие встроенного NMS. Переход на **D-FINE / RT-DETRv2 (Apache-2.0)** полностью снимает и ручной NMS, и рассинхрон форматов. |
| **Покрытие классов** | Ultralytics YOLO11n (`v8.4.81`): **всего 3 класса** (`caries`, `periapical_lesion`, `impacted_tooth`) | 32 класса постоянных зубов FDI (`11–48`; **нет молочных `51–85`**) | Нет детекции коронок, пломб, имплантов, эндодонтической обтурации, резорбции костного гребня и ретенционных кист — поэтому один только локальный детектор без VLM/расширения классов неполноценен. |
| **🚨 Лицензия в метаданных** | **`AGPL-3.0 License` (`ultralytics.com/license`)** | **`Proprietary / Non-Commercial`** (`bychkov.tech@gmail.com`) | **🔴 P0 ЮРИДИЧЕСКИЙ БЛОКЕР (УСУГУБЛЁННЫЙ ПУБЛИЧНЫМ РОУТОМ `F6`):** `AGPL-3.0` заражает сетевой SaaS, а `Non-Commercial` прямо запрещает коммерческое использование. Оба файла подлежат **полной замене на Apache-2.0 веса (D-FINE / RT-DETRv2 на DENTEX)** до коммерческого релиза и немедленному снятию с публичной раздачи `GET /api/models/*`. |
| **Исполнение в коде (`03.12`)** | **`0` вызовов инференса** (`onnxruntime` не установлен) | **`0` вызовов инференса** (`opgModelStorage.ts`: `in=0`) | `opgModelStorage.ts` (`591` строка) — классический «мёртвый груз»: обновлён под `/api/models/*`, но ни один компонент UI его не импортирует. |

---

### 1.3. Актуальный реестр `AI-GAP-01..14` и 5 системных архитектурных провалов для волн `V2 → V6`

Чтобы следующие агенты не тратили ни секунды на повторное исправление уже закрытого в `V1`/`F5`/`F6`, фиксируем точную верифицированную матрицу статусов на `2026-12-03`:

| ID | Статус на `03.12` | Что реально закрыто (`V1`/`F5`/`F6`) | Что осталось открытым (Системный хвост → Волна) |
|---|---|---|---|
| **AI-GAP-01** | **🔴 OPEN (P0 Legal)** | В `F6` файлы перенесены из `public/` в `apps/api/data/models/opg/` (APK `8.81 МБ`). | Токсичные лицензии `AGPL-3.0` + `Non-Commercial` остались и раздаются на `GET /api/models/*`; **`0` вызовов ONNX-инференса**; `opgModelStorage.ts` (`in=0`). **→ Волна `V3`** |
| **AI-GAP-02** | **🟡 PARTIAL (90% DONE)** | `AiPrivacySession` (обратимый + `knownPiiNames` + SSE restore) и `stripBinaryPiiMetadata` (DICOM/EXIF/PNG) работают во всех текстовых/Vision путях (`V1`). | **Впечатанное ФИО на пикселях ОПТГ/RVG** (burned-in header/footer с томографов Planmeca/Vatech) всё ещё улетает в облачный VLM без маскировки пиксельных полос; в `rf_only` нет локального Vision. **→ Волна `V3`** |
| **AI-GAP-03** | **✅ DONE (`V1`)** | `copilotByokVault.ts` (`KeyRing v1:<kid>:`) + раздельная SSRF Cloud vs On-Prem в `modelAdapters.ts`. | Переиспользовать `ClinicSecretVaultService` также в `rfSttProviders.ts` (сейчас РФ-STT читает только `process.env`). **→ Волна `V2`** |
| **AI-GAP-04** | **🟡 PARTIAL (50% DONE)** | `Llama 4 Scout` + `Gemini-first` + нормализация `bbox`/`attentionZones` и запись в `imaging_annotations` & `radiology_ai_findings` (`V1`). | **`0%` рендера `attentionZones`/`bbox` на клиенте** (`useImagingAiAnalysis.ts:82-93` игнорирует `attentionZones`); нет 2-го монитора пациента; нет локального ONNX и нет `rf_only` Vision. **→ Волна `V3`** |
| **AI-GAP-05** | **🟡 PARTIAL (40% DONE)** | `buildSplitAgentSystemPrompt` разделил промпт, убран порог `text.length > 300` (`V1`). | `staticPrefix` всё ещё загрязнён динамикой (`swarmRole`/`trustLevel`/`interactionMode`), нет реального `cache_control` / Gemini `cachedContent`, `estimateAiCostKopecks` (`aiQuotaService.ts:181`) — плоская заглушка без тарифов моделей и скидки `cached_tokens`. **→ Волна `V5`** |
| **AI-GAP-06** | **🟡 PARTIAL (65% DONE)** | `rfProviderAdapters.ts` (`yandexgpt`, `gigachat` OAuth2, `ollama`) + базовый REST `rfSttProviders.ts` (`V1`). | Yandex SpeechKit бьёт в устаревший синхронный REST v1 (`<= 30 сек`, 0 стриминга/диаризации); SaluteSpeech без автообновления OAuth2; нет локального SOTA РФ-ASR (**GigaAM v3 ONNX**, MIT); РФ-STT не читает ключи из `ClinicSecretVaultService`. **→ Волна `V2` & `V5`** |
| **AI-GAP-07** | **🔴 OPEN (P1 Audio)** | Базовый Web Audio Biquad Notch в `dentalFilterGraph.ts`. | Примитивный RMS VAD (`audioVadDetector.ts`), нет нейро-подавления визга бормашины (`DeepFilterNet3 WASM`), нет `Silero VAD v5`. **→ Волна `V2`** |
| **AI-GAP-08** | **🔴 OPEN (P1 Audio)** | `geminiBatchTranscribe.ts` умеет парсить `segments[]`, но `whisperCascade.ts:232` всё ещё `diarization: false`. | `ProviderTranscript` и `AmbientVisitBar` не имеют сквозной диаризации «Врач / Пациент / Ассистент» и `Linked Evidence` (ссылок на фрагмент аудио). **→ Волна `V2`** |
| **AI-GAP-09** | **🔴 OPEN (P1 Phonetics/Price)** | ~45 правил в `dentalSpeechPostProcessor.ts`; `servicePriceListTool.ts` переведён на `*Kopecks`. | Нет 500+ словаря РФ-искажений STT; `AmbientVisitBar` (`ambientVisitProposal.ts:117-144`) гоняет клиентский regex с хардкодными `priceRub: 0` вместо потокового матчинга к живому прайсу клиники `service_catalog_items` (`pg_trgm`). **→ Волна `V2`** |
| **AI-GAP-10** | **🔴 OPEN (P1 Style/Memory)** | Ручной CRUD `copilotMemoryFacts` и карточка `DoctorVoiceStyleCard`. | `0%` автоматического `Doctor Style Learning` из подписанных визитов и `0%` продольной памяти пациента (`PatientLongitudinalMemory`). **→ Волна `V4`** |
| **AI-GAP-11** | **✅ DONE (`V1`)** | Единый `agentRouterClient` + `recordAiUsage` во всех LLM/STT/Vision шлюзах. | Вынести в `V5` расширенную телеметрию (`cachedPromptTokens`, `latencyMs`, `tier`, `visitId`) в `ai_usage_ledger`. |
| **AI-GAP-12** | **✅ DONE (`F5 e2fc2fa2ce`)** | `useUnifiedDictation.ts` полностью очищен от `clinicalAdminSecretSession` (подтверждено чтением 1..373). | Остальные 35 непрофильных файлов `denteAdminSecretRequestHeaders` в `apps/web/src` вне скоупа AI (закрываются общефронтовыми волнами). |
| **AI-GAP-13** | **✅ DONE (`V1` + `F5`)** | `*Kopecks` в `dictationParser`, `servicePriceListTool`, `neuralCommentaryCascade`, `ambientVisitProposal`. | Добить реальные цены из `service_catalog_items` в `AmbientVisitBar` вместо `priceRub: 0` (`V2`). |
| **AI-GAP-14** | **✅ DONE (`V1`)** | `selectRelevantDentalTools` в `dentalTools/index.ts:175` + `sessionLifecycle.ts:401`. | В `V5` синхронизировать стабильный порядок tool-схем для максимального hit-rate Implicit Prefix Cache. |

**Сводка 5 корневых архитектурных провалов, вокруг которых построены Разделы 2–9 и Волны `V2 → V6`:**
1. **Волна `V2` (Шумостойкий Ambient Scribe & Живой Прайс):** `DeepFilterNet3 + Silero VAD v5` → 3-уровневая диаризация → `GigaAM v3 ONNX` / SpeechKit v3 / Gemini BiDi → Streaming Semantic Extractor с `Linked Evidence` и живым `pg_trgm`-матчингом прайса клиники.
2. **Волна `V3` (Честный Dental Vision Intelligence):** снос токсичных ONNX-весов → Apache-2.0 `D-FINE/RT-DETRv2` в изолированном `onnxruntime-node` Worker Pool + Pixel PII Header Redactor + локальный VLM (`Ollama Qwen2.5-VL`) для `rf_only` + Co-Diagnostic Overlay в `RadiologyDarkroom` (`F11-B`) и 2-й монитор `PatientShowcaseStudio` (`F10-B`) + Temporal Diff + HITL Corrections.
3. **Волна `V4` (Клиническая Память & Проактивный Щит):** автоматический `Doctor Clinical Style Learning` из подписанных визитов + `PatientLongitudinalMemory` + пассивный `Revenue Leakage & Legal Completeness Guard` поверх `proactive_clinical_alerts` + серверный транзакционный `Undo Ledger` для `autonomous` агента.
4. **Волна `V5` (Реальный Prompt Caching, Экономика и Суверенный РФ/On-Prem Контур):** пересборка промпта под `90%` cache hit-rate (`Immutable Prefix` + `Clinic Pricelist Cache`), модель-зависимый биллинг `*Kopecks`, OAuth2-менеджер SaluteSpeech + чтение всех РФ-ключей из `ClinicSecretVaultService`, быстрые профили развёртывания (`0 ₽ Local` / `РФ 152-ФЗ` / `Hybrid Cloud` / `BYOK`).
5. **Волна `V6` (Прорывные продукты v2.5/v3 и Eval-Иммунитет):** 30-секундный генератор 3-Tier планов лечения (ОПТГ + голос → Эконом/Оптимум/Премиум из живого прайса), специализированные клинические режимы (ортодонтия/имплантология/пародонтология), авто-QC снимков/фотопротокола и промышленный золотой Eval-стенд РФ.

---


---

<!-- ARCHIVED_FROM: CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md:202-325 -->
> **Архивный фрагмент:** `CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`, строки `202–325` — Разделы 2.2–2.6. Детализация Ambient Scribe (аудио-конвейер, диаризация, словарь, GigaAM v3 ONNX)

### 2.2. Трёхуровневый адаптивный аудио-конвейер (под 4 ГБ ОЗУ, планшеты и мощные ПК)

Вместо одного «тяжёлого для Celeron» или «глухого для турбины» тракта вводится **единый адаптивный аудио-пайплайн (`AdaptiveDentalAudioPipeline`)**, который автоматически подбирает ступени препроцессинга по профилю железа (`perf_tier` из `hardwareCapabilities` и `runtimeMode`):

```mermaid
flowchart LR
  MIC["Микрофон / Гарнитура\n48 kHz Float32 (Mono / Stereo L+R)"] --> STAGE1["Ступень 1: Web Audio DSP\nHPF 110 Hz + Adaptive FFT Notch (4-8.5 kHz)\nAGC (+18 dB) + Soft-Limiter tanh"]
  STAGE1 --> BRANCH{"Профиль железа\nperf_tier"}
  BRANCH -- "standard / high (>= 6 ГБ ОЗУ)" --> DF3["Ступень 2A: DeepFilterNet3\nWASM AudioWorklet (48 kHz ERB + Deep Periodic)\n~45 мс, ~2.5% CPU, чисто режет турбину"]
  BRANCH -- "potato (4 ГБ / Celeron) или батарея < 20%" --> LIGHT["Ступень 2B: Fast Spectral Gate\n2 динамических Notch по пику FFT\n~4 мс, < 0.5% CPU"]
  DF3 --> RESAMPLE["Ресемплер 48 -> 16 kHz PCM16"]
  LIGHT --> RESAMPLE
  RESAMPLE --> VAD["Ступень 3: Silero VAD v5 (Web Worker)\nONNX 1.8 МБ · окна 32 мс (512 samples)\nPre-roll ring buffer 480 мс + Hangover 900 мс"]
  VAD -- "speech_prob >= 0.55" --> TRANS["Транспорт STT\nGemini Live BiDi / SpeechKit v3 / GigaAM v3 ONNX"]
  VAD -- "шум / тишина" --> DROP["Сброс кадра (0 байт в сеть · 0 ₽)"]
```

**Ключевые архитектурные инварианты аудио-тракта:**
- **Почему `DeepFilterNet3 WASM` (а не `RNNoise`):** DeepFilterNet3 работает на полной полосе `48 кГц` в два прохода — сначала ERB-маска огибающей, затем глубокая комплексная фильтрация периодических/гармонических компонент, которая физически «вычитает» переменный тональный свист турбины без искажения формант русской речи. Бинарь (`~11–14 МБ`) грузится лениво по первому старту микрофона (не в initial bundle и не в APK!) и кэшируется в `CacheStorage`. **Zero Cold-Mic Lag:** чтобы врач никогда не ждал загрузки `14 МБ` WASM в начале приёма, запись мгновенно (`< 100 мс`) стартует на лёгкой **Ступени 2B (`Fast Spectral Gate`, `0 КБ`)** и бесшовно переключается на `DeepFilterNet3` в ближайшую паузу тишины `Silero VAD`!
- **Pre-Roll Ring Buffer (`480 мс`) перед `Silero VAD v5`:** чтобы никогда не «съедать» первый слог номера зуба («**тр**идцать шестой» → «идцать шестой»), кольцевой буфер всегда хранит последние `15` фреймов (`15 × 32 мс = 480 мс`) и при срабатывании `speech_prob >= 0.55` склеивает их с началом фразы.
- **Экономия на тишине:** за типовой 35-минутный приём реальная речь занимает лишь `6–11` минут (`20–30%` времени). Отсечение пауз и чистого шума турбины на клиенте через `Silero VAD v5` мгновенно режет расход STT-трафика и токенов в **3–4 раза**, одновременно устраняя 95% галлюцинаций Whisper («Продолжение следует», «Субтитры создавал...»).
- **Акустический индикатор доверия (`AcousticHealthPill`):** `AudioStreamManager` непрерывно считает `snrDb` и долю подавленного шума; если микрофон перегружен или далеко (`snrDb < 4 дБ` дольше 5 сек), в `AmbientVisitBar` без попапов появляется тихая подсказка «Высокий шум — поднесите микрофон ближе».

### 2.3. Трёхуровневая диаризация «Врач / Пациент / Ассистент»

Проблема атрибуции реплик («кто сказал — пациент жалуется или врач констатирует статус?») решается **каскадом из трёх уровней**, чтобы система работала честно и в соло-кабинете с одним ноутбуком, и в клинике с гарнитурой:

| Уровень | Механизм | Точность ролей | Задержка / Стоимость | Когда активируется |
|---|---|---|---|---|
| **Уровень 1 (Hardware Dual-Channel)** | Стерео-ввод: канал `L` — беспроводная петличка/гарнитура врача, канал `R` — настольный/направленный микрофон у кресла. По соотношению энергии `E_L / E_R` на каждом 32-мс окне Silero VAD определяется спикер | **`98–99%`** | `0 мс`, **`0 ₽`** | Автоматически, если обнаружен 2-канальный аудиоинтерфейс или выбран профиль «Петличка + стол» в настройках рабочего места (`S4`) |
| **Уровень 2 (Native Cloud / BiDi Diarization)** | Встроенная диаризация `Gemini Live BiDi` / `Gemini Batch` (`diarization: true`, убрав хардкод `diarization: false` в [`whisperCascade.ts:232`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/speech/whisperCascade.ts#L232)) или `Yandex SpeechKit v3 gRPC` + промпт-маркировка ролей по контексту стоматологического осмотра | **`88–93%`** | `+150–400 мс`, включено в тариф STT | По умолчанию при 1 микрофоне в облачном и РФ-облачном режимах |
| **Уровень 3 (On-Prem Voiceprint + Semantic Attribution)** | 5-секундный голосовой профиль врача (`speakerEmbedding` 192-dim float32, опционально записывается в профиле врача в `doctor_preferences`, хранится локально) + лёгкий ONNX-экстрактор (`WeSpeaker ResNet34-LM / CAM++`, `~14 МБ`, Apache-2.0) на серверном Worker + семантическая до-классификация с защитой от оговорок (если включена моно-гарнитура врача или фраза начинается с «со слов пациента / жалобы на», роль остаётся строго `doctor`, а не перекидывается на `patient`!) | **`90–95%`** | `~25 мс` на сегмент, **`0 ₽`** | В суверенном режиме `rf_only` / `on_prem` (`GigaAM v3 ONNX`) при 1 общем микрофоне |

**Универсальный контракт диаризованного сегмента (`DiarizedTranscriptSegment` в `@dental/shared`):**
```ts
export type ClinicalSpeakerRole = "doctor" | "patient" | "assistant" | "unknown";

export interface DiarizedTranscriptSegment {
  readonly segmentId: string;           // UUIDv7 — якорь для Linked Evidence
  readonly speakerRole: ClinicalSpeakerRole;
  readonly roleConfidence: number;      // 0..1
  readonly startMs: number;             // смещение от старта записи приёма
  readonly endMs: number;
  readonly rawText: string;             // до фонетической нормализации
  readonly normalizedText: string;      // после 3-уровневого словаря РФ
  readonly acousticSnrDb?: number | undefined;
  readonly isFinal: boolean;
}
```

### 2.4. Трёхуровневый фонетический словарь РФ-стоматологии (500+ терминов без «ручного ада»)

Текущие `~45` статичных правил в [`dentalSpeechPostProcessor.ts`](file:///C:/Clinic_MVP/dental-crm/packages/shared/src/ai/dentalSpeechPostProcessor.ts) — слишком узкое горлышко. Но тупо раздувать один TypeScript-файл на 5000 регулярок — антипаттерн. Правильная системная архитектура — **трёхуровневый детерминированный нормализатор (`DentalLexiconNormalizer`, `< 2 мс` на фразу)**:

1. **Слой A — Каноническое ядро российской стоматологии (`550+` фонетических пар + морфология):**
   - **Анатомия и FDI-сленг:** «шестёрка сверху слева» → `зуб 26`, «нижняя правая восьмёрка» → `зуб 48`, «верхний левый клык» → `зуб 23`, «молочная пятёрка снизу справа» → `зуб 85`, «двадцать шестой медиально-жевательный» → `26 MO`, «эм о дэ» → `MOD`, «вестибулярка / пришеечный» → `V (пришеечный)`.
   - **Типичные срывы русских ASR (Whisper / SpeechKit / Gemini):** `кофе дам / кафердам → коффердам`, `дискуссия / экскурсия → перкуссия`, `репрессия → рецессия`, `депопуляция → депульпация`, `фигуры → фиссуры`, `эндомета зон → Эндометазон`, `гута перча → гуттаперча`, `апикс / апикслокатор → апекс / апекслокатор`, `протейп / про тейпер → ProTaper`, `гипохлорид / гипохлор → NaOCl (гипохлорит натрия)`, `эдта / эдт а → ЭДТА 17%`, `остем / ос тем → Osstem`, `штрауман / штрауманн → Straumann`, `нобель / нобел → Nobel Biocare`, `астра тек → Astra Tech`, `эстелайт / эстет лайт → Estelite Asteria`, `филтек / фильтек → Filtek Ultimate`, `ультракаин дс / ультрокаин → Ультракаин Д-С`, `убистезин / убестезин → Убистезин`, `септанест / септонест → Септанест`, `сэндвич техника → сэндвич-техника`, `к ноль два один → K02.1`, `к ноль четыре ноль → K04.0`.
   - Компиляция в единый префиксный автомат / Aho-Corasick (вместо 550 последовательных `RegExp.replace`!) — линейное время `O(N)` независимо от числа терминов.
2. **Слой B — Автоматический словарь клиники (динамически из БД, `0` ручного ввода):**
   - При открытии визита/сессии подгружается компактный кэш (`BoundedTtlMap`, TTL 10 мин) названий и синонимов из `service_catalog_items` (активный прайс клиники) и `implant_catalog_items` / популярных материалов склада.
   - Эти же 80–120 топ-терминов клиники автоматически подмешиваются в `speechBiasing` для `Gemini Live BiDi` / `Yandex SpeechKit v3` (hotwords) и `initial_prompt` для `Whisper`.
3. **Слой C — Персональный словарь врача (из `DoctorClinicalStyleProfile`, Раздел 4):**
   - Если врач регулярно использует «Харизма», «Био-Осс» и «Скандонест» — эти 20–30 личных терминов получают приоритетный вес при фонетическом разрешении неоднозначностей.

### 2.5. Потоковый структурированный экстрактор, живой прайс (`pg_trgm`) и Abridge `Linked Evidence`

Главный дефект текущего `AmbientVisitBar` ([`ambientVisitProposal.ts:117-144`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/copilot/ambientVisitProposal.ts#L117-L144)) — опора только на клиентский regex с хардкодными `procedures804n` и `priceRub: 0`. Целевая архитектура переводит Ambient Scribe на **двухконтурный потоковый экстрактор (`StreamingClinicalExtractor`)**:

1. **Мгновенный локальный предпросмотр (`< 10 мс`, клиент):** при произнесении явных команд («36 кариес МО, анестезия Убистезин») `AmbientVisitBar` сразу показывает предварительный чип зуба в Ghost Staging — врач видит живую реакцию мгновенно.
2. **Инкрементальный серверный семантический диффер (каждые `6–10 с` активной речи или по паузе `Silero VAD >= 2.2 с` — через `POST /api/ai/ambient/extract-delta`, `defineStreamRoute` с короткими TX вне LLM I/O):**
   - Получает дельту новых `DiarizedTranscriptSegment[]` + текущее состояние `AmbientDraftState` + компактный `DoctorStyleHint`.
   - Через быстрый кэшированный LLM (`Lite Tier` / `YandexGPT Lite` / `Ollama Qwen3-8B` — с 152-ФЗ `AiPrivacySession`) извлекает строго валидируемый Zod-патч:
     * `toothDiffs[]`: `{ toothNumber, surfaces: ['M','O'], chartState, diagnosisIcd10, diagnosisLabel, action: 'treated' | 'planned' | 'watch', evidenceSegmentIds[] }`
     * `diaryDiff`: `{ complaint? (из реплик patient!), anamnesis?, objectiveStatus? (из doctor!), diagnosis?, treatmentDone?, treatmentPlan?, recommendations?, evidenceByField: Record<field, EvidenceSpan[]> }`
     * `serviceIntents[]`: `{ canonicalAction, toothNumber?, quantity, materialHint?, anesthesiaHint?, evidenceSegmentIds[] }` — **СТРОГО БЕЗ ЦЕН И БЕЗ ВЫДУМАННЫХ КОДОВ!**
3. **Детерминированный Live Pricelist Matcher (`serviceCatalogMatcher.ts`, `PG18 pg_trgm` из `DDL 0314`):**
   - Каждый `ServiceIntent` от LLM прогоняется в короткой `runReadTx` против реальной таблицы `service_catalog_items` текущей клиники:
     1. Точный матч по `nsi_service_id` / `code` + предпочтениям врача из `DoctorStyleProfile` (например, `intent: "composite_filling_2_surfaces" + material: "Estelite"` → конкретная строка прайса клиники `id: uuid, title: "Реставрация зуба Estelite Asteria (2 поверхности)", priceKopecks: 780000`).
     2. Гибридный поиск `pg_trgm similarity(title, query)` с **обязательным бустом атрибутов** (`surfaceCount` 1/2/3+, `depth`: поверхностный/средний/глубокий, `implantBrand`, с учётом реальных цен `price_kopecks BIGINT` и `salary_price_kopecks`, чтобы глубокий кариес не матчился в поверхностный из-за алфавитного порядка).
     3. **Железный инвариант Zero Invented Prices:** если в прайсе клиники нет точного совпадения (`score < 0.35`), система **НЕ выдумывает цену** и не подставляет `.limit(1)` случайную услугу (Мандат 8bq) — в Ghost Staging строка помечается как `Не найдено в прайсе · [Выбрать услугу]` с топ-3 кандидатами за одно нажатие.
4. **Паттерн Abridge `Linked Evidence` (снижение когнитивной нагрузки верификации):**
   - Исследования внедрений Ambient Scribe (UCLA Health / Abridge) показали, что без привязки к источнику врачи тратят сэкономленное время на перепроверку всей заметки.
   - Поэтому каждый чип зуба, строка дневника и позиция сметы в Ghost Staging хранят `evidenceSpans: [{ segmentId, speakerRole, startMs, endMs, quote }]`. Наведение/тап на иконку цитаты рядом с полем мгновенно показывает точную фразу из диалога (`Врач, 04:12: «Тридцать шестой глубокий, ставлю Убистезин и Эстелайт А3»`) и позволяет прослушать 2-секундный локальный аудиобуфер из RAM (аудио буфер уничтожается сразу после подписи визита, если не включён архив контроля качества).

### 2.6. Речевой транспорт, суверенный РФ-контур и локальный `GigaAM v3 ONNX`

Для закрытия всех сценариев (облако, строгий 152-ФЗ РФ, полный офлайн без интернета) вводим единый интерфейс `ISpeechEngineAdapter` с чтением всех секретов строго через `ClinicSecretVaultService` (`clinic_encrypted_secrets`, закрывая пробел `rfSttProviders.ts`):

| Приоритет / Профиль | Движок STT | Протокол и диаризация | Точность РФ-стоматологии | Себестоимость | Когда используется |
|---|---|---|---|---|---|
| **1. Hybrid Cloud (Default)** | **Google Gemini Live BiDi** (`speechLive.ts` + `geminiBidi/`) | Потоковый BiDi WebSocket, встроенный `dentalVocabulary` biasing, мультимодальное понимание пауз и ролей | Очень высокая (понимает контекст фразы целиком, не только фонемы) | `~0.12–0.22 ₽/мин` речи (после Silero VAD) | Режим `anonymized_cloud` (основной контур по `AI_ASSISTANT_RULES`) |
| **2. РФ-Облако (152-ФЗ Primary)** | **Yandex SpeechKit v3 gRPC** (`Recognizer.RecognizeStreaming`) | Истинный двунаправленный gRPC-стриминг (заменяет тупиковый REST v1 `<=30 с` в `rfSttProviders.ts:29`!), встроенная нормализация, диаризация, hotwords клиники | Высокая на русском языке и разговорной речи пациента | `0.65 ₽/мин` активной речи (`0.1626 ₽ / 15 с`) | Режим `rf_only` в облаке РФ (152-ФЗ, серверы в РФ) |
| **3. РФ-Облако (152-ФЗ Alt)** | **Sber SaluteSpeech v2** | REST/gRPC с **автоматическим OAuth2 Token Manager** (аналог `resolveGigaChatAccessToken` в `rfProviderAdapters.ts:324` — устраняет ручной протухающий токен в `rfSttProviders.ts:38`!) | Высокая на русском | Сопоставимо с SpeechKit (пакеты Сбера) | Режим `rf_only` при выборе экосистемы Сбера |
| **4. 0 ₽ On-Prem Sovereign (SOTA Local)** | **GigaAM v3 E2E / RNN-T ONNX** (Sber SaluteDevices, **MIT License**) через `sherpa-onnx` / `onnxruntime-node` Worker | Локальный PCM-поток на ПК/сервере клиники (`127.0.0.1` / LAN), **нативные пунктуация и регистр**, на `30–50%` ниже WER по русскому, чем Whisper-large-v3, при кратно более быстром неавторегрессивном инференсе на CPU! | **Лучший локальный ASR для русского языка** (вкл. Far-Field и шумный кабинет) | **`0 ₽/мес`** (веса `~240 МБ` INT8 скачиваются опционально в `ModelVault`) | Режим `on_prem` / `rf_only` без оплаты облачных API и при отвале интернета |
| **5. Мультиязычный резерв** | **Whisper-large-v3-turbo** (Groq Cloud / локальный `whisper.cpp` HTTP bridge) | Чанковый/потоковый fallback при падении основного провайдера + мультиязычные пациенты | Хорошая (требует `WHISPER_HALLUCINATION_BLACKLIST`) | `~0.04 ₽/мин` (Groq) / `0 ₽` (local) | Автоматический failover в каскаде или англ./иные языки |
| **6. Аварийный нулевой фолбек** | **Browser Web Speech API** | Встроенный в браузер, работает без ключей | Базовая | `0 ₽` | Только при недоступности сервера/ключей (`autoFallback: true`) |

#### 2.6.1. Офлайн-распознавание речи уровня Telegram на телефоне и ПК: физика памяти, веса и реальные ограничения (`[USER-DIRECTIVE]`)

- **Почему Telegram не тащит гигантские веса в `.apk` / `.ipa`, и что нужно учесть честно (`T.A.R.S.`):**
  - Встраивать 250–1000 МБ нейросетку прямо внутрь базового установщика бессмысленно: магазин/пользователи не любят тяжёлые APK (`8.81 МБ` сейчас у DENTE!), а на смартфонах iOS/Android жёсткие лимиты ОС (`iOS Jetsam` убивает приложение при скачке выше `~1.4 ГБ`, бюджетный Android с 3–4 ГБ ОЗУ убивает процесс или роняет WebView/Capacitor).
  - **Правильная 4-слойная архитектура (`Audio Capture → VAD → On-Device Engine → Стом-нормализатор без LLM`):**
    1. **iOS (`Capacitor`, `0 МБ` оверхеда к бинарнику):** нативный **`Apple SFSpeechRecognizer`** с `requiresOnDeviceRecognition = true`. Сами языковые веса принадлежат iOS (скачиваются ОС один раз как системный языковой пакет `~100–200 МБ`, не раздувая наш `.ipa`) и крутятся на Apple Neural Engine (`0 ₽`, низкий нагрев).
       - *Критическая ловушка iOS:* `SFSpeechRecognizer` принудительно обрывает непрерывную задачу распознавания примерно через **60 секунд**! Поэтому адаптер обязан по паузам **`Silero VAD >= 450 мс`** делать бесшовный **rolling-перезапуск сессии** со склейкой `segmentSeq` — иначе посреди длинного хирургического протокола диктовка внезапно оборвётся.
    2. **Android (базовый `.apk` `8.81 МБ` + менеджер докачки `OnDemandSttPackManager`):**
       - Профиль **A — Ультралёгкий потоковый (`~40–75 МБ` диск, `~150–250 МБ` RAM):** **`sherpa-onnx`** (NNAPI / XNNPACK) с квантованными INT8 streaming-моделями (`Zipformer` / сжатый `GigaAM-CTC INT8`), RTF `< 0.15` на ARMv8 (речь отображается пословно в реальном времени с минимальным расходом батареи).
       - Профиль **B — Мультиязычный резерв (`whisper.cpp` / ONNX INT8):** `tiny` (`~30–75 МБ` диск / `~250–300 МБ` RAM) или мобильный оптимум **`base` (`~57–142 МБ` диск / `~380–400 МБ` RAM)**. Веса **`small` (`~466 МБ` / `~850 МБ` RAM)** и **`large` (`1 ГБ+`)** принудительно заблокированы на телефонах с RAM `< 6 ГБ` от OOM-крашей.
       - *Инженерный протокол докачки:* проверка свободного места (`x2` от размера архива), возобновляемая загрузка через `HTTP Range`, строгая сверка **SHA-256 + Ed25519 подписи манифеста** перед распаковкой в `app_data/models/stt/`, атомарная кнопка «Удалить офлайн-пакет (освободить X МБ)».
    3. **Desktop Windows `.exe` / локальный сервер клиники (`>= 4 ГБ` ОЗУ):**
       - **`GigaAM v3 E2E / RNN-T INT8 (~220–240 МБ)`** через `onnxruntime-node` в отдельном Worker-процессе.
       - *Броня для 4 ГБ ОЗУ / старых 2-ядерных ПК клиники:* принудительный лимит **`intra_op_num_threads = Math.max(1, Math.min(4, cpuCores - 1))`**, отключение memory-arena раздувания и **автоматическая выгрузка весов из RAM через `10 мин` простоя в `.low-spec-mode`**, чтобы не конкурировать с 3D КЛКТ WebGL2.
    4. **Пост-обработка без облачного LLM (`< 3 мс`, `0 ₽`):** любой оффлайн-движок ошибается в редкой стоматологии (латиница, композиты, FDI, «три-шесть»). Поэтому локальный текст сразу прогоняется через **`DentalLexiconNormalizer`**: нечёткий фонетический матчинг по **реальному прайсу клиники (`clinic_services`)**, нормализация чисел и зубов (`тридцать шестой / три-шесть -> зуб 36`) и фильтр тишинных галлюцинаций Whisper (`WHISPER_HALLUCINATION_BLACKLIST`, отсечение фраз вроде «Субтитры сделал…» при низкой энергии сигнала).
- **Честная индикация (`8bi`/`8zg`):** в интерфейсе только человеческий статус (`Диктовка на устройстве (без сети)` / `Облачный поток` / `Офлайн-пакет не загружен`), никаких названий движков и таймингов `<50 мс` на экране врача.

- **Офлайн-буфер диктовки для экранированных рентген-кабинетов и подвалов (`offline_dictation_spool`):**
  * **Проблема клиник РФ:** свинцовая баритовая штукатурка рентген-кабинетов и цокольные этажи регулярно рвут Wi-Fi / WebSocket в середине диктовки. Потеря 2 минут надиктованного хирургического протокола убивает доверие врача навсегда.
  * **Архитектура шифрованного буфера (152-ФЗ + 4 ГБ ОЗУ / HDD):**
    1. При `navigator.onLine === false`, закрытии WS или `OutboundCircuitBreaker = OPEN` `AdaptiveDentalAudioPipeline` бесшовно переходит в локальный режим записи: `Silero VAD v5` режет только речевые фрагменты (`16 kHz Opus/PCM`, чанки `<= 64 КБ`, `concurrency = 1` для HDD).
    2. Каждый чанк шифруется на лету **`WebCrypto AES-256-GCM`** (уникальный 96-битный `iv` + эфемерный ключ сессии в RAM / `safeStorage` DPAPI в Electron) и пишется в `IndexedDB` (`dente_offline_dictation_spool_v1`) с метаданными `{ spoolChunkId (UUIDv7), visitId, patientId, segmentSeq, startMs, endMs, sha256, capturedAtIso, expiresAtIso }`. **0 открытого аудио в `localStorage` или незашифрованном `%TEMP%`!**
    3. **Конечный автомат дренирования (`recording_offline → spooled_encrypted → draining_local_or_cloud → merged_to_draft → crypto_shredded`):** как только связь восстанавливается (или сразу в фоне через локальный `GigaAM v3 ONNX` на ПК), чанки последовательно расшифровываются, отправляются с `Idempotency-Key = spoolChunkId` (защита от дублей при флаппинге Wi-Fi!), склеиваются в открытый черновик дневника в правильном порядке `segmentSeq` с сохранением таймкодов `Linked Evidence`, и **криптографически уничтожаются** (`IDB delete` + обнуление буфера) сразу после подписи визита или по жёсткому `TTL = 24 ч`.
    4. **UI-индикация (`8zg`):** в `AmbientVisitBar` появляется спокойная метка `Запись сохраняется локально (нет сети) · 4 фрагмента` — без модальных ошибок и без блокировки кнопок (`8e`).

---


---

<!-- ARCHIVED_FROM: CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md:446-710 -->
> **Архивный фрагмент:** `CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`, строки `446–710` — Разделы 3.6–3.7. Имплант-Критик КЛКТ и обзорное чтение ОПТГ/КЛКТ (детали геометрии и коллажей)

### 3.6. `[USER-DIRECTIVE]` Анализатор «Имплант-Критик» (КЛКТ): 100% Детерминированная Геометрия + Коллаж `2048×1536` → Флагманский Reasoning-VLM

> **Архитектурный прорыв (`[USER-DIRECTIVE]`):** вместо тяжёлых, дорогих и невозможных на клинических ПК `4 ГБ ОЗУ` 3D-нейросетей сегментации (`nnU-Net` / 3D U-Net, требующих `12–24 ГБ VRAM`), DENTE разделяет задачу имплантологического аудита КЛКТ на **два безупречно стыкованных этапа**:
> 1. **Stage 1 (`0` нейросетей, `< 50 мс`, `0 ₽`, 100% локально):** чистая детерминированная 3D-математика вокселей, опирающаяся на **уже существующее ядро КЛКТ-движка DENTE**, строит точные ортогональные/косые срезы, меряет кортикалку, плотность и канал нерва и рендерит **1 откалиброванный коллаж `2048×1536` PNG с впечёнными миллиметровыми линейками (0 ПДн!)**.
> 2. **Stage 2 (1 мультимодальный вызов флагманского Reasoning-VLM):** единый коллаж + структурированный JSON геометрических замеров отправляются в слот `flagship_vision_critic` (`agentRouterClient` с учётом `aiPrivacyPolicy`: под `allow_deidentified_external` — облачный vision-слот, под `rf_only` — только локализованный РФ VLM или честный `403` отказ без утечки), который проводит хирургический и ортопедический консилиум по 10 неочевидным ловушкам и возвращает **вектор поправки Ghost-оси с быстрым применением и серверным откатом (`AiActionUndoLedger`)**.

```mermaid
flowchart TB
  VOL["3D Воксельный Том КЛКТ\n(DICOM PixelSpacing + SliceThickness)"] --> MODE{"Режим запуска\nStage 1 (< 50 мс, 0 нейронок, 0 ₽)"}

  MODE -- "Режим А: ДО разметки хирурга\nLogical Edentulous Saddle Scout" --> ARCH["cbctAutoArchEngine + cbctArchSplineMath\nШаг 0.5 мм вдоль дуги → 1D профиль коронок/корней\nПоиск беззубых сёдел >= 5.5 мм и концевых дефектов"]
  ARCH --> SLICES_A["seriesReslice: ортогональные срезы -2 / 0 / +2 мм\n+ alveolarRidgeMorphometry (W1/W3/W6, H)\n+ fastMarchingNerve (канал нерва / пазуха / нос)"]

  MODE -- "Режим Б: ПОСЛЕ разметки хирурга\nPost-Placement Multi-Axis Audit" --> POSE["implantSafetyEngine: собственная 3D-ось импланта\n(platform3D, apex3D, diameter, length, prostheticAxis)"]
  POSE --> SLICES_B["6–8 калиброванных проекций (cbctObliqueMath):\n• Cross-Section -2 / 0 / +2 мм\n• Tangential Mesio-Distal (корни соседей >= 1.5 мм)\n• 3 Axial перпендикулярно оси (+1 / +5 / +9..10 мм)\n• Focused Pseudo-OPG + ось коронки/шахты винта\n• Самокалиброванный профиль Misch D1–D4 вдоль резьбы"]

  SLICES_A --> COLLAGE["Stage 1.5: Baked-In Sub-Millimeter Collage Builder\nИзотропный 1:1 ресемплинг + линейка 1 мм (0,5,10,15)\nКонтур импланта + 2.0 мм зона нерва + Вест/Орал мм\nЕдиный PNG 2048×1536 (0 ПДн!)"]
  SLICES_B --> COLLAGE

  COLLAGE --> ROUTER["Stage 2: POST /api/imaging/cbct/implant-critic\n(defineStreamRoute · строго ВНЕ PG TX!)\nagentRouterClient слот flagship_vision_critic\n(соблюдение aiPrivacyPolicy: rf_only / deidentified external)"]

  ROUTER --> ZOD["Строгий Zod-ответ Критика:\n• Спокойный клинический вердикт (0 дев-жаргона 8zg)\n• Аудит 10 анатомо-ортопедических ловушек (T1..T8)\n• Ghost-вектор поправки оси + подсказка пластики"]
  ZOD --> UI["3D/MPR Ghost-предпросмотр\n«Применить поправку» + Server Undo (Ctrl+Z)\nКнопки врача НИКОГДА не disabled (8e)"]
```

#### 3.6.1. Опора на живой код КЛКТ и 3 скрытых дефекта, которые обязательно чиним в Stage 1

Форензик-аудит живого кода `apps/web/src/components/radiology/` (`04.12.2026`) подтверждает, что **80% детерминированной 3D-математики уже написано** и переиспользуется без создания велосипедов, однако в текущем коде выявлены **3 критические ловушки**, которые нужно устранить при сборке `Implant Critic`:

| Живой модуль (SSOT) | Проверенные экспорты | Роль в Stage 1 | Выявленная ловушка в коде (ОБЯЗАТЕЛЬНО исправить!) |
|---|---|---|---|
| [`cbctAutoArchEngine.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/cbctAutoArchEngine.ts) + `cbctArchSplineMath.ts` | `autoDetectDentalArch`, `calculateArchTangentsAndNormals`, `fitSmoothDentalArchSpline` | Автодуга, касательные и нормали шагом `0.5 мм` для Режима А | Прокидывать `planeZMm` отдельно для коронкового (`z_crown`) и корневого (`z_root`) поясов при выраженной кривой Шпее |
| [`crossSection/seriesReslice.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/crossSection/seriesReslice.ts) + [`toothAnchorMath.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/crossSection/toothAnchorMath.ts) + [`cbctObliqueMath.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/cbctObliqueMath.ts) | `extractArchCrossSectionSeries`, `findNearestToothAnchorToDistance`, `cbctObliqueMatrixMath`, `cbctObliqueSliceMath` | Нарезка ортогональных `-2/0/+2 мм`, тангенциального и 3 косых аксиалов в базисе импланта | Обеспечить жёсткий изотропный `1:1 мм` ресемплинг из анизотропных DICOM `PixelSpacing (0028,0030)` и `SliceThickness (0018,0050)` |
| [`alveolarRidgeMorphometry.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/alveolarRidgeMorphometry.ts) | `measureAlveolarRidgeFromVolume` | Замер ширины гребня и высоты кости `H` | **🚨 2 БАГА В ЖИВОМ КОДЕ:** (1) строки `147, 192–195` подменяют неуверенный замер фейковым `EDENTULOUS_REFERENCE_PROFILES[26]` (`H=5.8, W2=6.4`) и зашитыми координатами — **нарушение `8bi`, снести на честный `measurement_uncertain`!** (2) строки `206–209` молча сбрасывают `D1/D2` в `"D3"` — **убрать!** Добавить уровень **`W1` (`-1 мм`)** к `W3/W6` для ловли ножевидного гребня |
| [`implantSafetyEngine.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/implantSafetyEngine.ts) + [`implantCorticalAndSleeveEngine.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/implantCorticalAndSleeveEngine.ts) | `calculateImplant3DWorldPose` (`L225`), `calculateAxialImplantIntersection` (`L274`), `auditCorticalPlateEnvelope` (`L144`), `classifyVatechNerveClearance` (`L47`) | Собственная 3D-система координат импланта, аудит вестибулярной/оральной пластинок и зазора до нерва | Расширить `Implant3DWorldProjection` полем `prostheticAxis3D` (ось коронки/шахты винта с угловым абатментом) для оценки ортопедического выхода |
| [`fastMarchingNerve.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/fastMarchingNerve.ts) | `traceMandibularCanal2Seeds`, `traceMandibularNerveFastMarching`, `evaluateVatechImplantNerveClearance` (`L217`) | 3D-трассировка нижнечелюстного канала и вычисление `2.0 мм` зоны безопасности | Добавить эвристику поиска передней петли ментального нерва (`anterior loop`) в премолярной зоне `34–35 / 44–45` (`+2..4 мм` мезиальнее ментального отверстия) |
| [`implantBoneDensitySampling.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/implantBoneDensitySampling.ts) + [`cbctRoiProfileMath.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/cbctRoiProfileMath.ts) | `sampleCrossSectionHUProfile`, `detectAlveolarCorticalPlates` (`L352`), `classifyMischDensity` (`L61`) | Профиль плотности кости вдоль резьбы и толщина кортикальных пластинок | **🚨 КРИТИЧЕСКИЙ НЮАНС КЛКТ vs МСКТ:** в КЛКТ серые значения (GV) **не являются истинными HU** и плавают на `±300–500` ед. между аппаратами/FOV/артефактами металла! Внедрить обязательную **внутриобъёмную самокалибровку** до классификации `Misch D1–D4` |
| [`cbctExportEngine.ts`](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/radiology/cbctExportEngine.ts) | `generateSynchronizedReportSnapshots` (`L214`) | Оффскрин-рендер синхронизированных тайлов без белых окон | Переиспользовать конвейер канвас-рендера для сборки единого `2048×1536` коллажа `cbctImplantCriticCollageBuilder.ts` |

#### 3.6.2. Stage 1: Два детерминированных режима, самокалибровка КЛКТ и впечённая миллиметровая сетка

1. **Режим А — Автопоиск беззубых участков ДО разметки хирурга (`Logical Edentulous Saddle Scout`):**
   - **Шаг 1 (Профиль вдоль Автодуги):** обходим кривую `autoDetectDentalArch` с шагом `0.5 мм` по дуге (`s ∈ [0, L_arch]`). В каждой точке берём тонкий `3 мм` MIP-столбик в двух вертикальных поясах: **коронковый пояс** (`+2..+8 мм` от вершины гребня) и **корневой пояс** (`-2..-9 мм`).
   - **Шаг 2 (Детекция беззубых сёдел):** сегмент дуги маркируется как кандидат-седло, если:
     * *Включённый дефект:* непрерывный провал плотности коронок и корней протяжённостью **`>= 5.5 мм`** между двумя соседними зубами (достаточно для минимального узкого импланта `Ø3.0 + 2 × 1.25 мм` или оценки дефицита места);
     * *Дистальный концевой дефект (Кеннеди I/II):* отсутствие корней дистальнее последнего опорного зуба при наличии костного гребня длиной `>= 7.0 мм`.
   - **Шаг 3 (Морфометрия каждого седла):** в центре седла (`0 мм`) и на соседних плоскостях **`-2.0 мм` / `+2.0 мм`** строятся ортогональные срезы (`extractArchCrossSectionSeries`):
     * Ширина гребня строго на **трёх глубинах**: **`W1` (`-1 мм` от вершины)**, **`W3` (`-3 мм`)**, **`W6` (`-6 мм`)** — именно `W1` математически ловит ножевидный гребень (`W1 < 3.0 мм` при `W6 >= 7.0 мм`), который пропускает классический замер `W2/W6`!
     * Вертикальная высота `H` до ближайшего анатомического лимита: верхний край нижнечелюстного канала (`fastMarchingNerve`), кортикальная пластинка дна гайморовой пазухи (верхняя челюсть боковой отдел) или дно полости носа (фронт верхней челюсти).

2. **Режим Б — Ревизия после разметки хирурга (`Post-Placement Multi-Axis Audit`):**
   - Режет воксели строго в **собственном ортонормированном 3D-базисе поставленного импланта** `(platform3D, apex3D, axisUnit3D, buccalUnit3D, mesialUnit3D, diameterMm, lengthMm, prostheticAxis3D)` — это критично, потому что наклонённый на `18°` имплант на стандартном мировом аксиале даёт искажённый овал и скрывает реальную толщину кортикалки!
   - Собирает **8 калиброванных тайлов в сетке `4 × 2` (`512×768` или `512×512` + панель профиля, итог ровно `2048×1536` PNG)**:
     * **`T1` — Cross-Sectional `-2.0 мм`** (мезиальнее центра импланта)
     * **`T2` — Cross-Sectional `0.0 мм`** (центральный вестибуло-оральный срез через ось импланта — главный тайл кортикалки и поднутрения!)
     * **`T3` — Cross-Sectional `+2.0 мм`** (дистальнее центра импланта — ловит скос гребня и уход канала!)
     * **`T4` — Tangential Mesio-Distal `0.0 мм`** (вдоль дуги через ось импланта и корни соседних зубов — контроль `>= 1.5 мм` до корней и `>= 3.0 мм` между имплантами, схождение корней у апекса!)
     * **`T5` — Implant-Axis Axial `+1.0 мм` (Шейка / Гребень):** срез строго перпендикулярно оси импланта в `1 мм` от платформы — ловит краевую дегисценцию и ножевидный гребень.
     * **`T6` — Implant-Axis Axial `+5.0 мм` (Тело импланта):** срез по середине тела — ловит скрытую вестибулярную фенестрацию и язычное поднутрение.
     * **`T7` — Implant-Axis Axial `L − 1.0 мм` (Апекс, `+9..10 мм`):** срез у верхушки — ловит перфорацию подчелюстной ямки (`submandibular fossa`), пенетрацию пазухи, касание канала или конвергенцию соседних корней.
     * **`T8` — Focused Pseudo-OPG + График самокалиброванной плотности кости (`Misch D1–D4`):** кроп панорамной дуги с проекцией оси коронки/выхода шахты винта + 1D-кривая плотности вдоль резьбы (шейка / тело / апекс).

3. **Внутриобъёмная самокалибровка серых значений КЛКТ (`cbctIntraVolumeHuCalibrator.ts`):**
   - *Инженерный факт:* в конусно-лучевой КТ (в отличие от спиральной МСКТ) шкала Хаунсфилда неабсолютна — один и тот же кортикальный слой на Vatech Green и Planmeca ProMax при разном FOV и наличии металлокерамики рядом может давать `900 GV` или `1950 GV`. Слепая передача сырых GV в `classifyMischDensity` приводит к системным ошибкам `D2 ↔ D4`.
   - **Алгоритм самокалибровки (`< 8 мс`, `0` нейронок):**
     1. В том же томе КЛКТ автоматически отбираются 3 физические реперные моды гистограммы: `GV_air` (пик воздуха в просвете глотки/пазухи/снаружи FOV → якорь `-1000`), `GV_soft` (мягкие ткани языка/щеки → якорь `+40`), `GV_cortical` (95-й перцентиль интактного кортикального слоя нижней границы челюсти вдали от металлических полос → якорь `+1450`).
     2. Строится кусочно-линейное преобразование `calibratedPseudoHU(gv)` и рассчитывается индекс металлического артефакта (`metalStreakConfidence ∈ [0..1]` по доле насыщенных вокселей `> 3000 GV` в радиусе `12 мм` от импланта).
     3. Профиль вдоль резьбы (`implantBoneDensitySampling.ts`) считает `Misch D1–D4` по трём зонам (**шейка / тело / апекс**) и при высоком уровне металлического шума честно маркирует график `«Оценка плотности ориентировочная (рядом металлическая реставрация)»`.

4. **Впечённая физическая миллиметровая линейка (`Baked-In Sub-Millimeter Fiducial Rulers`):**
   - Каждый тайл `T1..T7` ресемплируется в **строгий изотропный масштаб `1:1 мм`** (компенсация неравных `PixelSpacing X/Y` и `SliceThickness Z`).
   - Прямо в пиксели каждого тайла (не поверх в HTML!) впекаются:
     * Контрастная миллиметровая шкала по левой и нижней кромке тайла: тонкие риски каждый **`1 мм`**, удлинённые риски и подписи **`0, 5, 10, 15 мм`**;
     * Заголовок тайла (`T2 · Поперечный 0 мм · Зуб 36 · Масштаб 1:1`);
     * Полупрозрачный контур импланта (`#14b8a6`, альфа `0.38` — не перекрывает границы кортикалки!), пунктирная ось коронки/винта, красный/янтарный ореол **`2.0 мм` зоны безопасности** вокруг трассированного нерва;
     * Компактная впечённая плашка замеров в углу тайла: `Вест: 1.1 мм | Орал: 2.4 мм | До канала: 2.6 мм | Кость: D2`.
   - **Стерильность ПДн (`152-ФЗ`):** коллаж собирается из голых массивов вокселей и миллиметровых координат — на изображении **физически 0 символов ФИО, ДР, ID пациента или названия клиники**.

5. **Точные математические формулы Stage 1 (для 100% воспроизводимости без галлюцинаций):**
   - **Ортонормированный 3D-базис импланта (`Post-Placement Frame`):** по `platform3D` ($P_0$) и `apex3D` ($P_1$) строим единичную ось $\hat{w} = \frac{P_1 - P_0}{\|P_1 - P_0\|}$; по нормали дуги $\vec{n}_{\text{buccal}}$ (строго наружу от дуги, из `cbctArchSplineMath.ts`) ортогонализируем вестибулярный вектор $\vec{u}_0 = \vec{n}_{\text{buccal}} - (\vec{n}_{\text{buccal}} \cdot \hat{w})\hat{w}$ (с обязательным Gram-Schmidt fallback при $\|\vec{u}_0\| < 10^{-4}$ на горизонтально/скулово наклонённых имплантах — через мировую ось с наименьшей проекцией на $\hat{w}$, чтобы исключить `NaN`!), $\hat{u} = \vec{u}_0 / \|\vec{u}_0\|$, и мезио-дистальный вектор $\hat{v} = \hat{w} \times \hat{u}$ с принудительной фиксацией знака ориентации (на коллаже в пикселях всегда явно впечены стороны `Вест / Орал` и `Мез / Дист`). Тогда любая точка 2D-тайла $(x_{\text{мм}}, y_{\text{мм}})$ проецируется в 3D-воксель строго изотропно:
     - Cross-Sectional с шагом $\delta \in \{-2, 0, +2\}$ мм: $Q(x,y) = P_0 + x\hat{u} + y\hat{w} + \delta\hat{v}$;
     - Tangential Mesio-Distal: $Q(x,y) = P_0 + x\hat{v} + y\hat{w}$;
     - Implant-Axis Axial на глубине $d \in \{1.0, 5.0, L - 1.0\}$ мм: $Q(x,y) = P_0 + d\hat{w} + x\hat{u} + y\hat{v}$;
     - Перевод в непрерывные воксельные координаты с компенсацией анизотропии DICOM (`PixelSpacing` $s_x, s_y$ и `SliceThickness` $s_z$): $\text{vox} = \left(\frac{Q_x - O_x}{s_x},\ \frac{Q_y - O_y}{s_y},\ \frac{Q_z - O_z}{s_z}\right)$ + трилинейная интерполяция (`sampleVoxelTrilinearHU`).
   - **Кусочно-линейная самокалибровка CBCT Gray Values (`cbctIntraVolumeHuCalibrator.ts`):**
     $$\text{HU}_{\text{cal}}(g) = \begin{cases} -1000 + 1040 \cdot \dfrac{g - g_{\text{air}}}{g_{\text{soft}} - g_{\text{air}}}, & g \le g_{\text{soft}} \\[6pt] 40 + 1410 \cdot \dfrac{g - g_{\text{soft}}}{g_{\text{cort}} - g_{\text{soft}}}, & g > g_{\text{soft}} \end{cases}$$
     где $g_{\text{air}}$ — мода воздуха, $g_{\text{soft}}$ — мода мягких тканей, $g_{\text{cort}}$ — 95-й перцентиль кортикалки вне полос металл-артефакта ($g < g_{\text{sat}} = 0.95 \cdot g_{\max}$). Индекс артефакта: $\rho_{\text{metal}} = \frac{N(g \ge g_{\text{sat}},\ r \le 12\text{ мм})}{N_{\text{total}}}$; при $\rho_{\text{metal}} > 0.03$ график помечается флагом низкой достоверности плотности.
   - **Применение Ghost-вектора поправки оси:** смещение платформы $P_0' = P_0 + \Delta_{\text{BL}}\hat{u} + \Delta_{\text{MD}}\hat{v} + \Delta_{\text{depth}}\hat{w}$, поворот оси $\hat{w}' = R_{\hat{u}}(\Delta\theta_{\text{MD}}) \cdot R_{\hat{v}}(\Delta\theta_{\text{BO}}) \cdot \hat{w}$, новый апекс $P_1' = P_0' + L_{\text{new}}\hat{w}'$. После клика `Применить поправку оси` Stage 1 за `< 50 мс` пересчитывает `residualBuccalBoneMm`, `residualLingualBoneMm` и `apicalClearanceMm` по новой позе и сравнивает `ДО → ПОСЛЕ`!

#### 3.6.3. Stage 2: Единый коллаж `2048×1536` → Флагманский Reasoning-VLM (`flagship_vision_critic`)

1. **Почему 1 единый коллаж `2048×1536` радикально превосходит отправку 6–8 отдельных картинок:**
   - **Экономия токенов в `6–8×`:** один композитный PNG тарифицируется как одна high-detail картинка (`~1 100–1 800` image-токенов вместо `8 × 1 100 = 8 800+` токенов и дублирования промпта).
   - **Единовременное 3D-пространственное мышление:** модель видит все 3 ортогональные плоскости, 3 аксиала по оси импланта, панораму и график плотности в **единой сцене** с общими метками `T1..T8` и физическими миллиметрами — она может напрямую сопоставить тонкую вестибулярную стенку на `T2` с локальной фенестрацией на `T6` и выходом шахты винта на `T8`!
   - **Роутинг через слот `flagship_vision_critic` в `agentRouterClient`:**
     * Слот поддерживает ключи клиники (`BYOK` в `ClinicSecretVaultService`) и платформенный пул DENTE с приоритетом топовых reasoning-VLM: `gpt-6.2` / OpenAI o-series vision / `gemini-3.6-pro` / `claude-sonnet/opus` (переменная конфигурации `ai.vision.implant_critic_model` в `SETTINGS_REGISTRY`).
     * В режиме `rf_only` / `on_prem` (без зарубежного облака): Stage 1 детерминированный аудит + все 8 калиброванных тайлов с миллиметровыми замерами **всегда доступны мгновенно за `0 ₽`**, а текстовый разбор при наличии локальной GPU маршрутизируется в `Ollama` (`qwen2.5vl:7b` / `qwen3-vl`) без падения в `403`.

2. **10 неочевидных хирургических и ортопедических ловушек, которые проверяет «Имплант-Критик»:**

| # | Анатомо-ортопедическая ловушка | Где ловится на коллаже | Почему опасна и что предлагает Критик |
|---|---|---|---|
| **1** | **Язычное поднутрение нижней челюсти (`submandibular fossa`)** | `T2`, `T3`, `T6`, `T7` | Перфорация язычной кортикалки в зоне `36–37/46–47` грозит повреждением ветвей подъязычной/подбородочной артерии и жизнеугрожающей гематомой дна полости рта! Критик предлагает вестибулярный наклон верхушки / более короткий имплантат. |
| **2** | **Ножевидный гребень (`knife-edge`, `W1 < 3.0 мм` при `W6 >= 7 мм`)** | `T1–T3`, `T5` | Обнажение верхних витков резьбы и ранняя резорбция. Рекомендация: вертикальная редукция гребня (`osteoplasty`) на `1.5–2 мм` либо направленная костная регенерация (`GBR`). |
| **3** | **Вестибулярная кортикальная пластинка `< 1.5–2.0 мм` в эстетике (`13–23`)** | `T2`, `T5`, `T6` | Рецессия десны и просвечивание титана через 1–2 года. Сдвиг оси нёбно (`deltaBuccalLingualMm`), уменьшение диаметра или контурная пластика / ССТ. |
| **4** | **Передняя петля ментального нерва (`anterior loop`, `34–35 / 44–45`)** | `T1–T3`, `T7`, `T8` | Парестезия нижней губы при установке вплотную к ментальному отверстию. Требование запаса `>= 2.0 мм` апикально и `>= 3.0 мм` мезиально от петли. |
| **5** | **Септы Андервуда, утолщение мембраны Шнайдера `> 3 мм` и задняя верхняя альвеолярная артерия (`PSA`) в синусе** | `T1–T3`, `T4`, `T8` | Высокий риск перфорации мембраны при закрытом синус-лифтинге; рекомендация скорректировать угол окна или направить на санацию синуса к ЛОРу. |
| **6** | **Выход шахты винта в вестибулярную поверхность резца/клыка** | `T2`, `T8` | Невозможность винтовой фиксации коронки без цементируемого/углового абатмента. Рекомендация нёбного наклона `deltaTiltDeg` или углового мультиюнита. |
| **7** | **Схождение корней соседних зубов у апекса (`< 1.5 мм`)** | `T4`, `T7`, `T8` | На уровне гребня места хватает, но верхушка импланта повреждает периодонт/пульпу соседа! Поправка `deltaMesioDistalMm` или конусный/короткий имплантат. |
| **8** | **Соотношение коронка/имплант (`C/I ratio > 1.5`) и консольный вынос** | `T2`, `T8` | Перегрузка шеечной кости и раскручивание винта. Рекомендация удлинения/расширения опоры или шинирования в протезе. |
| **9** | **Резцовый канал (`nasopalatine canal`) и дно полости носа (`11–21`)** | `T2`, `T5`, `T7` | Проникновение в резцовый канал ведёт к фиброинтеграции и нейропатической боли. Латеральный/нёбный сдвиг или уменьшение длины. |
| **10** | **Анти-галлюцинация по плотности (`D4` vs металл-артефакт)** | `T8` (график + `metalStreakConfidence`) | Предупреждение о бикортикальной фиксации / недопрепарировании ложа при честной `D4` и явная оговорка, если рядом стоит металлокерамика с лучевыми артефактами. |

#### 3.6.4. Строгий Zod-контракт выхода, Ghost-вектор поправки и быстрое применение с `AiActionUndoLedger`

- **Позиционирование и автономия врача (РЗН / ГОСТ Р 59921 + `8e` + `8zg`):** в интерфейсе и печатном отчёте блок называется **«Навигационная проверка позиции имплантата»** (0 упоминаний моделей, провайдеров, `<50 мс`, `VLM`, `API`!). Даже при статусе `critical_anatomical_risk` **ни одна кнопка хирурга («Сохранить план», «Экспорт шаблона», «В карту») НИКОГДА не блокируется (`disabled`)** — критические риски выводятся спокойным контрастным акцентом с конкретными миллиметрами и опцией поправки.
- **Канонический Fastify-маршрут:** `POST /api/imaging/cbct/implant-critic` (`defineStreamRoute`, право `clinical.imaging.write`, `Idempotency-Key` UUIDv7):
  1. Короткая `runReadTx` проверяет доступ к `imaging_studies` и квоту/политику 152-ФЗ (`resolveClinicAiPrivacyPolicy`);
  2. **ВНЕ транзакции PG18:** проверяет PNG-коллаж (`<= 4 МБ`, `stripBinaryPiiMetadata`), отправляет коллаж + JSON Stage 1 в `agentRouterClient` (слот `flagship_vision_critic`) с `AbortSignal.timeout(35_000)` и `OutboundCircuitBreaker`;
  3. Валидирует ответ через строгий `implantCriticResponseSchema.safeParse(...)` (и даже при ошибке парсинга пишет фактически потраченные токены в `ai_usage_ledger`!) + прогоняет тексты через `sanitizeVisionClinicalText` (`8zg`);
  4. Короткая `runWriteTx` сохраняет результат в `radiology_ai_findings` (`source = 'cbct_implant_critic'`) и записывает токен-стоимость в `ai_usage_ledger`.
- **Канонический TypeScript/Zod контракт (`@dental/shared`):**
```ts
export const implantCriticGhostCorrectionSchema = z.object({
  deltaBuccalLingualMm: z.number().min(-4.0).max(4.0),   // + вестибулярно, - орально/нёбно
  deltaMesioDistalMm: z.number().min(-4.0).max(4.0),     // + дистально, - мезиально
  deltaDepthMm: z.number().min(-3.0).max(3.0),           // + глубже апикально, - корональнее
  deltaTiltDeg: z.number().min(-20).max(20),             // наклон в вестибуло-оральной плоскости
  deltaMesioDistalTiltDeg: z.number().min(-15).max(15),  // наклон в мезио-дистальной плоскости
  suggestedDiameterMm: z.number().min(2.8).max(6.5).optional(),
  suggestedLengthMm: z.number().min(6.0).max(16.0).optional(),
  augmentationHint: z.enum([
    "none",
    "osteoplasty",
    "gbr_horizontal",
    "closed_sinus_lift",
    "open_sinus_lift",
    "staged_ridge_split",
  ]),
  rationaleRu: z.string().min(1).max(400),
}).strict();

export const implantCriticVerdictSchema = z.object({
  mode: z.enum(["edentulous_scout", "post_placement_audit"]),
  toothFdi: z.string().regex(/^[1-4][1-8]$/),
  severity: z.enum(["ok", "caution", "critical_anatomical_risk"]),
  clinicalSummaryRu: z.string().min(1).max(1200),        // 0 dev-жаргона (8zg)
  trapsDetected: z.array(z.object({
    trapCode: z.enum([
      "lingual_undercut", "knife_edge_ridge", "thin_buccal_plate",
      "anterior_mental_loop", "sinus_septum_or_membrane", "buccal_screw_exit",
      "apical_root_convergence", "unfavorable_ci_ratio",
      "nasopalatine_canal_proximity", "metal_artifact_low_confidence",
    ]),
    severity: z.enum(["caution", "critical"]),
    tileRefs: z.array(z.enum(["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8"])).min(1),
    measuredValueMm: z.number().optional(),
    safeThresholdMm: z.number().optional(),
    findingRu: z.string().min(1).max(320),
  })),
  ghostCorrectionVector: implantCriticGhostCorrectionSchema.nullable(),
  prostheticReadinessRu: z.string().min(1).max(400),
  hitlDisclaimerRu: z.literal(
    "Навигационная оценка носит вспомогательный характер. Окончательное решение о позиции и типоразмере имплантата принимает лечащий врач.",
  ),
}).strict();
```
- **Быстрое применение Ghost-оси + Серверный Undo:** в 3D/MPR-окне рядом с текущим имплантатом рисуется полупрозрачный **Ghost-контур предложенной оси** (пунктир). По кнопке **`Применить поправку оси`** координаты импланта обновляются (типоразмер сопоставляется с ближайшим реальным размером выбранного каталога имплантатов), Stage 1 за `< 50 мс` мгновенно пересчитывает новые миллиметры кортикалки и зазора до нерва, а предыдущая поза сохраняется в **`AiActionUndoLedger`** (`entity_type = 'cbct_implant_plans'`), чтобы хирург мог сразу откатить правку (`Отменить поправку`).

### 3.7. Обзорное чтение ОПТГ/КЛКТ без Diagnosecat: батч 4–6 смещённых дуг, Координатная сетка и 2-ступенчатая фоновая нарезка имплантации (`[USER-DIRECTIVE]`)

> [!IMPORTANT]
> **Ключевой архитектурный вывод (`0` сторонних проприетарных обёрток вроде Diagnosecat):** у сильной современной мультимодальной модели (`gpt-6.2-sol` в приоритете или актуальный лидер из динамического манифеста `§6.4`) главный враг на стоматологических снимках — не глупость модели, а **плохая подача 2D-среза** (одна средняя дуга мылит верх при дистальном/мезиальном прикусе, отсутствуют точные размеры кадра, сетка координат и масштаб). При грамотной **чисто аналитической 0-ML геометрии подготовки кадров** обычная мультимодальная модель способна разметить все зубы, выдать `JSON`-координаты и уверенность `0..1`, описать находки/дефекты/вопросы/прогнозы и сформировать черновик плана лечения (строго как ассистирующий черновик по `MINE-10`).

#### 3.7.1. Физика проблемы: почему «верх и низ не стык в стык» и зачем нужен батч из 4–6 дуг
- При II/III классе по Энглю, бипротрузии, глубоком/перекрёстном прикусе или язычном наклоне моляров переднезаднее (`AP`) положение коронок и корней верхней челюсти расходится с нижней на **`3–10 мм`**. Одна «усреднённая» панорамная кривая неизбежно выводит часть корней из фокального слоя: либо резкие верхние резцы и мыльные нижние премоляры, либо наоборот.
- **Аналитический алгоритм подготовки 4–6 калиброванных вариантов (`buildOpgMultimodalBatch`):**
  1. **Расчёт индивидуальной толщины фокального слоя `T_opt` (0-ML):** по костно-дентинной маске (`450–2500 HU`, исключая металлокерамические коронки/протезы `> 2600` при расчёте кривой!) вычисляется 90-й перцентиль вестибуло-оральной ширины альвеолярного отростка в переднем и боковых отделах, откуда берётся оптимальная толщина коридора `T_opt = clamp(ridgeWidthP90 + 3.0 мм, 8.0, 20.0)` — достаточно толстая, чтобы корни помещались в срез, и достаточно тонкая, чтобы кость/позвоночник не замыливали апикальную зону.
  2. **Генерация единого батча из `4` (базовый) или `6` (расширенный/металл) вариантов ОПТГ за 1 рендер-проход:**
     - `V1_CORE`: базовая оптимальная дуга (`T_opt`, стандартное стомат-окно WL/WW `1000 / 2800`);
     - `V2_ANT_PLUS`: сдвиг траектории дуги вестибулярно/кпереди (`+2.5 мм` — выводит в бритвенную резкость протрузированные резцы, клыки и вестибулярные корни премоляров);
     - `V3_POST_MINUS`: сдвиг траектории орально/кзади (`-2.5 мм` — открывает нёбные/язычные корни моляров, ретинированные 8-е и ментальный/нижнечелюстной канал);
     - `V4_MAXILLA_OPT` & `V5_MANDIBLE_OPT`: **раздельные панорамы верхней и нижней дуг** (строятся по независимым AP-кривым верхней и нижней челюсти с `T_opt_max` и `T_opt_mand`), если аналитический сдвиг между центрами челюстей `>= 2.0 мм` — снимает взаимное перекрытие и размытие!
     - `V6_SHARP_THIN` *(добавляется при 6-вариантном батче или при `metalArtifactScore > 0.03`)*: ультратонкий резкий срез (`6–8 мм`, повышенная микроконтрастность краёв/эндо без тяжелого усреднения, подавление бликов металла) для поиска скрытого кариеса под коронкой, трещин и периапикальных очагов.
  - **Правило выбора для модели (Multi-Select / Fusion):** все `4–6` кадров отправляются в одном запросе; в системном промпте прямо разрешено и **выбрать лучший вариант раздельно для верхней/нижней челюсти**, и **использовать совокупность всех вариантов** для перекрёстной проверки (если дефект виден на 3 из 4 смещённых срезов — это реальный очаг, а не проекционный артефакт!).

#### 3.7.2. Единый формат кадра, точная размерность `widthPx × heightPx` и неразрушающая координатная сетка
- **Инвариант калиброванного изображения:** каждый кадр батча нормализуется в **единый геометрический размер и единую шкалу** (например `1600 × 900 px` для полной челюсти с фиксированным `mmPerPx`, сохраняемым в метаданных запроса рядом с типом охвата `jawTopology`). Точные `widthPx`, `heightPx`, `mmPerPx`, `apOffsetMm` и `troughThicknessMm` передаются модели явно в JSON-заголовке контекста!
- **Тонкая координатная сетка (Baked Coordinate Grid Overlay):**
  - **Внешние поля (`24 px` по периметру, вне диагностической ткани):** линейка в миллиметрах вдоль дуги (`0, 10, 20... мм` по горизонтали, высота в `мм` по вертикали) + нормированная шкала **`0..1000` (шаг 100)** + однозначные маркеры **`R` (Право пациента)** и **`L` (Лево пациента)** + ID варианта (`V1..V6`) в углу поля;
  - **Внутри снимка:** сверхтонкая полупрозрачная сетка **`0.5–1.0 px`** (прерывистая или `18%` нейтрально-бирюзовая/серая) с буквенно-цифровой разбивкой **`A..J` × `1..6`**.
  - *Защитное инженерное правило (`T.A.R.S.`):* толщина и прерывистость линии обязаны исключать ложное сходство с вертикальной трещиной корня (VRF) или линией перелома альвеолярного отростка — поэтому линии делаются пунктирными `3px-on / 6px-off` низкой непрозрачности + в промпт добавлен явный дисклеймер о наличии калибровочной сетки.
  - **152-ФЗ стерильность (`0` ПДн):** на кадрах ноль пикселей ФИО, даты рождения, ID клиники или даты съёмки.

#### 3.7.3. Единый Zod-JSON контракт обзорного чтения (`OpgMultimodalVerdictV1`) и РЗН-безопасность (`MINE-10`)
```ts
const OpgToothDetectionSchema = z.object({
  toothNumberFdi: z.string().regex(/^[1-8][1-8]$/),
  bboxPx: z.tuple([z.number().int(), z.number().int(), z.number().int(), z.number().int()]),
  bboxNorm1000: z.tuple([z.number().min(0).max(1000), z.number().min(0).max(1000), z.number().min(0).max(1000), z.number().min(0).max(1000)]),
  gridCells: z.array(z.string()).min(1).max(6), // e.g. ["C3", "C4"]
  confidence: z.number().min(0).max(1),
  presenceStatus: z.enum(["present", "crown", "implant", "endo_treated", "root_fragment", "impacted", "missing_edentulous"]),
  findingsRu: z.array(z.string().max(240)),
  uncertainQuestionsRu: z.array(z.string().max(240)), // "Под вопросом контактный кариес 35 дист. — проверить визуально"
  prognosisRu: z.string().max(280),
}).strict();

const BackgroundSlicerTargetSchema = z.object({
  zoneId: z.string().min(1).max(32),
  targetFdiSlots: z.array(z.string().regex(/^[1-8][1-8]$/)).min(1),
  jaw: z.enum(["maxilla", "mandible"]),
  archCenterMm: z.number(),
  archSpanMm: z.number().min(4).max(36),
  estimatedVerticalBoneHeightMm: z.number().nullable(),
  heightConfidence: z.number().min(0).max(1),
  widthAssessmentStatus: z.literal("needs_3d_cross_section"), // 2D ОПТГ честно не гадает ширину!
  requestedStepMm: z.union([z.literal(1), z.literal(2)]),
  requestedSliceCount: z.union([z.literal(4), z.literal(6), z.literal(9), z.literal(12), z.literal(16)]),
  anatomicalWatchouts: z.array(z.string()), // e.g. ["sinus_floor", "mental_loop", "iac_canal"]
}).strict();
```
- **Дополнительные корневые поля вердикта:**
  - `selectedVariantsUsed`: `{ maxillaVariantId, mandibleVariantId, fusedAllVariants, selectionNoteRu }`;
  - `jawTopologyDetected`: `"full_both_jaws" | "hemi_jaw_left" | "hemi_jaw_right" | "maxilla_only" | "mandible_only"`;
  - `toothCountDetected`: точное количество распознанных зубов и отдельных корней;
  - `teeth`: массив `OpgToothDetectionSchema` (включая уверенность **`0..1`** на каждом элементе);
  - `backgroundSlicerTargets`: массив `BackgroundSlicerTargetSchema` для всех беззубых дефектов и потенциальных зон имплантации;
  - `draftTreatmentPlanCandidates`: ориентировочные варианты этапов лечения (гигиена → терапия/эндо → хирургия/имплантация → ортопедия) без придуманных рублей (цены подбирает бэкенд по прайсу клиники) с жёсткой маркировкой **черновик предположений ассистента (`requiresDoctorConfirmation: true`)** и без блокировки Primary CTA (`8e`, `MINE-10`).

#### 3.7.4. Двухступенчатая фоновая нарезка для имплантации: `4 / 6 / 9 / 12 / 16` срезов с шагом `1–2 мм` (0 прыжков UI)
1. **Ступень 1 — честная граница 2D-панорамы:** на батче ОПТГ мультимодальная модель надёжно находит беззубый дефект и оценивает **доступную высоту кости** до пазухи или нижнечелюстного канала (`estimatedVerticalBoneHeightMm`), но **на уровне архитектуры ей запрещено гадать вестибуло-оральную толщину гребня по плоской панораме** (`widthAssessmentStatus: "needs_3d_cross_section"`). Вместо гадания модель возвращает JSON-координаты `backgroundSlicerTargets[]`.
2. **Ступень 2 — Тихий фоновый `OffscreenBackgroundVoxelSlicer`:**
   - **Ноль вмешательства в UI хирурга:** рабочий экран не мигает, активные MPR-курсоры и масштаб врача не прыгают. Отдельный offscreen-воркер поверх уже загруженного 16-битного тома (`UnifiedCbctSharedGlEngine` / `dicomAffineGeometry`) ставит невидимый срезер в запрошенные `archCenterMm ± archSpanMm / 2`;
   - Движок нарезает заказанную матрицу **`4` (`2×2`), `6` (`3×2`), `9` (`3×3`), `12` (`4×3`) или `16` (`4×4`) ортогональных кросс-секций с шагом `1 мм` или `2 мм`**;
   - **Анатомия листа нарезки (`ImplantSlicerCollageV2`):** единый калиброванный размер `widthPx × heightPx` (например `2048×1536` или `2400×1800` при 16 срезах, передаётся в промпт), **1 аксиальный мини-ключ сверху с рисками номеров `S1..S16`**, яркая **`1:1 мм` масштабная шкала**, явные стороны **`B | L` (`Вестибулярно | Язычно/Нёбно`)** в каждом тайле, подпись смещения **`[S1 -6mm]..[S16 +9mm]`** и тонкая калиброванная сетка координат поверх тайлов;
   - Reasoning-модель (`implant_collage_reasoner`) анализирует сразу всю 3D-развёртку гребня (толщина вершины и основания, язычная поднутренность, стенки пазухи, ментальная петля) и возвращает **необязательное предложение для хирурга (`ImplantProposalV1`)**: `{ bestSliceId, crestPointGrid, apexPointGrid, suggestedBuccoLingualTiltDeg, safeDiameterMm, safeLengthMm, confidence: 0..1, anatomicalWarningsRu[] }`.
   - *Честность (`T.A.R.S.`):* при артефактах металла (`>2800 HU` рядом с зоной импланта) или неоднозначной траектории канала модель обязана снижать `confidence < 0.70` и прямо писать вопрос хирургу вместо уверенной цифры; на экране предложение рисуется только как **пунктирный Ghost-эскиз** с быстрым применением и `Undo`.

#### 3.7.5. Краевые мины и честные пределы 0-Diagnosecat ОПТГ-батча и фоновой нарезки (`T.A.R.S.`)
1. **Ловушка зеркального окклюзионного фото и инверсии сторон `L ↔ R`:** на интраоральных фото в окклюзионном зеркале или перевёрнутом прицельном снимке левая и правая стороны поменяны местами (`1x ↔ 2x`, `3x ↔ 4x`). Поэтому для ОПТГ на полях обязательно впекаются `R | L` из `DICOM PatientOrientation`, а в `photo_triage_vision` встроен шаг проверки зеркальности (через кнопку зеркала на QR-мосту и подсказку «Проверьте сторону 16/26» при сомнении, без тихой подмены квадрантов).
2. **Ослепление металлом, брекетами и штифтами (`Starburst / Beam Hardening`):** на одной линейной шкале контраста металлокерамика (`> 3000 HU`) заливает белым ореолом пришеечную зону и маскирует вторичный кариес. В расширенном `6`-кадровом батче вариант `V6_SHARP_THIN` использует **нелинейную компрессию сверхплотных HU** (`rawHu > 2500 → log-compress`), оставляя различимыми край коронки, цемент и дентин.
3. **Сетевая и токен-экономика батча (`MINE-07`):**
   - `4–6` кадров `1600×900` сжимаются в WebP высокого качества (`~180–350 КБ`/кадр, весь запрос `<= 1.8 МБ`), передаются строго через `defineStreamRoute` (0 открытых PG TX на сети!);
   - При медленном канале или низкой квоте вторая ступень `OffscreenBackgroundVoxelSlicer` автоматически адаптируется от `16` (`4×4`, `1 мм`) к **`9` (`3×3`, `1.5 мм`) или `4/6` срезам (`2 мм`)**, не раздувая трафик и не роняя тайм-ауты.

#### 3.7.6. Гибридный 1-запросный коллаж обеих челюстей и дуг (`CbctOneShotScoutCollageV1`: Аналитика → Умная Нейронка в 1 запрос → Костная привязка + A/B тест)

Вместо слабой одиночной нейросети или слепой эвристики без проверки **объединяем аналитику и VLM в один структурированный цикл** (реализуется и тестируется A/B в рамках `V3-F7.2` / `V6` / `V3-3D`):
1. **Шаг 1 — Быстрая 0-ML аналитика (`< 150 мс`, `0 ₽`):**
   - `calibrateVolumeFromCbct` нормализует HU, `estimateVolumeOcclusalPlaneTilt` выравнивает наклон головы, `extractAxialMIPSlab` подавляет металл `> 2800 HU`, `findOcclusalZPlane` находит предварительные уровни `Z_maxilla` / `Z_mandible`, а `autoDetectDentalArch` ставит предварительные 5 точек на обеих челюстях и строит черновую ОПТГ.
2. **Шаг 2 — Сборка 1 калиброванного 4-панельного коллажа `2048×1536` (`0` ПДн):**
   - **Панель A (`AXIAL MAXILLA`):** аксиальный слэб верхней челюсти с прерывистой сеткой `0..1000` (и таблицей перевода в мировые `mm`), осями `R/L/A/P` и 5 предварительными маркерами аналитики;
   - **Панель B (`AXIAL MANDIBLE`):** аксиальный слэб нижней челюсти с сеткой `0..1000` и 5 предварительными маркерами;
   - **Панель C (`SAGITTAL MIDLINE`):** срединно-сагиттальный срез от подбородка до орбит со шкалой `Z`, чтобы нейронка видела сомкнутый прикус и на **полностью беззубых** челюстях не путала гребень с подъязычной костью/пазухой;
   - **Панель D (`ROUGH OPG`):** черновая панорама с сеткой `0..1000` для одновременной разметки всех зубов (`11..48`), коронок, имплантов, очагов и беззубых сегментов.
3. **Шаг 3 — Один мультимодальный запрос к умной VLM (`defineStreamRoute`, 0 PG TX на сети):**
   - В одном структурированном Zod-ответе модель одновременно возвращает: `(a)` уточнённые `5` точек верхней дуги и `5` точек нижней дуги в координатах `0..1000` + `zCorrectionMm` и флаги `isEdentulousMaxilla` / `isEdentulousMandible`; `(b)` разметку всех присутствующих и отсутствующих зубов по FDI (`teeth[]`) с `confidence 0..1`; `(c)` беззубые зоны имплантации для фоновой нарезки `4/6/9/12/16` срезов.
4. **Шаг 4 — Жёсткий детерминированный верификатор (Analytics Guard):**
   - Переводит `norm1000 → worldMm`, притягивает точки через `snapWorldPointToAlveolarRidge` строго на центр костного гребня (`±3 мм`) и **проверяет реальные `HU` под каждой точкой**: если модель поставила точку в воздух (`HU < boneFloor`) или с низким `confidence < 0.65`, точка отклоняется в пользу 0-ML аналитики.
5. **Обязательный A/B тест перед продом (ничего не принимать на веру!):**
   - На полном локальном корпусе `.dcm` пациентов (включая `Ez3D2009`, `Picasso`, новые папки `Downloads` и выделенную когорту **полностью беззубых** томов) честно сравниваем **0-ML аналитику** против **гибридного 1-запросного коллажа**: фиксируем `RMSE (мм)` по дугам верхней/нижней челюсти, `% без ручной правки на беззубых`, `FDI F1`, время и цену `₽/скан`.

---


---

<!-- ARCHIVED_FROM: CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md:711-842 -->
> **Архивный фрагмент:** `CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`, строки `711–842` — Раздел 4. Doctor Clinical Style Learning и PatientLongitudinalMemory

## Раздел 4. Doctor Clinical Style Learning и Продольная Клиническая Память Пациента

### 4.1. Почему ручная «память» (`copilotMemoryFacts`) не взлетает и как работает автообучение стиля врача

Текущая система памяти в [`doctorPreferences.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/db/schema/doctorPreferences.ts) и [`agentSettingsAndMemoryRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/agent/agentSettingsAndMemoryRoutes.ts) — это ручной список текстовых строк `copilotMemoryFacts`. На практике 95% стоматологов никогда не садятся вручную писать правила «я люблю Эстелайт А3 и Убистезин 1:200k». С другой стороны, наивный подход «подсовывать в RAG 30 прошлых дневников целиком» раздувает промпт на `+4 000` токенов, снижает качество следования инструкциям и создаёт риск утечки чужих диагнозов в текущий приём.

Правильное системное решение — **двухслойный `DoctorClinicalStyleEngine`**, который незаметно учится на **реально подписанных врачом приёмах** (`visits.status = 'signed'`) и укладывает весь индивидуальный почерк врача в **`<= 250` детерминированных токенов**:

```mermaid
flowchart LR
  SIGNED["Подписанный визит врача\nvisits + treatment_items + tooth_state_history"] --> JOB["Фоновая задача\nsystem_background_jobs\n(не тормозит UI)"]
  JOB --> STAT["Слой 1: SQL-статистика (0 ₽, < 15 мс)\nТоп материалов и анестетиков\nСвязки услуг (co-occurrence)\nМетрики длины и структуры дневника"]
  JOB -- "Раз в 10 подписанных визитов" --> SEM["Слой 2: Style Synthesizer (Lite LLM)\nОбезличенные 10 последних дневников\nstyleFingerprint <= 180 токенов"]
  STAT --> PROF["PG18: doctor_clinical_style_profiles\nPK (organization_id, doctor_id) · FORCE RLS"]
  SEM --> PROF
  PROF -- "Инжекция <= 250 ток." --> BRAIN["Ambient Scribe · Agent Harness · Revenue Guard"]
  PROF <--> UI["Прозрачный UI в DoctorVoiceStyleCard\nЗакрепить · Отключить факт · Заморозить · Сбросить"]
```

**Из чего состоит `DoctorClinicalStyleProfile` (строгая структура, без свалки строк):**
1. **`clinicalPreferences` (Слой 1 — 100% SQL-факты, обновляются после каждого подписанного визита):**
   - `topAnesthetics[]`: топ-3 анестетика из `treatment_items` / протоколов анестезии с долей использования (например, `Убистезин 4% 1:200k — 78%`).
   - `preferredMaterialsByZone`: любимый композит/силер/система имплантов по категориям (`posterior_composite`, `anterior_composite`, `endo_sealer`, `implant_system`).
   - `coOccurringServiceBundles[]`: **матрица совместной встречаемости услуг в реальных счетах врача** (`triggerServiceId → companionServiceIds[]` с порогом `support >= 5 визитов` и `confidence >= 0.70`). Пример: у д-ра Иванова в 91% случаев с лечением среднего кариеса идут *«Анестезия инфильтрационная»* и *«Изоляция коффердамом»*. Эта матрица одновременно ускоряет `Ambient Scribe` и питает `Revenue Leakage Guard` (Раздел 5.4)!
   - `diaryStyleMetrics`: `{ verbosity: "telegraphic" | "balanced" | "detailed", avgObjectiveChars, prefersIcd10Prefix: boolean, usesStandardNormPhrase: string }`.
2. **`phrasingFingerprint` (Слой 2 — редкий LLM-синтез раз в 10 подписанных визитов, `~3 коп` за обновление):**
   - Краткое (`<= 180` токенов) описание характерного стиля формулировок врача («Пишет объективный статус короткими номинативными фразами через точку с запятой; всегда фиксирует перкуссию и термопробу; после эндодонтии даёт развёрнутый блок рекомендаций по боли при накусывании»).
   - **Инвариант Anti-Model-Collapse:** синтезатор берёт *финальный подписанный текст врача* и **сравнивает его с исходным черновиком ИИ** (`diff(aiDraft, signedText)`)! Если врач систематически вычёркивает какую-то фразу ИИ или заменяет «пломба светового отверждения» на «эстетическая реставрация» — именно эта *дельта правок врача* получает максимальный вес при обновлении профиля!

**Защита от утечек и деградации промпта:**
- **Жёсткая изоляция `(organization_id, doctor_id)` + `FORCE RLS`:** профиль одного врача физически недоступен в контексте другого врача и никогда не пересекает границу тенанта.
- **Сырые данные пациентов никогда не попадают в профиль:** `Style Synthesizer` работает строго через `AiPrivacySession`, сохраняя только абстрактные стилистические паттерны и ссылки на `service_catalog_items.id`.
- **Стартовый фолбэк для нового врача (День 1, `< 5` подписанных визитов):** пока у врача не набралось `>= 5` собственных визитов (`trigger_visits < 5`), `DoctorClinicalStyleEngine` подставляет лёгкий типовой шаблон его специальности (`therapy` / `surgery` / `prosthetics` / `ortho`), плавно замещая его реальным почерком врача по мере накопления подписанных карт (0 «холодного старта»).
- **Канонический SQL-экстрактор Слоя 1 (с обязательным фильтром `is_training_sandbox = false` и защитой от возвратов `8bm`):**
```sql
-- Исполняется в короткой runReadTx (FORCE RLS) после подписи визита — 0 ₽, < 15 мс!
-- Фильтрует учебные/демо-визиты (is_training_sandbox = false) и возвращённые позиции (status != 'refunded').
WITH doctor_signed_visits AS (
  SELECT v.id AS visit_id
  FROM visits v
  JOIN organizations o ON o.id = v.organization_id
  WHERE v.organization_id = current_setting('app.current_tenant')::uuid
    AND v.doctor_id = $1
    AND v.status = 'signed'
    AND v.signed_at IS NOT NULL
    AND COALESCE(v.is_training_sandbox, false) = false
    AND COALESCE(o.is_training_sandbox, false) = false
  ORDER BY v.signed_at DESC
  LIMIT 200
),
visit_services AS (
  SELECT DISTINCT ti.visit_id, ti.service_catalog_item_id AS service_id
  FROM treatment_items ti
  JOIN doctor_signed_visits dsv ON dsv.visit_id = ti.visit_id
  WHERE ti.service_catalog_item_id IS NOT NULL
    AND COALESCE(ti.status, 'completed') NOT IN ('cancelled', 'refunded')
),
service_totals AS (
  SELECT service_id, COUNT(*)::int AS trigger_visits
  FROM visit_services
  GROUP BY service_id
  HAVING COUNT(*) >= 5
)
SELECT
  a.service_id AS trigger_service_id,
  b.service_id AS companion_service_id,
  COUNT(*)::int AS support_visits,
  ROUND((COUNT(*)::numeric / st.trigger_visits::numeric), 3) AS confidence
FROM visit_services a
JOIN visit_services b
  ON a.visit_id = b.visit_id
  AND a.service_id <> b.service_id
JOIN service_totals st ON st.service_id = a.service_id
GROUP BY a.service_id, b.service_id, st.trigger_visits
HAVING COUNT(*) >= 5
   AND (COUNT(*)::numeric / st.trigger_visits::numeric) >= 0.70
ORDER BY confidence DESC, support_visits DESC
LIMIT 40;
```
- **Полный контроль врача (Trust UX):** в настройках профиля врача (`DoctorVoiceStyleCard` / `S4`) каждый автовыученный паттерн виден в виде прозрачного тега (`Авто: Убистезин 1:200k (14 визитов) [Закрепить] [✕]`), плюс переключатель `Автообучение по подписанным визитам` и кнопка `Сбросить стиль`.

### 4.2. Продольная клиническая память пациента (`PatientLongitudinalMemory`) — без векторной БД!

На ПК с `4 ГБ ОЗУ` и HDD поднимать векторную БД (Qdrant/pgvector-HNSW на гигабайты эмбеддингов) для стоматологической карты — архитектурный перебор. Стоматологическая история пациента **естественным образом индексируется по 52 зубам FDI, системным стоп-факторам и статусам плана лечения**.

При открытии визита или запуске сессии ассистента сервис `PatientContextCompiler` выполняет **1 короткий `runReadTx` (`< 15 мс`, 0 LLM-вызовов)** и собирает структурированный `PatientClinicalSnapshot` (`<= 350` токенов), который подаётся в динамический блок контекста:

```ts
export interface PatientClinicalSnapshot {
  readonly patientAgeYears: number | null;     // возраст без точной даты рождения (152-ФЗ!)
  readonly weightKg: number | null;            // критично для детей (<= 5 мг/кг артикаина)
  readonly stopFactors: {
    readonly allergies: readonly string[];     // неприкосновенно при компактификации!
    readonly systemicRisks: readonly string[]; // антикоагулянты, бисфосфонаты, диабет, гипертония
    readonly isPregnantOrLactating: boolean;
  };
  readonly activeToothTrajectories: ReadonlyArray<{
    readonly toothNumber: number;              // FDI 11-48 / 51-85
    readonly currentState: string;
    readonly recentTimeline: string;           // "03.2025 кариес -> 09.2025 эндодонтия (AH Plus)"
    readonly activeWarrantyUntil?: string;     // защита от выставления счёта на гарантийную переделку!
  }>;
  readonly readyLabOrders: ReadonlyArray<{
    readonly orderId: string;
    readonly workType: string;                 // "Коронка ZrO2 на 26"
    readonly labStatus: "ready_in_clinic" | "try_in_pending";
  }>;
  readonly activeImplantRegistrations: ReadonlyArray<{
    readonly toothNumber: number;
    readonly implantLabel: string;             // "Osstem TSIII 4.0x10 (приживление 4 мес.)"
    readonly osseointegrationReadyForCrown: boolean;
  }>;
  readonly activeAbonementsSummary: ReadonlyArray<{
    readonly title: string;                    // "Годовая программа гигиены"
    readonly remainingUses: number;            // чтобы ИИ не выставлял платный дубль при наличии абонемента!
  }>;
  readonly deferredClinicalTails: ReadonlyArray<{
    readonly toothNumber?: number;
    readonly recommendation: string;           // "Коронка на 26 (план от 04.2025, отложено)"
    readonly monthsAgo: number;
  }>;
  readonly lastSignedVisitSummary: string | null; // <= 120 слов из последнего визита
}
```

**Что это даёт врачу у кресла мгновенно:**
- Врач открывает карту пациента и спрашивает «Что там по 36-му?» или начинает осмотр — ассистент уже знает всю траекторию зуба 36 за 3 года, видит, что коронка 26 уже приехала из ЗТЛ (`readyLabOrders`), что имплантат в позиции 46 прошёл 4 месяца остеоинтеграции и готов к протезированию (`activeImplantRegistrations`), учитывает остаток визитов по семейному/личному абонементу (`activeAbonementsSummary` — не выставляет двойной счёт!) и видит действующую гарантию на пломбу зуба 16.
- Накопленные в `DoctorClinicalStyleEngine` пары совместного назначения (`coOccurringServiceBundles`, `>= 75%` частоты) автоматически питают не только `VisitCompletenessGuardService`, но и **персональные 3-Tier пресеты врача («Эконом / Стандарт / Премиум»)** и шаблонный каталог `agent_skills` (без ручной сборки шаблонов с нуля).
- В облачный промпт уходит **только возраст (`42 года`) и обезличенные клинические факты без ФИО и ДР** — естественное усиление 152-ФЗ на уровне архитектуры данных!

---


---

<!-- ARCHIVED_FROM: CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md:1122-1465 -->
> **Архивный фрагмент:** `CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`, строки `1122–1465` — Разделы 9.2–9.3. Исторический SQL DDL 0327 и Fastify/TS/Zod/IPC контракты

### 9.2. Точный PG18 DDL (линейный слот `0327` по сквозной шкале `00_MASTER_EXECUTION_ORDER.md`)

> [!IMPORTANT]
> **Синхронизация шкалы DDL (`00_MASTER_EXECUTION_ORDER.md`):** слоты `0315..0326` закреплены за `B8..V3-B6 / SEC-6 / R2–R6`, поэтому данный чертёж занимает линейный слот **`apps/api/drizzle/0327_v2_v6_clinical_ai_brain_vision_memory_undo.sql`** (в паре со следующим слотом **`0328_c1_c4_ai_configurator_skills_rules_hooks_mcp.sql`**), с обязательными `ENABLE` + `FORCE ROW LEVEL SECURITY` и `GRANT ... TO dente_rls_tester` на каждой таблице, синхронным обновлением Drizzle-схемы и `check:migration-drift = 0`:

```sql
-- 0327_v2_v6_clinical_ai_brain_vision_memory_undo.sql
-- Линейный слот 0327 по 00_MASTER_EXECUTION_ORDER.md (0 коллизий с 0315..0326 и 0328!)
-- Канон DENTE PG18: `--> statement-breakpoint`, `DROP POLICY IF EXISTS "tenant_isolation"`,
-- `app.superuser_bypass` + `NULLIF(current_setting('app.current_tenant', true), '')::uuid`.

-- 1. Расширение телеметрии ai_usage_ledger (Prompt Cache + Latency + Local 0 ₽ учёт + Cost Bucket)
ALTER TABLE "ai_usage_ledger"
  ADD COLUMN IF NOT EXISTS "cached_prompt_tokens" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "latency_ms" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "routing_tier" text NOT NULL DEFAULT 'chairside_fast',
  ADD COLUMN IF NOT EXISTS "cost_bucket" text NOT NULL DEFAULT 'chairside_clinical'
    CHECK ("cost_bucket" IN ('chairside_clinical', 'configurator_manual', 'scheduled_automation', 'vision_implant_critic')),
  ADD COLUMN IF NOT EXISTS "is_local" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ai_usage_ledger_org_visit"
  ON "ai_usage_ledger" ("organization_id", "visit_id") WHERE "visit_id" IS NOT NULL;--> statement-breakpoint

-- 2. Трассируемость модели в radiology_ai_findings (Stage 1 ONNX / Stage 2 VLM / CBCT Implant Critic / ГОСТ Р 59921)
ALTER TABLE "radiology_ai_findings"
  ADD COLUMN IF NOT EXISTS "source" text NOT NULL DEFAULT 'vlm_cloud'
    CHECK ("source" IN ('local_onnx', 'vlm_cloud', 'vlm_local_ollama', 'cbct_implant_critic')),
  ADD COLUMN IF NOT EXISTS "model_version" text,
  ADD COLUMN IF NOT EXISTS "model_sha256" text;--> statement-breakpoint

-- 3. Автообучаемый клинический профиль стиля врача (100% изоляция по org + doctor)
CREATE TABLE IF NOT EXISTS "doctor_clinical_style_profiles" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "doctor_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "auto_learning_enabled" boolean NOT NULL DEFAULT true,
  "frozen" boolean NOT NULL DEFAULT false,
  "signed_visits_analyzed" integer NOT NULL DEFAULT 0,
  "clinical_preferences_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "co_occurring_bundles_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "phrasing_fingerprint" text,
  "pinned_facts_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "suppressed_facts_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "last_synthesized_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_doctor_style_org_doctor" UNIQUE ("organization_id", "doctor_id")
);--> statement-breakpoint

ALTER TABLE "doctor_clinical_style_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "doctor_clinical_style_profiles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "doctor_clinical_style_profiles";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "doctor_clinical_style_profiles"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 4. Human-in-the-Loop обратная связь врача по находкам Dental Vision (калибровка + ГОСТ Р 59921)
CREATE TABLE IF NOT EXISTS "radiology_ai_feedback" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "imaging_study_id" uuid NOT NULL REFERENCES "public"."imaging_studies"("id") ON DELETE CASCADE,
  "finding_id" uuid REFERENCES "public"."radiology_ai_findings"("id") ON DELETE SET NULL,
  "doctor_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
  "verdict" text NOT NULL CHECK ("verdict" IN (
    'confirmed', 'reclassified_tooth', 'rejected_glare_artifact',
    'rejected_false_positive', 'missed_pathology_added'
  )),
  "original_tooth_code" text,
  "corrected_tooth_code" text,
  "original_class" text,
  "corrected_class" text,
  "original_confidence" numeric(4, 3),
  "corrected_box_json" jsonb,
  "device_model" text,
  "model_version" text NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_radiology_ai_feedback_org_study"
  ON "radiology_ai_feedback" ("organization_id", "imaging_study_id", "created_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_radiology_ai_feedback_org_device_class"
  ON "radiology_ai_feedback" ("organization_id", "device_model", "original_class");--> statement-breakpoint

ALTER TABLE "radiology_ai_feedback" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "radiology_ai_feedback" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "radiology_ai_feedback";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "radiology_ai_feedback"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 5. Серверный транзакционный Undo-леджер с поштучным Optimistic Lock для автономных действий агента, Ambient Scribe и КЛКТ Имплант-Критика
CREATE TABLE IF NOT EXISTS "ai_action_undo_ledger" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "undo_batch_id" uuid NOT NULL,
  "actor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
  "session_id" uuid REFERENCES "public"."copilot_sessions"("id") ON DELETE SET NULL,
  "visit_id" uuid REFERENCES "public"."visits"("id") ON DELETE SET NULL,
  "entity_type" text NOT NULL CHECK ("entity_type" IN (
    'tooth_states', 'visits', 'treatment_items', 'patient_invoices', 'appointments', 'cbct_implant_plans'
  )),
  "entity_id" uuid NOT NULL,
  "action_label_ru" text NOT NULL,
  "before_snapshot_json" jsonb NOT NULL,
  "after_snapshot_json" jsonb NOT NULL,
  "expected_after_hash" text NOT NULL,         -- SHA-256 Optimistic Lock: защита от затирания ручной правки врача!
  "status" text NOT NULL DEFAULT 'applied' CHECK ("status" IN ('applied', 'reverted', 'skipped_manual_override', 'locked_by_sign', 'locked_by_payment')),
  "skip_reason" text,
  "reverted_at" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL DEFAULT (now() + interval '24 hours'),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_ai_undo_org_batch"
  ON "ai_action_undo_ledger" ("organization_id", "undo_batch_id", "created_at" DESC);--> statement-breakpoint

ALTER TABLE "ai_action_undo_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_action_undo_ledger" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "ai_action_undo_ledger";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_action_undo_ledger"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- 6. Abridge Linked Evidence — привязка полей дневника и строк сметы к цитатам диалога (без хранения сырого аудио)
CREATE TABLE IF NOT EXISTS "visit_ambient_evidence" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "public"."organizations"("id") ON DELETE CASCADE,
  "visit_id" uuid NOT NULL REFERENCES "public"."visits"("id") ON DELETE CASCADE,
  "target_kind" text NOT NULL CHECK ("target_kind" IN ('diary_field', 'tooth_update', 'billing_item')),
  "target_key" text NOT NULL,
  "speaker_role" text NOT NULL CHECK ("speaker_role" IN ('doctor', 'patient', 'assistant', 'unknown')),
  "start_ms" integer NOT NULL DEFAULT 0,
  "end_ms" integer NOT NULL DEFAULT 0,
  "quote_text" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_visit_ambient_evidence_org_visit"
  ON "visit_ambient_evidence" ("organization_id", "visit_id");--> statement-breakpoint

ALTER TABLE "visit_ambient_evidence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "visit_ambient_evidence" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "visit_ambient_evidence";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "visit_ambient_evidence"
  USING (
    current_setting('app.superuser_bypass', true) = 'on'
    OR "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  )
  WITH CHECK (
    "organization_id" = NULLIF(current_setting('app.current_tenant', true), '')::uuid
  );--> statement-breakpoint

-- Обязательный GRANT для не-суперпользователя RLS-тестов на все 4 новые таблицы слота 0327:
-- IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ... TO dente_rls_tester;
```

---

### 9.3. Точные Fastify `routeFactories`, TypeScript/Zod и Worker/IPC контракты

**Железное правило PG18 (`8bo`):** ни один внешний HTTP/LLM/STT вызов и ни один запуск ONNX Worker **НЕ СМЕЕТ** выполняться внутри открытой транзакции `runReadTx` / `runWriteTx` (пул `max: 10`, в `LOW_SPEC: 5`!). Все AI/Vision/Speech маршруты регистрируются строго через `defineStreamRoute` (короткими `runReadTx` до и `runWriteTx` после инференса) или через `defineTenantQuery`/`defineTenantMutation` для чисто БД-операций.

| Метод и путь Fastify | Фабрика (`routeFactories.ts`) | Право RBAC | Назначение и ключевой контракт |
|---|---|---|---|
| `POST /api/ai/ambient/extract-delta` | `defineStreamRoute` | `clinical.write` | Принимает `{ visitId, patientId, segments: DiarizedTranscriptSegment[], currentDraft }` → `runReadTx` (прайс + `DoctorStyleProfile`) → LLM-диффер (`AiPrivacySession`) → `pg_trgm` `ServiceCatalogMatcher` → возвращает `{ toothDiffs, diaryDiff, billingProposals (*Kopecks), unmatchedIntents, evidenceSpans }` |
| `POST /api/imaging/studies/:id/vision-local` | `defineStreamRoute` | `clinical.imaging.write` | Запускает Stage 1 локальный Apache-2.0 ONNX Worker (FDI + 10 патологий + `ImagingQualityGate`), работает в `rf_only` и офлайне; пишет `attentionZones[]` в `radiology_ai_findings` и `imaging_annotations` |
| `POST /api/imaging/studies/:id/feedback` | `defineTenantMutation` | `clinical.imaging.write` | Сохраняет HITL-вердикт врача (`confirmed` / `rejected_glare_artifact` / `reclassified_tooth` / `missed_pathology_added`) в `radiology_ai_feedback` + пересчитывает локальный калибровочный порог для `deviceModel` (`Idempotency-Key` UUIDv7) |
| `GET /api/imaging/patients/:patientId/temporal-diff` | `defineTenantQuery` (`READ ONLY`) | `clinical.imaging.read` | Параметры `?baseStudyId=...&compareStudyId=...&toothCode=...`; возвращает выровненную дельту площадей очагов и статусы `IMPROVED / STABLE / NEW` для `RadiologyDarkroom 2×1` |
| `POST /api/ai/treatment-plan/synthesize-3tier` | `defineStreamRoute` | `clinical.write` | Принимает `{ patientId, visitId?, studyId?, voiceSummary?, selectedTeeth[] }` → собирает 3 варианта плана (`economy / optimum / premium`) строго из живого `service_catalog_items` (`*Kopecks BIGINT`) |
| `GET /api/ai/doctor-style` / `PATCH /api/ai/doctor-style` / `POST /api/ai/doctor-style/reset` | `defineTenantQuery` / `defineTenantMutation` | `agent.read` / `agent.write` | Просмотр, закрепление/скрытие отдельных автовыученных привычек, заморозка и сброс `doctor_clinical_style_profiles` |
| `POST /api/imaging/cbct/implant-critic` | `defineStreamRoute` | `clinical.imaging.write` | Принимает `2048×1536` калиброванный PNG-коллаж (`<= 4 МБ`, 0 ПДн) + JSON замеров Stage 1 → ВНЕ PG TX вызывает слот `flagship_vision_critic` (строго через `Sealed AI Gateway Relay` / `ModelManifestV2` с учётом `aiPrivacyPolicy`: `rf_only` vs `allow_deidentified_external`) → Zod-вердикт 10 ловушек + `ghostCorrectionVector` + запись в `radiology_ai_findings` (`source = 'cbct_implant_critic'`) |
| `POST /api/agent/undo/:undoBatchId` & `POST /api/agent/undo/:undoBatchId/items/:ledgerItemId` | `defineTenantMutation` | `agent.write` | Атомарно откатывает батч (`mode: 'batch_safe' | 'batch_strict'`) или 1 конкретный элемент по `expected_after_hash` (сохраняя ручные правки врача как `skipped_manual_override`; `409` если визит подписан или счёт оплачен), `ORDER BY entity_id ASC FOR UPDATE`, `Idempotency-Key` UUIDv7 |
| `GET /api/visits/:visitId/proactive-guards` | `defineTenantQuery` (`READ ONLY`) | `clinical.read` | За `< 15 мс` возвращает активные неблокирующие чипы Revenue Leakage + MedLegal (ИДС/МКБ-10) + пассивные стоп-факторы |
| `GET /api/ai/models/vault-status` / `POST /api/ai/models/vault-install` | `defineTenantQuery` / `defineStreamRoute` | `system.it_admin` | Статус и потоковая установка локальных Apache-2.0 / MIT весов (`D-FINE`, `GigaAM v3`) с SHA-256 проверкой и SSE-прогрессом |

**Канонический IPC-контракт `DentalVisionWorkerPool` (`Node Worker Thread` ↔ Fastify / Electron):**
```ts
export interface VisionWorkerJobRequest {
  readonly jobId: string;                     // UUIDv7
  readonly priority: "interactive" | "background_ingest";
  readonly modality: "opg" | "rvg" | "cbct_slice" | "photo";
  readonly filePath: string;                  // валидирован LocalPacsStorageService
  readonly runQualityGate: boolean;
  readonly runFdiDetector: boolean;
  readonly runPathologyDetector: boolean;
  readonly confidenceFloorByClass?: Readonly<Record<string, number>> | undefined;
}

export interface VisionWorkerJobResponse {
  readonly jobId: string;
  readonly modelVersions: { readonly fdi?: string; readonly pathology?: string };
  readonly inferenceMs: number;
  readonly quality: {
    readonly passed: boolean;
    readonly warnings: ReadonlyArray<"overexposed" | "underexposed" | "motion_blur" | "apex_cropped">;
  };
  readonly teeth: ReadonlyArray<{
    readonly fdiCode: string;                 // "11".."48" | "51".."85"
    readonly confidence: number;
    readonly box: { x: number; y: number; width: number; height: number }; // строго [0..1]
  }>;
  readonly findings: ReadonlyArray<{
    readonly findingClass: string;
    readonly labelRuClinician: string;
    readonly labelRuPatient: string;
    readonly toothCode: string | null;        // IoU-сопоставление с teeth[]
    readonly confidence: number;
    readonly box: { x: number; y: number; width: number; height: number };
  }>;
}
```

**Канонические доменные контракты `@dental/shared` для Волн `V2`, `V4` и `V6` (`exactOptionalPropertyTypes: true`, `*Kopecks BIGINT`):**
```ts
// 1. V2: Контракт потокового Ambient Scribe экстрактора + живого прайса + Abridge Linked Evidence
export interface AmbientEvidenceSpan {
  readonly segmentId: string;
  readonly speakerRole: "doctor" | "patient" | "assistant" | "unknown";
  readonly startMs: number;
  readonly endMs: number;
  readonly quoteText: string;
}

export interface AmbientBillingProposal {
  readonly serviceCatalogItemId: string;      // строго реальный UUID из service_catalog_items!
  readonly serviceCode: string | null;
  readonly title: string;
  readonly toothNumber?: number | undefined;
  readonly quantity: number;
  readonly unitPriceKopecks: number;          // BIGINT, 0 float *Rub!
  readonly totalPriceKopecks: number;
  readonly matchConfidence: number;           // 0..1 (pg_trgm + doctor co-occurrence boost)
  readonly evidence: readonly AmbientEvidenceSpan[];
}

export interface AmbientUnmatchedIntent {
  readonly canonicalAction: string;
  readonly spokenPhrase: string;
  readonly toothNumber?: number | undefined;
  readonly topCandidates: ReadonlyArray<{
    readonly serviceCatalogItemId: string;
    readonly title: string;
    readonly unitPriceKopecks: number;
  }>;
}

export interface AmbientExtractDeltaResponse {
  readonly toothDiffs: ReadonlyArray<{
    readonly toothNumber: number;             // FDI 11..48 | 51..85
    readonly surfaces: readonly ("M" | "O" | "D" | "V" | "L" | "C")[]; // канонический ToothSurfaceKey из dentalFormulaSurfaces.ts (синонимы "B"->"V", "I"->"O" нормализуются до записи)
    readonly chartState: string;
    readonly icd10Code?: string | undefined;
    readonly diagnosisLabel: string;
    readonly action: "treated" | "planned" | "watch";
    readonly evidence: readonly AmbientEvidenceSpan[];
  }>;
  readonly diaryDiff: {
    readonly complaint?: string | undefined;
    readonly anamnesis?: string | undefined;
    readonly objectiveStatus?: string | undefined;
    readonly diagnosis?: string | undefined;
    readonly treatmentDone?: string | undefined;
    readonly treatmentPlan?: string | undefined;
    readonly recommendations?: string | undefined;
    readonly evidenceByField: Readonly<Record<string, readonly AmbientEvidenceSpan[]>>;
  };
  readonly billingProposals: readonly AmbientBillingProposal[];
  readonly unmatchedIntents: readonly AmbientUnmatchedIntent[];
}

// 2. V4: Контракт автообучаемого профиля стиля врача (<= 250 токенов при инжекции)
export interface DoctorCoOccurringBundle {
  readonly triggerServiceId: string;
  readonly companionServiceIds: readonly string[];
  readonly supportVisits: number;             // >= 5 подписанных визитов
  readonly confidence: number;                // >= 0.70
}

export interface DoctorClinicalStyleProfileContract {
  readonly doctorId: string;
  readonly autoLearningEnabled: boolean;
  readonly frozen: boolean;
  readonly signedVisitsAnalyzed: number;
  readonly topAnesthetics: ReadonlyArray<{ readonly name: string; readonly share: number }>;
  readonly preferredMaterialsByZone: Readonly<Record<string, string>>;
  readonly coOccurringBundles: readonly DoctorCoOccurringBundle[];
  readonly phrasingFingerprint: string | null; // <= 180 токенов, diff(aiDraft, signedText)
  readonly pinnedFacts: readonly string[];
  readonly suppressedFacts: readonly string[];
}

// 3. V6: Контракт 30-секундного 3-Tier Плана лечения (строго из живого прайса клиники)
export interface TreatmentPlanTierVariant {
  readonly tier: "economy" | "optimum" | "premium";
  readonly titleRu: string;
  readonly patientBenefitSummaryRu: string;   // спокойный клинический язык без канцелярита
  readonly estimatedVisitsCount: number;
  readonly totalKopecks: number;              // BIGINT, сумма строго по stages[].items[]
  readonly ndflDeductionEstimateKopecks: number; // Расчётный ориентир вычета с учётом лимита 150 000 ₽ по Коду 1 vs безлимитного Кода 2 (стык с L4 КНД 1151156, 0 обещания 13% сверх лимита!)
  readonly stages: ReadonlyArray<{
    readonly stageOrder: number;
    readonly stageTitleRu: string;
    readonly items: ReadonlyArray<{
      readonly serviceCatalogItemId: string;
      readonly title: string;
      readonly toothNumber?: number | undefined;
      readonly quantity: number;
      readonly unitPriceKopecks: number;
      readonly lineTotalKopecks: number;
    }>;
  }>;
}

export interface Synthesize3TierPlanResponse {
  readonly patientId: string;
  readonly sourceStudyId?: string | undefined;
  readonly variants: readonly [
    TreatmentPlanTierVariant,                 // economy
    TreatmentPlanTierVariant,                 // optimum
    TreatmentPlanTierVariant                  // premium
  ];
  readonly unmatchedRecommendations: readonly string[]; // если в прайсе нет нужной категории
}
```

---


