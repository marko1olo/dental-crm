import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { VisitPediatricProtocolWidget } from "../../VisitPediatricProtocolWidget";
import { PatientCardModal } from "../../../patients/PatientCardModal";
import { PatientCardModalHeader } from "../../../patients/patientCardModalModules/PatientCardModalHeader";
import { PediatricBraveryDiplomaModal } from "../../PediatricBraveryDiplomaModal";

const EMOJI_REGEX = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

async function openMoreMenuAndCheckDiploma(isChildPatient: boolean): Promise<{ hasDiplomaBtn: boolean; triggered: boolean }> {
	interface StubNode {
		nodeType: number; tagName: string; nodeName: string; style: Record<string, string>;
		dataset: Record<string, string>; children: StubNode[]; childNodes: StubNode[];
		attrs: Record<string, string>; ownerDocument: unknown; parentNode: StubNode | null;
		textContent: string; nodeValue?: string; data?: string; className?: string;
		appendChild: (c: StubNode) => StubNode; insertBefore: (c: StubNode, b: StubNode | null) => StubNode;
		removeChild: (c: StubNode) => StubNode; addEventListener: () => void; removeEventListener: () => void;
		setAttribute: (k: string, v: string) => void; getAttribute: (k: string) => string | null;
		hasAttribute: (k: string) => boolean; removeAttribute: (k: string) => void;
		dispatchEvent: () => boolean; contains: (o?: unknown) => boolean; focus: () => void; blur: () => void;
	}
	const doc: Record<string, unknown> = { addEventListener: () => {}, removeEventListener: () => {} };
	const makeEl = (tag: string): StubNode => {
		const el: StubNode = {
			nodeType: 1, tagName: tag.toUpperCase(), nodeName: tag.toUpperCase(), style: {}, dataset: {},
			children: [], childNodes: [], attrs: {}, ownerDocument: doc, parentNode: null, textContent: "",
			appendChild: (c) => { c.parentNode = el; el.children.push(c); el.childNodes.push(c); return c; },
			insertBefore: (c, b) => { c.parentNode = el; const i = b ? el.children.indexOf(b) : -1; if (i >= 0) el.children.splice(i, 0, c); else el.children.push(c); el.childNodes = [...el.children]; return c; },
			removeChild: (c) => { el.children = el.children.filter((x) => x !== c); el.childNodes = [...el.children]; return c; },
			addEventListener: () => {}, removeEventListener: () => {},
			setAttribute: (k, v) => { el.attrs[k] = String(v); }, getAttribute: (k) => el.attrs[k] ?? null,
			hasAttribute: (k) => k in el.attrs, removeAttribute: (k) => { delete el.attrs[k]; },
			dispatchEvent: () => true,
			contains: (o) => { let cur = o as StubNode | null; while (cur) { if (cur === el) return true; cur = cur.parentNode; } return false; },
			focus: () => {}, blur: () => {},
		};
		return el;
	};
	doc.createElement = (t: string) => makeEl(t);
	doc.createElementNS = (_ns: string, t: string) => makeEl(t);
	doc.createTextNode = (txt: string) => ({ ...makeEl("#text"), nodeType: 3, nodeName: "#text", textContent: txt, nodeValue: txt, data: txt });
	doc.body = makeEl("body");
	class FakeNode {} class FakeEl extends FakeNode {} class FakeHtmlEl extends FakeEl {} class FakeIFrame extends FakeHtmlEl {}
	const g = globalThis as Record<string, unknown>;
	const prevDoc = g.document; const prevWin = g.window; const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
	const prevHtmlEl = g.HTMLElement; const prevEl = g.Element; const prevNode = g.Node; const prevIframe = g.HTMLIFrameElement;
	g.document = doc;
	g.window = { document: doc, addEventListener: () => {}, removeEventListener: () => {}, HTMLElement: FakeHtmlEl, Element: FakeEl, Node: FakeNode, HTMLIFrameElement: FakeIFrame };
	g.HTMLElement = FakeHtmlEl; g.Element = FakeEl; g.Node = FakeNode; g.HTMLIFrameElement = FakeIFrame;
	g.IS_REACT_ACT_ENVIRONMENT = true;
	const findByTestId = (rootNode: StubNode, id: string): StubNode | undefined => {
		if (rootNode.attrs["data-testid"] === id) return rootNode;
		for (const c of rootNode.children) { const f = findByTestId(c, id); if (f) return f; }
		return undefined;
	};
	const container = makeEl("div");
	let root: Root | null = null;
	let triggered = false;
	try {
		await act(async () => {
			root = createRoot(container as unknown as HTMLElement);
			root.render(createElement(PatientCardModalHeader, {
				isCreateMode: false,
				patientData: { fullName: "Ваня Смирнов", birthDate: "2018-06-10", representativeType: "Мать" },
				isChildPatient, isAnySubModalOpen: false,
				onSetActiveMode: () => {}, onOpenDiplomaModal: () => { triggered = true; },
				onOpenPhotoModal: () => {}, onOpenTaxDeductionModal: () => {}, onOpenMedicalRecordStudio: () => {},
				onPrintPatientCard: () => {}, onClose: () => {},
			}));
		});
		const moreBtn = findByTestId(container, "btn-patient-header-more");
		assert.ok(moreBtn, "PatientCardModalHeader must expose btn-patient-header-more");
		await act(async () => {
			const pk = Object.keys(moreBtn).find((k) => k.startsWith("__reactProps$"));
			(moreBtn as unknown as Record<string, { onClick?: () => void }>)[pk!]?.onClick?.();
		});
		const dipBtn = findByTestId(container, "btn-patient-card-diploma");
		if (dipBtn) {
			await act(async () => {
				const pk = Object.keys(dipBtn).find((k) => k.startsWith("__reactProps$"));
				(dipBtn as unknown as Record<string, { onClick?: () => void }>)[pk!]?.onClick?.();
			});
		}
		return { hasDiplomaBtn: Boolean(dipBtn), triggered };
	} finally {
		try {
			if (root) await act(async () => { root?.unmount(); });
		} finally {
			if (prevDoc === undefined) delete g.document; else g.document = prevDoc;
			if (prevWin === undefined) delete g.window; else g.window = prevWin;
			if (prevHtmlEl === undefined) delete g.HTMLElement; else g.HTMLElement = prevHtmlEl;
			if (prevEl === undefined) delete g.Element; else g.Element = prevEl;
			if (prevNode === undefined) delete g.Node; else g.Node = prevNode;
			if (prevIframe === undefined) delete g.HTMLIFrameElement; else g.HTMLIFrameElement = prevIframe;
			if (prevAct === undefined) delete g.IS_REACT_ACT_ENVIRONMENT; else g.IS_REACT_ACT_ENVIRONMENT = prevAct;
		}
	}
}

describe("1-Tap Bravery Diploma Printing in Pediatric Workspace", () => {
	it("renders prominent 1-tap diploma button in VisitPediatricProtocolWidget top toolbar", () => {
		const html = renderToStaticMarkup(createElement(VisitPediatricProtocolWidget, {
			activeTooth: 54, initialFranklRating: 3,
		}));
		assert.ok(html.includes('data-testid="pediatric-toolbar-diploma-btn"'));
		assert.ok(html.includes("Диплом за храбрость"));
		assert.ok(!EMOJI_REGEX.test(html));
	});

	it("renders 1-tap diploma button in PatientCardModal header menu for child patients", async () => {
		const html = renderToStaticMarkup(createElement(PatientCardModal, {
			isOpen: true, onClose: () => {},
			patientData: { fullName: "Ваня Смирнов", birthDate: "2018-06-10", representativeType: "Мать" },
		}));
		assert.ok(html.includes('data-testid="btn-patient-header-more"'));
		assert.ok(!EMOJI_REGEX.test(html));
		const childRes = await openMoreMenuAndCheckDiploma(true);
		assert.equal(childRes.hasDiplomaBtn, true);
		assert.equal(childRes.triggered, true);
		const adultRes = await openMoreMenuAndCheckDiploma(false);
		assert.equal(adultRes.hasDiplomaBtn, false);
	});

	it("renders PediatricBraveryDiplomaModal with 'Распечатать диплом (Enter)' and formatted names", () => {
		const html = renderToStaticMarkup(createElement(PediatricBraveryDiplomaModal, {
			isOpen: true, onClose: () => {}, patientName: "Ваня", doctorName: "Иванов А. С.",
		}));
		assert.ok(html.includes('data-testid="btn-modal-print-diploma"'));
		assert.ok(html.includes("Распечатать диплом (Enter)"));
		assert.ok(html.includes("Герой: Ваня"));
		assert.ok(html.includes("Доктор: Иванов А. С."));
		assert.ok(html.includes('data-testid="diploma-certificate-preview"'));
	});
});
