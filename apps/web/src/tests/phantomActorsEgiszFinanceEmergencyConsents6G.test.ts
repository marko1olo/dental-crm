/**
 * phantomActorsEgiszFinanceEmergencyConsents6G.test.ts
 *
 * 6G regression suite proving zero phantom actor fabrication ("Пациент", "Лечащий врач",
 * "Главный врач", "Клиника", "Не указан", "Врач клиники") across EGISZ CDA/REMD/FNS,
 * Finance/1C/Refunds/Family Print, Emergency Rescue, and Consents/DSD/Copilot cards.
 * Verifies both empty/whitespace inputs (honest errors / clean "—" / zero broken punctuation)
 * and real populated clinical identities (1:1 preservation).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	generateEgiszDentalCdaXml,
	type EgiszDentalCdaPayload,
} from "../components/egisz/egiszRemdEngine";
import {
	DEFAULT_EGISZ_CLINIC_PRESET,
	DEFAULT_EGISZ_DOCTOR_PRESET,
	SAMPLE_043U_PATIENT_PRESET,
} from "../components/egisz/__tests__/egiszTestFixtures";
import { mapOutboxRowToRemdRecord } from "../components/egisz/journalData/outboxRowMapper";
import { JournalTableRow } from "../components/egisz/tabs/journal/JournalTableRow";
import { generateForm043uPrintHtml } from "../components/egisz/printTemplates/print043uTemplate";
import { EgiszBackgroundQueueTable } from "../components/egisz/EgiszBackgroundQueueTable";
import {
	EgiszCertificatesHubModal,
	TaxDeductionCertificateDrawer,
} from "../components/egisz/EgiszCertificatesHubModal";
import { buildFamilyLedgerStatementHtml } from "../components/finance/familyBillingPrint";
import { generateFiscalRefundReceipt } from "../components/finance/fiscalEngine/refundAndCorrectionEngine";
import { DEFAULT_FALLBACK_SERVICES } from "../components/finance/refunds/refundServiceModalModules/refundConstants";
import { RefundServiceModal } from "../components/finance/refunds/RefundServiceModal";
import { RefundReceiptVerificationView } from "../components/finance/refunds/refundServiceModalModules/RefundReceiptVerificationView";
import { mapServicesToRefundableItems } from "../components/finance/refunds/refundServiceModalModules/refundUtils";
import { calculatePartialRefund } from "@dental/shared";
import { egiszRemdPackageSchema } from "@dental/shared/cda";
import { submitCdaPackageToRemd } from "../components/egisz/packageSender/remdApiSubmissions";
import { OneCExportRequisitesTab } from "../components/finance/one-c/OneCExportRequisitesTab";
import { OneCRequisitesStrip } from "../components/finance/one-c/OneCRequisitesStrip";
import { buildAddendumConsentSummary } from "../components/consents/consentSummaryHelper";
import { Dsd2StudioModal } from "../components/dsd/Dsd2StudioModal";
import {
	formatEmergencyRelativeNotice,
	generateSmpDispatchCheatSheet,
} from "../components/emergency/emergencyRescueEngine";
import { EmergencyBriefingGrid } from "../components/emergency/EmergencyBriefingGrid";
import { EMERGENCY_SCENARIOS } from "../components/emergency/emergencyRescuePresets";
import { ScheduleSlotPickerCard } from "../components/copilot/cards/ScheduleSlotPickerCard";
import { renderPrescriptionSection } from "../components/copilot/resultCards/ResultPrescriptionSection";
import { CopilotVoiceStenographer } from "../components/copilot/CopilotVoiceStenographer";
import { getCurrentCopilotUiContext } from "../components/copilot/contextSync/contextStoreReader";
import { useAppStore } from "../store/appStore";
import type { RemdDocumentRecord } from "../components/egisz/egiszJournalData";

describe("6G Zero Phantom Actors: EGISZ CDA / REMD / FNS", () => {
	it("egiszRemdEngine never fabricates <family>Пациент</family> on empty or single-word patientFullName for SEMD 105 and 303", () => {
		const basePayload: EgiszDentalCdaPayload = {
			docTypeCode: "105",
			clinic: DEFAULT_EGISZ_CLINIC_PRESET,
			doctor: DEFAULT_EGISZ_DOCTOR_PRESET,
			patient: SAMPLE_043U_PATIENT_PRESET,
			complaints: "Боль в зубе 46",
			toothStates: { 46: "Caries" },
			diagnoses: [{ icd10Code: "K02.1", icd10Name: "Кариес дентина", isPrimary: true, tooth: 46 }],
			procedures: [{ code: "A16.07.002.001", name: "Пломбирование", tooth: 46 }],
			recommendations: "Осмотр через 6 месяцев",
		};

		const empty105 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "105",
			patient: { ...basePayload.patient, patientFullName: "" },
		});
		assert.equal(empty105.includes("<family>Пациент</family>"), false);
		assert.equal(empty105.includes("<given>Пациент</given>"), false);
		assert.ok(empty105.includes("Не указано ФИО пациента"));

		const singleWord105 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "105",
			patient: { ...basePayload.patient, patientFullName: "Иванов" },
		});
		assert.equal(singleWord105.includes("Пациент"), false);
		assert.equal(singleWord105.includes("<given></given>"), false);
		assert.ok(singleWord105.includes("Не указано ФИО пациента"));

		const empty303 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "303",
			patient: { ...basePayload.patient, patientFullName: "  " },
		});
		assert.equal(empty303.includes("<family>Пациент</family>"), false);
		assert.ok(empty303.includes("Не указано ФИО пациента"));

		const singleWord303 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "303",
			patient: { ...basePayload.patient, patientFullName: "Иванов" },
		});
		assert.equal(singleWord303.includes("Пациент"), false);
		assert.ok(singleWord303.includes("Не указано ФИО пациента"));

		const full105 = generateEgiszDentalCdaXml({
			...basePayload,
			docTypeCode: "105",
			patient: { ...basePayload.patient, patientFullName: "Иванов Иван Иванович" },
		});
		assert.ok(full105.includes("<ClinicalDocument"));
		assert.ok(full105.includes("<family>Иванов</family>"));
		assert.ok(full105.includes("<given>Иван</given>"));
		assert.ok(full105.includes("<given>Иванович</given>"));

		const valid105 = generateEgiszDentalCdaXml(basePayload);
		assert.ok(valid105.includes("<family>Соколова</family>"));
		assert.ok(valid105.includes("<given>Анна</given>"));
	});

	it("outboxRowMapper leaves missing patient/doctor/moCertSubject and signature timestamps empty instead of phantom strings", () => {
		const emptyRecord = mapOutboxRowToRemdRecord({
			id: "outbox-1",
			status: "signed",
			doctorSignaturePkcs7: "DOC_SIG_BASE64",
			moSignaturePkcs7: "SIG_BASE64",
		});
		assert.equal(emptyRecord.patient.id, "");
		assert.equal(emptyRecord.patient.fullName, "");
		assert.equal(emptyRecord.patient.birthDate, "");
		assert.equal(emptyRecord.patient.cardNumber, "");
		assert.equal(emptyRecord.doctor.id, "");
		assert.equal(emptyRecord.doctor.fullName, "");
		assert.equal(emptyRecord.doctor.position, "");
		assert.equal(emptyRecord.doctor.specialty, "");
		assert.equal(emptyRecord.doctorSignature?.signedAt, "");
		assert.equal(emptyRecord.moSignature?.certificateSubject, "");
		assert.equal(emptyRecord.moSignature?.signedAt, "");

		const emptyRowHtml = renderToStaticMarkup(
			React.createElement(JournalTableRow, {
				rec: emptyRecord,
				isSelected: false,
				onSelectJournalId: () => {},
				onSingleZipExport: () => {},
				onSwitchToSignatureTab: () => {},
			}),
		);
		assert.ok(emptyRowHtml.includes("СЭМД 108"));
		assert.ok(emptyRowHtml.includes(">—</div>"));
		assert.equal(emptyRowHtml.includes("1990-01-01"), false);
		assert.equal(emptyRowHtml.includes(" • "), false);

		const populated = mapOutboxRowToRemdRecord(
			{
				id: "outbox-2",
				status: "signed",
				patientId: "pat-real-7",
				patientFullName: "Волкова Ирина Сергеевна",
				patientBirthDate: "1984-09-21",
				patient: { cardNumber: "К-2026-07" },
				doctorId: "doc-real-42",
				doctorFullName: "Орлов Денис Игоревич",
				doctorRole: "Стоматолог-терапевт",
				doctor: { specialty: "Стоматология хирургическая" },
				doctorSignaturePkcs7: "DOC_SIG_BASE64",
				doctorSignedAt: "2026-10-15T09:15:00.000Z",
				moSignaturePkcs7: "SIG_BASE64",
				moSignedAt: "2026-10-15T09:16:00.000Z",
			},
			{ clinicName: "ООО «Северная Стоматология»" },
		);
		assert.equal(populated.patient.id, "pat-real-7");
		assert.equal(populated.patient.fullName, "Волкова Ирина Сергеевна");
		assert.equal(populated.patient.birthDate, "1984-09-21");
		assert.equal(populated.patient.cardNumber, "К-2026-07");
		assert.equal(populated.doctor.id, "doc-real-42");
		assert.equal(populated.doctor.fullName, "Орлов Денис Игоревич");
		assert.equal(populated.doctor.position, "Стоматолог-терапевт");
		assert.equal(populated.doctor.specialty, "Стоматология хирургическая");
		assert.equal(populated.doctorSignature?.signedAt, "2026-10-15T09:15:00.000Z");
		assert.equal(populated.moSignature?.certificateSubject, "ООО «Северная Стоматология»");
		assert.equal(populated.moSignature?.signedAt, "2026-10-15T09:16:00.000Z");

		const populatedRowHtml = renderToStaticMarkup(
			React.createElement(JournalTableRow, {
				rec: populated,
				isSelected: false,
				onSelectJournalId: () => {},
				onSingleZipExport: () => {},
				onSwitchToSignatureTab: () => {},
			}),
		);
		assert.ok(populatedRowHtml.includes("СЭМД 108 • Орлов Денис Игоревич"));
	});

	it("submitCdaPackageToRemd emits strict egiszRemdPackageSchema body without phantom patientId or unrecognized keys", async () => {
		const originalFetch = globalThis.fetch;
		const capturedBodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			if (typeof init?.body === "string") {
				capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
			}
			return new Response(JSON.stringify({ outboxId: "outbox-strict-1", transactionId: "tx-1", regNumber: null }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			const docUuid = "11111111-2222-4333-8444-555555555555";
			const doctorSig = {
				signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
				certificateSerialNumber: "01D8A9F3000200004567",
				certificateSubject: "Орлов Денис Игоревич",
				signedAt: "2026-10-15T09:15:00.000Z",
				algorithmOid: "1.2.643.7.1.1.1.1",
				digestAlgorithmOid: "1.2.643.7.1.1.2.2",
			};

			// 1. Empty SNILS must omit metadata.patientSnils and never send phantom "patient"
			await submitCdaPackageToRemd({
				semdPayload: {
					docTypeCode: "105",
					documentUuid: docUuid,
					documentVersion: 2,
					clinic: DEFAULT_EGISZ_CLINIC_PRESET,
					doctor: DEFAULT_EGISZ_DOCTOR_PRESET,
					patient: { ...SAMPLE_043U_PATIENT_PRESET, patientSnils: "" },
					complaints: "Боль",
					toothStates: {},
					diagnoses: [],
					procedures: [],
					recommendations: "",
				},
				generatedXml: "\uFEFF<ClinicalDocument>\r\n<id/>\r\n</ClinicalDocument>\r\n",
				doctorSig,
				moSig: undefined,
			});

			// 2. Populated SNILS sends digits-only metadata.patientSnils; empty signedAt is NOT forged
			await submitCdaPackageToRemd({
				semdPayload: {
					docTypeCode: "108",
					documentUuid: docUuid,
					clinic: DEFAULT_EGISZ_CLINIC_PRESET,
					doctor: DEFAULT_EGISZ_DOCTOR_PRESET,
					patient: { ...SAMPLE_043U_PATIENT_PRESET, patientSnils: "112-233-445 95" },
					complaints: "Осмотр",
					toothStates: {},
					diagnoses: [],
					procedures: [],
					recommendations: "",
				},
				generatedXml: "<ClinicalDocument/>",
				doctorSig: { ...doctorSig, signedAt: "" },
				moSig: undefined,
			});

			assert.equal(capturedBodies.length, 2);
			const first = capturedBodies[0];
			assert.ok(first);
			assert.equal("patientId" in first, false);
			assert.equal("cdaXml" in first, false);
			assert.equal("clinicSignature" in first, false);
			assert.equal("docType" in first, false);
			assert.equal("visitId" in first, false);
			assert.equal(first.xmlCanonicalPayload, "<ClinicalDocument>\n<id/>\n</ClinicalDocument>");
			const firstParsed = egiszRemdPackageSchema.safeParse(first);
			assert.equal(firstParsed.success, true, firstParsed.success ? "" : JSON.stringify(firstParsed.error.issues));
			assert.equal(firstParsed.success ? firstParsed.data.metadata.patientSnils : "ERR", undefined);

			const second = capturedBodies[1];
			assert.ok(second);
			assert.equal("patientId" in second, false);
			const secondMeta = second.metadata as Record<string, unknown>;
			assert.equal(secondMeta.patientSnils, "11223344595");
			const secondSig = second.doctorSignature as Record<string, unknown>;
			assert.equal(secondSig.signedAt, "");
			assert.equal(egiszRemdPackageSchema.safeParse(second).success, false, "Empty signedAt must fail strict schema instead of being forged");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("print043uTemplate, EgiszBackgroundQueueTable, and EgiszCertificatesHubModal render clean dashes without phantom strings", () => {
		const emptyPrintHtml = generateForm043uPrintHtml({
			docTypeCode: "105",
			clinic: DEFAULT_EGISZ_CLINIC_PRESET,
			doctor: { ...DEFAULT_EGISZ_DOCTOR_PRESET, doctorFullName: "" },
			patient: { ...SAMPLE_043U_PATIENT_PRESET, patientFullName: "", patientSnils: "" },
			complaints: "",
			toothStates: {},
			diagnoses: [],
			procedures: [],
			recommendations: "",
		});
		assert.equal(emptyPrintHtml.includes("Не указан"), false);
		assert.equal(emptyPrintHtml.includes(" — </title>"), false);
		assert.equal(emptyPrintHtml.includes("___________________ / <"), false);
		assert.ok(emptyPrintHtml.includes("СНИЛС:</span> —"));

		const realPrintHtml = generateForm043uPrintHtml({
			docTypeCode: "105",
			clinic: DEFAULT_EGISZ_CLINIC_PRESET,
			doctor: DEFAULT_EGISZ_DOCTOR_PRESET,
			patient: SAMPLE_043U_PATIENT_PRESET,
			complaints: "",
			toothStates: {},
			diagnoses: [],
			procedures: [],
			recommendations: "",
		});
		assert.ok(realPrintHtml.includes("Соколова Анна Владимировна"));
		assert.ok(realPrintHtml.includes(SAMPLE_043U_PATIENT_PRESET.patientSnils ?? ""));

		const queueRecord = mapOutboxRowToRemdRecord({ id: "q-empty", status: "draft" });
		const queueHtml = renderToStaticMarkup(
			React.createElement(EgiszBackgroundQueueTable, {
				records: [queueRecord as RemdDocumentRecord],
			}),
		);
		assert.ok(queueHtml.includes('<span class="text-[var(--ink)]">—</span>'));
		assert.equal(queueHtml.includes('<span class="text-[var(--ink)]">Пациент</span>'), false);

		const drawerEmptyHtml = renderToStaticMarkup(
			React.createElement(TaxDeductionCertificateDrawer, {
				patientName: "",
				patientInn: "",
				payments: [],
			}),
		);
		assert.equal(drawerEmptyHtml.includes("не указан"), false);
		assert.equal(drawerEmptyHtml.includes("ИНН:"), false);
		assert.ok(drawerEmptyHtml.includes("Справка для налогового вычета (13% НДФЛ)"));

		const hubEmptyHtml = renderToStaticMarkup(
			React.createElement(EgiszCertificatesHubModal, {
				isOpen: true,
				onClose: () => {},
				initialSection: "tax_deduction",
				payments: [],
			}),
		);
		assert.equal(hubEmptyHtml.includes(">Пациент<"), false);
		assert.equal(hubEmptyHtml.includes("не указан"), false);
	});
});

describe("6G Zero Phantom Actors: Finance / 1C / Refunds / Family Print", () => {
	it("familyBillingPrint renders em-dash when headFullName is empty and preserves real head name 1:1", () => {
		const emptyHtml = buildFamilyLedgerStatementHtml({
			clinicName: "ООО «Клиника»",
			familyGroupName: "Семья Орловых",
			headFullName: "",
			currentBalanceRub: 12000,
			entries: [],
		});
		assert.equal(emptyHtml.includes("Не указан"), false);
		assert.ok(emptyHtml.includes("Глава семьи (ответственный):</strong> —"));

		const populatedHtml = buildFamilyLedgerStatementHtml({
			clinicName: "ООО «Клиника»",
			familyGroupName: "Семья Орловых",
			headFullName: "Орлов Павел Андреевич",
			currentBalanceRub: 12000,
			entries: [],
		});
		assert.ok(populatedHtml.includes("Орлов Павел Андреевич"));
	});

	it("refundAndCorrectionEngine never fabricates 'Пациент' on missing patientName and preserves real names", () => {
		const item = {
			id: "t-1",
			toothNumber: 46,
			code804n: "A16.07.002.001",
			name: "Пломба",
			priceRub: 4500,
			unitPriceRub: 4500,
			discountRub: 0,
			quantity: 1,
			category: "Терапия",
			stageKind: "stage_1_therapy" as const,
		};

		const emptyRefund = generateFiscalRefundReceipt({
			items: [item],
			originalReceipt: { receiptNumber: "CHK-1" },
			refundReason: "Отказ пациента",
		});
		assert.equal(emptyRefund.patientName, "");
		assert.notEqual(emptyRefund.patientName, "Пациент");
		assert.equal(emptyRefund.customerContact, "");
		assert.notEqual(emptyRefund.customerContact, "+7 000 000-00-00");

		const wsRefund = generateFiscalRefundReceipt({
			items: [item],
			originalReceipt: { receiptNumber: "CHK-1B", customerContact: "   " },
			refundReason: "Отказ пациента",
		});
		assert.equal(wsRefund.customerContact, "");

		const namedRefund = generateFiscalRefundReceipt({
			items: [item],
			originalReceipt: {
				receiptNumber: "CHK-2",
				patientName: "Громов Виктор Олегович",
				customerContact: "gromov@clinic.test",
			},
			refundReason: "Отказ пациента",
		});
		assert.equal(namedRefund.patientName, "Громов Виктор Олегович");
		assert.equal(namedRefund.customerContact, "gromov@clinic.test");
	});

	it("RefundServiceModal, refundConstants, OneCExportRequisitesTab, and OneCRequisitesStrip emit zero phantom actors and clean grammar", () => {
		for (const srv of DEFAULT_FALLBACK_SERVICES) {
			assert.equal(srv.doctorName, "");
			assert.notEqual(srv.doctorName, "Лечащий врач");
		}

		const refundEmptyDoctorHtml = renderToStaticMarkup(
			React.createElement(RefundServiceModal, {
				isOpen: true,
				onClose: () => {},
				invoiceId: "11111111-1111-4111-8111-111111111111",
				invoiceNumber: "СЧ-101",
				patientId: "22222222-2222-4222-8222-222222222222",
				patientName: "Кузнецова Ольга",
				services: [{ id: "s1", name: "Осмотр", priceRub: 1500, quantity: 1 }],
			}),
		);
		assert.equal(refundEmptyDoctorHtml.includes("Лечащий врач"), false);
		assert.equal(refundEmptyDoctorHtml.includes("ведомости врача ."), false);
		assert.equal(refundEmptyDoctorHtml.includes("Врач: •"), false);

		const refundNamedDoctorHtml = renderToStaticMarkup(
			React.createElement(RefundServiceModal, {
				isOpen: true,
				onClose: () => {},
				invoiceId: "11111111-1111-4111-8111-111111111111",
				invoiceNumber: "СЧ-102",
				patientId: "22222222-2222-4222-8222-222222222222",
				patientName: "Кузнецова Ольга",
				doctorName: "Петрова Мария Ивановна",
				services: [{ id: "s1", name: "Осмотр", priceRub: 1500, quantity: 1 }],
			}),
		);
		assert.ok(refundNamedDoctorHtml.includes("Петрова Мария Ивановна"));

		const mappedRefundItems = mapServicesToRefundableItems(
			[{ id: "s1", name: "Осмотр", priceRub: 1500, quantity: 1 }],
			"",
			0,
		);
		assert.equal(mappedRefundItems[0]?.doctorName, "");
		const refundCalc = calculatePartialRefund({
			invoiceId: "11111111-1111-4111-8111-111111111111",
			invoiceNumber: "СЧ-103",
			patientId: "22222222-2222-4222-8222-222222222222",
			patientName: "Кузнецова Ольга",
			cashierFullName: "",
			paymentMethod: "card",
			items: mappedRefundItems,
			refundRequests: [{ itemId: "s1", quantityToRefund: 1 }],
			reasonCategory: "patient_refusal",
			defaultDoctorCommissionPct: 0,
		});
		const receiptViewHtml = renderToStaticMarkup(
			React.createElement(RefundReceiptVerificationView, {
				completedResult: refundCalc,
				clinicInfo: { name: "ООО «Клиника»", inn: "7701234567" },
				receiptQrPayload: "",
				fiscalInfo: null,
			}),
		);
		assert.equal(receiptViewHtml.includes("Лечащий врач"), false);
		assert.ok(receiptViewHtml.includes("КАССОВЫЙ ЧЕК / ВОЗВРАТ ПРИХОДА"));

		const reqTabHtml = renderToStaticMarkup(
			React.createElement(OneCExportRequisitesTab, {
				clinicName: "",
				clinicInn: "",
				clinicKpp: "",
				patientName: "",
				patientPhone: "",
				patientInn: "",
				selectedContract: "Д-1",
				setSelectedContract: () => {},
				selectedContractDate: "2026-01-10",
				setSelectedContractDate: () => {},
			}),
		);
		assert.equal(reqTabHtml.includes("Не указан"), false);

		const stripHtml = renderToStaticMarkup(
			React.createElement(OneCRequisitesStrip, {
				isEditingRequisites: false,
				setIsEditingRequisites: () => {},
				docType: "act",
				setDocType: () => {},
				actNumber: "АКТ-1",
				setActNumber: () => {},
				docDate: "2026-01-10",
				setDocDate: () => {},
				customDoctorName: "",
				setCustomDoctorName: () => {},
				todayIso: "2026-01-10",
			}),
		);
		assert.equal(stripHtml.includes("Не указан"), false);
		assert.equal(stripHtml.includes("Врач:"), false);
		assert.ok(stripHtml.includes("Акт"));
		assert.ok(stripHtml.includes("АКТ-1"));

		const stripWithDoctorHtml = renderToStaticMarkup(
			React.createElement(OneCRequisitesStrip, {
				isEditingRequisites: false,
				setIsEditingRequisites: () => {},
				docType: "act",
				setDocType: () => {},
				actNumber: "АКТ-1",
				setActNumber: () => {},
				docDate: "2026-01-10",
				setDocDate: () => {},
				customDoctorName: "Петрова Мария Ивановна",
				setCustomDoctorName: () => {},
				todayIso: "2026-01-10",
			}),
		);
		assert.ok(stripWithDoctorHtml.includes("Врач:"));
		assert.ok(stripWithDoctorHtml.includes("Петрова Мария Ивановна"));
	});
});

describe("6G Zero Phantom Actors: Emergency, Consents & Copilot", () => {
	it("emergencyRescueTypes, EmergencyBriefingGrid, and cheat sheet omit phantom 'Пациент'/'не указан' and preserve punctuation", () => {
		const emptyNotice = formatEmergencyRelativeNotice({
			clinicName: "",
			clinicAddress: "",
			clinicPhone: "",
			cabinetNumber: "2",
			patientName: "",
			scenarioTitleRu: "Анафилактический шок",
			doctorFullName: "",
		});
		assert.equal(emptyNotice.includes("Пациент: Пациент"), false);
		assert.equal(emptyNotice.includes("не указан"), false);
		assert.equal(emptyNotice.includes("Лечащий врач: ."), false);
		assert.ok(emptyNotice.includes("Пациент: —"));
		assert.ok(emptyNotice.includes("Телефон клиники: —"));

		const filledNotice = formatEmergencyRelativeNotice({
			clinicName: "Альфа Дент",
			clinicAddress: "г. Казань, ул. Баумана, 5",
			clinicPhone: "+7 (843) 555-11-22",
			cabinetNumber: "2",
			patientName: "Савельев Игорь",
			scenarioTitleRu: "Анафилактический шок",
			doctorFullName: "Д-р Морозова Е.А.",
		});
		assert.ok(filledNotice.includes("Пациент: Савельев Игорь"));
		assert.ok(filledNotice.includes("Врач: Д-р Морозова Е.А."));
		assert.ok(filledNotice.includes("+7 (843) 555-11-22."));

		const gridHtml = renderToStaticMarkup(
			React.createElement(EmergencyBriefingGrid, {
				activeScenario: EMERGENCY_SCENARIOS.anaphylactic_shock,
			}),
		);
		assert.equal(gridHtml.includes("Не указан"), false);
		assert.equal(gridHtml.includes(">Пациент</div>"), false);
		assert.ok(gridHtml.includes(">—</div>"));

		const cheatEmpty = generateSmpDispatchCheatSheet({
			clinicName: "",
			clinicAddress: "",
			cabinetNumber: "1",
			doctorFullName: "Д-р Орлов",
			patientFullName: "",
			scenarioId: "anaphylactic_shock",
			completedSteps: [],
		});
		assert.equal(cheatEmpty.includes("Пациент:"), false);
		assert.ok(cheatEmpty.includes("Анафилактический шок"));
	});

	it("consentSummaryHelper renders dashes on empty names and preserves real identities 1:1", () => {
		const emptyMemo = buildAddendumConsentSummary({});
		assert.equal(emptyMemo.includes("Пациент: Пациент"), false);
		assert.equal(emptyMemo.includes("Лечащий врач: Лечащий врач"), false);
		assert.ok(emptyMemo.includes("Пациент: —"));
		assert.ok(emptyMemo.includes("Лечащий врач: —"));
		assert.ok(emptyMemo.includes("Клиника: —"));

		const realMemo = buildAddendumConsentSummary({
			patientName: "Белова Светлана Юрьевна",
			doctorName: "Зайцев Максим Олегович",
			clinicName: "ООО «Улыбка Плюс»",
			toothNumbers: "36, 37",
		});
		assert.ok(realMemo.includes("Пациент: Белова Светлана Юрьевна"));
		assert.ok(realMemo.includes("Лечащий врач: Зайцев Максим Олегович"));
		assert.ok(realMemo.includes("Клиника: ООО «Улыбка Плюс»"));
	});

	it("ScheduleSlotPickerCard, ResultPrescriptionSection, CopilotVoiceStenographer, and contextStoreReader emit zero phantom actors", () => {
		const slotEmptyHtml = renderToStaticMarkup(
			React.createElement(ScheduleSlotPickerCard, {
				data: {
					doctorId: "d-1",
					doctorName: "",
					slots: [{ id: "s-1", time: "10:00", isAvailable: true }],
				},
			}),
		);
		assert.equal(slotEmptyHtml.includes("Врач клиники"), false);
		assert.ok(slotEmptyHtml.includes("—"));

		const slotNamedHtml = renderToStaticMarkup(
			React.createElement(ScheduleSlotPickerCard, {
				data: {
					doctorId: "d-1",
					doctorName: "Д-р Ковалёв С.Н.",
					slots: [{ id: "s-1", time: "10:00", isAvailable: true }],
				},
			}),
		);
		assert.ok(slotNamedHtml.includes("Д-р Ковалёв С.Н."));

		const rxEmptyNode = renderPrescriptionSection("create_prescription_107", {
			drugs: [],
		});
		assert.ok(rxEmptyNode);
		const rxEmptyHtml = renderToStaticMarkup(React.createElement(React.Fragment, null, rxEmptyNode));
		assert.equal(rxEmptyHtml.includes("Лечащий врач"), false);
		assert.equal(rxEmptyHtml.includes("Пациент клиники"), false);
		assert.ok(rxEmptyHtml.includes("—"));

		const stenoEmptyHtml = renderToStaticMarkup(
			React.createElement(CopilotVoiceStenographer, { isOpen: true }),
		);
		assert.equal(stenoEmptyHtml.includes("Пациент •"), false);
		assert.equal(stenoEmptyHtml.includes("> • "), false);

		const dsdEmptyHtml = renderToStaticMarkup(
			React.createElement(Dsd2StudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "demo-patient",
			}),
		);
		assert.equal(dsdEmptyHtml.includes("Пациент ·"), false);
		assert.equal(dsdEmptyHtml.includes(" · Цифровое"), false);
		assert.ok(dsdEmptyHtml.includes("Цифровое моделирование и согласование"));

		const todayIso = new Date().toISOString();
		useAppStore.setState({
			currentView: "schedule",
			dashboard: {
				clinicSettings: { profile: { mode: "small_clinic", timezone: "UTC" } },
				appointments: [
					{
						id: "appt-anon",
						startsAt: todayIso,
						status: "planned",
					},
				],
				patients: [],
			} as ReturnType<typeof useAppStore.getState>["dashboard"],
		});
		const uiCtx = getCurrentCopilotUiContext();
		assert.ok(uiCtx.todayScheduleSummary);
		assert.equal(uiCtx.todayScheduleSummary.includes(" пациент "), false);
		assert.equal(uiCtx.todayScheduleSummary.includes("  ("), false);
	});
});
