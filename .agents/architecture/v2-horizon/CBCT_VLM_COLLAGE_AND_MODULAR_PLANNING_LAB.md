# Живая лаборатория: КЛКТ-коллажи, оптимальность ОПТГ и модульный VLM-пайплайн (`OPEN / NEVER AUTO-CLOSE`)

> **Актуализация `2027-01-02` (`HEAD = ee0f759563`, `DocsSync-Wave61`):** поверх `2026-12-30` вошёл **`B624` (`ee0f759563`)** (`cbctAutoArchEngine.ts`, `cbctMemoryPurge.ts:18,182,256` ↔ `UnifiedCbctSharedGlEngine.ts`, `imagingApi.ts`). Открыты: мутант `A59-13-ignore-z-sign` `SURVIVED` (`cbctAutoArchEngine.ts:670`, `jawPresence: "unknown"`), `cbctAutoArchEngine.test.ts:237` (`15 !== 16`), `UnifiedCbctSharedGlEngine` без вызовов в живом MPR UI; **`DeepSeek 4.1 LOCKED`**.
>
> **Статус темы:** `🔬 АКТИВНОЕ ИССЛЕДОВАНИЕ — НЕ ЗАКРЫВАТЬ!` К этому документу возвращаемся итеративно на каждой радиологической и AI-волне.  
> **Дата создания:** `2026-12-28` (`HEAD = e6d81b4b5b`) · **Обновлено:** `2026-12-30` (`HEAD = 52dafa8885`, `DocsSync-Wave24` — `B238` `52dafa8885`, `B218` `36fae20277`, `B235` `8a42c34581`, `B234` `3a43653ced`, `B226` `1f9a74d5df`, `B224` `7e1590c177`, `B220` `240b5891a9`, `B217` `8c37f53799` ✅: `streamDecompress` `#980` `131→2`, `useCbctStudioModalState.ts 753L→139L`; открыто: `B242` `4` OOM `file.arrayBuffer()` + `5` `res.arrayBuffer()`, `B241` `v3f7ImplantStudioAndFocus6G.test.tsx:472,609`, `ConsultationBottomDock.tsx:122,241` TZ, `3` `"Анализ..."` в `imaging/`, `modalStatePureHelpers.ts:18`; **`DeepSeek 4.1 LOCKED` до решения владельца!**)  
> **Связанные SSOT:** [`08J_AI_EVAL_FLYWHEEL_VOICE_CLINICAL_BENCHMARK_AND_ZERO_HALLUCINATION_ARCHITECTURE.md`](./08J_AI_EVAL_FLYWHEEL_VOICE_CLINICAL_BENCHMARK_AND_ZERO_HALLUCINATION_ARCHITECTURE.md) · [`CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md`](./CLINICAL_AI_BRAIN_AND_DENTAL_VISION_BLUEPRINT.md) · [`08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`](./08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md) · [`SYSTEMIC_ROT_RATCHET.md`](../../../SYSTEMIC_ROT_RATCHET.md) · [`00_MASTER_EXECUTION_ORDER.md`](./00_MASTER_EXECUTION_ORDER.md)  
> **Архивные ревью V2 / V3.1:** `docs/proofs/cbct-collage-v3-lab/` (`98bbb7a64d`, `ACCEPT 9.5/10` по визуальной чистоте — **НЕ** доказывает, что ОПТГ-раскладка оптимальна для диагностической точности слабой/быстрой VLM!).

---

## 0. ЖЕЛЕЗНЫЙ МАНДАТ (ОТДЕЛЬНЫЙ ТРЕК КТ/КЛКТ/ОПТГ/DICOM — НОЛЬ ХАРДКОДА!)

> **Дословная директива владельца (`2026-12-28 23:18–23:20+04`):**
> *«Сносим нахуй весь хардкод, делаем полностью универсально.»*
> *«КТ — это отдельное. Не надо это мешать. Пропиши это в документах. Не то что отдельное, а то что без хардкода ебаного.»*

КЛКТ / ОПТГ / DICOM ведётся **отдельным инженерным контуром** (не смешивать с общей зачисткой брендов CRM, прайсов и шаблонов клиник!) и подчиняется **7 безусловным запретам и инвариантам**:
1. **0 ветвлений по вендору / модели / `scanId`:** запрещены любые `if (scanId === "CT5")` или подстройка параметров под конкретный томограф.
2. **0 фиксированных HU-порогов:** сырые значения CBCT **НЕ являются** калиброванными единицами Хаунсфилда (разброс потолка в корпусе **`6.2×`: `CT5 3835 .. CT9 23849`**). Запрещены любые магические константы типа `-500 / -400 / 360 / 420 / 600 / 1700 / 1800 / 1873 / 2200 / 2300 / 2400 / 2700` в Z-кропе, поиске 3D-поверхности дуги, рендере, автоэкспозиции и `MAR`. Вся физика работает в **безразмерных анатомических единицах `u(v)`** (`vAir → 0.0`, `vSoft → ~0.25`, `vBone → ~0.60`, `vEnamel → ~1.00`, реставрации/металл выше — с честной границей дентин/эмаль без `asinh`-сплющивания эмали!).
3. **Обязательный машинный тест аффинной инвариантности единиц:** любая прод-версия алгоритма обязана проходить прогон на `v' = a * v + b` (например `v' = v * 3.7 + 5000`) с **`maxAbsDiff <= 2 / 255`** относительно оригинала (и на полной челюсти, и на получелюсти).
4. **0 фиксированного размера вокселя `0.2 мм` / ширины `120 мм` / пиксельных радиусов:** все радиусы фокуса, `MTF σ`, толщины среза (`3–4 мм` резцы, `5–6 мм` моляры — или `Gradient Auto-Focus`), шаги луча и `priorSigma` задаются в **физических миллиметрах** (`vol.spacingMm`, `totalArcLengthMm`) и адаптируются к реальным 5 FOV (`full_both_jaws`, `maxilla_only`, `mandible_only`, `hemi_left/right`, `quadrant`).
5. **0 слепых битовых масок и 0 `fit: "fill"`:** строго `resolveEffectiveBitsMask` (не резать `uint16` при `PR=0` и отсутствии retired embedded overlay `0x6000..0x601E`), учёт `bigEndian`, `highBit`, `MONOCHROME1`, `PixelPaddingValue`, `clamp` до LUT-индекса (`>32767` не должен оборачиваться в `0`), типизированный enum `CbctAnatomicalSpan` (`"hemi_left" | "hemi_right"` через исчерпывающий `switch`), строго **`1.00×` изотропный `mm/px`** и `fit: "contain"`.
6. **0 декоративной покраски (`MIP`-оверлеев, `Z³`, `GP-peak`, `closed2d`, `CLAHE`):** сначала диагностика сырых байтов DICOM и сагиттального среза `d_center(s, z)` резцов (доказать, причина размытия в промахе поверхности дуги или в сыром скане!), потом чистая физическая проекция и честная резкость/контраст эмали.
7. **Запрет косметических матриц ±8 яркости:** каждый A/B сравнивает **принципиально разные** оптико-геометрические решения на **всех `10` уникальных КТ корпуса (`CT2 ≠ CT3` — см. §13.11!)** с сагиттальным доказательством и 1:1 кропами резцов/эмали/нижних моляров.

---

> 📦 **Архив 1:1 без потерь (`2026-12-30`):** исторические срезы `§1..§13.20` (включая все дословные вербатимы владельца 1–8, разбор промпта V3.1, модульную схему, `EXP-01..25`, `V9..V11.5c`, `Flash VarB/C/D`, `Wave P1..P4` SSOT, `CT2 ≠ CT3` и вердикты критиков до `W0b-R3`) перенесены 1:1 (`missingNonEmptyLines=0`) в [`_archive/CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB_ARCHIVE.md`](./_archive/CBCT_VLM_COLLAGE_AND_MODULAR_PLANNING_LAB_ARCHIVE.md). В рутинной работе архив **НЕ читать**.
> **Актуальные константы трека (без чтения архива):** **`10`/`11` уникальных томов (`CT2 ≠ CT3`!)** · приоритеты **`P0→P3`** (основа зубочелюстной карты → кариес/периодонтит/пародонтит → ориентиры/план → случайные находки) · **Замок AgentRouter (`DeepSeek 4.1` high) СТРОГО ЗАКРЫТ**, пока `flash` И `flash_lite` не пройдут слепой `P0→P3` (`>=95% P0`, `0` дисквалификаторов, `2` подряд прогона на всех уникальных томах и `5` FOV) · **приёмка ОПТГ/КЛКТ строго глазами на `1:1` (`assertIso`) кропах**.

---

### 13.22. Эталон `Oraxis CT 0.4.9–0.4.12` и волны превосходства X-Ray UI (`2026-12-29`)
- Полная дословная опись всех 12 скриншотов владельца (релиз-ноты `0.4.10–0.4.12`, `Панорама` с `O 5140 / У 1934` `6,5 мм среднее` `Чёткость 2,00` `по зубам`, `ВНЧС` `9+9` косых срезов `0,00 мм` + `0.4.12` 3 ракурса, `Вторая КТ для сравнения` + `3D ViewCube`, `Файл ▾`, `Измерения D/A/R/P/T/G/V`, вкладка `Своя`/`Окно` `8` пресетов + гистограмма + `Качество изображения`, `Сообщить о проблеме` с рамкой захвата) и дорожная карта волн **`W0..W8`** вынесены в [`08AA_ORAXIS_CT_BENCHMARK_VERBATIM_UI_SPEC_AND_XRAY_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08AA_ORAXIS_CT_BENCHMARK_VERBATIM_UI_SPEC_AND_XRAY_WAVES.md).
- **✅ Буквальный разбор Cython + `ctmain.pyd` (`9398a825`, MIT `SHA-256: af71f999...`, `0` ПДн, `web.oxs` НЕ обходился!):**
  - [`ORAXIS_LITERAL_CYTHON_FINDINGS.md`](file:///C:/Clinic_MVP/dental-crm/research/oraxis_ct_reference/extracted_specs/ORAXIS_LITERAL_CYTHON_FINDINGS.md) — точные формулы `levels.pyd` (чисто линейные `O/У` без Beer-Lambert / `compressMetalHuForOpg` / подъёма `24/255`), `arch.pyd::detect` (`tilt` «по зубам»: поперечная `(z,r)` `0.25 мм`, `gaussian(3.0/0.7)` → `sobel(gz,gr)` → `dr/dz ∈ [-0.5,+0.5]` → `σ=4` → `gradient` → `σ=20` → `*-0.6` `±14 мм` → `_front_fade(10..30)` → `clip(±4.0)`), `condyles` (`0.4*bone`, `0.5*soft`, `guess=True`), `condhead.pyd` (`SLIT=0.9`), `lesion.pyd::grow`.
  - [`ORAXIS_LITERAL_FRONTEND_FINDINGS.md`](file:///C:/Clinic_MVP/dental-crm/research/oraxis_ct_reference/extracted_specs/ORAXIS_LITERAL_FRONTEND_FINDINGS.md) — флаги `ctmain.pyd` (`--enable-gpu-rasterization --ignore-gpu-blocklist --disable-gpu-process-crash-limit --force_high_performance_gpu`), локальный GPU-рендер поверх `/api/volume`, `window.oxctSaving()`, `oxreport.pyd` (`scrub()` + игнор сна ПК `Δmonotonic > 5 с`).
  - **Поймано L1 в `manifest_oraxis_ab.json` (1-я КТ `CT5`):** `air=-1018`, `airSoft=1235` → `viewWW=17151` (`M1 laplacianVarRoots=3.8` vs `M0 39.7`, `M1_teeth clipLowPct=71.7%`!), `M4 tilt maxAngleDeg=3.7°` → отправлено `9398a825` прогнать `10/10` КТ + `validFovMask` (отсечь цилиндр `-1024`) + проверку масштаба `dx/dz`.
- **✅ Независимый слепой + коллажный вердикт `Model:"flash"` (`11249ae8`) по `V11.5c` (`120/120`, `maxPeakRssMb = 792.7 < 850`, `allAffineZeroDiff = true`):** **`PARTIAL`**
  - **Победа `C1+C2` (живые моляры НЕ обрезаны нигде!):** `C08 9.0/10 PASS` (`ax_max 9.5 / ax_mand 9.0`, `#38` + обе ветви), `C10 9.2/10 PASS` (`ax_max 9.5 / ax_mand 9.5`, нет залипания у `#37`), `C07 8.5/10 PASS` (`ax_max 9.0 / ax_mand 8.5`), `C01 OPG ~7.5/10` (`#46–#48/#37–#38` ВСЕ на месте, обрезан только воздух/edge-smear за цилиндром 90 мм; подписи `ДО/ПОСЛЕ` над кадрами без обрезки; запас сверху у `C04/CT7 R` хороший; пропорции `1:1`).
  - **❌ Жёсткий `REJECT` `C4 P2 (prior=occlusalPlaneTilt)`:** сломал `4/4` контрольных аксиалов (`C10`, `C05`, `C04` упали в коронки/металл с `p=4..10°`) и НЕ спас `C01 AX_MAND` (`3.5/10 FAIL`, моляры `46–48`/`37–38` всё равно отсутствуют!). **Портировать `C4 P2` ЗАПРЕЩЕНО!**
  - **Топ-3 оставшихся дефекта ОПТГ → `V11.5d`:** (1) вертикальная ступенька-шов в `C03` (`x≈525, y=650–1000`, стык `+25 мм` расширения hemi-дуги → `C¹/C²` непрерывность сплайна/нормалей); (2) остаточный левый smear-хвост на `C09/CT6 R` (`x=0..20%`); (3) металл-гало/bloom вокруг `#37/#47` на `C05/CT4`.
- **Замок `DeepSeek 4.1`:** остаётся строго закрыт до слепого `10/10` (`flash` + `flash_lite`).

### 13.23. `V11.5d` (`CT1..CT11`, `132/132`, `0` ПДн) + вердикт `flash`-критика `7201ff68` (`REJECT` → `V11.5e`, `2026-12-29`)
- **Артефакты:** `ablation_v11_5d/` (`maxPeakRssMb = 788.6 MB`, `allAffineZeroDiff = true` 6/6, `CT11/C11` обезличен 152-ФЗ, `C09 = CT6 full_arch`, `C03 = CT9 hemi_right`).
- **Что реально ПРИНЯТО глазами (`7201ff68`):**
  - `C03_SEAM_BEFORE_AFTER.jpg` (**`9.5/10 PASS`**): 2D Lipschitz (`|∂d/∂s|: 3.700→0.250 мм/мм`, `|∂d/∂z|: 0.997→0.400 мм/мм`, `Δangle: 9.859°→1.527°`) полностью убрал вертикальный шов `x≈518–525`, `ectopic=513` НЕ замылил корни/каналы!
  - `C05_HALO_BEFORE_AFTER.jpg` (**`9.0/10 PASS`**): `metalAwareUsm` (`USM <= -10: 410→0 px`, `antRootGrad: 3.073→3.073`) убрал тёмное кольцо вокруг `#47/#37`.
  - `CT11_IMPACTED_38_BEFORE_AFTER.jpg` (**`8.5/10 PASS`**): доказан пробой всех 4 лимитов `adaptiveBoneTails.ts` (`baseLat=33.2..42.5 > 32.8 мм`, `flare=19.1°..28.8° > 18°`, эмаль до `±8.0 мм > ±3.5 мм`); `#38` и `#37` чёткие без пересвета.
  - Откат `C4 P2 → V11.4b` (**`9.5/10 PASS`**): совпал с `V11.4b` до `0.00 мм / 0.00°` (`C10/ax_max`, `C10/ax_mand`, `C11/quad_q3`).
- **❌ Критические провалы `REJECT` (в работе `V11.5e`, `9c9e8a25`):**
  1. `C09` (**`1.0/10`**): 11-band BFS `buildExteriorFovMask3D` протёк через воздух пазух/рта и пробил **2 чёрные вертикальные дыры по центру дуги** (`#13–#23` и `#43–#33` уничтожены) + прямоугольные ступени по углам `C09/C05/C11/C03` + верхний левый смаз. В `V11.5e`: непрерывный конус `cx(z), cy(z), rx(z), ry(z)` + assert `centerMaskedPixels === 0`.
  2. `C11` (**`5.5/10`**): верхние резцы `#12–#22` потемнели/подмылились, дуга сжалась `173.7→164.5 мм` (`C01: 130.6→123.6 мм`, поджало край `#47/#17` слева).
  3. Коллажи (**`4.5/10`**): `V11_5d_FULL_OPG_COMPARE.jpg` показал **6/11 КТ** (выпали `C02/C04/C06/C07/C10`), в `C09_SMEAR_BEFORE_AFTER.jpg` верхний ряд наехал на подписи. В `V11.5e`: `PART1 (C01..C06)` + `PART2 (C07..C11)`.
  4. `C01_ax_mand_curved` (**`6.5/10`**): `R: 13→22%`, но `L: 13→11%` (оставлен в `experimental/`).

### 13.24. `CBCT-Hist-Forensics` (`REG-1..REG-5`), вердикт `a83c1857` и `W0b-R3 v2` (`4dee24fb REJECT` → `W0b-R4`, `2026-12-29`, строгий 152-ФЗ `C01..C11 / CT1..CT11`)
- **Карта соответствия (0 ФИО/брендов/PII-путей):** `C01=CT5, C02=CT2, C03=CT9, C04=CT7, C05=CT4, C06=CT10, C07=CT8, C08=CT1, C09=CT6, C10=CT3, C11=CT11`.
- **5 подтверждённых регрессий (`historical_forensics_report.json`):**
  1. **`REG-1` (P0):** `V11.1→V11.2` (`power=3.6` `halfMm=[2.6..8.2 мм]` + air-toe `12`) обрушил `lapVar` в **`2.1–2.3×`** (`C01 11.8→5.6`, `C03 12.2→6.1`, `C05 16.8→8.9`, `C06 27.7→13.7`, `C08 7.9→5.3`, `C09 8.3→5.8`; ранее `V11.0→V11.1` `-1.5..-1.7×`).
  2. **`REG-2` (P0):** `V11.5c/5e` `tightTol` срезал `C01` `R=19.7+L=28.1=47.8 мм` (`186.4→130.6/132.7 мм` vs `W0b H2=178.3 мм`) и `C09` `R=14.0+L=6.0=20.0 мм` (`219.2→197.9 мм`); `C11 trim=0/0`, но его `174.2 мм` не имел `PAST=12 мм` (`W0b H2=209.6 мм`).
  3. **`REG-3` (P0):** `project2DLipschitz(0.25, 0.40)` + trim замылили верхний ряд `C09` (`UP lapVar 19.8→12.1→8.3/8.4`, full `24.2→8.7`). `velv` даёт `<1%` от сглаживания нормали (`sig=0..8 мм`, `signFlips 6→0`, `C01 0.806→0.805`, `C11 1.453→1.443`), реальная причина — поколоночный `dc` + переменная `sigma(s,z)` (`flatDc` режет `stripHp` `0.554→0.459` `C01`, `0.816→0.711` `C11`).
  4. **`REG-4` (P1):** `W0b H3→H4` (`amount=0.80` + clamps) уронил `laplacianVarRoots` на **`-24%..-62%`** (`C01 8.4→5.6`, `C05 29.1→11.0`, `C06 30.8→15.4`, `C11 12.7→7.6`). Частично восстановлено в `W0b-R2 H4b_135` (`C01=6.8, C05=15.7, C06=21.2, C11=9.8, u<-10===0`).
  5. **`REG-5` (P1):** prod `compressMetalHuForOpg` (`~2318 HU`) + `24/255` air-toe fog vs Oraxis linear `levels[view]` (клиппинг `C05=5.93%, C03=3.14%`) vs `W0b H4b_135` (`p99` + C1 soft-knee `k=0.78`, `clipHigh=0%`, `u<-10=0` `11/11`).
- **Финальный вердикт слепого критика `a83c1857` (исторический срез, ФАКТ):** `V11.2 = 2.5/10` (мыло + туман + срезы `C03/C06`), `V11.1 = 5.5/10` (резче `V11.2`, `0` полос, целы `C09` верх / `C01` дисталь, туман + срез `C06/C03`), `V11.4b = 7.0/10` (эталон 2-челюстной геометрии/наклона `C01/C06/C09`, полосы/ringing/короткая `C03`), `V11.5f = 6.0/10` (топ-резкость `C11 #38`/фронт, срез `C01 -47.8 мм`/угла за `#38`, двоение верха `C09`, полосы), `W0_M4p99* = 4.5/10` (чёрные дыры во фронте `C01/C06/C11` от `tilt=0`), `W0b_H3 = 6.0/10`, `W0b_H4 = 5.0/10` (`0` полос, мыло/затемнение `C09/C11` + клиппинг коронок), `W0b-R2 H4b_135 = 7.0/10` (предв. по 4 кропам: `0` полос, лучшие `C08/C04` контакты/ПДЛ, НО выжигание `255` на `C05/C04`, `#38` мягче `V11.5f`, нет `FULL` по `C01..C11`; сменяет `8.5/10` от `42399dad`). `152-ФЗ`: `0` читаемых утечек на 3 коллажах (убрать микро-хром вьюера в `V11.4b/V11.5f`).
- **3 требования приёмки:** (1) 2-челюстной фокус без дыр во фронте, (2) мягкий metal roll-off без клиппинга `255` и без ringing, (3) `#38` микрорезкость без полос + `FULL+ZOOM` по всем `11` кейсам.
- **Финальный вердикт `W0b-R3 v2` (слепой критик `4dee24fb`, `152-ФЗ` 100% CLEAN — `0` ФИО/дат/брендов/UI-хрома!):**
  - `Col C: thin15_dej` = **`7.2/10`** (ЛУЧШАЯ: резкие трабекулы/ПДЛ/каналы/`#38` в `C11`!), `Col B: thin15_lin` = `6.0/10`, `Col A: slab65_lin` = `5.0/10`, `Col D: thin15_gam` (Schlick γ) = `4.5/10` (отвергнут!).
  - **`foldCount===0` `11/11`**, `CT5 affine <= 1 LSB`, `RSS=770.8 MB`, `C01=175.3 мм`, `C11 dH5b=0.3 мм`.
  - **Итог: `REJECT` → `CBCT-W0b-R4-FourIsolatedFixes` (`07ffd00a`):** (1) black-floor anchor в `thin15_dej` (убрать серый туман `p05=2..9`, `clipLow=0.37%` в `C02`), (2) metal highlight shoulder ВЫШЕ эмали + halo clamp (`C03/C04/C05` коронка-культя-штифт + `haloPct`), (3) Z-зависимый наклон во фронте (`C09 #12-#22` двоение, `C11 #11-#21` теневой провал), (4) дистальный запас `H5b +4..6 мм` + cap `recenterRamus` (`C11 L` угол у края, `C09 L` задний край ветви).
- **⛔ Замок `DeepSeek 4.1` (AgentRouter):** остаётся строго закрыт.

### 13.25. `W0b-R4` (`R4_SYNTH` **`ACCEPT 8.6/10`**, критик `d1da1829`, `2026-12-30`, `152-ФЗ` 100% CLEAN)
- **Артефакт:** `manifest_w0b_r4.json` (`schemaVersion: "w0b_r4_manifest_v1"`, `generatedAt: "2026-12-29T22:54:19.656Z"`, `deidentified152FZ: true`).
- **Инварианты:** `globalMaxRssMb = 797.3 MB` (`rssUnder1536Mb: true`), `totalSynthFolds325 = 0`, `totalSynthFolds700 = 0` (**`11/11`**), `halo = 0%` во всех `11` кейсах; **`affineInvarianceC01`:** `v' = 3.7 * v - 420`, `h5cLenDeltaMm = 0`, `dimsMatch = true`, `r4SynthMaxAbsDiff = 1` (`<= 1 LSB`).
- **Серия экспериментов:** `exp1a_black0` / `exp1b_black0_enamel`, `exp2a_metal_shoulder` / `exp2b_metal_no_halo`, `exp3a_oraxis_tilt` / `exp3b_anterior_ztilt` (`0` folds vs `exp3a` `C01 foldCount=26` на `700`), `exp4_h5c`, `r4_synth`.
- **Поэкземплярная таблица `h5c` + `r4_synth` (все `halo=0`, `f325=0`, `f700=0`):**

  | Кейс | Длина `h5c` | `trim` | `pad` | `p05/50/95` | `lapR` |
  |---|---:|---:|---:|---:|---:|
  | `C01` | `185.9 mm` | `0/0` | `4/4` | `0/41/164` | `16.4` |
  | `C02` | `214.9 mm` | `0/0` | `6/6` | `0/58/185` | `19.3` |
  | `C03` *(hemi)* | `93.4 mm` | `0/0` | `0/0` | `0/80/214` | `18.3` |
  | `C04` | `212.1 mm` | `0/0` | `6/5` | `0/71/187` | `35.1` |
  | `C05` | `199.0 mm` | `0/0` | `3/1` | `0/66/211` | `30.3` |
  | `C06` | `208.8 mm` | `0/0` | `2/5` | `2/55/167` | `45.0` |
  | `C07` | `211.6 mm` | `6/0` | `5/5` | `0/57/185` | `29.1` |
  | `C08` | `242.0 mm` | `0/0` | `6/6` | `0/57/171` | `18.8` |
  | `C09` | `184.5 mm` | `5/5` | `0/0` | `0/75/168` | `26.8` |
  | `C10` | `217.3 mm` | `0/0` | `6/6` | `0/60/165` | `42.3` |
  | `C11` | `206.3 mm` | `8/0` | `0/6` | `0/44/172` | `25.2` |

- **Статус порта:** `R4_SYNTH` — **`ACCEPT 8.6/10`** (`d1da1829`), `3` неблокирующие идеи полировки `R4.1` в очереди; **`Batch55` прод-порт ✅ ЗАПУШЕН `a0ed963427`** (см. §13.26 ниже).
- **⛔ Замок `DeepSeek 4.1` (AgentRouter):** остаётся **СТРОГО ЗАКРЫТ**.

### 13.26. `Batch55` — 1:1 прод-порт `W0b-R4 R4_SYNTH` (`ACCEPT 8.6/10`) ✅ `a0ed963427` (`2026-12-30`)
- **Коммит:** **`a0ed963427`** (`13` ф., `+3132/-114`, **`12/12 mut KILLED`**, `RSS=367MB`, **`SHARED_TSC_EXIT=0`**, запушен в `origin/main`).
- **Что высажено в прод (`packages/shared/src/radiology/` + CPU движок):** 1:1 порт **`W0b-R4 R4_SYNTH`** (`opgR4SynthArch.ts` `517L`, `opgR4SynthCore.ts` `660L`, `opgR4SynthTone.ts` `647L`, `opgR4SynthCore.test.ts` `544L`, реэкспорт `packages/shared/src/radiology/index.ts`), адаптер `cbctPanoramicR4Adapter.ts` (`353L`), интеграция в `cbctPanoramicCpuEngine.ts`, `cbctArchProjectionMath.ts`, `cbctArchSplineTypes.ts`, тест `cbctR4SynthProdIntegration.test.ts` (`243L`), правки `cbctLutClampAndPanoIsotropy.test.ts` и `cbctPanoramicFilmGrade.test.ts`.
- **Выжжены старые регрессии:** удалены **`compressMetalHuForOpg`** и **`24/255` air fog** из CPU/shared, исправлен TS2322 в `opgR4SynthTone.ts`, добавлены `NaN` spacing и manual curve guards.
- **Новые открытые хвосты (после `a0ed963427`):** legacy WebGL2 шейдеры `cbctPanoramicMprShaders.ts:111,310,437`, `cbctLutMath.ts:592` (`panoThicknessMm: 12.0`), `v3f7CbctAutoArchV2StressPhantoms.test.ts:269`, `scratch/render_cbct_ablation_v8_sharp_roots.ts`, монолит `cbctPanoramicCpuEngine.ts` (**`946L`**, кандидат `/decomposer`).
- **⛔ Замок `DeepSeek 4.1` (AgentRouter):** остаётся **СТРОГО ЗАКРЫТ** до прохождения слепого `P0→P3` (`flash` + `flash_lite`).

### 13.27. `Batch73` (`08AA-W1` проводка + живой adaptive trough) + `Batch76` + `Batch83` (`2026-12-30`, `HEAD = 5588bf7d75`)
- **✅ `59fb037712` (`Batch73`, `20` ф., `+1546/-34`, `10/10 mut`):** подключены все `15` пропсов `PanoramicWorkspace`, проброшены `tilt`/`height`/`offset`/`sharpness` в `R4_SYNTH` (`maxAbsDiff=0` по умолчанию), добавлен живой пересчёт `remeasureArchCurveAdaptiveTrough` на `pointerup` и `Clear→Draw` с сохранением `isManual`.
- **✅ `f5a7c9e210` (`Batch76`, `13` ф., `9/9 mut`):** `CbctProblemReportModal` смонтирован в шапке и мобильном меню, darkroom-токены исправлены в Light/`sakura`/`warm_sand`.
- **✅ `5588bf7d75` (`Batch83`, `36` ф., `8/8 mut`):** `electron/src/imagingFilenameParser.cjs` (`35/35` CJS parity против `@dental/shared`).
- **Открытые хвосты `08AA`/`CBCT`:** `panoThicknessMm: 12.0` в `cbctLutMath.ts:592` и `cbctArchProjectionMath.ts:143,208,221` (в `cbctDensityPresets.ts` все `17` строк на `HEAD` уже `6.5`, перепроверить `B90 W0c-1 ⏳`); sidecar persistence для `panoTiltMode`/`panoSharpnessAmount`/`panoHeightMm`/`panoLayerOffsetMm`; `R`/`T` (`area`/`arrow_label`) без drawing handlers.
- **✅ `1065f28663` (`Batch86`, `10` ф., `+723/-61`, `9/9 mut`):** WebGL2 `cbctPanoramicMprShaders.ts` — C¹ `applyMetalShoulderRollOff` + чёрный вакуум + `pow`/`spacing`/`normal` guards, фикс `softVacHU=-1450`, `Escape`-стек КТ через `modalBackStack`, двойной контракт `v3f7:269`.
- **✅ `8ad597dfd3` (`Batch91`, `40` ф., `12/12 mut`):** `useCbctDicomLoader.ts` переведён на единый `isAbortError` из `@dental/shared/src/utils/abortError.ts`.

### 13.28. `W0c` прод-верификация (`manifest_w0c.json`, `2026-12-30`, строгий 152-ФЗ, `RSS=693.1 MB`, `clamp16=0`)
- **Изолированный A/B (`12.0 мм` старый прод-дефолт vs `6.5 мм`, 1 переменная, `11/11` КТ):**

  | Метрика | `12.0 мм` | `6.0 мм` | `6.5 мм` | `meanVariable` | Дельта `12.0 → 6.5` |
  |---|---:|---:|---:|---:|---:|
  | `lapRoots` | `5.53` | `7.84` | **`7.55`** | `5.47` | **`+36.5%` (`11/11`)** |
  | `sobelApprox` | `64.44` | `81.01` | **`79.40`** | `66.97` | **`+23.2%`** |
  | `sobelDistal R / L` | `36.91 / 37.52` | `45.35 / 46.48` | **`44.34 / 45.42`** | `35.08 / 35.76` | **`+20.1 / +21.1%`** |
  | `sobelAnterior` | `52.09` | `69.47` | **`67.79`** | — | **`+30.1%`** |
  | `clipHigh / halo` | `0% / 0%` | `0% / 0%` | **`0% / 0%`** | — | без регресса |
  | `wallMs` (средн. 11 КТ) | `1401.0 ms` | — | **`944.0 ms`** | — | **`1.48×` быстрее** |

- **Слепой A/B (`19` пар `C01..C11` + `F1..F6`):** `flash` **`1/19 → 18/19 (94.7%)`**, `flash_lite` **`7/19 → 12/19 (63.2%)`**. (`meanVariable` `9–20 мм` ещё хуже `12.0 мм`: `lapRoots=5.47`.)
- **4 вскрытых прод-бага (`W0c-1` `B90 ⏳` → `W0c-2`):**
  1. **`panoThicknessMm: 12.0`:** найдено в `cbctLutMath.ts:592` и `cbctArchProjectionMath.ts:143,208,221` (в `cbctDensityPresets.ts` все `17` строк на `HEAD = 8ad597dfd3` уже `6.5` — сверить покрытие в `B90 W0c-1`).
  2. **`minHeightMm: 55.0`** (`cbctPanoramicCpuEngine.ts:361-363` + `cbctPanoramicGeometry.ts:362-363`) даёт `25–35%` чёрную полосу на `F1/F2/F6`.
  3. **`autoArch/adaptiveBoneTails.ts:47,87,97` (`18°`, `32.8 мм`):** режет дугу на **`-9.7 .. -70.9 мм` на всех `11/11` сканах** (`C01: -9.7`, `C02: -37.3`, `C03: -24.5`, `C04: -40.4`, `C05: -28.7`, `C06: -29.5`, `C07: -33.3`, `C08: 171.1 vs 242.0 = -70.9 мм`, `C09: -12.6`, `C10: -28.3`, `C11: -45.3 мм`).
  4. **`packages/shared/src/radiology/cbctAutoArchV2Contracts.ts:439` (`affineGain` clamp `0.15`):** в тесте `v'=3.7*v-420` `int16ClampedCount=2 514 098`, `huCalOrig.affineGain=0.29848 → huCalAff=0.15`, `arcDeltaMm=11.3`, `maxAbsDiff12/65=255`.
- **⛔ Замок `DeepSeek 4.1` (AgentRouter):** остаётся **СТРОГО ЗАКРЫТ** до `PASS flash` на `F1/F2/F6/C08` после `W0c-2`.

### 13.29. `W0c-1` (`B90`) + `W0c-2a` (`B104+105`) ✅ `d09fcf79e3` (`2026-12-30`, слепой `flash 614563e9` PASS)
- **✅ `2eefd41dfc` (`Batch90 / W0c-1`, `15` ф., `+298/-73`, `13/13 mut`):** дефолт, сброс и `16` пресетов плотности (`cbctDensityPresets.ts`, `cbctLutMath.ts`, `PanoramicWorkspace.tsx` и др.) переведены `12.0 → 6.5 мм` (`+36.5% lapRoots`, `18/19` blind `flash`, `1.48×` быстрее); сохранены `endo 4.0`, `mip 16.0` и legacy `12mm` sidecars.
- **✅ `f00a376668` (`1` ф.):** исправлен относительный импорт `CbctLeftToolDock.tsx:8` (`../hooks → ../../hooks`).
- **✅ `d09fcf79e3` (`Batch104+105 / W0c-2a`, `14` ф., `+781/-153`, `20/21 mut`):**
  - Адаптивный `minHeightMm` + `shouldClampZ > 0` в `cbctPanoramicCpuEngine.ts`/`cbctPanoramicGeometry.ts`/`cbctPanoramicWebGlEngine.ts` — слепой `flash`-критик **`614563e9`**: **`F1 9/10`, `F2 8.5/10`, `F6 8.5/10`**, **`blkRows 35–42% → 0–0.64%`**, **`C01/C04/C11 maxAbsDiff=0`**.
  - Русская десятичная запятая `6,5 мм` (`PanoramicWorkspace.tsx`), `resolvePanoramicSoftVacHU`, `escapePriority+2` (`CbctProblemReportModal.tsx`).
- **✅ `65f19ec286` (`Batch107`):** darkroom-палитра `--palette-graphite-*` и фикс hover leak в `DoctorCbctPreviewCanvas.tsx` + честный template-режим ТРГ и изоляция drag (`CephCollageStudioPanel.tsx`).
- **✅ `219d825eaa` (`Batch119 / W0c-2c + W0c-1b`, `15` ф., `+847/-168`, `11/11 mut`) + `5c14a5b05f` (`Batch115`):**
  - `cbctAutoArchV2Contracts.ts:439` — расширен диапазон `affineGain` (`[0.02..0.85]` stretched / `[1.15..5.0]` compressed) + finite guards (закрыт clamp `0.15` из `W0c`!).
  - `resolvePanoramicSoftVacHU` вынесена в leaf `cbctLutMath.ts` (используется в `cbctPanoramicAutoExposure.ts`), исправлена инверсия `hybridEdge1`.
  - `W0c-1b`: добиты остатки `12.0 → 6.5 мм` (`cbctArchProjectionMath.ts`, `autoArchSplineV2.ts`, `cbctPanoramicCpuEngine.ts`, а в `B115` — `doctorCbctSettingsDefaults` `6.5 мм` и graphite `DoctorCbctSettingsModal.tsx`).
  - Добавлена телеметрия `clippedVoxelCount` (`Int16Array` насыщение) в `realDicomVoxelIngestion.ts`, `dicomSliceHeaderParser.ts`, `cbctMprMath.ts`, `cbctWorkerBridgeTypes.ts`, `cbctSliceWorkerTypes.ts`, `cbctWorkerDicomHandlers.ts`, `sliceDispatchEngine.ts`, `syncFallbackReslice.ts` *(RFC UI-бейджа: ещё не подключена в `dicomMultiFrameLoader.ts` и `useCbctDicomLoader.ts`!)*.
- **✅ `W0c-2b` (`Batch117`, `c90ed9eafa`, `4` ф., `+940/-72`, `9/10 mut`, `7/7 ×2`):** FOV-адаптивные `adaptiveBoneTails.ts` + `ridgeViterbiArchSolver.ts` (`halfU`) + connected `H5c` ramus continuation + circular FOV vacuum trim в `opgR4SynthArch.ts` (сняты `2` non-null assertions); слепой **`flash` = `18/20 = 90.0% REAL_DIFF`** (`6/6 FULL`, зафиксирован нюанс `C04_DIST_R`/`C02_DIST_R`); тайминг-флак `apps/web/src/components/radiology/mpr/__tests__/cbctAutoArchAndNervePath.test.ts:349` (`84.3ms vs <=80ms`).
- **🔴 Открытые досье `W0c-2` (НЕ `✅ DONE`!):**
  - **Насыщение `Int16Array` (RFC):** `C01 calMax = 29548 / 32767`; пробросить `clippedVoxelCount` в `dicomMultiFrameLoader.ts` и UI-бейдж предупреждения в `useCbctDicomLoader.ts`.
  - **Нюанс `W0c-2b`:** `C04_DIST_R` / `C02_DIST_R` на дистальных хвостах + флак-тайминг `cbctAutoArchAndNervePath.test.ts:349`.
- **⛔ Замок `DeepSeek 4.1` (AgentRouter):** остаётся **СТРОГО ЗАКРЫТ** до решения владельца и повторного слепого `P0→P3` (`flash` + `flash_lite`).
