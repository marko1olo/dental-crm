import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import {
	IN_MEMORY_BLACKLIST_MAX_ENTRIES,
	IN_MEMORY_BLACKLIST_TTL_MS,
	inMemoryBlacklist,
	isPatientBookingBlocked,
	setPatientArchiveStatusInDb,
} from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { cashBoxes, organizations, patients } from "../../db/schema.js";
import {
	getClinicFiscalSettingsFromDb,
	MEMORY_FISCAL_SETTINGS_MAX_ENTRIES,
} from "../../db/settings/clinicFiscalQueries.js";
import { BoundedStringSet } from "../../lib/boundedTtlMap.js";
import { FiscalHealthChecker } from "../../services/fiscalResilience/fiscalHealthChecker.js";
import { FiscalQueueRetryWorker } from "../../services/hardware/queueModules/fiscalQueueWorker.js";
import {
	banModel,
	clearModelHealthMemoryForTests,
	getBannedModels,
	getModelHealthCacheSizeForTests,
	isModelBanned,
	MODEL_HEALTH_MAX_ENTRIES,
} from "../../speech/keys/modelHealthEngine.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("batch455Audit26", 1);
const PATIENT_ID = fixtureUuid("batch455Audit26", 2);
const CASHBOX_ID = fixtureUuid("batch455Audit26", 3);

describe("Batch455 Audit26-RO: bounded caches, fiscal executor, idle eviction, and balanceKopecks DTO", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Batch455 Test Clinic",
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Тестовый Пациент Б455",
				status: "active",
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_ID,
				organizationId: ORG_ID,
				name: "Основная",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 123456n,
			});
		});
	});

	after(async () => {
		inMemoryBlacklist.clear();
		clearModelHealthMemoryForTests();
		FiscalHealthChecker.stopBackgroundWorker();
		FiscalQueueRetryWorker.stopAutoRetryLoop();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. inMemoryBlacklist uses BoundedStringSet (cap 4096, TTL 60s), expires stale entries, and clears on unarchive", async () => {
		assert.equal(IN_MEMORY_BLACKLIST_MAX_ENTRIES, 4096);
		assert.equal(IN_MEMORY_BLACKLIST_TTL_MS, 60_000);
		assert.ok(
			inMemoryBlacklist instanceof BoundedStringSet,
			"inMemoryBlacklist must be a BoundedStringSet instead of an unbounded Set",
		);

		// Verify hard capacity cap
		inMemoryBlacklist.clear();
		for (let i = 0; i < IN_MEMORY_BLACKLIST_MAX_ENTRIES + 12; i += 1) {
			inMemoryBlacklist.add(`org-cap:pat-${i}`);
		}
		assert.equal(inMemoryBlacklist.size, IN_MEMORY_BLACKLIST_MAX_ENTRIES);
		assert.equal(inMemoryBlacklist.has("org-cap:pat-0"), false);
		assert.equal(inMemoryBlacklist.has(`org-cap:pat-${IN_MEMORY_BLACKLIST_MAX_ENTRIES + 11}`), true);
		inMemoryBlacklist.clear();

		// Verify TTL expiry on BoundedStringSet contract
		const shortSet = new BoundedStringSet(4, 25);
		shortSet.add("org-ttl:pat-1");
		assert.equal(shortSet.has("org-ttl:pat-1"), true);
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(shortSet.has("org-ttl:pat-1"), false);

		// Verify unarchive/unblock clears inMemoryBlacklist and PG18 allows booking again
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await setPatientArchiveStatusInDb(ORG_ID, PATIENT_ID, true, "Тестовый Пациент Б455", tx);
		});
		assert.equal(inMemoryBlacklist.has(`${ORG_ID}:${PATIENT_ID}`), true);
		assert.equal(await withFixtureTenant(ORG_ID, async (tx) => isPatientBookingBlocked(ORG_ID, PATIENT_ID, tx)), true);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await setPatientArchiveStatusInDb(ORG_ID, PATIENT_ID, false, "Тестовый Пациент Б455", tx);
		});
		assert.equal(inMemoryBlacklist.has(`${ORG_ID}:${PATIENT_ID}`), false);
		assert.equal(await withFixtureTenant(ORG_ID, async (tx) => isPatientBookingBlocked(ORG_ID, PATIENT_ID, tx)), false);
	});

	it("2. modelHealthByName is strictly capped at MODEL_HEALTH_MAX_ENTRIES (500)", () => {
		clearModelHealthMemoryForTests();
		assert.equal(MODEL_HEALTH_MAX_ENTRIES, 500);

		for (let i = 0; i < MODEL_HEALTH_MAX_ENTRIES + 25; i += 1) {
			banModel(`synth-model-${i}`, 60, "503 overload");
		}
		assert.ok(
			getModelHealthCacheSizeForTests() <= MODEL_HEALTH_MAX_ENTRIES,
			`Expected modelHealth cache <= ${MODEL_HEALTH_MAX_ENTRIES}, got ${getModelHealthCacheSizeForTests()}`,
		);
		assert.equal(isModelBanned("synth-model-0"), false);
		assert.equal(isModelBanned(`synth-model-${MODEL_HEALTH_MAX_ENTRIES + 24}`), true);
		const banned = getBannedModels();
		assert.ok(Object.keys(banned).length <= MODEL_HEALTH_MAX_ENTRIES);
		clearModelHealthMemoryForTests();
	});

	it("3. FiscalHealthChecker invokes customRetryExecutor with kktConfig/orgId and evicts idle workers", async () => {
		const orgTest = fixtureUuid("batch455FiscalExec", 1);
		const executed: Array<{ orgId: string; itemId: string; host?: string | undefined }> = [];
		const statusChecks: Array<{ orgId?: string | undefined; host?: string | undefined }> = [];
		let pendingList: string[] = ["q-item-1", "q-item-2"];

		FiscalHealthChecker.stopBackgroundWorker(orgTest);
		FiscalHealthChecker.startBackgroundWorker(
			orgTest,
			15,
			async (orgId, itemId, opts) => {
				executed.push({ orgId, itemId, host: opts?.kktConfig?.host });
				return {
					success: true,
					status: "printed",
					paymentId: itemId,
					deviceStatus: { online: true, paperOk: true },
				};
			},
			{
				kktConfig: { host: "192.168.10.22", port: 16732 },
				maxIdleTicks: 2,
				statusChecker: async (cfg, orgId) => {
					statusChecks.push({ orgId, host: cfg?.host });
					return { online: true, paperOk: true };
				},
				listPendingItemIds: async () => {
					const current = pendingList;
					pendingList = [];
					return current;
				},
			},
		);

		try {
			await new Promise((r) => setTimeout(r, 95));
			assert.equal(executed.length, 2, "customRetryExecutor must be called for every pending item");
			assert.deepEqual(executed, [
				{ orgId: orgTest, itemId: "q-item-1", host: "192.168.10.22" },
				{ orgId: orgTest, itemId: "q-item-2", host: "192.168.10.22" },
			]);
			assert.ok(statusChecks.length >= 2);
			assert.equal(statusChecks[0]?.orgId, orgTest);
			assert.equal(statusChecks[0]?.host, "192.168.10.22");
			assert.equal(
				FiscalHealthChecker.isRunning(orgTest),
				false,
				"Idle FiscalHealthChecker worker must self-evict after maxIdleTicks empty ticks",
			);
		} finally {
			FiscalHealthChecker.stopBackgroundWorker(orgTest);
		}

		// FiscalQueueRetryWorker idle eviction
		const orgQueue = fixtureUuid("batch455FiscalQueue", 1);
		let flushCalls = 0;
		FiscalQueueRetryWorker.stopAutoRetryLoop(orgQueue);
		FiscalQueueRetryWorker.startAutoRetryLoop(orgQueue, 15, undefined, {
			maxIdleTicks: 2,
			flushFn: async () => {
				flushCalls += 1;
				return { totalProcessed: 0, deviceStatus: { online: true, paperOk: true } };
			},
		});
		try {
			await new Promise((r) => setTimeout(r, 90));
			assert.ok(flushCalls >= 2, `Expected at least 2 flush ticks, got ${flushCalls}`);
			assert.equal(
				FiscalQueueRetryWorker.isAutoRetryRunning(orgQueue),
				false,
				"Idle FiscalQueueRetryWorker loop must self-evict after maxIdleTicks empty ticks",
			);
		} finally {
			FiscalQueueRetryWorker.stopAutoRetryLoop(orgQueue);
		}
	});

	it("4. clinicFiscalQueries DTO exposes balanceKopecks matching balanceRub and memory cache cap", async () => {
		assert.equal(MEMORY_FISCAL_SETTINGS_MAX_ENTRIES, 500);
		const settings = await getClinicFiscalSettingsFromDb(ORG_ID);
		const mainBox = settings.cashBoxes.find((b) => b.id === CASHBOX_ID);
		assert.ok(mainBox, "Main cash box must exist in DTO");
		assert.equal(mainBox.balanceKopecks, 123456);
		assert.equal(mainBox.balanceRub, 1234.56);

		// Verify DB update reflected cleanly
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 50075n })
				.where(eq(cashBoxes.id, CASHBOX_ID));
		});
		const refreshed = await getClinicFiscalSettingsFromDb(ORG_ID);
		const refreshedMain = refreshed.cashBoxes.find((b) => b.id === CASHBOX_ID);
		assert.equal(refreshedMain?.balanceKopecks, 50075);
		assert.equal(refreshedMain?.balanceRub, 500.75);
	});
});
