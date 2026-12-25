import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { shouldStartDaemonScheduler } from "../lib/backgroundTaskGovernor.js";
import { defaultFallbackTimeZoneForChannel } from "../routes/integrations/aggregators/slotCoordinatorModules/slotCoordinatorHelpers.js";
import { buildUnsealKraftPackageResponse } from "../routes/sanpin/sterilizationModules/sterilizationHelpers.js";
import { getAcquiringPaymentStatusService } from "../services/acquiring/acquiringGatewayService.js";
import { validateCdaParams } from "../services/cda/validator.js";
import { FALLBACK_COMMUNICATION_TIMEZONE } from "../services/communications/dispatch/types.js";
import { D4wExtractors } from "../services/imports/d4wExtractors.js";
import { IdentMappers } from "../services/imports/identMappers.js";
import { InfodentExtractors } from "../services/imports/infodentExtractors.js";
import { getDefaultExpirationDate } from "../services/inventory/fefo/dateUtils.js";
import { matchWaitlistRowsToSlot, type ActiveWaitlistRow } from "../services/schedule/waitlistMatching.js";

describe("08Y-6: Daemon scheduler SSOT, read-only acquiring status, and multi-timezone boundaries", () => {
	it("Block A: shouldStartDaemonScheduler enforces single SSOT contract across phases and roles", () => {
		// app_init (createDenteApiApp) is strictly opt-in
		assert.equal(
			shouldStartDaemonScheduler({ phase: "app_init", processRole: "all", optionValue: undefined }),
			false,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "app_init", processRole: "all", optionValue: false }),
			false,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "app_init", processRole: "all", optionValue: true }),
			true,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "app_init", processRole: "worker", optionValue: true }),
			true,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "app_init", processRole: "api", optionValue: true }),
			false,
		);

		// server_listen (startDenteApiServer post-listen) is strictly opt-out
		assert.equal(
			shouldStartDaemonScheduler({ phase: "server_listen", processRole: "all", optionValue: undefined }),
			true,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "server_listen", processRole: "all", optionValue: true }),
			true,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "server_listen", processRole: "all", optionValue: false }),
			false,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "server_listen", processRole: "worker", optionValue: undefined }),
			true,
		);
		assert.equal(
			shouldStartDaemonScheduler({ phase: "server_listen", processRole: "api", optionValue: undefined }),
			false,
		);
	});

	it("Block B: getAcquiringPaymentStatusService accepts read-only runner without runWriteTx", async () => {
		let readCalled = 0;
		const res = await getAcquiringPaymentStatusService(
			{
				runReadTx: async <T>(fn: (tx: never) => Promise<T>): Promise<T> => {
					readCalled += 1;
					return fn({} as never);
				},
			},
			{
				organizationId: "00000000-0000-4000-8000-000000000001",
				provider: "yookassa",
				providerPaymentId: "pay-read-only-1",
			},
			{
				resolveClinicContext: async () => ({
					organizationId: "00000000-0000-4000-8000-000000000001",
					providerCode: "yookassa",
					enabled: true,
					testMode: true,
					fiscalizationOwner: "local_kkt",
					credentials: {},
				}),
				createAdapter: () => ({
					providerCode: "yookassa",
					createPayment: async () => {
						throw new Error("Unexpected write");
					},
					checkPaymentStatus: async ({ providerPaymentId }) => ({
						providerCode: "yookassa",
						providerPaymentId,
						status: "paid",
						paidKopecks: 150_000n,
						rawStatus: "succeeded",
					}),
					refundPayment: async () => {
						throw new Error("Unexpected refund");
					},
					verifyWebhookSignature: () => false,
					parseWebhookEvent: () => null,
				}),
			},
		);
		assert.equal(readCalled, 1);
		assert.equal(res.status, "paid");
		assert.equal(res.paidKopecks, 150_000n);
	});

	it("Block C: getDefaultExpirationDate flips day accurately on UTC midnight boundaries (Vladivostok vs Kaliningrad vs Samara vs UTC)", () => {
		// 2026-05-10T20:30:00Z -> UTC: 2026-05-10, Kaliningrad (UTC+2): 2026-05-10 22:30,
		// Moscow (UTC+3): 2026-05-10 23:30, Samara (UTC+4): 2026-05-11 00:30, Vladivostok (UTC+10): 2026-05-11 06:30
		const momentA = new Date("2026-05-10T20:30:00.000Z");
		assert.equal(getDefaultExpirationDate(3, "Europe/Kaliningrad", momentA), "2029-05-10");
		assert.equal(getDefaultExpirationDate(3, "Asia/Vladivostok", momentA), "2029-05-11");
		assert.equal(getDefaultExpirationDate(3, "Europe/Samara", momentA), "2029-05-11");
		assert.equal(getDefaultExpirationDate(3, "UTC", momentA), "2029-05-10");

		// 2026-05-10T23:30:00Z -> UTC: 2026-05-10 23:30, Kaliningrad (UTC+2): 2026-05-11 01:30
		const momentB = new Date("2026-05-10T23:30:00.000Z");
		assert.equal(getDefaultExpirationDate(3, "UTC", momentB), "2029-05-10");
		assert.equal(getDefaultExpirationDate(3, "Europe/Kaliningrad", momentB), "2029-05-11");

		// 2026-05-10T15:30:00Z -> Samara (UTC+4): 2026-05-10 19:30, Vladivostok (UTC+10): 2026-05-11 01:30
		const momentC = new Date("2026-05-10T15:30:00.000Z");
		assert.equal(getDefaultExpirationDate(3, "Europe/Samara", momentC), "2029-05-10");
		assert.equal(getDefaultExpirationDate(3, "Asia/Vladivostok", momentC), "2029-05-11");
	});

	it("Block C: matchWaitlistRowsToSlot respects weekday rollover across Vladivostok (+10), Kaliningrad (+2), Samara (+4), and UTC", () => {
		const mondayOnlyWaitlist: ActiveWaitlistRow[] = [
			{
				entryId: "wl-mon-1",
				patientId: "p-1",
				storedName: "Тестовый Пациент",
				storedPhone: "+79000000001",
				patientName: "Тестовый Пациент",
				patientPhone: "+79000000001",
				preferredDoctorId: null,
				priorityLevel: "medium",
				preferredTimeRanges: [{ day: "mon", from: "00:00", to: "23:59" }],
				createdAt: new Date("2026-05-01T00:00:00.000Z"),
				futureAppointments: 0,
			},
		];

		// 2026-05-10T15:30:00Z is Sunday in UTC (15:30), Kaliningrad (17:30), Samara (19:30),
		// but MONDAY (01:30) in Asia/Vladivostok (UTC+10).
		const sundayLateForVvo = new Date("2026-05-10T15:30:00.000Z");
		const vvoReport = matchWaitlistRowsToSlot(mondayOnlyWaitlist, {
			organizationId: "00000000-0000-4000-8000-000000000001",
			startsAt: sundayLateForVvo,
			endsAt: new Date(sundayLateForVvo.getTime() + 30 * 60_000),
			doctorUserId: null,
			doctorName: null,
			timezone: "Asia/Vladivostok",
		});
		assert.equal(vvoReport.slot.from, "01:30");
		assert.equal(vvoReport.matches[0]?.timeFits, true);

		const kgdEarlyReport = matchWaitlistRowsToSlot(mondayOnlyWaitlist, {
			organizationId: "00000000-0000-4000-8000-000000000001",
			startsAt: sundayLateForVvo,
			endsAt: new Date(sundayLateForVvo.getTime() + 30 * 60_000),
			doctorUserId: null,
			doctorName: null,
			timezone: "Europe/Kaliningrad",
		});
		assert.equal(kgdEarlyReport.slot.from, "17:30");
		assert.equal(kgdEarlyReport.matches[0]?.timeFits, false);
		assert.ok(kgdEarlyReport.matches[0]?.reason.includes("другой день недели"));

		const samaraEarlyReport = matchWaitlistRowsToSlot(mondayOnlyWaitlist, {
			organizationId: "00000000-0000-4000-8000-000000000001",
			startsAt: sundayLateForVvo,
			endsAt: new Date(sundayLateForVvo.getTime() + 30 * 60_000),
			doctorUserId: null,
			doctorName: null,
			timezone: "Europe/Samara",
		});
		assert.equal(samaraEarlyReport.slot.from, "19:30");
		assert.equal(samaraEarlyReport.matches[0]?.timeFits, false);

		// 2026-05-10T22:30:00Z is Sunday in UTC (22:30), but MONDAY (00:30) in Europe/Kaliningrad (UTC+2).
		const sundayLateForKgd = new Date("2026-05-10T22:30:00.000Z");
		const kgdReport = matchWaitlistRowsToSlot(mondayOnlyWaitlist, {
			organizationId: "00000000-0000-4000-8000-000000000001",
			startsAt: sundayLateForKgd,
			endsAt: new Date(sundayLateForKgd.getTime() + 30 * 60_000),
			doctorUserId: null,
			doctorName: null,
			timezone: "Europe/Kaliningrad",
		});
		assert.equal(kgdReport.slot.from, "00:30");
		assert.equal(kgdReport.matches[0]?.timeFits, true);

		const utcReport = matchWaitlistRowsToSlot(mondayOnlyWaitlist, {
			organizationId: "00000000-0000-4000-8000-000000000001",
			startsAt: sundayLateForKgd,
			endsAt: new Date(sundayLateForKgd.getTime() + 30 * 60_000),
			doctorUserId: null,
			doctorName: null,
			timezone: "UTC",
		});
		assert.equal(utcReport.slot.from, "22:30");
		assert.equal(utcReport.matches[0]?.timeFits, false);
	});

	it("Block C: sterilization barcode, fallback constants, CDA validator, and import extractors honor shared TZ SSOT", () => {
		const moment = new Date("2026-05-10T15:30:00.000Z");
		assert.equal(
			buildUnsealKraftPackageResponse({ barcode: "", now: moment, timeZone: "Asia/Vladivostok" }).barcode,
			"BATCH-SHIFT-20260511",
		);
		assert.equal(
			buildUnsealKraftPackageResponse({ barcode: "", now: moment, timeZone: "Europe/Kaliningrad" }).barcode,
			"BATCH-SHIFT-20260510",
		);

		assert.equal(defaultFallbackTimeZoneForChannel("idoctor_kz"), "Asia/Almaty");
		assert.equal(defaultFallbackTimeZoneForChannel("one_zero_three_by"), "Europe/Minsk");
		assert.equal(defaultFallbackTimeZoneForChannel("yandex_maps"), resolveValidIanaTimeZone(undefined));
		assert.equal(FALLBACK_COMMUNICATION_TIMEZONE, resolveValidIanaTimeZone(undefined));

		const cdaRes = validateCdaParams({
			docKind: "108",
			documentId: "0192e2b0-8451-789a-bcde-000000000123",
			visitDate: new Date("2026-12-31T21:30:00.000Z"),
			patientBirthDate: new Date("2000-03-01T21:30:00.000Z"),
			patientName: { first: "Иван", last: "Иванов" },
			doctorName: { first: "Петр", last: "Петров" },
			clinicName: "Тест",
			clinicTimeZone: "Asia/Vladivostok",
		});
		assert.equal(
			cdaRes.errors.some((e) => e.toLowerCase().includes("рождения") || e.toLowerCase().includes("birth")),
			false,
		);

		// Import extractors accept optional clinicTimeZone and produce clinic-local YYYY-MM-DD when date missing
		const expectedVvo = todayDateKeyInTimeZone("Asia/Vladivostok");
		const identVisit = IdentMappers.mapVisitObject({ patientId: "p1" }, 0, "Asia/Vladivostok");
		assert.equal(identVisit.date, expectedVvo);

		const d4wAppts = D4wExtractors.extractAppointments(
			{ name: "root", attributes: {}, text: "", children: [{ name: "appointment", attributes: {}, text: "", children: [] }] },
			[],
			"Asia/Vladivostok",
		);
		assert.equal(d4wAppts[0]?.date, expectedVvo);

		const infodentVisits = InfodentExtractors.extractVisits(
			["patientId"],
			[["p1"]],
			2,
			[],
			"Asia/Vladivostok",
		);
		assert.equal(infodentVisits[0]?.date, expectedVvo);
	});
});
