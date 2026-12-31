/**
 * batch399PnlNullConsumersUi6G.test.tsx
 *
 * 6G UI + Zod + CSV/PDF export regression suite for honest Day 1 Managerial P&L (`null` -> `"—"`).
 * Zero `readFileSync` in tests: calls real React SSR, Zod client parser, CSV blob & PDF byte exporters.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateManagerialPnl } from "@dental/shared";
import {
	PnlActionFooter,
	PnlDirectCostsSection,
	PnlIndirectCostsSection,
	PnlMobileCards,
	PnlRevenueSection,
	PnlSummaryCards,
	formatPnlPercentOrDash,
	formatPnlRatioPercentOrDash,
} from "../components/finance/pnl/dashboardModules/index.js";
import { exportManagerialPnlPdf } from "../components/finance/shared/financialReportPdfExporter.js";
import { fetchManagerialPnl } from "../lib/managerialPnlApi.js";

function cleanHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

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

function captureDownloadedBytes(run: () => void): Uint8Array[] {
	const chunksList: Uint8Array[] = [];
	const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const prevBlob = globalThis.Blob;
	const prevCreate = URL.createObjectURL;
	const prevRevoke = URL.revokeObjectURL;
	const blobMap = new Map<string, Uint8Array>();
	let seq = 0;

	class TestBlob extends prevBlob {
		readonly rawBytes: Uint8Array;
		constructor(parts: BlobPart[] = [], opts?: BlobPropertyBag) {
			super(parts, opts);
			const chunks: Uint8Array[] = [];
			for (const p of parts) {
				if (p instanceof ArrayBuffer) chunks.push(new Uint8Array(p));
				else if (ArrayBuffer.isView(p)) chunks.push(new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
				else chunks.push(new TextEncoder().encode(String(p)));
			}
			const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
			const merged = new Uint8Array(total);
			let off = 0;
			for (const c of chunks) {
				merged.set(c, off);
				off += c.byteLength;
			}
			this.rawBytes = merged;
		}
	}

	const fakeBody = { appendChild: () => {}, removeChild: () => {} };
	Object.defineProperty(globalThis, "Blob", { configurable: true, writable: true, value: TestBlob });
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			body: fakeBody,
			createElement: () => {
				let href = "";
				return {
					parentNode: fakeBody,
					get href() {
						return href;
					},
					set href(v: string) {
						href = v;
					},
					setAttribute: () => {},
					click: () => {
						const found = blobMap.get(href);
						if (found) chunksList.push(found);
					},
				};
			},
		},
	});
	URL.createObjectURL = (blob: Blob | MediaSource) => {
		seq += 1;
		const url = `blob:b399-${seq}`;
		if (blob instanceof TestBlob) blobMap.set(url, blob.rawBytes);
		return url;
	};
	URL.revokeObjectURL = () => {};
	try {
		run();
		return chunksList;
	} finally {
		Object.defineProperty(globalThis, "Blob", { configurable: true, writable: true, value: prevBlob });
		if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
		else Reflect.deleteProperty(globalThis, "document");
		URL.createObjectURL = prevCreate;
		URL.revokeObjectURL = prevRevoke;
	}
}

function renderTreeCsvClick(report: ReturnType<typeof calculateManagerialPnl>): string {
	const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
	const internals = Reflect.get(React, key) as { H: Record<string, unknown> | null };
	const prevH = internals.H;
	const expand = (node: unknown): unknown => {
		if (Array.isArray(node)) return node.map(expand);
		if (!React.isValidElement(node)) return node;
		const el = node as React.ReactElement<Record<string, unknown>>;
		if (typeof el.type === "function") {
			internals.H = {
				useState: <T,>(init: T | (() => T)) => [typeof init === "function" ? (init as () => T)() : init, () => {}],
				useRef: <T,>(init: T) => ({ current: init }),
				useMemo: <T,>(fn: () => T) => fn(),
				useCallback: <T,>(fn: T) => fn,
				useEffect: () => {},
				useLayoutEffect: () => {},
				useDebugValue: () => {},
				useId: () => "b399-id",
				useContext: <T,>(ctx: React.Context<T>) => Reflect.get(ctx, "_currentValue") as T,
				useSyncExternalStore: <T,>(_sub: () => () => void, getSnap: () => T) => getSnap(),
			};
			const rendered = (el.type as (p: Record<string, unknown>) => unknown)(el.props);
			if (el.type.name === "DentePopover" && el.props.children !== undefined) {
				return [expand(rendered), expand(el.props.children)];
			}
			return expand(rendered);
		}
		if (el.props.children === undefined) return el;
		return { ...el, props: { ...el.props, children: expand(el.props.children) } };
	};
	const findCsvClick = (node: unknown): (() => void) | null => {
		if (Array.isArray(node)) {
			for (const c of node) {
				const found = findCsvClick(c);
				if (found) return found;
			}
			return null;
		}
		if (typeof node !== "object" || node === null || !("props" in node)) return null;
		const props = Reflect.get(node, "props") as Record<string, unknown>;
		if (props["data-testid"] === "pnl-export-csv-btn" && typeof props.onClick === "function") {
			return props.onClick as () => void;
		}
		return findCsvClick(props.children);
	};

	let tree: unknown;
	try {
		tree = expand(
			React.createElement(PnlActionFooter, {
				report,
				onOpenQuickExpense: () => {},
				periodLabel: "Декабрь 2026",
			}),
		);
	} finally {
		internals.H = prevH;
	}
	const click = findCsvClick(tree);
	assert.ok(click, "pnl-export-csv-btn handler must exist");
	const blobs = captureDownloadedBytes(click);
	assert.equal(blobs.length, 1);
	return new TextDecoder("utf-8").decode(blobs[0] ?? new Uint8Array());
}

function assertNoNullOrNaNPercent(html: string, label: string): void {
	assert.equal(/\bnull\s*%/i.test(html), false, `${label} leaked null%`);
	assert.equal(/\bNaN\b/.test(html), false, `${label} leaked NaN`);
	assert.equal(/\bundefined\b/.test(html), false, `${label} leaked undefined`);
	assert.equal(/—%/.test(html), false, `${label} leaked —%`);
}

describe("Batch399 — P&L null consumers UI, Zod, CSV & PDF (6G)", () => {
	it("1. formatPnlPercentOrDash & formatPnlRatioPercentOrDash handle null, undefined, NaN, negative, and positive", () => {
		assert.equal(formatPnlPercentOrDash(null), "—");
		assert.equal(formatPnlPercentOrDash(undefined), "—");
		assert.equal(formatPnlPercentOrDash(Number.NaN), "—");
		assert.equal(formatPnlPercentOrDash(-20), "-20%");
		assert.equal(formatPnlPercentOrDash(58.3), "58.3%");

		assert.equal(formatPnlRatioPercentOrDash(null), "—");
		assert.equal(formatPnlRatioPercentOrDash(0.6), "60.0%");
		assert.equal(formatPnlRatioPercentOrDash(-0.2), "-20.0%");
	});

	it("2. Day 1 rent-100k renders '—' and 'Нет выручки' across all 5 P&L widgets with zero fake 0% / 0 ₽ break-even", () => {
		const report = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [],
			expenses: [{ reasonId: 12, amountRub: 100000 }],
		});

		const summary = cleanHtml(renderToStaticMarkup(React.createElement(PnlSummaryCards, { report })));
		const revenue = cleanHtml(renderToStaticMarkup(React.createElement(PnlRevenueSection, { report })));
		const direct = cleanHtml(renderToStaticMarkup(React.createElement(PnlDirectCostsSection, { report })));
		const indirect = cleanHtml(renderToStaticMarkup(React.createElement(PnlIndirectCostsSection, { report })));
		const mobile = cleanHtml(renderToStaticMarkup(React.createElement(PnlMobileCards, { report })));

		for (const [label, html] of [
			["Summary", summary],
			["Revenue", revenue],
			["Direct", direct],
			["Indirect", indirect],
			["Mobile", mobile],
		] as const) {
			assertNoNullOrNaNPercent(html, label);
		}

		assert.ok(summary.includes("Маржинальность: —"));
		assert.ok(summary.includes("Рентабельность: —"));
		assert.equal(summary.includes("Маржинальность: 0%"), false);
		assert.equal(summary.includes("Рентабельность: 0%"), false);

		assert.ok(revenue.includes("Рентабельность —"));
		assert.ok(revenue.includes("—"));
		assert.equal(revenue.includes("Рентабельность 0%"), false);
		assert.equal(revenue.includes(">100%<"), false);

		assert.ok(indirect.includes("Недостаточно данных"));
		assert.ok(indirect.includes("Нет выручки"));
		assert.equal(indirect.includes("Требуется визитов:"), false);
		assert.equal(indirect.includes("0.0%"), false);
		assert.equal(indirect.includes("Зона риска"), false);

		assert.ok(mobile.includes("Точка безубыточности: Нет выручки"));
		assert.equal(mobile.includes("Зона риска"), false);
	});

	it("3. Empty period renders '—' in DirectCosts footer instead of 100%; loss/zero-margin show honest labels", () => {
		const emptyReport = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [],
			expenses: [],
		});
		const emptyDirect = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlDirectCostsSection, { report: emptyReport })),
		);
		assertNoNullOrNaNPercent(emptyDirect, "EmptyDirect");
		assert.equal(emptyDirect.includes(">100%<"), false);
		assert.ok(emptyDirect.includes(">—<"));

		const lossReport = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [{ amountRub: 50000, department: "therapy" }],
			expenses: [
				{ reasonId: 4, amountRub: 60000 },
				{ reasonId: 12, amountRub: 40000 },
			],
		});
		const lossIndirect = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlIndirectCostsSection, { report: lossReport })),
		);
		const lossMobile = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlMobileCards, { report: lossReport })),
		);
		assertNoNullOrNaNPercent(lossIndirect, "LossIndirect");
		assertNoNullOrNaNPercent(lossMobile, "LossMobile");
		assert.ok(lossIndirect.includes("Отрицательная маржа"));
		assert.ok(lossIndirect.includes("Маржа в минусе"));
		assert.ok(lossIndirect.includes("-20.0%"));
		assert.ok(lossMobile.includes("Маржа в минусе"));

		const zeroMarginReport = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [{ amountRub: 50000, department: "therapy" }],
			expenses: [
				{ reasonId: 4, amountRub: 50000 },
				{ reasonId: 12, amountRub: 10000 },
			],
		});
		const zeroIndirect = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlIndirectCostsSection, { report: zeroMarginReport })),
		);
		const zeroMobile = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlMobileCards, { report: zeroMarginReport })),
		);
		assert.ok(zeroIndirect.includes("Нулевая маржа"));
		assert.ok(zeroIndirect.includes("Себестоимость равна выручке"));
		assert.ok(zeroMobile.includes("Нулевая маржа"));
	});

	it("4. CSV export, PDF export & fetchManagerialPnl Zod parser accept null fields without null%/NaN", async () => {
		const day1Report = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			clinicName: "Клиника Б399",
			payments: [],
			expenses: [{ reasonId: 12, amountRub: 100000 }],
		});

		const csv = renderTreeCsvClick(day1Report);
		assertNoNullOrNaNPercent(csv, "CSV");
		assert.ok(csv.includes("Маржинальность: —"));
		assert.ok(csv.includes("Рентабельность: —"));
		assert.equal(/Валовая выручка"?;"?0"?;"?100%/.test(csv), false);
		assert.match(csv, /Валовая выручка"?;"?0[\s\u00a0]*₽"?;"?—/);
		assert.equal(/\b(?:direct_cogs|opex|taxes)\b/.test(csv), false, "CSV must use Russian cost nature labels");

		const pdfBytes = captureDownloadedBytes(() => {
			exportManagerialPnlPdf(
				{
					...day1Report,
					departmentRevenue: [
						{
							department: "therapy",
							titleRu: "Терапия",
							revenueRub: 10000,
							sharePct: 58.3,
							servicesCount: 1,
							averageBillRub: 10000,
							directCostsRub: 4170,
							marginRub: 5830,
							marginPct: 58.3,
						},
					],
				},
				"Декабрь 2026",
			);
		});
		assert.equal(pdfBytes.length, 1);
		const pdfText = decodeCp1251Pdf(pdfBytes[0] ?? new Uint8Array());
		assertNoNullOrNaNPercent(pdfText, "PDF");
		assert.ok(pdfText.includes("Маржа —"));
		assert.ok(pdfText.includes("Операционные расходы"));
		assert.equal(/\b(?:direct_cogs|opex|taxes)\b/.test(pdfText), false, "PDF must use Russian cost nature labels");
		assert.ok(pdfText.includes("58,3%"), "PDF must use Russian decimal comma for percentages");

		const origFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ data: day1Report }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		try {
			const parsed = await fetchManagerialPnl({}, { from: "2026-12-01", to: "2026-12-31" });
			assert.equal(parsed.data.grossMarginPct, null);
			assert.equal(parsed.data.breakEven.breakEvenRevenueRub, null);
			assert.equal(parsed.data.chairEconomics.costPerOccupiedChairHourRub, null);
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
