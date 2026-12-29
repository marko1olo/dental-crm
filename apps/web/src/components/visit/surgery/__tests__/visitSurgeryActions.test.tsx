import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { CANONICAL_SURGICAL_OPERATION_NORMS } from "@dental/shared";
import { onClinicEvent, type ToastPayload } from "../../../../lib/clinicEventBus";
import {
	createSurgeryDeductionAttemptKey,
	executeApplyToVisitDiary,
	executePrintProtocolTab,
	executeQuickDeduct,
} from "../modules/visitSurgeryActions";
import { useVisitSurgeryState } from "../modules/useVisitSurgeryState";
import { VisitSurgeryFooterActions } from "../modules/VisitSurgeryFooterActions";
import { VisitSurgeryProtocolTab, type SurgicalInvoiceDraftItem } from "../VisitSurgeryProtocolTab";
import { hasExplicitBillingPrice } from "../../billing/billingEventItemParser";
import { formatInvoiceServices } from "../../specialtyFocusModules/specialtyFocusHelpers";

const origFetch = globalThis.fetch;
const SAMPLE_UUID = "01945000-0000-7000-8000-000000000202";

afterEach(() => {
	globalThis.fetch = origFetch;
});

function findElementByTestId(node: unknown, testId: string): { props?: Record<string, unknown> } | null {
	if (!node || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findElementByTestId(item, testId);
			if (found) return found;
		}
		return null;
	}
	const rec = node as { props?: Record<string, unknown> };
	if (rec.props?.["data-testid"] === testId) return rec;
	return findElementByTestId(rec.props?.children, testId);
}

describe("visitSurgeryActions honest deduction & zero-phantom contracts (8e, 8bi)", () => {
	it("1. fresh useVisitSurgeryState initializes empty clinical fields and never POSTs phantom implant specs", async () => {
		const posted: Array<{ url: string; body: string }> = [];
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => toasts.push(payload));
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			posted.push({ url, body: typeof init?.body === "string" ? init.body : "" });
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		try {
			let state: ReturnType<typeof useVisitSurgeryState> | null = null;
			function Probe() {
				state = useVisitSurgeryState({ activeTooth: null, visitId: SAMPLE_UUID, patientId: SAMPLE_UUID });
				return null;
			}
			renderToString(<Probe />);
			assert.ok(state);
			assert.equal(state.protocolText, "");
			assert.equal(state.implantBrand, "");
			assert.equal(state.implantDiameter, 0);
			assert.equal(state.implantLength, 0);
			assert.equal(state.implantTorque, 0);
			assert.equal(state.implantIsq, 0);
			assert.equal(state.implantSuture, "");
			assert.equal(state.implantCap, "");
			assert.equal(state.visitId, SAMPLE_UUID);

			state.handleApplyToVisitDiary();
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(
				posted.some((c) => c.url.includes("/api/clinical/implants/installations")),
				false,
				"Fresh empty surgery state must NOT POST phantom implant installation",
			);

			// Real parameters without ISQ/suture must omit fake 72 / PGA 4-0
			posted.length = 0;
			executeApplyToVisitDiary("Протокол операции", {
				patientId: SAMPLE_UUID,
				effectiveTooth: 36,
				isImplant: true,
				implantBrand: "Straumann",
				implantDiameter: 4.1,
				implantLength: 10,
				implantTorque: 40,
				implantIsq: 0,
				implantSuture: "",
			});
			await new Promise((r) => setTimeout(r, 15));
			const installCall = posted.find((c) => c.url.includes("/api/clinical/implants/installations"));
			assert.ok(installCall);
			const parsed = JSON.parse(installCall.body) as Record<string, unknown>;
			assert.equal(parsed.implantBrand, "Straumann");
			assert.equal(parsed.implantDiameterMm, 4.1);
			assert.equal(parsed.implantLengthMm, 10);
			assert.equal(parsed.finalInsertionTorqueNcm, 40);
			assert.equal("baselineIsqMesiodistal" in parsed, false);
			assert.equal("baselineIsqBuccolingual" in parsed, false);
			assert.equal("sutureMaterial" in parsed, false);
			assert.ok(toasts.length > 0);
		} finally {
			unsub();
		}
	});

	it("2. executeQuickDeduct returns false + error toast on HTTP 500, network error, and thrown getter (never claims deducted)", async () => {
		const norm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_implant_standard")!;
		assert.ok(norm);
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => toasts.push(payload));

		try {
			// HTTP 500
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "InternalServerError" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const ok500 = await executeQuickDeduct({
				currentNorm: norm,
				hasWarehouseDelay: true,
				effectiveTooth: 36,
				visitId: SAMPLE_UUID,
			});
			assert.equal(ok500, false);
			assert.equal(toasts.some((t) => t.type === "error"), true);
			assert.equal(toasts.some((t) => t.type === "success"), false);
			assert.equal(toasts.some((t) => t.text.includes("списаны")), false);

			// Network failure
			toasts.length = 0;
			globalThis.fetch = (async () => {
				throw new TypeError("fetch failed");
			}) as typeof fetch;
			const okNet = await executeQuickDeduct({
				currentNorm: norm,
				hasWarehouseDelay: true,
				effectiveTooth: 36,
				visitId: SAMPLE_UUID,
			});
			assert.equal(okNet, false);
			assert.equal(toasts.some((t) => t.type === "error"), true);
			assert.equal(toasts.some((t) => t.text.includes("списаны")), false);

			// Thrown error in caller getter
			toasts.length = 0;
			const badNorm = {
				...norm,
				get requiredMaterials(): typeof norm.requiredMaterials {
					throw new Error("Simulated deduct failure");
				},
			};
			const okThrow = await executeQuickDeduct({
				currentNorm: badNorm,
				hasWarehouseDelay: false,
				effectiveTooth: null,
			});
			assert.equal(okThrow, false);
			assert.equal(toasts.some((t) => t.type === "error"), true);
			assert.equal(toasts.some((t) => t.text.includes("списаны")), false);
			assert.equal(toasts.some((t) => t.text.includes("выполнить списание")), false);
		} finally {
			unsub();
		}
	});

	it("3. VisitSurgeryFooterActions does NOT mark deducted on failure, reuses Idempotency-Key across retry, and hides phantom torque", async () => {
		const norm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_implant_standard")!;
		assert.ok(norm);
		const captured: Array<{ key: string | null; visitId: unknown }> = [];
		let callCount = 0;
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			callCount += 1;
			const headers = new Headers(init?.headers);
			const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
			captured.push({ key: headers.get("Idempotency-Key"), visitId: body.visitId });
			if (callCount === 1) {
				return new Response(JSON.stringify({ error: "ServerDown" }), { status: 503 });
			}
			return new Response(JSON.stringify({ success: true, isOverdraft: false, deductedItems: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		let markedDeducted = 0;
		let capturedTree: React.ReactElement | null = null;
		let freshState: ReturnType<typeof useVisitSurgeryState> | null = null;
		function CaptureFooter() {
			freshState = useVisitSurgeryState({ activeTooth: 36, visitId: SAMPLE_UUID, patientId: SAMPLE_UUID });
			const wrapped = {
				...freshState,
				currentNorm: norm,
				setIsMaterialsDeducted: () => {
					markedDeducted += 1;
				},
			};
			capturedTree = VisitSurgeryFooterActions({
				s: wrapped,
				patientName: "Тест",
				doctorName: "Врач",
				patientId: SAMPLE_UUID,
				visitId: SAMPLE_UUID,
			}) as React.ReactElement;
			return capturedTree;
		}
		renderToString(<CaptureFooter />);
		const btn = findElementByTestId(capturedTree, "btn-tab-deduct-materials");
		assert.ok(btn && typeof btn.props?.onClick === "function");
		const onClick = btn.props.onClick as () => Promise<void>;

		await onClick();
		assert.equal(markedDeducted, 0, "Failed deduct MUST NOT mark materials deducted");
		await onClick();
		assert.equal(markedDeducted, 1, "Retry success MUST mark materials deducted");
		assert.equal(captured.length, 2);
		assert.ok(captured[0]?.key?.startsWith(`surg-deduct-${SAMPLE_UUID}-${norm.id}-36-`));
		assert.equal(captured[0]?.key, captured[1]?.key, "Retry must reuse identical Idempotency-Key");
		assert.equal(captured[0]?.visitId, SAMPLE_UUID);

		const html = renderToString(<VisitSurgeryProtocolTab activeTooth={null} />);
		assert.equal(html.includes("Торк 35 Н/см"), false);
		assert.equal(html.includes("Торк 35 Н·см"), false);
		assert.equal(html.includes("Dentium"), false);
		assert.equal(html.includes("SuperLine"), false);
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false);
		assert.equal(
			(html.match(/data-testid="btn-open-implant-passport-modal/g) ?? []).length,
			1,
			"Single passport button",
		);

		const keyCheck = createSurgeryDeductionAttemptKey(SAMPLE_UUID, norm.id, 36, "seed-1");
		assert.equal(keyCheck, `surg-deduct-${SAMPLE_UUID}-${norm.id}-36-seed-1`);
	});

	it("4. executePrintProtocolTab omits phantom implant brand, dimensions, torque, ISQ, and suture when empty", () => {
		const norm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_implant_standard")!;
		assert.ok(norm);
		let printedHtml = "";
		const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const fakeIframe = {
			style: { position: "", right: "", bottom: "", width: "", height: "", border: "" },
			title: "",
			onload: null as null | (() => void),
			contentWindow: {
				document: {
					open() {},
					write(doc: string) {
						printedHtml = doc;
					},
					close() {},
				},
				focus() {},
				print() {},
			},
		};
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				createElement: () => fakeIframe,
				body: { appendChild() {}, contains: () => false, removeChild() {} },
			},
		});
		try {
			const stub = {
				currentNorm: norm,
				selectedNormId: "surgery_implant_standard",
				effectiveTooth: 36,
				protocolText: "Тестовый протокол",
				implantBrand: "",
				implantDiameter: 0,
				implantLength: 0,
				implantTorque: 0,
				implantIsq: 0,
				implantCap: "" as const,
				implantSuture: "",
			};
			// @ts-expect-error minimal test subset of useVisitSurgeryState return shape
			executePrintProtocolTab(stub, "Пациент", "Врач");
		} finally {
			if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
			else Reflect.deleteProperty(globalThis, "document");
		}
		assert.equal(printedHtml.includes("Корейская конусная система 11° SLA"), false);
		assert.equal(printedHtml.includes("Полипропилен 4-0"), false);
		assert.equal(printedHtml.includes("35 Н·см"), false);
		assert.equal(printedHtml.includes("4 мм"), false);
		assert.equal(printedHtml.includes("10 мм"), false);
		assert.equal(printedHtml.includes("72"), false);
	});

	it("5. Batch46: passport 'В смету' omits priceRub when unset, keeps primary-text WCAG AA, and uses 'внесён' with ё", () => {
		const emittedServices: SurgicalInvoiceDraftItem[] = [];
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => toasts.push(payload));
		let capturedTree: React.ReactElement | null = null;
		try {
			function CaptureTab() {
				capturedTree = VisitSurgeryProtocolTab({
					activeTooth: 36,
					onAddToInvoice: (services) => {
						emittedServices.push(...services);
					},
				}) as React.ReactElement;
				return capturedTree;
			}
			renderToString(<CaptureTab />);

	const modal = (function findByPropTestId(node: unknown): { props?: Record<string, unknown> } | null {
				if (!node || typeof node !== "object") return null;
				if (Array.isArray(node)) {
					for (const item of node) {
						const found = findByPropTestId(item);
						if (found) return found;
					}
					return null;
				}
				const rec = node as { props?: Record<string, unknown> };
				if (rec.props?.testId === "visit-implant-passport-dialog") return rec;
				return findByPropTestId(rec.props?.children);
			})(capturedTree);
			assert.ok(modal, "Expected passport modal");
			const footerNode = modal.props?.footer;
			const addBtn = findElementByTestId(footerNode, "btn-passport-add-to-invoice");
			assert.ok(addBtn && typeof addBtn.props?.onClick === "function");
			const addClass = String(addBtn.props?.className ?? "");
			assert.ok(addClass.includes("text-[var(--primary-text)]"), "Button must use --primary-text for AA contrast");
			assert.equal(addClass.includes("text-[var(--primary)]"), false, "Button must not use raw text-[var(--primary)]");

			(addBtn.props.onClick as () => void)();
			assert.equal(emittedServices.length, 1);
			const draft = emittedServices[0]!;
			assert.equal("priceRub" in draft, false, "Must omit priceRub when operationPriceRub is undefined");
			const formatted = formatInvoiceServices([draft], 36);
			assert.equal("price" in formatted[0]!, false, "formatInvoiceServices must not re-inject price: 0");
			assert.equal(
				hasExplicitBillingPrice({ code: formatted[0]!.code, name: formatted[0]!.title, price: formatted[0]!.price }),
				false,
				"billingEventItemParser must report hasExplicitBillingPrice === false",
			);
			const addToast = toasts[toasts.length - 1];
			assert.equal(addToast?.type, "info");
			assert.ok(addToast?.text.includes("цену укажите вручную"));
			assert.equal(addToast?.text.includes("успешно"), false);

			const applyBtn = findElementByTestId(footerNode, "btn-passport-apply-diary");
			assert.ok(applyBtn && typeof applyBtn.props?.onClick === "function");
			(applyBtn.props.onClick as () => void)();
			const applyToast = toasts[toasts.length - 1];
			assert.equal(applyToast?.text, "Паспорт внесён в дневник приёма");
		} finally {
			unsub();
		}
	});
});
