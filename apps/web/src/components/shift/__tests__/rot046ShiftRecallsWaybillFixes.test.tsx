import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sanitizeTelHref } from "../../../utils/inputSanitation";
import {
	calendarDateOfInstant,
	formatClockTime,
	localCalendarDateString,
} from "../shiftDateHelpers";
import { renderEncashmentStatementHtml } from "../renderEncashmentStatementHtml";
import { renderDoctorShiftStatementHtml } from "../doctorShiftClose/renderDoctorShiftStatementHtml";
import { useDoctorShiftCloseModalLogic } from "../doctorShiftClose/useDoctorShiftCloseModalLogic";
import { ShiftJournalList } from "../studio/ShiftJournalList";
import type { CashShiftRecord } from "../shiftCatalogData";
import { PatientRecallsKanbanCard } from "../../recalls/PatientRecallsKanbanCard";
import { PatientRecallsTaskCallCard } from "../../recalls/PatientRecallsTaskCallCard";
import { RecallPatientRowCard } from "../../recalls/RecallPatientRowCard";
import { RecallPatientRowCardActions } from "../../recalls/RecallPatientRowCardActions";
import { generatePdnProtectedRecallMessage } from "../../recalls/recallMessageFormatters";
import { generateSmsRecallMessage, generateWhatsAppRecallMessage } from "../../recalls/recallChannelTemplates";
import type { PatientRecallRecord } from "../../recalls/patientRecallEngine";
import { INBOUND_WAYBILL_PRESETS, InboundWaybillModal } from "../../inventory/InboundWaybillModal";
import { LeadCardContactBar } from "../../leads/card/LeadCardContactBar";
import { ColumnFocusCardPhoneRow } from "../../leads/columnFocusModal/ColumnFocusCardPhoneRow";
import { ColumnFocusTableContactCells } from "../../leads/columnFocusModal/ColumnFocusTableContactCells";
import { LeadFormContactBar } from "../../leads/leadForm/LeadFormContactBar";
import { LeadMobileCardActionButtons } from "../../leads/mobile/LeadMobileCardActionButtons";
import { LeadMobileSheetContactCard } from "../../leads/mobile/LeadMobileSheetContactCard";
import type { Lead } from "../../../store/leadsStore";

function captureHook<T>(hookFn: () => T): T {
	let captured: T | undefined;
	const Harness: React.FC = () => {
		captured = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Harness));
	if (captured === undefined) {
		throw new Error("Hook did not execute during SSR harness render");
	}
	return captured;
}

const BASE_SHIFT_STATS = {
	totalAppointments: 2,
	completedCount: 2,
	inProgressCount: 0,
	totalRevenueRub: 10000,
	doctorCommissionPct: 0,
	estimatedDoctorPayoutRub: 0,
	hasActiveOvertime: false,
};

const BASE_JOURNAL_SHIFT: CashShiftRecord = {
	id: "shift-tz-1",
	shiftNumber: 42,
	status: "open",
	openedAt: "2026-12-29T23:30:00.000Z",
	closedAt: null,
	cashierId: "staff-1",
	cashierFullName: "Петрова Анна",
	clinicLegalName: "Клиника",
	cashboxModel: "Основная касса",
	initialChangeFundKopecks: 500000,
	revenue: {
		cashKopecks: 100000,
		cardKopecks: 0,
		sbpKopecks: 0,
		depositKopecks: 0,
	},
	totalRevenueKopecks: 100000,
	countedCashKopecks: 600000,
	expectedCashInDrawerKopecks: 600000,
	cashDiscrepancyKopecks: 0,
	isBalanced: true,
	isTerminalReconciled: true,
	encashmentKopecks: 0,
	retainedChangeFundKopecks: 500000,
	ofdStatus: "pending",
	zReportNumber: null,
	doctorsEarnings: [],
};

const BASE_CANDIDATE: PatientRecallRecord = {
	id: "cand-rot046-1",
	patientId: "pat-rot046-1",
	fullName: "Соколов Дмитрий",
	phone: "+7 (916) 123-45-67",
	cycleType: "standard_prophylaxis",
	lastVisitDate: "2026-06-01",
	dueDate: "2026-12-01",
	daysOverdue: 10,
	urgencyStatus: "due_now",
	status: "due_now",
	attendingDoctorName: "Врач Орлов",
	historicalRevenueRub: 12000,
	visitsCount: 2,
};

describe("ROT-046.6: shift clinicTimezone across 3 timezones around midnight", () => {
	it("localCalendarDateString, calendarDateOfInstant, and formatClockTime honor Moscow, Samara, and Vladivostok", () => {
		const splitInstant = "2026-12-29T20:30:00.000Z";
		assert.equal(localCalendarDateString(new Date(splitInstant), "Europe/Moscow"), "2026-12-29");
		assert.equal(localCalendarDateString(new Date(splitInstant), "Europe/Samara"), "2026-12-30");
		assert.equal(localCalendarDateString(new Date(splitInstant), "Asia/Vladivostok"), "2026-12-30");

		const lateUtcInstant = "2026-12-29T23:30:00.000Z";
		assert.equal(calendarDateOfInstant(lateUtcInstant, "Europe/Moscow"), "2026-12-30");
		assert.equal(calendarDateOfInstant(lateUtcInstant, "Europe/Samara"), "2026-12-30");
		assert.equal(calendarDateOfInstant(lateUtcInstant, "Asia/Vladivostok"), "2026-12-30");
		assert.equal(calendarDateOfInstant(lateUtcInstant, "Invalid/Zone"), "2026-12-30");
		assert.equal(calendarDateOfInstant("not-a-date", "Europe/Moscow"), null);
		assert.equal(calendarDateOfInstant("", "Europe/Moscow"), null);

		assert.equal(formatClockTime(lateUtcInstant, "ru-RU", "Europe/Moscow"), "02:30");
		assert.equal(formatClockTime(lateUtcInstant, "ru-RU", "Europe/Samara"), "03:30");
		assert.equal(formatClockTime(lateUtcInstant, "ru-RU", "Asia/Vladivostok"), "09:30");
		assert.equal(formatClockTime(lateUtcInstant, "ru-RU", "MSK+99"), "02:30");
		assert.equal(formatClockTime("invalid", "ru-RU", "Europe/Moscow"), "");

		const yearEdge = "2026-12-31T20:30:00.000Z";
		assert.equal(calendarDateOfInstant(yearEdge, "Europe/Moscow"), "2026-12-31");
		assert.equal(calendarDateOfInstant(yearEdge, "Europe/Samara"), "2027-01-01");
		assert.equal(calendarDateOfInstant(yearEdge, "Asia/Vladivostok"), "2027-01-01");
	});

	it("useDoctorShiftCloseModalLogic computes todayLabel in clinicTimezone and respects explicit shiftDateLabel", (t) => {
		t.mock.timers.enable({
			apis: ["Date"],
			now: new Date("2026-12-31T20:30:00.000Z").getTime(),
		});

		const msk = captureHook(() =>
			useDoctorShiftCloseModalLogic({
				shiftStats: BASE_SHIFT_STATS,
				clinicTimezone: "Europe/Moscow",
				onConfirmClose: () => {},
			}),
		);
		const samara = captureHook(() =>
			useDoctorShiftCloseModalLogic({
				shiftStats: BASE_SHIFT_STATS,
				clinicTimezone: "Europe/Samara",
				onConfirmClose: () => {},
			}),
		);
		const vlad = captureHook(() =>
			useDoctorShiftCloseModalLogic({
				shiftStats: BASE_SHIFT_STATS,
				clinicTimezone: "Asia/Vladivostok",
				onConfirmClose: () => {},
			}),
		);
		const invalid = captureHook(() =>
			useDoctorShiftCloseModalLogic({
				shiftStats: BASE_SHIFT_STATS,
				clinicTimezone: "Invalid/Zone",
				onConfirmClose: () => {},
			}),
		);
		const explicit = captureHook(() =>
			useDoctorShiftCloseModalLogic({
				shiftStats: BASE_SHIFT_STATS,
				clinicTimezone: "Asia/Vladivostok",
				shiftDateLabel: "Особая смена",
				onConfirmClose: () => {},
			}),
		);

		assert.match(msk.todayLabel, /31\s+декабря\s+2026/);
		assert.match(samara.todayLabel, /01\s+января\s+2027/);
		assert.match(vlad.todayLabel, /01\s+января\s+2027/);
		assert.equal(invalid.todayLabel, msk.todayLabel);
		assert.equal(explicit.todayLabel, "Особая смена");
	});

	it("renderEncashmentStatementHtml renders statement date in clinicTimezone around midnight", (t) => {
		t.mock.timers.enable({
			apis: ["Date"],
			now: new Date("2026-12-29T20:30:00.000Z").getTime(),
		});

		const baseOpts = {
			doctorFullName: "Иванов И.",
			clinicName: "Клиника",
			encashmentAmount: 1000,
			effectiveTotalRub: 1000,
			cashRub: 1000,
			cardRub: 0,
			sbpRub: 0,
			depositRub: 0,
			doctorCommissionPct: 0,
			estimatedDoctorPayoutRub: 0,
		};

		const mskHtml = renderEncashmentStatementHtml({ ...baseOpts, clinicTimezone: "Europe/Moscow" });
		const samaraHtml = renderEncashmentStatementHtml({ ...baseOpts, clinicTimezone: "Europe/Samara" });
		const vladHtml = renderEncashmentStatementHtml({ ...baseOpts, clinicTimezone: "Asia/Vladivostok" });

		assert.match(mskHtml, /29\s+декабря\s+2026/);
		assert.match(samaraHtml, /30\s+декабря\s+2026/);
		assert.match(vladHtml, /30\s+декабря\s+2026/);
	});

	it("ShiftJournalList formats openedAt strictly in clinicTimezone and handles invalid timestamps", () => {
		const mskHtml = renderToStaticMarkup(
			<ShiftJournalList
				shifts={[BASE_JOURNAL_SHIFT]}
				filter="all"
				onFilterChange={() => {}}
				clinicTimezone="Europe/Moscow"
			/>,
		);
		const samaraHtml = renderToStaticMarkup(
			<ShiftJournalList
				shifts={[BASE_JOURNAL_SHIFT]}
				filter="all"
				onFilterChange={() => {}}
				clinicTimezone="Europe/Samara"
			/>,
		);
		const vladHtml = renderToStaticMarkup(
			<ShiftJournalList
				shifts={[BASE_JOURNAL_SHIFT]}
				filter="all"
				onFilterChange={() => {}}
				clinicTimezone="Asia/Vladivostok"
			/>,
		);
		const badDateHtml = renderToStaticMarkup(
			<ShiftJournalList
				shifts={[{ ...BASE_JOURNAL_SHIFT, openedAt: "broken-date" }]}
				filter="all"
				onFilterChange={() => {}}
				clinicTimezone="Europe/Moscow"
			/>,
		);

		assert.ok(mskHtml.includes("Открыта: 02:30"));
		assert.ok(samaraHtml.includes("Открыта: 03:30"));
		assert.ok(vladHtml.includes("Открыта: 09:30"));
		assert.ok(badDateHtml.includes("Открыта: —"));
		assert.equal(badDateHtml.includes("Invalid Date"), false);
	});
});

describe("ROT-046.6: sanitizeTelHref and recall cards safe tel: links", () => {
	it("normalizes valid numbers and rejects empty, malformed, and XSS inputs", () => {
		assert.equal(sanitizeTelHref("+7 (916) 123-45-67"), "tel:+79161234567");
		assert.equal(sanitizeTelHref("  8 (916) 123-45-67  "), "tel:89161234567");
		assert.equal(sanitizeTelHref("  8 (916) 123-45-67  ", "RU"), "tel:+79161234567");
		assert.equal(sanitizeTelHref("9161234567"), "tel:9161234567");
		assert.equal(sanitizeTelHref("9161234567", "RU"), "tel:+79161234567");
		assert.equal(sanitizeTelHref("+49 30 12345678"), "tel:+493012345678");
		assert.equal(sanitizeTelHref("123-45-67"), "tel:1234567");

		for (const bad of [
			null,
			undefined,
			"",
			"   ",
			"+++---",
			"abc",
			"12345",
			"1234567890123456",
			"tel://evil",
			"+7 (999) 123-45-67 доб. 12",
			"javascript:alert(1)",
			"javascript:alert(1234567890)",
			'+7 916 123-45-67" onclick="alert(1)',
			"tel:+79161234567",
			"++79161234567",
			"12+34567890",
		]) {
			assert.equal(sanitizeTelHref(bad), null, `Expected null for invalid phone: ${String(bad)}`);
		}
	});

	it("all 4 recall cards emit sanitized tel: for valid phones and omit tel: for invalid/empty phones", () => {
		const valid = BASE_CANDIDATE;
		const xss = { ...BASE_CANDIDATE, phone: "javascript:alert(1234567890)" };
		const junk = { ...BASE_CANDIDATE, phone: "+++---" };
		const empty = { ...BASE_CANDIDATE, phone: "" };
		const noop = () => {};

		const renderAll = (candidate: PatientRecallRecord) => [
			{
				name: "KanbanCard",
				html: renderToStaticMarkup(
					<PatientRecallsKanbanCard
						candidate={candidate}
						isMenuOpen={false}
						onToggleMenu={noop}
						onBook={noop}
						onWhatsApp={noop}
						onCopySms={noop}
						onStatusUpdate={noop}
					/>,
				),
			},
			{
				name: "TaskCallCard",
				html: renderToStaticMarkup(
					<PatientRecallsTaskCallCard
						candidate={candidate}
						taskType="post_surgery_check"
						isScriptActive={false}
						onToggleScript={noop}
						onWhatsApp={noop}
						onTelegram={noop}
						onBook={noop}
						onStatusUpdate={noop}
					/>,
				),
			},
			{
				name: "RowCard",
				html: renderToStaticMarkup(
					<RecallPatientRowCard
						candidate={candidate}
						onBook={noop}
						onToggleScript={noop}
						onWhatsApp={noop}
						onTelegram={noop}
						onCopySms={noop}
						onStatusUpdate={noop}
					/>,
				),
			},
			{
				name: "RowCardActions",
				html: renderToStaticMarkup(
					<RecallPatientRowCardActions
						candidate={candidate}
						onBook={noop}
						onToggleScript={noop}
						onWhatsApp={noop}
						onTelegram={noop}
						onCopySms={noop}
						onStatusUpdate={noop}
					/>,
				),
			},
		];

		for (const item of renderAll(valid)) {
			assert.ok(item.html.includes('href="tel:+79161234567"'), `${item.name} must emit sanitized tel: href`);
			assert.equal(item.html.includes('href="tel:+7 (916)'), false, `${item.name} must not leak spaces/parens into tel:`);
		}

		for (const badCandidate of [xss, junk, empty]) {
			for (const item of renderAll(badCandidate)) {
				assert.equal(item.html.includes("href=\"tel:"), false, `${item.name} must omit tel: for "${badCandidate.phone}"`);
			}
		}

		const kanbanEmptyHtml = renderAll(empty)[0]?.html ?? "";
		const rowEmptyHtml = renderAll(empty)[2]?.html ?? "";
		assert.ok(kanbanEmptyHtml.includes("телефон не указан"));
		assert.ok(rowEmptyHtml.includes("телефон не указан"));

		const kanbanJunkHtml = renderAll(junk)[0]?.html ?? "";
		assert.ok(kanbanJunkHtml.includes("+++---"), "Malformed phone text stays visible without broken tel: link");
	});
});

describe("ROT-045/046.5: InboundWaybillModal uses DenteDateInput and clean copy", () => {
	it("renders DenteDateInput with DD.MM.YYYY overlay and clean button text without '+ ' or 'Скрыть форму'", () => {
		const html = renderToStaticMarkup(
			<InboundWaybillModal
				isOpen={true}
				onClose={() => {}}
				initialWaybill={{ receiptDate: "2026-12-29", items: [] }}
				inventoryItems={[]}
			/>,
		);

		assert.ok(html.includes('data-testid="inbound-invoice-date-input"'));
		assert.ok(html.includes("dente-date-input"), "Receipt date must use DenteDateInput");
		assert.ok(html.includes('data-testid="dente-date-ru-display"'), "Receipt date must show RU date overlay");
		assert.ok(html.includes("29.12.2026"), "Receipt date overlay must render DD.MM.YYYY");
		assert.ok(html.includes("Новый материал в каталог"));
		assert.equal(html.includes("+ Новый материал в каталог"), false);
		assert.equal(html.includes("Скрыть форму"), false);
	});

	it("keeps INBOUND_WAYBILL_PRESETS free of fabricated prices and avoids default 1000 cost", () => {
		assert.ok(INBOUND_WAYBILL_PRESETS.length > 0);
		for (const preset of INBOUND_WAYBILL_PRESETS) {
			for (const item of preset.items) {
				assert.equal(item.priceRub, 0, `Preset "${preset.label}" must not inject fake price ${item.priceRub}`);
			}
		}
		const html = renderToStaticMarkup(
			<InboundWaybillModal
				isOpen={true}
				onClose={() => {}}
				initialWaybill={{ receiptDate: "2026-12-29", items: [] }}
				inventoryItems={[]}
			/>,
		);
		for (const fakePrice of ["5400", "3200", "6800", "2900", 'value="1000"']) {
			assert.equal(html.includes(fakePrice), false, `Must not render phantom price ${fakePrice}`);
		}
	});
});

describe("Tel sanitization across leads cards & zero hardcoded clinic/cashbox brands", () => {
	it("leads contact components emit sanitized tel: for valid phones and omit tel: for XSS/invalid/empty phones", () => {
		const baseLead: Lead = {
			id: "lead-tel-1",
			name: "Тестовый лид",
			phone: "+7 (916) 123-45-67",
			status: "new",
		};
		const renderLeads = (lead: Lead) => {
			const stripped = lead.phone ? lead.phone.replace(/[^\d+]/g, "") : "";
			return [
				{
					name: "LeadCardContactBar",
					html: renderToStaticMarkup(<LeadCardContactBar lead={lead} />),
				},
				{
					name: "ColumnFocusCardPhoneRow",
					html: renderToStaticMarkup(<ColumnFocusCardPhoneRow lead={lead} />),
				},
				{
					name: "ColumnFocusTableContactCells",
					html: renderToStaticMarkup(
						<table><tbody><tr>
							<ColumnFocusTableContactCells lead={lead} channelLabel="Звонок" dropReasonMatch={null} />
						</tr></tbody></table>,
					),
				},
				{
					name: "LeadFormContactBar",
					html: renderToStaticMarkup(<LeadFormContactBar currentLead={lead} borderColor="#ccc" />),
				},
				{
					name: "LeadMobileCardActionButtons",
					html: renderToStaticMarkup(
						<LeadMobileCardActionButtons lead={lead} rawPhone={stripped} onSchedule={() => {}} />,
					),
				},
				{
					name: "LeadMobileSheetContactCard",
					html: renderToStaticMarkup(
						<LeadMobileSheetContactCard name={lead.name} phone={lead.phone} rawPhone={stripped} />,
					),
				},
			];
		};

		for (const item of renderLeads(baseLead)) {
			assert.ok(item.html.includes('href="tel:+79161234567"'), `${item.name} must emit sanitized tel:`);
		}

		for (const badPhone of [
			"javascript:alert(1234567890)",
			'+7 916 123-45-67" onclick="alert(1)',
			"<script>1234567890</script>",
			"1234567890123456",
			"",
		]) {
			for (const item of renderLeads({ ...baseLead, phone: badPhone })) {
				assert.equal(
					item.html.includes('href="tel:'),
					false,
					`${item.name} must omit tel: for "${badPhone}"`,
				);
			}
		}
	});

	it("shift statement and recall formatters contain zero hardcoded DENTE / АТОЛ 55Ф brands when empty", () => {
		const statementHtml = renderDoctorShiftStatementHtml({
			doctorFullName: "Орлов А.",
			doctorSpecialtyRu: "",
			clinicName: "",
			todayLabel: "29 декабря 2026",
			shiftStats: BASE_SHIFT_STATS,
			cashRub: 1000,
			cardRub: 0,
			sbpRub: 0,
			depositRub: 0,
			effectiveTotalCashRub: 1000,
			emrSigned: 2,
			countedCashRub: 1000,
			cashDifferenceRub: 0,
			isCashBalanced: true,
			cashboxName: "",
			fiscalDocNumber: "Без фискализации",
			compensationModel: "piece_rate",
			calculatedPayoutRub: 0,
			labDeductionsRub: 0,
			commissionPct: null,
		});
		assert.equal(statementHtml.includes("Денте"), false);
		assert.equal(statementHtml.includes("АТОЛ 55Ф"), false);
		assert.equal(statementHtml.includes("<p> • "), false);

		const encashHtml = renderEncashmentStatementHtml({
			doctorFullName: "Орлов А.",
			clinicName: "",
			encashmentAmount: 1000,
			effectiveTotalRub: 1000,
			cashRub: 1000,
			cardRub: 0,
			sbpRub: 0,
			depositRub: 0,
			doctorCommissionPct: null,
			estimatedDoctorPayoutRub: 0,
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(encashHtml.includes("Денте"), false);
		assert.equal(encashHtml.includes("<p> • "), false);

		const pdnMsg = generatePdnProtectedRecallMessage(BASE_CANDIDATE, { clinicName: "" });
		const waMsg = generateWhatsAppRecallMessage(BASE_CANDIDATE, { clinicName: "" });
		const smsMsg = generateSmsRecallMessage(BASE_CANDIDATE, { clinicName: "" });
		for (const msg of [pdnMsg, waMsg, smsMsg]) {
			assert.equal(msg.includes("ДЕНТЕ"), false, `Must omit hardcoded ДЕНТЕ: ${msg}`);
			assert.equal(msg.includes("DENTE"), false, `Must omit hardcoded DENTE: ${msg}`);
			assert.equal(msg.includes("«»"), false, `Must not leave empty quotes: ${msg}`);
			assert.equal(msg.includes("в ."), false, `Must not leave dangling preposition: ${msg}`);
		}
		assert.ok(pdnMsg.includes("срок контрольного осмотра (прошлый визит"));
		assert.ok(generatePdnProtectedRecallMessage(BASE_CANDIDATE, { clinicName: "Клиника А" }).includes("в клинике «Клиника А»"));
	});
});
