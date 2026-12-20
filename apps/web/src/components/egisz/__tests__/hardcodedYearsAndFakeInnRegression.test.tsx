import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	buildTaxYearOptions,
	resolveClinicCurrentYear,
	TaxDeductionCertificateDrawer,
} from "../EgiszCertificatesHubModal";
import { FnsTaxMetaSection } from "../tabs/fnsTax/FnsTaxMetaSection";
import { mapOutboxRowToRemdRecord } from "../journalData/outboxRowMapper";
import { XmlTelemetryPassportGrid } from "../tabs/xmlPreview/XmlTelemetryPassportGrid";
import { generateFnsTaxXmlFilename } from "../engine/egiszFilenames";
import { buildCdaParticipantsXml } from "../cdaValidator/cdaXmlHeaderParticipant";
import { submitCdaPackageToRemd } from "../packageSender/remdApiSubmissions";
import { useClinicalSemdState } from "../remdState/useClinicalSemdState";
import { useFnsTaxState } from "../remdState/useFnsTaxState";
import {
	buildCleaningYearOptions,
	GeneralCleaningScheduleTopBar,
} from "../../sanpin/GeneralCleaningScheduleTopBar";
import { useRosterComputations } from "../../schedule/roster/rosterOperations/useRosterComputations";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { setRuntimeDemoMode } from "../../../lib/demoMode.js";

function findNumberInput(node: ReactNode): ReactElement<{
	type?: string;
	onChange?: (e: { target: { value: string } }) => void;
}> | null {
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findNumberInput(item);
			if (found) return found;
		}
		return null;
	}
	if (!isValidElement<{ type?: string; children?: ReactNode; onChange?: (e: { target: { value: string } }) => void }>(node)) {
		return null;
	}
	if (node.props.type === "number" && typeof node.props.onChange === "function") {
		return node;
	}
	if (node.props.children !== undefined) {
		return findNumberInput(node.props.children);
	}
	return null;
}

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

	it("FnsTaxMetaSection falls back to dynamic clinic year instead of hardcoded 2026", () => {
		const capturedYears: number[] = [];
		const element = FnsTaxMetaSection({
			taxDocNumber: "СПР-1",
			onTaxDocNumberChange: () => {},
			taxYear: 2027,
			onTaxYearChange: (year) => capturedYears.push(year),
			taxSignerName: "Руководитель",
			onTaxSignerNameChange: () => {},
			clinicTimezone: "Europe/Moscow",
			referenceDate: "2026-12-31T21:30:00Z",
		});
		const numberInput = findNumberInput(element);
		assert.ok(numberInput, "FnsTaxMetaSection must render a numeric year input");
		assert.ok(numberInput.props.onChange, "Year input must attach onChange handler");

		numberInput.props.onChange({ target: { value: "" } });
		numberInput.props.onChange({ target: { value: "2025" } });
		assert.deepEqual(capturedYears, [2027, 2025]);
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

	it("XmlTelemetryPassportGrid renders neutral placeholders instead of fake patient/doctor/clinic", () => {
		const emptyHtml = renderToString(
			createElement(XmlTelemetryPassportGrid, {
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
			createElement(XmlTelemetryPassportGrid, {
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

	it("buildCdaParticipantsXml uses nullFlavor=NI instead of fake zero SNILS when doctorSnils is missing", () => {
		const xml = buildCdaParticipantsXml(
			{
				docTypeCode: "105",
				patientId: "p-1",
				patientFullName: "Тестов А.Б.",
				patientBirthDate: "1990-01-01",
				patientGender: "male",
				clinicName: "ООО «Клиника»",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.11111",
				clinicOgrn: "1027700132195",
				clinicInn: "7707083893",
				doctorFullName: "Петрова М.О.",
				doctorSnils: "",
				doctorPosition: "Врач-стоматолог",
				doctorPositionCode: "71",
				icd10Code: "K02.1",
				diagnosisText: "Кариес",
				toothStates: {},
				procedures: [],
			},
			{
				effectiveTime: "20270101003000+0300",
				visitTime: "20270101003000+0300",
				birthTime: "19900101",
				genderCode: "1",
				genderLabel: "Мужской",
				docId: "DOC-1",
				docRoot: "1.2.643.5.1.13.13.12.2.77.11111",
				patientLast: "Тестов",
				patientFirst: "А.",
				patientMiddle: "Б.",
				doctorLast: "Петрова",
				doctorFirst: "М.",
				doctorMiddle: "О.",
				doctorPos: "Врач-стоматолог",
				doctorPosCode: "71",
			},
		);
		assert.equal(xml.includes("00000000000"), false, "Must never emit 11 fake zeros for missing doctor SNILS");
		assert.match(xml, /<legalAuthenticator>[\s\S]*?<id nullFlavor="NI"\/>/);
	});

	it("submitCdaPackageToRemd rejects honestly instead of sending a phantom UUID when crypto.randomUUID is unavailable", async () => {
		const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
		Object.defineProperty(globalThis, "crypto", {
			value: undefined,
			configurable: true,
			writable: true,
		});
		try {
			await assert.rejects(
				() =>
					submitCdaPackageToRemd({
						semdPayload: {
							docTypeCode: "105",
							documentUuid: "",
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
								patientGender: "male",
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
					}),
				/Не указан идентификатор документа/,
			);
		} finally {
			if (originalDescriptor) {
				Object.defineProperty(globalThis, "crypto", originalDescriptor);
			}
		}
	});

	it("GeneralCleaningScheduleTopBar uses dynamic [year-1, year, year+1] options", () => {
		const mskNewYearInstant = "2026-12-31T21:30:00Z";
		assert.deepEqual(
			buildCleaningYearOptions("Europe/Moscow", undefined, mskNewYearInstant),
			[2026, 2027, 2028],
		);
		assert.deepEqual(
			buildCleaningYearOptions("UTC", undefined, mskNewYearInstant),
			[2025, 2026, 2027],
		);
		assert.deepEqual(
			buildCleaningYearOptions("Europe/Moscow", 2024, mskNewYearInstant),
			[2024, 2026, 2027, 2028],
		);

		const html = renderToString(
			createElement(GeneralCleaningScheduleTopBar, {
				selectedMonth: 0,
				setSelectedMonth: () => {},
				selectedYear: 2027,
				setSelectedYear: () => {},
				roomFilter: "all",
				setRoomFilter: () => {},
				isAutopilotLoading: false,
				onGenerateMonthlySchedule: () => {},
				clinicTimezone: "Europe/Moscow",
				referenceDate: mskNewYearInstant,
			}),
		);
		assert.ok(html.includes("2027 г."));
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
		let capturedTaxYear = -1;

		const Probe = () => {
			const clinical = useClinicalSemdState();
			const fns = useFnsTaxState(undefined, clinical.clinic, clinical.doctor);
			capturedClinicInn = clinical.clinic.clinicInn;
			capturedDoctorName = clinical.doctor.doctorFullName;
			capturedPatientName = clinical.patient.patientFullName;
			capturedTaxYear = fns.taxYear;
			return null;
		};

		renderToString(createElement(Probe));
		assert.equal(capturedClinicInn, "");
		assert.equal(capturedDoctorName, "");
		assert.equal(capturedPatientName, "");
		assert.equal(
			capturedTaxYear,
			Number.parseInt(getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE).slice(0, 4), 10),
		);
	});

	it("copyToClinicClipboard returns false honestly when clipboard and document are unavailable", async () => {
		assert.equal(await copyToClinicClipboard(""), false);
		assert.equal(await copyToClinicClipboard("<ClinicalDocument/>"), false);
	});
});
