# Архив `AI_ASSISTANT_TOOL_REGISTRY.md` (удалённые разделы исторического среза `2026-11-22`)

> Перенесено 1:1 из `.agents/AI_ASSISTANT_TOOL_REGISTRY.md` (`Batch341`, `2026-12-30`) для соблюдения порога `<= 700L` и очистки живого реестра от инструментов, удалённых по Мандату `8y` / отсутствующих в `apps/api/src/ai/dentalTools/index.ts`.
> Живой реестр инструментов: [`apps/api/src/ai/dentalTools/index.ts`](../../apps/api/src/ai/dentalTools/index.ts), [`08S_AGENT_TOOL_MANUAL_AND_ANY_LLM_HARNESS.md`](../architecture/v2-horizon/08S_AGENT_TOOL_MANUAL_AND_ANY_LLM_HARNESS.md) и `GET /api/ai/model-manifest`.

---

### 1. `calculate_anesthesia` *(удалён по Мандату `8y`, нет в живом реестре)*
- Файл реализации (исторический срез `2026-11-22`): `apps/api/src/ai/dentalTools/clinicalCalculators.ts#L20-L170` (сейчас — тонкий фасад реэкспорта `calculatorModules/index.js`).
- Назначение: Расчет предельно допустимой дозы местного анестетика (артикаин 4% 1:100 000, артикаин 4% 1:200 000, мепивакаин 3% без вазоконстриктора) по массе тела с учетом кардио-рисков и беременности по протоколам СтАР / Malamed.
- Входная Zod-схема:
  ```typescript
  z.object({
    patientWeightKg: z.number().min(5).max(300).describe("Масса тела пациента в кг"),
    anestheticType: z.enum(["articaine_1_100000", "articaine_1_200000", "mepivacaine_3_plain", "auto"]).default("auto"),
    hasCardiovascularRisk: z.boolean().default(false),
    isPregnancy: z.boolean().default(false),
    plannedCarpules: z.number().min(0.5).max(15).default(1),
  })
  ```
- Схема ответа:
  ```typescript
  {
    drugName: string;
    tradeNameSample: string;
    maxDoseMg: number;
    mgPerCarpule: number;
    maxCarpulesByAnesthetic: number;
    maxCarpulesByEpinephrine: number;
    absoluteMaxCarpules: number;
    recommendedCarpules: number;
    plannedCarpules: number;
    totalEpinephrineMcg: number;
    maxSafeEpinephrineMcg: number;
    warnings: string[];
    safeToProceed: boolean;
    clinicalProtocolSummary: string;
  }
  ```

---

### 2. `check_somatic_risks` *(удалён, нет в живом реестре)*
- Файл реализации (исторический срез `2026-11-22`): `apps/api/src/ai/dentalTools/clinicalCalculators.ts#L175-L330` (сейчас — тонкий фасад реэкспорта `calculatorModules/index.js`).
- Назначение: Скрининг соматических стоп-факторов: прием антикоагулянтов (варфарин, ксарелто) перед удалением зуба, риск остеонекроза челюсти (MRONJ) при терапии бисфосфонатами/деносумабом, аллергия на бета-лактамы, декомпенсированный диабет (HbA1c > 7.5%) перед имплантацией.
- Входная Zod-схема:
  ```typescript
  z.object({
    plannedProcedure: z.enum(["extraction", "implantation", "endodontics", "hygiene", "orthodontics", "prosthetics"]),
    knownDiagnoses: z.array(z.string()).default([]),
    currentMedications: z.array(z.string()).default([]),
    knownAllergies: z.array(z.string()).default([]),
    hba1cPercent: z.number().min(4).max(18).optional(),
  })
  ```
- Схема ответа:
  ```typescript
  {
    procedure: string;
    riskLevel: "low" | "moderate" | "high" | "critical_contraindication";
    canProceed: boolean;
    contraindications: string[];
    warnings: string[];
    recommendedActions: string[];
    safeAlternatives: string[];
  }
  ```

---

### 7. `chairside_emergency_rescue` *(удалён, нет в живом реестре)*
- Файл реализации (исторический срез `2026-11-22`): `apps/api/src/ai/dentalTools/clinicalCalculators.ts#L715-L895` (сейчас — тонкий фасад реэкспорта `calculatorModules/index.js`).
- Назначение: Экстренные протоколы у стоматологического кресла: анафилактический шок (адреналин 0.5 мг в/м в бедро), гипохлоритная авария (промывание физраствором, дексаметазон, холод), облом инструмента в корневом канале, перфорация корня/бифуркации (МТА/Биодентин), токсичность местных анестетиков (интралипид 20%).
- Входная Zod-схема:
  ```typescript
  z.object({
    emergencyType: z.enum([
      "anaphylactic_shock",
      "hypochlorite_accident",
      "broken_instrument_in_canal",
      "root_canal_perforation",
      "local_anesthetic_toxicity",
      "vasovagal_syncope",
      "hypertensive_crisis"
    ]),
    patientWeightKg: z.number().min(5).max(250).optional(),
  })
  ```
