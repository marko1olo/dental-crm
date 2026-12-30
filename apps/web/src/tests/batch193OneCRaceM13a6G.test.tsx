import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { useOneCExportModalState } from "../components/finance/one-c/useOneCExportModalState.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

function readRequestUrl(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

function createTrackedErrorResponse(
	status: number,
	bodyText: string,
): { readonly response: Response; getBodyReadCount: () => number } {
	let bodyReadCount = 0;
	const base = new Response(bodyText, {
		status,
		headers: { "Content-Type": "application/json" },
	});
	const origText = base.text.bind(base);
	const origJson = base.json.bind(base);
	Object.defineProperty(base, "text", {
		configurable: true,
		value: async () => {
			bodyReadCount += 1;
			return await origText();
		},
	});
	Object.defineProperty(base, "json", {
		configurable: true,
		value: async () => {
			bodyReadCount += 1;
			return await origJson();
		},
	});
	return {
		response: base,
		getBodyReadCount: () => bodyReadCount,
	};
}

function createFreshOkResponse(xmlMarker: string, sha256: string, itemName: string): Response {
	return new Response(
		JSON.stringify({
			data: {
				xml: `<КоммерческаяИнформация>${xmlMarker}</КоммерческаяИнформация>`,
				sha256,
				package: {
					medicalActs: [
						{
							totalKopecks: "450000",
							items: [{ id: `item-${sha256}`, name: itemName, priceKopecks: "450000", quantity: 1 }],
						},
					],
				},
			},
		}),
		{ status: 200, headers: { "Content-Type": "application/json" } },
	);
}

describe("Batch193: M13a/M13b/catch/finally race guards in useOneCExportModalState", () => {
	it("1. Stale 401/403/500 arriving AFTER fresh 200 OK is dropped before body read (kills M13a)", async () => {
		const prevFetch = globalThis.fetch;
		const resolvers: Array<(res: Response) => void> = [];

		globalThis.fetch = async (input) => {
			void readRequestUrl(input);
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
				clinicName: "Клиника Тест 193",
				clinicInn: "",
				clinicKpp: "",
				contractNumber: "",
				initialDoctorName: "",
			}),
		);

		try {
			for (const [idx, status] of [401, 403, 500].entries()) {
				const base = idx * 2;
				let state = hook.render({});
				const slowReq = state.loadServerCommerceMl(`2026-0${idx + 1}-01`, `2026-0${idx + 1}-28`);
				const freshReq = state.loadServerCommerceMl(`2026-0${idx + 4}-01`, `2026-0${idx + 4}-28`);

				const freshMarker = `FRESH_${status}`;
				const freshSha = `sha-fresh-${status}`;
				resolvers[base + 1]?.(createFreshOkResponse(freshMarker, freshSha, `Услуга ${status}`));
				await freshReq;

				state = hook.render({});
				assert.equal(state.generatedXml.includes(freshMarker), true);
				assert.equal(state.serverSha256, freshSha);
				assert.equal(state.serverExportError, null);
				assert.equal(state.serverExportLoading, false);

				const trackedErr = createTrackedErrorResponse(
					status,
					JSON.stringify({ message: `STALE_ERR_${status}` }),
				);
				resolvers[base]?.(trackedErr.response);
				await slowReq;

				state = hook.render({});
				assert.equal(
					trackedErr.getBodyReadCount(),
					0,
					`Stale HTTP ${status} response body must NOT be parsed after fresh 200 OK (M13a)`,
				);
				assert.equal(trackedErr.response.bodyUsed, false, `Stale HTTP ${status} bodyUsed must stay false`);
				assert.equal(state.serverExportError, null, `Stale HTTP ${status} must not overwrite error state`);
				assert.equal(state.generatedXml.includes(freshMarker), true);
				assert.equal(state.serverSha256, freshSha);
				assert.equal(state.effectiveItems.length, 1);
				assert.equal(state.serverExportLoading, false);
			}
		} finally {
			hook.unmount();
			globalThis.fetch = prevFetch;
		}
	});

	it("2. Stale 403 whose error body finishes reading AFTER fresh 200 OK is dropped (kills M13b)", async () => {
		const prevFetch = globalThis.fetch;
		const resolvers: Array<(res: Response) => void> = [];

		globalThis.fetch = async (input) => {
			void readRequestUrl(input);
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
				clinicName: "Клиника Тест 193",
				clinicInn: "",
				clinicKpp: "",
				contractNumber: "",
				initialDoctorName: "",
			}),
		);

		try {
			let state = hook.render({});
			let markTextReadStarted: (() => void) | undefined;
			const textReadStarted = new Promise<void>((resolve) => {
				markTextReadStarted = resolve;
			});
			let releaseSlowBody: (() => void) | undefined;
			const slowBodyPromise = new Promise<string>((resolve) => {
				releaseSlowBody = () => resolve(JSON.stringify({ message: "STALE_FORBIDDEN_LATE_BODY" }));
			});
			const slowErrRes = new Response(null, {
				status: 403,
				headers: { "Content-Type": "application/json" },
			});
			Object.defineProperty(slowErrRes, "text", {
				configurable: true,
				value: async () => {
					markTextReadStarted?.();
					return await slowBodyPromise;
				},
			});

			const slowReq = state.loadServerCommerceMl("2026-07-01", "2026-07-31");
			// Slow 403 headers arrive FIRST and we deterministically wait until readApiErrorMessage enters res.text()
			resolvers[0]?.(slowErrRes);
			await textReadStarted;

			const freshReq = state.loadServerCommerceMl("2026-08-01", "2026-08-31");
			resolvers[1]?.(createFreshOkResponse("FRESH_AUG", "sha-aug", "Услуга август"));
			await freshReq;

			releaseSlowBody?.();
			await slowReq;

			state = hook.render({});
			assert.equal(state.serverExportError, null);
			assert.equal(state.generatedXml.includes("FRESH_AUG"), true);
			assert.equal(state.serverSha256, "sha-aug");
			assert.equal(state.effectiveItems.length, 1);
		} finally {
			hook.unmount();
			globalThis.fetch = prevFetch;
		}
	});

	it("3. Stale network rejection after fresh 200 OK & stale 500 while newer request is pending (kills catch & finally guards)", async () => {
		const prevFetch = globalThis.fetch;
		const deferreds: Array<{
			resolve: (res: Response) => void;
			reject: (err: unknown) => void;
		}> = [];

		globalThis.fetch = async (input) => {
			void readRequestUrl(input);
			return await new Promise<Response>((resolve, reject) => {
				deferreds.push({ resolve, reject });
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
				clinicName: "Клиника Тест 193",
				clinicInn: "",
				clinicKpp: "",
				contractNumber: "",
				initialDoctorName: "",
			}),
		);

		try {
			// Part A: stale network reject after fresh 200 OK must not clear XML or set error
			let state = hook.render({});
			const staleRejectReq = state.loadServerCommerceMl("2026-09-01", "2026-09-30");
			const freshReq = state.loadServerCommerceMl("2026-10-01", "2026-10-31");
			deferreds[1]?.resolve(createFreshOkResponse("FRESH_OCT", "sha-oct", "Услуга октябрь"));
			await freshReq;
			deferreds[0]?.reject(new TypeError("Failed to fetch"));
			await staleRejectReq;

			state = hook.render({});
			assert.equal(state.serverExportError, null);
			assert.equal(state.generatedXml.includes("FRESH_OCT"), true);
			assert.equal(state.serverSha256, "sha-oct");

			// Part B: stale 500 resolving while newer request is still pending keeps loading=true and skips body read
			const stale500Req = state.loadServerCommerceMl("2026-11-01", "2026-11-30");
			const pendingFreshReq = state.loadServerCommerceMl("2026-12-01", "2026-12-31");
			const tracked500 = createTrackedErrorResponse(500, JSON.stringify({ message: "STALE_500" }));
			deferreds[2]?.resolve(tracked500.response);
			await stale500Req;

			state = hook.render({});
			assert.equal(tracked500.getBodyReadCount(), 0);
			assert.equal(state.serverExportLoading, true);
			assert.equal(state.serverExportError, null);

			deferreds[3]?.resolve(createFreshOkResponse("FRESH_DEC", "sha-dec", "Услуга декабрь"));
			await pendingFreshReq;
			state = hook.render({});
			assert.equal(state.serverExportLoading, false);
			assert.equal(state.generatedXml.includes("FRESH_DEC"), true);
			assert.equal(state.serverSha256, "sha-dec");
		} finally {
			hook.unmount();
			globalThis.fetch = prevFetch;
		}
	});
});
