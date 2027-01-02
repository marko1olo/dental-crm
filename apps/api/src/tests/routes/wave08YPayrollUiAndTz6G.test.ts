import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	assertValidScheduleTimeZone,
	clinicTodayIso,
	validScheduleTimeZone,
} from "../../sampleData/scheduleTimeHelpers.js";
import { resolveCommunicationSettings } from "../../services/communications/dispatch/channelDispatchConfig.js";
import { decideQuietHours } from "../../services/communications/deliveryPolicy.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	communicationSettings,
	doctorCommissions,
	organizations,
	users,
} from "../../db/schema.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID().slice(0, 8);
const NS = `wave08YPayrollUiTz6G-${RUN_NONCE}`;
const ORG_SAMARA = fixtureUuid(NS, 1);
const ORG_INVALID_TZ = fixtureUuid(NS, 2);
const ORG_PAYROLL = fixtureUuid(NS, 3);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_ZERO_ID = fixtureUuid(NS, 11);
const DOC_MISSING_ID = fixtureUuid(NS, 12);

describe("08Y follow-up: timezone SSOT hardening & payroll calculations rate metadata (PG18)", () => {
	let app: FastifyInstance;
	let ownerToken = "";

	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_SAMARA, ORG_INVALID_TZ, ORG_PAYROLL]);

		app = createTenantTestApp();
		await registerPayrollRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_SAMARA, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SAMARA,
				name: "Клиника Самара TZ",
				loginId: `org-smr-tz-${RUN_NONCE}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_SAMARA,
				name: "Филиал Самара",
				timezone: "Europe/Samara",
			});
		});

		await withTenantWriteCtx(ORG_INVALID_TZ, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_INVALID_TZ,
				name: "Клиника Битая TZ",
				loginId: `org-bad-tz-${RUN_NONCE}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_INVALID_TZ,
				name: "Филиал Невалидный",
				timezone: "Mars/Olympus",
			});
		});

		await withTenantWriteCtx(ORG_PAYROLL, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_PAYROLL,
				name: "Клиника Расчёт Ставок",
				loginId: `org-pr-rate-${RUN_NONCE}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_PAYROLL,
				name: "Филиал Ставки",
				timezone: "Europe/Moscow",
			});

			const [ownerRow] = await tx
				.insert(users)
				.values({
					id: OWNER_ID,
					organizationId: ORG_PAYROLL,
					fullName: "Владелец Ставки",
					role: "owner",
					email: `owner-pr-${RUN_NONCE}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				})
				.returning();
			assert.ok(ownerRow);

			await tx.insert(users).values([
				{
					id: DOC_ZERO_ID,
					organizationId: ORG_PAYROLL,
					fullName: "Врач Ноль",
					role: "doctor",
					specialties: ["therapy"],
					email: `doc-zero-pr-${RUN_NONCE}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				},
				{
					id: DOC_MISSING_ID,
					organizationId: ORG_PAYROLL,
					fullName: "Врач Без Ставки",
					role: "doctor",
					specialties: ["therapy"],
					email: `doc-miss-pr-${RUN_NONCE}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				},
			]);

			await tx.insert(doctorCommissions).values({
				organizationId: ORG_PAYROLL,
				userId: DOC_ZERO_ID,
				doctorId: DOC_ZERO_ID,
				serviceCategory: null,
				commissionPercent: "0.00",
				commissionPct: "0.00",
				isActive: true,
				effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
			});

			const issued = await issueStaffSession({
				organizationId: ORG_PAYROLL,
				user: ownerRow,
				ttlSeconds: 3600,
				tx,
			});
			ownerToken = issued.staffToken;
		});
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_SAMARA, ORG_INVALID_TZ, ORG_PAYROLL]);
	});

	it("scheduleTimeHelpers falls back invalid/offset TZ to Europe/Moscow, preserves Europe/Samara, and handles midnight rollover", () => {
		assert.equal(validScheduleTimeZone(undefined), "Europe/Moscow");
		assert.equal(validScheduleTimeZone(""), "Europe/Moscow");
		assert.equal(validScheduleTimeZone("Mars/Olympus"), "Europe/Moscow");
		assert.equal(validScheduleTimeZone("+05:00"), "Europe/Moscow");
		assert.equal(validScheduleTimeZone("Europe/Samara"), "Europe/Samara");

		assert.doesNotThrow(() => assertValidScheduleTimeZone("Europe/Moscow"));
		assert.doesNotThrow(() => assertValidScheduleTimeZone("Europe/Samara"));
		assert.throws(() => assertValidScheduleTimeZone("Mars/Olympus"));
		assert.throws(() => assertValidScheduleTimeZone("+05:00"));

		// 20:30Z -> 23:30 MSK (same day), 00:30 Samara (next day)
		const at2030 = new Date("2026-06-15T20:30:00.000Z");
		assert.equal(clinicTodayIso("Europe/Moscow", at2030), "2026-06-15");
		assert.equal(clinicTodayIso("Europe/Samara", at2030), "2026-06-16");

		// 21:30Z -> 00:30 MSK (next day), 01:30 Samara (next day)
		const at2130 = new Date("2026-06-15T21:30:00.000Z");
		assert.equal(clinicTodayIso("Europe/Moscow", at2130), "2026-06-16");
		assert.equal(clinicTodayIso("Europe/Samara", at2130), "2026-06-16");

		// 22:30Z -> 01:30 MSK (next day), 02:30 Samara (next day)
		const at2230 = new Date("2026-06-15T22:30:00.000Z");
		assert.equal(clinicTodayIso("Europe/Moscow", at2230), "2026-06-16");
		assert.equal(clinicTodayIso("Europe/Samara", at2230), "2026-06-16");

		// Invalid zone uses Europe/Moscow instead of UTC across 21:30Z boundary
		assert.equal(clinicTodayIso("Mars/Olympus", at2130), "2026-06-16");
	});

	it("resolveCommunicationSettings preserves valid Europe/Samara and normalizes invalid TZ to Europe/Moscow for quiet hours", async () => {
		const samaraSettings = await resolveCommunicationSettings(ORG_SAMARA);
		assert.equal(samaraSettings.timezone, "Europe/Samara");

		// 17:30Z -> 21:30 Samara (quiet -> defer), 20:30 Moscow (daytime -> send), 03:30+1 Vladivostok (quiet -> defer)
		const at1730 = new Date("2026-06-15T17:30:00.000Z");
		assert.equal(decideQuietHours(at1730, "service", samaraSettings).action, "defer");
		assert.equal(
			decideQuietHours(at1730, "service", { ...samaraSettings, timezone: "Asia/Vladivostok" }).action,
			"defer",
		);
		// 10:30Z -> 13:30 MSK (send), 14:30 Samara (send), 20:30 Vladivostok (send)
		// 11:30Z -> 14:30 MSK (send), 15:30 Samara (send), 21:30 Vladivostok (defer)
		assert.equal(
			decideQuietHours(new Date("2026-06-15T10:30:00.000Z"), "service", {
				...samaraSettings,
				timezone: "Asia/Vladivostok",
			}).action,
			"send",
		);
		assert.equal(
			decideQuietHours(new Date("2026-06-15T11:30:00.000Z"), "service", {
				...samaraSettings,
				timezone: "Asia/Vladivostok",
			}).action,
			"defer",
		);

		const invalidClinicSettings = await resolveCommunicationSettings(ORG_INVALID_TZ);
		assert.equal(invalidClinicSettings.timezone, "Europe/Moscow");
		// Fallback to Europe/Moscow (not UTC): 17:30Z is 20:30 MSK -> send; 18:30Z is 21:30 MSK -> defer
		assert.equal(decideQuietHours(at1730, "service", invalidClinicSettings).action, "send");
		assert.equal(
			decideQuietHours(new Date("2026-06-15T18:30:00.000Z"), "service", invalidClinicSettings).action,
			"defer",
		);

		// Invalid communication_settings.timezone row also normalizes to Europe/Moscow
		await withTenantWriteCtx(ORG_INVALID_TZ, async (tx) => {
			await tx.insert(communicationSettings).values({
				organizationId: ORG_INVALID_TZ,
				timezone: "Invalid/Zone",
			});
		});
		const invalidRowSettings = await resolveCommunicationSettings(ORG_INVALID_TZ);
		assert.equal(invalidRowSettings.timezone, "Europe/Moscow");
	});

	it("GET /api/v1/payroll/calculations returns real commissionPercent and commissionRateConfigured for single and all doctors", async () => {
		const headers = {
			Authorization: `Bearer ${ownerToken}`,
			"x-dente-staff-token": ownerToken,
		};

		const rateSummarySchema = z.object({
			summary: z.object({
				commissionPercent: z.number().nullable(),
				commissionRateConfigured: z.boolean(),
			}),
		});
		const allSummariesSchema = z.object({
			doctorSummaries: z.record(
				z.string(),
				z.object({
					commissionPercent: z.number().nullable(),
					commissionRateConfigured: z.boolean(),
				}),
			),
		});

		const resZero = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_ZERO_ID}&from=2026-06-01&to=2026-06-30`,
			headers,
		});
		assert.equal(resZero.statusCode, 200, resZero.body);
		const bodyZero = rateSummarySchema.parse(resZero.json());
		assert.equal(bodyZero.summary.commissionPercent, 0);
		assert.equal(bodyZero.summary.commissionRateConfigured, true);

		const resMissing = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_MISSING_ID}&from=2026-06-01&to=2026-06-30`,
			headers,
		});
		assert.equal(resMissing.statusCode, 200, resMissing.body);
		const bodyMissing = rateSummarySchema.parse(resMissing.json());
		assert.equal(bodyMissing.summary.commissionPercent, null);
		assert.equal(bodyMissing.summary.commissionRateConfigured, false);

		const resAll = await app.inject({
			method: "GET",
			url: "/api/v1/payroll/calculations?doctorId=all&from=2026-06-01&to=2026-06-30",
			headers,
		});
		assert.equal(resAll.statusCode, 200, resAll.body);
		const bodyAll = allSummariesSchema.parse(resAll.json());
		assert.equal(bodyAll.doctorSummaries[DOC_ZERO_ID]?.commissionPercent, 0);
		assert.equal(bodyAll.doctorSummaries[DOC_ZERO_ID]?.commissionRateConfigured, true);
		assert.equal(bodyAll.doctorSummaries[DOC_MISSING_ID]?.commissionPercent, null);
		assert.equal(bodyAll.doctorSummaries[DOC_MISSING_ID]?.commissionRateConfigured, false);
	});
});
