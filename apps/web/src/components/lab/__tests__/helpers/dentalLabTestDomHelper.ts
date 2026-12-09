import { act } from "react";
import {
	type MockFn,
	createMockFn,
	type MockDomNode,
} from "./dentalLabTestDomTypes";

export { type MockFn, createMockFn, type MockDomNode };

export interface MockDocument {
	nodeType: number;
	createElement: (tag?: string) => MockDomNode;
	createElementNS: (_ns: string, tag: string) => MockDomNode;
	createTextNode: (text: string) => unknown;
	createComment: () => unknown;
	addEventListener: (type: string, fn: EventListener) => void;
	removeEventListener: (type: string, fn: EventListener) => void;
	documentElement: MockDomNode;
	body: MockDomNode;
	activeElement: unknown;
	defaultView?: unknown;
}

export type MockDomConstructor = new (...args: unknown[]) => unknown;

export interface MockWindow {
	document: MockDocument;
	location: { origin: string; href: string; search: string; hash: string };
	addEventListener: (type: string, fn: EventListener) => void;
	removeEventListener: (type: string, fn: EventListener) => void;
	navigator: { clipboard: { writeText: MockFn<[string], Promise<void>> } };
	print: MockFn;
	HTMLIFrameElement: MockDomConstructor;
	HTMLElement: MockDomConstructor;
	Element: MockDomConstructor;
	Node: MockDomConstructor;
}

export function setupMockDom(defaultUrl = "http://localhost:5173/#/lab-orders") {
	let doc: MockDocument;
	function createMockElement(tag = "div"): MockDomNode {
		const children: MockDomNode[] = [];
		const listeners: Record<string, EventListener[]> = {};
		const attrs: Record<string, string> = {};
		const classes = new Set<string>();
		const el: MockDomNode = {
			nodeType: 1, tagName: tag.toUpperCase(), nodeName: tag.toUpperCase(),
			style: {}, dataset: {}, children, childNodes: children, attributes: [],
			classList: {
				contains: (cls: string) => classes.has(cls),
				add: (...cls: string[]) => { for (const c of cls) classes.add(c); },
				remove: (...cls: string[]) => { for (const c of cls) classes.delete(c); },
				toggle: (cls: string, force?: boolean) => {
					const next = force !== undefined ? force : !classes.has(cls);
					if (next) classes.add(cls); else classes.delete(cls);
					return next;
				},
			},
			ownerDocument: doc, parentNode: null, textContent: "", multiple: false, selectedIndex: 0, value: "",
			get options() { return children.filter((c) => c.tagName === "OPTION"); },
			appendChild: (child: MockDomNode) => { children.push(child); child.parentNode = el; return child; },
			insertBefore: (child: MockDomNode, before: MockDomNode | null) => {
				const idx = before ? children.indexOf(before) : -1;
				if (idx >= 0) children.splice(idx, 0, child); else children.push(child);
				child.parentNode = el; return child;
			},
			removeChild: (child: MockDomNode) => {
				const idx = children.indexOf(child);
				if (idx >= 0) children.splice(idx, 1);
				child.parentNode = null; return child;
			},
			addEventListener: (type: string, fn: EventListener) => { listeners[type] = listeners[type] || []; listeners[type].push(fn); },
			removeEventListener: (type: string, fn: EventListener) => { if (listeners[type]) listeners[type] = listeners[type].filter((l) => l !== fn); },
			setAttribute: (name: string, value: string) => { attrs[name] = value; if (name.startsWith("data-")) el.dataset[name.slice(5)] = value; },
			getAttribute: (name: string) => attrs[name] || null,
			removeAttribute: (name: string) => { delete attrs[name]; },
			dispatchEvent: (ev: { type: string }) => { for (const fn of listeners[ev.type] || []) fn(ev as unknown as Event); return true; },
			focus: () => {}, blur: () => {},
			getBoundingClientRect: () => ({ top: 0, left: 0, right: 1280, bottom: 900, width: 1280, height: 900 }),
		};
		return el;
	}

	let lastCopiedText = "";
	const clipboardWriteMock = createMockFn(async (text: string) => { lastCopiedText = text; return Promise.resolve(); });
	const printMock = createMockFn();
	doc = {
		nodeType: 9, createElement: createMockElement, createElementNS: (_ns: string, tag: string) => createMockElement(tag),
		createTextNode: (text: string) => ({ nodeType: 3, textContent: text, style: {}, parentNode: null, ownerDocument: doc }),
		createComment: () => ({ nodeType: 8, parentNode: null, ownerDocument: doc }),
		addEventListener: () => {}, removeEventListener: () => {},
		documentElement: createMockElement("html"), body: createMockElement("body"), activeElement: null,
	};
	doc.documentElement.ownerDocument = doc;
	doc.body.ownerDocument = doc;
	const win: MockWindow = {
		document: doc, location: { origin: "http://localhost:5173", href: defaultUrl, search: "", hash: defaultUrl.includes("#") ? defaultUrl.slice(defaultUrl.indexOf("#")) : "" },
		addEventListener: () => {}, removeEventListener: () => {},
		navigator: { clipboard: { writeText: clipboardWriteMock } }, print: printMock,
		HTMLIFrameElement: class {}, HTMLElement: class {}, Element: class {}, Node: class {},
	};
	doc.defaultView = win;
	const g = globalThis as Record<string, unknown>;
	g.document = doc; g.window = win; g.print = printMock;
	if (g.navigator && typeof g.navigator === "object") Object.defineProperty(g.navigator, "clipboard", { value: win.navigator.clipboard, configurable: true, writable: true });
	else g.navigator = win.navigator;
	g.HTMLIFrameElement = win.HTMLIFrameElement; g.HTMLElement = win.HTMLElement; g.Element = win.Element; g.Node = win.Node;
	g.IS_REACT_ACT_ENVIRONMENT = true;
	return { doc, win, printMock, clipboardWriteMock, getClipboardText: () => lastCopiedText };
}

export function findNodeByTestId(node: MockDomNode | null, testId: string): MockDomNode | null {
	if (!node) return null;
	if (node.getAttribute?.("data-testid") === testId) return node;
	for (const child of node.children || []) {
		const res = findNodeByTestId(child, testId);
		if (res) return res;
	}
	return null;
}

export function findAllNodesByCondition(
	node: MockDomNode | null,
	predicate: (n: MockDomNode) => boolean,
): MockDomNode[] {
	if (!node) return [];
	const results: MockDomNode[] = [];
	if (predicate(node)) results.push(node);
	for (const child of node.children || []) {
		results.push(...findAllNodesByCondition(child, predicate));
	}
	return results;
}

export async function clickNode(node: MockDomNode) {
	await act(async () => {
		let curr: MockDomNode | null = node;
		while (curr) {
			const reactPropKey = Object.keys(curr).find((k) => k.startsWith("__reactProps$"));
			if (reactPropKey) {
				const props = (curr as Record<string, unknown>)[reactPropKey];
				if (props && typeof props === "object" && "onClick" in props && typeof (props as { onClick?: unknown }).onClick === "function") {
					(props as { onClick: (e: unknown) => void }).onClick({ type: "click", preventDefault: () => {}, stopPropagation: () => {} });
					return;
				}
			}
			curr = curr.parentNode;
		}
		node.dispatchEvent({ type: "click" });
	});
}
