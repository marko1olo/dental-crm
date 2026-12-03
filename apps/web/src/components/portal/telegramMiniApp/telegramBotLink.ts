/**
 * DENTE POCKET CLINIC — Telegram WebApp Helpers (themeParams, BackButton, MainButton & Bot Link)
 */

export function isTelegramRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export function getTelegramWebAppInstance(): Record<string, unknown> | undefined {
	if (typeof window === "undefined") return undefined;
	const tg: unknown = Reflect.get(window, "Telegram");
	if (!isTelegramRecord(tg)) return undefined;
	const webApp: unknown = tg.WebApp;
	return isTelegramRecord(webApp) ? webApp : undefined;
}

export function normalizeTelegramBotUsername(raw?: string | null): string | null {
	if (typeof raw !== "string") return null;
	const cleaned = raw.trim().replace(/^@+/, "");
	if (!cleaned || !/^[a-zA-Z0-9_]{3,64}$/.test(cleaned)) {
		return null;
	}
	return cleaned;
}

export function buildTelegramReferralLink(params: {
	botUsername?: string | null | undefined;
	patientId?: string | null | undefined;
	shareText?: string | undefined;
}): { botLink: string; shareUrl: string } | null {
	const username = normalizeTelegramBotUsername(params.botUsername);
	if (!username) return null;
	const refCode = params.patientId ? `ref_${encodeURIComponent(params.patientId)}` : "ref_friend";
	const botLink = `https://t.me/${username}?start=${refCode}`;
	const text = params.shareText ?? "Сертификат на первый визит и лечение в клинике";
	const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(botLink)}&text=${encodeURIComponent(text)}`;
	return { botLink, shareUrl };
}

const THEME_PARAM_TO_CSS_VAR: ReadonlyArray<readonly [string, string]> = [
	["bg_color", "--tg-theme-bg-color"],
	["text_color", "--tg-theme-text-color"],
	["hint_color", "--tg-theme-hint-color"],
	["link_color", "--tg-theme-link-color"],
	["button_color", "--tg-theme-button-color"],
	["button_text_color", "--tg-theme-button-text-color"],
	["secondary_bg_color", "--tg-theme-secondary-bg-color"],
];

export interface TelegramThemeDocumentLike {
	readonly documentElement?: {
		readonly style: {
			setProperty: (property: string, value: string) => void;
			removeProperty: (property: string) => unknown;
		};
		setAttribute: (name: string, value: string) => void;
		readonly classList: {
			toggle: (token: string, force?: boolean) => unknown;
		};
	} | null;
}

export function applyTelegramThemeParams(
	tg: Record<string, unknown> | undefined,
	doc: TelegramThemeDocumentLike | undefined = typeof document !== "undefined" ? document : undefined,
): () => void {
	if (!tg || !doc?.documentElement) return () => {};
	const root = doc.documentElement;
	const appliedVars: string[] = [];

	if (isTelegramRecord(tg.themeParams)) {
		for (const [paramKey, cssVar] of THEME_PARAM_TO_CSS_VAR) {
			const val = tg.themeParams[paramKey];
			if (typeof val === "string" && val.trim().length > 0) {
				root.style.setProperty(cssVar, val.trim());
				appliedVars.push(cssVar);
			}
		}
	}

	const colorScheme = tg.colorScheme;
	if (colorScheme === "light" || colorScheme === "dark") {
		root.setAttribute("data-theme", colorScheme);
		root.classList.toggle("dark", colorScheme === "dark");
		root.classList.toggle("light", colorScheme === "light");
	}

	return () => {
		for (const cssVar of appliedVars) {
			root.style.removeProperty(cssVar);
		}
	};
}

export function syncTelegramBackButton(
	tg: Record<string, unknown> | undefined,
	visible: boolean,
	onBack: () => void,
): () => void {
	if (!tg || !isTelegramRecord(tg.BackButton)) return () => {};
	const btn = tg.BackButton;
	const showFn = btn.show;
	const hideFn = btn.hide;
	const onClickFn = btn.onClick;
	const offClickFn = btn.offClick;

	if (visible) {
		if (typeof onClickFn === "function") Reflect.apply(onClickFn, btn, [onBack]);
		if (typeof showFn === "function") Reflect.apply(showFn, btn, []);
	} else {
		if (typeof hideFn === "function") Reflect.apply(hideFn, btn, []);
	}

	return () => {
		if (visible && typeof offClickFn === "function") {
			Reflect.apply(offClickFn, btn, [onBack]);
		}
	};
}

export function syncTelegramMainButton(
	tg: Record<string, unknown> | undefined,
	options: { visible: boolean; text: string; onClick: () => void },
): () => void {
	if (!tg || !isTelegramRecord(tg.MainButton)) return () => {};
	const btn = tg.MainButton;
	const setTextFn = btn.setText;
	const showFn = btn.show;
	const hideFn = btn.hide;
	const onClickFn = btn.onClick;
	const offClickFn = btn.offClick;

	if (options.visible) {
		if (typeof setTextFn === "function") Reflect.apply(setTextFn, btn, [options.text]);
		if (typeof onClickFn === "function") Reflect.apply(onClickFn, btn, [options.onClick]);
		if (typeof showFn === "function") Reflect.apply(showFn, btn, []);
	} else {
		if (typeof hideFn === "function") Reflect.apply(hideFn, btn, []);
	}

	return () => {
		if (options.visible) {
			if (typeof offClickFn === "function") Reflect.apply(offClickFn, btn, [options.onClick]);
			if (typeof hideFn === "function") Reflect.apply(hideFn, btn, []);
		}
	};
}
