/**
 * batch132Aligner804nAndRlsSyncLog6G.test.ts
 *
 * Real PG18 6G verification for Batch 132:
 * 1. `POST /api/orthodontics/:patientId/aligners/issue-set` uses Order 804n removable-appliance
 *    code `A16.07.047` (NOT fixed-appliance `A16.07.046`) both on Day-1 empty catalog and when
 *    matching live `service_catalog_items` rows.
 * 2. Live catalog row for `A16.07.046` (fixed appliance) MUST NOT be billed when issuing aligners;
 *    live catalog row for `A16.07.047` (removable appliance / aligners) MUST match and bill exact kopecks.
 * 3. `withTxLocalRlsTesterRole` with `grantSyncLog: true` (and `grantSequences: true`) keeps
 *    `rolsuper = false` and `rolbypassrls = false`, enforces `FORCE RLS` cross-tenant `42501`,
 *    and lets `INSERT`/`UPDATE` on replicated tables (`treatment_plans`, `treatment_plan_items_new`)
 *    succeed through the `dente_sync_record_change()` trigger into `sync_change_log`.
 * 4. Negative proof: omitting `grantSyncLog` on a replicated table fails with `42501` at the trigger.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	serviceCatalogItems,
	syncChangeLog,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { registerAlignerRoutes } from "../../routes/orthodontics/alignerRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch132AlignerRls";
const TEST_SECRET = "batch132-aligner-rls-test-secret-key-".padEnd(48, "s");
const ORG_DAY1 = fixtureUuid(NS, 1);
const ORG_PRICED = fixtureUuid(NS, 2);
const ORG_FOREIGN = fixtureUuid(NS, 3);
const DOC_DAY1 = fixtureUuid(NS, 11);
const DOC_PRICED = fixtureUuid(NS, 12);
const DOC_FOREIGN = fixtureUuid(NS, 13);
const PAT_DAY1 = fixtureUuid(NS, 21);
const PAT_PRICED = fixtureUuid(NS, 22);
const VISIT_PRICED = fixtureUuid(NS, 31);
const PLAN_DAY1 = fixtureUuid(NS, 41);
const PLAN_FOREIGN = fixtureUuid(NS, 42);
const PLAN_ITEM_RLS = fixtureUuid(NS, 51);
const SVC_FIXED_046 = fixtureUuid(NS, 61);
const SVC_REMOVABLE_047 = fixtureUuid(NS, 62);
const SESSION_DAY1 = fixtureUuid(NS, 71);
const SESSION_PRICED = fixtureUuid(NS, 72);
const SESSION_FOREIGN = fixtureUuid(NS, 73);

const ALL_ORGS = [ORG_DAY1, ORG_PRICED, ORG_FOREIGN] as const;

async function issueHeaders(
	orgId: string,
	userId: string,
	sessionId: string,
	fullName: string,
): Promise<Record<string, string>> {
	const issued = await issueStaffSession({
		organizationId: orgId,
		sessionId,
		user: {
			id: userId,
			fullName,
			role: "doctor",
			isMedicalWorker: true,
			canSignMedicalRecords: true,
		},
	});
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: issued.staffToken,
	};
}

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

function extractPgCode(err: unknown): string | undefined {
	if (typeof err !== "object" || err === null) return undefined;
	const direct = Reflect.get(err, "code");
	if (typeof direct === "string") return direct;
	const cause = Reflect.get(err, "cause");
	if (typeof cause === "object" && cause !== null) {
		const causeCode = Reflect.get(cause, "code");
		if (typeof causeCode === "string") return causeCode;
	}
	return undefined;
}

describe("Batch132: Aligner A16.07.047 & rlsTesterRole grantSyncLog/grantSequences (PG18 6G)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};
	let dbReady = true;
	let app: FastifyInstance;
	let day1Headers: Record<string, string>;
	let pricedHeaders: Record<string, string>;
	let foreignHeaders: Record<string, string>;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		try {
			await purgeFixtureOrganizations([...ALL_ORGS]);
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbReady = false;
			return;
		}

		await withFixtureTenant(ORG_DAY1, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_DAY1, name: "Batch132 Day1 Clinic" });
			await tx.insert(users).values({
				id: DOC_DAY1,
				organizationId: ORG_DAY1,
				fullName: "Ортодонт День1",
				role: "doctor",
				currentSessionId: SESSION_DAY1,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_DAY1,
				organizationId: ORG_DAY1,
				fullName: "Пациент Элайнеры День1",
				phone: "+79990001321",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_DAY1,
				organizationId: ORG_DAY1,
				patientId: PAT_DAY1,
				doctorId: DOC_DAY1,
				name: "План RLS тест",
				status: "Draft",
				totalPriceKopecks: 0n,
			});
		});

		await withFixtureTenant(ORG_PRICED, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PRICED, name: "Batch132 Priced Clinic" });
			await tx.insert(users).values({
				id: DOC_PRICED,
				organizationId: ORG_PRICED,
				fullName: "Ортодонт Прайс",
				role: "doctor",
				currentSessionId: SESSION_PRICED,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_PRICED,
				organizationId: ORG_PRICED,
				fullName: "Пациент Элайнеры Прайс",
				phone: "+79990001322",
			});
			await tx.insert(visits).values({
				id: VISIT_PRICED,
				organizationId: ORG_PRICED,
				patientId: PAT_PRICED,
				doctorId: DOC_PRICED,
				startedAt: new Date("2026-12-30T10:00:00.000Z"),
			});
			// Seed BOTH A16.07.046 (fixed appliance, wrong price 999900) and A16.07.047 (removable aligners, 420000)
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_FIXED_046,
					organizationId: ORG_PRICED,
					code: "A16.07.046",
					order804nCode: "A16.07.046",
					title: "Несъёмный аппарат (не элайнеры)",
					priceKopecks: 999900n,
					basePriceKopecks: 999900n,
					isActive: true,
					category: "orthodontics",
				},
				{
					id: SVC_REMOVABLE_047,
					organizationId: ORG_PRICED,
					code: "A16.07.047",
					order804nCode: "A16.07.047",
					title: "Съёмный аппарат (элайнеры)",
					priceKopecks: 420000n,
					basePriceKopecks: 420000n,
					isActive: true,
					category: "orthodontics",
				},
			]);
		});

		await withFixtureTenant(ORG_FOREIGN, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_FOREIGN, name: "Batch132 Foreign Clinic" });
			await tx.insert(users).values({
				id: DOC_FOREIGN,
				organizationId: ORG_FOREIGN,
				fullName: "Врач Чужая Клиника",
				role: "doctor",
				currentSessionId: SESSION_FOREIGN,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: fixtureUuid(NS, 23),
				organizationId: ORG_FOREIGN,
				fullName: "Чужой пациент RLS",
				phone: "+79990001323",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_FOREIGN,
				organizationId: ORG_FOREIGN,
				patientId: fixtureUuid(NS, 23),
				name: "Чужой план (не должен читаться под RLS)",
				status: "Draft",
				totalPriceKopecks: 0n,
			});
		});

		day1Headers = await issueHeaders(ORG_DAY1, DOC_DAY1, SESSION_DAY1, "Ортодонт День1");
		pricedHeaders = await issueHeaders(ORG_PRICED, DOC_PRICED, SESSION_PRICED, "Ортодонт Прайс");
		foreignHeaders = await issueHeaders(ORG_FOREIGN, DOC_FOREIGN, SESSION_FOREIGN, "Врач Чужая Клиника");

		app = await createIdempotentTenantTestApp();
		registerAlignerRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOC_DAY1, ORG_DAY1);
		invalidateStaffSessionCache(DOC_PRICED, ORG_PRICED);
		invalidateStaffSessionCache(DOC_FOREIGN, ORG_FOREIGN);
		if (app) await app.close();
		if (dbReady) await purgeFixtureOrganizations([...ALL_ORGS]);
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	it("1. aligners/issue-set resolves A16.07.047 (NOT A16.07.046) on Day-1 empty catalog and bills A16.07.047 row from live catalog", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const day1Res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_DAY1}/aligners/issue-set`,
			headers: { ...day1Headers, "idempotency-key": generateUuidV7() },
			payload: { alignerCount: 2, wearDaysPerAligner: 14, totalAligners: 20 },
		});
		assert.equal(day1Res.statusCode, 200, day1Res.body);
		const day1Json = day1Res.json();
		assert.equal(day1Json.billing.serviceCode, "A16.07.047");
		assert.notEqual(day1Json.billing.serviceCode, "A16.07.046");
		assert.equal(day1Json.billing.serviceAdded, false);
		assert.equal(day1Json.billing.priceKopecks, null);
		assert.equal(day1Json.billing.requiresManualPricing, true);

		const pricedRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_PRICED}/aligners/issue-set`,
			headers: { ...pricedHeaders, "idempotency-key": generateUuidV7() },
			payload: { alignerCount: 2, wearDaysPerAligner: 14, totalAligners: 20, visitId: VISIT_PRICED },
		});
		assert.equal(pricedRes.statusCode, 200, pricedRes.body);
		const pricedJson = pricedRes.json();
		assert.equal(pricedJson.billing.serviceCode, "A16.07.047");
		assert.equal(pricedJson.billing.serviceAdded, true);
		assert.equal(pricedJson.billing.priceKopecks, 420000);
		assert.equal(pricedJson.billing.priceRub, 4200);
		assert.notEqual(pricedJson.billing.priceKopecks, 999900, "Must never match fixed-appliance A16.07.046");
	});

	it("2. withTxLocalRlsTesterRole({ grantSyncLog: true }) keeps NOSUPERUSER NOBYPASSRLS, runs sync triggers on INSERT/UPDATE, and blocks foreign tenant", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_DAY1,
				selectTables: ["treatment_plans", "treatment_plan_items_new"],
				insertTables: ["treatment_plan_items_new"],
				updateTables: ["treatment_plans"],
				grantSyncLog: true,
			},
			async (tx) => {
				const roleCheck = await tx.execute(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				const row = roleCheck.rows[0];
				assert.equal(typeof row === "object" && row !== null ? Reflect.get(row, "rolsuper") : undefined, false);
				assert.equal(typeof row === "object" && row !== null ? Reflect.get(row, "rolbypassrls") : undefined, false);

				await tx.insert(treatmentPlanItemsNew).values({
					id: PLAN_ITEM_RLS,
					organizationId: ORG_DAY1,
					planId: PLAN_DAY1,
					priceId: "A16.07.047",
					name: "Сет элайнеров (RLS тест)",
					quantity: 1,
					price: "0.00",
					discount: "0.00",
					priceKopecks: 0n,
					discountKopecks: 0n,
				});

				await tx
					.update(treatmentPlans)
					.set({ totalPriceKopecks: 0n, status: "Approved" })
					.where(and(eq(treatmentPlans.id, PLAN_DAY1), eq(treatmentPlans.organizationId, ORG_DAY1)));

				const logged = await tx
					.select({
						entityKind: syncChangeLog.entityKind,
						entityId: syncChangeLog.entityId,
						op: syncChangeLog.op,
					})
					.from(syncChangeLog)
					.where(
						and(
							eq(syncChangeLog.organizationId, ORG_DAY1),
							eq(syncChangeLog.entityKind, "treatment_plan"),
							eq(syncChangeLog.entityId, PLAN_DAY1),
						),
					);
				assert.ok(logged.length >= 1, "trg_treatment_plans_sync_change must record sync_change_log row");
				assert.equal(logged[0]?.op, "upsert");

				// Cross-tenant SELECT on ORG_FOREIGN plan MUST return 0 rows (proves app.superuser_bypass = 'off' & USING RLS)
				const foreignPlans = await tx
					.select({ id: treatmentPlans.id })
					.from(treatmentPlans)
					.where(eq(treatmentPlans.id, PLAN_FOREIGN));
				assert.equal(foreignPlans.length, 0, "FORCE RLS USING must hide foreign organization treatment_plans");

				// Cross-tenant INSERT into ORG_FOREIGN must still be blocked by FORCE RLS WITH CHECK (42501)
				await tx.execute(sql`SAVEPOINT b132_cross_tenant`);
				let crossTenantCode: string | undefined;
				try {
					await tx.insert(treatmentPlanItemsNew).values({
						id: fixtureUuid(NS, 59),
						organizationId: ORG_FOREIGN,
						planId: PLAN_DAY1,
						priceId: "A16.07.047",
						name: "Чужой арендатор",
						quantity: 1,
						price: "0.00",
						discount: "0.00",
						priceKopecks: 0n,
						discountKopecks: 0n,
					});
				} catch (err) {
					crossTenantCode = extractPgCode(err);
					await tx.execute(sql`ROLLBACK TO SAVEPOINT b132_cross_tenant`);
				}
				assert.equal(crossTenantCode, "42501", "FORCE RLS WITH CHECK must reject foreign organizationId");
			},
		);

			// Missing app.current_tenant MUST fail FORCE RLS WITH CHECK (42501), proving test isn't passing vacuously
			let missingTenantCode: string | undefined;
			try {
				await withTxLocalRlsTesterRole(
					{
						tenantId: "",
						selectTables: ["treatment_plans", "treatment_plan_items_new"],
						insertTables: ["treatment_plan_items_new"],
						grantSyncLog: true,
					},
					async (tx) => {
						await tx.insert(treatmentPlanItemsNew).values({
							id: fixtureUuid(NS, 58),
							organizationId: ORG_DAY1,
							planId: PLAN_DAY1,
							priceId: "A16.07.047",
							name: "Без app.current_tenant",
							quantity: 1,
							price: "0.00",
							discount: "0.00",
							priceKopecks: 0n,
							discountKopecks: 0n,
						});
					},
				);
			} catch (err) {
				missingTenantCode = extractPgCode(err);
			}
			assert.equal(missingTenantCode, "42501", "Empty app.current_tenant must be rejected by FORCE RLS WITH CHECK");

			// Negative proof: grantSequences: true WITHOUT grantSyncLog MUST fail with 42501 at trg_treatment_plans_sync_change
		let missingSyncLogCode: string | undefined;
		try {
			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_DAY1,
					selectTables: ["treatment_plans"],
					updateTables: ["treatment_plans"],
					grantSequences: true,
				},
				async (tx) => {
					await tx
						.update(treatmentPlans)
						.set({ status: "Approved" })
						.where(and(eq(treatmentPlans.id, PLAN_DAY1), eq(treatmentPlans.organizationId, ORG_DAY1)));
				},
			);
		} catch (err) {
			missingSyncLogCode = extractPgCode(err);
		}
		assert.equal(missingSyncLogCode, "42501", "Omitting grantSyncLog must fail with 42501 on sync_change_log trigger");
	});

	it("3. unauth and cross-tenant spoofed x-organization-id are blocked on aligners endpoints", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const spoofHeaders = {
			"x-organization-id": ORG_PRICED,
			organizationid: ORG_PRICED,
		};

		const unauthGet = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PAT_PRICED}/progress`,
			headers: spoofHeaders,
		});
		assert.equal(unauthGet.statusCode, 401, unauthGet.body);

		const unauthPost = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_PRICED}/aligners/issue-set`,
			headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
			payload: { alignerCount: 1, wearDaysPerAligner: 14, totalAligners: 10 },
		});
		assert.equal(unauthPost.statusCode, 401, unauthPost.body);

		const foreignGet = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PAT_PRICED}/progress`,
			headers: { ...foreignHeaders, ...spoofHeaders },
		});
		assert.equal(foreignGet.statusCode, 404, foreignGet.body);
		assert.equal(foreignGet.body.includes("Пациент Элайнеры Прайс"), false);
		assert.equal(foreignGet.body.includes(ORG_PRICED), false);

		const foreignPost = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_PRICED}/aligners/issue-set`,
			headers: {
				...foreignHeaders,
				...spoofHeaders,
				"idempotency-key": generateUuidV7(),
			},
			payload: { alignerCount: 1, wearDaysPerAligner: 14, totalAligners: 10 },
		});
		assert.equal(foreignPost.statusCode, 404, foreignPost.body);
		assert.equal(foreignPost.body.includes("420000"), false);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_FOREIGN, selectTables: ["patients", "service_catalog_items"] },
			async (tx) => {
				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PAT_PRICED));
				assert.equal(leakedPatients.length, 0);

				const leakedServices = await tx
					.select({ id: serviceCatalogItems.id })
					.from(serviceCatalogItems)
					.where(eq(serviceCatalogItems.id, SVC_REMOVABLE_047));
				assert.equal(leakedServices.length, 0);
			},
		);
	});
});
