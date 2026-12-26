import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
	CrossTenantContextError,
	TenantCtxModeEscalationError,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../db/rls.js";
import { organizations, patients } from "../db/schema.js";
import {
	findInActiveOrganizations,
	forEachActiveOrganization,
	listActiveOrganizationIds,
} from "../db/tenantIterator.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";

const ORG_TAIL = fixtureUuid("tenantIteratorScale6G", 1);
const ORG_OTHER = fixtureUuid("tenantIteratorScale6G", 2);
const TIE_ORGS = [
	fixtureUuid("tenantIteratorScale6G", 10),
	fixtureUuid("tenantIteratorScale6G", 11),
	fixtureUuid("tenantIteratorScale6G", 12),
	fixtureUuid("tenantIteratorScale6G", 13),
	fixtureUuid("tenantIteratorScale6G", 14),
].sort();

const PATIENT_TAIL_ID = fixtureUuid("tenantIteratorScale6G", 101);
const PATIENT_OTHER_ID = fixtureUuid("tenantIteratorScale6G", 102);
const ALL_FIXTURE_ORGS = [ORG_TAIL, ORG_OTHER, ...TIE_ORGS];

describe("tenantIterator keyset pagination & 5000+ scale (6G)", () => {
	let databaseAvailable = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations(ALL_FIXTURE_ORGS);

			await withFixtureTenant(ORG_TAIL, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_TAIL, name: "Scale6G Tail Org" })
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_TAIL_ID,
						organizationId: ORG_TAIL,
						fullName: "Сверхлимитный Пациент ПятьТысяч",
						phone: "+79990005001",
					})
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_OTHER, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_OTHER, name: "Scale6G Other Org" })
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_OTHER_ID,
						organizationId: ORG_OTHER,
						fullName: "Соседний Пациент Изоляции",
						phone: "+79990005002",
					})
					.onConflictDoNothing();
			});

			// Seed 5 organizations with identical sub-millisecond created_at at the
			// beginning of the order so batchSize=2 crosses 3 keyset page boundaries
			// deterministically in milliseconds.
			for (let idx = 0; idx < TIE_ORGS.length; idx++) {
				const orgId = TIE_ORGS[idx];
				if (!orgId) continue;
				await withFixtureTenant(orgId, async (tx) => {
					await tx.execute(sql`
						INSERT INTO organizations (id, name, created_at, updated_at)
						VALUES (
							${orgId}::uuid,
							${`Scale6G Tie Org ${idx}`},
							'1970-01-01T00:00:00.123456Z'::timestamptz,
							'1970-01-01T00:00:00.123456Z'::timestamptz
						)
						ON CONFLICT (id) DO NOTHING
					`);
				});
			}
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		if (databaseAvailable) {
			await purgeFixtureOrganizations(ALL_FIXTURE_ORGS);
		}
	});

	test("listActiveOrganizationIds streams past 5000 without silent truncation and respects explicit limits", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 must be available");

		const allIds = await listActiveOrganizationIds();
		const uniqueIds = new Set(allIds);
		assert.equal(uniqueIds.size, allIds.length, "listActiveOrganizationIds must not return duplicates");
		assert.ok(allIds.includes(ORG_TAIL), "listActiveOrganizationIds must reach newly created tail organization");
		for (const tieId of TIE_ORGS) {
			assert.ok(allIds.includes(tieId), `listActiveOrganizationIds must include tie org ${tieId}`);
		}

		// Verify explicit limits
		assert.deepEqual(await listActiveOrganizationIds(0), []);
		const firstThree = await listActiveOrganizationIds(3);
		assert.equal(firstThree.length, 3);
		assert.deepEqual(firstThree, allIds.slice(0, 3));
	});

	test("forEachActiveOrganization keyset tie-breaker visits identical microsecond timestamps across batch boundaries without skips or duplicates", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 must be available");

		const visited: string[] = [];
		await forEachActiveOrganization(
			async (orgId) => {
				visited.push(orgId);
			},
			{ mode: "read_only", batchSize: 2, limit: 6, concurrency: 1 },
		);

		assert.equal(visited.length, 6);
		assert.equal(new Set(visited).size, 6, "Keyset pagination must never revisit an organization");
		assert.deepEqual(
			visited.slice(0, 5),
			TIE_ORGS,
			"All 5 organizations sharing identical sub-millisecond created_at must be visited in ascending UUID order across 2-row batches",
		);
	});

	test("findInActiveOrganizations reaches tail organizations past 5000 under strict tenant RLS", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 must be available");

		const found = await findInActiveOrganizations(async (orgId, tx) => {
			const [row] = await tx
				.select({ id: patients.id, orgId: patients.organizationId })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, orgId),
						eq(patients.id, PATIENT_TAIL_ID),
					),
				)
				.limit(1);
			return row ? { visitedOrgId: orgId, patientId: row.id, orgId: row.orgId } : null;
		});

		assert.deepEqual(found, {
			visitedOrgId: ORG_TAIL,
			patientId: PATIENT_TAIL_ID,
			orgId: ORG_TAIL,
		});
	});

	test("forEachActiveOrganization enforces tenant GUCs/ALS invariants, blocks cross-tenant/mode escalation, and respects shouldStop & continueOnError", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 must be available");

		// 1. shouldStop stops early
		const limitedVisit: string[] = [];
		await forEachActiveOrganization(
			async (orgId) => {
				limitedVisit.push(orgId);
			},
			{
				mode: "read_only",
				batchSize: 2,
				shouldStop: () => limitedVisit.length >= 3,
			},
		);
		assert.equal(limitedVisit.length, 3);

		// 2. RLS GUCs & ALS invariants inside batch read_only context past 5000
		let sawTailAndCheckedRls = false;
		await forEachActiveOrganization(
			async (orgId, tx) => {
				if (orgId !== ORG_TAIL) return;

				// Verify Postgres transaction-local GUCs are strictly bound to ORG_TAIL with bypass off
				const gucRes = await tx.execute<{ tenant: string | null; bypass: string | null }>(
					sql`SELECT current_setting('app.current_tenant', true) AS tenant, current_setting('app.superuser_bypass', true) AS bypass`,
				);
				assert.equal(gucRes.rows[0]?.tenant, ORG_TAIL);
				assert.equal(gucRes.rows[0]?.bypass, "off");

				// Proxy `db` must route through active tenant tx even under DENTE_STRICT_TENANT_DB_TRAP=1
				const ownPatients = await db
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, ORG_TAIL),
							eq(patients.id, PATIENT_TAIL_ID),
						),
					);
				assert.equal(ownPatients.length, 1);

				// Reentrant same-tenant read succeeds
				const reentrant = await withTenantReadCtx(ORG_TAIL, async (innerTx) =>
					innerTx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_TAIL_ID)),
				);
				assert.equal(reentrant.length, 1);

				// Cross-tenant switch must throw CrossTenantContextError
				await assert.rejects(
					() => withTenantReadCtx(ORG_OTHER, async () => null),
					(err: unknown) => err instanceof CrossTenantContextError,
				);

				// Escalating read_only to read_write must throw TenantCtxModeEscalationError
				await assert.rejects(
					() => withTenantWriteCtx(ORG_TAIL, async () => null),
					(err: unknown) => err instanceof TenantCtxModeEscalationError,
				);

				sawTailAndCheckedRls = true;
			},
			{ mode: "read_only", concurrency: 8, batchSize: 500, shouldStop: () => sawTailAndCheckedRls },
		);
		assert.equal(sawTailAndCheckedRls, true);

		// Always verify FORCE RLS isolation under a tx-local NOSUPERUSER NOBYPASSRLS role (never skipped)
		const rlsVisibility = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_TAIL, selectTables: ["patients"], insertTables: ["patients"] },
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRes.rows[0], { rolsuper: false, rolbypassrls: false });
				const grantRes = await tx.execute<{ can_select: boolean; can_insert: boolean }>(
					sql`SELECT has_table_privilege(current_user, 'public.patients', 'SELECT') AS can_select, has_table_privilege(current_user, 'public.patients', 'INSERT') AS can_insert`,
				);
				assert.deepEqual(grantRes.rows[0], { can_select: true, can_insert: true });
				const visibleOwn = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_TAIL_ID));
				const visibleOther = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_OTHER_ID));
				return { own: visibleOwn.length, other: visibleOther.length };
			},
		);
		assert.deepEqual(rlsVisibility, { own: 1, other: 0 });

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_TAIL,
						selectTables: ["patients"],
						insertTables: ["patients"],
					},
					async (tx) => {
						await tx.insert(patients).values({
							organizationId: ORG_OTHER,
							fullName: "Cross-tenant Tail Probe",
							phone: "+79000005099",
						});
					},
				),
			(err: unknown) => {
				const cause =
					err !== null && typeof err === "object" ? Reflect.get(err, "cause") : undefined;
				const code =
					(err !== null && typeof err === "object" ? Reflect.get(err, "code") : undefined) ??
					(cause !== null && typeof cause === "object" ? Reflect.get(cause, "code") : undefined);
				const msg = `${err instanceof Error ? err.message : ""} ${
					cause instanceof Error ? cause.message : ""
				}`;
				return code === "42501" && /row-level security|политику защиты на уровне строк/i.test(msg);
			},
		);

		// 3. Error handling: continueOnError=false throws; continueOnError=true isolates & continues
		await assert.rejects(
			() =>
				forEachActiveOrganization(
					async () => {
						throw new Error("boom_stop");
					},
					{ mode: "read_only", limit: 2, continueOnError: false },
				),
			/boom_stop/,
		);

		const recordedErrors: string[] = [];
		const okResults = await forEachActiveOrganization(
			async (orgId, tx) => {
				if (recordedErrors.length === 0) {
					// Force an actual PG SQL error (22P02) to verify next org's TX is not poisoned
					await tx.execute(sql`SELECT 'not-a-uuid'::uuid`);
				}
				return orgId;
			},
			{
				mode: "read_only",
				limit: 3,
				continueOnError: true,
				onError: (orgId) => recordedErrors.push(orgId),
			},
		);
		assert.equal(recordedErrors.length, 1);
		assert.equal(okResults.length, 2);
	});
});
