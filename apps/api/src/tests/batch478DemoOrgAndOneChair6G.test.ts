/**
 * batch478DemoOrgAndOneChair6G.test.ts
 *
 * Batch478 (Audit29-RO D-A1 + W-ONECHAIR-RBAC + Audit30 rebooking honesty):
 * 1. sbpQrService: NODE_ENV=production + DENTE_DEMO_SHOWCASE=true + non-demo org -> 501 SbpNotConfiguredError;
 *    demo org -> dynamic NSPK QR allowed.
 * 2. sbpQrRouteHandlers: even when DI policy defaults allow fallback in non-prod, non-demo org under
 *    DENTE_DEMO_SHOWCASE=true MUST fail closed with 501 SbpNotConfiguredError while demo org succeeds.
 * 3. omnichannelBots POST /api/bots/test-incoming: under DENTE_DEMO_SHOWCASE=true, non-demo org -> 403 Forbidden;
 *    demo org -> simulation allowed (200/400 validation, never 403).
 * 4. telegramRuntimeDefaults: defaultClinicProfile stays empty even when DENTE_DEMO_SHOWCASE=true;
 *    getDefaultClinicProfile(true, orgId) returns demo profile ONLY for demo org (never real org).
 * 5. telegramOutboxMessages: preview & payment reminder fallback stay blank for real org under demo showcase.
 * 6. resolveRebookingSoloDoctorMode + rebookingRoutes + createAppointmentInDb (real PG18 + FORCE RLS):
 *    - one_chair with 2 doctors + 1 chair -> NOT solo (isSoloDoctor=false, >15 min -> administrator).
 *    - one_chair with 1 doctor + 1 administrator + 1 chair -> NOT solo (isSoloDoctor=false).
 *    - one_chair with 1 doctor only (no frontdesk, no 2nd doctor) -> solo (true).
 *    - one_chair with 0 active staff -> NOT solo (fail-closed false).
 *    - small_clinic with 1 chair -> NOT solo (old chairsList.length <= 1 heuristic removed!).
 *    - solo_doctor -> solo (true).
 *    - GET /api/analytics/rebooking-conversion: 0 visits/0 admin rebookings -> administrator row has
 *      retentionKpiStatus="needs_improvement" (never fake "target_met") and non-empty staffName.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
	DEMO_SHOWCASE_ORG_ID,
	generateUuidV7,
	SbpNotConfiguredError,
} from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { chairs, clinics, organizations, patients, users } from "../db/schema.js";
import {
	createAppointmentInDb,
	resolveRebookingSoloDoctorMode,
} from "../db/appointmentsQueryModules/appointmentsCreateQuery.js";
import { withTenantReadCtx } from "../db/rls.js";
import { registerRebookingRoutes } from "../routes/analytics/rebookingRoutes.js";
import { registerOmnichannelBotRoutes } from "../routes/omnichannelBots/index.js";
import { handleGenerateQr } from "../routes/sbp/handlers/sbpQrRouteHandlers.js";
import { generateSbpDynamicQrAsyncService } from "../routes/sbp/sbpQrService.js";
import { renderDenteTelegramMessagePreview } from "../routes/telegram/canonicalStore/telegramOutboxMessages.js";
import {
	defaultClinicProfile,
	denteTelegramBotSettings,
	getDefaultClinicProfile,
	inMemoryDomainState,
} from "../routes/telegram/canonicalStore/telegramRuntimeDefaults.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "batch478DemoOrgAndOneChair6G";
const REAL_ORG = fixtureUuid(NS, 1);
const ORG_ONE_CHAIR_2DOC = fixtureUuid(NS, 2);
const ORG_ONE_CHAIR_DOC_ADMIN = fixtureUuid(NS, 3);
const ORG_ONE_CHAIR_1DOC = fixtureUuid(NS, 4);
const ORG_SMALL_1CHAIR = fixtureUuid(NS, 5);
const ORG_SOLO = fixtureUuid(NS, 6);
const ORG_ONE_CHAIR_EMPTY = fixtureUuid(NS, 7);

const OWNER_REAL = fixtureUuid(NS, 10);
const OWNER_2DOC = fixtureUuid(NS, 11);
const DOC_2DOC_A = fixtureUuid(NS, 12);
const DOC_2DOC_B = fixtureUuid(NS, 13);
const DOC_WITH_ADMIN = fixtureUuid(NS, 14);
const ADMIN_1CHAIR = fixtureUuid(NS, 15);
const DOC_SOLO_1CHAIR = fixtureUuid(NS, 16);
const DOC_SMALL_1CHAIR = fixtureUuid(NS, 17);
const DOC_SOLO_EXPLICIT = fixtureUuid(NS, 18);

const PAT_REAL = fixtureUuid(NS, 30);
const PAT_2DOC = fixtureUuid(NS, 31);
const PAT_DOC_ADMIN = fixtureUuid(NS, 32);
const PAT_SOLO_1CHAIR = fixtureUuid(NS, 33);

const CLINIC_2DOC = fixtureUuid(NS, 40);
const CHAIR_2DOC = fixtureUuid(NS, 41);
const CLINIC_DOC_ADMIN = fixtureUuid(NS, 42);
const CHAIR_DOC_ADMIN = fixtureUuid(NS, 43);
const CLINIC_SOLO_1CHAIR = fixtureUuid(NS, 44);
const CHAIR_SOLO_1CHAIR = fixtureUuid(NS, 45);
const CLINIC_SMALL_1CHAIR = fixtureUuid(NS, 46);
const CHAIR_SMALL_1CHAIR = fixtureUuid(NS, 47);

const DEMO_ENV_KEYS = [
	"NODE_ENV",
	"DENTE_DEMO_MODE",
	"DENTE_DEMO_SHOWCASE",
	"DENTE_ALLOW_DEMO_LOGIN",
	"SBP_API_ENDPOINT",
	"SBP_MERCHANT_ID",
] as const;

type EnvSnapshot = Record<(typeof DEMO_ENV_KEYS)[number], string | undefined>;

function saveEnv(): EnvSnapshot {
	return {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEMO_MODE: process.env.DENTE_DEMO_MODE,
		DENTE_DEMO_SHOWCASE: process.env.DENTE_DEMO_SHOWCASE,
		DENTE_ALLOW_DEMO_LOGIN: process.env.DENTE_ALLOW_DEMO_LOGIN,
		SBP_API_ENDPOINT: process.env.SBP_API_ENDPOINT,
		SBP_MERCHANT_ID: process.env.SBP_MERCHANT_ID,
	};
}

function restoreEnv(snapshot: EnvSnapshot): void {
	for (const key of DEMO_ENV_KEYS) {
		const value = snapshot[key];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
}

function makeQrInput(opSuffix: string) {
	return {
		operationId: `B478-${opSuffix}`,
		bankMemberId: "100000000111",
		amountKopecks: 150_000,
		currency: "RUB" as const,
		ttlSeconds: 600,
		merchantName: "Clinic Test",
		merchantCity: "Moscow",
		mcc: "8021",
	};
}

describe("Batch478: D-A1 Demo-OrgId Server Locks & W-ONECHAIR-RBAC Rebooking Honesty (6G)", () => {
	const appsToClose: FastifyInstance[] = [];
	const allOrgs = [
		REAL_ORG,
		ORG_ONE_CHAIR_2DOC,
		ORG_ONE_CHAIR_DOC_ADMIN,
		ORG_ONE_CHAIR_1DOC,
		ORG_SMALL_1CHAIR,
		ORG_SOLO,
		ORG_ONE_CHAIR_EMPTY,
	];
	let envSnapshot: EnvSnapshot;
	let realClinicToken = "";
	let realOwnerToken = "";
	let twoDocClinicToken = "";
	let twoDocOwnerToken = "";
	let soloClinicToken = "";
	let soloDoctorToken = "";

	before(async () => {
		envSnapshot = saveEnv();
		await purgeFixtureOrganizations(allOrgs);

		await withFixtureTenant(REAL_ORG, async (tx) => {
			await tx.insert(organizations).values({
				id: REAL_ORG,
				name: "Боевая клиника B478",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_REAL,
				organizationId: REAL_ORG,
				fullName: "Владелец B478",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_REAL,
				organizationId: REAL_ORG,
				fullName: "Пациент Боевой B478",
			});
		});

		await withFixtureTenant(ORG_ONE_CHAIR_2DOC, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR_2DOC,
				name: "Один кабинет 2 врача",
				clinicMode: "one_chair",
			});
			await tx.insert(clinics).values({
				id: CLINIC_2DOC,
				organizationId: ORG_ONE_CHAIR_2DOC,
				name: "Кабинет 2 врача",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_2DOC,
				organizationId: ORG_ONE_CHAIR_2DOC,
				clinicId: CLINIC_2DOC,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: OWNER_2DOC,
					organizationId: ORG_ONE_CHAIR_2DOC,
					fullName: "Владелец 2 врача",
					role: "owner",
					isActive: true,
				},
				{
					id: DOC_2DOC_A,
					organizationId: ORG_ONE_CHAIR_2DOC,
					fullName: "Врач Первый",
					role: "doctor",
					isActive: true,
				},
				{
					id: DOC_2DOC_B,
					organizationId: ORG_ONE_CHAIR_2DOC,
					fullName: "Врач Второй",
					role: "doctor",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PAT_2DOC,
				organizationId: ORG_ONE_CHAIR_2DOC,
				fullName: "Пациент 2 врача",
			});
		});

		await withFixtureTenant(ORG_ONE_CHAIR_DOC_ADMIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR_DOC_ADMIN,
				name: "Один кабинет врач и админ",
				clinicMode: "one_chair",
			});
			await tx.insert(clinics).values({
				id: CLINIC_DOC_ADMIN,
				organizationId: ORG_ONE_CHAIR_DOC_ADMIN,
				name: "Кабинет врач и админ",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_DOC_ADMIN,
				organizationId: ORG_ONE_CHAIR_DOC_ADMIN,
				clinicId: CLINIC_DOC_ADMIN,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: DOC_WITH_ADMIN,
					organizationId: ORG_ONE_CHAIR_DOC_ADMIN,
					fullName: "Врач С Админом",
					role: "doctor",
					isActive: true,
				},
				{
					id: ADMIN_1CHAIR,
					organizationId: ORG_ONE_CHAIR_DOC_ADMIN,
					fullName: "Администратор Ресепшена",
					role: "administrator",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PAT_DOC_ADMIN,
				organizationId: ORG_ONE_CHAIR_DOC_ADMIN,
				fullName: "Пациент Врач И Админ",
			});
		});

		await withFixtureTenant(ORG_ONE_CHAIR_1DOC, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR_1DOC,
				name: "Один кабинет 1 врач",
				clinicMode: "one_chair",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO_1CHAIR,
				organizationId: ORG_ONE_CHAIR_1DOC,
				name: "Кабинет 1 врач",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_SOLO_1CHAIR,
				organizationId: ORG_ONE_CHAIR_1DOC,
				clinicId: CLINIC_SOLO_1CHAIR,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: DOC_SOLO_1CHAIR,
				organizationId: ORG_ONE_CHAIR_1DOC,
				fullName: "Единственный Врач",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SOLO_1CHAIR,
				organizationId: ORG_ONE_CHAIR_1DOC,
				fullName: "Пациент Соло 1 кабинет",
			});
		});

		await withFixtureTenant(ORG_SMALL_1CHAIR, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SMALL_1CHAIR,
				name: "Малая клиника 1 кресло",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SMALL_1CHAIR,
				organizationId: ORG_SMALL_1CHAIR,
				name: "Филиал 1 кресло",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_SMALL_1CHAIR,
				organizationId: ORG_SMALL_1CHAIR,
				clinicId: CLINIC_SMALL_1CHAIR,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: DOC_SMALL_1CHAIR,
				organizationId: ORG_SMALL_1CHAIR,
				fullName: "Врач Малой Клиники",
				role: "doctor",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Соло-врач B478",
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: DOC_SOLO_EXPLICIT,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач",
				role: "doctor",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_ONE_CHAIR_EMPTY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR_EMPTY,
				name: "Один кабинет без штата",
				clinicMode: "one_chair",
			});
		});

		realClinicToken = signToken({ organizationId: REAL_ORG }, authTokenSecret(), 3600);
		realOwnerToken = (
			await issueStaffSession({
				organizationId: REAL_ORG,
				user: { id: OWNER_REAL, fullName: "Владелец B478", role: "owner" },
			})
		).staffToken;

		twoDocClinicToken = signToken({ organizationId: ORG_ONE_CHAIR_2DOC }, authTokenSecret(), 3600);
		twoDocOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_ONE_CHAIR_2DOC,
				user: { id: OWNER_2DOC, fullName: "Владелец 2 врача", role: "owner" },
			})
		).staffToken;

		soloClinicToken = signToken({ organizationId: ORG_SOLO }, authTokenSecret(), 3600);
		soloDoctorToken = (
			await issueStaffSession({
				organizationId: ORG_SOLO,
				user: { id: DOC_SOLO_EXPLICIT, fullName: "Соло Врач", role: "doctor" },
			})
		).staffToken;
	});

	after(async () => {
		restoreEnv(envSnapshot);
		invalidateStaffSessionCache(OWNER_REAL, REAL_ORG);
		invalidateStaffSessionCache(OWNER_2DOC, ORG_ONE_CHAIR_2DOC);
		invalidateStaffSessionCache(DOC_SOLO_EXPLICIT, ORG_SOLO);
		await Promise.allSettled(appsToClose.map((app) => app.close()));
		await purgeFixtureOrganizations(allOrgs);
	});

	it("1. sbpQrService refuses local fallback QR for non-demo org even when NODE_ENV=production and DENTE_DEMO_SHOWCASE=true", async () => {
		process.env.NODE_ENV = "production";
		process.env.DENTE_DEMO_SHOWCASE = "true";
		delete process.env.SBP_API_ENDPOINT;
		delete process.env.SBP_MERCHANT_ID;
		try {
			await assert.rejects(
				() =>
					generateSbpDynamicQrAsyncService(makeQrInput("REAL-PROD"), {
						organizationId: REAL_ORG,
					}),
				(err: unknown) => err instanceof SbpNotConfiguredError,
			);

			// In development + DENTE_DEMO_SHOWCASE=true, real org MUST ALSO fail closed!
			process.env.NODE_ENV = "development";
			await assert.rejects(
				() =>
					generateSbpDynamicQrAsyncService(makeQrInput("REAL-DEV"), {
						organizationId: REAL_ORG,
					}),
				(err: unknown) => err instanceof SbpNotConfiguredError,
			);

			// Demo org IS allowed when DENTE_DEMO_SHOWCASE=true
			const demoQr = await generateSbpDynamicQrAsyncService(makeQrInput("DEMO-OK"), {
				organizationId: DEMO_SHOWCASE_ORG_ID,
			});
			assert.equal(demoQr.success, true);
			assert.ok(demoQr.payloadUrl.includes("qr.nspk.ru"));
		} finally {
			restoreEnv(envSnapshot);
		}
	});

	it("2. sbpQrRouteHandlers returns 501 SbpNotConfiguredError for non-demo org under DENTE_DEMO_SHOWCASE=true", async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEMO_SHOWCASE = "true";
		delete process.env.SBP_API_ENDPOINT;
		delete process.env.SBP_MERCHANT_ID;
		try {
			const app = Fastify({ logger: false });
			appsToClose.push(app);
			app.post("/api/sbp/generate-qr", (req, reply) => handleGenerateQr(req, reply));
			await app.ready();

			const res = await app.inject({
				method: "POST",
				url: "/api/sbp/generate-qr",
				headers: {
					[CLINIC_TOKEN_HEADER]: realClinicToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					operationId: "B478-HTTP-REAL",
					patientId: PAT_REAL,
					amountKopecks: 150_000,
				},
			});
			assert.equal(res.statusCode, 501, res.body);
			assert.equal(res.json().error, "SbpNotConfiguredError");
		} finally {
			restoreEnv(envSnapshot);
		}
	});

	it("3. POST /api/bots/test-incoming rejects real org with 403 when DENTE_DEMO_SHOWCASE=true, allows demo org", async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEMO_SHOWCASE = "true";
		try {
			const app = createTenantTestApp();
			appsToClose.push(app);
			await app.register(registerOmnichannelBotRoutes);
			await app.ready();

			const realRes = await app.inject({
				method: "POST",
				url: "/api/bots/test-incoming",
				headers: {
					[CLINIC_TOKEN_HEADER]: realClinicToken,
					[STAFF_TOKEN_HEADER]: realOwnerToken,
				},
				payload: { channel: "telegram", senderId: "u-b478", text: "ping" },
			});
			assert.equal(realRes.statusCode, 403, realRes.body);
			assert.equal(realRes.json().error, "Forbidden");

			// Demo org passes simulation gate (never 403)
			const demoRes = await app.inject({
				method: "POST",
				url: "/api/bots/test-incoming",
				headers: {
					[CLINIC_TOKEN_HEADER]: "demo-showcase-token",
					[STAFF_TOKEN_HEADER]: "demo-showcase-staff-token-owner",
				},
				payload: { channel: "telegram", senderId: "u-demo-b478", text: "ping" },
			});
			assert.notEqual(demoRes.statusCode, 403, `demo org must not be blocked: ${demoRes.body}`);
		} finally {
			restoreEnv(envSnapshot);
		}
	});

	it("4. telegramRuntimeDefaults keeps defaultClinicProfile empty under demo showcase and scopes getDefaultClinicProfile by orgId", () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEMO_SHOWCASE = "true";
		try {
			assert.equal(defaultClinicProfile.legalName, "");
			assert.equal(defaultClinicProfile.inn, "");
			assert.equal(defaultClinicProfile.address, "");
			assert.equal(getDefaultClinicProfile(true, REAL_ORG).legalName, "");
			assert.equal(getDefaultClinicProfile(true, DEMO_SHOWCASE_ORG_ID).legalName, "ИП Иванова М.С.");

			const emptyState = {
				...inMemoryDomainState,
				clinicProfile: { ...defaultClinicProfile, clinicName: "" },
			};
			const realPreview = renderDenteTelegramMessagePreview(
				{ templateKind: "appointment_reminder" },
				{ ...denteTelegramBotSettings, organizationId: REAL_ORG },
				emptyState,
			);
			assert.equal(realPreview.text.includes("Стоматология, 1 кабинет"), false);

			const demoPreview = renderDenteTelegramMessagePreview(
				{ templateKind: "appointment_reminder" },
				{ ...denteTelegramBotSettings, organizationId: DEMO_SHOWCASE_ORG_ID },
				emptyState,
			);
			assert.equal(demoPreview.text.includes("Стоматология, 1 кабинет"), true);
		} finally {
			restoreEnv(envSnapshot);
		}
	});

	it("5. resolveRebookingSoloDoctorMode & createAppointmentInDb distinguish one_chair team vs true solo", async () => {
		const checkMode = (orgId: string) =>
			withTenantReadCtx(orgId, (tx) => resolveRebookingSoloDoctorMode(tx, orgId));

		assert.equal(await checkMode(ORG_ONE_CHAIR_2DOC), false, "one_chair with 2 doctors is NOT solo");
		assert.equal(await checkMode(ORG_ONE_CHAIR_DOC_ADMIN), false, "one_chair with doctor+admin is NOT solo");
		assert.equal(await checkMode(ORG_SMALL_1CHAIR), false, "small_clinic with 1 chair is NOT solo");
		assert.equal(await checkMode(ORG_ONE_CHAIR_EMPTY), false, "one_chair with 0 active staff fails closed");
		assert.equal(await checkMode(ORG_ONE_CHAIR_1DOC), true, "one_chair with strictly 1 doctor & no frontdesk IS solo");
		assert.equal(await checkMode(ORG_SOLO), true, "solo_doctor IS solo");

		const appt2Doc = await createAppointmentInDb(ORG_ONE_CHAIR_2DOC, {
			patientId: PAT_2DOC,
			doctorUserId: DOC_2DOC_A,
			chairId: CHAIR_2DOC,
			creatorUserId: OWNER_2DOC,
			status: "planned",
			startsAt: "2026-12-28T10:00:00.000Z",
			endsAt: "2026-12-28T10:45:00.000Z",
		});
		assert.equal(appt2Doc.attributedRole, "administrator");
		assert.equal(appt2Doc.attributionReason, "frontdesk_rebooking_over_15m");

		const apptDocAdmin = await createAppointmentInDb(ORG_ONE_CHAIR_DOC_ADMIN, {
			patientId: PAT_DOC_ADMIN,
			doctorUserId: DOC_WITH_ADMIN,
			chairId: CHAIR_DOC_ADMIN,
			creatorUserId: ADMIN_1CHAIR,
			status: "planned",
			startsAt: "2026-12-28T11:00:00.000Z",
			endsAt: "2026-12-28T11:45:00.000Z",
		});
		assert.equal(apptDocAdmin.attributedRole, "administrator");
		assert.equal(apptDocAdmin.attributionReason, "frontdesk_rebooking_over_15m");

		const apptSolo1Chair = await createAppointmentInDb(ORG_ONE_CHAIR_1DOC, {
			patientId: PAT_SOLO_1CHAIR,
			doctorUserId: DOC_SOLO_1CHAIR,
			chairId: CHAIR_SOLO_1CHAIR,
			creatorUserId: DOC_SOLO_1CHAIR,
			status: "planned",
			startsAt: "2026-12-28T12:00:00.000Z",
			endsAt: "2026-12-28T12:45:00.000Z",
		});
		assert.equal(apptSolo1Chair.attributedRole, "doctor");
		assert.equal(apptSolo1Chair.attributionReason, "solo_doctor_auto");
	});

	it("6. GET /api/analytics/rebooking-conversion returns honest empty admin KPI and isSoloDoctor=false for one_chair team", async () => {
		const app = createTenantTestApp();
		appsToClose.push(app);
		await app.register(registerRebookingRoutes);
		await app.ready();

		const twoDocRes = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?range=month",
			headers: {
				[CLINIC_TOKEN_HEADER]: twoDocClinicToken,
				[STAFF_TOKEN_HEADER]: twoDocOwnerToken,
			},
		});
		assert.equal(twoDocRes.statusCode, 200, twoDocRes.body);
		const twoDocData = twoDocRes.json().data as {
			summary: { isSoloDoctor: boolean; totalCompletedVisits: number };
			byStaff: Array<{ role: string; staffName: string; retentionKpiStatus: string }>;
		};
		assert.equal(twoDocData.summary.isSoloDoctor, false);
		const adminRow = twoDocData.byStaff.find((row) => row.role === "administrator");
		assert.ok(adminRow, "non-solo clinic should expose administrator summary row");
		assert.equal(adminRow.staffName, "Администратор и ресепшен");
		assert.equal(adminRow.retentionKpiStatus, "needs_improvement");

		const soloRes = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?range=month",
			headers: {
				[CLINIC_TOKEN_HEADER]: soloClinicToken,
				[STAFF_TOKEN_HEADER]: soloDoctorToken,
			},
		});
		assert.equal(soloRes.statusCode, 200, soloRes.body);
		const soloData = soloRes.json().data as {
			summary: { isSoloDoctor: boolean };
			byStaff: Array<{ role: string }>;
		};
		assert.equal(soloData.summary.isSoloDoctor, true);
		assert.equal(
			soloData.byStaff.some((row) => row.role === "administrator"),
			false,
			"solo_doctor with 0 admin rebookings must omit fake administrator row",
		);
	});
});
