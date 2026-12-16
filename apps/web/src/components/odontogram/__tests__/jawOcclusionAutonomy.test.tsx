/**
 * jawOcclusionAutonomy.test.tsx
 *
 * DENTE Dental CRM — Mandates 8e, 8i, 8k, 8n Verification:
 * 1. Mandate 8e (Doctor Autonomy): Zero dead/disabled buttons in JawOcclusionModal & CopilotVoiceStenographer.
 * 2. Mandate 8k (CRM != Reality Simulator / Friction-Killer): 1-click physiological norm by default (ju_norm, jl_norm, c_orthognathic).
 * 3. Mandate 8i (Outpatient Bounded Context): Form 043/u SOAP presets without hospital/inpatient bloat.
 * 4. Mandate 8n (Solo Doctor Sovereignty): Instant action without mandatory pre-requisites.
 */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
	JawOcclusionModal,
	UPPER_JAW_PRESETS,
	LOWER_JAW_PRESETS,
	OCCLUSION_PRESETS,
} from "../JawOcclusionModal";
import { CopilotVoiceStenographer } from "../../copilot/CopilotVoiceStenographer";
import { onClinicEvent } from "../../../lib/clinicEventBus";

interface MockDomEvent {
	type: string;
	[key: string]: unknown;
}

type MockEventListener = (ev: MockDomEvent) => void;

interface MockDomNode {
	nodeType: number;
	tagName: string;
	nodeName: string;
	style: Record<string, string>;
	dataset: Record<string, string>;
	children: MockDomNode[];
	childNodes: MockDomNode[];
	attributes: { name: string; value: string }[];
	ownerDocument: unknown;
	parentNode: MockDomNode | null;
	textContent: string;
	_textContent?: string;
	getContext?: () => Record<string, unknown>;
	disabled?: boolean;
	value?: string;
	className?: string;
	appendChild: (child: MockDomNode) => MockDomNode;
	insertBefore: (child: MockDomNode, before: MockDomNode | null) => MockDomNode;
	removeChild: (child: MockDomNode) => MockDomNode;
	addEventListener: (type: string, fn: MockEventListener) => void;
	removeEventListener: (type: string, fn: MockEventListener) => void;
	setAttribute: (name: string, value: string) => void;
	getAttribute: (name: string) => string | null;
	hasAttribute: (name: string) => boolean;
	removeAttribute: (name: string) => void;
	dispatchEvent: (ev: MockDomEvent) => boolean;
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
	contains: (other: MockDomNode) => boolean;
	[key: string]: unknown;
}

interface MockDocument {
	nodeType: number;
	createTextNode: (text: string) => MockDomNode;
	createComment: () => { nodeType: number; parentNode: null; ownerDocument: null };
	addEventListener: () => void;
	removeEventListener: () => void;
	querySelector?: () => null;
	querySelectorAll?: () => MockDomNode[];
	activeElement: MockDomNode | null;
	createElement: (tagName?: string) => MockDomNode;
	createElementNS: (_ns: string, tag: string) => MockDomNode;
	documentElement: MockDomNode;
	body: MockDomNode;
	defaultView?: unknown;
}

let mockDom: ReturnType<typeof setupMockDom>;

function createMockRoot(container: MockDomNode): Root {
	return Reflect.apply(createRoot, undefined, [container]);
}

function setupMockDom() {
	const winListeners: Record<string, MockEventListener[]> = {};
	class FakeHTMLIFrameElement {}
	class FakeHTMLElement {}
	class FakeElement {}
	class FakeNode {}
	class FakeHTMLCanvasElement extends FakeHTMLElement {}

	const stubNode = (): MockDomNode => ({
		nodeType: 1,
		tagName: "DIV",
		nodeName: "DIV",
		style: {},
		dataset: {},
		children: [],
		childNodes: [],
		attributes: [],
		ownerDocument: null,
		parentNode: null,
		textContent: "",
		appendChild: (c) => c,
		insertBefore: (c) => c,
		removeChild: (c) => c,
		addEventListener: () => {},
		removeEventListener: () => {},
		setAttribute: () => {},
		getAttribute: () => null,
		hasAttribute: () => false,
		removeAttribute: () => {},
		dispatchEvent: () => true,
		getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
		focus: () => {},
		blur: () => {},
		contains: () => false,
	});

	const doc: MockDocument = {
		nodeType: 9,
		createTextNode: (text: string) => {
			const textNode: MockDomNode = {
				nodeType: 3,
				tagName: "#text",
				nodeName: "#text",
				style: {},
				dataset: {},
				children: [],
				childNodes: [],
				attributes: [],
				ownerDocument: doc,
				parentNode: null,
				textContent: text,
				disabled: false,
				value: "",
				className: "",
				appendChild: (c) => c,
				insertBefore: (c) => c,
				removeChild: (c) => c,
				addEventListener: () => {},
				removeEventListener: () => {},
				setAttribute: () => {},
				getAttribute: () => null,
				hasAttribute: () => false,
				removeAttribute: () => {},
				dispatchEvent: () => true,
				getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
				focus: () => {},
				blur: () => {},
				contains: () => false,
			};
			return textNode;
		},
		createComment: () => ({ nodeType: 8, parentNode: null, ownerDocument: null }),
		addEventListener: () => {},
		removeEventListener: () => {},
		querySelector: () => null,
		querySelectorAll: () => [],
		activeElement: null,
		createElement: stubNode,
		createElementNS: (_ns: string, _tag: string) => stubNode(),
		documentElement: stubNode(),
		body: stubNode(),
	};

	function createMockElement(tagName = "div"): MockDomNode {
		const children: MockDomNode[] = [];
		const listeners: Record<string, MockEventListener[]> = {};
		const attrs: Record<string, string> = {};

		const el: MockDomNode = {
			nodeType: 1,
			tagName: tagName.toUpperCase(),
			nodeName: tagName.toUpperCase(),
			style: {},
			dataset: {},
			children,
			childNodes: children,
			attributes: [],
			ownerDocument: doc,
			parentNode: null,
			textContent: "",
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
			addEventListener: (type: string, fn: MockEventListener) => {
				listeners[type] = listeners[type] || [];
				listeners[type].push(fn);
			},
			removeEventListener: (type: string, fn: MockEventListener) => {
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
			getAttribute: (name: string) => attrs[name] || null,
			hasAttribute: (name: string) => name in attrs,
			removeAttribute: (name: string) => {
				delete attrs[name];
				if (name === "disabled") {
					el.disabled = false;
				}
			},
			dispatchEvent: (ev: MockDomEvent) => {
				const list = listeners[ev.type] || [];
				for (const fn of list) {
					fn(ev);
				}
				return true;
			},
			getBoundingClientRect: () => ({
				top: 0,
				left: 0,
				right: 800,
				bottom: 600,
				width: 800,
				height: 600,
			}),
			focus: () => {},
			blur: () => {},
			contains: (other: MockDomNode) => {
				let cur: MockDomNode | null = other;
				while (cur) {
					if (cur === el) return true;
					cur = cur.parentNode;
				}
				return false;
			},
			// ResponsiveModalSurface (SSOT-модалка) опрашивает дерево при фокусе —
			// мок обязан отвечать пусто, а не падать на отсутствующих методах.
			querySelector: () => null,
			querySelectorAll: () => [],
			closest: () => null,
		};

		Object.defineProperty(el, "textContent", {
			get() {
				if (children.length === 0) return el._textContent || "";
				return children.map((c) => c.textContent || "").join("");
			},
			set(v: string) {
				el._textContent = v;
			},
		});

		if (tagName.toUpperCase() === "CANVAS") {
			el.getContext = () => ({
				fillRect: () => {},
				clearRect: () => {},
				beginPath: () => {},
				moveTo: () => {},
				lineTo: () => {},
				stroke: () => {},
				fill: () => {},
				arc: () => {},
				closePath: () => {},
				save: () => {},
				restore: () => {},
				scale: () => {},
				translate: () => {},
				setTransform: () => {},
				resetTransform: () => {},
				createLinearGradient: () => ({ addColorStop: () => {} }),
			});
		}

		return el;
	}

	doc.createElement = createMockElement;
	doc.createElementNS = (_ns: string, tag: string) => createMockElement(tag);
	doc.documentElement = createMockElement("html");
	doc.body = createMockElement("body");

	const getComputedStyleMock = () => ({
		getPropertyValue: () => "",
	});

	let nextRafId = 0;
	const rafTimers = new Map<number, ReturnType<typeof setTimeout>>();
	const rafMock = (cb: FrameRequestCallback): number => {
		const id = ++nextRafId;
		rafTimers.set(id, setTimeout(() => cb(Date.now()), 0));
		return id;
	};
	const cafMock = (id: number) => {
		const timer = rafTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			rafTimers.delete(id);
		}
	};

	const win = {
		document: doc,
		addEventListener: (type: string, fn: MockEventListener) => {
			winListeners[type] = winListeners[type] || [];
			winListeners[type].push(fn);
		},
		removeEventListener: (type: string, fn: MockEventListener) => {
			if (winListeners[type]) {
				winListeners[type] = winListeners[type].filter((l) => l !== fn);
			}
		},
		dispatchEvent: (ev: MockDomEvent) => {
			const list = winListeners[ev.type] || [];
			for (const fn of list) {
				fn(ev);
			}
			return true;
		},
		CustomEvent: class {
			type: string;
			detail: unknown;
			constructor(type: string, init?: { detail?: unknown }) {
				this.type = type;
				this.detail = init?.detail;
			}
		},
		HTMLIFrameElement: FakeHTMLIFrameElement,
		HTMLElement: FakeHTMLElement,
		Element: FakeElement,
		Node: FakeNode,
		HTMLCanvasElement: FakeHTMLCanvasElement,
		innerWidth: 1200,
		getComputedStyle: getComputedStyleMock,
		requestAnimationFrame: rafMock,
		cancelAnimationFrame: cafMock,
		setTimeout: (cb: () => void, ms?: number) => globalThis.setTimeout(cb, ms),
		clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
		setInterval: (cb: () => void, ms?: number) => globalThis.setInterval(cb, ms),
		clearInterval: (id: ReturnType<typeof setInterval>) =>
			globalThis.clearInterval(id),
	};
	doc.defaultView = win;

	Reflect.set(globalThis, "document", doc);
	Reflect.set(globalThis, "window", win);
	Reflect.set(globalThis, "CustomEvent", win.CustomEvent);
	Reflect.set(globalThis, "HTMLIFrameElement", FakeHTMLIFrameElement);
	Reflect.set(globalThis, "HTMLElement", FakeHTMLElement);
	Reflect.set(globalThis, "Element", FakeElement);
	Reflect.set(globalThis, "Node", FakeNode);
	Reflect.set(globalThis, "HTMLCanvasElement", FakeHTMLCanvasElement);
	Reflect.set(globalThis, "getComputedStyle", getComputedStyleMock);
	Reflect.set(globalThis, "requestAnimationFrame", rafMock);
	Reflect.set(globalThis, "cancelAnimationFrame", cafMock);
	Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

	return { body: doc.body, winListeners, win, doc };
}

function findNodeByTestId(
	node: MockDomNode | null,
	testId: string,
): MockDomNode | null {
	if (!node) return null;
	if (node.getAttribute?.("data-testid") === testId || node.dataset?.testid === testId) return node;
	if (node.children) {
		for (const child of node.children) {
			const res = findNodeByTestId(child, testId);
			if (res) return res;
		}
	}
	return null;
}

function findAllNodesByTag(node: MockDomNode | null, tag: string): MockDomNode[] {
	if (!node) return [];
	const results: MockDomNode[] = [];
	if (node.tagName === tag.toUpperCase()) {
		results.push(node);
	}
	if (node.children) {
		for (const child of node.children) {
			results.push(...findAllNodesByTag(child, tag));
		}
	}
	return results;
}

async function clickNode(node: MockDomNode | null) {
	if (!node) return;
	await act(async () => {
		let curr: MockDomNode | null = node;
		while (curr) {
			const reactPropKey = Object.keys(curr).find((k) =>
				k.startsWith("__reactProps$"),
			);
			if (reactPropKey) {
				const props: unknown = Reflect.get(curr, reactPropKey);
				if (typeof props === "object" && props !== null) {
					const onClick: unknown = Reflect.get(props, "onClick");
					if (typeof onClick === "function") {
						await Reflect.apply(onClick, undefined, [{
							type: "click",
							preventDefault: () => {},
							stopPropagation: () => {},
						}]);
						return;
					}
				}
			}
			curr = curr.parentNode;
		}
		node.dispatchEvent({ type: "click" });
	});
}

describe("JawOcclusionModal & CopilotVoiceStenographer — Mandate 8e Doctor Autonomy Suite", () => {
	beforeEach(() => {
		mockDom = setupMockDom();
	});

	describe("JawOcclusionModal — Mandates 8e, 8k, 8n", () => {
		it("renders with 0 disabled buttons and displays 'Физиологическая норма' when no preset is selected", async () => {
			const container = mockDom.doc.createElement("div");
			mockDom.body.appendChild(container);

			let root: Root | null = null;
			await act(async () => {
				root = createMockRoot(container);
				root.render(
					<JawOcclusionModal
						isOpen={true}
						onClose={() => {}}
						initialTarget="JU"
					/>,
				);
			});

			const applyBtn = findNodeByTestId(mockDom.body, "jaw-modal-apply-btn");
			assert.ok(applyBtn, "Кнопка внесения/нормы в футере обязана присутствовать");
			assert.equal(applyBtn.disabled, false, "МАНДАТ 8e: Кнопка НЕ должна быть заблокирована (disabled=false)");
			assert.match(
				applyBtn.textContent || "",
				/Физиологическая норма/,
				"Текст кнопки по умолчанию должен предлагать физиологическую норму",
			);

			const normBtn = findNodeByTestId(mockDom.body, "jaw-1click-norm-btn");
			assert.ok(normBtn, "Верхняя кнопка нормы обязана присутствовать");
			assert.equal(normBtn.disabled, false, "Кнопка нормы не должна быть заблокирована");

			await act(async () => {
				root?.unmount();
			});
		});

		it("clicking apply button without selection automatically applies 'ju_norm' for Upper Jaw (JU)", async () => {
			const container = mockDom.doc.createElement("div");
			mockDom.body.appendChild(container);

			let appliedFinding: unknown = null;
			let root: Root | null = null;
			await act(async () => {
				root = createMockRoot(container);
				root.render(
					<JawOcclusionModal
						isOpen={true}
						onClose={() => {}}
						initialTarget="JU"
						onApply={(finding) => {
							appliedFinding = finding;
						}}
					/>,
				);
			});

			const applyBtn = findNodeByTestId(mockDom.body, "jaw-modal-apply-btn");
			assert.ok(applyBtn, "Кнопка jaw-modal-apply-btn найдена");

			await clickNode(applyBtn);

			assert.ok(appliedFinding && typeof appliedFinding === "object", "onApply должен быть вызван без предварительного выбора пресета");
			assert.equal(Reflect.get(appliedFinding, "code"), "JU");
			assert.equal(Reflect.get(appliedFinding, "nameRu"), "Верхняя челюсть");
			assert.match(String(Reflect.get(appliedFinding, "titleRu")), /Физиологическая норма/);
			assert.match(String(Reflect.get(appliedFinding, "soapText")), /Верхняя челюсть.*альвеолярный отросток/);

			await act(async () => {
				root?.unmount();
			});
		});

		it("clicking apply button without selection automatically applies 'jl_norm' for Lower Jaw (JL)", async () => {
			const container = mockDom.doc.createElement("div");
			mockDom.body.appendChild(container);

			let appliedFinding: unknown = null;
			let root: Root | null = null;
			await act(async () => {
				root = createMockRoot(container);
				root.render(
					<JawOcclusionModal
						isOpen={true}
						onClose={() => {}}
						initialTarget="JL"
						onApply={(finding) => {
							appliedFinding = finding;
						}}
					/>,
				);
			});

			const applyBtn = findNodeByTestId(mockDom.body, "jaw-modal-apply-btn");
			assert.ok(applyBtn);

			await clickNode(applyBtn);

			assert.ok(appliedFinding && typeof appliedFinding === "object");
			assert.equal(Reflect.get(appliedFinding, "code"), "JL");
			assert.equal(Reflect.get(appliedFinding, "nameRu"), "Нижняя челюсть");
			assert.match(String(Reflect.get(appliedFinding, "titleRu")), /Физиологическая норма/);
			assert.match(String(Reflect.get(appliedFinding, "soapText")), /Нижняя челюсть.*альвеолярная часть/);

			await act(async () => {
				root?.unmount();
			});
		});

		it("clicking apply button without selection automatically applies 'c_orthognathic' for Occlusion (C)", async () => {
			const container = mockDom.doc.createElement("div");
			mockDom.body.appendChild(container);

			let appliedFinding: unknown = null;
			let root: Root | null = null;
			await act(async () => {
				root = createMockRoot(container);
				root.render(
					<JawOcclusionModal
						isOpen={true}
						onClose={() => {}}
						initialTarget="C"
						onApply={(finding) => {
							appliedFinding = finding;
						}}
					/>,
				);
			});

			const applyBtn = findNodeByTestId(mockDom.body, "jaw-modal-apply-btn");
			assert.ok(applyBtn);

			await clickNode(applyBtn);

			assert.ok(appliedFinding && typeof appliedFinding === "object");
			assert.equal(Reflect.get(appliedFinding, "code"), "C");
			assert.equal(Reflect.get(appliedFinding, "nameRu"), "Прикус");
			assert.match(String(Reflect.get(appliedFinding, "titleRu")), /Ортогнатический/);
			assert.match(String(Reflect.get(appliedFinding, "soapText")), /Прикус.*ортогнатический/);

			await act(async () => {
				root?.unmount();
			});
		});

		it("dispatches 'soap:apply-protocol' event with clinical protocol text upon applying norm", async () => {
			const container = mockDom.doc.createElement("div");
			mockDom.body.appendChild(container);

			let dispatchedEvent: unknown = null;
			const unsub = onClinicEvent("soap:apply-protocol", (detail) => {
				dispatchedEvent = detail;
			});

			let root: Root | null = null;
			try {
				await act(async () => {
					root = createMockRoot(container);
					root.render(
						<JawOcclusionModal
							isOpen={true}
							onClose={() => {}}
							initialTarget="JU"
						/>,
					);
				});

				const normBtn = findNodeByTestId(mockDom.body, "jaw-1click-norm-btn");
				assert.ok(normBtn);

				await clickNode(normBtn);

				assert.ok(dispatchedEvent && typeof dispatchedEvent === "object", "Событие soap:apply-protocol должно быть отправлено в шину");
				assert.equal(Reflect.get(dispatchedEvent, "targetCode"), "JU");
				const soap = Reflect.get(dispatchedEvent, "soap");
				assert.ok(soap && typeof soap === "object");
				assert.match(String(Reflect.get(soap, "statusLocalis")), /Верхняя челюсть/);
			} finally {
				unsub();
				await act(async () => {
					root?.unmount();
				});
			}
		});
	});

	describe("CopilotVoiceStenographer — Mandate 8e & Non-blocking Apply", () => {
		it("renders 'Применить в карту' button enabled (disabled=false) even with empty transcript", async () => {
			const container = mockDom.doc.createElement("div");
			mockDom.body.appendChild(container);

			let root: Root | null = null;
			await act(async () => {
				root = createMockRoot(container);
				root.render(
					<CopilotVoiceStenographer
						isOpen={true}
						onClose={() => {}}
					/>,
				);
			});

			const buttons = findAllNodesByTag(mockDom.body, "button");
			const applyAllBtn = buttons.find((b) => (b.textContent || "").includes("Применить в карту"));
			assert.ok(applyAllBtn, "Кнопка 'Применить в карту' должна присутствовать в стенографе");
			assert.equal(
				applyAllBtn.disabled,
				false,
				"МАНДАТ 8e: Кнопка 'Применить в карту' НЕ должна быть заблокирована серым замком",
			);

			await act(async () => {
				root?.unmount();
			});
		});
	});

	describe("Mandate 8i (Outpatient Bounded Context) — Clinical Presets Sanity", () => {
		it("Upper jaw presets contain physiological norm and dental outpatient pathology only", () => {
			const norm = UPPER_JAW_PRESETS.find((p) => p.isNorm);
			assert.ok(norm, "Верхняя челюсть обязана содержать пресет нормы");
			assert.equal(norm.id, "ju_norm");
			assert.match(norm.titleRu, /Норма/i);
			assert.ok(norm.soapStatusLocalis.length > 20);

			for (const p of UPPER_JAW_PRESETS) {
				assert.ok(!p.titleRu.toLowerCase().includes("лапаротомия"), "Запрещен госпитальный блоат");
				assert.ok(!p.titleRu.toLowerCase().includes("трансфузия"), "Запрещен трансфузиологический блоат");
				assert.ok(!p.titleRu.toLowerCase().includes("паллиатив"), "Запрещен коечный стационар");
			}
		});

		it("Lower jaw presets contain physiological norm and dental outpatient pathology only", () => {
			const norm = LOWER_JAW_PRESETS.find((p) => p.isNorm);
			assert.ok(norm, "Нижняя челюсть обязана содержать пресет нормы");
			assert.equal(norm.id, "jl_norm");
			assert.match(norm.titleRu, /Норма/i);
			assert.ok(norm.soapStatusLocalis.length > 20);
		});

		it("Occlusion presets contain orthognathic physiological norm", () => {
			const norm = OCCLUSION_PRESETS.find((p) => p.isNorm);
			assert.ok(norm, "Окклюзия обязана содержать пресет нормы");
			assert.equal(norm.id, "c_orthognathic");
			assert.match(norm.titleRu, /Ортогнатический/i);
			assert.ok(norm.soapStatusLocalis.length > 20);
		});
	});
});
