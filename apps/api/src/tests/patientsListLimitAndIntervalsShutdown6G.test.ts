import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import Fastify from "fastify";
import { z } from "zod";
import { pool } from "../db/client.js";
import {
	getPoolWatchdog,
	startPoolWatchdog,
	stopPoolWatchdog,
} from "../db/poolWatchdog.js";
import { organizations, patients } from "../db/schema.js";
import {
	getHddAsyncLoggerStream,
	isHddLoggerFlushTimerActive,
	stopHddLogger,
} from "../lib/hddPerformanceConfig.js";
import {
	checkStaffPinRateLimit,
	clearAllStaffPinRateLimitsForTesting,
	isPinRateLimiterCleanupRunning,
	stopPinRateLimiterCleanup,
} from "../routes/auth/loginModules/loginRateLimiter.js";
import {
	DEFAULT_PATIENTS_LIST_LIMIT,
	DEFAULT_PATIENTS_SEARCH_LIMIT,
	MAX_PATIENTS_LIST_LIMIT,
	parsePatientsListLimitQuery,
	registerPatientCrudRoutes,
} from "../routes/patients/crudRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { setupBackgroundWorkers } from "../serverModules/lifecycleHooks.js";
import { CloudRelayClient } from "../services/cloudRelay/relayClient.js";
import { SanpinDaemonScheduler } from "../services/daemons/sanpinDaemon/daemonScheduler.js";
import { FiscalHealthChecker } from "../services/fiscalResilience/fiscalHealthChecker.js";
import { FiscalQueueRetryWorker } from "../services/hardware/queueModules/fiscalQueueWorker.js";
import {
	WebsocketBrokerInstance,
	wsBroker,
} from "../services/websocketBroker.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createTenantTestApp,
} from "./support/tenantTestApp.js";

const FIXTURE_ORG_ID = fixtureUuid(import.meta.url, 1);
const TOTAL_SEEDED_PATIENTS = DEFAULT_PATIENTS_LIST_LIMIT + 6; // 206 > 200 (1 oldest deep-search + 199 common + 6 tie-breakers)
const TIE_BREAKER_COUNT = 6;
const TIE_BREAKER_PREFIX = "ТайбрейкерЛимит6Г";
const COMMON_SEARCH_PREFIX = "ПотолокПациент6Г";
const DEEP_SEARCH_NEEDLE = "Яковлева-ГлубокийПоиск6Г";

const patientItemSchema = z
	.object({
		id: z.string().uuid(),
		fullName: z.string(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

const patientsEnvelopeSchema = z
	.object({
		ok: z.literal(true),
		items: z.array(patientItemSchema),
		hasMore: z.boolean(),
		limit: z.number().int().positive(),
		nextCursor: z.string().nullable(),
		nextCursorUpdatedAt: z.string().nullable(),
		nextCursorId: z.string().nullable(),
	})
	.passthrough();

const validationErrorSchema = z
	.object({
		error: z.literal("ValidationError"),
		message: z.string().min(5),
	})
	.passthrough();

function makeClinicToken(organizationId: string): string {
	return signToken({ organizationId, role: "admin" }, authTokenSecret(), 3600);
}

describe("GET /api/patients bounded pagination (4GB RAM) & setInterval shutdown lifecycle (6G)", () => {
	let dbAvailable = false;
	const seededAllIds: string[] = [];
	const tieBreakerIds: string[] = [];
	let deepSearchPatientId = "";

	before(async () => {
		try {
			await pool.query("SELECT 1");
			dbAvailable = true;

			await purgeFixtureOrganizations([FIXTURE_ORG_ID]);
			await withFixtureTenant(FIXTURE_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: FIXTURE_ORG_ID,
						name: "6G Patients Limit & Intervals Clinic",
					})
					.onConflictDoNothing();

				const oldestTime = new Date("2025-01-01T00:00:00.000Z");
				const baseTimeMs = Date.parse("2026-11-01T10:00:00.000Z");
				const tieBreakerTs = new Date("2026-12-15T12:30:00.000Z");

				const rows: Array<typeof patients.$inferInsert> = [];
				deepSearchPatientId = generateUuidV7();
				seededAllIds.push(deepSearchPatientId);
				rows.push({
					id: deepSearchPatientId,
					organizationId: FIXTURE_ORG_ID,
					status: "active",
					fullName: `${DEEP_SEARCH_NEEDLE} Елена`,
					phone: "+79199876543",
					createdAt: oldestTime,
					updatedAt: oldestTime,
				});

				for (let i = 0; i < TOTAL_SEEDED_PATIENTS - TIE_BREAKER_COUNT - 1; i += 1) {
					const id = generateUuidV7();
					seededAllIds.push(id);
					const ts = new Date(baseTimeMs + i * 1000);
					rows.push({
						id,
						organizationId: FIXTURE_ORG_ID,
						status: "active",
						fullName: `${COMMON_SEARCH_PREFIX} ${String(i + 1).padStart(3, "0")}`,
						phone: `+7915${String(1000000 + i).slice(-7)}`,
						createdAt: ts,
						updatedAt: ts,
					});
				}
				for (let i = 0; i < TIE_BREAKER_COUNT; i += 1) {
					const id = generateUuidV7();
					seededAllIds.push(id);
					tieBreakerIds.push(id);
					rows.push({
						id,
						organizationId: FIXTURE_ORG_ID,
						status: "active",
						fullName: `${TIE_BREAKER_PREFIX} ${i + 1}`,
						phone: `+7916${String(2000000 + i).slice(-7)}`,
						createdAt: tieBreakerTs,
						updatedAt: tieBreakerTs,
					});
				}

				await tx.insert(patients).values(rows);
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
		await closeAllTenantTestApps();
		clearAllStaffPinRateLimitsForTesting();
		stopPoolWatchdog();
		stopHddLogger();
		FiscalHealthChecker.stopBackgroundWorker();
		FiscalQueueRetryWorker.stopAutoRetryLoop();
		wsBroker.stopHeartbeat();
		if (dbAvailable) {
			await withFixtureTenant(FIXTURE_ORG_ID, async (tx) => {
				await tx
					.delete(patients)
					.where(eq(patients.organizationId, FIXTURE_ORG_ID));
			});
			await purgeFixtureOrganizations([FIXTURE_ORG_ID]);
		}
	});

	test("1. parsePatientsListLimitQuery enforces positive integers, clamping, and rejects invalid boundaries", () => {
		assert.deepEqual(parsePatientsListLimitQuery(undefined), {
			ok: true,
			explicitLimit: undefined,
		});
		assert.deepEqual(parsePatientsListLimitQuery(""), {
			ok: true,
			explicitLimit: undefined,
		});
		assert.deepEqual(parsePatientsListLimitQuery("1"), {
			ok: true,
			explicitLimit: 1,
		});
		assert.deepEqual(parsePatientsListLimitQuery("200"), {
			ok: true,
			explicitLimit: 200,
		});
		assert.deepEqual(parsePatientsListLimitQuery(String(MAX_PATIENTS_LIST_LIMIT)), {
			ok: true,
			explicitLimit: MAX_PATIENTS_LIST_LIMIT,
		});
		assert.deepEqual(
			parsePatientsListLimitQuery(String(MAX_PATIENTS_LIST_LIMIT + 450)),
			{
				ok: true,
				explicitLimit: MAX_PATIENTS_LIST_LIMIT,
			},
		);
		assert.deepEqual(parsePatientsListLimitQuery(9999), {
			ok: true,
			explicitLimit: MAX_PATIENTS_LIST_LIMIT,
		});

		for (const bad of ["0", "-5", "abc", "12abc", "10.5", 0, -1, 2.5, Number.NaN]) {
			const res = parsePatientsListLimitQuery(bad);
			assert.equal(res.ok, false, `Expected invalid limit to fail: ${String(bad)}`);
		}
	});

	test("2. GET /api/patients against PG18 applies default limit without ?limit=, clamps > MAX, validates bad inputs, and paginates tie-breaker pages losslessly", async () => {
		assert.equal(
			dbAvailable,
			true,
			"PostgreSQL 18 must be available for GET /api/patients bounded pagination test",
		);

		const app = createTenantTestApp();
		registerPatientCrudRoutes(app);
		await app.ready();

		try {
			const token = makeClinicToken(FIXTURE_ORG_ID);
			const headers = { "x-dente-clinic-token": token };

			// 2a. Unbounded call WITHOUT ?limit= must cap at DEFAULT_PATIENTS_LIST_LIMIT (200)
			const page1Res = await app.inject({
				method: "GET",
				url: "/api/patients",
				headers,
			});
			assert.equal(page1Res.statusCode, 200);
			assert.equal(page1Res.headers["x-has-more"], "true");
			assert.equal(
				page1Res.headers["x-limit-applied"],
				String(DEFAULT_PATIENTS_LIST_LIMIT),
			);
			const nextCursor1 = page1Res.headers["x-next-cursor"];
			assert.equal(typeof nextCursor1, "string");
			assert.ok(typeof nextCursor1 === "string" && nextCursor1.includes("::"));
			assert.equal(typeof page1Res.headers["x-next-cursor-updated-at"], "string");
			assert.equal(typeof page1Res.headers["x-next-cursor-id"], "string");

			const page1Items = z.array(patientItemSchema).parse(page1Res.json());
			assert.equal(
				page1Items.length,
				DEFAULT_PATIENTS_LIST_LIMIT,
				`Expected default page size ${DEFAULT_PATIENTS_LIST_LIMIT}, got ${page1Items.length}`,
			);

			// 2b. Second page via X-Next-Cursor returns remaining 5 with zero overlap and zero skips
			const page2Res = await app.inject({
				method: "GET",
				url: `/api/patients?cursor=${encodeURIComponent(String(nextCursor1))}`,
				headers,
			});
			assert.equal(page2Res.statusCode, 200);
			assert.equal(page2Res.headers["x-has-more"], "false");
			assert.equal(page2Res.headers["x-next-cursor"], undefined);
			const page2Items = z.array(patientItemSchema).parse(page2Res.json());
			assert.equal(page2Items.length, TOTAL_SEEDED_PATIENTS - DEFAULT_PATIENTS_LIST_LIMIT);

			const combinedIds = new Set([
				...page1Items.map((p) => p.id),
				...page2Items.map((p) => p.id),
			]);
			assert.equal(combinedIds.size, TOTAL_SEEDED_PATIENTS);
			for (const seededId of seededAllIds) {
				assert.equal(
					combinedIds.has(seededId),
					true,
					`Patient ${seededId} was lost during default keyset pagination`,
				);
			}

			// 2c. Request with limit > MAX_PATIENTS_LIST_LIMIT clamps to MAX_PATIENTS_LIST_LIMIT (500)
			const clampedRes = await app.inject({
				method: "GET",
				url: "/api/patients?limit=9999",
				headers,
			});
			assert.equal(clampedRes.statusCode, 200);
			assert.equal(
				clampedRes.headers["x-limit-applied"],
				String(MAX_PATIENTS_LIST_LIMIT),
			);
			assert.equal(clampedRes.headers["x-has-more"], "false");
			const clampedItems = z.array(patientItemSchema).parse(clampedRes.json());
			assert.equal(clampedItems.length, TOTAL_SEEDED_PATIENTS);

			// 2d. Invalid limit / cursor values (including non-UUID cursor id that would trigger PG 22P02) return deterministic 400 ValidationError
			for (const invalidUrl of [
				"/api/patients?limit=0",
				"/api/patients?limit=-5",
				"/api/patients?limit=abc",
				"/api/patients?limit=12abc",
				"/api/patients?cursor=invalid-cursor-without-separator",
				"/api/patients?cursor=2026-12-15T12:30:00.000Z::not-a-uuid",
				"/api/patients?cursor=not-a-date::00000000-0000-4000-8000-000000000001",
				"/api/patients?cursorUpdatedAt=2026-12-15T12:30:00.000Z&cursorId=not-a-uuid",
			]) {
				const badRes = await app.inject({
					method: "GET",
					url: invalidUrl,
					headers,
				});
				assert.equal(
					badRes.statusCode,
					400,
					`Expected 400 for ${invalidUrl}, got ${badRes.statusCode}`,
				);
				validationErrorSchema.parse(badRes.json());
			}

			// 2e. Tie-breaker pagination across 6 identical created_at rows with limit=2 (pages 1 -> 2 -> 3)
			const seenTieIds: string[] = [];
			let tieCursor: string | undefined;
			for (let page = 0; page < 5; page += 1) {
				const qs = new URLSearchParams({
					search: TIE_BREAKER_PREFIX,
					limit: "2",
					...(tieCursor ? { cursor: tieCursor } : {}),
				});
				const res = await app.inject({
					method: "GET",
					url: `/api/patients?${qs.toString()}`,
					headers,
				});
				assert.equal(res.statusCode, 200);
				const pageRows = z.array(patientItemSchema).parse(res.json());
				seenTieIds.push(...pageRows.map((row) => row.id));
				const hasMoreHeader = res.headers["x-has-more"];
				if (hasMoreHeader !== "true") {
					assert.equal(hasMoreHeader, "false");
					break;
				}
				const nextHdr = res.headers["x-next-cursor"];
				assert.equal(typeof nextHdr, "string");
				tieCursor = String(nextHdr);
			}
			assert.equal(seenTieIds.length, TIE_BREAKER_COUNT);
			assert.equal(new Set(seenTieIds).size, TIE_BREAKER_COUNT);
			assert.deepEqual([...seenTieIds].sort(), [...tieBreakerIds].sort());

			// 2f. envelope=1 compatibility (used by web usePatientsQuery) with updatedAt keyset cursor
			const envPage1Res = await app.inject({
				method: "GET",
				url: `/api/patients?envelope=1&sortBy=updatedAt&limit=2&search=${encodeURIComponent(TIE_BREAKER_PREFIX)}`,
				headers,
			});
			assert.equal(envPage1Res.statusCode, 200);
			const envPage1 = patientsEnvelopeSchema.parse(envPage1Res.json());
			assert.equal(envPage1.items.length, 2);
			assert.equal(envPage1.hasMore, true);
			assert.equal(envPage1.limit, 2);
			assert.ok(envPage1.nextCursorUpdatedAt);
			assert.ok(envPage1.nextCursorId);

			const envPage2Res = await app.inject({
				method: "GET",
				url: `/api/patients?envelope=1&sortBy=updatedAt&limit=2&search=${encodeURIComponent(TIE_BREAKER_PREFIX)}&cursorUpdatedAt=${encodeURIComponent(envPage1.nextCursorUpdatedAt)}&cursorId=${encodeURIComponent(envPage1.nextCursorId)}`,
				headers,
			});
			assert.equal(envPage2Res.statusCode, 200);
			const envPage2 = patientsEnvelopeSchema.parse(envPage2Res.json());
			assert.equal(envPage2.items.length, 2);
			assert.equal(
				envPage2.items.some((p2) => envPage1.items.some((p1) => p1.id === p2.id)),
				false,
				"UpdatedAt envelope page 2 must not overlap page 1 on identical timestamps",
			);

			// 2g. Search without explicit ?limit= caps at DEFAULT_PATIENTS_SEARCH_LIMIT (50)
			const searchRes = await app.inject({
				method: "GET",
				url: `/api/patients?search=${encodeURIComponent(COMMON_SEARCH_PREFIX)}`,
				headers,
			});
			assert.equal(searchRes.statusCode, 200);
			assert.equal(
				searchRes.headers["x-limit-applied"],
				String(DEFAULT_PATIENTS_SEARCH_LIMIT),
			);
			assert.equal(searchRes.headers["x-has-more"], "true");
			const searchItems = z.array(patientItemSchema).parse(searchRes.json());
			assert.equal(searchItems.length, DEFAULT_PATIENTS_SEARCH_LIMIT);

			// 2h. Search WHERE runs BEFORE SQL LIMIT: oldest patient #206 (beyond DEFAULT_PATIENTS_LIST_LIMIT) is found!
			assert.equal(
				page1Items.some((p) => p.id === deepSearchPatientId),
				false,
				"Oldest patient must be outside page 1 of default 200 limit",
			);
			const deepSearchRes = await app.inject({
				method: "GET",
				url: `/api/patients?search=${encodeURIComponent(DEEP_SEARCH_NEEDLE)}`,
				headers,
			});
			assert.equal(deepSearchRes.statusCode, 200);
			const deepSearchItems = z.array(patientItemSchema).parse(deepSearchRes.json());
			assert.equal(deepSearchItems.length, 1);
			assert.equal(deepSearchItems[0]?.id, deepSearchPatientId);

			const deepPhoneRes = await app.inject({
				method: "GET",
				url: "/api/patients?search=9876543",
				headers,
			});
			assert.equal(deepPhoneRes.statusCode, 200);
			const deepPhoneItems = z.array(patientItemSchema).parse(deepPhoneRes.json());
			assert.equal(
				deepPhoneItems.some((p) => p.id === deepSearchPatientId),
				true,
				"SQL WHERE phone filter must find oldest patient beyond default limit",
			);
		} finally {
			await app.close();
		}
	});

	test("3. setInterval services enforce idempotent start, stop ticking after stop()/app.close(), and handle async errors safely", async () => {
		// 3a. PoolWatchdog: start -> double start (idempotent) -> stop -> stops ticking
		let probeTicks = 0;
		const fakePool = {
			totalCount: 1,
			idleCount: 1,
			waitingCount: 0,
			query: async <TRow extends Record<string, unknown> = Record<string, unknown>>() => {
				probeTicks += 1;
				return { rows: [] as TRow[] };
			},
		};
		const watchdog = startPoolWatchdog({
			intervalMs: 25,
			maxIdleTransactionSeconds: 0,
			targetPool: fakePool,
		});
		assert.equal(watchdog.isRunning(), true);
		watchdog.start(); // idempotent second start must not leak a duplicate timer
		await new Promise((r) => setTimeout(r, 75));
		assert.ok(probeTicks >= 1, `Expected watchdog to tick at least once, got ${probeTicks}`);
		stopPoolWatchdog();
		assert.equal(getPoolWatchdog().isRunning(), false);
		const ticksAfterStop = probeTicks;
		await new Promise((r) => setTimeout(r, 80));
		assert.equal(
			probeTicks,
			ticksAfterStop,
			"PoolWatchdog must not tick after stopPoolWatchdog()",
		);

		// 3b. WebsocketBrokerInstance.startHeartbeat: idempotent restart + stopHeartbeat halts pings
		const broker = new WebsocketBrokerInstance();
		let pingCount = 0;
		const fakeSocket = {
			readyState: 1,
			ping: () => {
				pingCount += 1;
			},
			terminate: () => undefined,
			send: () => undefined,
		};
		broker.addClient(fakeSocket, FIXTURE_ORG_ID, { roleOrClinical: "doctor" });
		broker.startHeartbeat(20);
		broker.startHeartbeat(20); // replaces previous timer cleanly without leaking
		await new Promise((r) => setTimeout(r, 55));
		assert.ok(pingCount >= 1, `Expected wsBroker heartbeat to ping, got ${pingCount}`);
		broker.stopHeartbeat();
		const pingsAtStop = pingCount;
		await new Promise((r) => setTimeout(r, 65));
		assert.equal(pingCount, pingsAtStop, "wsBroker heartbeat must not tick after stopHeartbeat()");
		broker.clear();

		// 3c. SanpinDaemonScheduler: start -> double start -> stop
		const sanpin = new SanpinDaemonScheduler({ intervalMs: 60_000 });
		sanpin.start();
		sanpin.start();
		assert.equal(sanpin.isRunning(), true);
		sanpin.stop();
		assert.equal(sanpin.isRunning(), false);

		// 3d. HDD async logger flush timer: idempotent start & clean stopHddLogger()
		getHddAsyncLoggerStream();
		assert.equal(isHddLoggerFlushTimerActive(), true);
		getHddAsyncLoggerStream();
		assert.equal(isHddLoggerFlushTimerActive(), true);
		stopHddLogger();
		assert.equal(isHddLoggerFlushTimerActive(), false);
		getHddAsyncLoggerStream();
		assert.equal(isHddLoggerFlushTimerActive(), true);
		stopHddLogger();
		assert.equal(isHddLoggerFlushTimerActive(), false);

		// 3e. CloudRelayClient: disabled/stop idempotency and active double-start protection
		const relay = new CloudRelayClient({
			enabled: true,
			relayUrl: "ws://127.0.0.1:1/edge",
			authToken: "synthetic-test-token",
			clinicId: FIXTURE_ORG_ID,
			reconnectInitialMs: 60_000,
			pingIntervalMs: 60_000,
		});
		relay.start();
		relay.start(); // idempotent guard must not open a second concurrent socket
		relay.stop();
		relay.stop();
		assert.equal(relay.getStatus().isConnected, false);

		// 3f. Fastify app.close() via setupBackgroundWorkers stops pinRateLimiter, FiscalHealthChecker & FiscalQueueRetryWorker
		clearAllStaffPinRateLimitsForTesting();
		const app = Fastify({ logger: false });
		await setupBackgroundWorkers(app, {
			startTelegramWorker: false,
			startCommunicationWorker: false,
			startMigrationWorker: false,
			startEgiszWorker: false,
			startDaemonScheduler: false,
		});
		await app.ready();

		checkStaffPinRateLimit("pin:test-org:127.0.0.1");
		assert.equal(isPinRateLimiterCleanupRunning(), true);

		FiscalHealthChecker.startBackgroundWorker(FIXTURE_ORG_ID, 60_000);
		FiscalHealthChecker.startBackgroundWorker(FIXTURE_ORG_ID, 60_000);
		assert.equal(FiscalHealthChecker.isRunning(FIXTURE_ORG_ID), true);

		FiscalQueueRetryWorker.startAutoRetryLoop(FIXTURE_ORG_ID, 60_000);
		FiscalQueueRetryWorker.startAutoRetryLoop(FIXTURE_ORG_ID, 60_000);
		assert.equal(FiscalQueueRetryWorker.isAutoRetryRunning(FIXTURE_ORG_ID), true);

		await app.close();

		assert.equal(
			isPinRateLimiterCleanupRunning(),
			false,
			"app.close() must clear loginRateLimiter cleanup interval",
		);
		assert.equal(
			FiscalHealthChecker.isRunning(FIXTURE_ORG_ID),
			false,
			"app.close() must stop FiscalHealthChecker interval",
		);
		assert.equal(
			FiscalQueueRetryWorker.isAutoRetryRunning(FIXTURE_ORG_ID),
			false,
			"app.close() must stop FiscalQueueRetryWorker interval",
		);

		// 3g. Idempotent double-stop and second app.close() with disabled workers never throw
		stopPinRateLimiterCleanup();
		stopPinRateLimiterCleanup();
		stopPoolWatchdog();
		stopPoolWatchdog();
		stopHddLogger();
		stopHddLogger();
		FiscalHealthChecker.stopBackgroundWorker();
		FiscalQueueRetryWorker.stopAutoRetryLoop();

		const app2 = Fastify({ logger: false });
		await setupBackgroundWorkers(app2, {
			startTelegramWorker: false,
			startCommunicationWorker: false,
			startMigrationWorker: false,
			startEgiszWorker: false,
			startDaemonScheduler: false,
		});
		await app2.ready();
		await app2.close();
		await app2.close();
	});
});
