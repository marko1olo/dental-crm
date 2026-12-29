import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	buildTaxYearOptions,
	resolveClinicCurrentYear,
	TaxDeductionCertificateDrawer,
} from "../EgiszCertificatesHubModal";
import { mapOutboxRowToRemdRecord } from "../journalData/outboxRowMapper";
import { EgiszXmlPreviewTab } from "../tabs/EgiszXmlPreviewTab";
import { generateFnsTaxXmlFilename } from "../engine/egiszFilenames";
import { submitCdaPackageToRemd } from "../packageSender/remdApiSubmissions";
import { createEmptySemdDiagnosis, createEmptySemdProcedure, useClinicalSemdState } from "../remdState/useClinicalSemdState";
import { runEgisz043uPreflight } from "../egiszRemdEngine";
import { useFnsTaxState } from "../remdState/useFnsTaxState";
import { useRosterComputations } from "../../schedule/roster/rosterOperations/useRosterComputations";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { setRuntimeDemoMode } from "../../../lib/demoMode.js";

describe("Dynamic Clinic Year, Timezone Rollover & Zero Fake INN/Patient Regression", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
	});

	it("resolves clinic year accurately across midnight 2026->2027 rollover and invalid timezones", () => {
		const mskNewYearInstant = "2026-12-31T21:30:00Z"; // 2027-01-01 00:30 MSK, still 2026-12-31 UTC
		assert.equal(resolveClinicCurrentYear("Europe/Moscow", mskNewYearInstant), 2027);
		assert.equal(resolveClinicCurrentYear("UTC", mskNewYearInstant), 2026);

		const vladivostokNewYearInstant = "2026-12-31T14:30:00Z"; // 2027-01-01 00:30 +10, still 2026 MSK
		assert.equal(resolveClinicCurrentYear("Asia/Vladivostok", vladivostokNewYearInstant), 2027);
		assert.equal(resolveClinicCurrentYear("Europe/Moscow", vladivostokNewYearInstant), 2026);

		assert.equal(resolveClinicCurrentYear("Not/A_Zone", mskNewYearInstant), 2027);
		assert.equal(resolveClinicCurrentYear(undefined, mskNewYearInstant), 2027);
	});

	it("builds dynamic tax deduction year options including 2027 and renders them in drawer", () => {
		const mskNewYearInstant = "2026-12-31T21:30:00Z";
		assert.deepEqual(
			buildTaxYearOptions("Europe/Moscow", undefined, mskNewYearInstant),
			[2027, 2026, 2025, 2024],
		);
		assert.deepEqual(
			buildTaxYearOptions("UTC", undefined, mskNewYearInstant),
			[2026, 2025, 2024, 2023],
		);
		assert.deepEqual(
			buildTaxYearOptions("Europe/Moscow", 2021, mskNewYearInstant),
			[2027, 2026, 2025, 2024, 2021],
		);

		const html = renderToString(
			createElement(TaxDeductionCertificateDrawer, {
				patientName: "Тестовый Пациент",
				payments: [],
				clinicTimezone: "Europe/Moscow",
				referenceDate: mskNewYearInstant,
			}),
		);
		assert.ok(html.includes("2027 год"), "Tax drawer must default selected value to 2027 when MSK enters 2027");
		assert.equal(html.includes("2026 год"), false, "Closed DenteSelect shows only active dynamic year 2027");
	});

	it("outboxRowMapper does not substitute fake INN, OGRN, OID, clinic name, or cert serial", () => {
		const record = mapOutboxRowToRemdRecord({
			id: "outbox-empty-clinic",
			status: "draft",
			doctorSignaturePkcs7: "BASE64SIG",
		});
		assert.equal(record.clinic.inn, "");
		assert.equal(record.clinic.ogrn, "");
		assert.equal(record.clinic.oid, "");
		assert.equal(record.clinic.name, "");
		assert.equal(record.doctorSignature?.certificateSerialNumber, "");

		const withRealClinic = mapOutboxRowToRemdRecord(
			{ id: "outbox-real-clinic", status: "signed" },
			{
				clinicName: "ООО «Реальная Клиника»",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.99999",
				clinicOgrn: "1027700132195",
				clinicInn: "7707083893",
			},
		);
		assert.equal(withRealClinic.clinic.inn, "7707083893");
		assert.equal(withRealClinic.clinic.ogrn, "1027700132195");
		assert.equal(withRealClinic.clinic.name, "ООО «Реальная Клиника»");
	});

	it("EgiszXmlPreviewTab renders neutral placeholders instead of fake patient/doctor/clinic", () => {
		const emptyHtml = renderToString(
			createElement(EgiszXmlPreviewTab, {
				generatedXml: "<ClinicalDocument/>",
				xmlValidation: { tagCount: 1 },
				onValidateCdaXml: () => {},
				onDownloadXml: () => {},
				onExportCurrentPackageZip: () => {},
				onSendToRegistry: () => {},
				onCopyXml: () => {},
				isSending: false,
				semdDocCode: "105",
				clinic: {
					clinicName: "",
					clinicOid: "",
					clinicOgrn: "",
					clinicInn: "",
					clinicAddress: "",
					clinicPhone: "",
				},
				doctor: {
					doctorFullName: "",
					doctorSnils: "",
					doctorPosition: "",
					doctorPositionCode: "",
				},
				patient: {
					patientId: "",
					cardNumber: "",
					patientFullName: "",
					patientBirthDate: "",
					patientGender: "male",
				},
				diagnoses: [],
				procedures: [],
			}),
		);
		assert.ok(emptyHtml.includes("Пациент не указан"));
		assert.ok(emptyHtml.includes("Врач не указан"));
		assert.ok(emptyHtml.includes("Организация не указана"));
		assert.equal(emptyHtml.includes("Смирнов Алексей Викторович"), false);
		assert.equal(emptyHtml.includes("Иванов Сергей Владимирович"), false);
		assert.equal(emptyHtml.includes("ООО «ДЕНТЕ КЛИНИК»"), false);
		assert.equal(emptyHtml.includes("1157746123457"), false);

		const populatedHtml = renderToString(
			createElement(EgiszXmlPreviewTab, {
				generatedXml: "<ClinicalDocument/>",
				xmlValidation: { tagCount: 1 },
				onValidateCdaXml: () => {},
				onDownloadXml: () => {},
				onExportCurrentPackageZip: () => {},
				onSendToRegistry: () => {},
				onCopyXml: () => {},
				isSending: false,
				semdDocCode: "105",
				clinic: {
					clinicName: "ООО «Стоматология Север»",
					clinicOid: "1.2.643.5.1.13.13.12.2.77.11111",
					clinicOgrn: "1027700132195",
					clinicInn: "7707083893",
					clinicAddress: "",
					clinicPhone: "",
				},
				doctor: {
					doctorFullName: "Петрова Мария Олеговна",
					doctorSnils: "123-456-789 64",
					doctorPosition: "Врач-стоматолог",
					doctorPositionCode: "71",
				},
				patient: {
					patientId: "p-1",
					cardNumber: "K-1",
					patientFullName: "Волков Андрей Петрович",
					patientBirthDate: "1990-05-10",
					patientGender: "male",
				},
				diagnoses: [],
				procedures: [],
			}),
		);
		assert.ok(populatedHtml.includes("Волков Андрей Петрович"));
		assert.ok(populatedHtml.includes("Петрова Мария Олеговна"));
		assert.ok(populatedHtml.includes("ООО «Стоматология Север»"));
		assert.ok(populatedHtml.includes("1027700132195"));
	});

	it("generateFnsTaxXmlFilename formats dates in clinic timezone across midnight", () => {
		const basePayload = {
			documentNumber: "SPR-1",
			documentDate: "2026-12-31T21:30:00Z",
			taxYear: 2027,
			clinic: { name: "ООО «Клиника»", inn: "7707083893", ogrn: "1027700132195" },
			taxpayer: { fullName: "Тестов А.Б." },
			patient: { fullName: "Тестов А.Б.", relationshipCode: "1" as const },
			payments: [],
			signer: { fullName: "Директор", position: "Главный врач" },
		};

		const mskFile = generateFnsTaxXmlFilename(basePayload, "Europe/Moscow");
		const utcFile = generateFnsTaxXmlFilename(basePayload, "UTC");
		assert.equal(mskFile, "UT_SPROPLMED_7707083893_20270101_SPR-1.xml");
		assert.equal(utcFile, "UT_SPROPLMED_7707083893_20261231_SPR-1.xml");

		const dateOnlyFile = generateFnsTaxXmlFilename(
			{ ...basePayload, documentDate: "2026-08-28" },
			"America/New_York",
		);
		assert.equal(dateOnlyFile, "UT_SPROPLMED_7707083893_20260828_SPR-1.xml");

		const emptyInnFile = generateFnsTaxXmlFilename(
			{
				...basePayload,
				clinic: { ...basePayload.clinic, inn: "" },
			},
			"Europe/Moscow",
		);
		assert.equal(emptyInnFile, "UT_SPROPLMED_NO_INN_20270101_SPR-1.xml");
		assert.equal(emptyInnFile.includes("0000000000"), false);
	});

	it("submitCdaPackageToRemd fails closed without fabricating UUIDs when documentUuid is missing or invalid", async () => {
		const originalFetch = globalThis.fetch;
		const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
		let fetchCalls = 0;
		let lastSentBody: Record<string, unknown> | null = null;
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			fetchCalls += 1;
			if (typeof init?.body === "string") {
				lastSentBody = JSON.parse(init.body) as Record<string, unknown>;
			}
			return new Response(JSON.stringify({ outboxId: "outbox-uuid-ok", transactionId: "tx-ok", regNumber: null }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const buildPayload = (documentUuid: string) => ({
			semdPayload: {
				docTypeCode: "105" as const,
				documentUuid,
				clinic: {
					clinicName: "ООО «Клиника»",
					clinicOid: "1.2.643.5.1.13.13.12.2.77.11111",
					clinicOgrn: "1027700132195",
					clinicInn: "7707083893",
					clinicAddress: "",
					clinicPhone: "",
				},
				doctor: {
					doctorFullName: "Петрова М.О.",
					doctorSnils: "",
					doctorPosition: "Врач",
					doctorPositionCode: "71",
				},
				patient: {
					patientId: "p-1",
					cardNumber: "1",
					patientFullName: "Тестов А.Б.",
					patientBirthDate: "1990-01-01",
					patientGender: "male" as const,
				},
				complaints: "",
				toothStates: {},
				diagnoses: [],
				procedures: [],
				recommendations: "",
			},
			generatedXml: "<ClinicalDocument/>",
			doctorSig: undefined,
			moSig: undefined,
		});

		try {
			// 1. Missing UUID even when crypto.randomUUID IS available must reject without network calls
			await assert.rejects(
				() => submitCdaPackageToRemd(buildPayload("")),
				/Сначала сохраните и выберите документ для отправки/,
			);
			// 2. Non-UUID legacy string must reject without network calls
			await assert.rejects(
				() => submitCdaPackageToRemd(buildPayload("DOC-REMD-102-TEST-001")),
				/Сначала сохраните и выберите документ для отправки/,
			);
			// 3. Missing UUID when crypto is unavailable also rejects with the same clear error
			Object.defineProperty(globalThis, "crypto", {
				value: undefined,
				configurable: true,
				writable: true,
			});
			await assert.rejects(
				() => submitCdaPackageToRemd(buildPayload("   ")),
				/Сначала сохраните и выберите документ для отправки/,
			);
			assert.equal(fetchCalls, 0, "Invalid/missing documentUuid must never trigger fetch");

			// 4. Valid urn:uuid: prefix is stripped and submitted cleanly
			const validUuid = "11111111-2222-4333-8444-555555555555";
			const txId = await submitCdaPackageToRemd(buildPayload(`URN:UUID:${validUuid}`));
			assert.equal(txId, "tx-ok");
			assert.equal(fetchCalls, 1);
			assert.equal(lastSentBody?.["documentId"], validUuid);
		} finally {
			globalThis.fetch = originalFetch;
			if (originalDescriptor) {
				Object.defineProperty(globalThis, "crypto", originalDescriptor);
			}
		}
	});

	it("useRosterComputations falls back to clinicTimezone year and month instead of 2026/8", () => {
		let captured: { selectedYear: number; selectedMonth: number } | null = null;
		const Probe = ({ weekStartDateIso, tz }: { weekStartDateIso: string; tz: string }) => {
			const res = useRosterComputations({
				shifts: [],
				staffList: [],
				weekStartDateIso,
				weekEndDateIso: weekStartDateIso,
				clinicTimezone: tz,
				referenceDate: "2026-12-31T21:30:00Z",
			});
			captured = { selectedYear: res.selectedYear, selectedMonth: res.selectedMonth };
			return null;
		};

		renderToString(createElement(Probe, { weekStartDateIso: "", tz: "Europe/Moscow" }));
		assert.deepEqual(captured, { selectedYear: 2027, selectedMonth: 1 });

		renderToString(createElement(Probe, { weekStartDateIso: "", tz: "UTC" }));
		assert.deepEqual(captured, { selectedYear: 2026, selectedMonth: 12 });

		renderToString(createElement(Probe, { weekStartDateIso: "2027-03-08", tz: "Europe/Moscow" }));
		assert.deepEqual(captured, { selectedYear: 2027, selectedMonth: 3 });
	});

	it("useClinicalSemdState and useFnsTaxState do not leak demo presets in production mode", () => {
		setRuntimeDemoMode(false);
		let capturedClinicInn = "UNSET";
		let capturedDoctorName = "UNSET";
		let capturedPatientName = "UNSET";
		let capturedSelectedTooth: number | null | undefined = undefined;
		let capturedTaxYear = -1;

		const Probe = () => {
			const clinical = useClinicalSemdState();
			const fns = useFnsTaxState(undefined, clinical.clinic, clinical.doctor);
			capturedClinicInn = clinical.clinic.clinicInn;
			capturedDoctorName = clinical.doctor.doctorFullName;
			capturedPatientName = clinical.patient.patientFullName;
			capturedSelectedTooth = clinical.selectedTooth;
			capturedTaxYear = fns.taxYear;
			return null;
		};

		renderToString(createElement(Probe));
		assert.equal(capturedClinicInn, "");
		assert.equal(capturedDoctorName, "");
		assert.equal(capturedPatientName, "");
		assert.equal(capturedSelectedTooth, null, "selectedTooth must not default to phantom tooth 46");
		assert.equal(
			capturedTaxYear,
			Number.parseInt(getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE).slice(0, 4), 10),
		);
	});

	it("useClinicalSemdState leaves documentUuid empty instead of fabricating crypto.randomUUID when unsaved", () => {
		setRuntimeDemoMode(false);
		let capturedDocUuid = "UNSET";
		let capturedValidUuid = "UNSET";
		const Probe = () => {
			const unsaved = useClinicalSemdState();
			const saved = useClinicalSemdState({ documentUuid: "URN:UUID:11111111-2222-4333-8444-555555555555" });
			capturedDocUuid = unsaved.semdPayload.documentUuid ?? "MISSING";
			capturedValidUuid = saved.semdPayload.documentUuid ?? "MISSING";
			return null;
		};
		renderToString(createElement(Probe));
		assert.equal(capturedDocUuid, "");
		assert.equal(capturedValidUuid, "11111111-2222-4333-8444-555555555555");
	});

	it("createEmptySemdDiagnosis returns honest empty fields without phantom K02.1 and fails preflight check", () => {
		const emptyPrimary = createEmptySemdDiagnosis(true, 16);
		assert.equal(emptyPrimary.icd10Code, "");
		assert.equal(emptyPrimary.icd10Name, "");
		assert.equal(emptyPrimary.isPrimary, true);
		assert.equal(emptyPrimary.tooth, 16);
		assert.deepEqual(emptyPrimary.surfaces, []);

		const emptySecondary = createEmptySemdDiagnosis(false);
		assert.equal(emptySecondary.icd10Code, "");
		assert.equal(emptySecondary.isPrimary, false);
		assert.equal(emptySecondary.tooth, undefined);

		const report = runEgisz043uPreflight({
			docTypeCode: "105",
			documentUuid: "00000000-0000-4000-8000-000000000099",
			documentVersion: 1,
			encounterDate: "2026-12-29T10:00:00Z",
			clinic: {
				clinicName: "ООО «Тестовая клиника»",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.99999",
				clinicOgrn: "1027700132195",
				clinicInn: "7707083893",
				clinicAddress: "",
				clinicPhone: "",
			},
			doctor: {
				doctorFullName: "Петрова Мария Олеговна",
				doctorSnils: "",
				doctorPosition: "Врач-стоматолог",
				doctorPositionCode: "71",
			},
			patient: {
				patientId: "p-1",
				cardNumber: "1",
				patientFullName: "Тестов А.Б.",
				patientBirthDate: "1990-01-01",
				patientGender: "male",
			},
			complaints: "",
			toothStates: {},
			diagnoses: [emptyPrimary],
			procedures: [],
			recommendations: "",
		});
		const diagCheck = report.checks.find((c) => c.id === "diag_missing");
		assert.equal(diagCheck?.status, "failed", "Empty diagnosis must fail ICD-10 preflight honestly");
	});

	it("createEmptySemdProcedure returns honest empty fields without phantom B01.065.001 or tooth 46 and fails preflight", () => {
		const emptyProc = createEmptySemdProcedure();
		assert.equal(emptyProc.code, "");
		assert.equal(emptyProc.name, "");
		assert.equal(emptyProc.tooth, undefined);
		assert.equal(emptyProc.quantity, 1);

		const procWithTooth = createEmptySemdProcedure(24);
		assert.equal(procWithTooth.code, "");
		assert.equal(procWithTooth.name, "");
		assert.equal(procWithTooth.tooth, 24);
		assert.equal(procWithTooth.quantity, 1);

		const basePayload = {
			documentUuid: "00000000-0000-4000-8000-000000000098",
			documentVersion: 1,
			encounterDate: "2026-12-29T10:00:00Z",
			clinic: {
				clinicName: "ООО «Тестовая клиника»",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.99999",
				clinicOgrn: "1027700132195",
				clinicInn: "7707083893",
				clinicAddress: "",
				clinicPhone: "",
			},
			doctor: {
				doctorFullName: "Петрова Мария Олеговна",
				doctorSnils: "",
				doctorPosition: "Врач-стоматолог",
				doctorPositionCode: "71",
			},
			patient: {
				patientId: "p-1",
				cardNumber: "1",
				patientFullName: "Тестов А.Б.",
				patientBirthDate: "1990-01-01",
				patientGender: "male",
			},
			complaints: "",
			toothStates: {},
			diagnoses: [{ icd10Code: "K02.1", icd10Name: "Кариес дентина", isPrimary: true }],
			recommendations: "",
		};

		const report303 = runEgisz043uPreflight({ ...basePayload, docTypeCode: "303", procedures: [emptyProc] });
		assert.equal(report303.checks.find((c) => c.id === "proc_804n_incomplete")?.status, "failed");
		assert.equal(report303.checks.find((c) => c.id === "proc_804n_ok"), undefined);

		const report105 = runEgisz043uPreflight({ ...basePayload, docTypeCode: "105", procedures: [emptyProc] });
		assert.equal(report105.checks.find((c) => c.id === "proc_804n_incomplete")?.status, "failed");

		const validReport303 = runEgisz043uPreflight({
			...basePayload,
			docTypeCode: "303",
			procedures: [{ code: "B01.065.001", name: "Осмотр", quantity: 1 }],
		});
		assert.equal(validReport303.checks.find((c) => c.id === "proc_804n_ok")?.status, "passed");
	});

	it("generateEgiszDentalCdaXml rejects empty patientId and birthDate without phantom 'pat' or '1980-01-01'", async () => {
		const { generateEgiszDentalCdaXml } = await import("../egiszRemdEngine");
		const { generateClinicalDocumentHeader } = await import("@dental/shared/cda");
		const basePayload = {
			documentUuid: "00000000-0000-4000-8000-000000000097",
			documentVersion: 1,
			encounterDate: "2026-12-29T10:00:00Z",
			clinic: {
				clinicName: "ООО «Тестовая клиника»",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.99999",
				clinicOgrn: "1027700132195",
				clinicInn: "7707083893",
				clinicAddress: "",
				clinicPhone: "",
			},
			doctor: {
				doctorFullName: "Петрова Мария Олеговна",
				doctorSnils: "123-456-789 64",
				doctorPosition: "Врач-стоматолог",
				doctorPositionCode: "71",
			},
			patient: {
				patientId: "p-1",
				cardNumber: "",
				patientFullName: "Тестов Алексей Петрович",
				patientBirthDate: "1990-05-10",
				patientGender: "male",
				patientSnils: "112-233-445 95",
			},
			complaints: "",
			toothStates: {},
			diagnoses: [{ icd10Code: "K02.1", icd10Name: "Кариес дентина", isPrimary: true }],
			procedures: [],
			recommendations: "",
		};

		// 1. Empty patientId must fail validation instead of emitting extension="pat"
		const xmlMissingPatId = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "108",
			patient: { ...basePayload.patient, patientId: "" },
		});
		assert.equal(xmlMissingPatId.includes('extension="pat"'), false);
		assert.ok(xmlMissingPatId.includes("patient.patientId"));

		// 2. Empty birthDate with valid patientId on SEMD 108 must fail validation without phantom 1980-01-01
		const xmlMissingBirth108 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "108",
			patient: { ...basePayload.patient, patientBirthDate: "" },
		});
		assert.equal(xmlMissingBirth108.includes("19800101"), false);
		assert.equal(xmlMissingBirth108.includes("1980-01-01"), false);
		assert.ok(xmlMissingBirth108.includes("Дата рождения обязательна"));

		// 3. Whitespace-only birthDate with valid patientId on SEMD 108 must fail validation
		const xmlBlankBirth108 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "108",
			patient: { ...basePayload.patient, patientBirthDate: "   " },
		});
		assert.equal(xmlBlankBirth108.includes("19800101"), false);
		assert.ok(xmlBlankBirth108.includes("Дата рождения обязательна"));

		// 4. Empty birthDate on SEMD 105 must emit nullFlavor="NI" without phantom 19800101
		const xmlMissingBirth105 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "105",
			patient: { ...basePayload.patient, patientBirthDate: "" },
		});
		assert.ok(xmlMissingBirth105.includes('<birthTime nullFlavor="NI"/>'));
		assert.equal(xmlMissingBirth105.includes("19800101"), false);
		assert.equal(xmlMissingBirth105.includes("1980-01-01"), false);

		const headerWithoutBirth = generateClinicalDocumentHeader({
			docKind: "105",
			docTypeNsiCode: "105",
			docTitle: "Протокол консультации",
			templateOids: ["1.2.643.5.1.13.13.11.1527"],
			documentId: "00000000-0000-4000-8000-000000000096",
			visitDate: new Date("2026-12-29T10:00:00Z"),
			patient: {
				patientId: "",
				name: { last: "Тестов", first: "Алексей" },
				birthDate: null,
				gender: "male",
			},
			doctor: {
				name: { last: "Петрова", first: "Мария" },
				snils: "123-456-789 64",
			},
			clinic: {
				name: "ООО «Тестовая клиника»",
				oid: "1.2.643.5.1.13.13.12.2.77.99999",
			},
		});
		assert.ok(headerWithoutBirth.includes('<birthTime nullFlavor="NI"/>'));
		assert.equal(headerWithoutBirth.includes("19800101"), false);

		const headerWithInvalidBirth = generateClinicalDocumentHeader({
			docKind: "105",
			docTypeNsiCode: "105",
			docTitle: "Протокол консультации",
			templateOids: ["1.2.643.5.1.13.13.11.1527"],
			documentId: "00000000-0000-4000-8000-000000000095",
			visitDate: new Date("2026-12-29T10:00:00Z"),
			patient: {
				patientId: "p-1",
				name: { last: "Тестов", first: "Алексей" },
				birthDate: "not-a-date",
				gender: "male",
			},
			doctor: {
				name: { last: "Петрова", first: "Мария" },
				snils: "123-456-789 64",
			},
			clinic: {
				name: "ООО «Тестовая клиника»",
				oid: "1.2.643.5.1.13.13.12.2.77.99999",
			},
		});
		assert.ok(headerWithInvalidBirth.includes('<birthTime nullFlavor="NI"/>'));
		assert.equal(headerWithInvalidBirth.includes("19800101"), false);
	});

	it("copyToClinicClipboard returns false honestly when clipboard and document are unavailable", async () => {
		assert.equal(await copyToClinicClipboard(""), false);
		assert.equal(await copyToClinicClipboard("<ClinicalDocument/>"), false);
	});
});
