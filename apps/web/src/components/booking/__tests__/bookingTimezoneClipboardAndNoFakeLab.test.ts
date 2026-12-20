import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { BookingConfirmationView } from "../BookingConfirmationView";
import { buildBookingRibbonDays } from "../BookingDaysRibbon";
import { generateBookingReference } from "../engine/bookingCalendarExportUtils";
import { buildCalendarDays } from "../engine/bookingCalendarUtils";
import { submitWaitlistRequest } from "../engine/bookingSubmissionEngine";
import { useBookingCalendarNavigation } from "../hooks/useBookingCalendarNavigation";
import { generateWarrantyPassportRecord } from "../../implants/implantQuickPresets";
import { generateSystemSurgeryLot } from "../../surgery/surgeryCatalogData";
import { PARTNER_LABS, getPartnerLaboratories } from "../../lab/dentalLabCatalogData";

describe("Booking TimeZone Rollover, Clipboard SSOT, Implants/Surgery & Orthopedics No-Fake-Lab", () => {
	const mskNewYearInstant = "2026-12-31T21:30:00Z"; // 2027-01-01 00:30 MSK, still 2026-12-31 UTC
	const vvoNewYearInstant = "2026-12-31T14:30:00Z"; // 2027-01-01 00:30 +10, still 2026 MSK

	afterEach(() => {
		setRuntimeDemoMode(null);
	});

	it("generateBookingReference rolls over year by clinicTimezone across midnight", () => {
		assert.match(generateBookingReference("Europe/Moscow", mskNewYearInstant), /^DNT-2027-\d{4}$/);
		assert.match(generateBookingReference("UTC", mskNewYearInstant), /^DNT-2026-\d{4}$/);
		assert.match(generateBookingReference("Asia/Vladivostok", vvoNewYearInstant), /^DNT-2027-\d{4}$/);
		assert.match(generateBookingReference("Europe/Moscow", vvoNewYearInstant), /^DNT-2026-\d{4}$/);
	});

	it("buildBookingRibbonDays builds 14 clinic-local days with Today/Tomorrow across midnight", () => {
		const mskDays = buildBookingRibbonDays("2027-01-01", "Europe/Moscow", mskNewYearInstant);
		assert.equal(mskDays.length, 14);
		assert.equal(mskDays[0]?.dateStr, "2027-01-01");
		assert.equal(mskDays[0]?.weekdayTitle, "Сегодня");
		assert.equal(mskDays[0]?.monthTitle, "янв");
		assert.equal(mskDays[1]?.dateStr, "2027-01-02");
		assert.equal(mskDays[1]?.weekdayTitle, "Завтра");

		const utcDays = buildBookingRibbonDays("2026-12-31", "UTC", mskNewYearInstant);
		assert.equal(utcDays[0]?.dateStr, "2026-12-31");
		assert.equal(utcDays[0]?.monthTitle, "дек");
		assert.equal(utcDays[1]?.dateStr, "2027-01-01");
		assert.equal(utcDays[1]?.weekdayTitle, "Завтра");
	});

	it("buildCalendarDays and useBookingCalendarNavigation stay aligned to clinicTimezone", () => {
		const mskMonth = new Date(mskNewYearInstant);
		const mskGrid = buildCalendarDays(mskMonth, "2027-01-01", "2027-01-01", "Europe/Moscow");
		const utcGrid = buildCalendarDays(mskMonth, "2026-12-31", "2026-12-31", "UTC");

		assert.ok(mskGrid.some((d) => d.dateStr === "2027-01-01" && d.isToday && d.isCurrentMonth));
		assert.ok(utcGrid.some((d) => d.dateStr === "2026-12-31" && d.isToday && d.isCurrentMonth));

		let navMsk: { todayDateStr: string; monthLabel: string } | null = null;
		const Probe = ({ tz }: { tz: string }) => {
			const nav = useBookingCalendarNavigation(undefined, tz, mskNewYearInstant);
			navMsk = { todayDateStr: nav.todayDateStr, monthLabel: nav.monthLabel };
			return null;
		};

		renderToString(React.createElement(Probe, { tz: "Europe/Moscow" }));
		assert.equal(navMsk?.todayDateStr, "2027-01-01");
		assert.match(navMsk?.monthLabel ?? "", /2027/);

		renderToString(React.createElement(Probe, { tz: "UTC" }));
		assert.equal(navMsk?.todayDateStr, "2026-12-31");
		assert.match(navMsk?.monthLabel ?? "", /2026/);
	});

	it("submitWaitlistRequest defaults booking date using clinicTimezone in demo mode", async () => {
		setRuntimeDemoMode(true);
		const mskResult = await submitWaitlistRequest({
			organizationId: null,
			apiBaseUrl: "/api/public/booking",
			patientName: "Тестов А.Б.",
			patientPhone: "+79001112233",
			selectedBranch: { id: "b1", name: "Клиника", address: "Адрес", phone: "+79000000000" },
			referenceNumber: "DNT-2027-0001",
			hasAgreedToPrivacy: true,
			clinicTimezone: "Europe/Moscow",
			referenceDate: mskNewYearInstant,
		});
		const utcResult = await submitWaitlistRequest({
			organizationId: null,
			apiBaseUrl: "/api/public/booking",
			patientName: "Тестов А.Б.",
			patientPhone: "+79001112233",
			selectedBranch: { id: "b1", name: "Клиника", address: "Адрес", phone: "+79000000000" },
			referenceNumber: "DNT-2026-0001",
			hasAgreedToPrivacy: true,
			clinicTimezone: "UTC",
			referenceDate: mskNewYearInstant,
		});
		assert.equal(mskResult.date, "2027-01-01");
		assert.equal(utcResult.date, "2026-12-31");
	});

	it("BookingConfirmationView uses clinicTimezone fallback date and renders cleanly", () => {
		const mskHtml = renderToString(
			React.createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "DNT-2027-1001",
					branch: { id: "b1", name: "Клиника", address: "Адрес", phone: "+79000000000" },
					doctor: {
						id: "d1",
						fullName: "Врач И.И.",
						specialties: ["Терапия"],
						experienceYears: 5,
						rating: 5,
						reviewsCount: 1,
						categoryIds: ["all"],
					},
					date: "",
					time: "10:00",
					startsAt: "2027-01-01T07:00:00Z",
					endsAt: "2027-01-01T07:30:00Z",
					patientName: "Пациент",
					patientPhone: "+79001112233",
					status: "confirmed",
					createdAt: mskNewYearInstant,
				},
				showArtBackdrop: false,
				clinicTimezone: "Europe/Moscow",
				referenceDate: mskNewYearInstant,
			}),
		);
		assert.ok(mskHtml.includes("2027"));
		assert.ok(mskHtml.includes("DNT-2027-1001"));
	});

	it("copyToClinicClipboard returns false honestly when clipboard is unavailable", async () => {
		assert.equal(await copyToClinicClipboard("DNT-2027-1001"), false);
	});

	it("generateWarrantyPassportRecord and generateSystemSurgeryLot roll over dates by clinicTimezone", () => {
		const mskPassport = generateWarrantyPassportRecord({
			toothFdi: 46,
			systemId: "osstem",
			clinicTimezone: "Europe/Moscow",
			referenceDate: mskNewYearInstant,
		});
		const utcPassport = generateWarrantyPassportRecord({
			toothFdi: 46,
			systemId: "osstem",
			clinicTimezone: "UTC",
			referenceDate: mskNewYearInstant,
		});
		assert.equal(mskPassport.surgeryDateIso, "2027-01-01");
		assert.equal(utcPassport.surgeryDateIso, "2026-12-31");

		assert.equal(
			generateSystemSurgeryLot(46, undefined, "Europe/Moscow", mskNewYearInstant),
			"LOT-SYS-20270101-T46",
		);
		assert.equal(
			generateSystemSurgeryLot(46, undefined, "UTC", mskNewYearInstant),
			"LOT-SYS-20261231-T46",
		);
		assert.equal(
			generateSystemSurgeryLot(11, undefined, "Asia/Vladivostok", vvoNewYearInstant),
			"LOT-SYS-20270101-T11",
		);
	});

	it("production partner labs exclude hardcoded fake lab name fallback", () => {
		setRuntimeDemoMode(false);
		assert.deepEqual(PARTNER_LABS, []);
		assert.deepEqual(getPartnerLaboratories(), []);
	});
});
