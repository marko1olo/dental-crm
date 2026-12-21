import assert from "node:assert/strict";
import { test } from "node:test";
import type { TelephonyPatientInsightLike, TelephonyPatientLike } from "@dental/shared";
import {
	calculatePatientFinancialStatus,
	type PatientRecord,
	useTelephonyStore,
} from "../../../store/telephonyStore";
import { fetchCallHistoryAction } from "../../../store/telephonyModules/telephonySlaAndLeadActions";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger.js";

interface PatientWithAllergies extends TelephonyPatientLike {
	allergies?: string[];
}

test("Telephony - patient financial status calculation", () => {
	const patient: PatientRecord = { id: "pat-1", fullName: "Тестовый Пациент", phone: "+79991112233", balanceRub: -5000 };
	const status = calculatePatientFinancialStatus(patient, null, []);
	assert.strictEqual(status.hasDebt, true);
	assert.strictEqual(status.debtRub, 5000);
	assert.ok(status.formattedDebt.includes("5") && status.formattedDebt.includes("000"));
});

test("Telephony - somatic alerts resolution (allergies & acute pain)", async () => {
	const { resolvePatientSomaticAlerts } = await import("../../../store/telephonyStore");
	const patientWithAllergyNotes: PatientRecord = { id: "pat-allergy-1", fullName: "Пациент с аллергией", notes: "Аллергия на лидокаин и пенициллин!" };
	const alerts1 = resolvePatientSomaticAlerts(patientWithAllergyNotes);
	const allergyAlerts1 = alerts1.filter((a) => a.category === "allergy");
	assert.ok(allergyAlerts1.length >= 2);
	assert.ok(allergyAlerts1.some((a) => a.label.includes("лидокаин")));
	assert.ok(allergyAlerts1.some((a) => a.label.includes("пенициллин")));

	const patientWithAllergiesArr: PatientWithAllergies = { id: "pat-allergy-2", fullName: "Пациент с массивом аллергий", allergies: ["Ультракаин", "Латекс"] };
	const alerts2 = resolvePatientSomaticAlerts(patientWithAllergiesArr);
	const allergyAlerts2 = alerts2.filter((a) => a.category === "allergy");
	assert.ok(allergyAlerts2.length >= 2);

	const patientWithPain: PatientRecord = { id: "pat-pain-1", fullName: "Пациент с острой болью", notes: "Острая боль в области зуба 46, пульпит" };
	const alerts3 = resolvePatientSomaticAlerts(patientWithPain);
	const painAlerts = alerts3.filter((a) => a.category === "pain");
	assert.ok(painAlerts.length >= 1);
	assert.strictEqual(painAlerts[0]?.severity, "high");

	const insightWithFlags: TelephonyPatientInsightLike = {
		patientId: "pat-flags-1",
		riskLevel: "high",
		riskReasons: ["Высокий риск неявки"],
		balanceDueRub: 0,
		clinicalFlags: ["Аллергия на новокаин", "Экстренная зубная боль"],
	};
	const alerts4 = resolvePatientSomaticAlerts(null, insightWithFlags);
	assert.ok(alerts4.some((a) => a.category === "allergy"));
	assert.ok(alerts4.some((a) => a.category === "pain"));
});

test("Telephony - fetchCallHistory hydrates call log from backend endpoint", async () => {
	const originalFetch = globalThis.fetch;
	try {
		resetInMemoryAuthTokens();
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-staff-token-telephony");
		useTelephonyStore.getState().clearHistory();
		let capturedAuthHeader: string | undefined;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			if (
				String(input).includes("/api/telephony/calls") ||
				String(input).includes("/api/communications/telephony/calls")
			) {
				if (init?.headers && !Array.isArray(init.headers) && !(init.headers instanceof Headers)) {
					capturedAuthHeader = init.headers.Authorization;
				}
				return new Response(
					JSON.stringify({
						success: true,
						calls: [
							{ id: "db-call-1", patientId: "pat-db-1", patientName: "Смирнова Анна Сергеевна", patientPhone: "+79162345678", status: "completed", recordingUrl: "https://cdn.dente.ru/rec/call-1.mp3", durationSeconds: 142, createdAt: "2026-10-12T10:15:00.000Z", message: "Запись на гигиену" },
							{ id: "db-call-2", patientId: null, patientName: "Входящий вызов +79998887766", patientPhone: "+79998887766", status: "needs_call", recordingUrl: null, durationSeconds: 0, createdAt: "2026-10-12T10:05:00.000Z", message: "Пропущенный вызов" },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			throw new Error("Unexpected URL");
		}) as typeof fetch;

		await useTelephonyStore.getState().fetchCallHistory();
		assert.strictEqual(capturedAuthHeader, "Bearer test-staff-token-telephony");
		const history = useTelephonyStore.getState().callHistory;
		assert.strictEqual(history.length, 2);
		assert.strictEqual(history[0]?.id, "db-call-1");
		assert.strictEqual(history[0]?.status, "answered");
		assert.strictEqual(history[0]?.recordingUrl, "https://cdn.dente.ru/rec/call-1.mp3");
		assert.strictEqual(history[1]?.id, "db-call-2");
		assert.strictEqual(history[1]?.status, "missed");
	} finally {
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		globalThis.fetch = originalFetch;
	}
});

test("Telephony - fetchCallHistoryAction skips unauthenticated call without spamming 401", async () => {
	const originalFetch = globalThis.fetch;
	let fetchCalls = 0;
	try {
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		useTelephonyStore.getState().clearHistory();
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			return new Response(JSON.stringify({ calls: [] }), { status: 401 });
		}) as typeof fetch;

		await fetchCallHistoryAction(useTelephonyStore.setState, useTelephonyStore.getState);
		assert.strictEqual(fetchCalls, 0, "Unauthenticated fetchCallHistory must perform 0 fetch calls");
	} finally {
		resetInMemoryAuthTokens();
		globalThis.fetch = originalFetch;
	}
});

test("Telephony - fetchCallHistoryAction preserves existing history and logs warning on 500", async (t) => {
	const originalFetch = globalThis.fetch;
	const warnMock = t.mock.method(logger, "warn", () => {});
	try {
		resetInMemoryAuthTokens();
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-staff-token-500");
		useTelephonyStore.setState({
			callHistory: [
				{
					id: "existing-call-1",
					callId: "existing-call-1",
					phone: "+79990001122",
					patientId: "pat-1",
					patientName: "Иванов Пётр",
					status: "answered",
				},
			],
		});
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Database unavailable" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await fetchCallHistoryAction(useTelephonyStore.setState, useTelephonyStore.getState);
		const history = useTelephonyStore.getState().callHistory;
		assert.strictEqual(history.length, 1);
		assert.strictEqual(history[0]?.id, "existing-call-1");
		assert.strictEqual(warnMock.mock.callCount(), 1, "HTTP 500 must be logged via logger.warn");
	} finally {
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		globalThis.fetch = originalFetch;
	}
});

test("Telephony - fetchCallHistoryAction ignores AbortError and 401 without warning spam", async (t) => {
	const originalFetch = globalThis.fetch;
	const warnMock = t.mock.method(logger, "warn", () => {});
	try {
		resetInMemoryAuthTokens();
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "test-staff-token-abort");
		useTelephonyStore.setState({
			callHistory: [
				{
					id: "existing-call-2",
					callId: "existing-call-2",
					phone: "+79990001133",
					patientId: null,
					patientName: "Сидорова Анна",
					status: "missed",
				},
			],
		});
		const controller = new AbortController();
		globalThis.fetch = (async () => {
			controller.abort();
			const abortErr = new Error("The operation was aborted.");
			abortErr.name = "AbortError";
			throw abortErr;
		}) as typeof fetch;

		await fetchCallHistoryAction(useTelephonyStore.setState, useTelephonyStore.getState, {
			signal: controller.signal,
		});
		assert.strictEqual(useTelephonyStore.getState().callHistory.length, 1);
		assert.strictEqual(warnMock.mock.callCount(), 0, "AbortError must not log a warning");

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ error: "Unauthorized" }), {
				status: 401,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		await fetchCallHistoryAction(useTelephonyStore.setState, useTelephonyStore.getState);
		assert.strictEqual(useTelephonyStore.getState().callHistory.length, 1);
		assert.strictEqual(warnMock.mock.callCount(), 0, "HTTP 401 must not spam logger.warn");
	} finally {
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		globalThis.fetch = originalFetch;
	}
});
