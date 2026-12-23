import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { sql } from "drizzle-orm";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { getRequestIdentity } from "../security/identity.js";
import { mdlpQueueService } from "../services/mdlp/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../tests/support/fixtureOrganizations.js";
import { signToken } from "../utils/cryptoHelper.js";
import { registerMdlpRoutes } from "./mdlp.js";

function makeUniqueSerial(prefix: string): string {
	const head = prefix.toUpperCase().slice(0, 4);
	return `${head}${crypto.randomBytes(6).toString("hex").toUpperCase()}`.slice(0, 13);
}

describe("MDLP / Chestny Znak API Routes", () => {
	let app: FastifyInstance;
	let clinicHeaders: Record<string, string>;
	const testOrgId = fixtureUuid("mdlpRoutesTest", 1);
	const testUserId = fixtureUuid("mdlpRoutesTest", 2);

	before(async () => {
		await purgeFixtureOrganizations([testOrgId]);
		await withFixtureTenant(testOrgId, async (tx) => {
			await tx.execute(
				sql`INSERT INTO organizations (id, name) VALUES (${testOrgId}::uuid, 'MDLP Routes Fixture Clinic') ON CONFLICT (id) DO NOTHING`,
			);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([testOrgId]);
	});

	beforeEach(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.AUTH_TOKEN_SECRET ??= "test-auth-token-secret";

		mdlpQueueService.clearQueue(testOrgId);

		clinicHeaders = {
			"x-dente-clinic-token": signToken(
				{ organizationId: testOrgId, role: "admin", userId: testUserId },
				authTokenSecret(),
			),
			"x-organization-id": testOrgId,
		};

		app = Fastify();
		app.addHook("onRequest", async (request) => {
			const identity = getRequestIdentity(request);
			if (identity?.organizationId) {
				request.tenantId = identity.organizationId;
			}
		});

		await registerMdlpRoutes(app, { allowInMemoryQueueFallback: true });
	});

	afterEach(async () => {
		mdlpQueueService.clearQueue(testOrgId);
		mdlpQueueService.setAllowInMemoryFallback(false);
		await app.close();
	});

	test("POST /api/mdlp/scan parses valid Ultracain DataMatrix and registers item", async () => {
		const gtin = "03664798000016";
		const serial = makeUniqueSerial("SCAN");
		const rawBarcode =
			`01${gtin}21${serial}\x1d91ABCD\x1d92aBcDeFgHiJkLmNoPqRsTuVwXyZ123456789012345678`;

		const response = await app.inject({
			method: "POST",
			url: "/api/mdlp/scan",
			headers: clinicHeaders,
			payload: {
				rawBarcode,
				autoRegister: true,
			},
		});

		assert.strictEqual(response.statusCode, 200);
		const json = response.json();
		assert.strictEqual(json.success, true);
		assert.strictEqual(json.isRegistered, true);
		assert.strictEqual(json.isDisposed, false);
		assert.strictEqual(json.status, "in_stock");
		assert.strictEqual(json.parsed.gtin, gtin);
		assert.strictEqual(json.parsed.serialNumber, serial);
		assert.strictEqual(json.parsed.recognizedDrug?.id, "ultracain-ds-forte");
		assert.strictEqual(json.item.tradeName, "Ультракаин® Д-С форте");
	});

	test("POST /api/mdlp/scan rejects corrupted GTIN checksum with 422", async () => {
		// Bad check digit: 9 instead of 6
		const rawBarcode =
			"0103664798000019211A2B3C4D5E6F7\x1d91ABCD\x1d92aBcDeFgHiJkLmNoPqRsTuVwXyZ123456789012345678";

		const response = await app.inject({
			method: "POST",
			url: "/api/mdlp/scan",
			headers: clinicHeaders,
			payload: {
				rawBarcode,
			},
		});

		assert.strictEqual(response.statusCode, 422);
		const json = response.json();
		assert.strictEqual(json.success, false);
		assert.strictEqual(json.error, "InvalidDataMatrixBarcode");
	});

	test("POST /api/mdlp/scan rejects empty barcode payload with 400", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/mdlp/scan",
			headers: clinicHeaders,
			payload: {
				rawBarcode: "",
			},
		});

		assert.strictEqual(response.statusCode, 400);
	});

	test("POST /api/mdlp/batch-disposal records medical care write-off under Schema 10560 and blocks double disposal (legacy /dispose is 404)", async () => {
		const gtin = "03400930000038";
		const serial = makeUniqueSerial("DISP");
		const sgtin = `${gtin}${serial}`;
		const rawBarcode =
			`01${gtin}21${serial}\x1d91KEYX\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234`;

		const legacyRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/dispose",
			headers: clinicHeaders,
			payload: { rawBarcode },
		});
		assert.strictEqual(legacyRes.statusCode, 404);

		// 1. First scan the item
		await app.inject({
			method: "POST",
			url: "/api/mdlp/scan",
			headers: clinicHeaders,
			payload: { rawBarcode },
		});

		// 2. Batch dispose for patient medical care (Mandate 8v/8aa: batch-only)
		const disposeRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/batch-disposal",
			headers: clinicHeaders,
			payload: {
				items: [
					{
						rawBarcode,
						series: "SER-2026-X",
						costRub: 420.0,
						reason: "Анестезия при лечении пульпита зуба 2.6",
					},
				],
			},
		});

		assert.strictEqual(disposeRes.statusCode, 200);
		const disposeJson = disposeRes.json();
		assert.strictEqual(disposeJson.success, true);
		assert.strictEqual(disposeJson.disposedCount, 1);
		assert.strictEqual(disposeJson.items[0].status, "disposed");
		assert.strictEqual(
			disposeJson.disposalDocument.withdrawalType,
			13,
		);
		assert(disposeJson.disposalDocument.xmlContent.includes('<withdrawal action_id="10560">'));
		assert(disposeJson.disposalDocument.xmlContent.includes(`<sgtin>${sgtin}</sgtin>`));

		// 3. Repeat disposal of the same SGTIN MUST be blocked with 400 BatchDisposalError
		const repeatDisposeRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/batch-disposal",
			headers: clinicHeaders,
			payload: {
				items: [
					{
						rawBarcode,
						series: "SER-2026-X",
						costRub: 420.0,
						reason: "Повторная попытка списания",
					},
				],
			},
		});
		assert.strictEqual(repeatDisposeRes.statusCode, 400);
		const repeatDisposeJson = repeatDisposeRes.json();
		assert.strictEqual(repeatDisposeJson.error, "BatchDisposalError");
		assert.match(String(repeatDisposeJson.message), /Повторное выбытие заблокировано/);
		assert.ok(String(repeatDisposeJson.message).includes(sgtin));
	});

	test("GET /api/mdlp/status returns honest gateway connection status without false online when unverified or unreachable", async () => {
		const prevToken = process.env.MDLP_CLIENT_TOKEN;
		const prevUrl = process.env.CRPT_API_URL;
		const prevSkip = process.env.MDLP_SKIP_LIVE_PROBE;

		try {
			// 1. Offline autonomous (no token, no registrar)
			delete process.env.MDLP_CLIENT_TOKEN;
			delete process.env.CRPT_API_KEY;
			delete process.env.CRPT_API_URL;
			delete process.env.MDLP_API_URL;
			const offlineRes = await app.inject({
				method: "GET",
				url: "/api/mdlp/status",
				headers: clinicHeaders,
			});
			assert.strictEqual(offlineRes.statusCode, 200);
			const offlineJson = offlineRes.json();
			assert.strictEqual(offlineJson.success, true);
			assert.strictEqual(offlineJson.status, "offline");
			assert.strictEqual(offlineJson.isConnected, false);
			assert.strictEqual(offlineJson.verificationStatus, "not_configured");
			assert(typeof offlineJson.registeredItemsCount === "number");
			assert(typeof offlineJson.disposedItemsCount === "number");
			assert(typeof offlineJson.pendingQueueCount === "number");

			// 2. Token configured without verified gateway -> MUST NOT report "online" / isConnected: true
			process.env.MDLP_CLIENT_TOKEN = "token-configured-only";
			process.env.MDLP_SKIP_LIVE_PROBE = "1";
			const unverifiedRes = await app.inject({
				method: "GET",
				url: "/api/mdlp/status",
				headers: clinicHeaders,
			});
			assert.strictEqual(unverifiedRes.statusCode, 200);
			const unverifiedJson = unverifiedRes.json();
			assert.strictEqual(unverifiedJson.status, "degraded");
			assert.strictEqual(unverifiedJson.isConnected, false);
			assert.strictEqual(unverifiedJson.verificationStatus, "configured_unverified");

			// 3. Token configured + reachable live CRPT health endpoint -> online + verified
			delete process.env.MDLP_SKIP_LIVE_PROBE;
			const crptMock = http.createServer((req, res) => {
				if (req.url?.includes("/auth/users/current")) {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ user_id: "clinic-user-1" }));
					return;
				}
				res.writeHead(404);
				res.end();
			});
			await new Promise<void>((resolve) => crptMock.listen(0, "127.0.0.1", resolve));
			const addr = crptMock.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			try {
				process.env.CRPT_API_URL = `http://127.0.0.1:${port}/api/v1`;
				const liveRes = await app.inject({
					method: "GET",
					url: "/api/mdlp/status",
					headers: clinicHeaders,
				});
				assert.strictEqual(liveRes.statusCode, 200);
				const liveJson = liveRes.json();
				assert.strictEqual(liveJson.status, "online");
				assert.strictEqual(liveJson.isConnected, true);
				assert.strictEqual(liveJson.verificationStatus, "verified");
			} finally {
				crptMock.close();
			}
		} finally {
			if (prevToken !== undefined) process.env.MDLP_CLIENT_TOKEN = prevToken;
			else delete process.env.MDLP_CLIENT_TOKEN;
			if (prevUrl !== undefined) process.env.CRPT_API_URL = prevUrl;
			else delete process.env.CRPT_API_URL;
			if (prevSkip !== undefined) process.env.MDLP_SKIP_LIVE_PROBE = prevSkip;
			else delete process.env.MDLP_SKIP_LIVE_PROBE;
		}
	});

	test("Removed 0-caller GET /api/mdlp/catalog/anesthetics returns 404", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/mdlp/catalog/anesthetics",
			headers: clinicHeaders,
		});

		assert.strictEqual(response.statusCode, 404);
	});

	test("MDLP Queue workflow: add, list, remove, batch dispose under Schema 10560", async () => {
		const gtin1 = "03664798000016";
		const serial1 = makeUniqueSerial("QUE1");
		const raw1 =
			`01${gtin1}21${serial1}\x1d17280531\x1d10LOT1\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234`;
		const gtin2 = "03400930000014";
		const serial2 = makeUniqueSerial("QUE2");
		const raw2 =
			`01${gtin2}21${serial2}\x1d17280531\x1d10LOT2\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234`;
		const docNum = `BATCH-TEST-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

		// 1. Add to queue
		const addRes1 = await app.inject({
			method: "POST",
			url: "/api/mdlp/queue/add",
			headers: clinicHeaders,
			payload: { rawBarcode: raw1, costRub: 450 },
		});
		assert.strictEqual(addRes1.statusCode, 200);
		assert.strictEqual(addRes1.json().success, true);

		const addRes2 = await app.inject({
			method: "POST",
			url: "/api/mdlp/queue/add",
			headers: clinicHeaders,
			payload: { rawBarcode: raw2, costRub: 420 },
		});
		assert.strictEqual(addRes2.statusCode, 200);

		// 2. Get queue
		const queueRes = await app.inject({
			method: "GET",
			url: "/api/mdlp/queue",
			headers: clinicHeaders,
		});
		assert.strictEqual(queueRes.statusCode, 200);
		const queueJson = queueRes.json();
		assert.strictEqual(queueJson.items.length, 2);
		assert.strictEqual(queueJson.stats.totalCount, 2);
		assert.strictEqual(queueJson.stats.totalCostRub, 870);

		// 3. Batch dispose from queue via canonical route
		const batchRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/batch-disposal",
			headers: clinicHeaders,
			payload: {
				useQueue: true,
				docNum,
				docDate: "2026-08-25",
			},
		});

		assert.strictEqual(batchRes.statusCode, 200);
		const batchJson = batchRes.json();
		assert.strictEqual(batchJson.success, true);
		assert.strictEqual(batchJson.disposedCount, 2);
		assert.strictEqual(batchJson.disposalDocument.actionId, 10560);
		assert(batchJson.disposalDocument.xmlContent.includes(`<doc_num>${docNum}</doc_num>`));

		// 4. Queue should now be empty
		const emptyQueueRes = await app.inject({
			method: "GET",
			url: "/api/mdlp/queue",
			headers: clinicHeaders,
		});
		assert.strictEqual(emptyQueueRes.json().items.length, 0);
	});

	test("POST /api/mdlp/disposal-act generates Senior Nurse Write-off Act", async () => {
		const gtin = "03664798000016";
		const serial = makeUniqueSerial("ACT1");
		const raw =
			`01${gtin}21${serial}\x1d17280531\x1d10LOT2026\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234`;
		await app.inject({
			method: "POST",
			url: "/api/mdlp/queue/add",
			headers: clinicHeaders,
			payload: { rawBarcode: raw, costRub: 450 },
		});

		const actRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/disposal-act",
			headers: clinicHeaders,
			payload: {
				useQueue: true,
				actNumber: "СПИС-API-01",
				seniorNurseName: "Иванова Е.В.",
			},
		});

		assert.strictEqual(actRes.statusCode, 200);
		const actJson = actRes.json();
		assert.strictEqual(actJson.success, true);
		assert.strictEqual(actJson.actData.actNumber, "СПИС-API-01");
		assert(actJson.html.includes("АКТ СПИСАНИЯ ЛЕКАРСТВЕННЫХ ПРЕПАРАТОВ"));
		assert(actJson.html.includes("Иванова Е.В."));
	});

	test("POST /api/mdlp/batch-disposal route alias performs identical batch disposal under Schema 10560", async () => {
		const gtin = "03664798000016";
		const serial = makeUniqueSerial("BDIS");
		const raw =
			`01${gtin}21${serial}\x1d17280531\x1d10LOTX\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234`;
		const docNum = `АКТ-ВЫБЫТИЕ-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
		const batchRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/batch-disposal",
			headers: clinicHeaders,
			payload: {
				items: [{ rawBarcode: raw, costRub: 450, reason: "Медицинское применение" }],
				docNum,
				docDate: "2026-08-25",
			},
		});

		assert.strictEqual(batchRes.statusCode, 200);
		const batchJson = batchRes.json();
		assert.strictEqual(batchJson.success, true);
		assert.strictEqual(batchJson.disposedCount, 1);
		assert.strictEqual(batchJson.disposalDocument.actionId, 10560);

		const removedAliasRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/dispose-batch",
			headers: clinicHeaders,
			payload: {
				items: [{ rawBarcode: raw, costRub: 450, reason: "Дубль маршрута" }],
			},
		});
		assert.strictEqual(removedAliasRes.statusCode, 404);
	});
});
