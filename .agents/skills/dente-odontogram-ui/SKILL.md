---
name: dente-odontogram-ui
description: >-
  Use BEFORE editing Dental CRM odontogram/teeth SVG, Wheeler 2.5D chart, VITA
  palettes, CBCT/3D Darkroom viewer, ScheduleView, PatientCardModal, modals,
  CSS layers/tokens, or screen-by-screen UI/UX layouts.
---
# DENTE Odontogram 2.5D, Spatial UI & CSS DAG

## Mandatory Reading (before coding — STRICT FOR ALL AGENTS & SUBAGENTS)
- `.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md`
- `.agents/architecture/v2-horizon/08K_ODONTOGRAM_PHOTOREALISTIC_3D_HYBRID_ARTISTRY_AND_CLINICAL_OVERLAY_PLAN.md`
- `.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md`
- `.agents/UI_STANDARDS.md` and `.agents/MOBILE_DESIGN_APPLE_HIG.md` (if `<=768px`)

> **ЖЁСТКОЕ ПРАВИЛО (ЗАПРЕТ СКИММИНГА):** До ЛЮБОГО анализа, правки или вывода физически прочитай **КАЖДЫЙ** файл выше ЦЕЛИКОМ (`read_file` чанками до EOF), а также все документы, библии, скиллы и целевые файлы, указанные в ТЗ, плане или сообщении L1. Нельзя «вспоминать по памяти», опираться на сводку или пропускать файл. Если путь не найден — найди через `batch_search` и укажи явно, не скипай молча. При спавне субагентов передавай этот список явно и проверяй факт чтения. В отчёте обязательна строка `Прочитано целиком ДО работы: <пути>` — без неё сдача = БРАК и возврат.

## Core Invariants
1. **Wheeler 2.5D (`8ar/8as`, `08K`):** Canonical `viewBox="0 0 100 218"`, differential widths `48/54/60/68px`, MODBL surfaces, milk dentition `51–85`, warm VITA A1/A2 palette (no flat outlines, wavy gingiva), unique `const archUid = useId().replace(/:/g, "")` (`idPrefix`) on EVERY SVG `#id`/`url(#...)` (`11–18`/`21–28`), batch updates via `targetTeeth`.
2. **Spatial & Zoning Law (`08E` Part 0):** Desktop working area `>=65%`, `<=2` headers (`<=180px` PC / `<=110px` Mobile), 8px rhythm (`8/12/16/20/24`), modals `Depth=1` (`max-h-[88dvh]`, header `h-14`, scrollable body 3–4 zones, footer `h-16` with Cancel left of Primary CTA, 1 `[X]`).
3. **CSS DAG & Buttons (`8am`):** 6-layer `styles/index.css` (`--palette-*` vs `:root[data-theme="..."]` `0,2,0`, no unlayered `.flex-1`). 1 Primary `#0d9488` (`bg-[var(--primary)] text-white`, ban `#2dd4bf`+black and `#1e293b/#334155`/gradients). `w-4 h-4 currentColor`, `.dente-money`, `createPortal` menus, Segmented `p-1 bg-[var(--paper-soft)] rounded-xl`.
4. **CBCT/3D & Anti-Clutter (`8zg`):** `CbctViewerModal` strictly Darkroom; hide rare buttons in `<DenteSelect>` or collapsed section. Zero dev-jargon (`1 клик`, `UUID`, `API`, `LLM`, `RAG`, `ReAct`, `BiDi`, `<50мс`/`<300мс`).
5. **Proof:** 4-State live capture (`http://127.0.0.1:5173/`, `1440x900` + `390x844` Light/Dark; `<150k` read directly, `>=150k` light text critic). Run `check:buttons`, `check:ui-purity`, `check:css-tokens`, `check:ui-xray`.
