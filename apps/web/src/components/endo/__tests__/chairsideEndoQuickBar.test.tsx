import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ChairsideEndoQuickBar,
	executeChairsideTransferToDiary,
	getChairsideDefaultCanals,
} from "../ChairsideEndoQuickBar";
import { onAnyClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import { denteQueryClient } from "../../../lib/queryClient";
import { dispatchEndoMaterialsDeductionInBackground } from "../studioModules";

describe("ChairsideEndoQuickBar — First Principles Chairside Protocol (6G Live SUT)", () => {
	it("1. Upper molar (16) has anatomical canals MB1, MB2, DB, P", () => {
		const canals16 = getChairsideDefaultCanals(16);
		assert.deepEqual(canals16.map((c) => c.name), ["MB1", "MB2", "DB", "P"], "Molar 16 has MB1, MB2, DB, P");
		const html = renderToStaticMarkup(createElement(ChairsideEndoQuickBar, { activeTooth: 16 }));
		assert.ok(html.includes("MB1") && html.includes("MB2") && html.includes("DB") && html.includes("P"), "Renders canals");
		assert.ok(html.includes("Зуб #16"), "Renders tooth 16");
	});

	it("2. Lower molar (46) has anatomical canals MB, ML, D", () => {
		const canals46 = getChairsideDefaultCanals(46);
		assert.deepEqual(canals46.map((c) => c.name), ["MB", "ML", "D"], "Molar 46 has MB, ML, D");
		const html = renderToStaticMarkup(createElement(ChairsideEndoQuickBar, { activeTooth: 46 }));
		assert.ok(html.includes("Канал MB") && html.includes("Канал ML") && html.includes("Канал D"), "Renders canals MB, ML, D");
	});

	it("3. Premolar (14) has B, P and incisor (21) has single main canal", () => {
		assert.deepEqual(getChairsideDefaultCanals(14).map((c) => c.name), ["B", "P"]);
		assert.equal(getChairsideDefaultCanals(21).length, 1);
	});

	it("4. Primary CTA: «Зафиксировать протокол каналов» with zero disabled buttons", () => {
		const html = renderToStaticMarkup(createElement(ChairsideEndoQuickBar, { activeTooth: 16, toothState: "Пульпит" }));
		assert.ok(html.includes("btn-endo-transfer-to-diary"), "Has Primary CTA button");
		assert.ok(html.includes("Перенести в дневник"), "Has clear action title");
		const disabledButtonRegex = /<button[^>]*\sdisabled(?:\s*=|[\s>])/i;
		assert.equal(disabledButtonRegex.test(html), false, "Mandate 8e: Primary CTA is NEVER disabled");
	});

	it("5. Express presets in header: Pulpitis 1-visit, Periodontitis Bio, Ca(OH)2, Norm", () => {
		const html = renderToStaticMarkup(createElement(ChairsideEndoQuickBar, { activeTooth: 16 }));
		assert.ok(html.includes("btn-quick-pulpitis-1visit"), "Has 1-visit pulpitis preset");
		assert.ok(html.includes("btn-quick-periodontitis-bio"), "Has Bioceramic periodontitis preset");
		assert.ok(html.includes("btn-quick-caoh2"), "Has Ca(OH)2 preset");
		assert.ok(html.includes("btn-quick-norm"), "Has anatomical norm preset");
	});

	it("6. Clean Language & Zero Bureaucracy (Zero '043/у' in UI)", () => {
		const html = renderToStaticMarkup(createElement(ChairsideEndoQuickBar, { activeTooth: 16 }));
		assert.ok(!html.includes("043/у") && !html.includes("804н"), "Zero raw laws in UI");
		assert.ok(html.includes("Протокол эндодонтии"), "Uses clean clinical domain language");
	});

	it("7. Zero Cartoon Emojis (Strictly Lucide Icons)", () => {
		const html = renderToStaticMarkup(createElement(ChairsideEndoQuickBar, { activeTooth: 16 }));
		const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.ok(!emojiRegex.test(html), "HTML markup must contain ZERO emojis");
	});

	it("8. Renders distinct canal configurations for premolar 14, incisor 21, and custom toothState props", () => {
		const premolarHtml = renderToStaticMarkup(
			createElement(ChairsideEndoQuickBar, { activeTooth: 14, toothState: "Хронический периодонтит" }),
		);
		assert.ok(premolarHtml.includes("Зуб #14"));
		assert.ok(premolarHtml.includes("Канал B") && premolarHtml.includes("Канал P"));

		const incisorHtml = renderToStaticMarkup(createElement(ChairsideEndoQuickBar, { activeTooth: 21 }));
		assert.ok(incisorHtml.includes("Зуб #21"));
		assert.ok(incisorHtml.includes("Канал Main"));
		assert.equal(incisorHtml.includes("Канал MB1"), false);

		const fallbackCanals = getChairsideDefaultCanals(0);
		assert.ok(fallbackCanals.length >= 1);
	});

	it("9. Background inventory write-off failure emits plain Russian toast without Soft Overdraft jargon and skips inventory reload", async () => {
		const toasts: Array<{ text: string; type: string }> = [];
		const reloaded: unknown[] = [];
		const invalidatedKeys: unknown[] = [];
		let capturedReason = "";
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			toasts.push({ text: String(detail.text), type: String(detail.type) });
		});
		const unsubReload = onClinicEvent("inventory:reload", (detail) => {
			reloaded.push(detail);
		});
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async (filters) => {
			invalidatedKeys.push(filters?.queryKey);
		}) as typeof denteQueryClient.invalidateQueries;
		const origWindow = globalThis.window;
		const origFetch = globalThis.fetch;
		Object.defineProperty(globalThis, "window", {
			value: {
				location: { origin: "http://127.0.0.1:4100" },
				dispatchEvent: () => true,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});
		globalThis.fetch = (async (_input, init) => {
			if (typeof init?.body === "string") {
				const parsed: unknown = JSON.parse(init.body);
				if (typeof parsed === "object" && parsed !== null && "reason" in parsed && typeof parsed.reason === "string") {
					capturedReason = parsed.reason;
				}
			}
			return new Response(JSON.stringify({ error: "inventory offline" }), { status: 500 });
		}) as typeof fetch;
		try {
			executeChairsideTransferToDiary({
				activeTooth: 16,
				toothAnatomicalName: "Первый моляр верхней челюсти",
				canals: getChairsideDefaultCanals(16),
			});
			await new Promise((resolve) => setTimeout(resolve, 40));
			const warehouseToast = toasts.find((t) => t.text.startsWith("Склад:"));
			assert.ok(warehouseToast, `Expected warehouse warning toast, got: ${JSON.stringify(toasts)}`);
			assert.equal(warehouseToast.type, "warning");
			assert.equal(
				warehouseToast.text,
				"Склад: не удалось списать материалы в фоне — приём можно продолжать, проверьте остатки позже",
			);
			assert.equal(/soft\s*(?:negative\s*stock|overdraft)|овердрафт/i.test(warehouseToast.text), false);
			assert.equal(/soft\s*(?:negative\s*stock|overdraft)|овердрафт/i.test(capturedReason), false);
			assert.equal(capturedReason.includes("списание в минус"), true);
			assert.equal(reloaded.length, 0, "Must NOT emit inventory:reload when deduction fails");
			assert.equal(invalidatedKeys.length, 0, "Must NOT invalidate inventory queries when deduction fails");
		} finally {
			unsubToast();
			unsubReload();
			denteQueryClient.invalidateQueries = origInvalidate;
			globalThis.fetch = origFetch;
			Object.defineProperty(globalThis, "window", {
				value: origWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	it("10. Background deduction emits live inventory:reload only after server commit, invalidates queries, and emits zero dead events", async () => {
		const emittedNames: string[] = [];
		const reloadPayloads: unknown[] = [];
		const invalidatedKeys: unknown[] = [];
		let capturedIdemKey = "";
		let capturedReason = "";
		let resolveFetch: ((res: Response) => void) | null = null;

		const unsubAny = onAnyClinicEvent((name) => {
			emittedNames.push(String(name));
		});
		const unsubReload = onClinicEvent("inventory:reload", (detail) => {
			reloadPayloads.push(detail);
		});
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async (filters) => {
			invalidatedKeys.push(filters?.queryKey);
		}) as typeof denteQueryClient.invalidateQueries;
		const origWindow = globalThis.window;
		const origFetch = globalThis.fetch;
		Object.defineProperty(globalThis, "window", {
			value: {
				location: { origin: "http://127.0.0.1:4100" },
				dispatchEvent: () => true,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});
		globalThis.fetch = ((_input, init) => {
			capturedIdemKey = new Headers(init?.headers).get("idempotency-key") ?? "";
			if (typeof init?.body === "string") {
				const parsed: unknown = JSON.parse(init.body);
				if (typeof parsed === "object" && parsed !== null && "reason" in parsed && typeof parsed.reason === "string") {
					capturedReason = parsed.reason;
				}
			}
			return new Promise<Response>((resolve) => {
				resolveFetch = resolve;
			});
		}) as typeof fetch;

		try {
			executeChairsideTransferToDiary({
				activeTooth: 16,
				toothAnatomicalName: "Первый моляр верхней челюсти",
				canals: getChairsideDefaultCanals(16),
			});
			await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(reloadPayloads.length, 0, "Must NOT emit inventory:reload before server POST resolves");
			assert.equal(invalidatedKeys.length, 0, "Must NOT invalidate React Query before server POST resolves");
			assert.equal(emittedNames.includes("inventory:writeoff-batch"), false);
			assert.equal(emittedNames.includes("warehouse:material-deducted"), false);
			assert.match(
				capturedIdemKey,
				/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
			);
			assert.equal(capturedReason.includes("списание в минус"), true);
			assert.equal(/soft\s*(?:negative\s*stock|overdraft)|овердрафт/i.test(capturedReason), false);

			assert.ok(resolveFetch, "Expected fetch to be initiated");
			resolveFetch(new Response(JSON.stringify({ success: true }), { status: 200 }));
			await new Promise((resolve) => setTimeout(resolve, 40));

			assert.equal(reloadPayloads.length, 1);
			assert.deepEqual(reloadPayloads[0], {
				source: "endo-materials-deduct",
				toothNumber: 16,
				stageStamp: "COMPLETED",
			});
			assert.deepEqual(invalidatedKeys, [["inventory"], ["warehouse"]]);
			assert.equal(emittedNames.includes("inventory:writeoff-batch"), false);
			assert.equal(emittedNames.includes("warehouse:material-deducted"), false);
		} finally {
			unsubAny();
			unsubReload();
			denteQueryClient.invalidateQueries = origInvalidate;
			globalThis.fetch = origFetch;
			Object.defineProperty(globalThis, "window", {
				value: origWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	it("11. dispatchEndoMaterialsDeductionInBackground skips network and reload when materials are empty or origin is null", () => {
		let fetchCalls = 0;
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		try {
			const emptyResult = dispatchEndoMaterialsDeductionInBackground({
				activeTooth: 16,
				stageStamp: "COMPLETED",
				materials: [],
				moduleName: "EndodonticStudioModal",
				baseUrl: "http://127.0.0.1:4100",
			});
			const nullOriginResult = dispatchEndoMaterialsDeductionInBackground({
				activeTooth: 16,
				stageStamp: "COMPLETED",
				materials: [
					{
						itemId: "mat-1",
						itemName: "Гуттаперчевые штифты",
						category: "gutta_percha",
						unit: "шт",
						quantity: 2,
						costPriceKopecks: 5000n,
						costPriceRub: 50,
					},
				],
				moduleName: "EndodonticStudioModal",
				baseUrl: "null",
			});
			assert.equal(emptyResult, null);
			assert.equal(nullOriginResult, null);
			assert.equal(fetchCalls, 0);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("12. EndodonticStudioModal dispatch path handles 500 error cleanly without emitting reload or crashing", async () => {
		const toasts: Array<{ text: string; type: string }> = [];
		const reloaded: unknown[] = [];
		const invalidatedKeys: unknown[] = [];
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			toasts.push({ text: String(detail.text), type: String(detail.type) });
		});
		const unsubReload = onClinicEvent("inventory:reload", (detail) => {
			reloaded.push(detail);
		});
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async (filters) => {
			invalidatedKeys.push(filters?.queryKey);
		}) as typeof denteQueryClient.invalidateQueries;
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "warehouse unavailable" }), { status: 500 })) as typeof fetch;
		try {
			await dispatchEndoMaterialsDeductionInBackground({
				activeTooth: 36,
				stageStamp: "TEMP_CAOH2",
				materials: [
					{
						itemId: "mat-caoh2",
						itemName: "Гидроксид кальция",
						category: "calcium",
						unit: "шт",
						quantity: 1,
						costPriceKopecks: 12000n,
						costPriceRub: 120,
					},
				],
				moduleName: "EndodonticStudioModal",
				baseUrl: "http://127.0.0.1:4100",
			});
			assert.equal(reloaded.length, 0);
			assert.equal(invalidatedKeys.length, 0);
			assert.equal(toasts.length, 1);
			assert.equal(toasts[0]?.type, "warning");
			assert.equal(
				toasts[0]?.text,
				"Склад: не удалось списать материалы в фоне — приём можно продолжать, проверьте остатки позже",
			);
		} finally {
			unsubToast();
			unsubReload();
			denteQueryClient.invalidateQueries = origInvalidate;
			globalThis.fetch = origFetch;
		}
	});
});
