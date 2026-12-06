import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapServerPortalMeToCabinetData } from "../patientCabinetMapper";

describe("patientCabinetMapper (6G Runtime Boundary Validation)", () => {
	it("maps full portal payload with validated stages, consents, family members, and prescriptions", () => {
		const validRxPayload = JSON.stringify({
			prescriptionMedicationOrder: {
				drugNameRu: "Амоксициллин + Клавулановая кислота",
				dosageFormRu: "Таблетки 875+125 мг",
				dosageAndAdministrationRu: "По 1 таблетке 2 раза в день",
				treatmentDurationRu: "7 дней",
				prescribingDoctorFullName: "Орлов А.В.",
				validityDays: 30,
				prescriptionSeriesAndNumber: "РЦ-1042",
			},
		});

		const result = mapServerPortalMeToCabinetData(
			{
				organizationId: "org-1",
				patient: {
					id: "pat-100",
					fullName: "Соколов Игорь Петрович",
					phone: "+7 999 000-11-22",
					bonusPoints: 12,
					administrativeProfile: {
						loyaltyTier: "gold",
						curatorFullName: "Д-р Смирнова Е.Н.",
						taxpayerInn: "770123456789",
						insurancePolicyNumber: "DMS-4455",
					},
					familyMembers: [
						{ id: "fam-1", fullName: "Соколова Анна", relationRu: "Супруга", isPrimaryAccountHolder: false },
						"malformed-entry",
						{ relationRu: "MissingId" },
					],
				},
				plans: [
					{
						id: "plan-1",
						title: "Санация и имплантация",
						totalAmountRub: 120000,
						paidAmountRub: 30000,
						status: "in_progress",
						stages: [
							{
								id: "st-1",
								orderIndex: 1,
								titleRu: "Терапия",
								categoryRu: "Терапия",
								teethFdi: ["16", 46, "26"],
								costRub: 30000,
								status: "completed",
								procedures: ["Лечение кариеса"],
							},
							null,
							42,
						],
					},
				],
				documents: [
					{
						id: "doc-rx-1",
						kind: "prescription_medication_order",
						title: "Рецепт №1",
						status: "issued",
						issuedAt: "2026-06-01T10:00:00.000Z",
						payloadJson: validRxPayload,
					},
					{
						id: "doc-rx-bad",
						kind: "prescription_medication_order",
						title: "Битый рецепт",
						status: "draft",
						payloadJson: "{invalid-json",
					},
				],
			},
			[
				{
					id: "c-1",
					code: "IDS-01",
					titleRu: "Согласие на лечение",
					isSigned: true,
					signatureAudit: {
						verificationMethod: "sms_otp",
						phone: "+7 999 000-11-22",
						smsOtpCode: "4821",
						integrityHash: "abc123",
						timestamp: 1780308300000,
						signedAtIso: "2026-06-01T10:05:00.000Z",
						legalBasis: "63-ФЗ ПЭП",
					},
				},
				{
					id: "c-2",
					code: "IDS-02",
					titleRu: "Согласие с битым аудитом",
					signatureAudit: "invalid-non-object",
				},
			],
		);

		assert.equal(result.patientId, "pat-100");
		assert.equal(result.loyaltyTierRu, "Золотой (10%)");
		assert.equal(result.cashbackEarnedRub, 120);
		assert.equal(result.inn, "770123456789");
		assert.equal(result.dmsInsuranceName, "Полис: DMS-4455");

		assert.equal(result.familyMembers?.length, 2);
		assert.equal(result.familyMembers?.[0]?.fullName, "Соколова Анна");
		assert.equal(result.familyMembers?.[1]?.id, "family-2");
		assert.equal(result.familyMembers?.[1]?.fullName, "Член семьи");

		assert.equal(result.treatmentPlans[0]?.progressPercent, 25);
		assert.equal(result.treatmentPlans[0]?.stages.length, 1);
		assert.deepEqual(result.treatmentPlans[0]?.stages[0]?.teethFdi, ["16", "26"]);

		assert.equal(result.consents[0]?.signatureAudit?.verificationMethod, "sms_otp");
		assert.equal(result.consents[0]?.signatureAudit?.integrityHash, "abc123");
		assert.equal(result.consents[1]?.signatureAudit, undefined);

		assert.equal(result.prescriptions?.length, 1);
		assert.equal(result.prescriptions?.[0]?.medicationName, "Амоксициллин + Клавулановая кислота");
		assert.equal(result.prescriptions?.[0]?.orderNumber, "РЦ-1042");
	});

	it("returns safe Russian defaults when portal payload fields are missing or malformed", () => {
		const result = mapServerPortalMeToCabinetData({
			patient: {},
			plans: [{ id: "p-empty", stages: ["bad-stage"] }],
		});

		assert.equal(result.patientId, "live-patient");
		assert.equal(result.fullName, "Пациент клиники");
		assert.equal(result.loyaltyTierRu, "Базовый");
		assert.deepEqual(result.treatmentPlans[0]?.stages, []);
		assert.equal(result.prescriptions, undefined);
		assert.deepEqual(result.invoices, []);
	});
});
