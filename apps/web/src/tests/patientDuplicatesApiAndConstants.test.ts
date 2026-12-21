import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as PreferenceHelpers from "../appHelpers/preferenceHelpers.js";
import * as ImagingViewerHelpers from "../appHelpers/imagingModules/imagingViewerHelpers.js";
import * as ClinicalConstants from "../constants/clinicalConstants.js";
import * as MigrationConstants from "../constants/migrationConstants.js";
import * as DocumentFormatters from "../helpers/documentFormatters.js";
import * as SpeechHelpers from "../helpers/speechHelpers.js";
import * as ImagingDraftConstants from "../utils/commonHelpers/imagingDraft/constants.js";
import {
	dismissDuplicatePair,
	fetchDuplicateReport,
	fetchDuplicatesForPatient,
	mergeDuplicatePair,
	otherSideOf,
	type DuplicateCandidate,
	type DuplicateReport,
} from "../lib/patientDuplicatesApi.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";

function makeCandidate(overrides?: Partial<DuplicateCandidate>): DuplicateCandidate {
	return {
		leftPatientId: "00000000-0000-4000-8000-000000000001",
		leftName: "Иванов Иван Иванович",
		left: {
			patientId: "00000000-0000-4000-8000-000000000001",
			fullName: "Иванов Иван Иванович",
			phone: "+79001112233",
			birthDate: "1990-05-10",
			email: null,
			snils: null,
		},
		rightPatientId: "00000000-0000-4000-8000-000000000002",
		rightName: "Иванов Иван",
		right: {
			patientId: "00000000-0000-4000-8000-000000000002",
			fullName: "Иванов Иван",
			phone: "+79001112233",
			birthDate: null,
			email: "ivan@example.com",
		},
		reason: "same_phone_and_surname",
		confidence: 0.72,
		explanation: "Совпал телефон и фамилия.",
		caution: "Сверьте дату рождения.",
		...overrides,
	};
}

async function withMockFetch(
	handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
	fn: () => Promise<void>,
): Promise<void> {
	const originalFetch = globalThis.fetch;
	globalThis.fetch = handler;
	try {
		await fn();
	} finally {
		globalThis.fetch = originalFetch;
	}
}

describe("Deduplicated constant dictionaries share SSOT identity without TDZ", () => {
	test("aiJobKind dictionaries resolve strictly === across ClinicalConstants, PreferenceHelpers, SpeechHelpers, and ImagingDraft", () => {
		assert.strictEqual(
			PreferenceHelpers.aiJobKindPreferenceValues,
			ClinicalConstants.aiJobKindPreferenceValues,
		);
		assert.strictEqual(
			PreferenceHelpers.aiJobKindLabels,
			ClinicalConstants.aiJobKindLabels,
		);
		assert.strictEqual(
			SpeechHelpers.aiJobKindPreferenceValues,
			ClinicalConstants.aiJobKindPreferenceValues,
		);
		assert.strictEqual(
			SpeechHelpers.aiJobKindLabels,
			ClinicalConstants.aiJobKindLabels,
		);
		assert.strictEqual(
			ImagingDraftConstants.aiJobKindPreferenceValues,
			ClinicalConstants.aiJobKindPreferenceValues,
		);
		assert.strictEqual(
			ImagingDraftConstants.aiJobKindLabels,
			ClinicalConstants.aiJobKindLabels,
		);

		assert.equal(SpeechHelpers.isAiJobKind("voice_transcription"), true);
		assert.equal(SpeechHelpers.isAiJobKind("unknown_job"), false);
		assert.equal(PreferenceHelpers.isAiJobKind("paper_ocr"), true);
		assert.equal(PreferenceHelpers.isAiJobKind(null), false);
	});

	test("import/ingestion dictionaries resolve strictly === across ImagingViewerHelpers, MigrationConstants, ImagingDraft, and DocumentFormatters", () => {
		assert.strictEqual(
			MigrationConstants.smartImportModeLabels,
			ImagingViewerHelpers.smartImportModeLabels,
		);
		assert.strictEqual(
			MigrationConstants.importSourceLabels,
			ImagingViewerHelpers.importSourceLabels,
		);
		assert.strictEqual(
			MigrationConstants.ingestionTargetLabels,
			ImagingViewerHelpers.ingestionTargetLabels,
		);
		assert.strictEqual(
			ImagingDraftConstants.smartImportModeLabels,
			ImagingViewerHelpers.smartImportModeLabels,
		);
		assert.strictEqual(
			ImagingDraftConstants.importSourceLabels,
			ImagingViewerHelpers.importSourceLabels,
		);
		assert.strictEqual(
			ImagingDraftConstants.ingestionTargetLabels,
			ImagingViewerHelpers.ingestionTargetLabels,
		);
		assert.strictEqual(
			DocumentFormatters.importSourceLabels,
			ImagingViewerHelpers.importSourceLabels,
		);
		assert.strictEqual(
			DocumentFormatters.ingestionTargetLabels,
			ImagingViewerHelpers.ingestionTargetLabels,
		);

		assert.equal(DocumentFormatters.isImportSourceKind("csv_text"), true);
		assert.equal(DocumentFormatters.isImportSourceKind("not_a_source"), false);
		assert.equal(DocumentFormatters.isDocumentIngestionTarget("imaging"), true);
		assert.equal(DocumentFormatters.isDocumentIngestionTarget("bad_target"), false);
	});
});

describe("patientDuplicatesApi runtime Zod contract validation", () => {
	test("fetchDuplicateReport accepts valid backend payload including optional snils and empty list", async () => {
		const emptyReport: DuplicateReport = {
			candidates: [],
			examinedPatients: 0,
			dismissedPairs: 0,
			note: "Дублей не найдено.",
		};
		await withMockFetch(
			async () =>
				new Response(JSON.stringify(emptyReport), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			async () => {
				const actual = await fetchDuplicateReport({});
				assert.deepEqual(actual, emptyReport);
			},
		);

		const candidate = makeCandidate();
		const report: DuplicateReport = {
			candidates: [candidate],
			examinedPatients: 14,
			dismissedPairs: 2,
			note: "Сводка проверки дублей.",
		};
		let capturedAuth: string | null = null;
		let capturedUrl = "";

		await withMockFetch(
			async (input, init) => {
				capturedUrl = String(input);
				capturedAuth = new Headers(init?.headers).get("Authorization");
				return new Response(JSON.stringify(report), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
			async () => {
				const actual = await fetchDuplicateReport({ Authorization: "Bearer test-token" });
				assert.equal(capturedUrl, "/api/patients/duplicates");
				assert.equal(capturedAuth, "Bearer test-token");
				assert.deepEqual(actual, report);
			},
		);
	});

	test("fetchDuplicateReport rejects 403, 500 non-JSON, corrupt 200 JSON, and invalid schemas", async () => {
		await withMockFetch(
			async () =>
				new Response(JSON.stringify({ message: "Недостаточно прав" }), {
					status: 403,
					headers: { "content-type": "application/json" },
				}),
			async () => {
				await assert.rejects(
					() => fetchDuplicateReport({}),
					(err: unknown) =>
						err instanceof HttpResponseError &&
						err.status === 403 &&
						err.message === "Недостаточно прав",
				);
			},
		);

		await withMockFetch(
			async () => new Response("<html>Bad Gateway</html>", { status: 500 }),
			async () => {
				await assert.rejects(
					() => fetchDuplicateReport({}),
					(err: unknown) =>
						err instanceof HttpResponseError &&
						err.status === 500 &&
						err.message === "Сервер ответил 500",
				);
			},
		);

		await withMockFetch(
			async () => new Response("{broken-json", { status: 200 }),
			async () => {
				await assert.rejects(
					() => fetchDuplicateReport({}),
					(err: unknown) =>
						err instanceof HttpResponseError &&
						err.status === 200 &&
						err.message.includes("Не удалось прочитать ответ сервера"),
				);
			},
		);

		const badSchemas: unknown[] = [
			null,
			{ candidates: [], examinedPatients: -1, dismissedPairs: 0, note: "bad" },
			{ candidates: [makeCandidate({ confidence: 1.5 })], examinedPatients: 2, dismissedPairs: 0, note: "bad" },
			{
				candidates: [{ ...makeCandidate(), reason: "invented_reason" }],
				examinedPatients: 2,
				dismissedPairs: 0,
				note: "bad",
			},
			{ candidates: "not-an-array", examinedPatients: 2, dismissedPairs: 0, note: "bad" },
		];

		for (const payload of badSchemas) {
			await withMockFetch(
				async () =>
					new Response(JSON.stringify(payload), {
						status: 200,
						headers: { "content-type": "application/json" },
					}),
				async () => {
					await assert.rejects(
						() => fetchDuplicateReport({}),
						(err: unknown) =>
							err instanceof HttpResponseError &&
							err.status === 200 &&
							err.message.includes("неожиданном формате"),
					);
				},
			);
		}
	});

	test("fetchDuplicatesForPatient encodes id and validates response contract", async () => {
		const candidate = makeCandidate();
		let requestedUrl = "";
		await withMockFetch(
			async (input) => {
				requestedUrl = String(input);
				return new Response(
					JSON.stringify({
						patientId: candidate.leftPatientId,
						candidates: [candidate],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			},
			async () => {
				const list = await fetchDuplicatesForPatient("id/with space", {});
				assert.equal(requestedUrl, "/api/patients/id%2Fwith%20space/duplicates");
				assert.deepEqual(list, [candidate]);
			},
		);

		await withMockFetch(
			async () =>
				new Response(JSON.stringify({ candidates: [candidate] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			async () => {
				await assert.rejects(
					() => fetchDuplicatesForPatient(candidate.leftPatientId, {}),
					(err: unknown) =>
						err instanceof HttpResponseError &&
						err.message.includes("неожиданном формате"),
				);
			},
		);

		await withMockFetch(
			async () =>
				new Response(JSON.stringify({ message: "Пациент не найден" }), {
					status: 404,
					headers: { "content-type": "application/json" },
				}),
			async () => {
				await assert.rejects(
					() => fetchDuplicatesForPatient("missing", {}),
					(err: unknown) =>
						err instanceof HttpResponseError && err.status === 404,
				);
			},
		);
	});

	test("mergeDuplicatePair maps ids, sets idempotency headers, and rejects invalid success payloads", async () => {
		let capturedMethod = "";
		let capturedBody = "";
		let idemp = "";
		let xIdemp = "";

		await withMockFetch(
			async (_input, init) => {
				capturedMethod = init?.method ?? "";
				capturedBody = typeof init?.body === "string" ? init.body : "";
				const hdrs = new Headers(init?.headers);
				idemp = hdrs.get("Idempotency-Key") ?? "";
				xIdemp = hdrs.get("X-Idempotency-Key") ?? "";
				return new Response(
					JSON.stringify({
						success: true,
						ok: true,
						primaryPatientId: "p-keep",
						mergedPatientId: "p-merge",
						movedRows: { visits: 2 },
						droppedConflicts: {},
						filledFields: ["email"],
						summary: "Карточки объединены, перенесено записей: 2.",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			},
			async () => {
				const result = await mergeDuplicatePair(
					{
						keepPatientId: "p-keep",
						mergePatientId: "p-merge",
						reason: "Дубль при импорте",
						idempotencyKey: "0194f000-0000-7000-8000-000000000001",
					},
					{ Authorization: "Bearer staff" },
				);
				assert.equal(capturedMethod, "POST");
				assert.equal(idemp, "0194f000-0000-7000-8000-000000000001");
				assert.equal(xIdemp, "0194f000-0000-7000-8000-000000000001");
				assert.deepEqual(JSON.parse(capturedBody), {
					primaryPatientId: "p-keep",
					duplicatePatientId: "p-merge",
					reason: "Дубль при импорте",
				});
				assert.equal(result.summary, "Карточки объединены, перенесено записей: 2.");
			},
		);

		await withMockFetch(
			async () =>
				new Response(
					JSON.stringify({ success: false, summary: "Сбой" }),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
			async () => {
				await assert.rejects(
					() =>
						mergeDuplicatePair(
							{ keepPatientId: "p-1", mergePatientId: "p-2" },
							{},
						),
					(err: unknown) => err instanceof HttpResponseError,
				);
			},
		);

		await withMockFetch(
			async () =>
				new Response(
					JSON.stringify({ message: "Карточка уже архивирована" }),
					{ status: 409, headers: { "content-type": "application/json" } },
				),
			async () => {
				await assert.rejects(
					() =>
						mergeDuplicatePair(
							{ keepPatientId: "p-1", mergePatientId: "p-2" },
							{},
						),
					(err: unknown) =>
						err instanceof HttpResponseError &&
						err.status === 409 &&
						err.message === "Карточка уже архивирована",
				);
			},
		);
	});

	test("dismissDuplicatePair validates response and rejects explicit ok:false or missing message", async () => {
		await withMockFetch(
			async () =>
				new Response(
					JSON.stringify({
						ok: true,
						message: "Пара помечена как разные люди и больше не предлагается.",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
			async () => {
				const res = await dismissDuplicatePair(
					{ leftPatientId: "a", rightPatientId: "b" },
					{},
				);
				assert.equal(
					res.message,
					"Пара помечена как разные люди и больше не предлагается.",
				);
			},
		);

		for (const bad of [{ ok: false, message: "err" }, { ok: true }, { message: "" }]) {
			await withMockFetch(
				async () =>
					new Response(JSON.stringify(bad), {
						status: 200,
						headers: { "content-type": "application/json" },
					}),
				async () => {
					await assert.rejects(
						() =>
							dismissDuplicatePair(
								{ leftPatientId: "a", rightPatientId: "b" },
								{},
							),
						(err: unknown) => err instanceof HttpResponseError,
					);
				},
			);
		}
	});

	test("otherSideOf returns opposite patient side", () => {
		const candidate = makeCandidate();
		assert.strictEqual(otherSideOf(candidate, candidate.leftPatientId), candidate.right);
		assert.strictEqual(otherSideOf(candidate, candidate.rightPatientId), candidate.left);
	});
});
