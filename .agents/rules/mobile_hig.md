---
description: "Apple iOS/iPadOS Mobile HIG, touch ergonomics, and anti-desktop-squeeze constraints"
trigger: always_on
---

# MOBILE HIG (iOS / iPadOS) & ANTI-DESKTOP-SQUEEZE
Для экранов `390x844`/`412x915` и `html.mobile-touch-shell` (клиника: `.agents/MOBILE_DESIGN_APPLE_HIG.md`).

## 1. ANTI-DESKTOP-SQUEEZE
- Не сжимать десктопные тулбары и 8-колоночные таблицы через `@media (max-width: 768px)`.
- **Анти-грабли `(pointer: coarse)`:** 44px тач-кнопки — СТРОГО под `@media (max-width: 768px)` или `html.mobile-touch-shell`, не глобально (ломает ПК `>=1024px`).
- **6 запретов:** (1) многоэтажная шапка (`TopBar <= 56px`, расписание `<= 2` полосы); (2) `...` на кнопках/чипах; (3) x-scroll (`overflow-x: clip; max-width: 100vw;`); (4) модалки-матрёшки; (5) CTA вне Thumb Zone; (6) дев-понты/тайминги.

## 2. КОРНЕВЫЕ ИНВАРИАНТЫ APPLE iOS
1. **Natural Thumb Zone:** 80% действий внизу. Floating Bottom Bar: `backdrop-filter: blur(20px)` (off на `.low-spec-mode`), `var(--paper-strong)/90`, `1px var(--line)`, `env(safe-area-inset-bottom)`.
2. **BottomSheetSurface & Flat Stack (Depth = 1):** При `<= 768px` снизу: `rounded-t-[24px]`, Drag Handle `w-9 h-1.5 rounded-full bg-[var(--line)] mx-auto my-3 pointer-events-none`, свайп-закрытие, `max-h-[90dvh] overscroll-behavior-contain overflow-y-auto`, sticky CTA. Никаких модалок-матрёшек; шкала `z-20..z-200` (0 `z-[10000]`).
3. **Grouped List Cards:** Карточки `16px`, разделители `1px var(--line-subtle)`, строки `>= 52px`, заголовок `15px semibold`, статус справа, `ChevronRight`.
4. **Сенсорный минимум `>= 44x44px`:** Хитбоксы `>= 44x44px`, зазор `>= 8px`; плитки кассы/быстрых действий `>= 48x48px`.
5. **Safe Area & Клавиатура:** `env(safe-area-inset-top/bottom)`, `<meta name="viewport" ... interactive-widget=resizes-content>`, `sticky bottom-0`, скрытие клавиатуры по тапу вне инпута.

## 3. СЕНСОРНЫЕ ПАТТЕРНЫ
1. **Расписание:** Полоса 1 (`48px`: месяц + `Лента | Сетка`), Полоса 2 (`ScheduleMobileWeekStrip` — БЕЗ дублирующей полосы `Сегодня | Завтра`), скролл-чипы ресурсов (для `solo_doctor` скрыто), вертикальный таймлайн, sticky `"Новая запись"`.
2. **Пошаговые формы:** Компактный Top Bar + Segmented + «✓ Норма» (0 «1 клик») + «Далее» / «Завершить» на всю ширину внизу.
3. **Тарифы:** При `<= 768px` Segmented `[ Эконом | ★ Оптимум | Премиум ]` (`p-1 bg-[var(--paper-soft)] rounded-xl`), 1 активная карточка.
4. **Касса:** Итог `32–36px bold font-mono tabular-nums`, 2 колонки плиток `>= 48x48px`, без ИНН физлиц по умолчанию, `sticky bottom-0 w-full min-h-[52px] rounded-xl bg-[var(--primary)] text-white`.

## 4. СКОЛЬЗКИЕ МЕСТА И MOBILE VISUAL PROOF
- Запрещены неслойные утилиты вне `@layer` против `sm:flex-none`/`max-sm:flex-1`; закрытие 1 кнопкой `[X]` (`order-*`); табы при скролле не обрывают слова.
- **4-State Proof (`http://127.0.0.1:5173/`):** Mobile Light & Dark (`390x844`). Любая правка CSS/TSX требует пересъёмки и `read_file` (0 клиппинга, наездов на Home Bar, `0px` x-scroll).
