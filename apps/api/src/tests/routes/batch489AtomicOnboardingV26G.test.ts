/**
 * batch489AtomicOnboardingV26G.test.ts
 *
 * Batch489 6G PG18 + FORCE RLS verification for Audit31-RO onboarding-v2-schedule-split-brain
 * and ws-auth-and-onboarding-idempotency:
 * 1. Double POST /api/onboarding/v2/complete with the same Idempotency-Key replays cached 200 OK,
 *    creates strictly 1 audit_events row ('onboarding.v2.completed'), and does not rewrite
 *    organizations.workspace_feature_flags a second time.
 * 2. Missing Idempotency-Key under idempotencyPlugin returns 400 IdempotencyKeyRequired.
 * 3. schedule is persisted atomically inside the SAME PG18 transaction as onboardingCompleted: true,
 *    and round-trips through GET /api/onboarding/status.
 * 4. Fault-injection trigger on organizations.clinic_schedule rolls back onboardingCompleted,
 *    clinics, chairs, services, audit_events, and does not commit a poisoned idempotency key.
 * 5. Invalid schedule payloads (workdayEnd <= workdayStart, duplicate workingDays, >7 days, bad HH:MM)
 *    fail with 400 ValidationError before mutating PG18 or consuming Idempotency-Key.
 * 6. RBAC blocks doctor (403) and FORCE RLS isolates foreign tenant rows.
 *
 * NOTE: Tests 3-5 depend on rebuilt packages/shared/dist/settings/onboardingContracts.js
 * (`npm run build -w @dental/shared` run by L1 in Quiet Window).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	chairs,
	clinics,
	idempotencyKeys,
	organizations,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = "batch489AtomicOnboardingV26G";
const ORG_IDEM = fixtureUuid(NS, 1);
const ORG_SCHED = fixtureUuid(NS, 2);
const ORG_ROLLBACK = fixtureUuid(NS, 3);
const ORG_OTHER = fixtureUuid(NS, 4);
const OWNER_IDEM = fixtureUuid(NS, 11);
const DOCTOR_IDEM = fixtureUuid(NS, 12);
const OWNER_SCHED = fixtureUuid(NS, 13);
const OWNER_ROLLBACK = fixtureUuid(NS, 14);
const TRIGGER_FN = "batch489_fail_schedule_update";
const TRIGGER_NAME = "trg_batch489_fail_schedule_update";

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function authHeaders(
	clinicToken: string,
	staffToken: string,
	idempotencyKey?: string,
): Record<string, string> {
	return {
		"content-type": "application/json",
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

async function seedOrgAndOwner(
	orgId: string,
	ownerId: string,
	orgName: string,
	extraUsers: Array<{ id: string; fullName: string; role: "doctor" }> = [],
): Promise<{ clinicToken: string; ownerToken: string; doctorToken?: string }> {
	await withFixtureTenant(orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({
				id: orgId,
				name: orgName,
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: { keepFlag: "yes" },
			})
			.onConflictDoUpdate({
				target: organizations.id,
				set: {
					name: orgName,
					clinicMode: "solo_doctor",
					workspaceFeatureFlags: { keepFlag: "yes" },
					clinicSchedule: null,
				},
			});
		await tx
			.insert(users)
			.values([
				{
					id: ownerId,
					organizationId: orgId,
					fullName: `Владелец ${orgName}`,
					role: "owner",
					isActive: true,
				},
				...extraUsers.map((u) => ({
					id: u.id,
					organizationId: orgId,
					fullName: u.fullName,
					role: u.role,
					isActive: true,
				})),
			])
			.onConflictDoNothing();
	});

	const clinicToken = signToken({ organizationId: orgId }, authTokenSecret(), 3600);
	const ownerToken = (
		await issueStaffSession({
			organizationId: orgId,
			user: { id: ownerId, fullName: `Владелец ${orgName}`, role: "owner" },
		})
	).staffToken;
	let doctorToken: string | undefined;
	if (extraUsers[0]) {
		doctorToken = (
			await issueStaffSession({
				organizationId: orgId,
				user: { id: extraUsers[0].id, fullName: extraUsers[0].fullName, role: "doctor" },
			})
		).staffToken;
	}
	return { clinicToken, ownerToken, ...(doctorToken ? { doctorToken } : {}) };
}

describe("Batch489: Atomic POST /api/onboarding/v2/complete (schedule + Idempotency-Key + rollback)", { concurrency: 1 }, () => {
	const allOrgs = [ORG_IDEM, ORG_SCHED, ORG_ROLLBACK, ORG_OTHER];
	let app: FastifyInstance;
	let idemTokens: { clinicToken: string; ownerToken: string; doctorToken?: string };
	let schedTokens: { clinicToken: string; ownerToken: string };
	let rollbackTokens: { clinicToken: string; ownerToken: string };

	before(async () => {
		process.env.DENTE_STATE_PERSISTENCE = "database";
		await pool.query(`DROP TRIGGER IF EXISTS ${TRIGGER_NAME} ON organizations;`);
		await pool.query(`DROP FUNCTION IF EXISTS ${TRIGGER_FN}();`);
		await purgeFixtureOrganizations(allOrgs);

		idemTokens = await seedOrgAndOwner(ORG_IDEM, OWNER_IDEM, "B489 Idem", [
			{ id: DOCTOR_IDEM, fullName: "Врач B489", role: "doctor" },
		]);
		schedTokens = await seedOrgAndOwner(ORG_SCHED, OWNER_SCHED, "B489 Sched");
		rollbackTokens = await seedOrgAndOwner(ORG_ROLLBACK, OWNER_ROLLBACK, "B489 Rollback");
		await withFixtureTenant(ORG_OTHER, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_OTHER, name: "B489 Foreign Org", clinicMode: "solo_doctor" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "B489 Foreign Org", clinicMode: "solo_doctor" },
				});
		});

		app = await createIdempotentTenantTestApp();
		await registerOnboardingRoutes(app);
		await app.ready();
	});

	after(async () => {
		await pool.query(`DROP TRIGGER IF EXISTS ${TRIGGER_NAME} ON organizations;`);
		await pool.query(`DROP FUNCTION IF EXISTS ${TRIGGER_FN}();`);
		invalidateStaffSessionCache(OWNER_IDEM, ORG_IDEM);
		invalidateStaffSessionCache(DOCTOR_IDEM, ORG_IDEM);
		invalidateStaffSessionCache(OWNER_SCHED, ORG_SCHED);
		invalidateStaffSessionCache(OWNER_ROLLBACK, ORG_ROLLBACK);
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations(allOrgs);
	});

	test("1. Missing Idempotency-Key returns 400 and doctor role returns 403", async () => {
		const missingKeyRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: authHeaders(idemTokens.clinicToken, idemTokens.ownerToken),
			payload: { profile: { name: "Без ключа" }, mode: "solo_doctor", chairs: [{ name: "Кабинет 1" }] },
		});
		assert.equal(missingKeyRes.statusCode, 400, missingKeyRes.body);
		assert.equal(missingKeyRes.json().error, "IdempotencyKeyRequired");

		const doctorRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: authHeaders(idemTokens.clinicToken, idemTokens.doctorToken ?? "", generateUuidV7()),
			payload: { profile: { name: "Попытка врача" }, mode: "solo_doctor", chairs: [{ name: "Кабинет 1" }] },
		});
		assert.equal(doctorRes.statusCode, 403, doctorRes.body);
	});

	test("2. Double POST with same Idempotency-Key creates strictly 1 audit_events row and preserves workspace_feature_flags updatedAt", async () => {
		const idemKey = generateUuidV7();
		const payload = {
			profile: { name: "Клиника Идемпотентная B489", timezone: "Europe/Samara" },
			mode: "solo_doctor",
			chairs: [{ name: "Кабинет 1" }],
			selectedServices: [
				{
					code: "B489-001",
					title: "Осмотр B489",
					category: "consultation",
					specialty: "universal",
					basePriceKopecks: 120_000,
					durationMinutes: 20,
				},
			],
		};

		const beforeAudits = await withTenantReadCtx(ORG_IDEM, (tx) =>
			tx
				.select({ id: auditEvents.id, action: auditEvents.action })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_IDEM), eq(auditEvents.action, "onboarding.v2.completed"))),
		);

		const firstRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: authHeaders(idemTokens.clinicToken, idemTokens.ownerToken, idemKey),
			payload,
		});
		assert.equal(firstRes.statusCode, 200, firstRes.body);

		const auditsAfterFirst = await withTenantReadCtx(ORG_IDEM, (tx) =>
			tx
				.select({ id: auditEvents.id, action: auditEvents.action })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_IDEM), eq(auditEvents.action, "onboarding.v2.completed"))),
		);
		assert.equal(
			auditsAfterFirst.length - beforeAudits.length,
			1,
			`First POST must insert strictly +1 onboarding.v2.completed audit row (before=${beforeAudits.length}, after=${auditsAfterFirst.length})`,
		);

		const [orgAfterFirst] = await withTenantReadCtx(ORG_IDEM, (tx) =>
			tx
				.select({
					updatedAt: organizations.updatedAt,
					flags: organizations.workspaceFeatureFlags,
				})
				.from(organizations)
				.where(eq(organizations.id, ORG_IDEM)),
		);
		assert.ok(orgAfterFirst && isPlainRecord(orgAfterFirst.flags));
		assert.equal(orgAfterFirst.flags.onboardingCompleted, true);
		assert.equal(orgAfterFirst.flags.keepFlag, "yes");

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: authHeaders(idemTokens.clinicToken, idemTokens.ownerToken, idemKey),
			payload,
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		assert.deepEqual(replayRes.json(), firstRes.json());

		const [orgAfterReplay] = await withTenantReadCtx(ORG_IDEM, (tx) =>
			tx
				.select({ updatedAt: organizations.updatedAt })
				.from(organizations)
				.where(eq(organizations.id, ORG_IDEM)),
		);
		assert.equal(
			orgAfterReplay?.updatedAt.getTime(),
			orgAfterFirst.updatedAt.getTime(),
			"Idempotent replay must not rewrite organizations.workspaceFeatureFlags a second time",
		);

		const auditsAfterReplay = await withTenantReadCtx(ORG_IDEM, (tx) =>
			tx
				.select({ id: auditEvents.id, action: auditEvents.action })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_IDEM), eq(auditEvents.action, "onboarding.v2.completed"))),
		);
		assert.equal(
			auditsAfterReplay.length - beforeAudits.length,
			1,
			`Replay POST must NOT insert a second onboarding.v2.completed audit row (before=${beforeAudits.length}, afterFirst=${auditsAfterFirst.length}, afterReplay=${auditsAfterReplay.length})`,
		);
		assert.deepEqual(
			auditsAfterReplay.map((row) => row.id).sort(),
			auditsAfterFirst.map((row) => row.id).sort(),
		);
	});

	test("3. schedule persists atomically in the same TX as onboardingCompleted and round-trips through GET /api/onboarding/status", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: authHeaders(schedTokens.clinicToken, schedTokens.ownerToken, generateUuidV7()),
			payload: {
				profile: { name: "Клиника График B489", timezone: "Asia/Yekaterinburg" },
				mode: "small_clinic",
				chairs: [{ name: "Кресло 1" }, { name: "Кресло 2" }],
				schedule: {
					workdayStart: "08:30",
					workdayEnd: "21:00",
					workingDays: [1, 2, 3, 4, 5, 6],
					defaultVisitMinutes: 45,
				},
			},
		});
		assert.equal(res.statusCode, 200, res.body);

		const statusRes = await app.inject({
			method: "GET",
			url: "/api/onboarding/status",
			headers: authHeaders(schedTokens.clinicToken, schedTokens.ownerToken),
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		const statusBody = statusRes.json() as {
			completed: boolean;
			defaultVisitMinutes: number;
			schedule: {
				workdayStart: string;
				workdayEnd: string;
				workingDays: number[];
				appointmentBufferMinutes: number;
			} | null;
		};
		assert.equal(statusBody.completed, true);
		assert.equal(statusBody.defaultVisitMinutes, 45);
		assert.deepEqual(statusBody.schedule, {
			workdayStart: "08:30",
			workdayEnd: "21:00",
			workingDays: [1, 2, 3, 4, 5, 6],
			appointmentBufferMinutes: 5,
		});

		const rlsCrossOrgs = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_SCHED, selectTables: ["organizations"] },
			(tx) => tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_OTHER)),
		);
		assert.equal(rlsCrossOrgs.length, 0);
	});

	test("4. Failure while persisting schedule rolls back onboardingCompleted, clinics, chairs, services, audit_events & idempotency_keys", async () => {
		await pool.query(`
			CREATE OR REPLACE FUNCTION ${TRIGGER_FN}() RETURNS trigger AS $$
			BEGIN
				IF NEW.id = '${ORG_ROLLBACK}'::uuid AND NEW.clinic_schedule IS NOT NULL THEN
					RAISE EXCEPTION 'batch489_injected_schedule_failure';
				END IF;
				RETURN NEW;
			END;
			$$ LANGUAGE plpgsql;
			CREATE TRIGGER ${TRIGGER_NAME}
				BEFORE UPDATE OF clinic_schedule ON organizations
				FOR EACH ROW EXECUTE FUNCTION ${TRIGGER_FN}();
		`);

		const idemKey = generateUuidV7();
		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/onboarding/v2/complete",
				headers: authHeaders(rollbackTokens.clinicToken, rollbackTokens.ownerToken, idemKey),
				payload: {
					profile: { name: "Клиника Откат B489" },
					mode: "solo_doctor",
					chairs: [{ name: "Кабинет Отката" }],
					schedule: {
						workdayStart: "09:00",
						workdayEnd: "19:00",
						workingDays: [1, 2, 3, 4, 5],
						defaultVisitMinutes: 30,
					},
					selectedServices: [
						{
							code: "B489-RB-1",
							title: "Услуга Откат",
							category: "consultation",
							specialty: "universal",
							basePriceKopecks: 100_000,
							durationMinutes: 30,
						},
					],
				},
			});
			assert.equal(res.statusCode, 500, `Expected 500 on injected schedule failure, got ${res.statusCode}: ${res.body}`);
		} finally {
			await pool.query(`DROP TRIGGER IF EXISTS ${TRIGGER_NAME} ON organizations;`);
			await pool.query(`DROP FUNCTION IF EXISTS ${TRIGGER_FN}();`);
		}

		await withTenantReadCtx(ORG_ROLLBACK, async (tx) => {
			const [org] = await tx
				.select({
					name: organizations.name,
					flags: organizations.workspaceFeatureFlags,
					clinicSchedule: organizations.clinicSchedule,
				})
				.from(organizations)
				.where(eq(organizations.id, ORG_ROLLBACK));
			assert.equal(org?.name, "B489 Rollback", "organizations.name must roll back");
			assert.equal(
				isPlainRecord(org?.flags) ? org.flags.onboardingCompleted : undefined,
				undefined,
				"onboardingCompleted must roll back when schedule persistence fails",
			);
			assert.equal(org?.clinicSchedule, null);

			const clinicRows = await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_ROLLBACK));
			const chairRows = await tx.select({ id: chairs.id }).from(chairs).where(eq(chairs.organizationId, ORG_ROLLBACK));
			const svcRows = await tx.select({ id: serviceCatalogItems.id }).from(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ROLLBACK));
			const auditRows = await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ROLLBACK));
			const idemRows = await tx
				.select({ key: idempotencyKeys.key })
				.from(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, ORG_ROLLBACK), eq(idempotencyKeys.key, idemKey)));

			assert.equal(clinicRows.length, 0);
			assert.equal(chairRows.length, 0);
			assert.equal(svcRows.length, 0);
			assert.equal(auditRows.length, 0);
			assert.equal(idemRows.length, 0);
		});
	});

	test("5. Invalid schedule payloads return 400 ValidationError before writing DB or consuming Idempotency-Key", async () => {
		const invalidSchedules = [
			{ workdayStart: "19:00", workdayEnd: "09:00", workingDays: [1, 2, 3, 4, 5], defaultVisitMinutes: 30 },
			{ workdayStart: "09:00", workdayEnd: "09:00", workingDays: [1, 2], defaultVisitMinutes: 30 },
			{ workdayStart: "09:00", workdayEnd: "18:00", workingDays: [1, 1, 2], defaultVisitMinutes: 30 },
			{ workdayStart: "09:00", workdayEnd: "18:00", workingDays: [0, 1, 2, 3, 4, 5, 6, 1], defaultVisitMinutes: 30 },
			{ workdayStart: "25:00", workdayEnd: "18:00", workingDays: [1], defaultVisitMinutes: 30 },
		];

		for (const badSchedule of invalidSchedules) {
			const idemKey = generateUuidV7();
			const res = await app.inject({
				method: "POST",
				url: "/api/onboarding/v2/complete",
				headers: authHeaders(schedTokens.clinicToken, schedTokens.ownerToken, idemKey),
				payload: {
					profile: { name: "Невалидный график" },
					mode: "solo_doctor",
					chairs: [{ name: "Кабинет 1" }],
					schedule: badSchedule,
				},
			});
			assert.equal(res.statusCode, 400, `Expected 400 for ${JSON.stringify(badSchedule)}, got ${res.statusCode}: ${res.body}`);
			assert.equal(res.json().error, "ValidationError");
			assert.equal(
				res.body.includes("unrecognized_keys"),
				false,
				`Schedule rejected as unrecognized key — rebuild packages/shared/dist first: ${res.body}`,
			);

			const idemRows = await withTenantReadCtx(ORG_SCHED, (tx) =>
				tx
					.select({ key: idempotencyKeys.key })
					.from(idempotencyKeys)
					.where(and(eq(idempotencyKeys.clinicId, ORG_SCHED), eq(idempotencyKeys.key, idemKey))),
			);
			assert.equal(idemRows.length, 0, "400 ValidationError must not consume Idempotency-Key");
		}
	});
});
