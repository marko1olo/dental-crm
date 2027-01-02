import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard, ManagerialPnlReport } from "@dental/shared";
import { resolveEffectiveClinicName, useEffectiveClinicName } from "../lib/effectiveClinicName";
import { ClinicBrandingProvider } from "../providers/ClinicBrandingProvider";
import { useAppStore } from "../store/appStore";
import { useDocumentBrandingStore } from "../store/documentBrandingStore";
import { emptyClinicProfileDraft } from "../utils/clinicProfileUtils";
import { RadiologyReferralPreviewPane } from "../components/radiology/radiologyReferral/RadiologyReferralPreviewPane";
import { generateRadiologyReferralHtml } from "../components/radiology/radiologyReferralPrintTemplate";
import {
	CBCT_DIAGNOSTIC_GOALS,
	CBCT_REFERRAL_PARTNERS,
	CBCT_SCAN_FOV_PROTOCOLS,
} from "../components/radiology/radiologyProtocols";
import { generatePrintableRosterHtml } from "../components/schedule/roster/printableRosterSchedule";
import { DoctorShiftRosterModal } from "../components/schedule/roster/DoctorShiftRosterModal";
import { buildParentMemoHtml } from "../components/pediatric/parentMemo/parentMemoPrint";
import { DocumentsA4Preview } from "../components/documents/studio/DocumentsA4Preview";
import { DoctorPayrollReport } from "../components/analytics/DoctorPayrollReport";
import { ExecutiveAnalyticsStudioModal } from "../components/analytics/ExecutiveAnalyticsStudioModal";
import { ExecutiveDashboard } from "../components/analytics/ExecutiveDashboard";
import { PnlActionFooter } from "../components/finance/pnl/dashboardModules/PnlActionFooter";

const PHANTOM_CLINIC = "Стоматологическая клиника";
const XSS_PAYLOAD = "<script>alert(1)</script>";
const SAMPLE_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fff"/></svg>';

const ORIG_APP_DASHBOARD = useAppStore.getState().dashboard;
const ORIG_APP_DRAFT = useAppStore.getState().clinicProfileDraft;
const ORIG_APP_ROLE = useAppStore.getState().selectedWorkspaceRole;
const ORIG_DOC_BRANDING = {
	clinicName: useDocumentBrandingStore.getState().clinicName,
	clinicLegalName: useDocumentBrandingStore.getState().clinicLegalName,
};

function decodeCp1251Pdf(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i += 1) {
		const b = bytes[i] ?? 0;
		if (b === 0x5c && i + 1 < bytes.length) {
			const next = bytes[i + 1] ?? 0;
			if (next === 0x28 || next === 0x29 || next === 0x5c) {
				out += String.fromCharCode(next);
				i += 1;
				continue;
			}
		}
		if (b === 0xa8) out += "Ё";
		else if (b === 0xb8) out += "ё";
		else if (b === 0xb9) out += "№";
		else if (b === 0x97) out += "—";
		else if (b === 0x96) out += "–";
		else if (b === 0xab) out += "«";
		else if (b === 0xbb) out += "»";
		else if (b === 0x95) out += "•";
		else if (b >= 0xc0 && b <= 0xff) out += String.fromCharCode(0x0410 + (b - 0xc0));
		else out += String.fromCharCode(b);
	}
	return out;
}

function resetStores(): void {
	useAppStore.setState({
		dashboard: ORIG_APP_DASHBOARD,
		clinicProfileDraft: ORIG_APP_DRAFT,
		selectedWorkspaceRole: ORIG_APP_ROLE,
	});
	useDocumentBrandingStore.setState(ORIG_DOC_BRANDING);
}

function clearClinicNames(): void {
	useAppStore.setState({
		dashboard: null,
		clinicProfileDraft: emptyClinicProfileDraft(),
	});
	useDocumentBrandingStore.setState({
		clinicName: "",
		clinicLegalName: "",
	});
}

function createSamplePnlReport(clinicName: string): ManagerialPnlReport {
	return {
		period: { from: "2026-10-01", to: "2026-10-31" },
		clinicName,
		grossRevenueRub: 100000,
		departmentRevenue: [],
		cashBoxRevenue: [],
		directLabCostRub: 0,
		directMaterialsCostRub: 0,
		directDoctorPieceRateRub: 0,
		totalCogsRub: 0,
		grossProfitRub: 100000,
		grossMarginPct: 100,
		adminStaffPayrollRub: 0,
		statutoryExpenses: [],
		totalOpexRub: 0,
		ebitdaRub: 100000,
		ebitdaMarginPct: 100,
		taxesRub: 0,
		netProfitRub: 100000,
		netMarginPct: 100,
		isProfitable: true,
		totalExpensesRub: 0,
		breakEven: {
			fixedCostsRub: 0,
			variableCostsRub: 0,
			contributionMarginRub: 100000,
			contributionMarginRatio: 1,
			breakEvenRevenueRub: 0,
			breakEvenVisitsCount: 0,
			marginOfSafetyRub: 100000,
			marginOfSafetyPct: 100,
			isBreakEvenReached: true,
		},
		chairEconomics: {
			activeChairsCount: 1,
			totalOperatingHours: 100,
			totalOccupiedHours: 50,
			chairOccupancyRatePct: 50,
			costPerAvailableChairHourRub: 0,
			costPerOccupiedChairHourRub: 0,
			revenuePerChairRub: 100000,
			profitPerChairRub: 100000,
			chairs: [],
		},
	};
}

interface CapturedDownload {
	readonly filename: string;
	readonly bytes: Uint8Array;
	readonly type: string;
}

async function captureDownloadedBlobs(run: () => Promise<void> | void): Promise<CapturedDownload[]> {
	const downloads: CapturedDownload[] = [];
	const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const prevBlob = globalThis.Blob;
	const prevCreate = URL.createObjectURL;
	const prevRevoke = URL.revokeObjectURL;
	const blobBytes = new Map<string, { bytes: Uint8Array; type: string }>();
	let counter = 0;

	class CapturingBlob extends prevBlob {
		readonly capturedBytes: Uint8Array;
		readonly capturedType: string;
		constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
			super(parts, options);
			this.capturedType = options?.type ?? "";
			const chunks: Uint8Array[] = [];
			for (const part of parts) {
				if (part instanceof ArrayBuffer) chunks.push(new Uint8Array(part));
				else if (ArrayBuffer.isView(part)) {
					chunks.push(new Uint8Array(part.buffer, part.byteOffset, part.byteLength));
				} else {
					chunks.push(new TextEncoder().encode(String(part)));
				}
			}
			const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
			const out = new Uint8Array(total);
			let offset = 0;
			for (const c of chunks) {
				out.set(c, offset);
				offset += c.byteLength;
			}
			this.capturedBytes = out;
		}
	}

	const fakeBody = { appendChild: () => {}, removeChild: () => {} };
	Object.defineProperty(globalThis, "Blob", { configurable: true, writable: true, value: CapturingBlob });
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			body: fakeBody,
			createElement: () => {
				let href = "";
				let download = "";
				return {
					parentNode: fakeBody,
					get href() {
						return href;
					},
					set href(v: string) {
						href = v;
					},
					setAttribute: (k: string, v: string) => {
						if (k === "href") href = v;
						if (k === "download") download = v;
					},
					click: () => {
						const found = blobBytes.get(href);
						if (found) {
							downloads.push({ filename: download, bytes: found.bytes, type: found.type });
						}
					},
				};
			},
		},
	});
	URL.createObjectURL = (blob: Blob | MediaSource) => {
		counter += 1;
		const url = `blob:b326-${counter}`;
		if (blob instanceof CapturingBlob) {
			blobBytes.set(url, { bytes: blob.capturedBytes, type: blob.capturedType });
		}
		return url;
	};
	URL.revokeObjectURL = () => {};
	try {
		await run();
		return downloads;
	} finally {
		Object.defineProperty(globalThis, "Blob", { configurable: true, writable: true, value: prevBlob });
		if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
		else Reflect.deleteProperty(globalThis, "document");
		URL.createObjectURL = prevCreate;
		URL.revokeObjectURL = prevRevoke;
	}
}

interface HookInternals {
	H: Record<string, unknown> | null;
}

function getReactHookInternals(): HookInternals {
	const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
	const internals = Reflect.get(React, key);
	if (typeof internals === "object" && internals !== null && "H" in internals) {
		return internals as HookInternals;
	}
	throw new Error("React internals dispatcher unavailable");
}

function readElementText(node: unknown): string {
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(readElementText).join("");
	if (typeof node === "object" && node !== null && "props" in node) {
		const props = Reflect.get(node, "props");
		if (typeof props === "object" && props !== null) {
			return readElementText(Reflect.get(props, "children"));
		}
	}
	return "";
}

function extractHeaderGrid(html: string): string {
	const start = html.indexOf('<div class="header-grid">');
	const end = html.indexOf('<div class="barcodes-row">');
	if (start >= 0 && end > start) return html.slice(start, end);
	return html;
}

function extractPreviewHeader(html: string): string {
	const end = html.indexOf("referral-barcode-preview");
	return end > 0 ? html.slice(0, end) : html;
}

function renderTreeWithTestDispatcher(rootElement: React.ReactElement): unknown {
	const internals = getReactHookInternals();
	const prevH = internals.H;
	const CONTEXT_SYMBOL = Symbol.for("react.context");
	const MEMO_SYMBOL = Symbol.for("react.memo");
	const makeDispatcher = (contextMap: Map<unknown, unknown>) => {
		const states: unknown[] = [];
		const refs: Array<{ current: unknown }> = [];
		const memos: Array<{ value: unknown }> = [];
		let sIdx = 0;
		let rIdx = 0;
		let mIdx = 0;
		return {
			reset() {
				sIdx = 0;
				rIdx = 0;
				mIdx = 0;
			},
			hooks: {
				useState<T>(init: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
					const idx = sIdx++;
					if (!(idx in states)) {
						states[idx] = typeof init === "function" ? (init as () => T)() : init;
					}
					return [
						states[idx] as T,
						(next) => {
							states[idx] =
								typeof next === "function"
									? (next as (prev: T) => T)(states[idx] as T)
									: next;
						},
					];
				},
				useReducer<S, A>(reducer: (s: S, a: A) => S, init: S): [S, (a: A) => void] {
					const idx = sIdx++;
					if (!(idx in states)) states[idx] = init;
					return [
						states[idx] as S,
						(action: A) => {
							states[idx] = reducer(states[idx] as S, action);
						},
					];
				},
				useRef<T>(init: T): { current: T } {
					const idx = rIdx++;
					if (!(idx in refs)) refs[idx] = { current: init };
					return refs[idx] as { current: T };
				},
				useMemo<T>(fn: () => T): T {
					const idx = mIdx++;
					const value = fn();
					memos[idx] = { value };
					return value;
				},
				useCallback<T>(fn: T): T {
					return fn;
				},
				useEffect() {},
				useLayoutEffect() {},
				useDebugValue() {},
				useId() {
					return "b326-id";
				},
				useContext<T>(ctx: React.Context<T>): T {
					if (contextMap.has(ctx)) return contextMap.get(ctx) as T;
					return Reflect.get(ctx, "_currentValue") as T;
				},
				useSyncExternalStore<T>(_sub: () => () => void, getSnap: () => T): T {
					return getSnap();
				},
			},
		};
	};

	const expand = (node: unknown, ctxMap: Map<unknown, unknown>): unknown => {
		if (Array.isArray(node)) return node.map((child) => expand(child, ctxMap));
		if (!React.isValidElement(node)) return node;
		const el = node as React.ReactElement<Record<string, unknown>>;
		const elType = el.type;
		if (typeof elType === "function") {
			const slot = makeDispatcher(ctxMap);
			slot.reset();
			internals.H = slot.hooks;
			const rendered = (elType as (props: Record<string, unknown>) => unknown)(el.props);
			if (elType.name === "DentePopover" && el.props.children !== undefined) {
				const popoverBody =
					typeof el.props.children === "function"
						? (el.props.children as (close: () => void) => unknown)(() => {})
						: el.props.children;
				return [expand(rendered, ctxMap), expand(popoverBody, ctxMap)];
			}
			return expand(rendered, ctxMap);
		}
		if (typeof elType === "object" && elType !== null) {
			const typeSym = Reflect.get(elType, "$$typeof");
			if (typeSym === CONTEXT_SYMBOL) {
				const nextMap = new Map(ctxMap);
				nextMap.set(elType, el.props.value);
				return expand(el.props.children, nextMap);
			}
			if (typeSym === MEMO_SYMBOL) {
				const innerType = Reflect.get(elType, "type");
				if (typeof innerType === "function") {
					const slot = makeDispatcher(ctxMap);
					slot.reset();
					internals.H = slot.hooks;
					const rendered = (innerType as (props: Record<string, unknown>) => unknown)(el.props);
					return expand(rendered, ctxMap);
				}
			}
		}
		const children = el.props.children;
		if (children === undefined) return el;
		return { ...el, props: { ...el.props, children: expand(children, ctxMap) } };
	};

	try {
		return expand(rootElement, new Map());
	} finally {
		internals.H = prevH;
	}
}

function findPropHandler(
	tree: unknown,
	predicate: (el: { type: unknown; props: Record<string, unknown> }) => boolean,
): ((...args: unknown[]) => unknown) | null {
	if (Array.isArray(tree)) {
		for (const item of tree) {
			const found = findPropHandler(item, predicate);
			if (found) return found;
		}
		return null;
	}
	if (typeof tree !== "object" || tree === null || !("props" in tree) || !("type" in tree)) {
		return null;
	}
	const el = tree as { type: unknown; props: Record<string, unknown> };
	if (predicate(el) && typeof el.props.onClick === "function") {
		return el.props.onClick as (...args: unknown[]) => unknown;
	}
	if ("onExportPdf" in el.props && predicate(el) && typeof el.props.onExportPdf === "function") {
		return el.props.onExportPdf as (...args: unknown[]) => unknown;
	}
	return findPropHandler(el.props.children, predicate);
}

describe("Batch326: Empty clinic print headers, roster phantom zero, and real clinicName PDF wiring (6G)", () => {
	afterEach(() => {
		resetStores();
	});

	it("1. resolveEffectiveClinicName & useEffectiveClinicName respect strict priority and never invent phantom names", () => {
		clearClinicNames();
		assert.equal(resolveEffectiveClinicName({}), "");
		assert.equal(
			resolveEffectiveClinicName({
				explicitClinicName: "   ",
				brandingClinicName: "  ",
				dashboardProfileClinicName: "",
				dashboardClinicName: "  ",
				draftClinicName: "",
				draftLegalName: "  ",
				documentStoreClinicName: "",
				documentStoreLegalName: "",
			}),
			"",
		);
		assert.equal(
			resolveEffectiveClinicName({
				explicitClinicName: "Явная",
				brandingClinicName: "Брендинг",
				dashboardProfileClinicName: "Профиль",
			}),
			"Явная",
		);
		assert.equal(
			resolveEffectiveClinicName({
				brandingClinicName: "Брендинг",
				dashboardProfileClinicName: "Профиль",
				dashboardClinicName: "Дашборд",
			}),
			"Брендинг",
		);
		assert.equal(
			resolveEffectiveClinicName({
				dashboardProfileClinicName: "Профиль",
				dashboardClinicName: "Дашборд",
				draftClinicName: "Черновик",
				documentStoreClinicName: "Стор",
			}),
			"Профиль",
		);
		assert.equal(
			resolveEffectiveClinicName({
				draftClinicName: "  ",
				draftLegalName: "ООО Юрлицо",
				documentStoreClinicName: "Стор",
			}),
			"ООО Юрлицо",
		);
		assert.equal(
			resolveEffectiveClinicName({
				documentStoreClinicName: "  ",
				documentStoreLegalName: "ООО Документ",
			}),
			"ООО Документ",
		);

		const Probe: React.FC = () => React.createElement("span", null, useEffectiveClinicName() || "EMPTY");
		assert.equal(readElementText(renderTreeWithTestDispatcher(React.createElement(Probe))), "EMPTY");

		useDocumentBrandingStore.setState({ clinicName: "Бренд Стор" });
		assert.equal(readElementText(renderTreeWithTestDispatcher(React.createElement(Probe))), "Бренд Стор");

		useAppStore.setState({
			clinicProfileDraft: { ...emptyClinicProfileDraft(), legalName: "ООО Черновик" },
		});
		assert.equal(readElementText(renderTreeWithTestDispatcher(React.createElement(Probe))), "ООО Черновик");

		useAppStore.setState({
			dashboard: { clinicName: "Клиника Дашборд" } as Dashboard,
		});
		assert.equal(readElementText(renderTreeWithTestDispatcher(React.createElement(Probe))), "Клиника Дашборд");

		const providerHtml = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{
					mode: "standalone",
					scopeToContainer: false,
					initialBranding: { clinicName: "Клиника Аврора" },
				},
				React.createElement(Probe),
			),
		);
		assert.ok(providerHtml.includes(">Клиника Аврора<"));
	});

	it("2. RadiologyReferralPreviewPane handles all (clinic, license, phone) combinations cleanly and escapes XSS", () => {
		const fov = CBCT_SCAN_FOV_PROTOCOLS[0];
		const goal = CBCT_DIAGNOSTIC_GOALS[0];
		const partner = CBCT_REFERRAL_PARTNERS[0];
		assert.ok(fov && goal && partner);

		const renderPane = (clinic: string, license: string, phone: string) =>
			renderToStaticMarkup(
				React.createElement(RadiologyReferralPreviewPane, {
					activeTab: "preview",
					referralNumber: "REF-326",
					clinic,
					license,
					phone,
					currentPartner: partner,
					barcodeSvg: SAMPLE_SVG,
					qrCodeSvg: SAMPLE_SVG,
					patientFullName: "Тест Пациент",
					patientBirth: "01.01.1990",
					patientCard: "К-1",
					docName: "Тест Врач",
					currentFov: fov,
					currentGoal: goal,
					targetTeethDisplay: "16",
					diagnosisIcd10: "K02.1",
					isPregnancyExcluded: true,
					hasMetallicArtifacts: false,
					onCopyText: () => {},
				}),
			);

		const emptyHeader = extractPreviewHeader(renderPane("   ", "  ", "   "));
		assert.equal(emptyHeader.includes("Лицензия:"), false);
		assert.equal(emptyHeader.includes(" · "), false);
		assert.equal(emptyHeader.includes("font-bold text-sm text-[var(--ink)]"), false);
		assert.ok(emptyHeader.includes("ml-auto"));
		assert.ok(emptyHeader.includes("Направление на КЛКТ"));

		const clinicOnlyHeader = extractPreviewHeader(renderPane("Клиника Мир", "", ""));
		assert.ok(clinicOnlyHeader.includes("Клиника Мир"));
		assert.equal(clinicOnlyHeader.includes("Лицензия:"), false);
		assert.equal(clinicOnlyHeader.includes(" · "), false);

		const licenseOnlyHeader = extractPreviewHeader(renderPane("", "ЛО-41", ""));
		assert.equal(licenseOnlyHeader.includes("font-bold text-sm text-[var(--ink)]"), false);
		assert.ok(licenseOnlyHeader.includes("Лицензия: ЛО-41"));
		assert.equal(licenseOnlyHeader.includes(" · "), false);

		const phoneOnlyHeader = extractPreviewHeader(renderPane("", "", "+7 999 111-22-33"));
		assert.equal(phoneOnlyHeader.includes("font-bold text-sm text-[var(--ink)]"), false);
		assert.equal(phoneOnlyHeader.includes("Лицензия:"), false);
		assert.ok(phoneOnlyHeader.includes("+7 999 111-22-33"));
		assert.equal(phoneOnlyHeader.includes(" · "), false);

		const allFilledHeader = extractPreviewHeader(renderPane("Клиника Мир", "ЛО-41", "+7 999 111-22-33"));
		assert.ok(allFilledHeader.includes("Клиника Мир"));
		assert.ok(allFilledHeader.includes("Лицензия: ЛО-41 · +7 999 111-22-33"));

		const xssHtml = renderPane(`Клиника ${XSS_PAYLOAD}`, `ЛО ${XSS_PAYLOAD}`, `tel ${XSS_PAYLOAD}`);
		assert.equal(xssHtml.includes("<script>"), false);
		assert.ok(xssHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
	});

	it("3. generateRadiologyReferralHtml omits empty clinic-info/title/labels/pipes and escapes XSS", () => {
		const fov = CBCT_SCAN_FOV_PROTOCOLS[0];
		const goal = CBCT_DIAGNOSTIC_GOALS[0];
		const partner = CBCT_REFERRAL_PARTNERS[0];
		assert.ok(fov && goal && partner);

		const makeHtml = (clinic: string, license: string, address: string, phone: string) =>
			generateRadiologyReferralHtml({
				clinic,
				license,
				address,
				phone,
				referralNumber: "REF-326",
				partner,
				barcodeSvg: SAMPLE_SVG,
				qrCodeSvg: SAMPLE_SVG,
				patientFullName: "Пациент",
				patientBirth: "01.01.1990",
				patientCard: "К-1",
				patientPhoneStr: "",
				docName: "",
				docSpec: "",
				diagnosisIcd10: "",
				goal,
				fov,
				clinicalNotes: "",
				selectedTeeth: ["16"],
				targetTeethDisplay: "16",
				isPregnancyExcluded: true,
				hasMetallicArtifacts: false,
				isTmjOpenClosedProtocol: false,
			});

		const emptyHtml = makeHtml("  ", " ", "", " ");
		const emptyHeader = extractHeaderGrid(emptyHtml);
		assert.equal(emptyHeader.includes('<div class="clinic-info">'), false);
		assert.equal(emptyHeader.includes('<div class="clinic-title">'), false);
		assert.equal(emptyHeader.includes("Лицензия:"), false);
		assert.equal(emptyHeader.includes("Адрес:"), false);
		assert.equal(emptyHeader.includes("Тел:"), false);
		assert.ok(emptyHtml.includes("margin-left: auto;"));

		const clinicOnlyHeader = extractHeaderGrid(makeHtml("Клиника Север", "", "", ""));
		assert.ok(clinicOnlyHeader.includes('<div class="clinic-title">Клиника Север</div>'));
		assert.equal(clinicOnlyHeader.includes("Лицензия:"), false);
		assert.equal(clinicOnlyHeader.includes("Адрес:"), false);
		assert.equal(clinicOnlyHeader.includes("Тел:"), false);

		const licenseOnlyHeader = extractHeaderGrid(makeHtml("", "ЛО-50", "", ""));
		assert.equal(licenseOnlyHeader.includes('<div class="clinic-title">'), false);
		assert.ok(licenseOnlyHeader.includes("<div>Лицензия: ЛО-50</div>"));
		assert.equal(licenseOnlyHeader.includes(" | "), false);

		const addressOnlyHeader = extractHeaderGrid(makeHtml("", "", "ул. Ленина, 5", ""));
		assert.ok(addressOnlyHeader.includes("<div>Адрес: ул. Ленина, 5</div>"));
		assert.equal(addressOnlyHeader.includes(" | "), false);

		const phoneOnlyHeader = extractHeaderGrid(makeHtml("", "", "", "+7 812 555-00-00"));
		assert.ok(phoneOnlyHeader.includes("<div>Тел: +7 812 555-00-00</div>"));
		assert.equal(phoneOnlyHeader.includes(" | "), false);

		const xssHtml = makeHtml(`Клиника ${XSS_PAYLOAD}`, `ЛО ${XSS_PAYLOAD}`, `ул. ${XSS_PAYLOAD}`, `+7 ${XSS_PAYLOAD}`);
		assert.equal(xssHtml.includes("<script>"), false);
		assert.ok(xssHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(extractHeaderGrid(xssHtml).includes(" | Тел: +7 "));
	});

	it("4. printableRosterSchedule & DoctorShiftRosterModal emit zero phantom clinic name or dangling separators and escape XSS", () => {
		const omittedHtml = generatePrintableRosterHtml([], "2026-10-05", "2026-10-11");
		assert.equal(omittedHtml.includes(PHANTOM_CLINIC), false);
		assert.ok(omittedHtml.includes("<title>График сменности врачей</title>"));
		assert.ok(omittedHtml.includes('<div class="subtitle">Период: с 2026-10-05 по 2026-10-11'));
		assert.equal(omittedHtml.includes('<div class="subtitle"> |'), false);

		const blankHtml = generatePrintableRosterHtml([], "2026-10-05", "2026-10-11", "   ");
		assert.equal(blankHtml.includes(PHANTOM_CLINIC), false);
		assert.ok(blankHtml.includes("<title>График сменности врачей</title>"));
		assert.ok(blankHtml.includes('<div class="subtitle">Период: с 2026-10-05 по 2026-10-11'));

		const realHtml = generatePrintableRosterHtml([], "2026-10-05", "2026-10-11", "ООО Звезда");
		assert.ok(realHtml.includes("<title>График сменности врачей — ООО Звезда</title>"));
		assert.ok(realHtml.includes('<div class="subtitle">ООО Звезда | Период: с 2026-10-05 по 2026-10-11'));

		const xssHtml = generatePrintableRosterHtml([], "2026-10-05", "2026-10-11", `Клиника ${XSS_PAYLOAD}`);
		assert.equal(xssHtml.includes("<script>"), false);
		assert.ok(xssHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

		const modalHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftRosterModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(modalHtml.includes(PHANTOM_CLINIC), false);
	});

	it("5. parentMemoPrint omits empty clinic/doctor divs and escapes XSS; DocumentsA4Preview trims whitespace draft clinicName", () => {
		const emptyMemo = buildParentMemoHtml({
			patientName: "Анна",
			memoText: "Инструкция",
			clinicName: "   ",
			doctorName: "   ",
			clinicPhone: "",
		});
		assert.equal(emptyMemo.includes('<div class="clinic">'), false);
		assert.equal(emptyMemo.includes("<div></div>"), false);
		assert.ok(emptyMemo.includes("margin-left: auto;"));

		const xssMemo = buildParentMemoHtml({
			patientName: "Анна",
			memoText: "Инструкция",
			clinicName: `Клиника ${XSS_PAYLOAD}`,
			doctorName: `Врач ${XSS_PAYLOAD}`,
			clinicPhone: "+7 999",
		});
		assert.equal(xssMemo.includes("<script>"), false);
		assert.ok(xssMemo.includes('<div class="clinic">Клиника &lt;script&gt;alert(1)&lt;/script&gt;</div>'));

		useAppStore.setState({
			clinicProfileDraft: {
				...emptyClinicProfileDraft(),
				clinicName: "   ",
				legalName: "ООО Чистое Имя",
			},
		});
		const previewWithDraftText = readElementText(
			renderTreeWithTestDispatcher(
				React.createElement(DocumentsA4Preview, {
					clinic: { name: "   ", inn: "", license: "", address: "", phone: "" },
					patient: { fullName: "Тест", birthDate: "1990-01-01", passport: "", address: "", phone: "" },
					effectiveDoctorName: "",
					currentDate: "01.10.2026",
					totalDisplayAmountKopecks: 0,
					renderedDocumentText: "Текст",
					effectiveHasSigned: false,
				}),
			),
		);
		assert.ok(previewWithDraftText.includes("ООО Чистое Имя"));
		assert.equal(previewWithDraftText.includes("Реквизиты клиники не заполнены"), false);

		clearClinicNames();
		const previewEmpty = renderToStaticMarkup(
			React.createElement(DocumentsA4Preview, {
				clinic: { name: "", inn: "", license: "", address: "", phone: "" },
				patient: { fullName: "Тест", birthDate: "1990-01-01", passport: "", address: "", phone: "" },
				effectiveDoctorName: "",
				currentDate: "01.10.2026",
				totalDisplayAmountKopecks: 0,
				renderedDocumentText: "Текст",
				effectiveHasSigned: false,
			}),
		);
		assert.ok(previewEmpty.includes("Реквизиты клиники не заполнены"));
		assert.equal(previewEmpty.includes("dente-a4-clinic-sub"), false);
	});

	it("6. All 4 PDF exporters inside live components forward real clinicName from branding/store and omit header when blank", async () => {
		const REAL_CLINIC = "Клиника Семь Я";
		const prevFetch = globalThis.fetch;

		// 6A. DoctorPayrollReport
		clearClinicNames();
		const payrollEmptyTree = renderTreeWithTestDispatcher(React.createElement(DoctorPayrollReport));
		const payrollEmptyClick = findPropHandler(
			payrollEmptyTree,
			(el) => el.props["data-testid"] === "payroll-export-pdf-btn",
		);
		assert.ok(payrollEmptyClick, "payroll-export-pdf-btn handler must exist");
		const payrollEmptyDownloads = await captureDownloadedBlobs(() => {
			payrollEmptyClick();
		});
		assert.equal(payrollEmptyDownloads.length, 1);
		const payrollEmptyPdf = decodeCp1251Pdf(payrollEmptyDownloads[0]?.bytes ?? new Uint8Array());
		assert.equal(payrollEmptyPdf.includes(PHANTOM_CLINIC), false);
		assert.equal(payrollEmptyPdf.includes("• Финансовый отчет"), false);
		assert.ok(payrollEmptyPdf.includes("(Финансовый отчет) Tj"));

		useAppStore.setState({ dashboard: { clinicName: REAL_CLINIC } as Dashboard });
		const payrollRealTree = renderTreeWithTestDispatcher(React.createElement(DoctorPayrollReport));
		const payrollRealClick = findPropHandler(
			payrollRealTree,
			(el) => el.props["data-testid"] === "payroll-export-pdf-btn",
		);
		assert.ok(payrollRealClick);
		const payrollRealDownloads = await captureDownloadedBlobs(() => {
			payrollRealClick();
		});
		const payrollRealPdf = decodeCp1251Pdf(payrollRealDownloads[0]?.bytes ?? new Uint8Array());
		assert.ok(payrollRealPdf.includes(REAL_CLINIC));
		assert.ok(payrollRealPdf.includes(`${REAL_CLINIC} • Финансовый отчет`));

		// 6B. ExecutiveAnalyticsStudioModal
		clearClinicNames();
		const studioEmptyTree = renderTreeWithTestDispatcher(
			React.createElement(ExecutiveAnalyticsStudioModal, { isOpen: true, onClose: () => {} }),
		);
		const studioEmptyPdfClick = findPropHandler(
			studioEmptyTree,
			(el) => el.props["data-testid"] === "studio-export-pdf-btn",
		);
		assert.ok(studioEmptyPdfClick, "studio-export-pdf-btn handler must exist");
		const studioEmptyDownloads = await captureDownloadedBlobs(() => {
			studioEmptyPdfClick();
		});
		const studioEmptyPdf = decodeCp1251Pdf(studioEmptyDownloads[0]?.bytes ?? new Uint8Array());
		assert.equal(studioEmptyPdf.includes(PHANTOM_CLINIC), false);
		assert.equal(studioEmptyPdf.includes("• Финансовый отчет"), false);

		useDocumentBrandingStore.setState({ clinicName: REAL_CLINIC });
		const studioRealTree = renderTreeWithTestDispatcher(
			React.createElement(ExecutiveAnalyticsStudioModal, { isOpen: true, onClose: () => {} }),
		);
		const studioRealPdfClick = findPropHandler(
			studioRealTree,
			(el) => el.props["data-testid"] === "studio-export-pdf-btn",
		);
		assert.ok(studioRealPdfClick);
		const studioRealDownloads = await captureDownloadedBlobs(() => {
			studioRealPdfClick();
		});
		const studioRealPdf = decodeCp1251Pdf(studioRealDownloads[0]?.bytes ?? new Uint8Array());
		assert.ok(studioRealPdf.includes(REAL_CLINIC));
		assert.ok(studioRealPdf.includes(`${REAL_CLINIC} • Финансовый отчет`));
		const studioRealCsvClick = findPropHandler(
			studioRealTree,
			(el) => el.props["data-testid"] === "studio-primary-export-btn",
		);
		assert.ok(studioRealCsvClick);
		const studioRealCsvDownloads = await captureDownloadedBlobs(() => {
			studioRealCsvClick();
		});
		const studioRealCsv = new TextDecoder().decode(studioRealCsvDownloads[0]?.bytes ?? new Uint8Array());
		assert.ok(studioRealCsv.includes(REAL_CLINIC));

		// 6C. ExecutiveDashboard
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url.includes("/api/reports/summary")) {
				return new Response(
					JSON.stringify({
						data: {
							period: { from: "2026-10-01", to: "2026-10-31" },
							revenue: { totalRub: 50000, points: [] },
							appointments: { total: 4, completionRate: 1, noShowRate: 0 },
							doctors: { rows: [], unattributedRevenueRub: 0 },
							chairs: { rows: [] },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ data: { rows: [], prepayments: [] } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		try {
			useAppStore.setState({
				dashboard: { clinicName: REAL_CLINIC } as Dashboard,
				selectedWorkspaceRole: "owner",
			});
			const execRealTree = renderTreeWithTestDispatcher(
				React.createElement(ExecutiveDashboard, { workspaceRole: "owner" }),
			);
			const execRealClick = findPropHandler(
				execRealTree,
				(el) => el.props["data-testid"] === "executive-export-pdf-btn",
			);
			assert.ok(execRealClick, "executive-export-pdf-btn handler must exist");
			const execRealDownloads = await captureDownloadedBlobs(async () => {
				execRealClick();
				await new Promise((resolve) => setTimeout(resolve, 20));
			});
			assert.equal(execRealDownloads.length, 1, `Expected 1 PDF download from ExecutiveDashboard`);
			const execRealPdf = decodeCp1251Pdf(execRealDownloads[0]?.bytes ?? new Uint8Array());
			assert.ok(execRealPdf.includes(REAL_CLINIC));
			assert.ok(execRealPdf.includes(`${REAL_CLINIC} • Финансовый отчет`));

			clearClinicNames();
			useAppStore.setState({ selectedWorkspaceRole: "owner" });
			const execEmptyTree = renderTreeWithTestDispatcher(
				React.createElement(ExecutiveDashboard, { workspaceRole: "owner" }),
			);
			const execEmptyClick = findPropHandler(
				execEmptyTree,
				(el) => el.props["data-testid"] === "executive-export-pdf-btn",
			);
			assert.ok(execEmptyClick);
			const execEmptyDownloads = await captureDownloadedBlobs(async () => {
				execEmptyClick();
				await new Promise((resolve) => setTimeout(resolve, 20));
			});
			const execEmptyPdf = decodeCp1251Pdf(execEmptyDownloads[0]?.bytes ?? new Uint8Array());
			assert.equal(execEmptyPdf.includes(PHANTOM_CLINIC), false);
			assert.equal(execEmptyPdf.includes("• Финансовый отчет"), false);
		} finally {
			globalThis.fetch = prevFetch;
		}

		// 6D. PnlActionFooter (falls back to branding/store when report.clinicName is blank, prefers report.clinicName when set)
		clearClinicNames();
		useAppStore.setState({ dashboard: { clinicName: REAL_CLINIC } as Dashboard });
		const pnlFallbackTree = renderTreeWithTestDispatcher(
			React.createElement(PnlActionFooter, {
				report: createSamplePnlReport("   "),
				onOpenQuickExpense: () => {},
				periodLabel: "Октябрь 2026",
			}),
		);
		const pnlFallbackClick = findPropHandler(
			pnlFallbackTree,
			(el) => el.props["data-testid"] === "pnl-export-pdf-btn",
		);
		assert.ok(pnlFallbackClick, "pnl-export-pdf-btn handler must exist");
		const pnlFallbackDownloads = await captureDownloadedBlobs(() => {
			pnlFallbackClick();
		});
		const pnlFallbackPdf = decodeCp1251Pdf(pnlFallbackDownloads[0]?.bytes ?? new Uint8Array());
		assert.ok(pnlFallbackPdf.includes(REAL_CLINIC));
		assert.ok(pnlFallbackPdf.includes(`${REAL_CLINIC} • Финансовый отчет`));

		clearClinicNames();
		const pnlEmptyTree = renderTreeWithTestDispatcher(
			React.createElement(PnlActionFooter, {
				report: createSamplePnlReport(""),
				onOpenQuickExpense: () => {},
				periodLabel: "Октябрь 2026",
			}),
		);
		const pnlEmptyClick = findPropHandler(
			pnlEmptyTree,
			(el) => el.props["data-testid"] === "pnl-export-pdf-btn",
		);
		assert.ok(pnlEmptyClick);
		const pnlEmptyDownloads = await captureDownloadedBlobs(() => {
			pnlEmptyClick();
		});
		const pnlEmptyPdf = decodeCp1251Pdf(pnlEmptyDownloads[0]?.bytes ?? new Uint8Array());
		assert.equal(pnlEmptyPdf.includes(PHANTOM_CLINIC), false);
		assert.equal(pnlEmptyPdf.includes("• Финансовый отчет"), false);
		assert.ok(pnlEmptyPdf.includes("(Финансовый отчет) Tj"));
		const pnlEmptyCsvClick = findPropHandler(
			pnlEmptyTree,
			(el) => el.props["data-testid"] === "pnl-export-csv-btn",
		);
		assert.ok(pnlEmptyCsvClick);
		const pnlEmptyCsvDownloads = await captureDownloadedBlobs(() => {
			pnlEmptyCsvClick();
		});
		const pnlEmptyCsv = new TextDecoder().decode(pnlEmptyCsvDownloads[0]?.bytes ?? new Uint8Array());
		assert.equal(pnlEmptyCsv.includes("Клиника;"), false);
	});
});
