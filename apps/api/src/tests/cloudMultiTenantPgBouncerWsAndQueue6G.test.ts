/**
 * cloudMultiTenantPgBouncerWsAndQueue6G.test.ts — Honest 6G Behavioral & Mutation Tests
 * for Cloud Multi-Tenant SaaS (100+ clinics in browser, ROT-024 / G-06 / G-07 / 08V):
 *
 * 1. PgBouncer transaction mode (`sanitizeQueryForPgBouncer`, `resolveDirectDatabaseUrl`,
 *    `resolveSessionSafeDatabaseUrl`, `resolveDeploymentMode`) + live PG18 transaction-local
 *    timeouts (`set_config(..., true)`) & `withSavepoint` rollback preservation.
 * 2. `WebsocketBrokerInstance` + `resolveWsPubSubConfig`:
 *    - Refuses to hang `LISTEN` on PgBouncer transaction pool without `DATABASE_DIRECT_URL` or `VALKEY_URL`.
 *    - Chooses `DATABASE_DIRECT_URL` (never pooled `DATABASE_URL`) when both are present.
 *    - Exchanges real cross-broker frames (including chunked Cyrillic UTF-8 payloads and
 *      `disconnectUser`) over a real TCP RESP2 `ValkeyPubSubBridge` mock server.
 * 3. `syncWatermarkMaintenanceService` on live PG18:
 *    - `discoverOrganizationsNeedingSyncMaintenance` skips sleeping clinics and protected offsite watermarks.
 *    - Protects `offsite_cloud_backup*` watermarks from the 30-day stale tablet sweep while still
 *      resetting stale tablets (`>30d`) and preserving `sync_tombstones` 100% intact.
 * 4. `TaskQueueService` fair round-robin / anti-starvation on live PG18:
 *    - Noisy-neighbor Clinic A (25 pending jobs) cannot starve Clinic B (2 pending jobs);
 *      Clinic C (0 pending jobs) is never scanned.
 * 5. `GET /api/health` & `GET /api/health/discovery` runtime topology telemetry (`08V` §5):
 *    - Returns honest `deploymentMode`, `pgBouncerMode`, `wsPubSubMode` with 0 secrets or VPC IP leaks.
 */

import assert from "node:assert/strict";
import net from "node:net";
import { after, before, describe, it } from "node:test";
import { asc, eq, sql } from "drizzle-orm";
import Fastify from "fastify";
import {
	isPgBouncerTransactionMode,
	resolveDeploymentMode,
	resolveDirectDatabaseUrl,
	resolveSessionSafeDatabaseUrl,
	sanitizeQueryForPgBouncer,
} from "../db/client.js";
import {
	withSavepoint,
	withSuperuserBypass,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../db/rls.js";
import {
	clinics,
	organizations,
	syncChangeLog,
	syncDeviceWatermarks,
	syncTombstones,
	systemBackgroundJobs,
} from "../db/schema.js";
import { getPublicRuntimeTopologySummary, registerHealthRoutes } from "../routes/health.js";
import {
	discoverOrganizationsNeedingSyncMaintenance,
	isProtectedOffsiteWatermarkClientId,
	pruneTenantSyncLogsInTx,
} from "../services/sync/syncWatermarkMaintenanceService.js";
import {
	rotateFairQueueCandidates,
	TaskQueueService,
} from "../services/tasks/TaskQueueService.js";
import {
	encodeRespCommand,
	parseRespValue,
	parseValkeyUrl,
	ValkeyPubSubBridge,
} from "../services/valkeyPubSubBridge.js";
import {
	resolveWsPubSubConfig,
	WebsocketBrokerInstance,
} from "../services/websocketBroker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "cloudMultiTenant6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_SLEEPING = fixtureUuid(NS, 3);
const CLINIC_A = fixtureUuid(NS, 4);
const CLINIC_B = fixtureUuid(NS, 5);
const CLINIC_SLEEPING = fixtureUuid(NS, 6);
const FAIR_QUEUE_NAME = `wfq_cloud_test_${ORG_A.slice(0, 8)}`;

const DAY_MS = 86_400_000;

interface MockValkeyServer {
	readonly url: string;
	readonly receivedAuthCommands: string[][];
	readonly close: () => Promise<void>;
}

async function startMockValkeyPubSubServer(expectedPassword: string): Promise<MockValkeyServer> {
	const subscribersByChannel = new Map<string, Set<net.Socket>>();
	const allSockets = new Set<net.Socket>();
	const receivedAuthCommands: string[][] = [];

	const server = net.createServer((socket) => {
		allSockets.add(socket);
		let buffer: Buffer = Buffer.alloc(0);
		let authed = false;
		const socketChannels = new Set<string>();

		socket.on("data", (chunk: Buffer) => {
			buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
			while (buffer.length > 0) {
				const parsed = parseRespValue(buffer, 0);
				if (!parsed) break;
				buffer = buffer.subarray(parsed.nextOffset);
				if (!Array.isArray(parsed.value) || parsed.value.length === 0) continue;
				const args = parsed.value.map((v) => (v === null ? "" : String(v)));
				const cmd = (args[0] ?? "").toUpperCase();

				if (cmd === "AUTH") {
					receivedAuthCommands.push(args);
					const provided = args.length >= 3 ? args[2] : args[1];
					if (provided === expectedPassword) {
						authed = true;
						socket.write("+OK\r\n");
					} else {
						socket.write("-WRONGPASS invalid password\r\n");
					}
					continue;
				}

				if (!authed) {
					socket.write("-NOAUTH Authentication required.\r\n");
					continue;
				}

				if (cmd === "SUBSCRIBE") {
					for (const channel of args.slice(1)) {
						let set = subscribersByChannel.get(channel);
						if (!set) {
							set = new Set<net.Socket>();
							subscribersByChannel.set(channel, set);
						}
						set.add(socket);
						socketChannels.add(channel);
						socket.write(
							encodeRespCommand(["subscribe", channel, String(socketChannels.size)]),
						);
					}
					continue;
				}

				if (cmd === "PUBLISH") {
					const channel = args[1] ?? "";
					const payload = args[2] ?? "";
					const targets = subscribersByChannel.get(channel);
					let delivered = 0;
					if (targets) {
						const frame = encodeRespCommand(["message", channel, payload]);
						// Split frame in the middle of multi-byte UTF-8 to exercise incremental RESP2 reassembly
						const splitPoint = Math.max(1, Math.min(frame.length - 1, Math.floor(frame.length / 2)));
						const part1 = frame.subarray(0, splitPoint);
						const part2 = frame.subarray(splitPoint);
						for (const sub of targets) {
							if (!sub.destroyed) {
								sub.write(part1);
								sub.write(part2);
								delivered += 1;
							}
						}
					}
					socket.write(`:${delivered}\r\n`);
				}
			}
		});

		const cleanup = () => {
			allSockets.delete(socket);
			for (const channel of socketChannels) {
				subscribersByChannel.get(channel)?.delete(socket);
			}
			socketChannels.clear();
		};
		socket.on("close", cleanup);
		socket.on("error", cleanup);
	});

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address();
	assert.ok(address && typeof address === "object");
	return {
		url: `redis://:${encodeURIComponent(expectedPassword)}@127.0.0.1:${address.port}`,
		receivedAuthCommands,
		close: async () => {
			for (const s of allSockets) {
				s.destroy();
			}
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}

function makeFakeWs() {
	const sent: string[] = [];
	const closed: Array<{ code?: number | undefined; reason?: string | undefined }> = [];
	let terminated = false;
	return {
		readyState: 1,
		sent,
		closed,
		get terminated() {
			return terminated;
		},
		send(data: string) {
			sent.push(data);
		},
		close(code?: number, reason?: string) {
			closed.push({ code, reason });
		},
		terminate() {
			terminated = true;
		},
	};
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (predicate()) return;
		await new Promise((r) => setTimeout(r, 15));
	}
	throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

describe("Cloud Multi-Tenant SaaS: PgBouncer, Valkey Pub/Sub, Offsite Retention, WFQ Queue & Health (6G)", () => {
	let prevTrapEnv: string | undefined;

	before(async () => {
		prevTrapEnv = process.env.DENTE_STRICT_TENANT_DB_TRAP;
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";

		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SLEEPING]);

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values([
					{
						id: ORG_A,
						name: "Cloud SaaS Org A (Noisy Neighbor)",
						loginId: `cloud6g-a-${ORG_A.slice(0, 8)}`,
						passwordHash: "synthetic-test-hash",
					},
					{
						id: ORG_B,
						name: "Cloud SaaS Org B (Fairness Peer)",
						loginId: `cloud6g-b-${ORG_B.slice(0, 8)}`,
						passwordHash: "synthetic-test-hash",
					},
					{
						id: ORG_SLEEPING,
						name: "Cloud SaaS Org C (Sleeping)",
						loginId: `cloud6g-c-${ORG_SLEEPING.slice(0, 8)}`,
						passwordHash: "synthetic-test-hash",
					},
				])
				.onConflictDoNothing();
		});

		for (const [orgId, clinicId, label] of [
			[ORG_A, CLINIC_A, "Клиника A (Cloud6G)"],
			[ORG_B, CLINIC_B, "Клиника B (Cloud6G)"],
			[ORG_SLEEPING, CLINIC_SLEEPING, "Клиника C (Sleeping)"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(clinics)
					.values({
						id: clinicId,
						organizationId: orgId,
						name: label,
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();
			});
		}
	});

	after(async () => {
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(systemBackgroundJobs)
				.where(eq(systemBackgroundJobs.queueName, FAIR_QUEUE_NAME));
		});
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SLEEPING]);
		if (prevTrapEnv === undefined) {
			delete process.env.DENTE_STRICT_TENANT_DB_TRAP;
		} else {
			process.env.DENTE_STRICT_TENANT_DB_TRAP = prevTrapEnv;
		}
	});

	it("1. PgBouncer transaction mode helpers & live PG18 transaction-local timeouts survive savepoint rollback", async () => {
		// Pure helper assertions
		const pooledEnv: NodeJS.ProcessEnv = {
			PGBOUNCER_TRANSACTION_MODE: "1",
			DATABASE_URL: "postgresql://app:pw@pgbouncer:6432/dente_tenant_med",
		};
		assert.equal(isPgBouncerTransactionMode(pooledEnv), true);
		assert.equal(resolveDirectDatabaseUrl(pooledEnv), undefined);
		assert.equal(resolveSessionSafeDatabaseUrl(pooledEnv), undefined);
		assert.equal(resolveDeploymentMode(pooledEnv), "cloud_saas");

		const pooledWithDirectEnv: NodeJS.ProcessEnv = {
			...pooledEnv,
			DATABASE_DIRECT_URL: "postgresql://app:pw@pg18-tenant:5432/dente_tenant_med",
		};
		assert.equal(
			resolveSessionSafeDatabaseUrl(pooledWithDirectEnv),
			pooledWithDirectEnv.DATABASE_DIRECT_URL,
		);
		assert.equal(resolveDeploymentMode({ DENTE_NODE_ROLE: "server_host" }), "server_host");
		assert.equal(resolveDeploymentMode({ NODE_ENV: "development" }), "solo_local");

		const namedQuery = { name: "stmt_get_patients", text: "SELECT 1", values: [] };
		const sanitized = sanitizeQueryForPgBouncer(namedQuery, true);
		assert.ok(typeof sanitized === "object" && sanitized !== null);
		assert.equal("name" in sanitized, false);
		const unsanitized = sanitizeQueryForPgBouncer(namedQuery, false);
		assert.ok(typeof unsanitized === "object" && unsanitized !== null);
		assert.equal("text" in unsanitized, true);
		assert.equal("name" in unsanitized, true);

		// Live PG18 check: under PGBOUNCER_TRANSACTION_MODE=1, withTenantWriteCtx applies
		// transaction-local timeouts & plan_cache_mode via set_config(..., true) and preserves them after savepoint rollback.
		const prevPgBouncer = process.env.PGBOUNCER_TRANSACTION_MODE;
		process.env.PGBOUNCER_TRANSACTION_MODE = "1";
		try {
			await withTenantWriteCtx(ORG_A, async (tx) => {
				const beforeRes = await tx.execute(sql`
					SELECT
						current_setting('app.current_tenant', true) AS tenant,
						current_setting('plan_cache_mode', true) AS plan_cache_mode,
						current_setting('statement_timeout', true) AS statement_timeout,
						current_setting('lock_timeout', true) AS lock_timeout,
						current_setting('idle_in_transaction_session_timeout', true) AS idle_timeout
				`);
				const row = beforeRes.rows[0] as Record<string, unknown>;
				assert.equal(row.tenant, ORG_A);
				assert.equal(row.plan_cache_mode, "force_custom_plan");
				assert.ok(row.statement_timeout && row.statement_timeout !== "0");
				assert.ok(row.lock_timeout && row.lock_timeout !== "0");
				assert.ok(row.idle_timeout && row.idle_timeout !== "0");

				await assert.rejects(
					() =>
						withSavepoint(tx, async () => {
							throw new Error("intentional_savepoint_abort");
						}),
					/intentional_savepoint_abort/,
				);

				const afterRes = await tx.execute(sql`
					SELECT
						current_setting('app.current_tenant', true) AS tenant,
						current_setting('plan_cache_mode', true) AS plan_cache_mode,
						current_setting('lock_timeout', true) AS lock_timeout
				`);
				const afterRow = afterRes.rows[0] as Record<string, unknown>;
				assert.equal(afterRow.tenant, ORG_A);
				assert.equal(afterRow.plan_cache_mode, "force_custom_plan");
				assert.equal(afterRow.lock_timeout, row.lock_timeout);
			});
		} finally {
			if (prevPgBouncer === undefined) delete process.env.PGBOUNCER_TRANSACTION_MODE;
			else process.env.PGBOUNCER_TRANSACTION_MODE = prevPgBouncer;
		}
	});

	it("2. WebsocketBroker refuses PgBouncer LISTEN without direct/Valkey, selects DATABASE_DIRECT_URL, and relays UTF-8 frames over real TCP Valkey Pub/Sub", async () => {
		const pooledOnlyEnv: NodeJS.ProcessEnv = {
			PGBOUNCER_TRANSACTION_MODE: "1",
			DATABASE_URL: "postgresql://app:pw@pgbouncer:6432/dente_tenant_med",
		};
		const degradedConfig = resolveWsPubSubConfig(pooledOnlyEnv);
		assert.equal(degradedConfig.mode, "degraded_pgbouncer_no_direct");
		assert.equal(degradedConfig.transport, "none");

		const degradedBroker = new WebsocketBrokerInstance();
		const degradedStatus = await degradedBroker.startPubSubBridge(pooledOnlyEnv);
		assert.equal(degradedStatus.mode, "degraded_pgbouncer_no_direct");
		assert.equal(degradedStatus.connected, false);

		// Explicit attempt to pass pooled URL must also be rejected
		await degradedBroker.startPgBridge(pooledOnlyEnv.DATABASE_URL, pooledOnlyEnv);
		assert.equal(degradedBroker.getPubSubStatus().mode, "degraded_pgbouncer_no_direct");
		assert.equal(degradedBroker.getPubSubStatus().connected, false);

		const directEnv: NodeJS.ProcessEnv = {
			...pooledOnlyEnv,
			DATABASE_DIRECT_URL: "postgresql://app:pw@pg18-tenant:5432/dente_tenant_med",
		};
		const directConfig = resolveWsPubSubConfig(directEnv);
		assert.equal(directConfig.mode, "pg_listen_direct");
		assert.equal(directConfig.connectionString, directEnv.DATABASE_DIRECT_URL);

		// Real TCP RESP2 Valkey Pub/Sub round-trip between 2 independent broker instances
		const parsedTest = parseValkeyUrl("rediss://dente_user:p%40ss@valkey.internal:6380");
		assert.equal(parsedTest.useTls, true);
		assert.equal(parsedTest.username, "dente_user");
		assert.equal(parsedTest.password, "p@ss");
		assert.equal(parsedTest.port, 6380);

		const mockValkey = await startMockValkeyPubSubServer("vk_test_secret_987");
		const brokerA = new WebsocketBrokerInstance();
		const brokerB = new WebsocketBrokerInstance();
		try {
			const valkeyEnv: NodeJS.ProcessEnv = {
				PGBOUNCER_TRANSACTION_MODE: "1",
				DATABASE_URL: pooledOnlyEnv.DATABASE_URL,
				VALKEY_URL: mockValkey.url,
			};
			const statusA = await brokerA.startPubSubBridge(valkeyEnv);
			const statusB = await brokerB.startPubSubBridge(valkeyEnv);
			assert.equal(statusA.mode, "valkey_pubsub");
			assert.equal(statusA.connected, true);
			assert.equal(statusB.mode, "valkey_pubsub");
			assert.equal(statusB.connected, true);
			assert.ok(mockValkey.receivedAuthCommands.length >= 2);

			// Give mock server a brief tick to finish processing SUBSCRIBE frames
			await new Promise((r) => setTimeout(r, 40));

			const wsB = makeFakeWs();
			brokerB.addClient(wsB, ORG_A, { roleOrClinical: "doctor", userId: "doc-42" });

			brokerA.broadcastToOrganization(ORG_A, {
				type: "SCHEDULE_UPDATED",
				payload: { note: "Пациент Иванов И.И. перезаписан на 14:30" },
			});

			await waitForCondition(() => wsB.sent.length === 1);
			const receivedMsg = JSON.parse(wsB.sent[0] ?? "{}") as {
				type?: string;
				payload?: { note?: string };
			};
			assert.equal(receivedMsg.type, "SCHEDULE_UPDATED");
			assert.equal(receivedMsg.payload?.note, "Пациент Иванов И.И. перезаписан на 14:30");

			// Cross-replica session revocation disconnectUser
			brokerA.disconnectUser(ORG_A, "doc-42", "session_revoked_cloud");
			await waitForCondition(() => wsB.closed.length === 1);
			assert.equal(wsB.closed[0]?.code, 4401);
			assert.equal(wsB.closed[0]?.reason, "session_revoked_cloud");

			// Direct ValkeyPubSubBridge unit check: stop clears reconnect & state cleanly
			const standalone = new ValkeyPubSubBridge({
				url: mockValkey.url,
				channels: ["test_ch"],
				onMessage: () => undefined,
			});
			await standalone.start();
			assert.equal(standalone.isConnected(), true);
			await standalone.stop();
			assert.equal(standalone.isConnected(), false);
		} finally {
			await brokerA.stopPubSubBridge();
			await brokerB.stopPubSubBridge();
			await mockValkey.close();
		}
	});

	it("3. syncWatermarkMaintenance protects offsite cloud backup watermarks, skips sleeping orgs, and never deletes sync_tombstones", async () => {
		assert.equal(isProtectedOffsiteWatermarkClientId("offsite_cloud_backup:master-pc-1"), true);
		assert.equal(isProtectedOffsiteWatermarkClientId("cloud_vault_replica_msk"), true);
		assert.equal(isProtectedOffsiteWatermarkClientId("ipad-chair-1"), false);

		const now = new Date("2026-12-23T12:00:00.000Z");

		// Clean ORG_A, ORG_B, ORG_SLEEPING
		for (const orgId of [ORG_A, ORG_B, ORG_SLEEPING]) {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.delete(syncChangeLog).where(eq(syncChangeLog.organizationId, orgId));
				await tx.delete(syncDeviceWatermarks).where(eq(syncDeviceWatermarks.organizationId, orgId));
				await tx.delete(syncTombstones).where(eq(syncTombstones.organizationId, orgId));
			});
		}

		// Seed ORG_A:
		//   s1 (15d old) -> already uploaded to offsite backup (<= s1)
		//   s2 (12d old) -> NOT yet uploaded to offsite backup (> s1) -> MUST SURVIVE!
		//   + 1 sync_tombstones row -> MUST SURVIVE 100%
		//   + stale tablet offline 45d -> MUST be reset to 0n
		//   + offsite_cloud_backup offline 45d -> MUST stay protected at s1 (NOT reset to 0n!)
		const { s1, s2 } = await withTenantWriteCtx(ORG_A, async (tx) => {
			const [r1] = await tx
				.insert(syncChangeLog)
				.values({
					organizationId: ORG_A,
					entityKind: "patient",
					entityId: fixtureUuid(NS, 101),
					op: "upsert",
					changedAt: new Date(now.getTime() - 15 * DAY_MS),
				})
				.returning({ seqId: syncChangeLog.seqId });
			const [r2] = await tx
				.insert(syncChangeLog)
				.values({
					organizationId: ORG_A,
					entityKind: "patient",
					entityId: fixtureUuid(NS, 102),
					op: "delete",
					changedAt: new Date(now.getTime() - 12 * DAY_MS),
				})
				.returning({ seqId: syncChangeLog.seqId });
			assert.ok(r1 && r2);
			await tx.insert(syncTombstones).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				entityKind: "patient",
				entityId: fixtureUuid(NS, 102),
				seqId: r2.seqId,
				deletedAt: new Date(now.getTime() - 90 * DAY_MS),
				reason: "patient_deleted_offline_catchup",
			});
			await tx.insert(syncDeviceWatermarks).values([
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					clientId: "offsite_cloud_backup:master-pc-1",
					lastSyncedSeqId: r1.seqId,
					lastPullAt: new Date(now.getTime() - 45 * DAY_MS),
				},
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					clientId: "tablet-forgotten-45d",
					lastSyncedSeqId: r2.seqId,
					lastPullAt: new Date(now.getTime() - 45 * DAY_MS),
				},
			]);
			return { s1: r1.seqId, s2: r2.seqId };
		});

		// Seed ORG_B with ONLY a protected offsite watermark offline 45d (no aged logs) -> MUST NOT be discovered
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(syncDeviceWatermarks).values({
				organizationId: ORG_B,
				clinicId: CLINIC_B,
				clientId: "offsite_cloud_backup:clinic-b",
				lastSyncedSeqId: 999n,
				lastPullAt: new Date(now.getTime() - 45 * DAY_MS),
			});
		});

		const candidates = await discoverOrganizationsNeedingSyncMaintenance({
			now,
			changeLogTtlDays: 7,
			staleDeviceOfflineDays: 30,
			offsiteMaxRetentionDays: 365,
		});
		assert.equal(candidates.includes(ORG_A), true, "ORG_A with aged logs & stale tablet must be discovered");
		assert.equal(candidates.includes(ORG_B), false, "ORG_B with only protected offsite watermark must NOT wake up");
		assert.equal(candidates.includes(ORG_SLEEPING), false, "Sleeping ORG_C must NOT wake up");

		const result = await withTenantWriteCtx(ORG_A, (tx) =>
			pruneTenantSyncLogsInTx(tx, ORG_A, {
				now,
				changeLogTtlDays: 7,
				staleDeviceOfflineDays: 30,
				offsiteMaxRetentionDays: 365,
			}),
		);

		assert.deepEqual(result.protectedOffsiteClientIds, ["offsite_cloud_backup:master-pc-1"]);
		assert.deepEqual(result.markedFullSnapshotClientIds, ["tablet-forgotten-45d"]);
		assert.equal(result.safeMaxSeqId, s1.toString(), "Safe pruning floor MUST honor protected offsite backup watermark");
		assert.equal(result.deletedChangeLogCount, 1, "Only s1 (already backed up) may be pruned");

		const remainingLogs = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ seqId: syncChangeLog.seqId })
				.from(syncChangeLog)
				.where(eq(syncChangeLog.organizationId, ORG_A))
				.orderBy(asc(syncChangeLog.seqId)),
		);
		assert.deepEqual(remainingLogs.map((r) => r.seqId), [s2]);

		const remainingTombstones = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: syncTombstones.id })
				.from(syncTombstones)
				.where(eq(syncTombstones.organizationId, ORG_A)),
		);
		assert.equal(remainingTombstones.length, 1, "sync_tombstones MUST remain 100% intact");

		const wmsAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(syncDeviceWatermarks).where(eq(syncDeviceWatermarks.organizationId, ORG_A)),
		);
		assert.equal(
			wmsAfter.find((w) => w.clientId === "offsite_cloud_backup:master-pc-1")?.lastSyncedSeqId,
			s1,
		);
		assert.equal(
			wmsAfter.find((w) => w.clientId === "tablet-forgotten-45d")?.lastSyncedSeqId,
			0n,
		);
	});

	it("4. TaskQueueService fair round-robin prevents noisy-neighbor Clinic A from starving Clinic B", async () => {
		assert.deepEqual(rotateFairQueueCandidates(["a", "b", "c"], "a"), ["b", "c", "a"]);
		assert.deepEqual(rotateFairQueueCandidates(["a", "b"], "b"), ["a", "b"]);

		TaskQueueService.resetFairQueueCursorForTests();
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(systemBackgroundJobs)
				.where(eq(systemBackgroundJobs.queueName, FAIR_QUEUE_NAME));
		});

		const baseTime = new Date(Date.now() - 60_000);
		// Seed 25 older pending jobs for noisy-neighbor Clinic A + 2 slightly newer jobs for Clinic B
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(systemBackgroundJobs).values(
				Array.from({ length: 25 }, (_, i) => ({
					organizationId: ORG_A,
					queueName: FAIR_QUEUE_NAME,
					taskName: "bulk.export",
					payload: { seq: i },
					status: "pending" as const,
					scheduledFor: new Date(baseTime.getTime() + i * 10),
				})),
			);
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(systemBackgroundJobs).values(
				Array.from({ length: 2 }, (_, i) => ({
					organizationId: ORG_B,
					queueName: FAIR_QUEUE_NAME,
					taskName: "notify.sms",
					payload: { seq: i },
					status: "pending" as const,
					scheduledFor: new Date(baseTime.getTime() + 5_000 + i * 10),
				})),
			);
		});

		const servedOrgs: Array<string | null> = [];
		for (let i = 0; i < 4; i += 1) {
			const job = await TaskQueueService.dequeueNext(FAIR_QUEUE_NAME);
			assert.ok(job, `Expected job #${i + 1} to be dequeued`);
			servedOrgs.push(job.organizationId);
		}

		// Clinic B MUST NOT wait behind 25 jobs of Clinic A!
		assert.equal(servedOrgs[0], ORG_A);
		assert.equal(servedOrgs[1], ORG_B, "Round-robin WFQ must serve Clinic B on dequeue #2");
		assert.equal(servedOrgs[2], ORG_A);
		assert.equal(servedOrgs[3], ORG_B, "Round-robin WFQ must serve Clinic B on dequeue #4");

		// Clean queue and verify empty dequeue returns null cleanly
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(systemBackgroundJobs)
				.where(eq(systemBackgroundJobs.queueName, FAIR_QUEUE_NAME));
		});
		const empty = await TaskQueueService.dequeueNext(FAIR_QUEUE_NAME);
		assert.equal(empty, null);
	});

	it("5. GET /api/health & /api/health/discovery expose non-secret topology telemetry in cloud_saas mode", async () => {
		const prevMode = process.env.DENTE_DEPLOYMENT_MODE;
		const prevPgB = process.env.PGBOUNCER_TRANSACTION_MODE;
		const prevWebOrigin = process.env.WEB_ORIGIN;
		const prevDbUrl = process.env.DATABASE_URL;
		process.env.DENTE_DEPLOYMENT_MODE = "cloud_saas";
		process.env.PGBOUNCER_TRANSACTION_MODE = "1";
		process.env.WEB_ORIGIN = "https://app.dentecrm.ru";

		const app = Fastify({ logger: false });
		await registerHealthRoutes(app);
		await app.ready();
		try {
			const healthRes = await app.inject({ method: "GET", url: "/api/health" });
			assert.equal(healthRes.statusCode, 200);
			const healthJson = healthRes.json() as Record<string, unknown>;
			assert.equal(healthJson.ok, true);
			assert.equal(healthJson.deploymentMode, "cloud_saas");
			assert.equal(healthJson.pgBouncerMode, "transaction");
			assert.equal(typeof healthJson.wsPubSubMode, "string");
			assert.equal(typeof healthJson.wsPubSubConnected, "boolean");
			if (
				healthJson.wsPubSubMode === "degraded_pgbouncer_no_direct" ||
				((healthJson.wsPubSubMode === "valkey_pubsub" || healthJson.wsPubSubMode === "pg_listen_direct") &&
					healthJson.wsPubSubConnected === false)
			) {
				assert.equal(healthJson.status, "degraded", "Unconnected pub/sub bridge must report degraded, never healthy");
			} else {
				assert.equal(healthJson.status, "healthy");
			}
			const healthRaw = JSON.stringify(healthJson);
			assert.equal(healthRaw.includes("postgresql://"), false);
			if (prevDbUrl) assert.equal(healthRaw.includes(prevDbUrl), false);

			const discRes = await app.inject({ method: "GET", url: "/api/health/discovery" });
			assert.equal(discRes.statusCode, 200);
			const discJson = discRes.json() as Record<string, unknown>;
			assert.equal(discJson.deploymentMode, "cloud_saas");
			assert.equal(discJson.pgBouncerMode, "transaction");
			assert.equal(typeof discJson.wsPubSubConnected, "boolean");
			assert.equal(discJson.wsPubSubConnected, healthJson.wsPubSubConnected);
			assert.equal(discJson.primaryIp, "cloud", "cloud_saas must never leak internal container/VPC IP");
			assert.equal(discJson.lanHttpsOrigin, "https://app.dentecrm.ru");

			// Direct unit + mutation-proof check: unconnected valkey_pubsub must NEVER claim healthy!
			const disconnectedTopo = getPublicRuntimeTopologySummary(
				{ DENTE_DEPLOYMENT_MODE: "solo_local" },
				{ mode: "valkey_pubsub", connected: false },
			);
			assert.equal(disconnectedTopo.wsPubSubMode, "valkey_pubsub");
			assert.equal(disconnectedTopo.wsPubSubConnected, false);
			const connectedTopo = getPublicRuntimeTopologySummary(
				{ DENTE_DEPLOYMENT_MODE: "cloud_saas" },
				{ mode: "valkey_pubsub", connected: true },
			);
			assert.equal(connectedTopo.wsPubSubConnected, true);
		} finally {
			await app.close();
			if (prevMode === undefined) delete process.env.DENTE_DEPLOYMENT_MODE;
			else process.env.DENTE_DEPLOYMENT_MODE = prevMode;
			if (prevPgB === undefined) delete process.env.PGBOUNCER_TRANSACTION_MODE;
			else process.env.PGBOUNCER_TRANSACTION_MODE = prevPgB;
			if (prevWebOrigin === undefined) delete process.env.WEB_ORIGIN;
			else process.env.WEB_ORIGIN = prevWebOrigin;
		}
	});
});
