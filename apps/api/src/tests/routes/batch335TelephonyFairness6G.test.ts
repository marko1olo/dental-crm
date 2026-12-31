/**
 * batch335TelephonyFairness6G.test.ts
 *
 * Verifies cross-tenant fairness, deterministic tie-breaking, non-stale filtering,
 * SKIP LOCKED behavior, and FORCE RLS isolation for `cleanupStaleRingingCalls`
 * in `apps/api/src/routes/telephony/telephonyCallLifecycleHandler.ts`.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { communicationEvents, organizations } from "../../db/schema.js";
import {
	cleanupStaleRingingCalls,
	findStaleRingingCallCandidateOrgs,
} from "../../routes/telephony/telephonyCallLifecycleHandler.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch335TelephonyFairness6G";
// UUID ordering intentionally conflicts with age ordering so alphabetical/distinct ordering fails.
const ORG_OLDEST = fixtureUuid(NS, 1);
const ORG_TIE_LOW = fixtureUuid(NS, 2);
const ORG_TIE_HIGH = fixtureUuid(NS, 3);
const ORG_NEWER = fixtureUuid(NS, 4);
const ORG_NON_STALE = fixtureUuid(NS, 5);
const ORG_OTHER_ISOLATED = fixtureUuid(NS, 6);

const ALL_ORGS = [
	ORG_OLDEST,
	ORG_TIE_LOW,
	ORG_TIE_HIGH,
	ORG_NEWER,
	ORG_NON_STALE,
	ORG_OTHER_ISOLATED,
];

const CALL_OLDEST = fixtureUuid(NS, 101);
const CALL_TIE_LOW = fixtureUuid(NS, 102);
const CALL_TIE_HIGH = fixtureUuid(NS, 103);
const CALL_NEWER = fixtureUuid(NS, 104);
const CALL_NON_STALE_FRESH = fixtureUuid(NS, 105);
const CALL_NON_STALE_COMPLETED = fixtureUuid(NS, 106);
const CALL_NON_STALE_DURATION = fixtureUuid(NS, 107);
const CALL_ISOLATED = fixtureUuid(NS, 108);

// Far-past anchor (year 2002) guarantees our rows precede any stale 2025/2026 rows in shared PG18.
const FAR_OLDEST_AT = new Date("2002-01-10T10:00:00.000Z");
const FAR_TIE_AT = new Date("2002-01-11T10:00:00.000Z");
const FAR_NEWER_AT = new Date("2002-01-12T10:00:00.000Z");

describe("Batch335: cleanupStaleRingingCalls cross-tenant fairness & FORCE RLS (PG18)", () => {
	let dbReady = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations(ALL_ORGS);
			for (const [idx, orgId] of ALL_ORGS.entries()) {
				await withFixtureTenant(orgId, async (tx) => {
					await tx.insert(organizations).values({
						id: orgId,
						name: `B335 Telephony Fairness Org ${idx + 1}`,
					});
				});
			}

			await withTenantWriteCtx(ORG_NEWER, async (tx) => {
				await tx.insert(communicationEvents).values({
					id: CALL_NEWER,
					organizationId: ORG_NEWER,
					providerCallId: `${NS}-newer`,
					providerName: "telephony",
					callerPhone: "+79003350004",
					channel: "phone",
					direction: "inbound",
					status: "queued",
					message: "Newer stale call",
					createdAt: FAR_NEWER_AT,
				});
			});
			await withTenantWriteCtx(ORG_TIE_HIGH, async (tx) => {
				await tx.insert(communicationEvents).values({
					id: CALL_TIE_HIGH,
					organizationId: ORG_TIE_HIGH,
					providerCallId: `${NS}-tie-high`,
					providerName: "telephony",
					callerPhone: "+79003350003",
					channel: "phone",
					direction: "inbound",
					status: "queued",
					message: "Tie high stale call",
					createdAt: FAR_TIE_AT,
				});
			});
			await withTenantWriteCtx(ORG_TIE_LOW, async (tx) => {
				await tx.insert(communicationEvents).values({
					id: CALL_TIE_LOW,
					organizationId: ORG_TIE_LOW,
					providerCallId: `${NS}-tie-low`,
					providerName: "telephony",
					callerPhone: "+79003350002",
					channel: "phone",
					direction: "inbound",
					status: "queued",
					message: "Tie low stale call",
					createdAt: FAR_TIE_AT,
				});
			});
			await withTenantWriteCtx(ORG_OLDEST, async (tx) => {
				await tx.insert(communicationEvents).values({
					id: CALL_OLDEST,
					organizationId: ORG_OLDEST,
					providerCallId: `${NS}-oldest`,
					providerName: "telephony",
					callerPhone: "+79003350001",
					channel: "phone",
					direction: "inbound",
					status: "queued",
					message: "Oldest stale call",
					createdAt: FAR_OLDEST_AT,
				});
			});
			await withTenantWriteCtx(ORG_NON_STALE, async (tx) => {
				await tx.insert(communicationEvents).values([
					{
						id: CALL_NON_STALE_FRESH,
						organizationId: ORG_NON_STALE,
						providerCallId: `${NS}-fresh`,
						providerName: "telephony",
						callerPhone: "+79003350005",
						channel: "phone",
						direction: "inbound",
						status: "queued",
						message: "Fresh ringing call",
						createdAt: new Date(),
					},
					{
						id: CALL_NON_STALE_COMPLETED,
						organizationId: ORG_NON_STALE,
						providerCallId: `${NS}-completed`,
						providerName: "telephony",
						callerPhone: "+79003350006",
						channel: "phone",
						direction: "inbound",
						status: "delivered",
						message: "Delivered old call",
						createdAt: FAR_OLDEST_AT,
					},
					{
						id: CALL_NON_STALE_DURATION,
						organizationId: ORG_NON_STALE,
						providerCallId: `${NS}-duration`,
						providerName: "telephony",
						callerPhone: "+79003350007",
						channel: "phone",
						direction: "inbound",
						status: "queued",
						durationSeconds: 42,
						message: "Queued call with duration",
						createdAt: FAR_OLDEST_AT,
					},
				]);
			});
			await withTenantWriteCtx(ORG_OTHER_ISOLATED, async (tx) => {
				await tx.insert(communicationEvents).values({
					id: CALL_ISOLATED,
					organizationId: ORG_OTHER_ISOLATED,
					providerCallId: `${NS}-isolated`,
					providerName: "telephony",
					callerPhone: "+79003350008",
					channel: "phone",
					direction: "inbound",
					status: "queued",
					message: "Scoped isolation call",
					createdAt: FAR_NEWER_AT,
				});
			});
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbReady = false;
		}
	});

	after(async () => {
		if (dbReady) {
			await purgeFixtureOrganizations(ALL_ORGS);
		}
	});

	test("1. candidate query orders by MIN(created_at) ASC, organization_id ASC (not DESC or arbitrary DISTINCT)", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const cutoff = new Date(Date.now() - 300 * 1000);
		const orderedOrgs = await findStaleRingingCallCandidateOrgs({
			cutoff,
			limit: 10,
			organizationIds: [ORG_OLDEST, ORG_TIE_LOW, ORG_TIE_HIGH, ORG_NEWER, ORG_NON_STALE],
		});
		const expectedTieOrder = [ORG_TIE_LOW, ORG_TIE_HIGH].sort();
		assert.deepEqual(
			orderedOrgs,
			[ORG_OLDEST, expectedTieOrder[0], expectedTieOrder[1], ORG_NEWER],
		);

		// Tight limit must keep oldest org and never drop it in favor of newer orgs
		const topTwo = await findStaleRingingCallCandidateOrgs({
			cutoff,
			limit: 2,
			organizationIds: [ORG_OLDEST, ORG_TIE_LOW, ORG_TIE_HIGH, ORG_NEWER],
		});
		assert.deepEqual(topTwo, [ORG_OLDEST, expectedTieOrder[0]]);
	});

	test("2. scoped cleanup respects FORCE RLS and never modifies other tenants", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const scopedRes = await cleanupStaleRingingCalls(ORG_OTHER_ISOLATED, 300);
		assert.equal(scopedRes.cleanedCount, 1);

		const [isolatedRow, oldestRow] = await Promise.all([
			withTenantReadCtx(ORG_OTHER_ISOLATED, (tx) =>
				tx
					.select({ status: communicationEvents.status, message: communicationEvents.message })
					.from(communicationEvents)
					.where(eq(communicationEvents.id, CALL_ISOLATED)),
			),
			withTenantReadCtx(ORG_OLDEST, (tx) =>
				tx
					.select({ status: communicationEvents.status })
					.from(communicationEvents)
					.where(eq(communicationEvents.id, CALL_OLDEST)),
			),
		]);
		assert.equal(isolatedRow[0]?.status, "failed");
		assert.ok(isolatedRow[0]?.message.includes("таймаут звонка"));
		assert.equal(oldestRow[0]?.status, "queued");
	});

	test("3. cross-tenant sweep runs oldest-first with SKIP LOCKED and preserves non-stale rows", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const lockClient = await pool.connect();
		try {
			await lockClient.query("BEGIN");
			await lockClient.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_TIE_HIGH]);
			await lockClient.query(
				"SELECT id FROM communication_events WHERE organization_id = $1 AND id = $2 FOR UPDATE",
				[ORG_TIE_HIGH, CALL_TIE_HIGH],
			);

			const sweepRes = await cleanupStaleRingingCalls(undefined, 300);
			assert.ok(sweepRes.cleanedCount >= 3);

			const [oldestRow, tieLowRow, tieHighRow, newerRow, nonStaleRows] = await Promise.all([
				withTenantReadCtx(ORG_OLDEST, (tx) =>
					tx
						.select({ status: communicationEvents.status })
						.from(communicationEvents)
						.where(eq(communicationEvents.id, CALL_OLDEST)),
				),
				withTenantReadCtx(ORG_TIE_LOW, (tx) =>
					tx
						.select({ status: communicationEvents.status })
						.from(communicationEvents)
						.where(eq(communicationEvents.id, CALL_TIE_LOW)),
				),
				withTenantReadCtx(ORG_TIE_HIGH, (tx) =>
					tx
						.select({ status: communicationEvents.status })
						.from(communicationEvents)
						.where(eq(communicationEvents.id, CALL_TIE_HIGH)),
				),
				withTenantReadCtx(ORG_NEWER, (tx) =>
					tx
						.select({ status: communicationEvents.status })
						.from(communicationEvents)
						.where(eq(communicationEvents.id, CALL_NEWER)),
				),
				withTenantReadCtx(ORG_NON_STALE, (tx) =>
					tx
						.select({ id: communicationEvents.id, status: communicationEvents.status })
						.from(communicationEvents),
				),
			]);
			assert.equal(oldestRow[0]?.status, "failed");
			assert.equal(tieLowRow[0]?.status, "failed");
			assert.equal(tieHighRow[0]?.status, "queued");
			assert.equal(newerRow[0]?.status, "failed");

			const nonStaleMap = new Map(nonStaleRows.map((r) => [r.id, r.status]));
			assert.equal(nonStaleMap.get(CALL_NON_STALE_FRESH), "queued");
			assert.equal(nonStaleMap.get(CALL_NON_STALE_COMPLETED), "delivered");
			assert.equal(nonStaleMap.get(CALL_NON_STALE_DURATION), "queued");

			await lockClient.query("ROLLBACK");
		} finally {
			lockClient.release();
		}

		// Final sweep clears previously locked CALL_TIE_HIGH
		const finalRes = await cleanupStaleRingingCalls(ORG_TIE_HIGH, 300);
		assert.equal(finalRes.cleanedCount, 1);
	});
});
