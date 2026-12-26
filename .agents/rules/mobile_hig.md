---
description: "Apple iOS/iPadOS Mobile HIG, touch ergonomics, anti-desktop-squeeze"
trigger: always_on
---
# MOBILE HIG & ANTI-DESKTOP-SQUEEZE
Для `390x844`/`412x915` и `html.mobile-touch-shell` (`.agents/MOBILE_DESIGN_APPLE_HIG.md`).
## 1. Anti-Desktop-Squeeze
- Не сжимать ПК-тулбары и 8-колоночные таблицы через `@media (max-width: 768px)`.
- `(pointer: coarse)` 44px — СТРОГО под `@media (max-width: 768px)` или `html.mobile-touch-shell` (не глобально, ломает `>=1024px`).
- 6 запретов: (1) многоэтажная шапка (`TopBar <=56px`, расписание `<=2` полосы); (2) `...` на кнопках/чипах; (3) x-scroll (`overflow-x:clip;max-width:100vw`); (4) модалки-матрёшки; (5) CTA вне Thumb Zone; (6) дев-понты/тайминги.
## 2. Инварианты iOS
1. Thumb Zone: 80% действий внизу. Floating Bottom Bar: `backdrop-filter:blur(20px)` (off на `.low-spec-mode`), `var(--paper-strong)/90`, `1px var(--line)`, `env(safe-area-inset-bottom)`.
2. BottomSheetSurface (Depth=1): `<=768px` снизу, `rounded-t-[24px]`, Drag Handle `w-9 h-1.5 rounded-full bg-[var(--line)] mx-auto my-3 pointer-events-none`, свайп-закрытие, `max-h-[90dvh] overscroll-behavior-contain overflow-y-auto`, sticky CTA; `z-20..z-200` (0 `z-[10000]`).
3. Grouped List Cards: `16px`, `1px var(--line-subtle)`, строки `>=52px`, заголовок `15px semibold`, статус справа, `ChevronRight`.
4. Тач `>=44x44px`, зазор `>=8px`; плитки кассы/быстрых действий `>=48x48px`.
5. Safe Area/клавиатура: `env(safe-area-inset-top/bottom)`, `<meta viewport interactive-widget=resizes-content>`, `sticky bottom-0`, скрытие по тапу вне инпута.
## 3. Паттерны
1. Расписание: Полоса 1 (`48px`: месяц + `Лента|Сетка`), Полоса 2 (`ScheduleMobileWeekStrip`, БЕЗ `Сегодня|Завтра`), чипы ресурсов (скрыты `solo_doctor`), вертикальный таймлайн, sticky `"Новая запись"`.
2. Пошаговые формы: Top Bar + Segmented + «✓ Норма» (0 «1 клик») + «Далее»/«Завершить» на всю ширину внизу.
3. Тарифы `<=768px`: Segmented `[Эконом|★ Оптимум|Премиум]` (`p-1 bg-[var(--paper-soft)] rounded-xl`), 1 активная карточка.
4. Касса: итог `32–36px bold font-mono tabular-nums`, 2 колонки плиток `>=48x48px`, без ИНН физлиц по умолчанию, `sticky bottom-0 w-full min-h-[52px] rounded-xl bg-[var(--primary)] text-white`.
## 4. Грабли, доступность функций & Visual Proof
- Без неслойных утилит вне `@layer` против `sm:flex-none`/`max-sm:flex-1`; 1 `[X]` (`order-*`); табы при скролле не рвут слова и не обрезают левую вкладку.
- Запрещено прятать критические действия под `hidden md:block`/`!hidden sm:!inline-flex` без мобильной альтернативы; модалки `<=88dvh`; плавающие кнопки и `GlobalToast` на `390x844` — выше sticky CTA и `MobileTabBar` (`bottom >= 72px + safe-area`), а на ПК не перекрывают заголовок открытой модалки.
- `DenteInput`: не навязывать `w-full` поверх явной базовой ширины (`w-20`/`w-[...]`/`!w-*`/`w-min`/`w-max`).
- 4-State (`http://127.0.0.1:5173/`): `390x844` Light/Dark, после правки пересъёмка + осмотр (0 клиппинга/наездов на Home Bar/x-scroll) + оценка `Текст / dente-editorial-copy: X/10`.
