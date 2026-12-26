export type LiveDemoRole = "solo_doctor" | "owner" | "admin" | "doctor" | "curator" | "assistant";
export type LiveDemoScale = "solo" | "clinic";
export type LiveDemoPreset = "implant" | "ortho" | "therapy";

export interface LiveDemoLinkOptions {
	readonly role?: LiveDemoRole | undefined;
	readonly scale?: LiveDemoScale | undefined;
	readonly preset?: LiveDemoPreset | undefined;
}

export const LIVE_DEMO_ORIGIN = "https://demo.dentecrm.ru";

function resolveDefaultScale(role: LiveDemoRole): LiveDemoScale {
	return role === "solo_doctor" ? "solo" : "clinic";
}

function resolveDefaultPreset(role: LiveDemoRole): LiveDemoPreset {
	if (role === "solo_doctor" || role === "doctor") return "implant";
	if (role === "owner") return "ortho";
	return "therapy";
}

/**
 * Единый SSOT-строитель прямой ссылки в живую демонстрационную CRM (`demo.dentecrm.ru`).
 * ВСЕГДА включает `demo=1`, `role`, `scale` и `preset`, чтобы посетитель с сайта попадал
 * сразу в рабочую CRM в нужной роли без экрана логина.
 */
export function buildLiveDemoUrl(options: LiveDemoLinkOptions = {}): string {
	const role: LiveDemoRole = options.role ?? "solo_doctor";
	const scale: LiveDemoScale = options.scale ?? resolveDefaultScale(role);
	const preset: LiveDemoPreset = options.preset ?? resolveDefaultPreset(role);
	const params = new URLSearchParams();
	params.set("demo", "1");
	params.set("role", role);
	params.set("scale", scale);
	params.set("preset", preset);
	return `${LIVE_DEMO_ORIGIN}/?${params.toString()}`;
}

/**
 * Ссылка на страницу выбора роли `/demo` с сохранением предвыбранной роли, масштаба и пресета.
 */
export function buildDemoPageUrl(options: LiveDemoLinkOptions = {}): string {
	const params = new URLSearchParams();
	if (options.role) params.set("role", options.role);
	if (options.scale) params.set("scale", options.scale);
	if (options.preset) params.set("preset", options.preset);
	const qs = params.toString();
	return qs ? `/demo?${qs}` : "/demo";
}
