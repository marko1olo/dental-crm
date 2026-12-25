import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatRuDate } from "../orderEngine/labDateUtils";
import {
	formatLabPartnerContactLine,
	formatLabPartnerTokenLabel,
} from "../LabPartnersAndTokensPanel";
import { MobileSheetSummary } from "../mobile/statusSheetModules/MobileSheetSummary";
import { GuestLabPortalCourierWaybill } from "../guestPortal/GuestLabPortalCourierWaybill";
import { GuestLabPortalTechnicalDetails } from "../guestPortal/GuestLabPortalTechnicalDetails";
import { LabOrderCardDetails } from "../orderCardModules/LabOrderCardDetails";
import { generateBatchRegistryPrintHtml } from "../ordersView/LabOrdersTable";
import { TimelineHeader } from "../timelineModules/TimelineHeader";
import { TimelineTrialDatesCards } from "../timelineModules/TimelineTrialDatesCards";
import type { DentalLabOrderData } from "../labMath";
import type { LabOrderData } from "../guestPortal/guestPortalTypes";

// 2026-12-25T14:30:00.000Z => 26.12.2026 00:30 Asia/Vladivostok (+10), 25.12.2026 17:30 Europe/Moscow (+3)
const VLADIVOSTOK_MIDNIGHT_ISO = "2026-12-25T14:30:00.000Z";
// 2026-12-25T20:30:00.000Z => 26.12.2026 00:30 Europe/Samara (+4), 25.12.2026 23:30 Europe/Moscow (+3)
const SAMARA_MIDNIGHT_ISO = "2026-12-25T20:30:00.000Z";

const BASE_LAB_ORDER: DentalLabOrderData = {
	id: "ord-tz-ui-1",
	orderNumber: "ЗТЛ-2026-0042",
	patientId: "pat-tz-1",
	patientName: "Смирнов Алексей Игоревич",
	doctorName: "Соколова М. И.",
	toothFdi: "21",
	constructionType: "Коронка",
	status: "in_progress",
	dueDate: VLADIVOSTOK_MIDNIGHT_ISO,
	frameworkTrialDate: SAMARA_MIDNIGHT_ISO,
	ceramicTrialDate: VLADIVOSTOK_MIDNIGHT_ISO,
};

const BASE_GUEST_ORDER: LabOrderData = {
	id: "ord-guest-tz-1",
	orderNumber: "ЗТЛ-2026-0042",
	patientInitials: "Смирнов А. И.",
	toothFdi: "21",
	material: "zirconia",
	colorVita: "A2",
	status: "in_progress",
	dueDate: VLADIVOSTOK_MIDNIGHT_ISO,
	createdAt: SAMARA_MIDNIGHT_ISO,
};

describe("Lab UI — clinicTimezone midnight boundaries & zero phantom actors (6G)", () => {
	it("1. SSOT formatRuDate respects Asia/Vladivostok (+10) & Europe/Samara (+4) across UTC midnight and preserves date-only YYYY-MM-DD", () => {
		assert.equal(formatRuDate(VLADIVOSTOK_MIDNIGHT_ISO, "Asia/Vladivostok"), "26.12.2026");
		assert.equal(formatRuDate(VLADIVOSTOK_MIDNIGHT_ISO, "Europe/Moscow"), "25.12.2026");
		assert.equal(formatRuDate(SAMARA_MIDNIGHT_ISO, "Europe/Samara"), "26.12.2026");
		assert.equal(formatRuDate(SAMARA_MIDNIGHT_ISO, "Europe/Moscow"), "25.12.2026");
		assert.equal(formatRuDate(new Date(VLADIVOSTOK_MIDNIGHT_ISO), "Asia/Vladivostok"), "26.12.2026");
		assert.equal(formatRuDate(new Date(SAMARA_MIDNIGHT_ISO), "Europe/Samara"), "26.12.2026");
		assert.equal(formatRuDate("2026-12-25", "America/New_York"), "25.12.2026");
		assert.equal(formatRuDate(null, "Asia/Vladivostok"), "—");
		assert.equal(formatRuDate("", "Europe/Samara"), "—");
	});

	it("2. LabPartnersAndTokensPanel helpers format token date in clinicTimezone and never fabricate phantom 'Техник'", () => {
		assert.equal(
			formatLabPartnerTokenLabel("Asia/Vladivostok", VLADIVOSTOK_MIDNIGHT_ISO),
			"Ключ портала от 26.12.2026",
		);
		assert.equal(
			formatLabPartnerTokenLabel("Europe/Samara", SAMARA_MIDNIGHT_ISO),
			"Ключ портала от 26.12.2026",
		);
		assert.equal(
			formatLabPartnerTokenLabel("Europe/Moscow", SAMARA_MIDNIGHT_ISO),
			"Ключ портала от 25.12.2026",
		);

		assert.equal(formatLabPartnerContactLine(null, null), "—");
		assert.equal(formatLabPartnerContactLine("   ", ""), "—");
		assert.equal(formatLabPartnerContactLine(null, "+7 999 111-22-33"), "+7 999 111-22-33");
		assert.equal(formatLabPartnerContactLine("Иван Орлов", "+7 999 111-22-33"), "Иван Орлов · +7 999 111-22-33");
		assert.equal(formatLabPartnerContactLine(undefined, undefined).includes("Техник"), false);
	});

	it("3. MobileSheetSummary never fabricates 'Центральная CAD/CAM ЗТЛ' or 'Дежурный зубной техник'", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(MobileSheetSummary, {
				order: { ...BASE_LAB_ORDER, labName: null, technicianName: null },
			}),
		);
		assert.ok(emptyHtml.includes("Лаборатория не указана"));
		assert.equal(emptyHtml.includes("Центральная CAD/CAM ЗТЛ"), false);
		assert.equal(emptyHtml.includes("Дежурный зубной техник"), false);

		const populatedHtml = renderToStaticMarkup(
			React.createElement(MobileSheetSummary, {
				order: { ...BASE_LAB_ORDER, labName: "ЗТЛ «Протез-Мастер»", technicianName: "Кузнецов А. П." },
			}),
		);
		assert.ok(populatedHtml.includes("ЗТЛ «Протез-Мастер»"));
		assert.ok(populatedHtml.includes("Кузнецов А. П."));
	});

	it("4. GuestLabPortalCourierWaybill & GuestLabPortalTechnicalDetails format dates in clinicTimezone", () => {
		const waybillVladivostok = renderToStaticMarkup(
			React.createElement(GuestLabPortalCourierWaybill, {
				order: BASE_GUEST_ORDER,
				showWaybill: true,
				onToggleWaybill: () => {},
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(waybillVladivostok.includes("Срок сдачи:"));
		assert.ok(waybillVladivostok.includes("26.12.2026"));

		const waybillSamara = renderToStaticMarkup(
			React.createElement(GuestLabPortalCourierWaybill, {
				order: BASE_GUEST_ORDER,
				showWaybill: true,
				onToggleWaybill: () => {},
				clinicTimezone: "Europe/Samara",
			}),
		);
		assert.ok(waybillSamara.includes("Срок сдачи: <strong class=\"text-[var(--ink)]\">25.12.2026</strong> · Создан: 26.12.2026"));

		const techVladivostok = renderToStaticMarkup(
			React.createElement(GuestLabPortalTechnicalDetails, {
				order: BASE_GUEST_ORDER,
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		const techMoscow = renderToStaticMarkup(
			React.createElement(GuestLabPortalTechnicalDetails, {
				order: BASE_GUEST_ORDER,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(techVladivostok.includes("26.12.2026"));
		assert.ok(techMoscow.includes("25.12.2026"));
	});

	it("5. LabOrderCardDetails respects clinicTimezone and avoids phantom material / zero price", () => {
		const htmlVladivostok = renderToStaticMarkup(
			React.createElement(LabOrderCardDetails, {
				order: { ...BASE_LAB_ORDER, material: null, priceRub: null, priceKopecks: undefined },
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(htmlVladivostok.includes("Срок: 26.12.2026"));
		assert.ok(htmlVladivostok.includes("Не указан"));
		assert.equal(htmlVladivostok.includes("Диоксид циркония"), false);
		assert.equal(htmlVladivostok.includes("0 ₽"), false);

		const htmlSamara = renderToStaticMarkup(
			React.createElement(LabOrderCardDetails, {
				order: { ...BASE_LAB_ORDER, dueDate: SAMARA_MIDNIGHT_ISO, priceKopecks: 1850000 },
				clinicTimezone: "Europe/Samara",
			}),
		);
		assert.ok(htmlSamara.includes("Срок: 26.12.2026"));
		assert.match(htmlSamara, /18[\s\u00a0]500[\s\u00a0]₽/);
	});

	it("6. generateBatchRegistryPrintHtml formats dueDate and print generation date in clinicTimezone", () => {
		const htmlVladivostok = generateBatchRegistryPrintHtml(
			[BASE_LAB_ORDER],
			"Asia/Vladivostok",
			VLADIVOSTOK_MIDNIGHT_ISO,
		);
		assert.ok(htmlVladivostok.includes("Дата формирования: 26.12.2026"));
		assert.ok(htmlVladivostok.includes(">26.12.2026</td>"));

		const htmlSamara = generateBatchRegistryPrintHtml(
			[{ ...BASE_LAB_ORDER, dueDate: SAMARA_MIDNIGHT_ISO }],
			"Europe/Samara",
			SAMARA_MIDNIGHT_ISO,
		);
		assert.ok(htmlSamara.includes("Дата формирования: 26.12.2026"));
		assert.ok(htmlSamara.includes(">26.12.2026</td>"));

		const htmlMoscow = generateBatchRegistryPrintHtml(
			[{ ...BASE_LAB_ORDER, dueDate: SAMARA_MIDNIGHT_ISO }],
			"Europe/Moscow",
			SAMARA_MIDNIGHT_ISO,
		);
		assert.ok(htmlMoscow.includes("Дата формирования: 25.12.2026"));
		assert.ok(htmlMoscow.includes(">25.12.2026</td>"));
	});

	it("7. TimelineHeader & TimelineTrialDatesCards format all stage dates in clinicTimezone", () => {
		const headerVladivostok = renderToStaticMarkup(
			React.createElement(TimelineHeader, {
				order: BASE_LAB_ORDER,
				collision: { hasCollision: false },
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		const headerMoscow = renderToStaticMarkup(
			React.createElement(TimelineHeader, {
				order: BASE_LAB_ORDER,
				collision: { hasCollision: false },
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(headerVladivostok.includes("26.12.2026"));
		assert.ok(headerMoscow.includes("25.12.2026"));

		const trialsSamara = renderToStaticMarkup(
			React.createElement(TimelineTrialDatesCards, {
				order: BASE_LAB_ORDER,
				clinicTimezone: "Europe/Samara",
			}),
		);
		// frameworkTrialDate is SAMARA_MIDNIGHT_ISO -> 26.12.2026 in Samara; ceramicTrialDate/dueDate are VLADIVOSTOK_MIDNIGHT_ISO -> 25.12.2026 in Samara
		assert.ok(trialsSamara.includes("26.12.2026"));
		assert.ok(trialsSamara.includes("25.12.2026"));

		const trialsVladivostok = renderToStaticMarkup(
			React.createElement(TimelineTrialDatesCards, {
				order: BASE_LAB_ORDER,
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		// All 3 dates cross midnight in Vladivostok (+10) => 26.12.2026, zero 25.12.2026
		assert.ok(trialsVladivostok.includes("26.12.2026"));
		assert.equal(trialsVladivostok.includes("25.12.2026"), false);
	});
});
