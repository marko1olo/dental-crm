/**
 * Разрешение темы: какой атрибут и какие классы должны стоять на <html>.
 *
 * ЗАЧЕМ ОТДЕЛЬНАЯ ФУНКЦИЯ. Раньше это жило внутри useEffect в AppShell и не
 * проверялось ничем. Ошибка там не видна ни в типах, ни в тестах — только
 * глазами на конкретном экране в конкретной теме, и то если попасть на нужный
 * компонент.
 *
 * ЧТО БЫЛО СЛОМАНО. Класс выставлялся так:
 *   root.classList.toggle("dark", resolved === "dark");
 *   root.classList.toggle("light", resolved === "light");
 * В НОЧНОЙ теме не оставалось ни одного класса. А Tailwind настроен на
 * darkMode по классу, и в проекте 72 файла используют варианты `dark:`. То есть
 * в ночной теме — тёмной! — все эти узлы отрисовывались в СВЕТЛОМ варианте:
 * светлый текст правил CSS-переменных поверх светлых плашек Tailwind.
 *
 * ПОЧЕМУ ИСПРАВЛЕНО НЕ ЗДЕСЬ, А В TAILWIND.CSS. Добавить класс `dark` для
 * ночной темы нельзя: селектор `html.dark` в main.css (специфичность 0,1,1)
 * сильнее `[data-theme="night"]` (0,1,0), и ночная палитра молча подменилась бы
 * тёмной. Поэтому второй источник истины убран у Tailwind: вариант `dark:`
 * объявлен через data-theme (см. styles/tailwind.css), и класс на <html>
 * остаётся тем же, чем был, — опорой для нескольких старых правил CSS.
 *
 * Здесь же собрано разрешение темы целиком, чтобы оно было проверяемо: раньше
 * ошибка в этих четырёх строках не ловилась ничем.
 */

export type ThemeMode =
	| "light"
	| "dark"
	| "night"
	| "oled"
	| "calm_teal"
	| "contrast"
	| "sakura"
	| "ocean"
	| "emerald"
	| "cyber_xray"
	| "warm_sand"
	| "auto";

export type A11yFontSize = "normal" | "large" | "x-large" | "xx-large";

export const A11Y_FONT_SCALE_MAP: Readonly<Record<A11yFontSize, number>> = {
	normal: 1,
	large: 1.15,
	"x-large": 1.3,
	"xx-large": 1.5,
};

/** Что именно выставляется на корневом элементе. */
export type ResolvedTheme = {
	/** Значение data-theme: единственный источник истины для палитры. */
	readonly theme:
		| "light"
		| "dark"
		| "night"
		| "oled"
		| "calm_teal"
		| "contrast"
		| "sakura"
		| "ocean"
		| "emerald"
		| "cyber_xray"
		| "warm_sand";
	/**
	 * Классы на <html>. Вариант Tailwind `dark:` на них НЕ опирается — он читает
	 * data-theme, иначе ночная тема осталась бы без тёмных вариантов. Классы
	 * нужны нескольким старым правилам CSS (`html.dark`, `html.light`).
	 */
	readonly darkClass: boolean;
	readonly lightClass: boolean;
	/** Для системных элементов управления: полос прокрутки, полей ввода. */
	readonly colorScheme: "light" | "dark";
	/** Флаг режима доступности (ГОСТ Р 52872-2019 / WCAG AAA). */
	readonly isAccessibilityMode: boolean;
	/** Масштабирование шрифта для слабовидящих. */
	readonly a11yFontSize: A11yFontSize;
};

export function resolveTheme(
	themeMode: ThemeMode,
	prefersDark: boolean,
	options?: {
		isAccessibilityMode?: boolean;
		a11yFontSize?: A11yFontSize;
	},
): ResolvedTheme {
	const isA11y =
		Boolean(options?.isAccessibilityMode) || themeMode === "contrast";
	const effectiveThemeMode = isA11y ? "contrast" : themeMode;
	const theme =
		effectiveThemeMode === "auto"
			? prefersDark
				? "dark"
				: "light"
			: effectiveThemeMode;
	const isDark =
		theme === "dark" ||
		theme === "night" ||
		theme === "oled" ||
		theme === "ocean" ||
		theme === "emerald" ||
		theme === "cyber_xray";
	return {
		theme,
		darkClass: isDark,
		lightClass: !isDark,
		// Тёмные темы: системные полосы прокрутки и поля ввода
		// должны быть тёмными, иначе браузер рисует их светлыми поверх тёмного.
		colorScheme: isDark ? "dark" : "light",
		isAccessibilityMode: isA11y,
		a11yFontSize: options?.a11yFontSize ?? "normal",
	};
}

export interface ThemeTargetElement {
	dataset: Record<string, string | undefined>;
	classList: { toggle: (token: string, force?: boolean) => boolean };
	style: {
		colorScheme: string;
		setProperty?: (property: string, value: string) => void;
		removeProperty?: (property: string) => string | void;
	};
}

/** Применение к <html>. Вынесено рядом, чтобы порядок действий был один. */
export function applyThemeToRoot(
	root: ThemeTargetElement,
	resolved: ResolvedTheme,
): void {
	root.dataset.theme = resolved.theme;
	root.classList.toggle("dark", resolved.darkClass);
	root.classList.toggle("light", resolved.lightClass);
	root.style.colorScheme = resolved.colorScheme;

	const isA11y = resolved.theme === "contrast" || resolved.isAccessibilityMode;
	root.classList.toggle("a11y-contrast", isA11y);
	if (resolved.a11yFontSize) {
		root.dataset.a11yFont = resolved.a11yFontSize;
		const scale = A11Y_FONT_SCALE_MAP[resolved.a11yFontSize] ?? 1;
		if (typeof root.style?.setProperty === "function") {
			root.style.setProperty("--dente-font-scale", String(scale));
		}
	} else {
		delete root.dataset.a11yFont;
		if (typeof root.style?.removeProperty === "function") {
			root.style.removeProperty("--dente-font-scale");
		}
	}
}
