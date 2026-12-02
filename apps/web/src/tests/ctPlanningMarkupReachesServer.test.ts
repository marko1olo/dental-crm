import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CT_PLANNING_LOAD_PATH,
	CT_PLANNING_SAVE_URL,
	ctPlanningLoadUrl,
	ctPlanningMarkupIsEmpty,
	ctPlanningSaveBody,
	loadCtPlanningMarkup,
	parseCtPlanningMarkup,
	saveCtPlanningMarkup,
	worldTriple,
} from "../components/dicom/ctPlanningPersistence.js";
import { CbctMprImplantStudioModal } from "../components/radiology/CbctMprImplantStudioModal.js";

/**
 * РАЗМЕТКА ПЛАНИРОВАНИЯ ИМПЛАНТАЦИИ ДОХОДИТ ДО СЕРВЕРА — И С ЗАГОЛОВКАМИ.
 *
 * Запуск (из apps/web):
 *   node --import tsx --import ./testCssStub.mjs --test \
 *     src/tests/ctPlanningMarkupReachesServer.test.ts
 */

const CLINIC_TOKEN = "clinic-token-ct-planning-0001";
const STAFF_TOKEN = "staff-token-ct-planning-0001";
const PATIENT_ID = "c7000000-0000-4000-8000-00000000e001";
const STUDY_UID = "1.2.840.113619.2.55.3.604688.9.1755193200.1";

before(() => {
	const store = new Map<string, string>([
		["dente_clinic_token", CLINIC_TOKEN],
		["dente_staff_token", STAFF_TOKEN],
	]);
	const storage = {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => void store.set(key, value),
		removeItem: (key: string) => void store.delete(key),
		clear: () => void store.clear(),
	};
	Reflect.set(globalThis, "localStorage", storage);
	if (typeof Reflect.get(globalThis, "window") === "undefined") {
		Reflect.set(globalThis, "window", {
			location: { origin: "https://crm.example.ru", search: "", hash: "" },
			localStorage: storage,
		});
	}
});

interface CapturedRequest {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: unknown;
}

async function capturedRequestOf<T>(
	run: () => Promise<T>,
	response: { status?: number; body?: unknown } = {},
): Promise<{ requests: CapturedRequest[]; result: T }> {
	const realFetch = globalThis.fetch;
	const requests: CapturedRequest[] = [];
	let result: T;

	const mockFetch: typeof globalThis.fetch = async (input, init) => {
		const headers: Record<string, string> = {};
		new Headers(init?.headers ?? {}).forEach((value, key) => {
			headers[key.toLowerCase()] = value;
		});
		requests.push({
			url: typeof input === "string" ? input : String(input),
			method: init?.method ?? "GET",
			headers,
			body:
				typeof init?.body === "string"
					? JSON.parse(init.body)
					: (init?.body ?? null),
		});
		return new Response(JSON.stringify(response.body ?? { success: true }), {
			status: response.status ?? 200,
			headers: { "content-type": "application/json" },
		});
	};
	globalThis.fetch = mockFetch;

	try {
		result = await run();
	} finally {
		globalThis.fetch = realFetch;
	}
	return { requests, result };
}

const MARKUP = {
	splinePoints: [
		{ x: -31.457, y: 12.004, z: -48.5 },
		{ x: 33.0625, y: 9.5, z: -48.5 },
	],
	nervePoints: [],
	implants: [
		{
			id: "impl-36",
			fdiCode: "36",
			diameter: 4,
			length: 10,
			startWorld: [10, 20, -50] as [number, number, number],
			endWorld: [10, 20, -60] as [number, number, number],
			boneDensity: { averageHU: 650, classification: "D2" },
			distanceToNerve: 2.236,
		},
	],
};

describe("разметка планирования имплантации уходит на сервер по нужному адресу и с токеном", () => {
	test("сохранение бьёт в канонический /api/imaging/planning/save методом POST", async () => {
		assert.equal(CT_PLANNING_SAVE_URL, "/api/imaging/planning/save");

		const { requests, result } = await capturedRequestOf(() =>
			saveCtPlanningMarkup(PATIENT_ID, STUDY_UID, MARKUP),
		);
		assert.equal(requests.length, 1);
		const request = requests[0];
		assert.ok(request);
		assert.equal(request.url, CT_PLANNING_SAVE_URL);
		assert.equal(request.method, "POST");
		assert.equal(result.status, "saved");
	});

	test("запрос сохранения несёт токены кабинета и сотрудника", async () => {
		const { requests } = await capturedRequestOf(() =>
			saveCtPlanningMarkup(PATIENT_ID, STUDY_UID, MARKUP),
		);
		const headers = requests[0]?.headers ?? {};

		assert.equal(headers["x-dente-clinic-token"], CLINIC_TOKEN);
		assert.equal(headers["x-dente-staff-token"], STAFF_TOKEN);
		assert.equal(headers.authorization, `Bearer ${STAFF_TOKEN}`);
		assert.match(String(headers["content-type"] ?? ""), /application\/json/);
	});

	test("в теле уходят ровно те поля, которые разбирает сервер", async () => {
		const { requests } = await capturedRequestOf(() =>
			saveCtPlanningMarkup(PATIENT_ID, STUDY_UID, MARKUP),
		);
		const body = requests[0]?.body;
		assert.ok(body && typeof body === "object" && !Array.isArray(body));
		const payload: Record<string, unknown> = Object.fromEntries(Object.entries(body));

		assert.deepEqual(
			Object.keys(payload).sort(),
			[
				"implantsJson",
				"nervePointsJson",
				"patientId",
				"splinePointsJson",
				"studyInstanceUid",
			],
			"состав тела запроса разошёлся со схемой сервера",
		);
		assert.equal(payload.patientId, PATIENT_ID);
		assert.equal(payload.studyInstanceUid, STUDY_UID);
		assert.equal(typeof payload.splinePointsJson, "string");
		assert.equal(typeof payload.nervePointsJson, "string");
		assert.equal(typeof payload.implantsJson, "string");
		assert.deepEqual(
			JSON.parse(String(payload.splinePointsJson)),
			MARKUP.splinePoints,
		);
		assert.deepEqual(JSON.parse(String(payload.implantsJson)), MARKUP.implants);
	});

	test("чтение спрашивает исследование именем studyUid, а не studyInstanceUid", async () => {
		const { requests, result } = await capturedRequestOf(
			() => loadCtPlanningMarkup(PATIENT_ID, STUDY_UID),
			{ body: { success: true, planning: null } },
		);
		const request = requests[0];
		assert.ok(request);
		assert.equal(result.status, "loaded");
		if (result.status === "loaded") {
			assert.equal(result.hadRow, false);
		}

		const url = new URL(request.url, "https://crm.example.ru");
		assert.equal(url.pathname, CT_PLANNING_LOAD_PATH);
		assert.equal(url.searchParams.get("studyUid"), STUDY_UID);
		assert.equal(url.searchParams.get("patientId"), PATIENT_ID);
		assert.equal(url.searchParams.get("studyInstanceUid"), null);
		assert.equal(request.headers["x-dente-clinic-token"], CLINIC_TOKEN);
	});

	test("круг замыкается: то, что ушло, разбирается обратно тем же", () => {
		const body = ctPlanningSaveBody(PATIENT_ID, STUDY_UID, MARKUP);
		const parsed = parseCtPlanningMarkup({
			splinePointsJson: body.splinePointsJson,
			nervePointsJson: body.nervePointsJson,
			implantsJson: body.implantsJson,
		});
		assert.deepEqual(parsed.splinePoints, MARKUP.splinePoints);
		assert.deepEqual(parsed.implants, MARKUP.implants);
		assert.deepEqual(parsed.nervePoints, []);
	});

	test("координаты импланта не превращаются в объект с ключами 0/1/2", () => {
		const fromFloat32 = worldTriple(
			Array.from(new Float32Array([10, 20, -50])),
		);
		assert.deepEqual(fromFloat32, [10, 20, -50]);

		const body = ctPlanningSaveBody(PATIENT_ID, STUDY_UID, MARKUP);
		assert.equal(/"startWorld":\[10,20,-50\]/.test(body.implantsJson), true);

		const legacy = parseCtPlanningMarkup({
			implantsJson: JSON.stringify([
				{
					...MARKUP.implants[0],
					startWorld: { 0: 1, 1: 2, 2: 3 },
					endWorld: { 0: 4, 1: 5, 2: 6 },
				},
			]),
		});
		assert.deepEqual(legacy.implants[0]?.startWorld, [1, 2, 3]);
	});

	test("отказ сервера превращается в русский текст с причиной и действием", async () => {
		for (const status of [401, 404, 500]) {
			const { result } = await capturedRequestOf(
				() => saveCtPlanningMarkup(PATIENT_ID, STUDY_UID, MARKUP),
				{ status, body: { error: "Nope" } },
			);
			assert.equal(result.status, "refused", `отказ ${status} принят за успех`);
			const message = result.status === "refused" ? result.message : "";
			assert.match(message, /[А-Яа-яЁё]/);
			assert.match(message, /Войдите|Откройте|Повторите|нажмите/);
			assert.match(message, /остаётся на экране|Откройте снимок/);
		}

		const { result: withServerText } = await capturedRequestOf(
			() => saveCtPlanningMarkup(PATIENT_ID, STUDY_UID, MARKUP),
			{
				status: 404,
				body: { error: "Patient not found", message: "Карточки пациента нет." },
			},
		);
		assert.equal(withServerText.status, "refused");
		assert.equal(
			withServerText.status === "refused" ? withServerText.message : "",
			"Карточки пациента нет.",
		);

		const { result: technical } = await capturedRequestOf(
			() => loadCtPlanningMarkup(PATIENT_ID, STUDY_UID),
			{ status: 500, body: { message: "Internal server error" } },
		);
		assert.equal(technical.status, "refused");
		const message = technical.status === "refused" ? technical.message : "";
		assert.equal(message.includes("Internal"), false);
		assert.match(message, /[А-Яа-яЁё]/);
	});

	test("сеть молчит — врач получает текст, а не пустой экран", async () => {
		const realFetch = globalThis.fetch;
		const failingFetch: typeof globalThis.fetch = async () => {
			throw new TypeError("Failed to fetch");
		};
		globalThis.fetch = failingFetch;
		try {
			const outcome = await saveCtPlanningMarkup(PATIENT_ID, STUDY_UID, MARKUP);
			assert.equal(outcome.status, "refused");
			assert.match(outcome.status === "refused" ? outcome.message : "", /[А-Яа-яЁё]/);
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	test("канонический просмотрщик CbctMprImplantStudioModal рендерит студию с данными пациента и скрывается при isOpen=false", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: false,
				onClose: () => {},
				patientId: PATIENT_ID,
				patientName: "Иванов Пётр",
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: PATIENT_ID,
				patientName: "Иванов Пётр",
			}),
		);
		assert.equal(openHtml.includes('data-testid="cbct-studio-modal"'), true);
		assert.equal(openHtml.includes("Иванов Пётр"), true);
	});

	test("пустая разметка отсекается до сетевого запроса и не шлёт пустой POST на сервер", async () => {
		const emptyMarkup = { splinePoints: [], nervePoints: [], implants: [] };
		assert.equal(ctPlanningMarkupIsEmpty(emptyMarkup), true);
		assert.equal(ctPlanningMarkupIsEmpty(MARKUP), false);

		const { requests, result } = await capturedRequestOf(() =>
			saveCtPlanningMarkup(PATIENT_ID, STUDY_UID, emptyMarkup),
		);
		assert.equal(requests.length, 0);
		assert.equal(result.status, "refused");
		assert.match(result.status === "refused" ? result.message : "", /Разметка пуста/);
	});

	test("ctPlanningLoadUrl экранирует идентификаторы и использует studyUid в query", () => {
		const built = ctPlanningLoadUrl("pat 1&2", "1.2.840+test");
		const url = new URL(built, "https://crm.example.ru");
		assert.equal(url.pathname, CT_PLANNING_LOAD_PATH);
		assert.equal(url.searchParams.get("patientId"), "pat 1&2");
		assert.equal(url.searchParams.get("studyUid"), "1.2.840+test");
	});
});
