import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage";
import {
	fetchBraveryDiplomasApi,
	fetchParentMemosApi,
	fetchPediatricIndicesApi,
	fetchPediatricPresetsApi,
	formatPediatricApiError,
	isIgnorableHydrationStatus,
	mergePediatricPresetsWithServer,
	saveBraveryDiplomaApi,
	saveParentMemoApi,
} from "../pediatricApi";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createMemoryStorage(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, val: string) => {
			store.set(key, val);
		},
		removeItem: (key: string) => {
			store.delete(key);
		},
		clear: () => {
			store.clear();
		},
		key: (idx: number) => Array.from(store.keys())[idx] ?? null,
		get length() {
			return store.size;
		},
	};
}

interface CapturedCall {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
	readonly signal: AbortSignal | null;
}

function normalizeHeaders(input: RequestInit["headers"]): Record<string, string> {
	const out: Record<string, string> = {};
	if (!input) return out;
	if (input instanceof Headers) {
		input.forEach((v, k) => {
			out[k.toLowerCase()] = v;
		});
		return out;
	}
	if (Array.isArray(input)) {
		for (const [k, v] of input) out[k.toLowerCase()] = v;
		return out;
	}
	for (const [k, v] of Object.entries(input)) {
		if (typeof v === "string") out[k.toLowerCase()] = v;
	}
	return out;
}

describe("pediatricApi — canonical GET/POST contracts and safety guards", () => {
	const origFetch = globalThis.fetch;
	const origLocalStorage = globalThis.localStorage;
	let calls: CapturedCall[] = [];

	beforeEach(() => {
		calls = [];
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: createMemoryStorage({
				[DENTE_CLINIC_TOKEN_KEY]: "clinic-tok-123",
				[DENTE_STAFF_TOKEN_KEY]: "staff-tok-456",
			}),
		});
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: origLocalStorage,
		});
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
	});

	function stubFetch(handler: (call: CapturedCall) => Response) {
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const captured: CapturedCall = {
				url,
				method: (init?.method ?? "GET").toUpperCase(),
				headers: normalizeHeaders(init?.headers),
				body: typeof init?.body === "string" ? init.body : null,
				signal: init?.signal ?? null,
			};
			calls.push(captured);
			return handler(captured);
		}) as typeof fetch;
	}

	it("fetches bravery diplomas with staff Authorization header, AbortSignal, and validates payload", async () => {
		const controller = new AbortController();
		stubFetch(() =>
			new Response(
				JSON.stringify({
					success: true,
					diplomas: [
						{
							id: "01950000-0000-7000-8000-000000000001",
							patientId: "01950000-0000-7000-8000-000000000010",
							diplomaNumber: "ДИПЛОМ-ГЕРОЙ-2026-ABCDEF",
							patientName: "Миша Смирнов",
							patientAgeYears: 6,
							doctorName: "Иванова А.П.",
							clinicName: "DENTE",
							awardReasonRu: "За смелость на приёме",
							awardedDateIso: "2026-12-21T10:00:00.000Z",
							issueDateRu: "21 декабря 2026 г.",
							createdAt: "2026-12-21T10:00:00.000Z",
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
		);

		const list = await fetchBraveryDiplomasApi("01950000-0000-7000-8000-000000000010", controller.signal);
		assert.equal(list.length, 1);
		assert.equal(list[0]?.diplomaNumber, "ДИПЛОМ-ГЕРОЙ-2026-ABCDEF");
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.method, "GET");
		assert.equal(calls[0]?.url, "/api/patients/01950000-0000-7000-8000-000000000010/pediatric/bravery-diploma");
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-tok-456");
		assert.equal(calls[0]?.signal, controller.signal);
	});

	it("falls back to clinicToken when staffToken is absent", async () => {
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: createMemoryStorage({
				[DENTE_CLINIC_TOKEN_KEY]: "clinic-only-token",
			}),
		});
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();

		stubFetch(() =>
			new Response(JSON.stringify({ success: true, memos: [] }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);

		const memos = await fetchParentMemosApi("pat id/1");
		assert.deepEqual(memos, []);
		assert.equal(calls[0]?.url, "/api/patients/pat%20id%2F1/pediatric/parent-memo");
		assert.equal(calls[0]?.headers.authorization, "Bearer clinic-only-token");
	});

	it("sends Idempotency-Key UUIDv7 on POST bravery-diploma and parent-memo", async () => {
		stubFetch((call) => {
			if (call.url.endsWith("/bravery-diploma")) {
				return new Response(
					JSON.stringify({
						success: true,
						diploma: {
							id: "01950000-0000-7000-8000-000000000002",
							patientId: "01950000-0000-7000-8000-000000000010",
							diplomaNumber: "ДИПЛОМ-ГЕРОЙ-2026-111111",
							patientName: "Алиса",
							doctorName: "Врач",
							clinicName: "DENTE",
							awardReasonRu: "За храбрость",
							awardedDateIso: "2026-12-21T10:00:00.000Z",
							issueDateRu: "21 декабря 2026 г.",
							createdAt: "2026-12-21T10:00:00.000Z",
						},
					}),
					{ status: 201, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					success: true,
					memo: {
						id: "01950000-0000-7000-8000-000000000003",
						patientId: "01950000-0000-7000-8000-000000000010",
						memoNumber: "ПАМЯТКА-РОДИТЕЛЯМ-2026-222222",
						patientName: "Алиса",
						doctorName: "Врач",
						clinicName: "DENTE",
						franklRating: 4,
						memoText: "Текст памятки",
						issuedDateIso: "2026-12-21T10:00:00.000Z",
						issueDateRu: "21 декабря 2026 г.",
						createdAt: "2026-12-21T10:00:00.000Z",
					},
				}),
				{ status: 201, headers: { "content-type": "application/json" } },
			);
		});

		const diploma = await saveBraveryDiplomaApi("01950000-0000-7000-8000-000000000010", {
			patientName: "Алиса",
			awardReasonRu: "За храбрость",
		});
		const memo = await saveParentMemoApi("01950000-0000-7000-8000-000000000010", {
			patientName: "Алиса",
			memoText: "Текст памятки",
			franklRating: 4,
		});

		assert.equal(diploma.id, "01950000-0000-7000-8000-000000000002");
		assert.equal(memo.id, "01950000-0000-7000-8000-000000000003");
		assert.equal(calls[0]?.method, "POST");
		assert.ok(UUID_RE.test(calls[0]?.headers["idempotency-key"] ?? ""));
		assert.equal(calls[1]?.method, "POST");
		assert.ok(UUID_RE.test(calls[1]?.headers["idempotency-key"] ?? ""));
	});

	it("fetches and merges pediatric presets while preserving local visual metadata", async () => {
		stubFetch(() =>
			new Response(
				JSON.stringify({
					success: true,
					count: 1,
					presets: [
						{
							id: "caries_primary",
							titleRu: "Лечение кариеса (обновлённый)",
							shortLabelRu: "Кариес (СИЦ)",
							subtitleRu: "Новое описание",
							diagnosisIcd10: "K02.1",
							diagnosisNameRu: "Кариес дентина (K02.1)",
							serviceCode: "A16.07.002.001",
							serviceName: "Пломба",
							materials: ["СИЦ Fuji IX"],
							defaultMaterial: "СИЦ Fuji IX",
							defaultSurfaces: ["O"],
							allowsSurfaces: true,
							defaultToothFindingState: "Filled",
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
		);

		const serverPresets = await fetchPediatricPresetsApi();
		assert.equal(serverPresets.length, 1);
		assert.equal(calls[0]?.url, "/api/pediatric/presets");
		assert.equal(calls[0]?.method, "GET");

		const local = [
			{
				id: "caries_primary",
				titleRu: "Старое",
				shortLabelRu: "Старое",
				subtitleRu: "Старое",
				diagnosisIcd10: "K02.1",
				diagnosisNameRu: "Старое",
				serviceCode: "OLD",
				serviceName: "Старое",
				materials: ["Old"],
				defaultMaterial: "Old",
				defaultSurfaces: ["M"],
				allowsSurfaces: false,
				defaultToothFindingState: "Watch" as const,
				colorTheme: "keep-me",
			},
		];
		const merged = mergePediatricPresetsWithServer(local, serverPresets);
		assert.equal(merged[0]?.titleRu, "Лечение кариеса (обновлённый)");
		assert.equal(merged[0]?.serviceCode, "A16.07.002.001");
		assert.equal(merged[0]?.allowsSurfaces, true);
		assert.equal(merged[0]?.colorTheme, "keep-me");
	});

	it("rejects malformed payloads and sanitizes 500/SQL/UUID server leaks", async () => {
		stubFetch(() =>
			new Response(JSON.stringify({ message: "SQLSTATE 22P02 invalid UUID syntax" }), {
				status: 500,
				headers: { "content-type": "application/json" },
			}),
		);

		await assert.rejects(
			() => fetchBraveryDiplomasApi("01950000-0000-7000-8000-000000000010"),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 500);
				assert.equal(isIgnorableHydrationStatus(err), false);
				const safe = formatPediatricApiError(err, "Не удалось загрузить прошлый диплом.");
				assert.equal(safe, "Не удалось загрузить прошлый диплом.");
				assert.equal(/SQL|UUID|500|HTTP/i.test(safe), false);
				return true;
			},
		);

		assert.equal(isIgnorableHydrationStatus(new HttpResponseError("InvalidPatientId", 400)), false);
		assert.equal(isIgnorableHydrationStatus(new HttpResponseError("PatientNotFound", 404)), true);

		stubFetch(() =>
			new Response(JSON.stringify({ success: true, diplomas: "not-an-array" }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		await assert.rejects(
			() => fetchBraveryDiplomasApi("01950000-0000-7000-8000-000000000010"),
			(err: unknown) => err instanceof HttpResponseError,
		);
	});

	it("fetches pediatric caries & hygiene indices with clinical auth headers and rejects 403/malformed payloads", async () => {
		stubFetch(() =>
			new Response(
				JSON.stringify({
					success: true,
					dentitionType: "mixed",
					indices: {
						permanent: { kpuZ: 2, kpuP: 3, c: 1, p: 1, u: 0 },
						primary: {
							kp: 3,
							kpSurfaces: 4,
							c: 2,
							p: 1,
							prematurelyExtracted: 0,
							surfacesC: 3,
							surfacesP: 1,
						},
						totalMixedIndex: 5,
						cariesActivity: "medium",
						fedorovVolodkina: {
							score: 1.8,
							ratingText: "Удовлетворительная гигиена",
							evaluation: "moderate",
							isOptimal: false,
						},
					},
					counts: {
						primaryTeethCataloged: 12,
						permanentTeethCataloged: 4,
					},
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
		);

		const dto = await fetchPediatricIndicesApi("01950000-0000-7000-8000-000000000010");
		assert.equal(dto.dentitionType, "mixed");
		assert.equal(dto.indices.primary.kp, 3);
		assert.equal(dto.indices.fedorovVolodkina.score, 1.8);
		assert.equal(calls[0]?.method, "GET");
		assert.equal(
			calls[0]?.url,
			"/api/patients/01950000-0000-7000-8000-000000000010/pediatric/indices",
		);
		assert.equal(calls[0]?.headers.authorization, "Bearer staff-tok-456");

		stubFetch(() =>
			new Response(JSON.stringify({ error: "PermissionDenied" }), {
				status: 403,
				headers: { "content-type": "application/json" },
			}),
		);
		await assert.rejects(
			() => fetchPediatricIndicesApi("01950000-0000-7000-8000-000000000010"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});
});
