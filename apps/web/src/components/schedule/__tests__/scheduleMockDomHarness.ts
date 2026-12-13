/**
 * scheduleMockDomHarness.ts
 *
 * Lightweight Mock DOM Test Harness for Schedule & Chair Unit Tests.
 * Polyfills DOM nodes, act() wrappers, event dispatches, and queries without heavy JSDOM overhead.
 * SSOT for Mandates 8b, 8zi (anti-monolith sweet-spot sharing).
 */

import React, { act } from "react";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../utils/typeGuards";

let activeToastUnsubscribe: (() => void) | null = null;

// Cartoon emoji detector per Mandate 8d п. 7
export const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

export function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

export type MockFn<TArgs extends unknown[] = unknown[], TResult = unknown> = {
	(...args: TArgs): TResult | undefined;
	calls: TArgs[];
	mock: { calls: TArgs[] };
	mockReturnValue: (val: TResult) => MockFn<TArgs, TResult>;
};

export function createMockFn<TArgs extends unknown[] = unknown[], TResult = unknown>(
	impl?: (...args: TArgs) => TResult,
): MockFn<TArgs, TResult> {
	const calls: TArgs[] = [];
	const fn: MockFn<TArgs, TResult> = Object.assign(
		(...args: TArgs): TResult | undefined => {
			calls.push(args);
			return impl ? impl(...args) : undefined;
		},
		{
			calls,
			mock: { calls },
			mockReturnValue: (val: TResult) => createMockFn<TArgs, TResult>(() => val),
		},
	);
	return fn;
}

export interface MockStyle {
	setProperty: (k: string, v: string) => void;
	removeProperty: (k: string) => void;
	getPropertyValue: (k: string) => string;
	[key: string]: unknown;
}

export interface MockTextNode {
	nodeType: number;
	_val: string;
	textContent: string;
	nodeValue: string;
	data: string;
	style: MockStyle;
	parentNode: MockDomNode | null;
	ownerDocument: MockDocument | null;
}

export interface MockCommentNode {
	nodeType: number;
	parentNode: MockDomNode | null;
	ownerDocument: MockDocument | null;
}

export interface MockDocument {
	nodeType: number;
	createTextNode: (text: string) => MockTextNode;
	createComment: () => MockCommentNode;
	addEventListener: () => void;
	removeEventListener: () => void;
	activeElement: MockDomNode | null;
	createElement: (tag: string) => MockDomNode;
	createElementNS: (_ns: string, tag: string) => MockDomNode;
	documentElement: MockDomNode;
	body: MockDomNode;
	defaultView: MockWindow | null;
	querySelector: (selector: string) => MockDomNode | null;
}

export interface MockToastEvent {
	text: string;
	type: string;
	duration?: number | undefined;
}

export interface MockWindow {
	document: MockDocument;
	addEventListener: (type: string, fn: EventListener) => void;
	removeEventListener: (type: string, fn: EventListener) => void;
	dispatchEvent: (ev: { type: string; [key: string]: unknown }) => boolean;
	HTMLIFrameElement: new () => object;
	HTMLElement: new () => object;
	Element: new () => object;
	Node: new () => object;
	innerWidth: number;
	innerHeight: number;
	scrollX: number;
	scrollY: number;
	setTimeout: (fn: (...args: unknown[]) => void, ms?: number) => ReturnType<typeof globalThis.setTimeout>;
	clearTimeout: (id: ReturnType<typeof globalThis.setTimeout> | number | undefined) => void;
	requestAnimationFrame: (cb: (time: number) => void) => number;
	cancelAnimationFrame: (id: number) => void;
	getComputedStyle: () => { getPropertyValue: () => string };
	matchMedia: (query: string) => {
		matches: boolean;
		media: string;
		onchange: null;
		addListener: () => void;
		removeListener: () => void;
		addEventListener: () => void;
		removeEventListener: () => void;
		dispatchEvent: () => boolean;
	};
}

export interface MockDomNode {
	nodeType: number;
	tagName: string;
	nodeName: string;
	style: MockStyle;
	dataset: Record<string, string>;
	children: MockDomNode[];
	childNodes: MockDomNode[];
	attributes: { name: string; value: string }[];
	ownerDocument: MockDocument | null;
	parentNode: MockDomNode | null;
	textContent: string;
	_textContent?: string | undefined;
	_value?: string | undefined;
	_selected?: boolean | undefined;
	multiple?: boolean | undefined;
	options?: MockDomNode[] | undefined;
	selected?: boolean | undefined;
	type?: string | undefined;
	placeholder?: string | undefined;
	disabled?: boolean;
	value?: string;
	className?: string;
	isConnected: boolean;
	classList: {
		contains: (cls: string) => boolean;
		add: (...cls: string[]) => void;
		remove: (...cls: string[]) => void;
		toggle: (cls: string, force?: boolean) => boolean;
	};
	closest: (selector: string) => MockDomNode | null;
	appendChild: (child: MockDomNode) => MockDomNode;
	insertBefore: (child: MockDomNode, before: MockDomNode | null) => MockDomNode;
	removeChild: (child: MockDomNode) => MockDomNode;
	addEventListener: (type: string, fn: EventListener) => void;
	removeEventListener: (type: string, fn: EventListener) => void;
	setAttribute: (name: string, value: string) => void;
	getAttribute: (name: string) => string | null;
	hasAttribute: (name: string) => boolean;
	removeAttribute: (name: string) => void;
	dispatchEvent: (ev: { type: string; [key: string]: unknown }) => boolean;
	getBoundingClientRect: () => {
		top: number;
		left: number;
		right: number;
		bottom: number;
		width: number;
		height: number;
	};
	focus: () => void;
	blur: () => void;
	click?: () => void;
	contains: (other: MockDomNode) => boolean;
	querySelector: (selector: string) => MockDomNode | null;
	querySelectorAll: (selector: string) => MockDomNode[];
	[key: string]: unknown;
}

export type MockDomSearchTarget = MockDomNode | Element | HTMLElement | Node | null | undefined;

export function isMockDomNode(value: unknown): value is MockDomNode {
	return (
		typeof value === "object" &&
		value !== null &&
		"tagName" in value &&
		"children" in value &&
		"dispatchEvent" in value &&
		"getAttribute" in value
	);
}

function buildNativeDomEvent(ev: { type: string; [key: string]: unknown }): Event {
	const event = new Event(ev.type);
	for (const [key, val] of Object.entries(ev)) {
		if (key !== "type") {
			Object.defineProperty(event, key, {
				value: val,
				configurable: true,
				enumerable: true,
				writable: true,
			});
		}
	}
	return event;
}

export function createMockStyle(): MockStyle {
	const s: MockStyle = {
		setProperty(k: string, v: string) {
			s[k] = v;
		},
		removeProperty(k: string) {
			delete s[k];
		},
		getPropertyValue(k: string) {
			const val = s[k];
			return typeof val === "string" ? val : "";
		},
	};
	return s;
}

export function setupMockDom(): {
	doc: Document;
	win: Window;
	mockDoc: MockDocument;
	mockWin: MockWindow;
	localStorage: {
		getItem: (k: string) => string | null;
		setItem: (k: string, v: string) => void;
		removeItem: (k: string) => void;
		clear: () => void;
	};
	getClipboardText: () => string;
	clearClipboard: () => void;
	getToastEvents: () => MockToastEvent[];
	clearToastEvents: () => void;
} {
	const winListeners: Record<string, EventListener[]> = {};
	const toastEvents: MockToastEvent[] = [];
	if (activeToastUnsubscribe) {
		activeToastUnsubscribe();
		activeToastUnsubscribe = null;
	}
	activeToastUnsubscribe = onClinicEvent("toast:show", (detail) => {
		toastEvents.push({
			text: detail.text,
			type: detail.type,
			...(detail.duration !== undefined ? { duration: detail.duration } : {}),
		});
	});
	let clipboardText = "";
	class FakeHTMLIFrameElement {}
	class FakeHTMLElement {}
	class FakeElement {}
	class FakeNode {}

	let docRef: MockDocument | null = null;

	function matchesSimpleSelector(node: MockDomNode, sel: string): boolean {
		if (!node || node.nodeType !== 1 || typeof node.getAttribute !== "function" || typeof node.hasAttribute !== "function") {
			return false;
		}
		const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
		for (const part of parts) {
			if (part.startsWith(".")) {
				const cls = part.slice(1);
				if ((node.className || "").split(/\s+/).includes(cls)) return true;
			} else if (part.startsWith("[") && part.endsWith("]")) {
				const inner = part.slice(1, -1);
				const eqIdx = inner.indexOf("=");
				if (eqIdx < 0) {
					if (node.hasAttribute(inner)) return true;
				} else {
					const attrName = inner.slice(0, eqIdx).trim();
					const attrVal = inner.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, "");
					if (node.getAttribute(attrName) === attrVal) return true;
				}
			} else if (node.tagName === part.toUpperCase()) {
				return true;
			}
		}
		return false;
	}

	function findBySelector(rootNode: MockDomNode, selector: string): MockDomNode | null {
		if (!rootNode || rootNode.nodeType !== 1) return null;
		if (matchesSimpleSelector(rootNode, selector)) {
			return rootNode;
		}
		const testIdMatch = selector.match(/\[data-testid="([^"]+)"\]/);
		if (testIdMatch && testIdMatch[1]) {
			return findNodeByTestId(rootNode, testIdMatch[1]);
		}
		for (const child of rootNode.children || []) {
			const found = findBySelector(child, selector);
			if (found) return found;
		}
		return null;
	}

	function collectBySelector(rootNode: MockDomNode, selector: string, acc: MockDomNode[]) {
		if (!rootNode || rootNode.nodeType !== 1) return;
		const testIdMatch = selector.match(/\[data-testid="([^"]+)"\]/);
		if (testIdMatch && testIdMatch[1]) {
			if (typeof rootNode.getAttribute === "function" && rootNode.getAttribute("data-testid") === testIdMatch[1]) {
				acc.push(rootNode);
			}
		} else if (matchesSimpleSelector(rootNode, selector)) {
			acc.push(rootNode);
		}
		for (const child of rootNode.children || []) {
			collectBySelector(child, selector, acc);
		}
	}

	function createMockElement(tag = "div"): MockDomNode {
		const children: MockDomNode[] = [];
		const listeners: Record<string, EventListener[]> = {};
		const attrs: Record<string, string> = {};

		const el: MockDomNode = {
			nodeType: 1,
			tagName: tag.toUpperCase(),
			nodeName: tag.toUpperCase(),
			style: createMockStyle(),
			dataset: {},
			children,
			childNodes: children,
			attributes: [],
			ownerDocument: docRef,
			parentNode: null,
			get textContent(): string {
				if (children.length === 0) return el._textContent ?? "";
				return children.map((c) => c.textContent ?? "").join("");
			},
			set textContent(v: string) {
				el._textContent = v;
			},
			disabled: false,
			value: "",
			className: "",
			get isConnected(): boolean {
				let curr: MockDomNode | null = el;
				while (curr) {
					if (curr === bodyEl || curr === htmlEl) return true;
					curr = curr.parentNode;
				}
				return false;
			},
			classList: {
				contains: (cls: string) => (el.className || "").split(/\s+/).includes(cls),
				add: (...clsList: string[]) => {
					const set = new Set((el.className || "").split(/\s+/).filter(Boolean));
					for (const c of clsList) if (c) set.add(c);
					el.className = Array.from(set).join(" ");
				},
				remove: (...clsList: string[]) => {
					const set = new Set((el.className || "").split(/\s+/).filter(Boolean));
					for (const c of clsList) set.delete(c);
					el.className = Array.from(set).join(" ");
				},
				toggle: (cls: string, force?: boolean) => {
					const set = new Set((el.className || "").split(/\s+/).filter(Boolean));
					const shouldHave = force !== undefined ? force : !set.has(cls);
					if (shouldHave) set.add(cls);
					else set.delete(cls);
					el.className = Array.from(set).join(" ");
					return shouldHave;
				},
			},
			closest: (selector: string): MockDomNode | null => {
				let curr: MockDomNode | null = el;
				while (curr) {
					if (matchesSimpleSelector(curr, selector)) return curr;
					curr = curr.parentNode;
				}
				return null;
			},
			appendChild: (child: MockDomNode) => {
				children.push(child);
				child.parentNode = el;
				return child;
			},
			insertBefore: (child: MockDomNode, before: MockDomNode | null) => {
				const idx = before ? children.indexOf(before) : -1;
				if (idx >= 0) children.splice(idx, 0, child);
				else children.push(child);
				child.parentNode = el;
				return child;
			},
			removeChild: (child: MockDomNode) => {
				const idx = children.indexOf(child);
				if (idx >= 0) children.splice(idx, 1);
				child.parentNode = null;
				return child;
			},
			addEventListener: (type: string, fn: EventListener) => {
				listeners[type] = listeners[type] || [];
				listeners[type].push(fn);
			},
			removeEventListener: (type: string, fn: EventListener) => {
				if (listeners[type]) {
					listeners[type] = listeners[type].filter((l) => l !== fn);
				}
			},
			setAttribute: (name: string, value: string) => {
				attrs[name] = value;
				if (name.startsWith("data-")) {
					el.dataset[name.slice(5)] = value;
				}
				if (name === "disabled") {
					el.disabled = true;
				}
				if (name === "class" || name === "className") {
					el.className = value;
				}
			},
			getAttribute: (name: string) => {
				if (name in attrs) return attrs[name] ?? null;
				if (name === "type" && typeof el.type === "string") return el.type;
				if (name === "placeholder" && typeof el.placeholder === "string") return el.placeholder;
				if (name === "value" && typeof el.value === "string") return el.value;
				return null;
			},
			hasAttribute: (name: string) => {
				if (name in attrs) return true;
				if (name === "type" && typeof el.type === "string") return true;
				if (name === "placeholder" && typeof el.placeholder === "string") return true;
				return false;
			},
			removeAttribute: (name: string) => {
				delete attrs[name];
				if (name === "disabled") {
					el.disabled = false;
				}
			},
			dispatchEvent: (ev: { type: string; [key: string]: unknown }) => {
				const list = listeners[ev.type] || [];
				const event = buildNativeDomEvent(ev);
				for (const fn of list) {
					fn(event);
				}
				return true;
			},
			getBoundingClientRect: () => ({
				top: 0,
				left: 0,
				right: 1200,
				bottom: 900,
				width: 1200,
				height: 900,
			}),
			focus: () => {
				if (docRef) docRef.activeElement = el;
			},
			blur: () => {
				if (docRef && docRef.activeElement === el) docRef.activeElement = null;
			},
			contains: (other: MockDomNode) => {
				let curr: MockDomNode | null = other;
				while (curr) {
					if (curr === el) return true;
					curr = curr.parentNode;
				}
				return false;
			},
			querySelector: (selector: string) => findBySelector(el, selector),
			querySelectorAll: (selector: string) => {
				const results: MockDomNode[] = [];
				collectBySelector(el, selector, results);
				return results;
			},
		};

		if (tag.toUpperCase() === "BUTTON") {
			let btnVal = "";
			Object.defineProperty(el, "value", {
				get() {
					if (attrs["aria-haspopup"] === "listbox") {
						const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
						if (fiberKey) {
							let fiber: unknown = Reflect.get(el, fiberKey);
							const renderedText = (el.textContent || "").trim();
							for (let depth = 0; depth < 8 && isPlainRecord(fiber); depth++) {
								const mp = fiber.memoizedProps;
								if (isPlainRecord(mp) && Array.isArray(mp.options)) {
									const matchedByText = mp.options.find(
										(o) =>
											isPlainRecord(o) &&
											typeof o.label === "string" &&
											o.label.trim() === renderedText &&
											typeof o.value === "string",
									);
									if (matchedByText && isPlainRecord(matchedByText) && typeof matchedByText.value === "string") {
										return matchedByText.value;
									}
									if (typeof mp.value === "string") {
										return mp.value;
									}
								}
								fiber = fiber.return;
							}
						}
					}
					if (attrs.value !== undefined) return attrs.value;
					return btnVal;
				},
				set(v: unknown) {
					const strVal = String(v);
					btnVal = strVal;
					attrs.value = strVal;
				},
			});
			el.click = () => {
				if (!el.disabled) {
					el.dispatchEvent({ type: "click", bubbles: true, cancelable: true });
				}
			};
		}

		if (tag.toUpperCase() === "SELECT") {
			el.multiple = false;
			Object.defineProperty(el, "options", {
				get() {
					return children.filter((c) => c.tagName === "OPTION");
				},
			});
			Object.defineProperty(el, "value", {
				get() {
					const opts = el.options ?? [];
					const selectedOpts = opts.filter((o) => Boolean(o.selected));
					if (selectedOpts.length > 0) {
						return selectedOpts[selectedOpts.length - 1]?.value ?? "";
					}
					if (attrs.value !== undefined) return attrs.value;
					if (el._value !== undefined) return el._value;
					return "";
				},
				set(v: unknown) {
					const strVal = String(v);
					el._value = strVal;
					attrs.value = strVal;
					const opts = el.options ?? [];
					for (const o of opts) {
						o.selected = o.value === strVal;
					}
				},
			});
		}

		if (tag.toUpperCase() === "OPTION") {
			Object.defineProperty(el, "value", {
				get() {
					return attrs.value !== undefined ? attrs.value : el.textContent;
				},
				set(v: unknown) {
					const strVal = String(v);
					attrs.value = strVal;
					if (el.parentNode && el.parentNode.tagName === "SELECT" && el.parentNode._value !== undefined) {
						el.selected = String(el.parentNode._value) === strVal;
					}
				},
			});
			Object.defineProperty(el, "selected", {
				get() {
					return Boolean(el._selected) || attrs.selected === "true" || attrs.selected === "";
				},
				set(v: unknown) {
					el._selected = Boolean(v);
					if (v) {
						attrs.selected = "true";
						if (el.parentNode && el.parentNode.tagName === "SELECT" && !el.parentNode.multiple) {
							for (const sibling of el.parentNode.children || []) {
								if (sibling !== el && sibling.tagName === "OPTION") {
									sibling._selected = false;
									delete sibling.dataset.selected;
									sibling.removeAttribute("selected");
								}
							}
						}
					} else {
						delete attrs.selected;
					}
				},
			});
		}

		if (tag.toUpperCase() === "INPUT" || tag.toUpperCase() === "TEXTAREA") {
			let inputVal = "";
			Object.defineProperty(el, "value", {
				get() {
					if (attrs.value !== undefined) return attrs.value;
					return inputVal;
				},
				set(v: unknown) {
					const strVal = String(v);
					inputVal = strVal;
					attrs.value = strVal;
				},
			});
		}

		return el;
	}

	const bodyEl = createMockElement("body");
	const htmlEl = createMockElement("html");
	htmlEl.appendChild(bodyEl);

	const doc: MockDocument = {
		nodeType: 9,
		createTextNode: (text: string): MockTextNode => {
			const tn: MockTextNode = {
				nodeType: 3,
				_val: String(text ?? ""),
				get textContent(): string {
					return this._val;
				},
				set textContent(v: string) {
					this._val = String(v ?? "");
				},
				get nodeValue(): string {
					return this._val;
				},
				set nodeValue(v: string) {
					this._val = String(v ?? "");
				},
				get data(): string {
					return this._val;
				},
				set data(v: string) {
					this._val = String(v ?? "");
				},
				style: createMockStyle(),
				parentNode: null,
				ownerDocument: null,
			};
			return tn;
		},
		createComment: (): MockCommentNode => ({
			nodeType: 8,
			parentNode: null,
			ownerDocument: null,
		}),
		addEventListener: () => {},
		removeEventListener: () => {},
		activeElement: null,
		createElement: createMockElement,
		createElementNS: (_ns: string, tag: string) => createMockElement(tag),
		documentElement: htmlEl,
		body: bodyEl,
		defaultView: null,
		querySelector: (selector: string) => findBySelector(bodyEl, selector),
	};
	docRef = doc;
	doc.documentElement.ownerDocument = doc;
	doc.body.ownerDocument = doc;

	const win: MockWindow = {
		document: doc,
		addEventListener: (type: string, fn: EventListener) => {
			winListeners[type] = winListeners[type] || [];
			winListeners[type].push(fn);
		},
		removeEventListener: (type: string, fn: EventListener) => {
			if (winListeners[type]) {
				winListeners[type] = winListeners[type].filter((l) => l !== fn);
			}
		},
		dispatchEvent: (ev: { type: string; [key: string]: unknown }) => {
			if (ev.type === "dente-toast" && isPlainRecord(ev.detail)) {
				toastEvents.push({
					text: typeof ev.detail.text === "string" ? ev.detail.text : "",
					type: typeof ev.detail.type === "string" ? ev.detail.type : "info",
					...(typeof ev.detail.duration === "number" ? { duration: ev.detail.duration } : {}),
				});
			}
			const list = winListeners[ev.type] || [];
			const event = buildNativeDomEvent(ev);
			for (const fn of list) {
				fn(event);
			}
			return true;
		},
		HTMLIFrameElement: FakeHTMLIFrameElement,
		HTMLElement: FakeHTMLElement,
		Element: FakeElement,
		Node: FakeNode,
		innerWidth: 1200,
		innerHeight: 900,
		scrollX: 0,
		scrollY: 0,
		setTimeout: (fn: (...args: unknown[]) => void, ms?: number) => {
			const handle = globalThis.setTimeout(fn, ms);
			if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") {
				handle.unref();
			}
			return handle;
		},
		clearTimeout: (id: ReturnType<typeof globalThis.setTimeout> | number | undefined) => {
			globalThis.clearTimeout(id);
		},
		requestAnimationFrame: (cb: (time: number) => void) => {
			const handle = globalThis.setTimeout(() => cb(Date.now()), 0);
			if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") {
				handle.unref();
			}
			return Number(handle);
		},
		cancelAnimationFrame: (id: number) => {
			globalThis.clearTimeout(id);
		},
		getComputedStyle: () => ({ getPropertyValue: () => "" }),
		matchMedia: (query: string) => ({
			matches: false,
			media: query,
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false,
		}),
	};
	doc.defaultView = win;

	const clipboardObj = {
		writeText: async (text: string) => {
			clipboardText = text;
		},
		readText: async () => clipboardText,
	};
	try {
		Object.defineProperty(globalThis, "navigator", {
			value: { clipboard: clipboardObj },
			configurable: true,
			writable: true,
		});
	} catch {
		if (typeof globalThis.navigator !== "undefined") {
			Reflect.set(globalThis.navigator, "clipboard", clipboardObj);
		}
	}
	Reflect.set(win, "navigator", globalThis.navigator);

	// In-memory localStorage mock
	const storage: Record<string, string> = {};
	const localStorageMock = {
		getItem: (k: string) => (k in storage ? storage[k] ?? null : null),
		setItem: (k: string, v: string) => {
			storage[k] = String(v);
		},
		removeItem: (k: string) => {
			delete storage[k];
		},
		clear: () => {
			for (const k of Object.keys(storage)) delete storage[k];
		},
	};

	const fetchCalls: unknown[][] = [];
	const fetchMock: typeof fetch & { calls: unknown[][]; mock: { calls: unknown[][] } } = Object.assign(
		async (...args: unknown[]): Promise<Response> => {
			fetchCalls.push(args);
			return new Response(JSON.stringify({ ok: true, shifts: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		},
		{
			preconnect: () => {},
			calls: fetchCalls,
			mock: { calls: fetchCalls },
		},
	);

	Reflect.set(globalThis, "document", doc);
	Reflect.set(globalThis, "window", win);
	Reflect.set(globalThis, "HTMLIFrameElement", FakeHTMLIFrameElement);
	Reflect.set(globalThis, "HTMLElement", FakeHTMLElement);
	Reflect.set(globalThis, "Element", FakeElement);
	Reflect.set(globalThis, "Node", FakeNode);
	Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
	Reflect.set(globalThis, "localStorage", localStorageMock);
	Reflect.set(globalThis, "fetch", fetchMock);
	Reflect.set(win, "localStorage", localStorageMock);

	return {
		doc: globalThis.document,
		win: globalThis.window,
		mockDoc: doc,
		mockWin: win,
		localStorage: localStorageMock,
		getClipboardText: () => clipboardText,
		clearClipboard: () => {
			clipboardText = "";
		},
		getToastEvents: () => toastEvents,
		clearToastEvents: () => {
			toastEvents.length = 0;
		},
	};
}

export function getPortalSiblings(node: MockDomNode): MockDomNode[] {
	const body = node.ownerDocument?.body;
	if (!body || node === body || (node.parentNode !== null && node.parentNode !== body)) return [];
	return body.children.filter((child) => {
		if (child === node || child.nodeType !== 1 || typeof child.getAttribute !== "function") return false;
		const role = child.getAttribute("role");
		const cls = child.className || "";
		return (
			role === "presentation" ||
			role === "dialog" ||
			role === "listbox" ||
			/dente-(modal|drawer|popover)/.test(cls)
		);
	});
}

function findNodeByTestIdDirect(node: MockDomNode, testId: string): MockDomNode | null {
	if (typeof node.getAttribute === "function") {
		const attr = node.getAttribute("data-testid");
		const legacy = node.getAttribute("data-legacy-testid");
		if (
			attr === testId ||
			(attr && attr.split(/\s+/).includes(testId)) ||
			legacy === testId ||
			(legacy && legacy.split(/\s+/).includes(testId))
		) {
			return node;
		}
	}
	if (Array.isArray(node.children)) {
		for (const child of node.children) {
			const res = findNodeByTestIdDirect(child, testId);
			if (res) return res;
		}
	}
	return null;
}

export function findNodeByTestId(
	node: MockDomSearchTarget,
	testId: string,
): MockDomNode | null {
	if (!isMockDomNode(node)) return null;
	const direct = findNodeByTestIdDirect(node, testId);
	if (direct) return direct;
	for (const portal of getPortalSiblings(node)) {
		const res = findNodeByTestIdDirect(portal, testId);
		if (res) return res;
	}
	return null;
}

function findAllNodesByTagDirect(node: MockDomNode, upper: string, res: MockDomNode[]) {
	if (node.tagName === upper) res.push(node);
	if (Array.isArray(node.children)) {
		for (const child of node.children) {
			findAllNodesByTagDirect(child, upper, res);
		}
	}
}

export function findAllNodesByTag(node: MockDomSearchTarget, tag: string): MockDomNode[] {
	const res: MockDomNode[] = [];
	if (!isMockDomNode(node)) return res;
	const upper = tag.toUpperCase();
	findAllNodesByTagDirect(node, upper, res);
	for (const portal of getPortalSiblings(node)) {
		findAllNodesByTagDirect(portal, upper, res);
	}
	return res;
}

function collectAllTextDirect(node: MockDomNode): string {
	let text = node.textContent || "";
	if (Array.isArray(node.children)) {
		for (const child of node.children) {
			text += " " + collectAllTextDirect(child);
		}
	}
	return text;
}

export function collectAllText(node: MockDomSearchTarget): string {
	if (!isMockDomNode(node)) return "";
	let text = collectAllTextDirect(node);
	for (const portal of getPortalSiblings(node)) {
		text += " " + collectAllTextDirect(portal);
	}
	return text;
}

function findNodeByTextDirect(node: MockDomNode, text: string): MockDomNode | null {
	if (node.textContent && node.textContent.includes(text)) {
		for (const child of node.children || []) {
			const sub = findNodeByTextDirect(child, text);
			if (sub) return sub;
		}
		return node;
	}
	return null;
}

export function findNodeByText(
	node: MockDomSearchTarget,
	text: string,
): MockDomNode | null {
	if (!isMockDomNode(node)) return null;
	const direct = findNodeByTextDirect(node, text);
	if (direct) return direct;
	for (const portal of getPortalSiblings(node)) {
		const sub = findNodeByTextDirect(portal, text);
		if (sub) return sub;
	}
	return null;
}

export async function clickNode(node: MockDomSearchTarget) {
	if (!isMockDomNode(node)) return;
	const isSubmit =
		node.tagName === "BUTTON" &&
		(node.getAttribute("type") === "submit" || node.type === "submit");

	await act(async () => {
		let curr: MockDomNode | null = node;
		while (curr) {
			const reactPropKey = Object.keys(curr).find((k) =>
				k.startsWith("__reactProps$"),
			);
			if (reactPropKey) {
				const props = Reflect.get(curr, reactPropKey);
				if (isPlainRecord(props) && typeof props.onClick === "function") {
					await props.onClick({
						type: "click",
						preventDefault: () => {},
						stopPropagation: () => {},
						target: node,
						currentTarget: curr,
					});
					return;
				}
			}
			curr = curr.parentNode;
		}
		node.dispatchEvent({ type: "click" });
	});

	if (isSubmit) {
		let form: MockDomNode | null = node;
		while (form && form.tagName !== "FORM") {
			form = form.parentNode;
		}
		if (form) {
			await act(async () => {
				const reactPropKey = Object.keys(form).find((k) =>
					k.startsWith("__reactProps$"),
				);
				if (reactPropKey) {
					const props = Reflect.get(form, reactPropKey);
					if (isPlainRecord(props) && typeof props.onSubmit === "function") {
						await props.onSubmit({
							type: "submit",
							preventDefault: () => {},
							stopPropagation: () => {},
						});
						return;
					}
				}
				form.dispatchEvent({ type: "submit" });
			});
		}
	}
}

export async function changeNode(node: MockDomSearchTarget, value: string) {
	if (!isMockDomNode(node)) return;
	if (node.getAttribute("aria-haspopup") === "listbox") {
		if (node.disabled) return;
		const fiberKey = Object.keys(node).find((k) => k.startsWith("__reactFiber$"));
		let selectOnChange: ((val: string) => void) | null = null;
		let optionIndex = -1;
		if (fiberKey) {
			let fiber: unknown = Reflect.get(node, fiberKey);
			for (let depth = 0; depth < 8 && isPlainRecord(fiber); depth++) {
				const mp = fiber.memoizedProps;
				if (isPlainRecord(mp) && Array.isArray(mp.options) && typeof mp.onChange === "function") {
					const onChangeFn = mp.onChange;
					selectOnChange = (val: string) => {
						Reflect.apply(onChangeFn, undefined, [val]);
					};
					optionIndex = mp.options.findIndex(
						(o) => isPlainRecord(o) && typeof o.value === "string" && o.value === value,
					);
					break;
				}
				fiber = fiber.return;
			}
		}
		await clickNode(node);
		const body = node.ownerDocument?.body;
		const listbox = body ? body.querySelector('[role="listbox"]') : null;
		if (listbox) {
			const optionButtons = findAllNodesByTag(listbox, "BUTTON").filter(
				(b) => b.getAttribute("role") === "option",
			);
			const targetBtn =
				(optionIndex >= 0 ? optionButtons[optionIndex] : undefined) ??
				optionButtons.find((b) => (b.textContent || "").trim() === value);
			if (targetBtn) {
				await clickNode(targetBtn);
				node.value = value;
				return;
			}
		}
		if (selectOnChange) {
			await act(async () => {
				selectOnChange(value);
			});
			node.value = value;
			return;
		}
	}
	node.value = value;
	await act(async () => {
		let curr: MockDomNode | null = node;
		while (curr) {
			const reactPropKey = Object.keys(curr).find((k) => k.startsWith("__reactProps$"));
			if (reactPropKey) {
				const props = Reflect.get(curr, reactPropKey);
				if (isPlainRecord(props) && typeof props.onChange === "function") {
					await props.onChange({
						type: "change",
						target: { value },
						currentTarget: { value },
						preventDefault: () => {},
						stopPropagation: () => {},
					});
					return;
				}
			}
			curr = curr.parentNode;
		}
		node.dispatchEvent({ type: "change", target: { value } });
	});
}
