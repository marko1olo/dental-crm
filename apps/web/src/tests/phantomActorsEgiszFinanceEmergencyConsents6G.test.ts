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
	buildCdaXml,
	validateCdaSemanticRules,
	type CdaExportData,
} from "../components/egisz/egiszCdaValidator";
import {
	DEFAULT_EGISZ_CLINIC_PRESET,
	DEFAULT_EGISZ_DOCTOR_PRESET,
	SAMPLE_043U_PATIENT_PRESET,
	generateEgiszDentalCdaXml,
	type EgiszDentalCdaPayload,
} from "../components/egisz/egiszRemdEngine";
import { mapOutboxRowToRemdRecord } from "../components/egisz/journalData/outboxRowMapper";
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
import { OneCExportRequisitesTab } from "../components/finance/one-c/OneCExportRequisitesTab";
import { OneCRequisitesStrip } from "../components/finance/one-c/OneCRequisitesStrip";
import { buildAddendumConsentSummary } from "../components/consents/consentSummaryHelper";
import { Dsd2StudioModal } from "../components/dsd/Dsd2StudioModal";
import { formatEmergencyRelativeNotice } from "../components/emergency/emergencyModules/emergencyRescueTypes";
import { EmergencyBriefingGrid } from "../components/emergency/emergencyModules/EmergencyBriefingGrid";
import { EMERGENCY_SCENARIOS } from "../components/emergency/emergencyRescuePresets";
import { generateSmpDispatchCheatSheet } from "../components/emergency/engine/emergencyCheatSheetGenerator";
import { ScheduleSlotPickerCard } from "../components/copilot/cards/ScheduleSlotPickerCard";
import { renderPrescriptionSection } from "../components/copilot/resultCards/ResultPrescriptionSection";
import { CopilotVoiceStenographer } from "../components/copilot/CopilotVoiceStenographer";
import { getCurrentCopilotUiContext } from "../components/copilot/contextSync/contextStoreReader";
import { useAppStore } from "../store/appStore";
import type { RemdDocumentRecord } from "../components/egisz/egiszJournalData";

describe("6G Zero Phantom Actors: EGISZ CDA / REMD / FNS", () => {
	const baseCdaData: CdaExportData = {
		docTypeCode: "302",
		visitId: "v-101",
		patientId: "p-101",
		patientFullName: "Соколова Анна Владимировна",
		patientSnils: "112-233-445 95",
		patientBirthDate: "1988-06-14",
		patientGender: "female",
		clinicName: "ООО «Стоматология Север»",
		clinicOid: "1.2.643.5.1.13.13.12.2.77.9999",
		clinicOgrn: "1027700132195",
		clinicInn: "7701234567",
		doctorFullName: "Смирнов Алексей Павлович",
		doctorSnils: "112-233-445 95",
		doctorPosition: "Врач-стоматолог-терапевт",
		doctorPositionCode: "15",
		icd10Code: "K02.1",
		diagnosisText: "Кариес дентина",
		diagnosisTooth: "16",
	};

	it("egiszCdaValidator rejects empty patientFullName honestly without fabricating <family>Пациент</family>", () => {
		const emptyPatientData: CdaExportData = { ...baseCdaData, patientFullName: "   " };
		const emptyXml = buildCdaXml(emptyPatientData);
		assert.equal(emptyXml.includes("<family>Пациент</family>"), false);
		assert.equal(emptyXml.includes("<given>Пациент</given>"), false);
		assert.ok(emptyXml.includes("Не указано ФИО пациента"));

		const report = validateCdaSemanticRules(emptyPatientData, emptyXml, true, true);
		assert.equal(report.isValid, false);
		const identityRule = report.rules.find((r) => r.id === "RULE_PATIENT_IDENTITY");
		assert.equal(identityRule?.status, "failed");
		assert.ok(identityRule?.message.includes("Не указано ФИО пациента"));

		const singleWordXml = buildCdaXml({ ...baseCdaData, patientFullName: "Иванов" });
		assert.equal(singleWordXml.includes("Пациент"), false);
		assert.equal(singleWordXml.includes("<given></given>"), false);
		assert.ok(singleWordXml.includes("Ошибка генерации CDA"));

		const fullNameXml = buildCdaXml({ ...baseCdaData, patientFullName: "Иванов Иван Иванович" });
		assert.ok(fullNameXml.includes("<ClinicalDocument"));
		assert.ok(fullNameXml.includes("<family>Иванов</family>"));
		assert.ok(fullNameXml.includes("<given>Иван</given>"));
		assert.ok(fullNameXml.includes("<given>Иванович</given>"));

		const validXml = buildCdaXml(baseCdaData);
		assert.ok(validXml.includes("<family>Соколова</family>"));
		assert.ok(validXml.includes("<given>Анна</given>"));
		assert.ok(validXml.includes("<family>Смирнов</family>"));
	});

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

	it("outboxRowMapper leaves missing patient/doctor/moCertSubject empty instead of phantom strings", () => {
		const emptyRecord = mapOutboxRowToRemdRecord({
			id: "outbox-1",
			status: "signed",
			moSignaturePkcs7: "SIG_BASE64",
		});
		assert.equal(emptyRecord.patient.fullName, "");
		assert.equal(emptyRecord.doctor.fullName, "");
		assert.equal(emptyRecord.moSignature?.certificateSubject, "");

		const populated = mapOutboxRowToRemdRecord(
			{
				id: "outbox-2",
				status: "signed",
				patientFullName: "Волкова Ирина Сергеевна",
				doctorFullName: "Орлов Денис Игоревич",
				moSignaturePkcs7: "SIG_BASE64",
			},
			{ clinicName: "ООО «Северная Стоматология»" },
		);
		assert.equal(populated.patient.fullName, "Волкова Ирина Сергеевна");
		assert.equal(populated.doctor.fullName, "Орлов Денис Игоревич");
		assert.equal(populated.moSignature?.certificateSubject, "ООО «Северная Стоматология»");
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

		const namedRefund = generateFiscalRefundReceipt({
			items: [item],
			originalReceipt: { receiptNumber: "CHK-2", patientName: "Громов Виктор Олегович" },
			refundReason: "Отказ пациента",
		});
		assert.equal(namedRefund.patientName, "Громов Виктор Олегович");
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
		assert.ok(stripHtml.includes("—"));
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
		assert.ok(emptyNotice.includes("Контактный телефон клиники для связи: —"));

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
		assert.ok(filledNotice.includes("Лечащий врач: Д-р Морозова Е.А."));
		assert.ok(filledNotice.includes("+7 (843) 555-11-22."));

		const gridHtml = renderToStaticMarkup(
			React.createElement(EmergencyBriefingGrid, {
				activeScenario: EMERGENCY_SCENARIOS.anaphylactic_shock,
			}),
		);
		assert.equal(gridHtml.includes("Не указан"), false);
		assert.equal(gridHtml.includes('<div class="emergency-briefing-value">Пациент</div>'), false);
		assert.ok(gridHtml.includes('<div class="emergency-briefing-value">—</div>'));

		const cheatEmpty = generateSmpDispatchCheatSheet({
			clinicName: "",
			clinicAddress: "",
			cabinetNumber: "1",
			doctorFullName: "Д-р Орлов",
			patientFullName: "",
			patientAgeYears: 38,
			patientWeightKg: 75,
			patientGender: "male",
			medCardNumber: "б/н",
			scenarioId: "anaphylactic_shock",
			incidentStartTime: new Date("2026-01-15T10:00:00Z"),
			initialVitals: { bpSystolic: 80, bpDiastolic: 50, hr: 110, spo2: 92, rr: 22, consciousnessRu: "Спутанное" },
			completedSteps: [],
			patientOutcomeRu: "Стабилизирован",
		});
		assert.equal(cheatEmpty.includes("Пациент: ,"), false);
		assert.ok(cheatEmpty.includes("3. Пациент: 38 лет"));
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
