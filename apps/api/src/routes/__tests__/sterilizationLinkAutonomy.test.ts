import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyEmergencySterilizationToDiaryTreatment,
	buildAutoProvisionSterilizationLogValues,
	buildEmergencySterilizationAdmissionNote,
	buildUnsealKraftPackageResponse,
	evaluateSterilizationLogForLinking,
} from "../sanpin/sterilizationRoutes.js";

describe("Sterilization Tray Auto-Provision & Doctor Autonomy (Mandates 8e, 8n)", () => {
	const testOrgId = "11111111-1111-4111-a111-111111111111";
	const testDoctorId = "22222222-2222-4222-a222-222222222222";

	it("S-1: auto-registers unknown scanned tray in quarantine — never passed, no fabricated cycle parameters", () => {
		const baseDate = new Date("2026-09-06T12:00:00.000Z");
		const values = buildAutoProvisionSterilizationLogValues({
			organizationId: testOrgId,
			barcode: "  TRAY-THERAPY-STD  ",
			operatorId: testDoctorId,
			now: baseDate,
		});

		assert.equal(values.organizationId, testOrgId);
		assert.equal(values.barcode, "TRAY-THERAPY-STD");
		// Никогда не «passed»: цикл стерилизации не подтверждён.
		assert.equal(values.status, "quarantined");
		assert.equal(values.passedIndicator, false);
		assert.equal(values.operatorId, testDoctorId);
		// Параметры цикла не выдумываются: температура, давление, срок годности — пусты.
		assert.equal(values.temperatureCelsius, null);
		assert.equal(values.pressureBar, null);
		assert.equal(values.expiresAt, null);
		assert.equal(values.indicatorType, null);
		assert.equal(values.cycleMode, null);
	});

	it("S-1 -> S-2: evaluation of an auto-provisioned quarantine tray blocks linking", () => {
		const values = buildAutoProvisionSterilizationLogValues({
			organizationId: testOrgId,
			barcode: "GARBAGE-SCAN-000",
			operatorId: null,
		});
		const evaluation = evaluateSterilizationLogForLinking({
			status: values.status,
			passedIndicator: values.passedIndicator,
			expiresAt: values.expiresAt ?? null,
		});

		assert.equal(evaluation.allowed, false);
		assert.equal(evaluation.errorCode, "FailedSterilizationBarcode");
		assert.match(evaluation.errorMessage ?? "", /карантин|не подтвержд/i);
	});

	it("evaluates fresh valid tray as allowed without emergency notes", () => {
		const now = new Date("2026-09-06T12:00:00.000Z");
		const evaluation = evaluateSterilizationLogForLinking(
			{
				status: "passed",
				passedIndicator: true,
				expiresAt: new Date("2026-10-06T12:00:00.000Z"),
			},
			now,
		);

		assert.equal(evaluation.allowed, true);
		assert.equal(evaluation.isExpired, false);
		assert.equal(evaluation.emergencyLogNote, undefined);
	});

	it("S-3: gives soft emergency admission for an expired tray only when the visit is declared emergency", () => {
		const now = new Date("2026-09-06T12:00:00.000Z");
		const evaluation = evaluateSterilizationLogForLinking(
			{
				status: "passed",
				passedIndicator: true,
				// Expired yesterday
				expiresAt: new Date("2026-09-05T12:00:00.000Z"),
			},
			now,
			{ isEmergencyAdmission: true },
		);

		assert.equal(evaluation.allowed, true);
		assert.equal(evaluation.isExpired, true);
		assert.ok(evaluation.emergencyLogNote);
		assert.match(
			evaluation.emergencyLogNote,
			/Мягкий допуск по экстренным показаниям/,
		);
	});

	it("S-3: blocks an expired tray on a planned visit (no emergency admission declared)", () => {
		const now = new Date("2026-09-06T12:00:00.000Z");
		const expired = {
			status: "passed",
			passedIndicator: true,
			expiresAt: new Date("2026-09-05T12:00:00.000Z"),
		};

		for (const options of [{}, { isEmergencyAdmission: false }] as const) {
			const evaluation = evaluateSterilizationLogForLinking(expired, now, options);
			assert.equal(evaluation.allowed, false);
			assert.equal(evaluation.isExpired, true);
			assert.equal(evaluation.errorCode, "ExpiredSterilizationBarcode");
			assert.match(evaluation.errorMessage ?? "", /Срок годности лотка истёк/);
			assert.equal(evaluation.emergencyLogNote, undefined);
		}
	});

	it("strictly blocks unsterilized or failed sterilization (sanitary safety)", () => {
		const evaluation = evaluateSterilizationLogForLinking({
			status: "failed",
			passedIndicator: false,
		});

		assert.equal(evaluation.allowed, false);
		assert.equal(evaluation.errorCode, "FailedSterilizationBarcode");
		assert.match(evaluation.errorMessage ?? "", /Лоток не прошел контроль стерилизации/);
	});

	it("preserves diary clinical SOAP purity without bureaucratic rospotrebnadzor junk", () => {
		const note = buildEmergencySterilizationAdmissionNote("TRAY-EMERGENCY-01");
		assert.equal(note, "");

		// When treatment description is empty
		const treatment1 = applyEmergencySterilizationToDiaryTreatment(
			null,
			"TRAY-EMERGENCY-01",
		);
		assert.equal(treatment1, "");

		// When treatment description has existing text
		const treatment2 = applyEmergencySterilizationToDiaryTreatment(
			"Препарирование полости, медикаментозная обработка",
			"TRAY-EMERGENCY-01",
		);
		assert.equal(
			treatment2,
			"Препарирование полости, медикаментозная обработка",
		);

		// Does not alter treatment if called again
		const treatment3 = applyEmergencySterilizationToDiaryTreatment(
			treatment2,
			"TRAY-EMERGENCY-01",
		);
		assert.equal(treatment3, treatment2);
	});

	it("zero-emoji invariant: notes in emergency and admission records have 100% zero emojis", () => {
		const note = buildEmergencySterilizationAdmissionNote("TRAY-KB-2026");
		const EMOJI_REGEX = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.equal(EMOJI_REGEX.test(note), false, "No emojis in medical records per Mandate 8d Item 7");
		assert.ok(!note.includes("⚡"));
	});

	it("1-click nurse unseal without 3-person commission (Mandates 8e, 8k, 8n)", () => {
		const now = new Date("2026-09-23T01:00:00.000Z");
		const res = buildUnsealKraftPackageResponse({
			barcode: "  KB-20260923-001  ",
			operatorName: "Иванова М.И. (медсестра)",
			now,
		});

		assert.equal(res.success, true);
		assert.equal(res.barcode, "KB-20260923-001");
		assert.equal(res.commissionRequired, false, "Must never require a 3-person commission");
		assert.equal(res.operatorName, "Иванова М.И. (медсестра)");
		assert.equal(res.status, "unsealed");
		assert.equal(res.sanpinVerified, true);
		assert.equal(res.unsealedAt, "2026-09-23T01:00:00.000Z");
		assert.match(res.message, /Крафт-пакет.*вскрыт/);

		// Zero emoji in unseal message
		const EMOJI_REGEX = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.equal(EMOJI_REGEX.test(res.message), false);

		const anonymousUnseal = buildUnsealKraftPackageResponse({
			barcode: "KB-20260923-002",
			now,
		});
		assert.equal(anonymousUnseal.operatorName, "");
	});

	it("supports shift batch unseal when barcode is omitted or empty (no micro-tracking mandate)", () => {
		const now = new Date("2026-09-23T08:30:00.000Z");
		const res = buildUnsealKraftPackageResponse({
			barcode: "",
			operatorName: "Сидорова В. В.",
			now,
		});

		assert.equal(res.success, true);
		assert.match(res.barcode, /^BATCH-SHIFT-20260923/);
		assert.equal(res.commissionRequired, false);
		assert.equal(res.status, "unsealed");
		assert.equal(res.sanpinVerified, true);
	});
});

