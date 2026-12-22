---
name: dente-imaging-tasks
description: >-
  Use BEFORE editing Dental CRM Watch Folder, DICOM/CT/X-ray auto-ingestion,
  STOW-RS, MatchConfidenceEngine, unmatched_imaging_inbox, or
  ActionTaskMaterializer / clinical_ops_tasks.
---
# DENTE Auto-Imaging Ingest & Role Action Tasks (08P)

## Mandatory Reading (before coding — STRICT FOR ALL AGENTS & SUBAGENTS)
- `.agents/architecture/v2-horizon/08P_AUTO_IMAGING_INGEST_AND_ROLE_ACTION_TASKS_BLUEPRINT.md`
- `.agents/rules/MANDATE.md`

> **ЖЁСТКОЕ ПРАВИЛО (ЗАПРЕТ СКИММИНГА):** До ЛЮБОГО анализа, правки или вывода физически прочитай **КАЖДЫЙ** файл выше ЦЕЛИКОМ (`read_file` чанками до EOF), а также все документы, библии, скиллы и целевые файлы, указанные в ТЗ, плане или сообщении L1. Нельзя «вспоминать по памяти», опираться на сводку или пропускать файл. Если путь не найден — найди через `batch_search` и укажи явно, не скипай молча. При спавне субагентов передавай этот список явно и проверяй факт чтения. В отчёте обязательна строка `Прочитано целиком ДО работы: <пути>` — без неё сдача = БРАК и возврат.

## Core Invariants
1. **Zero Phantom Patients:** Background ingest MUST set `autoCreateDraftIfNotFound: false`. Any study with confidence `< 92%`, birth-year mismatch (`-45`), or homonyms goes to `unmatched_imaging_inbox` with preview + 1-tap manual binding (zero blind `.limit(1)`).
2. **4 GB RAM / HDD Streaming Safety:** Inspect `.zip`/`.7z`/`.rar`/DICOMDIR/RVG strictly via streams (`yauzl`/`7zip-bin`/`node-unrar-js`, ZERO `readFileSync` and zero full RAM extraction). Enforce 2-pass file stability (`400ms × 2` + `fs.open`), block `.exe`/symlinks/Zip-Slip, deduplicate by `SHA-256`, bind active `chair_id` only with zero FIO conflict.
3. **`ActionTaskMaterializer` (`clinical_ops_tasks`):** Derive shift tasks from real PG18 tables (unfinished charts, formula vs invoice/plan mismatch, unmatched scans, unapproved plans, unpaid visits, lab deliveries, overdue `>24h`) with deterministic auto-resolve when the root cause clears, 12-role isolation + `solo_doctor` (`0px` foreign roles), `0` blocking shift-close modals (`8e`), and `0px` noise when done.
4. **UI Language:** Respectful clinical Russian only (0 `043/у`, `804н`, `54-ФЗ`, `UUID`, `API`).
