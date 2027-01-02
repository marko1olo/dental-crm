/**
 * batch14ModalHeightDebrandTel6G.test.tsx — Regression suite for Batch 14:
 * 1. BookingSlotsErrorFallback & BookingSlotGrid: no fake +78000000000, sanitized tel:, dynamic Primary CTA.
 * 2. ChairsidePatientSummaryCard: raw tel: replaced with sanitizeTelHref (non-clickable span on invalid phone).
 * 3. buildRecallMessageContent: zero hardcoded "ДЕНТЕ"/"dente.clinic", clean neutral fallback & encoded baseUrl.
 * 4. 7 leads/ WhatsApp components + formatLeadWhatsAppMessage: zero "DENTE", reads clinicName prop or store.
 * 5. RecordDiariesTab: preserves full digitalSignatureHash without .slice(0, 20) + "…".
 * 6. Modal height contracts stay <= 88dvh in live rendered TSX modals (DenteDrawer, PlanScanViewerModal, CareMemoSheet, FunnelModal).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BookingSlotsErrorFallback } from "../components/booking/BookingSlotsErrorFallback";
import { BookingSlotGrid } from "../components/booking/BookingSlotGrid";
import { ChairsidePatientSummaryCard } from "../components/visit/mobileChairside/ChairsidePatientQuickBar";
import { buildRecallMessageContent } from "../components/recalls/recallMessageContentBuilder";
import type { PatientRecallItem } from "../components/recalls/recallRecordTypes";
import { formatLeadWhatsAppMessage } from "../components/leads/card/leadCardFormatters";
import { LeadCardContactBar } from "../components/leads/card/LeadCardContactBar";
import { ColumnFocusCardPhoneRow } from "../components/leads/columnFocusModal/ColumnFocusCardPhoneRow";
import { ColumnFocusTableContactCells } from "../components/leads/columnFocusModal/ColumnFocusTableContactCells";
import { ColumnFocusTableView } from "../components/leads/columnFocusModal/ColumnFocusTableView";
import { LeadFormContactBar } from "../components/leads/leadForm/LeadFormContactBar";
import { LeadMobileCardActionButtons } from "../components/leads/mobile/LeadMobileCardActionButtons";
import { LeadMobileSheetContactCard } from "../components/leads/mobile/LeadMobileSheetContactCard";
import {
	FUNNEL_MODAL_BODY_STYLE,
	FUNNEL_MODAL_CONTAINER_STYLE,
} from "../components/leads/leadsFunnelAnalyticsModules/types";
import { DenteDrawer } from "../components/ui/DenteDrawer";
import { PlanScanViewerModal } from "../components/imaging/PlanScanViewerModal";
import { CareMemoSheet } from "../components/portal/patientCabinet/sheets/CareMemoSheet";
import type { PatientCareMemo } from "../components/portal/patientCabinet/patientCareInstructionsEngine";
import { RecordDiariesTab } from "../components/emr/record/tabs/RecordDiariesTab";
import { DEFAULT_MEDICAL_CARD_DATA } from "../components/emr/medicalCardCatalogData";
import type { MedicalRecordData } from "../components/emr/types/recordDataTypes";
import { useAppStore } from "../store/appStore";
import type { Lead } from "../store/leadsStore";

function extractDecodedWaTexts(html: string): string[] {
	const results: string[] = [];
	const hrefRe = /href="(https:\/\/wa\.me\/[^"]+)"/g;
	for (const match of html.matchAll(hrefRe)) {
		const rawUrl = (match[1] ?? "").replace(/&amp;/g, "&");
		const parsed = new URL(rawUrl);
		const text = parsed.searchParams.get("text");
		if (text !== null) results.push(text);
	}
	return results;
}

const SAMPLE_LEAD: Lead = {
	id: "lead-b14-1",
	name: "Анна",
	phone: "+7 (999) 123-45-67",
	source: "site",
	status: "new",
};

const SAMPLE_RECALL: PatientRecallItem = {
	id: "rec-b14-1",
	patientId: "pat 101/x",
	fullName: "Смирнов Алексей Викторович",
	phone: "+7 (916) 450-12-34",
	category: "hygiene",
	categoryLabel: "Гигиена 6 мес.",
	lastVisitDate: "2026-02-15",
	dueDate: "2026-08-15",
	daysOverdue: 14,
	urgency: "due_now",
	attendingDoctorName: "Кузнецова Е.В.",
	status: "pending",
};

const SAMPLE_CARE_MEMO: PatientCareMemo = {
	id: "memo-b14-1",
	memoDateIso: "2026-12-29",
	interventionType: "caries",
	interventionTypeNameRu: "Лечение кариеса",
	patientName: "Тестовый Пациент",
	patientPhone: "+79995551234",
	toothFdi: "16",
	procedureName: "Пломбирование",
	doctorName: "Врач Тест",
	doctorSpecialty: "Терапевт",
	clinicName: "Север Дент",
	clinicPhone: "+79995551234",
	clinicEmergencyPhone: "",
	recommendations: [],
	medications: [],
	warningSigns: [],
	dietaryRules: [],
	hygieneRules: [],
	activityRestrictions: [],
	nextVisitRecommendedText: "Через 6 месяцев",
	qrCodeSvg: "<svg></svg>",
	whatsAppMessageText: "",
	whatsAppText: "",
	whatsAppDeepLink: "",
	smsText: "",
	smsDeepLink: "",
	printHtml: "<p>Памятка</p>",
};

describe("Batch 14: Modal 88dvh cap, hotline/tel sanitation, leads & recall debranding", () => {
	it("1. BookingSlotsErrorFallback omits fake hotline, sanitizes real clinicPhone, and keeps 1 Primary CTA", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(BookingSlotsErrorFallback, {
				slotError: "Таймаут связи",
				onRetry: () => {},
			}),
		);
		assert.equal(emptyHtml.includes("+78000000000"), false);
		assert.equal(emptyHtml.includes('data-testid="call-clinic-btn"'), false);
		assert.ok(emptyHtml.includes('data-testid="retry-slots-btn"'));
		assert.ok(emptyHtml.includes("bg-[var(--primary)]"));

		const validHtml = renderToStaticMarkup(
			React.createElement(BookingSlotsErrorFallback, {
				slotError: "Таймаут связи",
				clinicPhone: "+7 (999) 555-12-34",
				onRetry: () => {},
			}),
		);
		assert.ok(validHtml.includes('href="tel:+79995551234"'));
		assert.equal(validHtml.includes("+78000000000"), false);
		assert.equal(validHtml.includes("bg-[var(--primary)]"), false, "Retry must step down to secondary when call CTA is primary");

		const xssHtml = renderToStaticMarkup(
			React.createElement(BookingSlotsErrorFallback, {
				slotError: "Ошибка сети",
				clinicPhone: "javascript:alert(1)",
				onRetry: () => {},
			}),
		);
		assert.equal(xssHtml.includes('href="tel:'), false);
		assert.equal(xssHtml.includes('data-testid="call-clinic-btn"'), false);

		const gridHtml = renderToStaticMarkup(
			React.createElement(BookingSlotGrid, {
				slotsLoading: false,
				filteredSlots: [],
				activePeriodFilter: "all",
				morningSlots: [],
				afternoonSlots: [],
				eveningSlots: [],
				selectedSlot: null,
				onSelectSlot: () => {},
				slotError: "Сбой соединения",
				clinicPhone: "8 (495) 111-22-33",
				onRetry: () => {},
			}),
		);
		assert.ok(gridHtml.includes('href="tel:84951112233"'), "BookingSlotGrid must forward clinicPhone without blind +7 coercion");

		const gridRuHtml = renderToStaticMarkup(
			React.createElement(BookingSlotGrid, {
				slotsLoading: false,
				filteredSlots: [],
				activePeriodFilter: "all",
				morningSlots: [],
				afternoonSlots: [],
				eveningSlots: [],
				selectedSlot: null,
				onSelectSlot: () => {},
				slotError: "Сбой соединения",
				clinicPhone: "8 (495) 111-22-33",
				countryCode: "RU",
				onRetry: () => {},
			}),
		);
		assert.ok(gridRuHtml.includes('href="tel:+74951112233"'), "BookingSlotGrid must forward countryCode RU to fallback");

		const gridDeHtml = renderToStaticMarkup(
			React.createElement(BookingSlotGrid, {
				slotsLoading: false,
				filteredSlots: [],
				activePeriodFilter: "all",
				morningSlots: [],
				afternoonSlots: [],
				eveningSlots: [],
				selectedSlot: null,
				onSelectSlot: () => {},
				slotError: "Сбой соединения",
				clinicPhone: "030 12345678",
				countryCode: "DE",
				onRetry: () => {},
			}),
		);
		assert.ok(gridDeHtml.includes('href="tel:+493012345678"'), "BookingSlotGrid must normalize DE phone when countryCode=DE");

		const gridKzHtml = renderToStaticMarkup(
			React.createElement(BookingSlotGrid, {
				slotsLoading: false,
				filteredSlots: [],
				activePeriodFilter: "all",
				morningSlots: [],
				afternoonSlots: [],
				eveningSlots: [],
				selectedSlot: null,
				onSelectSlot: () => {},
				slotError: "Сбой соединения",
				clinicPhone: "8 701 123 45 67",
				countryCode: "KZ",
				onRetry: () => {},
			}),
		);
		assert.ok(gridKzHtml.includes('href="tel:+77011234567"'), "BookingSlotGrid must normalize KZ phone when countryCode=KZ");
	});

	it("2. ChairsidePatientSummaryCard sanitizes tel: links and renders plain span for invalid phones", () => {
		const validHtml = renderToStaticMarkup(
			React.createElement(ChairsidePatientSummaryCard, {
				activePatient: { id: "p-1", phone: "+7 (926) 777-88-99" },
				activeAppointment: null,
				patientAge: "34 года",
				consolidatedAllergyChip: null,
			}),
		);
		assert.ok(validHtml.includes('href="tel:+79267778899"'));
		assert.ok(validHtml.includes('data-testid="mobile-chairside-workspace-phone-link"'));

		const badHtml = renderToStaticMarkup(
			React.createElement(ChairsidePatientSummaryCard, {
				activePatient: { id: "p-2", phone: "javascript:alert(document.domain)" },
				activeAppointment: null,
				patientAge: "34 года",
				consolidatedAllergyChip: null,
			}),
		);
		assert.equal(badHtml.includes("href="), false);
		assert.equal(badHtml.includes('data-testid="mobile-chairside-workspace-phone-link"'), false);
		assert.ok(badHtml.includes('data-testid="mobile-chairside-workspace-phone-text"'));
	});

	it("3. buildRecallMessageContent removes hardcoded ДЕНТЕ and dente.clinic across all channels/categories", () => {
		const categories = ["hygiene", "implants", "orthodontics", "endodontics"] as const;
		const channels = ["sms", "telegram", "whatsapp"] as const;

		for (const category of categories) {
			for (const channel of channels) {
				const msg = buildRecallMessageContent({ ...SAMPLE_RECALL, category }, channel);
				assert.equal(/ДЕНТЕ|DENTE|dente\.clinic/i.test(msg), false, `Default ${channel}/${category} leaked brand or fake domain`);
				assert.equal(msg.includes("«»"), false, `Default ${channel}/${category} leaked empty quotes`);
				assert.equal(/:\s*$/.test(msg), false, `Default ${channel}/${category} left dangling colon without URL`);
			}
		}

		const customSms = buildRecallMessageContent(SAMPLE_RECALL, "sms", "Белый Клык", "https://clinic.example/");
		assert.ok(customSms.includes("в Белый Клык"));
		assert.ok(customSms.includes("https://clinic.example/booking?pat=pat%20101%2Fx&recall=hygiene"));
		assert.ok(customSms.length <= 160);
	});

	it("4. formatLeadWhatsAppMessage and all 7 leads/ WhatsApp components avoid hardcoded DENTE brand", () => {
		assert.equal(
			formatLeadWhatsAppMessage("  Иван  ", ""),
			"Здравствуйте, Иван! Пишем из стоматологической клиники.",
		);
		assert.equal(
			formatLeadWhatsAppMessage("", "Альфа Стом", "по поводу вашей заявки"),
			"Здравствуйте! Пишем из стоматологии «Альфа Стом» по поводу вашей заявки.",
		);

		const prevDashboard = useAppStore.getState().dashboard;
		try {
			const clinicName = "Север Дент";
			const elements = [
				React.createElement(LeadCardContactBar, { lead: SAMPLE_LEAD, clinicName }),
				React.createElement(ColumnFocusCardPhoneRow, { lead: SAMPLE_LEAD, clinicName }),
				React.createElement("table", null, React.createElement("tbody", null, React.createElement("tr", null, React.createElement(ColumnFocusTableContactCells, { lead: SAMPLE_LEAD, channelLabel: "Сайт", dropReasonMatch: null, clinicName })))),
				React.createElement(ColumnFocusTableView, {
					displayLeads: [SAMPLE_LEAD],
					visibleLeads: [SAMPLE_LEAD],
					selectedLeadIds: new Set<string>(),
					onToggleSelectLead: () => {},
					onToggleSelectAll: () => {},
					onEditLead: () => {},
					onStatusChange: () => {},
					onScheduleLead: () => {},
					onCreatePatient: () => {},
					onClose: () => {},
					nextStageInfo: null,
					visibleLimit: 60,
					onLoadMore: () => {},
					clinicName,
				}),
				React.createElement(LeadFormContactBar, { currentLead: SAMPLE_LEAD, borderColor: "var(--line)", clinicName }),
				React.createElement(LeadMobileCardActionButtons, { lead: SAMPLE_LEAD, rawPhone: "79991234567", onSchedule: () => {}, clinicName }),
				React.createElement(LeadMobileSheetContactCard, { name: "Анна", phone: SAMPLE_LEAD.phone, rawPhone: "79991234567", clinicName }),
			];

			for (const [idx, el] of elements.entries()) {
				const html = renderToStaticMarkup(el);
				const waTexts = extractDecodedWaTexts(html);
				assert.ok(waTexts.length >= 1, `Component #${idx} must emit at least one WhatsApp link`);
				for (const txt of waTexts) {
					assert.equal(/DENTE|ДЕНТЕ|Вас беспокоит/i.test(txt), false, `Component #${idx} leaked forbidden text: ${txt}`);
					assert.ok(txt.includes("Север Дент"), `Component #${idx} must interpolate explicit clinicName: ${txt}`);
				}
			}

			// Verify empty-clinic fallback uses neutral phrasing instead of brand
			useAppStore.setState({ dashboard: null });
			const fallbackElements = [
				React.createElement(LeadCardContactBar, { lead: SAMPLE_LEAD }),
				React.createElement(ColumnFocusCardPhoneRow, { lead: SAMPLE_LEAD }),
				React.createElement("table", null, React.createElement("tbody", null, React.createElement("tr", null, React.createElement(ColumnFocusTableContactCells, { lead: SAMPLE_LEAD, channelLabel: "Сайт", dropReasonMatch: null })))),
				React.createElement(ColumnFocusTableView, {
					displayLeads: [SAMPLE_LEAD],
					visibleLeads: [SAMPLE_LEAD],
					selectedLeadIds: new Set<string>(),
					onToggleSelectLead: () => {},
					onToggleSelectAll: () => {},
					onEditLead: () => {},
					onStatusChange: () => {},
					onScheduleLead: () => {},
					onCreatePatient: () => {},
					onClose: () => {},
					nextStageInfo: null,
					visibleLimit: 60,
					onLoadMore: () => {},
				}),
				React.createElement(LeadFormContactBar, { currentLead: SAMPLE_LEAD, borderColor: "var(--line)" }),
				React.createElement(LeadMobileCardActionButtons, { lead: SAMPLE_LEAD, rawPhone: "79991234567", onSchedule: () => {} }),
				React.createElement(LeadMobileSheetContactCard, { name: "Анна", phone: SAMPLE_LEAD.phone, rawPhone: "79991234567" }),
			];
			for (const [idx, el] of fallbackElements.entries()) {
				const fallbackTexts = extractDecodedWaTexts(renderToStaticMarkup(el));
				assert.ok(fallbackTexts.length >= 1, `Fallback component #${idx} must emit WhatsApp link`);
				for (const txt of fallbackTexts) {
					assert.equal(/DENTE|ДЕНТЕ|Вас беспокоит/i.test(txt), false, `Fallback #${idx} leaked brand: ${txt}`);
					assert.ok(txt.includes("стоматологической клиники"), `Fallback #${idx} must stay neutral: ${txt}`);
				}
			}
		} finally {
			useAppStore.setState({ dashboard: prevDashboard });
		}
	});

	it("5. RecordDiariesTab renders full digitalSignatureHash without JS slice ellipsis truncation", () => {
		const fullHash = "a4f891b8d234e6c7901ef5b89a03b51e7845cd1209384756abcdef1234567890";
		const formData: MedicalRecordData = {
			...DEFAULT_MEDICAL_CARD_DATA,
			passport: {
				...DEFAULT_MEDICAL_CARD_DATA.passport,
				medicalCardNumber: "100",
				patientFullName: "Тестов Тест Тестович",
				attendingDoctorFullName: "Врач Тест",
				attendingDoctorSpecialty: "Терапевт",
			},
			visitDiaries: [
				{
					id: "diary-hash-1",
					entryDate: "2026-12-29",
					entryTime: "10:00",
					doctorFullName: "Врач Тест",
					doctorSpecialty: "Терапевт",
					subjectiveComplaints: "Жалоб нет",
					objectiveStatusLocalis: "Норма",
					assessmentDiagnosisText: "Осмотр",
					assessmentIcd10Code: "Z01.2",
					procedureProtocol: "Осмотр проведён",
					digitalSignatureHash: fullHash,
				},
			],
		};
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(RecordDiariesTab, {
					formData,
					onOpenInternalProtocolGenerator: () => {},
				}),
			),
		);
		assert.ok(html.includes(fullHash), "Full signature hash must remain in DOM for audit and copy");
		assert.equal(html.includes(`${fullHash.slice(0, 20)}…`), false);
	});

	it("6. Modal height contracts stay <= 88dvh with min-height: 0 in rendered TSX modal surfaces", () => {
		assert.equal(FUNNEL_MODAL_CONTAINER_STYLE.maxHeight, "88dvh");
		assert.equal(FUNNEL_MODAL_BODY_STYLE.minHeight, 0);

		const drawerHtml = renderToStaticMarkup(
			React.createElement(DenteDrawer, {
				open: true,
				onClose: () => {},
				title: "Тест",
				children: React.createElement("div", null, "Тело"),
			}),
		);
		assert.ok(drawerHtml.includes("max-md:max-h-[88dvh]"));
		assert.equal(drawerHtml.includes("max-md:max-h-[90dvh]"), false);

		const scanViewerHtml = renderToStaticMarkup(
			React.createElement(PlanScanViewerModal, {
				scan: {
					id: "scan-b14-1",
					titleRu: "Контрольный снимок 1.6",
					modality: "rvg",
				},
				onClose: () => {},
			}),
		);
		assert.ok(scanViewerHtml.includes("max-h-[88dvh]"));
		assert.equal(scanViewerHtml.includes("max-h-[90dvh]"), false);

		const careMemoHtml = renderToStaticMarkup(
			React.createElement(CareMemoSheet, {
				isOpen: true,
				mode: "print",
				onClose: () => {},
				careMemo: SAMPLE_CARE_MEMO,
				onSendWhatsApp: () => {},
				onPrint: () => {},
			}),
		);
		assert.ok(careMemoHtml.includes("max-height:88dvh"));
		assert.equal(careMemoHtml.includes("max-height:90vh"), false);
		assert.ok(careMemoHtml.includes("min-height:0"));
	});
});
