import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { clinics, doctorCommissions, organizations, users } from "../db/schema.js";
import { listDoctorCommissionRatesInDb } from "../db/settings/staffQueries.js";
import { shouldStartLanDiscoveryService } from "../lib/backgroundTaskGovernor.js";
import { registerAuthRoutes } from "../routes/auth.js";
import { registerStaffMutationRoutes } from "../routes/staff/staffMutationRoutes.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID().slice(0, 8);
const NS = `wave08YRegTzLanComm6G-${RUN_NONCE}`;
const COMMISSION_ORG_ID = fixtureUuid(NS, 1);
const OWNER_ID = fixtureUuid(NS, 2);
const DOCTOR_ID = fixtureUuid(NS, 3);

const registerResponseSchema = z.object({
	ok: z.literal(true),
	organizationId: z.string().uuid(),
});

describe("08Y: register timezone autodetect, LAN discovery predicate, and zero 25% commission hardcode (PG18)", () => {
	const createdDynamicOrgIds: string[] = [];
	let app: FastifyInstance;
	let ownerToken = "";

	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([COMMISSION_ORG_ID]);

		app = createTenantTestApp();
		registerAuthRoutes(app);
		await registerStaffMutationRoutes(app);
		await app.ready();

		await withTenantWriteCtx(COMMISSION_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: COMMISSION_ORG_ID,
				name: "Клиника Тест 08Y",
				loginId: `org08y-${COMMISSION_ORG_ID.slice(0, 8)}`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
			});
			await tx.insert(clinics).values({
				organizationId: COMMISSION_ORG_ID,
				name: "Основной филиал",
				timezone: "Europe/Moscow",
			});
			const [ownerRow] = await tx
				.insert(users)
				.values({
					id: OWNER_ID,
					organizationId: COMMISSION_ORG_ID,
					fullName: "Владелец Тестов",
					role: "owner",
					email: `owner-${COMMISSION_ORG_ID.slice(0, 8)}@test.local`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				})
				.returning();
			assert.ok(ownerRow);
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: COMMISSION_ORG_ID,
				fullName: "Доктор Без Ставки",
				role: "doctor",
				email: `doc-${DOCTOR_ID.slice(0, 8)}@test.local`,
				passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
				isActive: true,
			});
			const issued = await issueStaffSession({
				organizationId: COMMISSION_ORG_ID,
				user: ownerRow,
				ttlSeconds: 3600,
				tx,
			});
			ownerToken = issued.staffToken;
		});
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([COMMISSION_ORG_ID]);
		for (const dynOrgId of createdDynamicOrgIds) {
			await withTenantWriteCtx(dynOrgId, async (tx) => {
				await tx.execute(sql`DELETE FROM staff_sessions WHERE organization_id = ${dynOrgId}::uuid`);
				await tx.execute(sql`DELETE FROM cash_boxes WHERE organization_id = ${dynOrgId}::uuid`);
				await tx.execute(sql`DELETE FROM chairs WHERE organization_id = ${dynOrgId}::uuid`);
				await tx.execute(sql`DELETE FROM clinics WHERE organization_id = ${dynOrgId}::uuid`);
				const auditCheck = await tx.execute<{ cnt: number }>(
					sql`SELECT count(*)::int AS cnt FROM audit_events WHERE organization_id = ${dynOrgId}::uuid`,
				);
				if ((auditCheck.rows[0]?.cnt ?? 0) === 0) {
					await tx.execute(sql`DELETE FROM users WHERE organization_id = ${dynOrgId}::uuid`);
					await tx.execute(sql`DELETE FROM organizations WHERE id = ${dynOrgId}::uuid`);
				}
			});
		}
	});

	it("shouldStartLanDiscoveryService covers all 5 role/deployment combinations", () => {
		assert.equal(
			shouldStartLanDiscoveryService({ processRole: "api", deploymentMode: "cloud_saas" }),
			false,
		);
		assert.equal(
			shouldStartLanDiscoveryService({ processRole: "worker", deploymentMode: "on_prem" }),
			false,
		);
		assert.equal(
			shouldStartLanDiscoveryService({ processRole: "all", deploymentMode: "lan" }),
			true,
		);
		assert.equal(
			shouldStartLanDiscoveryService({
				processRole: "all",
				deploymentMode: "lan",
				disableLanDiscovery: "1",
			}),
			false,
		);
		assert.equal(
			shouldStartLanDiscoveryService({
				processRole: "all",
				deploymentMode: "lan",
				disableLanDiscovery: "true",
			}),
			false,
		);
		assert.equal(
			shouldStartLanDiscoveryService({ processRole: "api", deploymentMode: "on_prem" }),
			true,
		);
	});

	it("POST /api/auth/register persists explicit IANA timezone, defaults to Europe/Moscow when omitted, and rejects invalid TZ", async () => {
		const suffix = crypto.randomUUID().slice(0, 8);

		for (const badTz of ["MSK+9", "Mars/Olympus", "+05:00", ""]) {
			const invalidRes = await app.inject({
				method: "POST",
				url: "/api/auth/register",
				payload: {
					clinicName: "Невалидный Пояс",
					ownerName: "Владелец",
					email: `tz-bad-${suffix}-${badTz.length}@test.local`,
					password: "StrongPassword123!",
					timezone: badTz,
				},
			});
			assert.equal(invalidRes.statusCode, 400, `badTz=${JSON.stringify(badTz)} -> ${invalidRes.body}`);
		}

		const explicitRes = await app.inject({
			method: "POST",
			url: "/api/auth/register",
			payload: {
				clinicName: "Владивосток Дент",
				ownerName: "Владелец ДВ",
				email: `tz-vvo-${suffix}@test.local`,
				password: "StrongPassword123!",
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(explicitRes.statusCode, 201, explicitRes.body);
		const explicitBody = registerResponseSchema.parse(explicitRes.json());
		createdDynamicOrgIds.push(explicitBody.organizationId);

		const [explicitClinic] = await withTenantReadCtx(explicitBody.organizationId, (tx) =>
			tx
				.select({ timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, explicitBody.organizationId))
				.limit(1),
		);
		assert.equal(explicitClinic?.timezone, "Asia/Vladivostok");

		const defaultRes = await app.inject({
			method: "POST",
			url: "/api/auth/register",
			payload: {
				clinicName: "Москва Дент Дефолт",
				ownerName: "Владелец МСК",
				email: `tz-default-${suffix}@test.local`,
				password: "StrongPassword123!",
			},
		});
		assert.equal(defaultRes.statusCode, 201, defaultRes.body);
		const defaultBody = registerResponseSchema.parse(defaultRes.json());
		createdDynamicOrgIds.push(defaultBody.organizationId);

		const [defaultClinic] = await withTenantReadCtx(defaultBody.organizationId, (tx) =>
			tx
				.select({ timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, defaultBody.organizationId))
				.limit(1),
		);
		assert.equal(defaultClinic?.timezone, "Europe/Moscow");
	});

	it("PUT /api/staff/:id/profile without commissionPct does NOT fabricate 25% rate and listDoctorCommissionRatesInDb returns exact 0.00", async () => {
		const res = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_ID}/profile`,
			headers: {
				Authorization: `Bearer ${ownerToken}`,
				"x-dente-staff-token": ownerToken,
			},
			payload: {
				materialCostDeductionPct: 10,
			},
		});
		assert.equal(res.statusCode, 200, res.body);

		const [commRow] = await withTenantReadCtx(COMMISSION_ORG_ID, (tx) =>
			tx
				.select({
					commissionPct: doctorCommissions.commissionPct,
					commissionPercent: doctorCommissions.commissionPercent,
					materialCostDeductionPct: doctorCommissions.materialCostDeductionPct,
				})
				.from(doctorCommissions)
				.where(
					and(
						eq(doctorCommissions.organizationId, COMMISSION_ORG_ID),
						eq(doctorCommissions.userId, DOCTOR_ID),
					),
				)
				.limit(1),
		);
		assert.ok(commRow);
		assert.equal(Number(commRow.commissionPct), 0);
		assert.equal(Number(commRow.commissionPercent), 0);
		assert.equal(Number(commRow.materialCostDeductionPct), 10);

		const listed = await listDoctorCommissionRatesInDb(COMMISSION_ORG_ID);
		const docRate = listed.find((r) => r.userId === DOCTOR_ID);
		assert.ok(docRate);
		assert.equal(Number(docRate.commissionPct), 0);
		assert.equal(Number(docRate.materialCostDeductionPct), 10);
		assert.equal(res.json().commissionPct, 0);
		assert.ok(pool.totalCount >= 0);
	});
});
