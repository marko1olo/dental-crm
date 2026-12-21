import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { getCurrentTimeInfo } from "../grid/ScheduleCurrentTimeIndicator";
import { getMondayOfWeekIso } from "../roster/rosterDateUtils";
import { shiftDayKey } from "../scheduleDayGrouping";
import {
	findSmartNextStageSlot,
	formatDateIso,
	SMART_CLINICAL_PROTOCOLS,
} from "../smartSequentialVisitsEngine";
import {
	copyBookingConfirmationToClipboard,
	formatBookingConfirmationText,
} from "../quickBookingConfirmationText";
import { AppointmentProcedureBadge } from "../appointmentCardModules/AppointmentProcedureBadge";
import { ScheduleMiniMonthCalendar } from "../inspector/ScheduleMiniMonthCalendar";
import type { ToastEventDetail } from "../../GlobalToast";

describe("Wave W40-G: Schedule clinicTimezone & honest clipboard SSOT", () => {
	const originalNavigator = Object.getOwnPropertyDescriptor(
		globalThis,
		"navigator",
	);
	const originalDocument = Object.getOwnPropertyDescriptor(
		globalThis,
		"document",
	);
	const originalClipboard = Object.getOwnPropertyDescriptor(
		globalThis.navigator ?? {},
		"clipboard",
	);

	beforeEach(() => {
		if (typeof globalThis.navigator === "undefined") {
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {},
			});
		}
		if (typeof globalThis.document === "undefined") {
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: {
					body: { appendChild: () => {}, removeChild: () => {} },
					createElement: () => ({
						value: "",
						style: {},
						setAttribute: () => {},
						focus: () => {},
						select: () => {},
					}),
					execCommand: () => false,
				},
			});
		}
	});

	afterEach(() => {
		if (typeof globalThis.navigator !== "undefined") {
			if (originalClipboard) {
				Object.defineProperty(
					globalThis.navigator,
					"clipboard",
					originalClipboard,
				);
			} else {
				Reflect.deleteProperty(globalThis.navigator, "clipboard");
			}
		}
		if (originalNavigator) {
			Object.defineProperty(globalThis, "navigator", originalNavigator);
		}
		if (originalDocument) {
			Object.defineProperty(globalThis, "document", originalDocument);
		} else {
			Reflect.deleteProperty(globalThis, "document");
		}
	});

	it("resolves 2026-12-31T21:30:00Z across UTC, Europe/Moscow (+3) and Asia/Vladivostok (+10)", () => {
		const nyEveLateUtc = new Date("2026-12-31T21:30:00.000Z");

		const utcInfo = getCurrentTimeInfo("2026-12-31", "UTC", nyEveLateUtc);
		assert.equal(utcInfo.isToday, true);
		assert.equal(utcInfo.timeFormatted, "21:30");

		const mskInfo = getCurrentTimeInfo(
			"2027-01-01",
			"Europe/Moscow",
			nyEveLateUtc,
		);
		assert.equal(mskInfo.isToday, true);
		assert.equal(mskInfo.timeFormatted, "00:30");

		const vvoInfo = getCurrentTimeInfo(
			"2027-01-01",
			"Asia/Vladivostok",
			nyEveLateUtc,
		);
		assert.equal(vvoInfo.isToday, true);
		assert.equal(vvoInfo.timeFormatted, "07:30");

		assert.equal(
			getCurrentTimeInfo("2026-12-31", "Europe/Moscow", nyEveLateUtc).isToday,
			false,
		);
	});

	it("computes week Monday & calendar shifts across UTC Sunday->Monday rollover in Asia/Vladivostok", () => {
		// 2027-01-03T20:30:00Z === 2027-01-03 (Sunday) in UTC, 2027-01-04 06:30 (Monday) in Vladivostok
		const sundayLateUtc = "2027-01-03T20:30:00.000Z";
		assert.equal(getMondayOfWeekIso(sundayLateUtc, "UTC"), "2026-12-28");
		assert.equal(
			getMondayOfWeekIso(sundayLateUtc, "Asia/Vladivostok"),
			"2027-01-04",
		);
		assert.equal(
			getMondayOfWeekIso(sundayLateUtc, "Europe/Moscow"),
			"2026-12-28",
		);

		assert.equal(shiftDayKey("2026-12-31", 1), "2027-01-01");
		assert.equal(shiftDayKey("2027-01-01", -1), "2026-12-31");

		const nyEveLate = new Date("2026-12-31T21:30:00.000Z");
		assert.equal(formatDateIso(nyEveLate, "UTC"), "2026-12-31");
		assert.equal(formatDateIso(nyEveLate, "Europe/Moscow"), "2027-01-01");
		assert.equal(formatDateIso(nyEveLate, "Asia/Vladivostok"), "2027-01-01");
	});

	it("calculates smart sequential stage in clinicTimezone without Sunday collision drift", () => {
		// 2026-12-31T22:00:00Z === 2026-12-31 22:00 UTC, but 2027-01-01 08:00 in Asia/Vladivostok (+10)
		const slotVvo = findSmartNextStageSlot({
			baseDate: "2026-12-31T22:00:00.000Z",
			protocol: SMART_CLINICAL_PROTOCOLS.general_control, // +7 days -> 2027-01-08 (Friday)
			timezone: "Asia/Vladivostok",
		});
		assert.equal(slotVvo.targetDate, "2027-01-08");
		assert.equal(slotVvo.startTime, "08:00");

		const text = formatBookingConfirmationText({
			patientName: "Тестовый Пациент",
			startsAtLocal: "",
			durationMinutes: 30,
			doctorName: "Д-р Орлов",
			chairName: "Кресло 1",
			clinicName: "Клиника",
			clinicAddress: "ул. Садовая, 1",
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.match(text, /Дата и время: \d{2}\.\d{2}\.\d{4}, 10:00/);
	});

	it("emits honest warning toast instead of fake success when clipboard returns false", async () => {
		const toasts: ToastEventDetail[] = [];
		const off = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});

		try {
			Object.defineProperty(globalThis.navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async () => {
						throw new Error("PermissionDenied");
					},
				},
			});
			// Mock DOM document with execCommand returning false
			if (typeof globalThis.document !== "undefined") {
				Object.defineProperty(globalThis.document, "execCommand", {
					configurable: true,
					value: () => false,
				});
			}

			const failed = await copyBookingConfirmationToClipboard("Детали записи");
			assert.equal(failed, false);
			assert.equal(toasts.length, 1);
			assert.equal(toasts[0]?.type, "warning");
			assert.match(toasts[0]?.text ?? "", /Не удалось скопировать/);

			Object.defineProperty(globalThis.navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async () => {},
				},
			});
			const succeeded = await copyBookingConfirmationToClipboard("Детали записи");
			assert.equal(succeeded, true);
			assert.equal(toasts.length, 2);
			assert.equal(toasts[1]?.type, "success");
		} finally {
			off();
		}
	});

	it("renders AppointmentProcedureBadge without nil UUID and renders mini calendar in clinicTimezone", () => {
		const badgeHtml = renderToStaticMarkup(
			<AppointmentProcedureBadge
				appointment={{
					id: "preview-card",
					organizationId: "",
					patientId: null,
					doctorUserId: null,
					chairId: null,
					status: "planned",
					startsAt: "",
					endsAt: "",
					reason: null,
					comment: null,
				}}
				procedureLabel="Пломбирование канала"
				teethList={["36"]}
				docTheme={null}
				durationMin={30}
			/>,
		);
		assert.equal(
			badgeHtml.includes("00000000-0000-0000-0000-000000000000"),
			false,
		);
		assert.ok(badgeHtml.includes('data-testid="appointment-card-procedure-row-preview-card"'));

		const calHtml = renderToStaticMarkup(
			<ScheduleMiniMonthCalendar
				selectedDate="2026-12-31"
				appointments={[]}
				timezone="Asia/Vladivostok"
				onSelectDate={() => {}}
			/>,
		);
		assert.ok(calHtml.includes("Декабрь 2026"));
		assert.ok(calHtml.includes('aria-label="Дата 2027-01-01"'));
	});
});
