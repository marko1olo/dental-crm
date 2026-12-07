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

	function findBySelector(rootNode: MockDomNode, selector: string): MockDomNode | null {
		const testIdMatch = selector.match(/\[data-testid="([^"]+)"\]/);
		if (testIdMatch && testIdMatch[1]) {
			return findNodeByTestId(rootNode, testIdMatch[1]);
		}
		for (const child of rootNode.children) {
			const found = findBySelector(child, selector);
			if (found) return found;
		}
		return null;
	}

	function collectBySelector(rootNode: MockDomNode, selector: string, acc: MockDomNode[]) {
		const testIdMatch = selector.match(/\[data-testid="([^"]+)"\]/);
		if (testIdMatch && testIdMatch[1]) {
			if (rootNode.getAttribute("data-testid") === testIdMatch[1]) {
				acc.push(rootNode);
			}
		}
		for (const child of rootNode.children) {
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

export function findNodeByTestId(
	node: MockDomSearchTarget,
	testId: string,
): MockDomNode | null {
	if (!isMockDomNode(node)) return null;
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
			const res = findNodeByTestId(child, testId);
			if (res) return res;
		}
	}
	return null;
}

export function findAllNodesByTag(node: MockDomSearchTarget, tag: string): MockDomNode[] {
	const res: MockDomNode[] = [];
	if (!isMockDomNode(node)) return res;
	const upper = tag.toUpperCase();
	if (node.tagName === upper) res.push(node);
	if (Array.isArray(node.children)) {
		for (const child of node.children) {
			res.push(...findAllNodesByTag(child, tag));
		}
	}
	return res;
}

export function collectAllText(node: MockDomSearchTarget): string {
	if (!isMockDomNode(node)) return "";
	let text = node.textContent || "";
	if (Array.isArray(node.children)) {
		for (const child of node.children) {
			text += " " + collectAllText(child);
		}
	}
	return text;
}

export function findNodeByText(
	node: MockDomSearchTarget,
	text: string,
): MockDomNode | null {
	if (!isMockDomNode(node)) return null;
	if (node.textContent && node.textContent.includes(text)) {
		for (const child of node.children || []) {
			const sub = findNodeByText(child, text);
			if (sub) return sub;
		}
		return node;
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
