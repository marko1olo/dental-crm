import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
	db,
	PG_POOL_SESSION_OPTIONS,
	pool,
	requireDatabaseUrl,
} from "../../db/client.js";
import { runMigrations } from "../../db/migrate.js";
import {
	idempotencyKeys,
	organizations,
	patients,
	syncIdempotencyRecords,
} from "../../db/schema.js";
import { defineTenantMutation } from "../../core/routeFactories.js";
import {
	clearInMemoryIdempotencyCache,
	purgeExpiredIdempotencyKeysBatch,
} from "../../plugins/idempotencyPlugin.js";
import {
	getInMemoryIdempotencyCacheSize,
	MAX_IN_MEMORY_CACHE_SIZE,
	setInMemoryIdempotencyRecord,
} from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { createDenteApiApp } from "../../serverModules/index.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const FIXTURE_ORG = fixtureUuid(import.meta.url, 0);

function clinicAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
	return {
		"x-dente-clinic-token": signToken(
			{ organizationId: FIXTURE_ORG, role: "admin" },
			authTokenSecret(),
			3600,
		),
		...extra,
	};
}

describe("Wave B1: PG18 Session Timeouts, Migrate Advisory Lock, 2 MiB bodyLimit & Single-TX Idempotency", () => {
	let dbAvailable = false;

	before(async () => {
		clearInMemoryIdempotencyCache();
		try {
			await pool.query("SELECT 1");
			dbAvailable = true;

			await purgeFixtureOrganizations([FIXTURE_ORG]);
			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: FIXTURE_ORG,
						name: "Wave B1 Test Clinic",
					})
					.onConflictDoNothing();
			});
		} catch (err: unknown) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		clearInMemoryIdempotencyCache();
		await closeAllTenantTestApps();
		if (dbAvailable) {
			try {
				await withFixtureTenant(FIXTURE_ORG, async (tx) => {
					await tx
						.delete(idempotencyKeys)
						.where(eq(idempotencyKeys.clinicId, FIXTURE_ORG));
				});
				await purgeFixtureOrganizations([FIXTURE_ORG]);
			} catch (err: unknown) {
				process.stderr.write(
					`[waveB1FoundationAndIdempotency.test] cleanup error: ${String(err)}\n`,
				);
			}
		}
	});

	test("PG18 pool enforces statement_timeout, lock_timeout (5000ms) and idle_in_transaction_session_timeout (25000ms) via startup options", async (t) => {
		assert.match(PG_POOL_SESSION_OPTIONS, /statement_timeout=/);
		assert.match(PG_POOL_SESSION_OPTIONS, /lock_timeout=5000/);
		assert.match(
			PG_POOL_SESSION_OPTIONS,
			/idle_in_transaction_session_timeout=25000/,
		);

		if (!dbAvailable) return t.skip("Database is unavailable");

		const res = await pool.query<{
			statement_timeout: string;
			lock_timeout: string;
			idle_tx_timeout: string;
		}>(`
			SELECT
				current_setting('statement_timeout') AS statement_timeout,
				current_setting('lock_timeout') AS lock_timeout,
				current_setting('idle_in_transaction_session_timeout') AS idle_tx_timeout
		`);
		const row = res.rows[0];
		assert.ok(row);
		assert.notEqual(row.statement_timeout, "0");
		assert.equal(row.lock_timeout, "5s");
		assert.equal(row.idle_tx_timeout, "25s");
	});

	test("runMigrations() serializes concurrent calls safely via PostgreSQL advisory lock", async (t) => {
		if (!dbAvailable) return t.skip("Database is unavailable");

		const [first, second] = await Promise.all([
			runMigrations({ connectionString: requireDatabaseUrl() }),
			runMigrations({ connectionString: requireDatabaseUrl() }),
		]);
		assert.equal(first.applied, 0);
		assert.equal(second.applied, 0);
	});

	test("defineTenantMutation executes strictly in ONE PG transaction, writes only idempotency_keys, and replays without double execution", async (t) => {
		if (!dbAvailable) return t.skip("Database is unavailable");

		clearInMemoryIdempotencyCache();
		const app = await createIdempotentTenantTestApp();
		let businessExecutions = 0;

		defineTenantMutation(app, {
			method: "POST",
			path: "/api/test/b1/patients",
			permission: "patients.write",
			bodySchema: z.object({
				fullName: z.string().min(1),
			}),
			handler: async ({ tx, organizationId, body }) => {
				businessExecutions++;
				const [created] = await tx
					.insert(patients)
					.values({
						organizationId,
						fullName: body.fullName,
					})
					.returning({ id: patients.id, fullName: patients.fullName });
				return { created, executionNumber: businessExecutions };
			},
		});
		await app.ready();

		const idemKey = generateUuidV7();
		let rollbackCount = 0;
		const txBatches: string[][] = [];
		const activeBatchByClient = new WeakMap<object, string[] | null>();
		const originalQueryByClient = new WeakMap<object, (...qArgs: unknown[]) => unknown>();
		const patchedClients: object[] = [];

		const origConnect = pool.connect.bind(pool);
		Reflect.set(pool, "connect", async (...args: unknown[]) => {
			const client = await Reflect.apply(origConnect, pool, args);
			if (
				client &&
				typeof client === "object" &&
				"query" in client &&
				typeof Reflect.get(client, "query") === "function" &&
				!originalQueryByClient.has(client)
			) {
				const origClientQuery = Reflect.get(client, "query") as (
					...qArgs: unknown[]
				) => unknown;
				originalQueryByClient.set(client, origClientQuery);
				patchedClients.push(client);
				Reflect.set(client, "query", (...qArgs: unknown[]) => {
					const first = qArgs[0];
					const sqlText =
						typeof first === "string"
							? first
							: typeof first === "object" && first !== null && "text" in first
								? String(Reflect.get(first, "text"))
								: "";
					if (/^\s*BEGIN\b/i.test(sqlText)) {
						const batch = [sqlText];
						activeBatchByClient.set(client, batch);
						txBatches.push(batch);
					} else {
						const currentBatch = activeBatchByClient.get(client);
						currentBatch?.push(sqlText);
						if (/^\s*COMMIT\b/i.test(sqlText)) {
							activeBatchByClient.set(client, null);
						} else if (/^\s*ROLLBACK\b/i.test(sqlText)) {
							rollbackCount++;
							activeBatchByClient.set(client, null);
						}
					}
					return Reflect.apply(origClientQuery, client, qArgs);
				});
			}
			return client;
		});

		try {
			const res1 = await app.inject({
				method: "POST",
				url: "/api/test/b1/patients",
				headers: clinicAuthHeaders({
					"idempotency-key": idemKey,
				}),
				payload: { fullName: "Single Tx Patient" },
			});
			assert.equal(res1.statusCode, 200);
			const idempotencyOrWriteBatches = txBatches.filter((batch) =>
				batch.some((s) =>
					/idempotency_keys|INSERT\s+INTO\s+"?patients"?/i.test(s),
				),
			);
			assert.equal(
				idempotencyOrWriteBatches.length,
				1,
				`Expected idempotency_keys lock + patient insert + completed update inside STRICTLY 1 PG TX, saw ${idempotencyOrWriteBatches.length}`,
			);
			const singleTx = idempotencyOrWriteBatches[0];
			assert.ok(singleTx);
			assert.ok(
				singleTx.some((s) => /INSERT\s+INTO\s+"?idempotency_keys"?/i.test(s)),
				"Single TX must insert in_flight row into idempotency_keys",
			);
			assert.ok(
				singleTx.some((s) => /INSERT\s+INTO\s+"?patients"?/i.test(s)),
				"Single TX must execute domain mutation in the same transaction",
			);
			assert.ok(
				singleTx.some((s) => /UPDATE\s+"?idempotency_keys"?/i.test(s)),
				"Single TX must update idempotency_keys to completed before COMMIT",
			);
			assert.ok(
				singleTx.some((s) => /^\s*COMMIT\b/i.test(s)),
				"Single TX must commit atomically",
			);
			assert.equal(rollbackCount, 0);
			assert.equal(businessExecutions, 1);

			// Replay with cleared RAM cache to exercise DB single-TX replay path too
			clearInMemoryIdempotencyCache();
			const res2 = await app.inject({
				method: "POST",
				url: "/api/test/b1/patients",
				headers: clinicAuthHeaders({
					"idempotency-key": idemKey,
				}),
				payload: { fullName: "Single Tx Patient" },
			});
			assert.equal(res2.statusCode, 200);
			assert.equal(res2.headers["x-idempotency-status"], "replayed");
			assert.equal(businessExecutions, 1, "Handler must NOT re-execute on DB replay");

			// Payload collision -> 409
			clearInMemoryIdempotencyCache();
			const resConflict = await app.inject({
				method: "POST",
				url: "/api/test/b1/patients",
				headers: clinicAuthHeaders({
					"idempotency-key": idemKey,
				}),
				payload: { fullName: "Tampered Payload Patient" },
			});
			assert.equal(resConflict.statusCode, 409);

			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				const [idemRow] = await tx
					.select()
					.from(idempotencyKeys)
					.where(
						and(
							eq(idempotencyKeys.clinicId, FIXTURE_ORG),
							eq(idempotencyKeys.key, idemKey),
						),
					);
				assert.ok(idemRow);
				assert.equal(idemRow.status, "completed");

				const [bogusSyncRow] = await tx
					.select()
					.from(syncIdempotencyRecords)
					.where(
						and(
							eq(syncIdempotencyRecords.organizationId, FIXTURE_ORG),
							eq(syncIdempotencyRecords.idempotencyKey, idemKey),
						),
					);
				assert.equal(
					bogusSyncRow,
					undefined,
					"idempotency engine must NOT dual-write to sync_idempotency_records",
				);
			});
		} finally {
			for (const client of patchedClients) {
				const origQuery = originalQueryByClient.get(client);
				if (origQuery) {
					Reflect.set(client, "query", origQuery);
				}
			}
			Reflect.set(pool, "connect", origConnect);
			await app.close();
		}
	});

	test("defineTenantMutation atomically rolls back idempotency_keys on handler error so retry succeeds cleanly", async (t) => {
		if (!dbAvailable) return t.skip("Database is unavailable");

		clearInMemoryIdempotencyCache();
		const app = await createIdempotentTenantTestApp();
		let attempt = 0;

		defineTenantMutation(app, {
			method: "POST",
			path: "/api/test/b1/atomic-rollback",
			permission: "patients.write",
			bodySchema: z.object({
				fullName: z.string().min(1),
			}),
			handler: async ({ tx, organizationId, body }) => {
				attempt++;
				const [created] = await tx
					.insert(patients)
					.values({
						organizationId,
						fullName: body.fullName,
					})
					.returning({ id: patients.id });
				if (attempt === 1) {
					throw new Error("Simulated domain crash mid-transaction");
				}
				return { ok: true, id: created?.id ?? null };
			},
		});
		await app.ready();

		const rollbackKey = generateUuidV7();
		try {
			const resFail = await app.inject({
				method: "POST",
				url: "/api/test/b1/atomic-rollback",
				headers: clinicAuthHeaders({
					"idempotency-key": rollbackKey,
				}),
				payload: { fullName: "Rollback Patient Should Not Exist" },
			});
			assert.equal(resFail.statusCode, 500);

			// Verify BOTH business write and idempotency_keys row rolled back atomically
			await withFixtureTenant(FIXTURE_ORG, async (tx) => {
				const [idemAfterFail] = await tx
					.select()
					.from(idempotencyKeys)
					.where(
						and(
							eq(idempotencyKeys.clinicId, FIXTURE_ORG),
							eq(idempotencyKeys.key, rollbackKey),
						),
					);
				assert.equal(
					idemAfterFail,
					undefined,
					"idempotency_keys row must roll back atomically on transaction failure",
				);

				const [patientAfterFail] = await tx
					.select()
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, FIXTURE_ORG),
							eq(patients.fullName, "Rollback Patient Should Not Exist"),
						),
					);
				assert.equal(patientAfterFail, undefined);
			});

			// Immediate retry with same Idempotency-Key must succeed without 409 lock
			const resRetry = await app.inject({
				method: "POST",
				url: "/api/test/b1/atomic-rollback",
				headers: clinicAuthHeaders({
					"idempotency-key": rollbackKey,
				}),
				payload: { fullName: "Rollback Patient Retried" },
			});
			assert.equal(resRetry.statusCode, 200);
			assert.equal(resRetry.json().ok, true);
			assert.equal(attempt, 2);
		} finally {
			await app.close();
		}
	});

	test("concurrent Promise.all with same Idempotency-Key allows strictly one execution without duplicate writes", async (t) => {
		if (!dbAvailable) return t.skip("Database is unavailable");

		clearInMemoryIdempotencyCache();
		const app = await createIdempotentTenantTestApp();
		let executionCount = 0;

		defineTenantMutation(app, {
			method: "POST",
			path: "/api/test/b1/concurrent",
			permission: "patients.write",
			bodySchema: z.object({ fullName: z.string().min(1) }),
			handler: async ({ tx, organizationId, body }) => {
				executionCount++;
				await new Promise((resolve) => setTimeout(resolve, 60));
				const [created] = await tx
					.insert(patients)
					.values({
						organizationId,
						fullName: body.fullName,
					})
					.returning({ id: patients.id });
				return { id: created?.id ?? null };
			},
		});
		await app.ready();

		const sharedKey = generateUuidV7();
		try {
			const [r1, r2] = await Promise.all([
				app.inject({
					method: "POST",
					url: "/api/test/b1/concurrent",
					headers: clinicAuthHeaders({ "idempotency-key": sharedKey }),
					payload: { fullName: "Concurrent Patient" },
				}),
				app.inject({
					method: "POST",
					url: "/api/test/b1/concurrent",
					headers: clinicAuthHeaders({ "idempotency-key": sharedKey }),
					payload: { fullName: "Concurrent Patient" },
				}),
			]);

			const statuses = [r1.statusCode, r2.statusCode].sort();
			assert.deepEqual(statuses, [200, 409]);
			assert.equal(executionCount, 1);
		} finally {
			await app.close();
		}
	});

	test("BoundedTtlMap bounds in-memory cache and purgeExpiredIdempotencyKeysBatch deletes in bounded batches <= batchSize", async (t) => {
		clearInMemoryIdempotencyCache();
		for (let i = 0; i < 20; i++) {
			setInMemoryIdempotencyRecord(`scope:${i}`, {
				idempotencyKey: generateUuidV7(),
				payloadHash: "abc",
				responseStatus: 200,
				responseJson: { ok: true },
				action: "completed",
				createdAt: Date.now(),
			});
		}
		assert.ok(getInMemoryIdempotencyCacheSize() <= MAX_IN_MEMORY_CACHE_SIZE);
		assert.equal(getInMemoryIdempotencyCacheSize(), 20);

		if (!dbAvailable) return t.skip("Database is unavailable");

		const staleTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
		const freshTime = new Date();
		const staleKeys = Array.from({ length: 5 }, () => generateUuidV7());
		const freshKeys = Array.from({ length: 2 }, () => generateUuidV7());

		await withFixtureTenant(FIXTURE_ORG, async (tx) => {
			await tx.insert(idempotencyKeys).values([
				...staleKeys.map((key) => ({
					clinicId: FIXTURE_ORG,
					key,
					status: "completed" as const,
					payloadHash: "h",
					responseCode: 200,
					responseBody: { ok: true },
					createdAt: staleTime,
					lockedAt: staleTime,
				})),
				...freshKeys.map((key) => ({
					clinicId: FIXTURE_ORG,
					key,
					status: "completed" as const,
					payloadHash: "h",
					responseCode: 200,
					responseBody: { ok: true },
					createdAt: freshTime,
					lockedAt: freshTime,
				})),
			]);
		});

		const deletedBatch1 = await purgeExpiredIdempotencyKeysBatch({
			organizationId: FIXTURE_ORG,
			ttlMs: 24 * 60 * 60 * 1000,
			batchSize: 3,
		});
		assert.equal(deletedBatch1, 3);

		const deletedBatch2 = await purgeExpiredIdempotencyKeysBatch({
			organizationId: FIXTURE_ORG,
			ttlMs: 24 * 60 * 60 * 1000,
			batchSize: 3,
		});
		assert.equal(deletedBatch2, 2);

		await withFixtureTenant(FIXTURE_ORG, async (tx) => {
			const remaining = await tx
				.select({ key: idempotencyKeys.key })
				.from(idempotencyKeys)
				.where(eq(idempotencyKeys.clinicId, FIXTURE_ORG));
			for (const fk of freshKeys) {
				assert.ok(
					remaining.some((r) => r.key === fk),
					"Fresh idempotency key must survive TTL batch purge",
				);
			}
			for (const sk of staleKeys) {
				assert.equal(
					remaining.some((r) => r.key === sk),
					false,
					"Expired idempotency key must be deleted by TTL batch purge",
				);
			}
		});
	});

	test("createDenteApiApp enforces 2 MiB global bodyLimit while preserving larger route-level bodyLimit overrides", async () => {
		const app = await createDenteApiApp({ startDaemonScheduler: false });
		await app.ready();

		try {
			const oversizedPayload = {
				padding: "x".repeat(2_300_000),
			};

			// Standard route falls under global 2 MiB limit -> 413
			const blockedRes = await app.inject({
				method: "POST",
				url: "/api/patients",
				headers: clinicAuthHeaders({
					"content-type": "application/json",
				}),
				payload: oversizedPayload,
			});
			assert.equal(
				blockedRes.statusCode,
				413,
				`Expected global 2 MiB bodyLimit rejection (413), got ${blockedRes.statusCode}`,
			);

			// Route with explicit route-level bodyLimit override (> 2 MiB) must NOT return 413
			const imagingRes = await app.inject({
				method: "POST",
				url: "/api/imaging/ai-analysis",
				headers: {
					"content-type": "application/json",
				},
				payload: oversizedPayload,
			});
			assert.notEqual(
				imagingRes.statusCode,
				413,
				"Imaging route with explicit route-level bodyLimit must accept >2 MiB body without 413",
			);

			const mobileAppRes = await app.inject({
				method: "PUT",
				url: "/api/settings/mobile-app",
				headers: {
					"content-type": "application/json",
				},
				payload: oversizedPayload,
			});
			assert.notEqual(
				mobileAppRes.statusCode,
				413,
				"Mobile app config route with explicit route-level bodyLimit must accept >2 MiB body without 413",
			);
		} finally {
			await app.close();
		}
	});
});
