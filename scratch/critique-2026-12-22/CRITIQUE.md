# DENTE CRM — независимая ревизия (visionary-select-critic), 2026-12-22

Автор: L1 (Muse Ember, соло). Режим: ревизор, не фиксер. Всё ниже — только
проверенные лично факты с координатами; непроверенное помечено UNKNOWN.
Документ пишется батчами; каждый батч коммитится сразу.

## Батч 0 — состояние на момент старта (проверено лично 2026-12-22)

### Сильное (доказано)
- **UI-kit миграция завершена по гейту**: `check-ui-purity` — raw_button 0,
  raw_input 0, raw_checkbox/radio 0, raw_select 0, raw_textarea 0,
  **raw_slider_date_file 0** (было 8), **raw_modal_overlay 0** (было 3+).
  Остался только мониторный `css_important` 1946/4693 (не миграционный долг).
- **Каноничный скрытый file-инпут**: создан `DenteHiddenFileInput`
  (apps/web/src/components/ui/DenteHiddenFileInput.tsx) — единственное место
  с raw `<input type="file">` в ките; мигрированы dicom×2 (incl. webkitdirectory
  папок), pricelist import, WhatsApp attach, DSD label-trigger, scanner×2.
  Коммит параллельного контура 64be7be2fd (починил TS2375 exactOptional).
  Тесты затронутых файлов: 33/34, единственный фейл — пре-существующий
  scanner touch-ergonomics aria-label (scannerAndOnboardingFrictionlessInquisition.test.ts:117),
  до и после одинаковый.
- **Деньги в копейках**: ROT-030 волны (piece-rate калькулятор, passport 13%
  через calculatePercentDiscountKopecks) в origin 3f35ede838 / 12fa9878b9,
  тесты ДО/ПОСЛЕ 42/42 и 50/50, web-tsc Exit 0.

### Слабое (доказано)
- **node_modules хрупкий**: 2026-12-20 `npm ci` упал EPERM на
  @embedded-postgres dll (icudt77.dll, держит живой postgres pid 9288),
  снёс дерево (typescript/react/zod/vite отсутствовали), восстановление —
  `npm install` + ручное докладывание esbuild-бинарника 0.25.12 в
  vite-nested. Vite стартовал только после ручного фикса
  ("Host version 0.25.12 does not match binary version 0.28.0").
- **Demo-модалка сломана в дереве на момент ревизии**: caseViewerModal/index.tsx
  (mtime 18:23) — параллельный контур мигрирует на ResponsiveModalSurface,
  но WIP содержит ReferenceError `profileDescription is not defined`
  (SSR-тест 11/13) и выдуманный проп `titleId`, которого у поверхности нет.
  Тест при этом уже ожидает каноничную поверхность (строки 123–125) —
  тест и код разошлись в разные стороны.
- **Две расходящиеся main**: origin tip 12fa9878b9 (соло-волны L1), локальный
  HEAD 3678a5af6a (Neon-5..9 параллельного контура), дерево: ~695 M файлов.
  Патч-эквивалентность части локальных коммитов origin'у не доказана для
  последних Neon-волн — риск рассинхрона при пуше.

### Открытые процессы (мои, живой контур)
- vite-web 5173 pid 26148; api-4100 pid 9080 (tsx watch). Остановить после
  съёмок. Имена по протоколу: vite-web-5173, api-4100.

## Батч 1 — три линзы (S1 backend / S2 frontend / S3 product) — В РАБОТЕ
## Батч 2 — личные метрики L1 (гиганты, !important, z-index, TODO) — В РАБОТЕ
