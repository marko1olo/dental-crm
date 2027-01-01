/**
 * batch532WatchdogSagaCounts6G.test.ts — Real PG18 test for ReadinessSnapshot active blocker counters.
 *
 * Verifies under DENTE_STRICT_TENANT_DB_TRAP=1 and FORCE RLS:
 * - Baseline counts are exact non-negative integers via `withCrossTenantInfra`.
 * - `activeFiscalSagasCount` counts ONLY `KKT_DISPATCHING` and `KKT_UNKNOWN_TIMEOUT` (NOT `FISCAL_CONFIRMED` / `DEAD_LETTER`).
 * - `activeKktPrintsCount` counts ONLY `fiscal_receipt_queue.status = 'printing'` (NOT `printed` / `pending_print`).
 * - `activeOfflineLeasesCount` counts ONLY `branch_offline_leases.status = 'active' AND expires_at > NOW()` (NOT expired / settled).
 * - `/api/health/ready` returns 200 OK with all three fields intact.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify from "fastify";
import {
	branchOfflineLeases,
	clinics,
	fiscalReceiptQueue,
	fiscalSagaJobs,
	organizations,
} from "../../db/schema.js";
import { registerHealthRoutes } from "../../routes/health.js";
import { ServerHealthWatchdog } from "../../services/system/ServerHealthWatchdog.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch532WatchdogSagaCounts6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const SAGA_DISPATCHING = fixtureUuid(NS, 10);
const SAGA_TIMEOUT = fixtureUuid(NS, 11);
const SAGA_CONFIRMED = fixtureUuid(NS, 12);
const SAGA_DEAD_LETTER = fixtureUuid(NS, 13);
const RECEIPT_PRINTING = fixtureUuid(NS, 20);
const RECEIPT_PRINTED = fixtureUuid(NS, 21);
const RECEIPT_PENDING = fixtureUuid(NS, 22);
const LEASE_ACTIVE = fixtureUuid(NS, 30);
const LEASE_EXPIRED_TIME = fixtureUuid(NS, 31);
const LEASE_SETTLED = fixtureUuid(NS, 32);

describe("Batch532 — Watchdog readiness active fiscal sagas / KKT prints / offline leases (PG18 FORCE RLS)", () => {
	let baselineSagas = 0;
	let baselinePrints = 0;
	let baselineLeases = 0;

	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Batch532 Watchdog Clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Main Branch",
			});
		});

		const base = await ServerHealthWatchdog.collectReadinessSnapshot();
		assert.equal(base.ok, true);
		assert.equal(base.dbReady, true);
		assert.equal(base.rlsGuardActive, true);
		assert.equal(typeof base.activeFiscalSagasCount, "number");
		assert.equal(typeof base.activeKktPrintsCount, "number");
		assert.equal(typeof base.activeOfflineLeasesCount, "number");
		baselineSagas = base.activeFiscalSagasCount ?? 0;
		baselinePrints = base.activeKktPrintsCount ?? 0;
		baselineLeases = base.activeOfflineLeasesCount ?? 0;
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("counts active KKT_DISPATCHING/KKT_UNKNOWN_TIMEOUT sagas, printing receipts, and unexpired active offline leases", async () => {
		const now = Date.now();
		const future = new Date(now + 2 * 3600_000);
		const pastIssued = new Date(now - 3 * 3600_000);
		const pastExpired = new Date(now - 3600_000);
		const fakeSig = Buffer.from("b532-sig").toString("base64");
		const fakeHash = crypto.createHash("sha256").update("b532").digest("hex");

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(fiscalSagaJobs).values([
				{
					id: SAGA_DISPATCHING,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: "b532-saga-disp",
					state: "KKT_DISPATCHING",
				},
				{
					id: SAGA_TIMEOUT,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: "b532-saga-timeout",
					state: "KKT_UNKNOWN_TIMEOUT",
				},
				{
					id: SAGA_CONFIRMED,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: "b532-saga-confirmed",
					state: "FISCAL_CONFIRMED",
				},
				{
					id: SAGA_DEAD_LETTER,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					idempotencyKey: "b532-saga-dlq",
					state: "DEAD_LETTER",
				},
			]);

			await tx.insert(fiscalReceiptQueue).values([
				{
					id: RECEIPT_PRINTING,
					organizationId: ORG_ID,
					receiptType: "sell",
					status: "printing",
					payloadJson: {},
				},
				{
					id: RECEIPT_PRINTED,
					organizationId: ORG_ID,
					receiptType: "sell",
					status: "printed",
					payloadJson: {},
				},
				{
					id: RECEIPT_PENDING,
					organizationId: ORG_ID,
					receiptType: "sell",
					status: "pending_print",
					payloadJson: {},
				},
			]);

			await tx.insert(branchOfflineLeases).values([
				{
					id: LEASE_ACTIVE,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					deviceId: "b532-dev-active",
					legalInn: "7701234567",
					status: "active",
					issuedAt: new Date(now),
					expiresAt: future,
					ed25519KeyId: "k1",
					ed25519SignatureB64: fakeSig,
					payloadSha256: fakeHash,
				},
				{
					id: LEASE_EXPIRED_TIME,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					deviceId: "b532-dev-expired",
					legalInn: "7701234567",
					status: "active",
					issuedAt: pastIssued,
					expiresAt: pastExpired,
					ed25519KeyId: "k1",
					ed25519SignatureB64: fakeSig,
					payloadSha256: fakeHash,
				},
				{
					id: LEASE_SETTLED,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					deviceId: "b532-dev-settled",
					legalInn: "7701234567",
					status: "settled",
					issuedAt: new Date(now),
					expiresAt: future,
					ed25519KeyId: "k1",
					ed25519SignatureB64: fakeSig,
					payloadSha256: fakeHash,
				},
			]);
		});

		const snap = await ServerHealthWatchdog.collectReadinessSnapshot();
		assert.equal(snap.ok, true);
		assert.equal(
			(snap.activeFiscalSagasCount ?? -1) - baselineSagas,
			2,
			"Expected exactly +2 active fiscal sagas (KKT_DISPATCHING + KKT_UNKNOWN_TIMEOUT)",
		);
		assert.equal(
			(snap.activeKktPrintsCount ?? -1) - baselinePrints,
			1,
			"Expected exactly +1 active KKT print (status = 'printing')",
		);
		assert.equal(
			(snap.activeOfflineLeasesCount ?? -1) - baselineLeases,
			1,
			"Expected exactly +1 active unexpired offline lease",
		);

		const app = Fastify({ logger: false });
		try {
			await registerHealthRoutes(app);
			const res = await app.inject({ method: "GET", url: "/api/health/ready" });
			assert.equal(res.statusCode, 200, res.body);
			const body = JSON.parse(res.body) as Record<string, unknown>;
			assert.equal(body.ok, true);
			assert.equal(body.activeFiscalSagasCount, snap.activeFiscalSagasCount);
			assert.equal(body.activeKktPrintsCount, snap.activeKktPrintsCount);
			assert.equal(body.activeOfflineLeasesCount, snap.activeOfflineLeasesCount);
		} finally {
			await app.close();
		}

		await purgeFixtureOrganizations([ORG_ID]);
		const afterCleanup = await ServerHealthWatchdog.collectReadinessSnapshot();
		assert.equal(afterCleanup.activeFiscalSagasCount, baselineSagas);
		assert.equal(afterCleanup.activeKktPrintsCount, baselinePrints);
		assert.equal(afterCleanup.activeOfflineLeasesCount, baselineLeases);
	});
});
