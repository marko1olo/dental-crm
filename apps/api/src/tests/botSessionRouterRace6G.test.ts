import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { collaborativeChatProcessingStates, organizations } from "../db/schema.js";
import { OmnichannelBotEngine } from "../services/bots/OmnichannelBotEngine.js";
import {
	BotSessionRouter,
	toPersistentChatLockUuid,
} from "../services/bots/omnichannel/botSessionRouter.js";
import { ChatLockService } from "../services/communications/ChatLockService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE_NS = "botSessionRouterRace6G";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);

interface Deferred<T> {
	readonly promise: Promise<T>;
	resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
	let resolveFn: (value: T) => void = () => {};
	const promise = new Promise<T>((resolve) => {
		resolveFn = resolve;
	});
	return { promise, resolve: resolveFn };
}

async function cleanupFixture(): Promise<void> {
	await withFixtureTenant(ORG_ID, async (tx) => {
		await tx
			.delete(collaborativeChatProcessingStates)
			.where(eq(collaborativeChatProcessingStates.organizationId, ORG_ID));
	});
	await purgeFixtureOrganizations([ORG_ID]);
}

describe("BotSessionRouter lock queue, epoch guard & anti-phantom (PG18)", { concurrency: 1 }, () => {
	const origAcquireLock = ChatLockService.acquireLock.bind(ChatLockService);
	const origReleaseLock = ChatLockService.releaseLock.bind(ChatLockService);
	const origGetLockStatus = ChatLockService.getLockStatus.bind(ChatLockService);

	before(async () => {
		await cleanupFixture();
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Гонка Блокировок Чата",
			});
		});
	});

	after(async () => {
		ChatLockService.acquireLock = origAcquireLock;
		ChatLockService.releaseLock = origReleaseLock;
		ChatLockService.getLockStatus = origGetLockStatus;
		await cleanupFixture();
	});

	test("Race (a): rapid takeoverChat -> releaseChat serializes acquire before release in PG18", async () => {
		const senderId = "race-takeover-release";
		const chatId = toPersistentChatLockUuid(ORG_ID, "telegram", senderId);
		const router = new BotSessionRouter();
		const acquireEntered = createDeferred<void>();
		const releaseAcquireGate = createDeferred<void>();
		const events: string[] = [];

		ChatLockService.acquireLock = async (params) => {
			events.push(`acquire:start:${params.agentName}`);
			acquireEntered.resolve();
			await releaseAcquireGate.promise;
			const result = await origAcquireLock(params);
			events.push(`acquire:end:${params.agentName}`);
			return result;
		};
		ChatLockService.releaseLock = async (params) => {
			events.push("release:start");
			const result = await origReleaseLock(params);
			events.push("release:end");
			return result;
		};

		try {
			const takeover = router.takeoverChat("telegram", ORG_ID, senderId, "Анна");
			assert.equal(takeover.success, true);
			await acquireEntered.promise;

			const release = router.releaseChat("telegram", ORG_ID, senderId);
			assert.equal(release.success, true);

			// releaseLock must wait behind the in-flight acquireLock
			assert.equal(events.includes("release:start"), false);
			assert.equal(router.isChatIntercepted("telegram", ORG_ID, senderId), false);

			releaseAcquireGate.resolve();
			await router.awaitPendingLocksForTesting();

			assert.deepEqual(events, [
				"acquire:start:Анна",
				"acquire:end:Анна",
				"release:start",
				"release:end",
			]);
			assert.equal(router.getLockQueueSizeForTesting(), 0);

			const dbStatus = await origGetLockStatus({ organizationId: ORG_ID, chatId });
			assert.equal(dbStatus.isLocked, false);
			assert.equal(dbStatus.lockedByAgent, null);
			assert.equal(router.isChatIntercepted("telegram", ORG_ID, senderId), false);
		} finally {
			ChatLockService.acquireLock = origAcquireLock;
			ChatLockService.releaseLock = origReleaseLock;
		}
	});

	test("Race (b): ABA takeover(A) -> release -> takeover(B) leaves chat locked by B in PG18", async () => {
		const senderId = "race-aba";
		const chatId = toPersistentChatLockUuid(ORG_ID, "telegram", senderId);
		const router = new BotSessionRouter();
		const firstAcquireEntered = createDeferred<void>();
		const firstAcquireGate = createDeferred<void>();
		const events: string[] = [];

		ChatLockService.acquireLock = async (params) => {
			events.push(`acquire:${params.agentName}`);
			if (params.agentName === "Анна") {
				firstAcquireEntered.resolve();
				await firstAcquireGate.promise;
			}
			return origAcquireLock(params);
		};
		ChatLockService.releaseLock = async (params) => {
			events.push("release");
			return origReleaseLock(params);
		};

		try {
			router.takeoverChat("telegram", ORG_ID, senderId, "Анна");
			await firstAcquireEntered.promise;
			router.releaseChat("telegram", ORG_ID, senderId);
			router.takeoverChat("telegram", ORG_ID, senderId, "Борис");

			assert.deepEqual(events, ["acquire:Анна"]);
			firstAcquireGate.resolve();
			await router.awaitPendingLocksForTesting();

			assert.deepEqual(events, ["acquire:Анна", "release", "acquire:Борис"]);
			assert.equal(router.getLockQueueSizeForTesting(), 0);

			const info = router.getChatInterceptInfo("telegram", ORG_ID, senderId);
			assert.deepEqual(info, { isIntercepted: true, interceptedBy: "Борис" });

			const dbStatus = await origGetLockStatus({ organizationId: ORG_ID, chatId });
			assert.equal(dbStatus.isLocked, true);
			assert.equal(dbStatus.lockedByAgent, "Борис");
		} finally {
			ChatLockService.acquireLock = origAcquireLock;
			ChatLockService.releaseLock = origReleaseLock;
		}
	});

	test("Race (c1): stale isChatInterceptedAsync read does not resurrect lock after releaseChat", async () => {
		const senderId = "race-stale-async-release";
		const chatId = toPersistentChatLockUuid(ORG_ID, "telegram", senderId);
		const router = new BotSessionRouter();
		const seeded = await origAcquireLock({
			organizationId: ORG_ID,
			chatId,
			agentName: "Анна",
			durationMinutes: 60,
		});
		assert.equal(seeded.success, true);

		const readFinished = createDeferred<void>();
		const returnStaleRead = createDeferred<void>();

		ChatLockService.getLockStatus = async (params) => {
			try {
				const status = await origGetLockStatus(params);
				readFinished.resolve();
				await returnStaleRead.promise;
				return status;
			} catch (err) {
				readFinished.resolve();
				throw err;
			}
		};

		try {
			const checkPromise = router.isChatInterceptedAsync("telegram", ORG_ID, senderId);
			await readFinished.promise;

			router.releaseChat("telegram", ORG_ID, senderId);
			returnStaleRead.resolve();

			const intercepted = await checkPromise;
			assert.equal(intercepted, false);
			assert.equal(router.isChatIntercepted("telegram", ORG_ID, senderId), false);

			await router.awaitPendingLocksForTesting();
			assert.equal(router.getLockQueueSizeForTesting(), 0);

			const dbStatus = await origGetLockStatus({ organizationId: ORG_ID, chatId });
			assert.equal(dbStatus.isLocked, false);
		} finally {
			ChatLockService.getLockStatus = origGetLockStatus;
		}
	});

	test("Race (c2): isChatInterceptedAsync ignores stale PG18 lock while releaseChat is still in-flight", async () => {
		const senderId = "race-inflight-release";
		const chatId = toPersistentChatLockUuid(ORG_ID, "telegram", senderId);
		const router = new BotSessionRouter();
		const seeded = await origAcquireLock({
			organizationId: ORG_ID,
			chatId,
			agentName: "Анна",
			durationMinutes: 60,
		});
		assert.equal(seeded.success, true);

		const releaseEntered = createDeferred<void>();
		const allowReleaseCommit = createDeferred<void>();
		let getStatusCalls = 0;

		ChatLockService.releaseLock = async (params) => {
			releaseEntered.resolve();
			await allowReleaseCommit.promise;
			return origReleaseLock(params);
		};
		ChatLockService.getLockStatus = async (params) => {
			getStatusCalls += 1;
			return origGetLockStatus(params);
		};

		try {
			router.releaseChat("telegram", ORG_ID, senderId);
			await releaseEntered.promise;

			const intercepted = await router.isChatInterceptedAsync("telegram", ORG_ID, senderId);
			assert.equal(intercepted, false);
			assert.equal(getStatusCalls, 0);
			assert.equal(router.isChatIntercepted("telegram", ORG_ID, senderId), false);

			allowReleaseCommit.resolve();
			await router.awaitPendingLocksForTesting();
			assert.equal(router.getLockQueueSizeForTesting(), 0);

			const dbStatus = await origGetLockStatus({ organizationId: ORG_ID, chatId });
			assert.equal(dbStatus.isLocked, false);
		} finally {
			ChatLockService.releaseLock = origReleaseLock;
			ChatLockService.getLockStatus = origGetLockStatus;
		}
	});

	test("Race (c3): stale isChatInterceptedAsync false does not mask concurrent takeoverChat", async () => {
		const senderId = "race-stale-async-takeover";
		const router = new BotSessionRouter();
		const readFinished = createDeferred<void>();
		const returnStaleRead = createDeferred<void>();

		ChatLockService.getLockStatus = async (params) => {
			try {
				const status = await origGetLockStatus(params);
				assert.equal(status.isLocked, false);
				readFinished.resolve();
				await returnStaleRead.promise;
				return status;
			} catch (err) {
				readFinished.resolve();
				throw err;
			}
		};

		try {
			const checkPromise = router.isChatInterceptedAsync("telegram", ORG_ID, senderId);
			await readFinished.promise;

			router.takeoverChat("telegram", ORG_ID, senderId, "Дарья");
			returnStaleRead.resolve();

			assert.equal(await checkPromise, true);
			assert.deepEqual(router.getChatInterceptInfo("telegram", ORG_ID, senderId), {
				isIntercepted: true,
				interceptedBy: "Дарья",
			});

			await router.awaitPendingLocksForTesting();
			assert.equal(router.getLockQueueSizeForTesting(), 0);
		} finally {
			ChatLockService.getLockStatus = origGetLockStatus;
		}
	});

	test("Phantom operator default is removed: empty/blank operatorName is rejected cleanly", async () => {
		const router = new BotSessionRouter();
		const engine = new OmnichannelBotEngine();
		const senderId = "no-phantom-operator";

		const r1 = router.takeoverChat("telegram", ORG_ID, senderId);
		const r2 = router.takeoverChat("telegram", ORG_ID, senderId, "   ");
		const r3 = engine.takeoverChat("telegram", ORG_ID, senderId);

		assert.deepEqual(r1, { success: false, chatId: `telegram:${ORG_ID}:${senderId}`, interceptedBy: "" });
		assert.deepEqual(r2, { success: false, chatId: `telegram:${ORG_ID}:${senderId}`, interceptedBy: "" });
		assert.deepEqual(r3, { success: false, chatId: `telegram:${ORG_ID}:${senderId}`, interceptedBy: "" });
		assert.equal(router.isChatIntercepted("telegram", ORG_ID, senderId), false);
		assert.equal(engine.isChatIntercepted("telegram", ORG_ID, senderId), false);
		assert.equal(router.getLockQueueSizeForTesting(), 0);

		const dbStatus = await origGetLockStatus({
			organizationId: ORG_ID,
			chatId: toPersistentChatLockUuid(ORG_ID, "telegram", senderId),
		});
		assert.equal(dbStatus.isLocked, false);
	});

	test("Failed PG18 lock operation does not stall queue or leak lockQueue entry", async () => {
		const senderId = "race-error-recovery";
		const chatId = toPersistentChatLockUuid(ORG_ID, "telegram", senderId);
		const router = new BotSessionRouter();
		let attempt = 0;

		ChatLockService.acquireLock = async (params) => {
			attempt += 1;
			if (attempt === 1) {
				throw new Error("simulated transient lock error");
			}
			return origAcquireLock(params);
		};

		try {
			router.takeoverChat("telegram", ORG_ID, senderId, "Анна");
			router.releaseChat("telegram", ORG_ID, senderId);
			router.takeoverChat("telegram", ORG_ID, senderId, "Виктор");

			await router.awaitPendingLocksForTesting();
			assert.equal(attempt, 2);
			assert.equal(router.getLockQueueSizeForTesting(), 0);

			const dbStatus = await origGetLockStatus({ organizationId: ORG_ID, chatId });
			assert.equal(dbStatus.isLocked, true);
			assert.equal(dbStatus.lockedByAgent, "Виктор");
		} finally {
			ChatLockService.acquireLock = origAcquireLock;
		}
	});

	test("toPersistentChatLockUuid returns deterministic isolated UUIDs readable across router instances", async () => {
		const senderId = "cross-instance-check";
		const uuidA1 = toPersistentChatLockUuid(ORG_ID, "telegram", senderId);
		const uuidA2 = toPersistentChatLockUuid(ORG_ID, "telegram", senderId);
		const uuidVk = toPersistentChatLockUuid(ORG_ID, "vk", senderId);
		const otherOrg = fixtureUuid(FIXTURE_NS, 2);
		const uuidOtherOrg = toPersistentChatLockUuid(otherOrg, "telegram", senderId);

		assert.match(uuidA1, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		assert.equal(uuidA1, uuidA2);
		assert.notEqual(uuidA1, uuidVk);
		assert.notEqual(uuidA1, uuidOtherOrg);

		const writer = new BotSessionRouter();
		const reader = new BotSessionRouter();
		writer.takeoverChat("telegram", ORG_ID, senderId, "Елена");
		await writer.awaitPendingLocksForTesting();

		assert.equal(await reader.isChatInterceptedAsync("telegram", ORG_ID, senderId), true);
		assert.deepEqual(reader.getChatInterceptInfo("telegram", ORG_ID, senderId), {
			isIntercepted: true,
			interceptedBy: "Елена",
		});
	});
});
