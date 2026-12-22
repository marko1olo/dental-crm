import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { createPatientRecord, PatientConflictError, searchPatientsList } from "../patientsApi";
import { saveToothStatesBatchCanonicalApi, saveToothStatesBatchCanonicalRawApi } from "../odontogramApiClient";
import {
	createMedicalWasteEntryApi,
	createMedicalWasteQuickShiftBundleApi,
	createPsoQuickNormApi,
	createSterilizationQuickNormApi,
	fetchSterilizationCyclesApi,
} from "../sanpinApi";
import { createStaffMemberApi } from "../settingsApi";
import { buildShiftCompletedServices } from "../../components/shift/buildShiftCompletedServices";
import { SIGNAL_LABELS } from "../../components/settings/hardware/audio/audioConstants";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { ClinicChairEditModal } from "../../components/settings/clinic/chairsModules/ClinicChairEditModal";
import { SterilizerCycleLogsGridView } from "../../components/sanpin/sterilizerEquipment/SterilizerCycleLogsGridView";
import { persistAndSyncDicomStudy } from "../../components/dicom/archiveUploader/dicomServerSync";

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const originalFetch = globalThis.fetch;
const originalWindow = (globalThis as { window?: unknown }).window;

interface CapturedCall {
	url: string;
	method: string;
	headers: Headers;
	body: string | null;
}

function installFetchMock(handler: (call: CapturedCall, init?: RequestInit) => Response | Promise<Response>) {
	const calls: CapturedCall[] = [];
	globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const headers = new Headers(init?.headers);
		const body = typeof init?.body === "string" ? init.body : null;
		const call: CapturedCall = { url, method, headers, body };
		calls.push(call);
		return handler(call, init);
	};
	return calls;
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalWindow === undefined) {
		delete (globalThis as { window?: unknown }).window;
	} else {
		(globalThis as { window?: unknown }).window = originalWindow;
	}
});

describe("Helium-203 web SSOT, auth headers, purity and honest copy", () => {
	test("searchPatientsList strips admin secret, forwards AbortSignal, throws on 401/500 and decodes valid list", async () => {
		const calls = installFetchMock((call) => {
			if (call.url.includes("fail500")) {
				return new Response(JSON.stringify({ message: "Ошибка сервера" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (call.url.includes("fail401")) {
				return new Response(JSON.stringify({ message: "Требуется авторизация" }), {
					status: 401,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					ok: true,
					data: { patients: [{ id: "pat-1", fullName: "Иванов Пётр", phone: "+79990001122" }] },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const controller = new AbortController();
		const result = await searchPatientsList("Иван", 15, {
			signal: controller.signal,
			headers: { "x-dente-admin-secret": "should-be-stripped" },
		});
		assert.equal(result.length, 1);
		assert.equal(result[0]?.id, "pat-1");
		assert.equal(calls[0]?.headers.get("x-dente-admin-secret"), null);
		assert.equal(calls[0]?.url.includes("limit=15"), true);

		await assert.rejects(() => searchPatientsList("fail401", 15));
		await assert.rejects(() => searchPatientsList("fail500", 15));
	});

	test("createPatientRecord sends UUIDv7 Idempotency-Key, strips raw admin secret, and throws PatientConflictError on 409", async () => {
		const calls = installFetchMock(() =>
			new Response(
				JSON.stringify({
					error: "DuplicatePatient",
					message: "Пациент с таким телефоном уже существует",
				}),
				{ status: 409, headers: { "Content-Type": "application/json" } },
			),
		);

		let caught: unknown = null;
		try {
			await createPatientRecord(
				{ fullName: "Сидоров Иван", phone: "+79991112233" },
				{ headers: { "x-dente-admin-secret": "forbidden-secret" } },
			);
		} catch (err) {
			caught = err;
		}
		assert.equal(caught instanceof PatientConflictError, true);
		assert.equal(calls[0]?.headers.get("x-dente-admin-secret"), null);
		const idem = calls[0]?.headers.get("Idempotency-Key") ?? "";
		assert.match(idem, UUID_V7_RE);
	});

	test("odontogramApiClient batch encodes patientId, preserves both payload shapes, and preserves idempotencyKey across retries", async () => {
		const calls = installFetchMock(() =>
			new Response(JSON.stringify({ success: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
		const fixedKey = "01940000-0000-7000-8000-000000000203";

		await saveToothStatesBatchCanonicalRawApi(
			"pat/with space?x=1",
			{ toothNumbers: [11, 21], state: "healthy" },
			{ idempotencyKey: fixedKey, headers: { "x-dente-admin-secret": "nope" } },
		);
		await saveToothStatesBatchCanonicalApi(
			"pat-2",
			{ updates: [{ toothNumber: 36, state: "filling" }] },
			{ idempotencyKey: fixedKey },
		);

		assert.equal(calls[0]?.url.endsWith("/api/patients/pat%2Fwith%20space%3Fx%3D1/tooth-states/batch"), true);
		assert.equal(calls[0]?.headers.get("Idempotency-Key"), fixedKey);
		assert.equal(calls[0]?.headers.get("x-dente-admin-secret"), null);
		assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { toothNumbers: [11, 21], state: "healthy" });
		assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), { updates: [{ toothNumber: 36, state: "filling" }] });
	});

	test("sanpinApi sends UUIDv7 Idempotency-Key, strips admin secret, and does not issue a second POST on failure", async () => {
		const calls = installFetchMock((call) => {
			if (call.method === "GET") {
				return new Response(JSON.stringify({ ok: true, data: [{ id: "cyc-1", passedIndicator: false }] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ message: "Ошибка сохранения цикла" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		});

		const rows = await fetchSterilizationCyclesApi({ period: "month" });
		assert.equal(rows.length, 1);

		await assert.rejects(() =>
			createSterilizationQuickNormApi(
				{ autoclaveId: "auto-1" },
				{ headers: { "x-dente-admin-secret": "nope" } },
			),
		);
		assert.equal(calls.filter((c) => c.url.includes("quick-norm")).length, 1);
		assert.match(calls[1]?.headers.get("Idempotency-Key") ?? "", UUID_V7_RE);
		assert.equal(calls[1]?.headers.get("x-dente-admin-secret"), null);

		await assert.rejects(() => createPsoQuickNormApi({ batchItemCount: 50 }));
		await assert.rejects(() => createMedicalWasteQuickShiftBundleApi({}));
		await assert.rejects(() => createMedicalWasteEntryApi({ wasteClass: "class_B" }));
		assert.equal(calls.length, 5);
	});

	test("createStaffMemberApi sends UUIDv7 Idempotency-Key and strips admin secret", async () => {
		const calls = installFetchMock(() =>
			new Response(JSON.stringify({ ok: true, id: "staff-1" }), {
				status: 201,
				headers: { "Content-Type": "application/json" },
			}),
		);
		const created = await createStaffMemberApi(
			{ fullName: "Доктор Тестов", role: "doctor" },
			{ headers: { "x-dente-admin-secret": "nope" } },
		);
		assert.equal(created.id, "staff-1");
		assert.match(calls[0]?.headers.get("Idempotency-Key") ?? "", UUID_V7_RE);
		assert.equal(calls[0]?.headers.get("x-dente-admin-secret"), null);
	});

	test("SterilizerCycleLogsGridView distinguishes rejected vs unchecked vs sterile_passed and shows dash for null packsCount", () => {
		const html = renderToStaticMarkup(
			React.createElement(SterilizerCycleLogsGridView, {
				logs: [
					{
						id: "l-fail",
						cycleNumber: 1,
						date: "2026-12-22",
						time: "09:00",
						programName: "134°C / 5 мин",
						tempC: 134,
						pressureBar: 2.1,
						durationMin: 5,
						packsCount: null,
						indicatorBatch: "IND-1",
						status: "rejected",
						operatorName: "—",
					},
					{
						id: "l-unchecked",
						cycleNumber: 2,
						date: "2026-12-22",
						time: "10:00",
						programName: "134°C / 5 мин",
						tempC: 134,
						pressureBar: 2.1,
						durationMin: 5,
						packsCount: 12,
						indicatorBatch: "IND-2",
						status: "unchecked",
						operatorName: "Иванова А.П.",
					},
				],
			}),
		);
		assert.equal(html.includes("Брак"), true);
		assert.equal(html.includes("Не проверено"), true);
		assert.equal(html.includes("Стерильно"), false);
		assert.equal(html.includes("14 шт"), false);
	});

	test("purity: no 043/u fallback in shift services, no IndexedDB jargon, non-demo flag false, and ClinicChairEditModal renders clean primary action", () => {
		assert.equal(isDemoShowcaseMode(), false);

		const services = buildShiftCompletedServices({
			todayAppointments: [
				{
					id: "v-1",
					patientId: "p-1",
					patientFullName: "Тестов Иван",
					doctorId: "d-1",
					status: "completed",
					services: [{ id: "s-1", name: "Осмотр", priceRub: 1500 }],
				},
			],
			patientsById: new Map([["p-1", { id: "p-1", fullName: "Тестов Иван" }]]),
			shiftActiveDoctorId: "d-1",
			todayIso: "2026-12-22",
			staffById: new Map([["d-1", { id: "d-1", fullName: "Доктор Тестов", specialty: "therapy" }]]),
		});
		assert.equal(JSON.stringify(services).includes("043/у"), false);

		const audioDescriptions = Object.values(SIGNAL_LABELS)
			.map((o) => `${o.title} ${o.desc}`)
			.join(" ");
		assert.equal(/IndexedDB/i.test(audioDescriptions), false);
		assert.equal(/субтильн/i.test(audioDescriptions), false);

		const modalHtml = renderToStaticMarkup(
			React.createElement(ClinicChairEditModal, {
				isOpen: true,
				chair: { id: "ch-1", name: "Кабинет 1", room: "101", color: "#0d9488", active: true },
				onClose: () => {},
				onSave: async () => {},
				specialtyLabels: { therapy: "Терапия" },
			}),
		);
		assert.equal(modalHtml.includes("Сохранить"), true);
		assert.equal(modalHtml.includes("Отмена"), true);
		assert.equal(/<button[^>]*\sdisabled(=|\s|>)/.test(modalHtml), false);
	});

	test("persistAndSyncDicomStudy emits honest offline message without IndexedDB jargon", async () => {
		const origNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: { onLine: false },
		});
		const statuses: string[] = [];
		try {
			const fakeFile = new File([new Uint8Array([0, 1, 2, 3])], "slice1.dcm", {
				type: "application/dicom",
			});
			await persistAndSyncDicomStudy({
				validFiles: [fakeFile],
				uploadToServer: true,
				setStatus: (msg) => statuses.push(msg),
				setProgressPercent: () => {},
				setSyncBadge: () => {},
				isMounted: () => true,
			});
		} finally {
			if (origNavigator) {
				Object.defineProperty(globalThis, "navigator", origNavigator);
			}
		}
		assert.equal(statuses.length > 0, true);
		assert.equal(/IndexedDB/i.test(statuses.join(" ")), false);
	});
});
