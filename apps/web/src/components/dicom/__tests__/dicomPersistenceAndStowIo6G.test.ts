/**
 * dicomPersistenceAndStowIo6G.test.ts — 6G boundary & I/O failure tests
 * for demined DICOM persistenceApi and dicomStowUploader modules.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	loadCtPlanningMarkup,
	saveCtPlanningMarkup,
} from "../ctPlanning/persistenceApi";
import { emptyCtPlanningMarkup, type CtPlanningMarkup } from "../ctPlanning/types";
import {
	purgeDicomImageLoader,
	uploadDicomFileToStow,
} from "../archiveUploader/dicomStowUploader";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function makeNonEmptyMarkup(): CtPlanningMarkup {
	return {
		splinePoints: [
			{ x: 10, y: 20, z: 30 },
			{ x: 15, y: 25, z: 35 },
		],
		nervePoints: [],
		implants: [],
	};
}

describe("DICOM ctPlanning/persistenceApi & dicomStowUploader (6G I/O Guards)", () => {
	it("refuses empty markup save synchronously without issuing a network request", async () => {
		let fetchCalled = false;
		globalThis.fetch = async () => {
			fetchCalled = true;
			return new Response("{}", { status: 200 });
		};

		const outcome = await saveCtPlanningMarkup("patient-1", "1.2.3.4", emptyCtPlanningMarkup());
		assert.equal(fetchCalled, false);
		assert.equal(outcome.status, "refused");
		if (outcome.status === "refused") {
			assert.ok(outcome.message.includes("Разметка пуста"));
		}
	});

	it("returns localized refusal on save network rejection instead of throwing", async () => {
		globalThis.fetch = async () => {
			throw new Error("ECONNREFUSED");
		};

		const outcome = await saveCtPlanningMarkup("patient-1", "1.2.3.4", makeNonEmptyMarkup());
		assert.equal(outcome.status, "refused");
		if (outcome.status === "refused") {
			assert.ok(outcome.message.includes("сервер не ответил"));
		}
	});

	it("handles HTTP 500 with corrupted non-JSON body on save and load cleanly", async () => {
		globalThis.fetch = async () =>
			new Response("<html>502 Bad Gateway</html>", {
				status: 502,
				headers: { "Content-Type": "text/html" },
			});

		const saveOutcome = await saveCtPlanningMarkup("patient-1", "1.2.3.4", makeNonEmptyMarkup());
		assert.equal(saveOutcome.status, "refused");
		if (saveOutcome.status === "refused") {
			assert.ok(saveOutcome.message.includes("не смог её записать"));
		}

		const loadOutcome = await loadCtPlanningMarkup("patient-1", "1.2.3.4");
		assert.equal(loadOutcome.status, "refused");
		if (loadOutcome.status === "refused") {
			assert.ok(loadOutcome.message.includes("сервер ответил ошибкой"));
		}
	});

	it("extracts localized Russian refusal message on 403/409 JSON error responses", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Сеанс врача завершён — войдите заново" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			});

		const outcome = await loadCtPlanningMarkup("patient-1", "1.2.3.4");
		assert.equal(outcome.status, "refused");
		if (outcome.status === "refused") {
			assert.equal(outcome.message, "Сеанс врача завершён — войдите заново");
		}
	});

	it("tolerates malformed HTTP 200 payload shapes in loadCtPlanningMarkup without TypeError", async () => {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ planning: "not-an-object" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const outcome = await loadCtPlanningMarkup("patient-1", "1.2.3.4");
		assert.equal(outcome.status, "loaded");
		if (outcome.status === "loaded") {
			assert.equal(outcome.hadRow, true);
			assert.deepEqual(outcome.markup, emptyCtPlanningMarkup());
		}

		globalThis.fetch = async () =>
			new Response("null", {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const nullOutcome = await loadCtPlanningMarkup("patient-1", "1.2.3.4");
		assert.equal(nullOutcome.status, "loaded");
		if (nullOutcome.status === "loaded") {
			assert.equal(nullOutcome.hadRow, false);
			assert.deepEqual(nullOutcome.markup, emptyCtPlanningMarkup());
		}
	});

	it("uploadDicomFileToStow handles network failures, non-OK statuses, and valid uploads with Idempotency-Key", async () => {
		const sampleBlob = new Blob([new Uint8Array([0x44, 0x49, 0x43, 0x4d])]);

		globalThis.fetch = async () => {
			throw new Error("Network down");
		};
		assert.equal(await uploadDicomFileToStow(sampleBlob, "p-1", "d-1"), false);

		globalThis.fetch = async () => new Response("Unavailable", { status: 503 });
		assert.equal(await uploadDicomFileToStow(sampleBlob, "p-1", "d-1"), false);

		let capturedUrl = "";
		let capturedIdempotency = "";
		let capturedContentType = "";
		globalThis.fetch = async (input, init) => {
			capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const hdrs = new Headers(init?.headers);
			capturedIdempotency = hdrs.get("Idempotency-Key") ?? "";
			capturedContentType = hdrs.get("Content-Type") ?? "";
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};

		const ok = await uploadDicomFileToStow(sampleBlob, "pat-9", "doc-3");
		assert.equal(ok, true);
		assert.ok(capturedUrl.includes("/api/dicomweb/studies?patientId=pat-9&doctorId=doc-3"));
		assert.equal(capturedContentType, "application/dicom");
		assert.ok(capturedIdempotency.length > 0);
	});

	it("purgeDicomImageLoader returns void before loader init and uploadDicomFileToStow omits empty params and forwards DICOM bytes", async () => {
		assert.equal(purgeDicomImageLoader(), undefined);

		let capturedUrl = "";
		let capturedByteLength = 0;
		globalThis.fetch = async (input, init) => {
			capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (init?.body instanceof ArrayBuffer) {
				capturedByteLength = init.body.byteLength;
			}
			return new Response(JSON.stringify({ ok: true }), { status: 201 });
		};

		const ok = await uploadDicomFileToStow(new Blob([new Uint8Array([0x44, 0x49, 0x43, 0x4d])]), null, null);
		assert.equal(ok, true);
		assert.equal(capturedUrl, "/api/dicomweb/studies");
		assert.equal(capturedByteLength, 4);
	});
});
