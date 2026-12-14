# Accessibility Statement — DENTE Dental CRM

> **Navigation:** [README](README.md) · [Docs Hub](docs/README.md) · [Mobile HIG Spec](.agents/MOBILE_DESIGN_APPLE_HIG.md) · [Contributing](CONTRIBUTING.md)

DENTE Dental CRM is designed for daily chairside clinical work across desktop, tablet, and smartphone viewports, including dim radiology environments, mobile glove-friendly usage, and assistive configurations.

---

## 1. Implemented Accessibility Capabilities

The following controls and invariants are implemented in the `@dental/web` client and shared packages:

1. **High-Contrast Mode (WCAG / GOST R 52872-2019 Orientation):**
   - `useThemeStore` (`apps/web/src/store/themeStore.ts`) provides `toggleAccessibilityMode()`, switching the active theme to `"contrast"` (`data-theme="contrast"` and `.a11y-contrast` via `applyThemeToRoot` in [`apps/web/src/lib/themeClasses.ts`](apps/web/src/lib/themeClasses.ts)) and restoring the clinician's previous theme (`light`, `dark`, `calm_teal`, etc.) on exit.
   - Accessible toggle (`AccessibilityModeButton` / `ClinicControlPill`) switches explicitly between `"Для слабовидящих"` and `"Обычная версия"`.
   - Custom odontogram palette markers (`apps/web/src/components/odontogram/odontogramPaletteUtils.ts`) validate foreground/background contrast (`>= 4.5:1`) for both Light and Dark themes.
2. **Typography Scaling & Density Controls:**
   - Dedicated accessibility font scaling (`a11yFontSize`: `"normal" | "large" | "x-large"` -> `data-a11y-font`) alongside global `--dente-font-scale` (`up to 150%` scaling tested without layout overflow) and configurable `data-density` modes.
   - Interactive UI elements follow Sentence case conventions (`text-transform: uppercase` banned on buttons, tabs, and chips by `scripts/check-staged-safety.mjs`).
3. **Reduced Motion & Low-Spec Hardware Support:**
   - [`apps/web/src/motionPreference.ts`](apps/web/src/motionPreference.ts) (`prefersReducedMotion()`, `motionSafeScrollBehavior()`, `motionSafeScrollIntoView()`) honors OS-level `(prefers-reduced-motion: reduce)` alongside user `data-reduced-motion` preferences.
   - [`apps/web/src/styles/layers/02-motion.css`](apps/web/src/styles/layers/02-motion.css) degrades transitions/animations cleanly under `prefers-reduced-motion` and `.low-spec-mode` (for 4 GB RAM / integrated GPU clinic workstations).
4. **Touch Ergonomics (Mobile & Tablet Chairside):**
   - Responsive touch viewports (`<= 768px` and `html.mobile-touch-shell`) enforce `>= 44×44px` minimum interactive hit targets, `env(safe-area-inset-*)` padding, `interactive-widget=resizes-content`, sticky bottom primary actions, and `0px` horizontal page overflow.
   - Touch rules are isolated strictly to mobile viewports / explicit touch shells so desktop touchscreen monitors (`>= 1024px`) keep compact desktop density (`h-9`).
5. **Keyboard Navigation & ARIA Semantics:**
   - Centralized hotkey scoping via `HotkeyScopeRegistry` and [`apps/web/src/hooks/appLogic/useHotkeysController.ts`](apps/web/src/hooks/appLogic/useHotkeysController.ts): `F1` shortcuts reference, `F2`/`F3`/`F4`/`Alt+F5` workspace navigation, and LIFO `Escape` overlay dismissal without trapping focus.
   - Modal surfaces and views bind semantic `aria-label` and unique `useId()`-backed `aria-labelledby` attributes, while [`docs/index.html`](docs/index.html) provides a skip-to-content link.

---

## 2. Supported Environments

| Platform / Client | Runtime / Target | Accessibility Coverage |
| :--- | :--- | :--- |
| **Desktop Web & Studio** | Chrome / Edge / Safari (`1440×900`, `1280×720`) | Light, Dark, High-Contrast (`contrast`), `150%` font scaling, keyboard shortcuts |
| **Desktop Standalone** | Windows Electron 35 (`@dental/desktop`) | Full keyboard / mouse / touch workstation parity + `.low-spec-mode` |
| **Mobile & Tablet** | Android Capacitor 8 / Mobile PWA (`390×844`) | `>= 44×44px` touch targets, `0px` horizontal scroll, safe-area bottom sheets |

---

## 3. Automated Verification & Honest Boundaries

- **Verified by automated scripts & unit tests:**
  - `npm run check:css-tokens` — verifies zero unresolved CSS custom properties across Light and Dark themes.
  - `npm run check:buttons` & `npm run check:ui-purity` — enforces canonical button contrast tokens (`--primary` + white text), single modal close trigger, and prohibits low-contrast hardcoded styles.
  - `apps/web/src/tests/accessibilityMode.test.ts` — verifies theme switching, `.a11y-contrast` class management, font scaling flags, and toggle labels.
  - `apps/web/src/tests/motionPreference.test.ts` & `apps/web/src/tests/financialPdfAndCssScale.test.ts` — verify reduced-motion scroll helpers and scaling tokens.
- **Known Limitations:**
  - Full automated screen-reader conformance audits (NVDA, JAWS, VoiceOver) across every secondary studio modal are not yet executed continuously in CI; multi-viewport Light/Dark visual inspections are run per UI wave.

---

## 4. Reporting Accessibility Issues

If you encounter a keyboard trap, contrast failure, screen-reader labeling gap, or mobile touch-target issue:

1. Open an issue via [GitHub Issues](https://github.com/marko1olo/dental-crm/issues) using the bug report template.
2. Include the screen/route name, viewport size (`1440×900` vs `390×844`), active theme (`light` / `dark` / `contrast`), assistive technology or keyboard steps, and a screenshot or reproduction note.
