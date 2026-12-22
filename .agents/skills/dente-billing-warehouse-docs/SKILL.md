---
name: dente-billing-warehouse-docs
description: >-
  Use BEFORE editing Dental CRM billing, cash register, split tender, refunds,
  IDENT payroll, warehouse inventory, BOM consumables write-off, autoclave logs,
  or outpatient documents/IDS/PDF printing.
---
# DENTE Billing, Payroll, Warehouse & Documents

## Mandatory Reading (before coding — STRICT FOR ALL AGENTS & SUBAGENTS)
- `.agents/BILLING_AND_FINANCE.md`
- `.agents/WAREHOUSE_AND_SUPPLY.md`
- `.agents/DOCUMENTS_LIFECYCLE.md`
- `.agents/architecture/v2-horizon/08M_COMPETITIVE_PARITY_PLUS_UX_PAYROLL_WAREHOUSE_AND_SECURITY_WAVES.md`

> **ЖЁСТКОЕ ПРАВИЛО (ЗАПРЕТ СКИММИНГА):** До ЛЮБОГО анализа, правки или вывода физически прочитай **КАЖДЫЙ** файл выше ЦЕЛИКОМ (`read_file` чанками до EOF), а также все документы, библии, скиллы и целевые файлы, указанные в ТЗ, плане или сообщении L1. Нельзя «вспоминать по памяти», опираться на сводку или пропускать файл. Если путь не найден — найди через `batch_search` и укажи явно, не скипай молча. При спавне субагентов передавай этот список явно и проверяй факт чтения. В отчёте обязательна строка `Прочитано целиком ДО работы: <пути>` — без неё сдача = БРАК и возврат.

## Core Invariants
1. **Zero Float Money:** `*Kopecks BIGINT` only; helpers strictly from `@dental/shared/src/money.ts` (`formatKopecksToRub`, `rublesToKopecks`, `basisPointsFromPercent`, `sumKopecks`). Ban manual `* 100`, `/ 100`, `* 0.01`, float `*Rub`.
2. **Split Tender, Refunds & Zero ИНН Barrier:** No required ИНН for individuals (Zero Barrier Law). Refunds transition to `"refunded"` (never `"draft"`); non-cash payments never touch the `"main"` cash drawer; 100% refund rolls back `treatment_items`.
3. **IDENT Payroll:** Use `salary_price_kopecks`, 3 discount models, 3 advance policies, `chairRentalKop`, mandatory `priorDebtCarryOverKop`, `LEFT JOIN visits`, batch implantation under 1 `Idempotency-Key`, and `UPDATE ... FROM (VALUES ...)`.
4. **Warehouse & Quiet Back-Office (`8v/8aa`):** Silent background BOM deduction (`quantity < 0` Soft Negative Stock allowed without blocking chairside alerts). Batch write-off via `ConsumablesBatchWriteoffModal.tsx` and `writeOffSoftOverdraft.ts`. Autoclave/dental lab logs are batch back-office workflows.
5. **Documents & Clinical Language (`8e/8x`):** Unblocked printing & free drafts. Official forms (ИДС 1051н, medcard, tax deduction) use clinical Russian in UI — never `043/у`, `804н`, `54-ФЗ`, `257/у`, `ПСО`, `ФФД 1.2` on buttons or headers.
