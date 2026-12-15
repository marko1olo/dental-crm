/**
 * HotkeyScopeRegistry.ts — Единый реестр и стек приоритетов горячих клавиш DENTE CRM.
 *
 * Иерархия приоритетов (снизу вверх):
 *   global (10) < view (20) < modal (30) < omnibar (40) < text_input (50)
 *
 * Решает конфликты Ctrl+K / F1 / Shift+? / Escape / буквенных клавиш в RU/EN раскладке:
 * - При активном фокусе в текстовом поле ("text_input") одиночные клавиши и непомеченные
 *   шорткоды не перехватываются, если у биндинга не задан allowInInputs: true.
 * - Когда открыт верхний слой (например "omnibar" или "modal"), его биндинги имеют
 *   приоритет над "view" и "global" (в пределах одного слоя действует LIFO).
 */

import { useEffect, useRef } from "react";
import { logger } from "../../utils/logger";
import type { ShortcutCategory } from "../keyboardShortcuts";

export type HotkeyScopeName = "global" | "view" | "modal" | "omnibar" | "text_input";

export const HOTKEY_SCOPE_PRIORITIES: Readonly<Record<HotkeyScopeName, number>> = {
	global: 10,
	view: 20,
	modal: 30,
	omnibar: 40,
	text_input: 50,
};

export interface HotkeyBindingDescriptor {
	/** Уникальный идентификатор для дедупликации и шпаргалки */
	readonly id: string;
	/** Комбинация: "mod+k", "shift+?", "f1", "escape", "c", "arrowdown" и т.п. */
	readonly combo: string;
	/** Слой приоритета */
	readonly scope: Exclude<HotkeyScopeName, "text_input">;
	/** Подприоритет внутри одного слоя (больше — раньше) */
	readonly priority?: number | undefined;
	/** Разрешать ли срабатывание, когда фокус в input/textarea/contentEditable */
	readonly allowInInputs?: boolean | undefined;
	/** Вызывать ли e.preventDefault() при срабатывании (по умолчанию true) */
	readonly preventDefault?: boolean | undefined;
	/** Вызывать ли e.stopPropagation() при срабатывании (по умолчанию true) */
	readonly stopPropagation?: boolean | undefined;
	/** Человекочитаемое описание для шпаргалки (Shift+? / F1) */
	readonly description?: string | undefined;
	readonly title?: string | undefined;
	readonly category?: ShortcutCategory | undefined;
	readonly context?: string | undefined;
	readonly displayKeys?: readonly string[] | undefined;
	/** Возврат false позволяет передать событие следующему слою ниже */
	readonly handler: (event: KeyboardEvent) => boolean | void;
}

export interface CheatsheetHotkeyEntry {
	readonly id: string;
	readonly combo: string;
	readonly scope: Exclude<HotkeyScopeName, "text_input">;
	readonly title: string;
	readonly description: string;
	readonly category: ShortcutCategory;
	readonly context?: string | undefined;
	readonly keys: readonly string[];
}

interface InternalBinding extends HotkeyBindingDescriptor {
	readonly token: symbol;
	readonly seq: number;
}

interface InternalScopeToken {
	readonly token: symbol;
	readonly scope: Exclude<HotkeyScopeName, "text_input">;
	readonly label: string;
	readonly seq: number;
}

const CYRILLIC_TO_LATIN_KEY: Readonly<Record<string, string>> = {
	й: "q",
	ц: "w",
	у: "e",
	к: "r",
	е: "t",
	н: "y",
	г: "u",
	ш: "i",
	щ: "o",
	з: "p",
	х: "[",
	ъ: "]",
	ф: "a",
	ы: "s",
	в: "d",
	а: "f",
	п: "g",
	р: "h",
	о: "j",
	л: "k",
	д: "l",
	ж: ";",
	э: "'",
	я: "z",
	ч: "x",
	с: "c",
	м: "v",
	и: "b",
	т: "n",
	ь: "m",
	б: ",",
	ю: ".",
};

export const CODE_TO_LOGICAL_KEY: Readonly<Record<string, string>> = {
	KeyA: "a",
	KeyB: "b",
	KeyC: "c",
	KeyD: "d",
	KeyE: "e",
	KeyF: "f",
	KeyG: "g",
	KeyH: "h",
	KeyI: "i",
	KeyJ: "j",
	KeyK: "k",
	KeyL: "l",
	KeyM: "m",
	KeyN: "n",
	KeyO: "o",
	KeyP: "p",
	KeyQ: "q",
	KeyR: "r",
	KeyS: "s",
	KeyT: "t",
	KeyU: "u",
	KeyV: "v",
	KeyW: "w",
	KeyX: "x",
	KeyY: "y",
	KeyZ: "z",
	Digit0: "0",
	Digit1: "1",
	Digit2: "2",
	Digit3: "3",
	Digit4: "4",
	Digit5: "5",
	Digit6: "6",
	Digit7: "7",
	Digit8: "8",
	Digit9: "9",
	Numpad0: "0",
	Numpad1: "1",
	Numpad2: "2",
	Numpad3: "3",
	Numpad4: "4",
	Numpad5: "5",
	Numpad6: "6",
	Numpad7: "7",
	Numpad8: "8",
	Numpad9: "9",
	NumpadAdd: "+",
	NumpadSubtract: "-",
	NumpadMultiply: "*",
	NumpadDivide: "/",
	NumpadDecimal: ".",
	NumpadEnter: "enter",
	BracketLeft: "[",
	BracketRight: "]",
	Backslash: "\\",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Minus: "-",
	Equal: "=",
	Backquote: "`",
	Space: "space",
	Escape: "escape",
	Enter: "enter",
	Tab: "tab",
	Backspace: "backspace",
	Delete: "delete",
	Insert: "insert",
	Home: "home",
	End: "end",
	PageUp: "pageup",
	PageDown: "pagedown",
	ArrowUp: "arrowup",
	ArrowDown: "arrowdown",
	ArrowLeft: "arrowleft",
	ArrowRight: "arrowright",
	F1: "f1",
	F2: "f2",
	F3: "f3",
	F4: "f4",
	F5: "f5",
	F6: "f6",
	F7: "f7",
	F8: "f8",
	F9: "f9",
	F10: "f10",
	F11: "f11",
	F12: "f12",
};

export function isEditableEventTarget(
	target: EventTarget | { readonly tagName?: string; readonly type?: string; readonly isContentEditable?: boolean } | null,
): boolean {
	if (!target || typeof target !== "object") return false;
	const tagNameRaw = "tagName" in target && typeof target.tagName === "string" ? target.tagName : "";
	if ("isContentEditable" in target && Boolean(target.isContentEditable)) {
		return true;
	}
	if (!tagNameRaw) return false;
	const tagName = tagNameRaw.toUpperCase();
	if (tagName === "TEXTAREA" || tagName === "SELECT") {
		return true;
	}
	if (tagName === "INPUT") {
		const rawType = "type" in target && typeof target.type === "string" ? target.type : "text";
		const inputType = rawType.toLowerCase();
		const nonTextTypes = new Set([
			"checkbox",
			"radio",
			"button",
			"submit",
			"reset",
			"file",
			"range",
			"color",
		]);
		return !nonTextTypes.has(inputType);
	}
	return false;
}

export function normalizeEventKey(event: KeyboardEvent): string {
	// Physical event.code takes precedence so shortcuts work uniformly across RU/EN/CIS layouts
	if (event.code && CODE_TO_LOGICAL_KEY[event.code]) {
		return CODE_TO_LOGICAL_KEY[event.code] ?? "";
	}
	const rawKey = (event.key || "").toLowerCase();
	if (rawKey === " ") return "space";
	if (rawKey === "esc") return "escape";
	const mappedCyrillic = CYRILLIC_TO_LATIN_KEY[rawKey];
	if (mappedCyrillic) return mappedCyrillic;
	return rawKey;
}

export function matchesHotkeyCombo(event: KeyboardEvent, rawCombo: string): boolean {
	const combo = rawCombo.trim().toLowerCase();
	if (!combo) return false;

	// Специальная поддержка знака вопроса на EN (Shift+/) и RU (Shift+7) раскладках
	if (combo === "?" || combo === "shift+?") {
		const isCtrlOrMeta = event.ctrlKey || event.metaKey;
		if (isCtrlOrMeta || event.altKey) return false;
		if (event.key === "?") return true;
		if (
			event.shiftKey &&
			(event.key === "/" ||
				event.key === "," ||
				event.code === "Slash" ||
				(event.code === "Digit7" && event.key !== "&"))
		) {
			return true;
		}
		return false;
	}

	const parts = combo.split("+").map((p) => p.trim()).filter(Boolean);
	const keyPart = parts.pop();
	if (!keyPart) return false;

	let needMod = false;
	let needShift = false;
	let needAlt = false;

	for (const mod of parts) {
		if (mod === "mod" || mod === "ctrl" || mod === "cmd" || mod === "meta") {
			needMod = true;
		} else if (mod === "shift") {
			needShift = true;
		} else if (mod === "alt") {
			needAlt = true;
		}
	}

	const hasMod = event.ctrlKey || event.metaKey;
	if (hasMod !== needMod) return false;
	if (Boolean(event.shiftKey) !== needShift) return false;
	if (Boolean(event.altKey) !== needAlt) return false;

	const expected = keyPart === "esc" ? "escape" : keyPart;
	const logicalKey = normalizeEventKey(event);
	const rawLower = (event.key || "").toLowerCase();
	const codeKey = event.code ? (CODE_TO_LOGICAL_KEY[event.code] ?? "").toLowerCase() : "";

	return logicalKey === expected || rawLower === expected || codeKey === expected;
}

function formatComboKeys(combo: string): string[] {
	return combo
		.split("+")
		.map((part) => {
			const clean = part.trim().toLowerCase();
			if (clean === "mod" || clean === "ctrl") return "Ctrl";
			if (clean === "cmd" || clean === "meta") return "Cmd";
			if (clean === "shift") return "Shift";
			if (clean === "alt") return "Alt";
			if (clean === "escape" || clean === "esc") return "Esc";
			if (clean === "arrowdown") return "↓";
			if (clean === "arrowup") return "↑";
			if (clean === "enter") return "Enter";
			if (clean === "space") return "Space";
			if (clean === "?") return "?";
			return clean.toUpperCase();
		});
}

export class HotkeyScopeRegistry {
	private bindings = new Map<symbol, InternalBinding>();
	private activeScopes = new Map<symbol, InternalScopeToken>();
	private seqCounter = 0;
	private windowAttached = false;
	private listeners = new Set<() => void>();

	private readonly handleWindowKeyDown = (event: KeyboardEvent) => {
		if (event.defaultPrevented || event.isComposing) return;
		this.dispatchKeyEvent(event);
	};

	public ensureAttached(): void {
		if (this.windowAttached || typeof window === "undefined") return;
		window.addEventListener("keydown", this.handleWindowKeyDown);
		this.windowAttached = true;
	}

	public detachIfEmpty(): void {
		if (!this.windowAttached || typeof window === "undefined") return;
		if (this.bindings.size === 0 && this.activeScopes.size === 0) {
			window.removeEventListener("keydown", this.handleWindowKeyDown);
			this.windowAttached = false;
		}
	}

	public pushScope(
		scope: Exclude<HotkeyScopeName, "text_input">,
		label: string = scope,
	): () => void {
		this.ensureAttached();
		const token = Symbol(label);
		this.seqCounter += 1;
		this.activeScopes.set(token, {
			token,
			scope,
			label,
			seq: this.seqCounter,
		});
		this.notify();
		return () => {
			this.activeScopes.delete(token);
			this.detachIfEmpty();
			this.notify();
		};
	}

	public register(descriptor: HotkeyBindingDescriptor): () => void {
		this.ensureAttached();
		const token = Symbol(descriptor.id);
		this.seqCounter += 1;
		this.bindings.set(token, {
			...descriptor,
			token,
			seq: this.seqCounter,
		});
		this.notify();
		return () => {
			this.bindings.delete(token);
			this.detachIfEmpty();
			this.notify();
		};
	}

	public registerMany(descriptors: readonly HotkeyBindingDescriptor[]): () => void {
		const unsubs = descriptors.map((d) => this.register(d));
		return () => {
			for (const unsub of unsubs) {
				unsub();
			}
		};
	}

	public subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private notify(): void {
		for (const listener of this.listeners) {
			try {
				listener();
			} catch (err: unknown) {
				logger.warn("[HotkeyScopeRegistry] subscriber failed", err);
			}
		}
	}

	public getTopActiveScope(
		target?: EventTarget | { readonly tagName?: string; readonly type?: string; readonly isContentEditable?: boolean } | null,
	): HotkeyScopeName {
		if (isEditableEventTarget(target ?? null)) {
			return "text_input";
		}
		let top: HotkeyScopeName = "global";
		let topPriority = HOTKEY_SCOPE_PRIORITIES.global;
		for (const item of this.activeScopes.values()) {
			const prio = HOTKEY_SCOPE_PRIORITIES[item.scope];
			if (prio > topPriority) {
				topPriority = prio;
				top = item.scope;
			}
		}
		for (const binding of this.bindings.values()) {
			if (binding.scope === "omnibar" || binding.scope === "modal") {
				const prio = HOTKEY_SCOPE_PRIORITIES[binding.scope];
				if (prio > topPriority) {
					topPriority = prio;
					top = binding.scope;
				}
			}
		}
		return top;
	}

	public isScopeActive(scope: Exclude<HotkeyScopeName, "text_input">): boolean {
		for (const item of this.activeScopes.values()) {
			if (item.scope === scope) return true;
		}
		return false;
	}

	public dispatchKeyEvent(event: KeyboardEvent): boolean {
		const isInput = isEditableEventTarget(event.target);

		const candidates = Array.from(this.bindings.values())
			.filter((binding) => {
				if (isInput && !binding.allowInInputs) {
					return false;
				}
				return matchesHotkeyCombo(event, binding.combo);
			})
			.sort((a, b) => {
				const scopeDiff =
					HOTKEY_SCOPE_PRIORITIES[b.scope] - HOTKEY_SCOPE_PRIORITIES[a.scope];
				if (scopeDiff !== 0) return scopeDiff;
				const prioDiff = (b.priority ?? 0) - (a.priority ?? 0);
				if (prioDiff !== 0) return prioDiff;
				return b.seq - a.seq;
			});

		for (const candidate of candidates) {
			const result = candidate.handler(event);
			if (result === false) {
				continue;
			}
			if (candidate.preventDefault !== false) {
				event.preventDefault();
			}
			if (candidate.stopPropagation !== false) {
				event.stopPropagation();
				event.stopImmediatePropagation?.();
			}
			return true;
		}

		return false;
	}

	public getCheatsheetEntries(): CheatsheetHotkeyEntry[] {
		const seen = new Set<string>();
		const entries: CheatsheetHotkeyEntry[] = [];
		const sorted = Array.from(this.bindings.values()).sort(
			(a, b) => HOTKEY_SCOPE_PRIORITIES[b.scope] - HOTKEY_SCOPE_PRIORITIES[a.scope] || a.seq - b.seq,
		);

		for (const item of sorted) {
			if (!item.title && !item.description) continue;
			if (seen.has(item.id)) continue;
			seen.add(item.id);
			entries.push({
				id: item.id,
				combo: item.combo,
				scope: item.scope,
				title: item.title ?? item.description ?? item.combo,
				description: item.description ?? item.title ?? "",
				category: item.category ?? (item.scope === "global" ? "global" : "navigation"),
				context: item.context,
				keys: item.displayKeys ?? formatComboKeys(item.combo),
			});
		}
		return entries;
	}

	/** Для изоляции модульных тестов */
	public clearForTest(): void {
		this.bindings.clear();
		this.activeScopes.clear();
		this.seqCounter = 0;
		this.detachIfEmpty();
		this.notify();
	}
}

export const hotkeyScopeRegistry = new HotkeyScopeRegistry();

/**
 * Помечает активный слой (modal / omnibar / view) на время монтирования компонента.
 */
export function useHotkeyScope(
	scope: Exclude<HotkeyScopeName, "text_input">,
	enabled = true,
	label?: string,
): void {
	useEffect(() => {
		if (!enabled) return;
		return hotkeyScopeRegistry.pushScope(scope, label ?? scope);
	}, [scope, enabled, label]);
}

/**
 * Регистрирует набор горячих клавиш в общем стеке приоритетов без создания лишних слушателей window.
 */
export function useRegisterHotkeys(
	descriptors: readonly HotkeyBindingDescriptor[],
	enabled = true,
): void {
	const latestRef = useRef(descriptors);
	latestRef.current = descriptors;

	useEffect(() => {
		if (!enabled || latestRef.current.length === 0) return;

		const wrapped: HotkeyBindingDescriptor[] = latestRef.current.map((item, idx) => ({
			...item,
			handler: (event) => {
				const current = latestRef.current[idx];
				return current ? current.handler(event) : false;
			},
		}));

		return hotkeyScopeRegistry.registerMany(wrapped);
	}, [enabled, descriptors.length, descriptors.map((d) => `${d.id}:${d.combo}:${d.scope}`).join("|")]);
}
