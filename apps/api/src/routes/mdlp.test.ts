import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { and, eq } from "drizzle-orm";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { mdlpItems, organizations, users } from "../db/schema.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../tests/support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../tests/support/rlsTesterRole.js";
import { createTenantTestApp } from "../tests/support/tenantTestApp.js";
import { signToken } from "../utils/cryptoHelper.js";
import { registerMdlpRoutes } from "./mdlp.js";

function makeUniqueSerial(prefix: string): string {
	const head = prefix.toUpperCase().slice(0, 4);
	return `${head}${crypto.randomBytes(6).toString("hex").toUpperCase()}`.slice(0, 13);
}

describe("MDLP / Chestny Znak API Routes", () => {
	let app: FastifyInstance;
	let clinicHeaders: Record<string, string>;
	let otherClinicHeaders: Record<string, string>;
	const testOrgId = fixtureUuid("mdlpRoutesTest", 1);
	const testUserId = fixtureUuid("mdlpRoutesTest", 2);
	const otherOrgId = fixtureUuid("mdlpRoutesTest", 3);
	const otherUserId = fixtureUuid("mdlpRoutesTest", 4);
	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET ??= "test-auth-token-secret";

		await purgeFixtureOrganizations([testOrgId, otherOrgId]);
		await withFixtureTenant(testOrgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: testOrgId, name: "MDLP Routes Fixture Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: testUserId,
					organizationId: testOrgId,
					fullName: "Тест Администратор А",
					role: "owner",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "owner", isActive: true },
				});
		});
		await withFixtureTenant(otherOrgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: otherOrgId, name: "MDLP Routes Other Fixture Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: otherUserId,
					organizationId: otherOrgId,
					fullName: "Тест Администратор Б",
					role: "owner",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "owner", isActive: true },
				});
		});

		const secret = authTokenSecret();
		const sessionA = await issueStaffSession({
			organizationId: testOrgId,
			user: { id: testUserId, fullName: "Тест Администратор А", role: "owner" },
		});
		const sessionB = await issueStaffSession({
			organizationId: otherOrgId,
			user: { id: otherUserId, fullName: "Тест Администратор Б", role: "owner" },
		});

		clinicHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: testOrgId }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionA.staffToken,
		};
		otherClinicHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: otherOrgId }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionB.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(testUserId, testOrgId);
		invalidateStaffSessionCache(otherUserId, otherOrgId);
		await purgeFixtureOrganizations([testOrgId, otherOrgId]);
		for (const [k, v] of Object.entries(prevEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
	});

	beforeEach(async () => {
		app = createTenantTestApp();
		await registerMdlpRoutes(app);
		await app.ready();
	});

	afterEach(async () => {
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

	test("POST /api/mdlp/batch-disposal records medical care write-off under Schema 531 and blocks double disposal (legacy /dispose is 404)", async () => {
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
			1,
		);
		assert.strictEqual(disposeJson.schemaCode, "531");
		assert(disposeJson.disposalDocument.xmlContent.includes('<health_care_emergency_withdrawal action_id="531">'));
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

			// 3. Token configured + reachable live CRPT health endpoint (/api/v1/users/current with Authorization: token)
			delete process.env.MDLP_SKIP_LIVE_PROBE;
			let observedAuthHeader = "";
			const crptMock = http.createServer((req, res) => {
				observedAuthHeader = req.headers.authorization ?? "";
				if (req.url === "/api/v1/users/current" && observedAuthHeader === "token token-configured-only") {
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
				assert.strictEqual(observedAuthHeader, "token token-configured-only");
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

	test("Removed chairside queue and disposal-act routes return 404 (ROT-061 Wave 2)", async () => {
		const removedRoutes: Array<{ method: "GET" | "POST"; url: string }> = [
			{ method: "GET", url: "/api/mdlp/queue" },
			{ method: "POST", url: "/api/mdlp/queue/add" },
			{ method: "POST", url: "/api/mdlp/queue/remove" },
			{ method: "POST", url: "/api/mdlp/queue/clear" },
			{ method: "POST", url: "/api/mdlp/disposal-act" },
		];
		for (const route of removedRoutes) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: clinicHeaders,
				...(route.method === "POST" ? { payload: {} } : {}),
			});
			assert.strictEqual(res.statusCode, 404, `${route.method} ${route.url} must return 404`);
		}
	});

	test("GET /api/mdlp/items lists scanned items from PostgreSQL", async () => {
		const itemsRes = await app.inject({
			method: "GET",
			url: "/api/mdlp/items?status=all&limit=10",
			headers: clinicHeaders,
		});
		assert.strictEqual(itemsRes.statusCode, 200);
		const json = itemsRes.json();
		assert.strictEqual(json.success, true);
		assert.ok(Array.isArray(json.items));
	});

	test("POST /api/mdlp/batch-disposal route performs batch disposal under Schema 531 (alias /dispose-batch is 404)", async () => {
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
		assert.strictEqual(batchJson.schemaCode, "531");
		assert.strictEqual(batchJson.disposalDocument.actionId, 531);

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

	test("FORCE RLS & spoofed x-organization-id header cannot read or dispose another tenant's MDLP items", async () => {
		const gtin = "03664798000016";
		const serial = makeUniqueSerial("SPLF");
		const sgtin = `${gtin}${serial}`;
		const rawBarcode =
			`01${gtin}21${serial}\x1d91ABCD\x1d92aBcDeFgHiJkLmNoPqRsTuVwXyZ123456789012345678`;

		const unauthSpoof = await app.inject({
			method: "GET",
			url: "/api/mdlp/items?status=all&limit=50",
			headers: { "x-organization-id": testOrgId, organizationid: testOrgId },
		});
		assert.strictEqual(unauthSpoof.statusCode, 401);

		const unauthScan = await app.inject({
			method: "POST",
			url: "/api/mdlp/scan",
			headers: { "x-organization-id": testOrgId, organizationid: testOrgId },
			payload: { rawBarcode, autoRegister: true },
		});
		assert.strictEqual(unauthScan.statusCode, 401);

		const seedScanRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/scan",
			headers: clinicHeaders,
			payload: { rawBarcode, autoRegister: true },
		});
		assert.strictEqual(seedScanRes.statusCode, 200, seedScanRes.body);

		const spoofHeaders = {
			...otherClinicHeaders,
			"x-organization-id": testOrgId,
			organizationid: testOrgId,
		};

		const spoofListRes = await app.inject({
			method: "GET",
			url: "/api/mdlp/items?status=all&limit=50",
			headers: spoofHeaders,
		});
		assert.strictEqual(spoofListRes.statusCode, 200, spoofListRes.body);
		assert.strictEqual(spoofListRes.body.includes(sgtin), false);
		assert.strictEqual(spoofListRes.body.includes(testOrgId), false);

		const spoofDisposeRes = await app.inject({
			method: "POST",
			url: "/api/mdlp/batch-disposal",
			headers: spoofHeaders,
			payload: {
				items: [{ rawBarcode, costRub: 450, reason: "Попытка подмены организации" }],
			},
		});
		assert.strictEqual(spoofDisposeRes.statusCode, 200, spoofDisposeRes.body);

		await withTxLocalRlsTesterRole(
			{ tenantId: testOrgId, selectTables: ["mdlp_items"] },
			async (tx) => {
				const [rowA] = await tx
					.select({
						organizationId: mdlpItems.organizationId,
						status: mdlpItems.status,
					})
					.from(mdlpItems)
					.where(and(eq(mdlpItems.organizationId, testOrgId), eq(mdlpItems.sgtin, sgtin)));
				assert.strictEqual(rowA?.organizationId, testOrgId);
				assert.strictEqual(rowA?.status, "in_stock");
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: otherOrgId, selectTables: ["mdlp_items"] },
			async (tx) => {
				const leaked = await tx
					.select({ id: mdlpItems.id })
					.from(mdlpItems)
					.where(eq(mdlpItems.organizationId, testOrgId));
				assert.strictEqual(leaked.length, 0);
			},
		);
	});
});
