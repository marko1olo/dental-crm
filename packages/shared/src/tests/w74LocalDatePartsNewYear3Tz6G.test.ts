import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDemonstrationGostSignature } from "../cda/signature.js";
import { generatePreAppointmentSummary } from "../clinical/clinicalPlaybooksEngine.js";
import {
	buildStudyStorageFolderName,
	formatDicomDateIso,
} from "../dicom/dicomStoragePackaging.js";
import {
	createInitialSemdLifecycleRecord,
	transitionSemdDocumentState,
} from "../egisz/egiszRemdTransport.js";
import { calculateMedicalTourismQuote } from "../finance/multiCurrency.js";
import { compileFamilyBillingDraft } from "../fiscal/familyFiscalBillingEngine.js";
import {
	generateDmsClaimCsv,
	generateDmsClaimXml,
	generateDmsConsolidatedInvoiceHtml,
} from "../insurance/catalogs/dmsBilateralActPrintable.js";
import { exportRegistryToCsv } from "../insurance/catalogs/dmsRegistryExportOps.js";
import { generateSupplierPurchaseOrder } from "../inventory/procedureBom/bomStockValidator.js";
import { formatSeniorNurseDisposalActData } from "../mdlp/nurseDisposalAct.js";
import { extractRadiologyMetadata } from "../radiology/hotFolder/dicomHeaderParser.js";
import { calculateNextGeneralCleaningDate } from "../sanpin/engine/disinfectionJournals.js";
import {
	generateChairsidePouchCode,
	normalizeChairsidePouchCode,
} from "../sanpin/sterilizationPouchEngine.js";
import { uiPreferencesSchema } from "../schemas/smartImportAndIngestionSchemas.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicYear,
	resolveClinicTimeZone,
} from "../time/clinicTime.js";
import {
	generateAnesthesiaRecordNumber,
	generateClassBWasteSealAndBarcode,
	generateDoctorShiftId,
	generateDoctorShiftNumber,
	generatePrescriptionSeriesNumber,
	generatePurchaseOrderNumber,
	generateTreatmentPlanNumber,
} from "../utils/idGenerators.js";
import { generatePurchaseOrderFromReorderSuggestions } from "../warehouse/purchaseOrders/purchaseOrderCore.js";

// Boundary 1: 2026-12-31 21:30 UTC
// - Europe/Moscow (+03)     => 2027-01-01 00:30 (NEW YEAR!)
// - Asia/Vladivostok (+10)  => 2027-01-01 07:30 (NEW YEAR!)
// - Pacific/Honolulu (-10)  => 2026-12-31 11:30 (OLD YEAR!)
const NEW_YEAR_EVE_UTC = "2026-12-31T21:30:00.000Z";

// Boundary 2: 2027-01-01 04:00 UTC
// - Europe/Moscow (+03)     => 2027-01-01 07:00 (NEW YEAR!)
// - Asia/Vladivostok (+10)  => 2027-01-01 14:00 (NEW YEAR!)
// - Pacific/Honolulu (-10)  => 2026-12-31 18:00 (STILL OLD YEAR!)
const NEW_YEAR_MORNING_UTC = "2027-01-01T04:00:00.000Z";

// Boundary 3: 2026-12-31 15:00 UTC
// - Asia/Vladivostok (+10)  => 2027-01-01 01:00 (NEW YEAR!)
// - Europe/Moscow (+03)     => 2026-12-31 18:00 (OLD YEAR!)
// - Pacific/Honolulu (-10)  => 2026-12-31 05:00 (OLD YEAR!)
const VLAT_ONLY_NEW_YEAR_UTC = "2026-12-31T15:00:00.000Z";

const NEW_YEAR_MATRIX = [
	{
		tz: "Europe/Moscow",
		eveYear: 2027,
		eveYmd: "2027-01-01",
		eveCompact: "20270101",
		eveMmDd: "0101",
		eveYmSlash: "2027/01",
		evePlus7: "2027-01-08",
		vlatOnlyYear: 2026,
		vlatOnlyYmd: "2026-12-31",
	},
	{
		tz: "Asia/Vladivostok",
		eveYear: 2027,
		eveYmd: "2027-01-01",
		eveCompact: "20270101",
		eveMmDd: "0101",
		eveYmSlash: "2027/01",
		evePlus7: "2027-01-08",
		vlatOnlyYear: 2027,
		vlatOnlyYmd: "2027-01-01",
	},
	{
		tz: "Pacific/Honolulu",
		eveYear: 2026,
		eveYmd: "2026-12-31",
		eveCompact: "20261231",
		eveMmDd: "1231",
		eveYmSlash: "2026/12",
		evePlus7: "2027-01-07",
		vlatOnlyYear: 2026,
		vlatOnlyYmd: "2026-12-31",
	},
] as const;

describe("W74 local_date_year_or_parts — Shared SSOT New Year Boundary in 3 Timezones (6G)", () => {
	it("1. clinicTime getClinicYear & resolveClinicTimeZone split New Year cleanly across MSK, VLAT, Honolulu", () => {
		assert.equal(resolveClinicTimeZone(undefined), DEFAULT_CLINIC_TIMEZONE);
		assert.equal(resolveClinicTimeZone("INVALID+99"), DEFAULT_CLINIC_TIMEZONE);
		assert.equal(resolveClinicTimeZone("  Asia/Vladivostok  "), "Asia/Vladivostok");

		for (const row of NEW_YEAR_MATRIX) {
			assert.equal(getClinicYear(row.tz, NEW_YEAR_EVE_UTC), row.eveYear);
			assert.equal(getClinicYear(row.tz, NEW_YEAR_MORNING_UTC), row.eveYear);
			assert.equal(getClinicYear(row.tz, VLAT_ONLY_NEW_YEAR_UTC), row.vlatOnlyYear);
		}
	});

	it("2. idGenerators honor clinicTimezone on New Year Eve & Morning across all document numbers", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const rx = generatePrescriptionSeriesNumber("РЕЦ", {
				seedKey: "pat-ny",
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(rx.startsWith(`РЕЦ-${row.eveYear}-`), `Expected ${row.eveYear}, got ${rx}`);

			const pku = generatePrescriptionSeriesNumber("ПКУ", {
				seedKey: "pat-ny",
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_MORNING_UTC,
			});
			assert.ok(pku.startsWith(`ПКУ-${row.eveYear}-`), `Expected ${row.eveYear}, got ${pku}`);

			const an = generateAnesthesiaRecordNumber(undefined, {
				seedKey: "visit-ny",
				clinicTimezone: row.tz,
				referenceDate: VLAT_ONLY_NEW_YEAR_UTC,
			});
			assert.ok(an.startsWith(`АН-${row.vlatOnlyYear}/`), `Expected ${row.vlatOnlyYear}, got ${an}`);

			const plan = generateTreatmentPlanNumber(NEW_YEAR_EVE_UTC, {
				seedKey: "plan-ny",
				clinicTimezone: row.tz,
			});
			assert.ok(plan.startsWith(`ПЛ-${row.eveYear}-`), `Expected ${row.eveYear}, got ${plan}`);

			// Pure calendar date must never shift across timezones
			const purePlan = generateTreatmentPlanNumber("2026-12-31", {
				seedKey: "plan-pure",
				clinicTimezone: row.tz,
			});
			assert.ok(purePlan.startsWith("ПЛ-2026-"));

			const po = generatePurchaseOrderNumber(undefined, {
				seedKey: "sup-ny",
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_MORNING_UTC,
			});
			assert.ok(po.startsWith(`PO-${row.eveYear}-`), `Expected ${row.eveYear}, got ${po}`);

			const waste = generateClassBWasteSealAndBarcode(new Date(NEW_YEAR_EVE_UTC), {
				seedKey: "waste-ny",
				clinicTimezone: row.tz,
			});
			assert.ok(waste.sealNumber.startsWith(`ПЛ-Б-${row.eveYear}-`));
			assert.ok(waste.barcode.includes(`-${row.eveCompact}-`));

			const shiftNum = generateDoctorShiftNumber(NEW_YEAR_EVE_UTC, {
				sequenceNumber: 1,
				clinicTimezone: row.tz,
			});
			assert.equal(shiftNum, `СМ-${row.eveCompact}-01`);

			const shiftId = generateDoctorShiftId("doc1", NEW_YEAR_EVE_UTC, row.tz);
			assert.ok(shiftId.startsWith(`shift_doc1_${row.eveCompact}_`));
		}
	});

	it("3. CDA GOST signature & EGISZ REMD registration year obey clinicTimezone", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const sig = createDemonstrationGostSignature({
				doctorName: "Орлова М.С.",
				doctorSnils: "112-233-445 95",
				clinicName: "Клиника Тест",
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(sig.validFrom?.startsWith(`${row.eveYear - 1}-01-01`), `validFrom=${sig.validFrom}`);
			assert.ok(sig.validTo?.startsWith(`${row.eveYear + 1}-12-31`), `validTo=${sig.validTo}`);

			let rec = createInitialSemdLifecycleRecord({
				documentId: "doc-remd-ny",
				docTypeNsiCode: "101",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.1000",
				clinicOgrn: "1027700132195",
				doctorSnils: "112-233-445 95",
			});
			rec = transitionSemdDocumentState(rec, "SIGN_DOCTOR");
			rec = transitionSemdDocumentState(rec, "SIGN_CLINIC");
			rec = transitionSemdDocumentState(rec, "SUBMIT_TO_REMD");
			rec = transitionSemdDocumentState(rec, "CONFIRM_REGISTRATION", {
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_MORNING_UTC,
			});
			assert.ok(
				rec.remdRegistrationNumber?.startsWith(`EGISZ-REMD-${row.eveYear}-`),
				`Got ${rec.remdRegistrationNumber} for ${row.tz}`,
			);
		}
	});

	it("4. clinicalPlaybooksEngine calculates exact birthday age on New Year boundary in 3 timezones", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const summary = generatePreAppointmentSummary(
				{
					patient: {
						id: "pat-bday",
						name: "Тестов Иван",
						birthDate: "1990-01-01",
						gender: "male",
						phone: "+79001112233",
					},
					appointment: {
						id: "apt-bday",
						date: row.eveYmd,
						time: "10:00",
						durationMinutes: 30,
						doctorName: "Орлова М.С.",
						chairName: "Кресло 1",
						procedure: "Осмотр",
					},
					somaticHistory: { alerts: [], chronicDiseases: [], medications: [], isPregnant: false },
					dentalHistory: { missingTeeth: [], treatedTeeth: [], implants: [] },
					financialStatus: { balanceKopecks: 0, openTreatmentPlanAmountKopecks: 0, unacceptedBudgetsCount: 0 },
					activeRecalls: [],
				},
				{ clinicTimezone: row.tz, referenceDate: NEW_YEAR_EVE_UTC },
			);
			// Born 1990-01-01: on 2027-01-01 (MSK/VLAT) => 37; on 2026-12-31 (Honolulu) => 36
			const expectedAge = row.eveYear === 2027 ? 37 : 36;
			assert.equal(summary.ageYears, expectedAge, `Expected age ${expectedAge} for ${row.tz}`);

			// Leap-day birthday 1996-02-29 at 2026-02-28T21:30:00Z:
			// MSK (+03) & VLAT (+10) are 2026-03-01 => 30; Honolulu (-10) is 2026-02-28 => 29
			const leapBoundaryUtc = "2026-02-28T21:30:00.000Z";
			const leapSummary = generatePreAppointmentSummary(
				{
					patient: {
						id: "pat-leap",
						name: "Високосный Пациент",
						birthDate: "1996-02-29",
						gender: "female",
						phone: "+79001112244",
					},
					appointment: {
						id: "apt-leap",
						date: "2026-03-01",
						time: "10:00",
						durationMinutes: 30,
						doctorName: "Орлова М.С.",
						chairName: "Кресло 1",
						procedure: "Осмотр",
					},
					somaticHistory: { alerts: [], chronicDiseases: [], medications: [], isPregnant: false },
					dentalHistory: { missingTeeth: [], treatedTeeth: [], implants: [] },
					financialStatus: { balanceKopecks: 0, openTreatmentPlanAmountKopecks: 0, unacceptedBudgetsCount: 0 },
					activeRecalls: [],
				},
				{ clinicTimezone: row.tz, referenceDate: leapBoundaryUtc },
			);
			const expectedLeapAge = row.tz === "Pacific/Honolulu" ? 29 : 30;
			assert.equal(leapSummary.ageYears, expectedLeapAge, `Expected leap age ${expectedLeapAge} for ${row.tz}`);
		}
	});

	it("5. Fiscal NDFL certificates, multi-currency quotes, and DMS exports use clinicTimezone year", () => {
		const clinic = {
			name: "Клиника Тест",
			inn: "7707083893",
			ogrn: "1027700132195",
			address: "г. Казань, ул. Баумана, д. 10",
			chiefDoctor: "Орлова М.С.",
			headNurse: "Петрова А.А.",
		};
		for (const row of NEW_YEAR_MATRIX) {
			const billing = compileFamilyBillingDraft({
				payer: { payerId: "p1", payerFullName: "Иванов И.И." },
				items: [
					{
						id: "i1",
						patientId: "p1",
						patientFullName: "Иванов И.И.",
						relationship: "self",
						serviceName: "Лечение кариеса",
						priceRub: 5000,
						quantity: 1,
						taxDeductionCategory: "1",
					},
				],
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.equal(billing.taxDeductionCertificates[0]?.taxYear, row.eveYear);
			assert.equal(billing.taxDeductionCertificates[0]?.certificateNumber, `СПР-${row.eveYear}/101`);

			const quote = calculateMedicalTourismQuote({
				patientFullName: "Ivanov Ivan",
				countryRu: "ОАЭ",
				countryEn: "UAE",
				targetCurrency: "USD",
				items: [{ serviceNameRu: "Имплантация", serviceNameEn: "Implant", quantity: 1, priceRub: 50000 }],
				quoteSequenceNumber: 7,
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_MORNING_UTC,
			});
			assert.equal(quote.quoteNumber, `MED-TOUR-${row.eveYear}-0007`);
			assert.equal(quote.dateIso, row.eveYmd);

			const xml = generateDmsClaimXml({
				records: [],
				clinic,
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(xml.includes(String(row.eveYear)), `DMS XML missing year ${row.eveYear}`);

			const claimCsv = generateDmsClaimCsv(
				[
					{
						visitDate: "",
						patientFullName: "Иванов И.И.",
						policyNumber: "POL-1",
						serviceName: "Осмотр",
					},
				],
				clinic,
				"СОГАЗ",
				{
					clinicTimezone: row.tz,
					referenceDate: NEW_YEAR_EVE_UTC,
				},
			);
			assert.ok(claimCsv.includes(row.eveYmd), `DMS CSV missing clinic date ${row.eveYmd}`);

			const invoiceHtml = generateDmsConsolidatedInvoiceHtml({
				records: [],
				clinicInfo: clinic,
				clinicTimezone: row.tz,
				referenceDate: VLAT_ONLY_NEW_YEAR_UTC,
			});
			assert.ok(invoiceHtml.includes(`(${row.vlatOnlyYear})`));

			const regCsv = exportRegistryToCsv([], { name: clinic.name, inn: clinic.inn }, "СОГАЗ", undefined, {
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_MORNING_UTC,
			});
			assert.ok(regCsv.includes(`Период: "${row.eveYear}"`) || regCsv.includes(`Период: ${row.eveYear}`));
		}
	});

	it("6. Warehouse PO, BOM stock validator, MDLP disposal act, DICOM, Radiology & SanPiN obey clinicTimezone", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const bomPo = generateSupplierPurchaseOrder({
				alerts: [
					{
						sku: "COMP-A2",
						nameRu: "Композит A2",
						cabinetId: "cab-1",
						previousQuantity: 1,
						remainingQuantity: 0,
						minThresholdQuantity: 2,
						alertLevel: "critical_out_of_stock",
						messageRu: "Заказать",
					},
				],
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(bomPo);
			assert.equal(bomPo.orderDate, row.eveYmd);
			assert.ok(bomPo.orderNumber.startsWith(`PO-${row.eveYear}-`));

			const warehousePo = generatePurchaseOrderFromReorderSuggestions({
				supplierId: "sup-1",
				supplierName: "Поставщик Тест",
				suggestions: [
					{
						inventoryItemId: "inv-1",
						itemName: "Перчатки",
						dailyUsage: 1,
						leadTimeDemand: 5,
						reorderPoint: 10,
						available: 1,
						stockQuantity: 1,
						onOrderQuantity: 0,
						coverDays: 30,
						cover: 30,
						suggestedQuantity: 20,
						status: "CRITICAL_REORDER",
						estimatedStockDepletionDays: 1,
						unitPriceKopecks: 50000,
					},
				],
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_MORNING_UTC,
			});
			assert.ok(warehousePo.orderNumber.startsWith(`PO-${row.eveYear}-`));

			const disposal = formatSeniorNurseDisposalActData({
				items: [],
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(disposal.actNumber.startsWith(`СПИС-${row.eveYmSlash}-`), `Got ${disposal.actNumber}`);
			assert.equal(disposal.actDate, row.eveYmd);

			assert.equal(formatDicomDateIso(null, row.tz, NEW_YEAR_EVE_UTC), row.eveYmd);
			assert.equal(formatDicomDateIso(NEW_YEAR_EVE_UTC, row.tz), row.eveYmd);
			assert.equal(formatDicomDateIso("2026-12-31", row.tz), "2026-12-31");
			const folder = buildStudyStorageFolderName({
				studyDate: null,
				patientName: "Иванов Иван",
				modality: "CT",
				sliceCount: 120,
				studyInstanceUid: "1.2.3.4.5.67890123",
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(folder.startsWith(`${row.eveYmd}_`));

			const radioMeta = extractRadiologyMetadata("Ivanov_T16.dcm", undefined, {
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.equal(radioMeta.acquisitionDate, row.eveCompact);

			assert.equal(
				calculateNextGeneralCleaningDate("invalid-date", "therapeutic", row.tz, NEW_YEAR_EVE_UTC),
				row.evePlus7,
			);
			assert.equal(
				calculateNextGeneralCleaningDate("2026-12-31", "therapeutic", row.tz),
				"2027-01-07",
			);

			assert.equal(
				generateChairsidePouchCode(NEW_YEAR_EVE_UTC, 14, "КП", row.tz),
				`КП-${row.eveMmDd}-14`,
			);
			assert.equal(
				normalizeChairsidePouchCode("14", row.tz, NEW_YEAR_EVE_UTC),
				`КП-${row.eveMmDd}-14`,
			);
		}
	});

	it("7. uiPreferencesSchema dynamically evaluates taxDocumentYear default in DEFAULT_CLINIC_TIMEZONE", () => {
		const parsed = uiPreferencesSchema.parse({});
		assert.equal(parsed.taxDocumentYear, getClinicYear(DEFAULT_CLINIC_TIMEZONE));
	});
});
