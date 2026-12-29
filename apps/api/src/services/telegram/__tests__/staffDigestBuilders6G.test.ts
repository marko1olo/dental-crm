import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildDoctorEventPush,
	buildStaffRoleMenuKeyboard,
} from "../staffCockpit/digestBuilders.js";
import {
	formatDoctorMorningDigestResult,
	formatExecutiveEveningReportResult,
} from "../staffCockpit/digestModules/digestFormatters.pure.js";
import {
	formatChairOccupancyReportResult,
	formatHallPatientsReportResult,
	formatLowInventoryAlertResult,
} from "../staffCockpit/digestModules/digestOpsFormatters.pure.js";
import {
	formatDateKeyRu,
	formatTimeInZone,
	mustWallClockUtc,
	toBigIntKopecksSafe,
} from "../staffCockpit/digestModules/digestTimeAndKeyboard.pure.js";

describe("staffCockpit digestBuilders 6G pure suite", () => {
	it("toBigIntKopecksSafe parses bigint, numbers, numeric strings without float drift and rejects invalid values", () => {
		const big = 9_007_199_254_740_999n;
		assert.equal(toBigIntKopecksSafe(big), big);
		assert.equal(toBigIntKopecksSafe("9007199254740999"), big);
		assert.equal(toBigIntKopecksSafe(-15000), -15000n);
		assert.equal(toBigIntKopecksSafe(Number.NaN), null);
		assert.equal(toBigIntKopecksSafe("12.34"), null);
		assert.equal(toBigIntKopecksSafe(undefined), null);
	});

	it("handles timezone conversion and invokes fallback warning callback on invalid TZ", () => {
		const utcDate = mustWallClockUtc("2026-12-15", 9, 30, "Asia/Vladivostok");
		assert.equal(formatTimeInZone(utcDate, "Asia/Vladivostok"), "09:30");
		assert.equal(formatDateKeyRu("2026-12-15"), "15.12.2026");

		let warnedTz = "";
		const fallbackTime = formatTimeInZone(
			new Date("2026-12-15T04:15:00.000Z"),
			"Invalid/Timezone_Name",
			(_err, tz) => {
				warnedTz = tz;
			},
		);
		assert.equal(warnedTz, "Invalid/Timezone_Name");
		assert.equal(fallbackTime, "04:15");
	});

	it("builds role-specific keyboards including solo doctor hybrid keyboard", () => {
		const soloKb = buildStaffRoleMenuKeyboard("dentist", "https://crm.local", {
			isSoloDoctor: true,
		});
		const soloCallbacks = soloKb.inline_keyboard
			.flat()
			.map((b) => b.callback_data)
			.filter(Boolean);
		assert.ok(soloCallbacks.includes("cockpit:executive_fin"));
		assert.ok(soloCallbacks.includes("cockpit:stock_alert"));

		const adminKb = buildStaffRoleMenuKeyboard("administrator", "https://crm.local");
		const adminCallbacks = adminKb.inline_keyboard
			.flat()
			.map((b) => b.callback_data)
			.filter(Boolean);
		assert.ok(adminCallbacks.includes("cockpit:hall_patients"));
		assert.equal(adminCallbacks.includes("cockpit:executive_fin"), false);
	});

	it("sanitizes doctor event pushes under 323-FZ and keeps appointment links", () => {
		const push = buildDoctorEventPush({
			eventType: "cito_acute_pain",
			doctorUserId: "doc-1",
			appointmentId: "app-42",
			patientFullName: "Иванов Сергей Петрович",
			patientPhone: "8 (916) 555-12-34",
			time: "15:20",
			tooth: 36,
			note: "паспорт 4510 123456 СНИЛС 123-456-789 01 гепатит C",
			crmBaseUrl: "https://crm.local",
		});

		assert.equal(push.sanitization.isCompliant, false);
		assert.equal(push.safeText.includes("4510 123456"), false);
		assert.equal(push.safeText.includes("123-456-789 01"), false);
		const flat = push.replyMarkup.inline_keyboard.flat();
		assert.ok(flat.some((b) => b.url === "https://crm.local/#/patient/record/app-42"));
		assert.ok(flat.some((b) => b.url === "tel:+79165551234"));
	});

	it("formats morning digest, executive report, inventory, chair occupancy & hall reports honestly without fake DB fallbacks", () => {
		const dbErrDigest = formatDoctorMorningDigestResult({
			appointmentList: [],
			doctorName: "Петров А.В.",
			targetDate: "2026-12-15",
			crmBaseUrl: "https://crm.local",
			isTomorrow: false,
			dbUnavailable: true,
			demoShowcase: false,
		});
		assert.equal(dbErrDigest.patientCount, 0);
		assert.match(dbErrDigest.text, /База данных временно недоступна/);

		const activeDigest = formatDoctorMorningDigestResult({
			appointmentList: [
				{
					id: "1",
					time: "09:00",
					patientName: "Смирнова Анна Сергеевна",
					chairName: "Каб 1",
					notes: "Имплантация зуба 36",
				},
			],
			doctorName: "Петров А.В.",
			targetDate: "2026-12-15",
			crmBaseUrl: "https://crm.local",
			isTomorrow: false,
			dbUnavailable: false,
			demoShowcase: false,
		});
		assert.equal(activeDigest.patientCount, 1);
		assert.equal(activeDigest.complexCasesCount, 1);
		assert.match(activeDigest.text, /Имплантация \(Смирнова А\.С\.\)/);

		const honestExec = formatExecutiveEveningReportResult({
			metrics: {
				totalRevenue: 0,
				cashRevenue: 0,
				cardRevenue: 0,
				sbpRevenue: 0,
				refundedRub: 0,
				netCashRub: 0,
				autopilotAttributedRub: 0,
				totalAppointments: 0,
				confirmedAppointments: 0,
				completedAppointments: 0,
				cancelledAppointments: 0,
				totalChairs: 2,
				bookedMinutes: 0,
			},
			targetDate: "2026-12-15",
			crmBaseUrl: "https://crm.local",
			dbUnavailable: true,
			demoShowcase: false,
		});
		assert.equal(honestExec.totalRevenueRub, 0);
		assert.match(honestExec.text, /Итоговый вечерний отчёт клиники/);
		assert.equal(honestExec.text.includes("ИТОГОВЫЙ ВЕЧЕРНИЙ ОТЧЕТ"), false);
		assert.match(honestExec.text, /База данных временно недоступна/);

		const liveExec = formatExecutiveEveningReportResult({
			metrics: {
				totalRevenue: 284500,
				cashRevenue: 42000,
				cardRevenue: 186500,
				sbpRevenue: 56000,
				refundedRub: 1500,
				netCashRub: 283000,
				autopilotAttributedRub: 12000,
				totalAppointments: 20,
				confirmedAppointments: 19,
				completedAppointments: 17,
				cancelledAppointments: 1,
				totalChairs: 3,
				bookedMinutes: 1440,
			},
			targetDate: "2026-12-15",
			crmBaseUrl: "https://crm.local",
			dbUnavailable: false,
			demoShowcase: false,
		});
		assert.match(liveExec.text, /284\u00A0500 ₽/);
		assert.match(liveExec.text, /−1\u00A0500 ₽ \(чистыми: 283\u00A0000 ₽\)/);
		assert.match(liveExec.text, /12\u00A0000 ₽/);

		const overflowExec = formatExecutiveEveningReportResult({
			metrics: {
				totalRevenue: 90_071_992_547_410,
				cashRevenue: 0,
				cardRevenue: 0,
				sbpRevenue: 0,
				refundedRub: 0,
				netCashRub: 0,
				autopilotAttributedRub: 0,
				totalAppointments: 0,
				confirmedAppointments: 0,
				completedAppointments: 0,
				cancelledAppointments: 0,
				totalChairs: 1,
				bookedMinutes: 0,
			},
			targetDate: "2026-12-15",
			crmBaseUrl: "https://crm.local",
			dbUnavailable: false,
			demoShowcase: false,
		});
		assert.match(overflowExec.text, /Выручка за день: 0 ₽/);

		const stockOk = formatLowInventoryAlertResult({
			shortageItems: [],
			crmBaseUrl: "https://crm.local",
			dbUnavailable: false,
		});
		assert.equal(stockOk.isShortage, false);

		const stockLow = formatLowInventoryAlertResult({
			shortageItems: [
				{
					name: "Ультракаин Д-С",
					category: "anesthesia",
					currentQty: 2,
					minQty: 10,
					unit: "карп",
				},
			],
			crmBaseUrl: "https://crm.local",
			dbUnavailable: false,
		});
		assert.equal(stockLow.isShortage, true);
		assert.equal(stockLow.anestheticsCount, 1);

		const chairReport = formatChairOccupancyReportResult({
			targetDate: "2026-12-15",
			crmBaseUrl: "https://crm.local",
			totalChairs: 2,
			totalBookedMinutes: 600,
			perChairStats: [
				{ name: "Кресло 1", minutes: 360, count: 4 },
				{ name: "Кресло 2", minutes: 240, count: 3 },
			],
			dbUnavailable: false,
		});
		assert.equal(chairReport.occupancyPercent, 50);
		assert.match(chairReport.text, /Загрузка кресел клиники/);
		assert.equal(chairReport.text.includes("ЗАГРУЗКА КРЕСЕЛ КЛИНИКИ"), false);

		const hallReport = formatHallPatientsReportResult({
			targetDate: "2026-12-15",
			crmBaseUrl: "https://crm.local",
			waiting: [{ time: "10:00", patient: "Иванов И.И.", doctor: "Петров", chair: "Каб 1" }],
			inChair: [],
			dbUnavailable: false,
		});
		assert.equal(hallReport.waitingCount, 1);
		assert.equal(hallReport.inChairCount, 0);
		assert.match(hallReport.text, /Пациенты в холле и в креслах/);
		assert.equal(hallReport.text.includes("ПАЦИЕНТЫ В ХОЛЛЕ"), false);
	});
});
