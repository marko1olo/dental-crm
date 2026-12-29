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

	it("does not fabricate doctor name or specialty on appointments/visits and translates raw EN specialty codes", () => {
		const fromAppts = mapServerPortalMeToCabinetData({
			patient: {},
			appointments: [
				{ id: "apt-blank", startsAt: "2026-12-20T10:00:00.000Z", status: "scheduled" },
				{
					id: "apt-en",
					startsAt: "2026-12-21T10:00:00.000Z",
					status: "scheduled",
					doctorName: "Орлов А.",
					doctorSpecialtyRu: "general_dentist",
				},
			],
		});
		assert.equal(fromAppts.appointments[0]?.doctorName, "");
		assert.equal(fromAppts.appointments[0]?.doctorSpecialtyRu, "");
		assert.equal(fromAppts.appointments[1]?.doctorSpecialtyRu, "Врач общей практики / универсал");

		const fromVisits = mapServerPortalMeToCabinetData({
			patient: {},
			visits: [{ id: "vis-blank", visitDate: "2026-12-20T10:00:00.000Z", status: "completed" }],
		});
		assert.equal(fromVisits.appointments[0]?.doctorName, "");
		assert.equal(fromVisits.appointments[0]?.doctorSpecialtyRu, "");
	});

	it("копейки: *Kopecks приоритетнее *Rub, progress по копейкам без округления до рубля", () => {
		const result = mapServerPortalMeToCabinetData({
			patient: {},
			plans: [
				{
					id: "plan-kop",
					totalPriceKopecks: 12000050,
					paidCostRub: 60000.25,
					status: "in_progress",
					stages: [{ id: "st-kop", costKopecks: 3000025, status: "planned" }],
				},
			],
			invoices: [
				{
					id: "inv-kop",
					status: "partially_paid",
					totalPriceKopecks: "1500050",
					paidAmountKopecks: 500025,
					items: [{ id: "it-kop", qty: 3, priceKopecks: 100010, totalRub: 3000.3 }],
				},
			],
			documents: [
				{ id: "doc-kop", kind: "contract", title: "Договор", status: "issued", totalAmountKopecks: 5000050 },
			],
		});

		assert.equal(result.treatmentPlans[0]?.totalCostRub, 120000.5);
		assert.equal(result.treatmentPlans[0]?.paidCostRub, 60000.25);
		assert.equal(result.treatmentPlans[0]?.remainingDueRub, 60000.25);
		assert.equal(result.treatmentPlans[0]?.progressPercent, 50);
		assert.equal(result.treatmentPlans[0]?.stages[0]?.costRub, 30000.25);
		assert.equal(result.invoices[0]?.totalAmountRub, 15000.5);
		assert.equal(result.invoices[0]?.paidAmountRub, 5000.25);
		assert.equal(result.invoices[0]?.remainingAmountRub, 10000.25);
		assert.equal(result.invoices[0]?.items[0]?.priceRub, 1000.1);
		assert.equal(result.invoices[0]?.items[0]?.totalRub, 3000.3);
		assert.equal(result.documents?.[0]?.totalAmountRub, 50000.5);
	});

	it("maps midnight UTC timestamps and builds print/tax documents strictly in clinicTimezone", async (t) => {
		const midnightUtcIso = "2026-12-31T21:30:00.000Z";
		const { calculatePatientTaxDeduction } = await import("../patientDentalPassport.js");
		const { generateConsentPrintHtml } = await import("../documents/documentsConsentPrint.js");
		const { generateDocumentSnapshotHtml } = await import("../documents/documentsSnapshotPrint.js");

		const mappedVladivostok = mapServerPortalMeToCabinetData({
			patient: { id: "pat-tz-1", fullName: "Тестов Пётр Сергеевич" },
			clinicInfo: { nameRu: "Клиника Восток", timezone: "Asia/Vladivostok" },
			appointments: [{ id: "apt-ny", startsAt: midnightUtcIso, status: "scheduled" }],
			invoices: [
				{
					id: "inv-ny",
					createdAt: midnightUtcIso,
					totalAmountKopecks: 150000,
					paidAmountKopecks: 150000,
					status: "paid",
				},
			],
		});
		assert.equal(mappedVladivostok.appointments[0]?.dateIso, "2027-01-01");
		assert.equal(mappedVladivostok.invoices[0]?.dateIso, "2027-01-01");
		assert.equal(mappedVladivostok.appointments[0]?.timeRu, "07:30");

		const mappedUtc = mapServerPortalMeToCabinetData({
			patient: { id: "pat-tz-2", fullName: "Тестов Пётр Сергеевич" },
			clinicInfo: { nameRu: "Клиника UTC", timezone: "UTC" },
			appointments: [{ id: "apt-ny", startsAt: midnightUtcIso, status: "scheduled" }],
			invoices: [
				{
					id: "inv-ny",
					createdAt: midnightUtcIso,
					totalAmountKopecks: 150000,
					paidAmountKopecks: 150000,
					status: "paid",
				},
			],
		});
		assert.equal(mappedUtc.appointments[0]?.dateIso, "2026-12-31");
		assert.equal(mappedUtc.invoices[0]?.dateIso, "2026-12-31");

		t.mock.timers.enable({ apis: ["Date"], now: new Date(midnightUtcIso) });
		try {
			const invoicesForTax = [
				{
					id: "inv-2026",
					invoiceNumber: "INV-2026",
					issueDateIso: "2026-12-31",
					titleRu: "Осмотр",
					totalAmountRub: 2000,
					paidAmountRub: 2000,
					remainingAmountRub: 0,
					status: "paid" as const,
					items: [{ code: "B01.065.001", titleRu: "Осмотр", quantity: 1, priceRub: 2000, totalRub: 2000 }],
				},
				{
					id: "inv-2027",
					invoiceNumber: "INV-2027",
					issueDateIso: "2027-01-01",
					titleRu: "Гигиена",
					totalAmountRub: 5000,
					paidAmountRub: 5000,
					remainingAmountRub: 0,
					status: "paid" as const,
					items: [{ code: "A16.07.051", titleRu: "Гигиена", quantity: 1, priceRub: 5000, totalRub: 5000 }],
				},
			];
			const mskTax = calculatePatientTaxDeduction(invoicesForTax, undefined, "Europe/Moscow");
			const nyTax = calculatePatientTaxDeduction(invoicesForTax, undefined, "America/New_York");
			assert.equal(mskTax.taxYear, 2027);
			assert.equal(mskTax.totalSpentRub, 5000);
			assert.equal(nyTax.taxYear, 2026);
			assert.equal(nyTax.totalSpentRub, 2000);

			const consentSample = {
				id: "cons-tz",
				titleRu: "ИДС",
				status: "pending" as const,
				summaryTextRu: "Текст согласия",
			};
			const docSample = {
				id: "doc-tz",
				kind: "certificate" as const,
				title: "Справка о санации",
				status: "issued" as const,
			};

			const consentMskHtml = generateConsentPrintHtml(consentSample, {
				...mappedVladivostok,
				clinicInfo: { ...mappedVladivostok.clinicInfo, timezone: "Europe/Moscow" },
			});
			const consentNyHtml = generateConsentPrintHtml(consentSample, {
				...mappedUtc,
				clinicInfo: { ...mappedUtc.clinicInfo, timezone: "America/New_York" },
			});
			assert.ok(consentMskHtml.includes("1 января 2027"));
			assert.ok(consentNyHtml.includes("31 декабря 2026"));

			const snapMskHtml = generateDocumentSnapshotHtml(docSample, {
				...mappedVladivostok,
				clinicInfo: { ...mappedVladivostok.clinicInfo, timezone: "Europe/Moscow" },
			});
			const snapNyHtml = generateDocumentSnapshotHtml(docSample, {
				...mappedUtc,
				clinicInfo: { ...mappedUtc.clinicInfo, timezone: "America/New_York" },
			});
			assert.ok(snapMskHtml.includes("1 января 2027"));
			assert.ok(snapNyHtml.includes("31 декабря 2026"));
		} finally {
			t.mock.timers.reset();
		}
	});

	it("generates distinct card, invoice, and plan codes for UUIDv7 IDs sharing the 48-bit timestamp prefix", () => {
		const idA = "01a21400-0000-7000-8000-00000000aa11";
		const idB = "01a21400-0000-7000-8000-00000000bb22";

		const mappedA = mapServerPortalMeToCabinetData({
			patient: { id: idA, fullName: "Тест Первый" },
			invoices: [{ id: idA, totalAmountKopecks: 100000, status: "unpaid" }],
			plans: [{ id: idA, totalPriceKopecks: 200000, status: "in_progress", stages: [] }],
		});
		const mappedB = mapServerPortalMeToCabinetData({
			patient: { id: idB, fullName: "Тест Второй" },
			invoices: [{ id: idB, totalAmountKopecks: 100000, status: "unpaid" }],
			plans: [{ id: idB, totalPriceKopecks: 200000, status: "in_progress", stages: [] }],
		});

		assert.notEqual(mappedA.cardNumber, mappedB.cardNumber);
		assert.notEqual(mappedA.invoices[0]?.invoiceNumber, mappedB.invoices[0]?.invoiceNumber);
		assert.notEqual(mappedA.treatmentPlans[0]?.planNumber, mappedB.treatmentPlans[0]?.planNumber);

		assert.equal(mappedA.cardNumber, "КРТ-00AA11");
		assert.equal(mappedB.cardNumber, "КРТ-00BB22");
		assert.equal(mappedA.invoices[0]?.invoiceNumber, "СЧ-0000AA11");
		assert.equal(mappedB.invoices[0]?.invoiceNumber, "СЧ-0000BB22");
		assert.equal(mappedA.treatmentPlans[0]?.planNumber, "ПЛ-00AA11");
		assert.equal(mappedB.treatmentPlans[0]?.planNumber, "ПЛ-00BB22");
	});
});
