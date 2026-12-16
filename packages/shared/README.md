# `@dental/shared` — Общие типы, схемы и доменная логика

Пакет общих контрактов, Zod-схем, денежной арифметики (`BIGINT`/копейки) и доменных утилит, разделяемых между `@dental/api`, `@dental/web`, `@dental/website` и Electron-оболочкой.

---

## Основные домены в `src/`

- **Финансы и ценообразование:** `money.ts`, `moneyWordsRu.ts`, `billing`, `finance`, `fiscal`, `insurance`, `payroll`, `pricelist`, `treatment-plans`
- **Клиника и ЭМК:** `anesthesia`, `clinical`, `consents`, `diagnostics`, `dicom`, `emr`, `imaging`, `implantsOrtho`, `orthodontics`, `outpatient`, `patients`, `perio`, `radiology`, `schedule`
- **Лаборатория, склад и стандарты качества:** `inventory`, `lab`, `labExchange`, `mdlp`, `sanpin`, `supplyEdo`, `warehouse`
- **Инфраструктура, сеть и безопасность:** `apiClient`, `branches`, `crypto`, `datetime`, `demo`, `fuzzing`, `geometry`, `hardware`, `licensing`, `migration`, `mobile`, `navigation`, `network`, `onboarding`, `sec6`, `security`, `settings`, `storage`, `sync`, `whitelabel`
- **Коммуникации, ИИ и порталы:** `ai`, `analytics`, `cda`, `communications`, `curator`, `doctor`, `doctor-portal`, `documents`, `egisz`, `knowledge`, `leads`, `legal`, `marketing`, `medlegal`, `messaging`, `r2r3`, `r4r5`, `recalls`, `schemas`, `speech`, `staff`, `telephony`

---

## Команды

```bash
# Проверка типов общего пакета
npm run typecheck -w @dental/shared

# Сборка пакета
npm run build -w @dental/shared

# Модульные тесты @dental/shared
npm run test -w @dental/shared
```
