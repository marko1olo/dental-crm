import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { CLINICAL_QUICK_PRESETS } from "../components/copilot/copilotCatalogData.js";
import { Billing1CExportModal } from "../components/finance/Billing1CExportModal.js";
import { useOneCExportModalState } from "../components/finance/one-c/useOneCExportModalState.js";
import { createComponentRunner, createHookRunner } from "./helpers/reactHookTestRunner.js";

function readRequestUrl(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

describe("Batch169: neutral Copilot anesthesia preset & honest 1C export retry", () => {
	it("1. CLINICAL_QUICK_PRESETS contains neutral anesthesia label/prompt without Septanest brand", () => {
		const labels = CLINICAL_QUICK_PRESETS.map((preset) => preset.label);
		assert.equal(labels.includes("Местная анестезия"), true);
		assert.equal(labels.some((label) => /септанест/i.test(label)), false);

		const preset = CLINICAL_QUICK_PRESETS.find((item) => item.label === "Местная анестезия");
		assert.ok(preset);
		assert.match(preset.prompt, /артикаин/i);
		assert.match(preset.prompt, /1\.7\s*мл/i);
		assert.equal(/септанест|septanest/i.test(preset.prompt), false);
	});

	it("2. Billing1CExportModal shows Russian error + working Retry button without losing period", async () => {
		const requestedUrls: string[] = [];
		let attempt = 0;
		const prevFetch = globalThis.fetch;
		const prevDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const prevHtmlElementDesc = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
		const fakeTimers = new Set<number>();
		let timerIdSeq = 1;
		class FakeHtmlElement {}
		const fakeDocument = {
			nodeType: 9,
			activeElement: null,
			body: { nodeType: 1, style: { overflow: "" } },
			addEventListener: () => {},
			removeEventListener: () => {},
			querySelectorAll: () => [],
			getElementById: () => null,
			querySelector: () => null,
		};
		const fakeWindow = {
			innerWidth: 1440,
			addEventListener: () => {},
			removeEventListener: () => {},
			matchMedia: () => ({
				matches: false,
				addEventListener: () => {},
				removeEventListener: () => {},
				addListener: () => {},
				removeListener: () => {},
			}),
			setTimeout: (_fn: () => void, _ms?: number) => {
				const id = timerIdSeq++;
				fakeTimers.add(id);
				return id;
			},
			clearTimeout: (id: number) => {
				fakeTimers.delete(id);
			},
		};
		Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeHtmlElement });
		Object.defineProperty(globalThis, "document", { configurable: true, value: fakeDocument });
		Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });

		globalThis.fetch = async (input) => {
			requestedUrls.push(readRequestUrl(input));
			attempt += 1;
			if (attempt === 1) {
				throw new TypeError("Failed to fetch");
			}
			if (attempt === 2) {
				return new Response(JSON.stringify({}), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					data: {
						xml: '<?xml version="1.0" encoding="UTF-8"?><КоммерческаяИнформация ВерсияСхемы="2.09" />',
						sha256: "abc123sha",
						package: {
							medicalActs: [
								{
									totalKopecks: "450000",
									items: [
										{
											id: "srv-169",
											name: "Профессиональная гигиена",
											quantity: 1,
											priceKopecks: "450000",
										},
									],
								},
							],
						},
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const runner = createComponentRunner(() =>
			React.createElement(Billing1CExportModal, {
				isOpen: true,
				onClose: () => {},
				items: [],
				patientId: "pat-169",
				patientName: "Тестовый Пациент",
				clinicName: "Клиника Тест",
			}),
		);

		try {
			runner.render({});
			await runner.flushAll();

			// Attempt 1 failed with network TypeError -> Russian alert + Retry button, zero raw "Failed to fetch"
			const errBanner1 = runner.findByTestId("server-1c-export-error");
			assert.ok(errBanner1, "Error alert must be rendered on network failure");
			const errText1 = runner.getText(errBanner1);
			assert.equal(errText1.includes("Failed to fetch"), false);
			assert.match(errText1, /Нет связи с сервером/);
			assert.match(errText1, /период сохранён/i);

			const retryBtn1 = runner.findByTestId("btn-retry-server-1c-commerceml");
			assert.ok(retryBtn1, "Retry button must be rendered next to serverExportError");
			assert.equal(Boolean(retryBtn1.props.disabled), false, "Retry button must stay unlocked");

			// Attempt 2 returns 503 -> still shows alert + Retry button, preserves same period query string
			await runner.click(retryBtn1);
			await runner.flushAll();
			assert.equal(requestedUrls.length, 2);
			assert.equal(requestedUrls[1], requestedUrls[0], "Retry must keep the exact same selected period");

			const errBanner2 = runner.findByTestId("server-1c-export-error");
			assert.ok(errBanner2, "Error alert must remain visible on HTTP 503");
			const retryBtn2 = runner.findByTestId("btn-retry-server-1c-commerceml");
			assert.ok(retryBtn2);

			// Attempt 3 succeeds -> error disappears, period stayed identical, loaded item appears
			await runner.click(retryBtn2);
			await runner.flushAll();
			assert.equal(requestedUrls.length, 3);
			assert.equal(requestedUrls[2], requestedUrls[0], "Second retry must keep the exact same selected period");
			assert.equal(runner.findByTestId("server-1c-export-error"), null);
			assert.equal(runner.getText().includes("Профессиональная гигиена"), true);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
			if (prevDocumentDesc) Object.defineProperty(globalThis, "document", prevDocumentDesc);
			else Reflect.deleteProperty(globalThis, "document");
			if (prevWindowDesc) Object.defineProperty(globalThis, "window", prevWindowDesc);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevHtmlElementDesc) Object.defineProperty(globalThis, "HTMLElement", prevHtmlElementDesc);
			else Reflect.deleteProperty(globalThis, "HTMLElement");
		}
	});

	it("3. useOneCExportModalState clears stale XML on new period error and ignores out-of-order responses", async () => {
		const prevFetch = globalThis.fetch;
		const resolvers: Array<(res: Response) => void> = [];
		const requestedUrls: string[] = [];

		globalThis.fetch = async (input) => {
			requestedUrls.push(readRequestUrl(input));
			return await new Promise<Response>((resolve) => {
				resolvers.push(resolve);
			});
		};

		const hook = createHookRunner(() =>
			useOneCExportModalState({
				isOpen: false,
				items: [],
				patientId: "",
				patientName: "",
				patientPhone: "",
				patientAddress: "",
				clinicName: "Клиника Тест",
				clinicInn: "",
				clinicKpp: "",
				contractNumber: "",
				initialDoctorName: "",
			}),
		);

		try {
			// Load period A successfully
			let state = hook.render({});
			const reqA = state.loadServerCommerceMl("2026-10-01", "2026-10-31");
			resolvers[0]?.(
				new Response(
					JSON.stringify({
						data: {
							xml: "<КоммерческаяИнформация>OCT</КоммерческаяИнформация>",
							sha256: "sha-oct",
							package: {
								medicalActs: [
									{
										totalKopecks: "300000",
										items: [{ id: "oct-1", name: "Осмотр октябрь", priceKopecks: "300000", quantity: 1 }],
									},
								],
							},
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
			await reqA;
			state = hook.render({});
			assert.equal(state.generatedXml.includes("OCT"), true);
			assert.equal(state.serverSha256, "sha-oct");
			assert.equal(state.effectiveItems.length, 1);

			// Change period to B (2026-11), server responds 403 -> period stays B, stale OCT XML is cleared
			state.setStartDateIso("2026-11-01");
			state.setEndDateIso("2026-11-30");
			state = hook.render({});
			assert.equal(state.startDateIso, "2026-11-01");
			assert.equal(state.endDateIso, "2026-11-30");

			const reqB = state.loadServerCommerceMl("2026-11-01", "2026-11-30");
			resolvers[1]?.(new Response(JSON.stringify({}), { status: 403 }));
			await reqB;
			state = hook.render({});
			assert.equal(state.startDateIso, "2026-11-01");
			assert.equal(state.endDateIso, "2026-11-30");
			assert.equal(state.generatedXml.includes("OCT"), false, "Must clear stale October XML on November failure");
			assert.equal(state.serverSha256, null);
			assert.equal(state.effectiveItems.length, 0);
			assert.match(state.serverExportError ?? "", /Недостаточно прав/);

			// Race condition: start slow reqC then faster reqD; reqC resolving late must NOT overwrite reqD
			const reqC = state.loadServerCommerceMl("2026-12-01", "2026-12-31");
			const reqD = state.loadServerCommerceMl("2026-12-10", "2026-12-20");
			resolvers[3]?.(
				new Response(
					JSON.stringify({
						data: {
							xml: "<КоммерческаяИнформация>FRESH_D</КоммерческаяИнформация>",
							sha256: "sha-d",
							package: { medicalActs: [] },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
			await reqD;
			resolvers[2]?.(
				new Response(
					JSON.stringify({
						data: {
							xml: "<КоммерческаяИнформация>STALE_C</КоммерческаяИнформация>",
							sha256: "sha-c",
							package: { medicalActs: [] },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
			await reqC;
			state = hook.render({});
			assert.equal(state.generatedXml.includes("FRESH_D"), true);
			assert.equal(state.generatedXml.includes("STALE_C"), false);
			assert.equal(state.serverSha256, "sha-d");
			assert.equal(state.serverExportError, null);

			// Race condition 2: reqE headers arrive first, reqE.json() resolves AFTER reqF completes
			let resolveJsonE: (() => void) | undefined;
			const jsonEPromise = new Promise<void>((resolve) => {
				resolveJsonE = resolve;
			});
			const prevFetchRace2 = globalThis.fetch;
			globalThis.fetch = async (input) => {
				const url = readRequestUrl(input);
				if (url.includes("2026-08-01")) {
					const encoder = new TextEncoder();
					const stream = new ReadableStream<Uint8Array>({
						start(controller) {
							void jsonEPromise.then(() => {
								controller.enqueue(
									encoder.encode(
										JSON.stringify({
											data: {
												xml: "<КоммерческаяИнформация>STALE_JSON_E</КоммерческаяИнформация>",
												sha256: "sha-e",
												package: { medicalActs: [] },
											},
										}),
									),
								);
								controller.close();
							});
						},
					});
					return new Response(stream, {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({
						data: {
							xml: "<КоммерческаяИнформация>FRESH_F</КоммерческаяИнформация>",
							sha256: "sha-f",
							package: { medicalActs: [] },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};
			try {
				const reqE = state.loadServerCommerceMl("2026-08-01", "2026-08-31");
				await Promise.resolve();
				const reqF = state.loadServerCommerceMl("2026-09-01", "2026-09-30");
				await reqF;
				resolveJsonE?.();
				await reqE;
				state = hook.render({});
				assert.equal(state.generatedXml.includes("FRESH_F"), true);
				assert.equal(state.generatedXml.includes("STALE_JSON_E"), false);
				assert.equal(state.serverSha256, "sha-f");
			} finally {
				globalThis.fetch = prevFetchRace2;
			}
		} finally {
			hook.unmount();
			globalThis.fetch = prevFetch;
		}
	});
});
