import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { organizations, users } from "../../db/schema.js";
import {
	createDefaultLanFiscalSagaTransport,
	registerV3F1F2FiscalAndFleetRoutes,
} from "../../routes/fiscal/v3F1F2FiscalAndFleetRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const FORBIDDEN_RAW_EN_RE =
	/ATOL request UUID returned 404|Live KKT adapter not configured|Shtrikh-M direct correction|FN archive shows no new|Live KKT probe did not match|Receipt dispatch aborted before send|ATOL probe returned status|HTTP 404|UUID|ATOL/i;
const FORBIDDEN_LEAK_RE = /ECONNREFUSED|stack|SELECT\s+|INSERT\s+|postgres|clinic_tax_profiles/i;

const TEST_SECRET = "test-secret-batch23-fiscal-ru-synthetic-only";
const ORG_A = fixtureUuid("batch23FiscalRussianErrors6G", 1);
const ORG_B = fixtureUuid("batch23FiscalRussianErrors6G", 2);
const ADMIN_A = fixtureUuid("batch23FiscalRussianErrors6G", 11);
const DOCTOR_A = fixtureUuid("batch23FiscalRussianErrors6G", 12);
const SESSION_ADMIN_A = fixtureUuid("batch23FiscalRussianErrors6G", 21);
const SESSION_DOCTOR_A = fixtureUuid("batch23FiscalRussianErrors6G", 22);

describe("Batch23: Fiscal saga Russian error messages & negative HTTP RBAC/Zod/422 guards", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let clinicTokenB = "";
	let adminTokenA = "";
	let doctorTokenA = "";
	const prevSecret = process.env.AUTH_TOKEN_SECRET;
	const prevNodeEnv = process.env.NODE_ENV;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника Батч23-А", inn: "7701000231" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: ADMIN_A,
						organizationId: ORG_A,
						fullName: "Админ Б23",
						role: "admin",
						passwordHash: "synthetic-hash-b23",
						currentSessionId: SESSION_ADMIN_A,
						isActive: true,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Врач Б23",
						role: "doctor",
						passwordHash: "synthetic-hash-b23",
						currentSessionId: SESSION_DOCTOR_A,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Клиника Батч23-Б", inn: "7701000232" })
				.onConflictDoNothing();
		});

		clinicTokenA = signToken(
			{ organizationId: ORG_A, clinicName: "Клиника Батч23-А", type: "clinic_session" },
			TEST_SECRET,
		);
		clinicTokenB = signToken(
			{ organizationId: ORG_B, clinicName: "Клиника Батч23-Б", type: "clinic_session" },
			TEST_SECRET,
		);
		adminTokenA = signToken(
			{
				userId: ADMIN_A,
				organizationId: ORG_A,
				role: "admin",
				sessionId: SESSION_ADMIN_A,
				type: "staff_session",
			},
			TEST_SECRET,
		);
		doctorTokenA = signToken(
			{
				userId: DOCTOR_A,
				organizationId: ORG_A,
				role: "doctor",
				sessionId: SESSION_DOCTOR_A,
				type: "staff_session",
			},
			TEST_SECRET,
		);

		app = await createIdempotentTenantTestApp();
		registerV3F1F2FiscalAndFleetRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevSecret;
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		resetAuthSecretCacheForTests();
	});

	test("sendReceipt returns calm Russian errorMessage when aborted, emulator, or shtrikh_m_tcp", async () => {
		const prevModel = process.env.KKT_MODEL;
		const transport = createDefaultLanFiscalSagaTransport();
		try {
			const abortedController = new AbortController();
			abortedController.abort();
			const abortedRes = await transport.sendReceipt({
				externalRequestId: "01945000-0000-7000-8000-000000000001",
				operationType: "sell_correction",
				totalKopecks: 100_000,
				payload: {},
				signal: abortedController.signal,
			});
			assert.equal(abortedRes.status, "unknown_timeout");
			assert.equal(abortedRes.errorCode, "KKT_ABORT_TIMEOUT");
			assert.ok(abortedRes.errorMessage?.includes("Оплата сохранена"));
			assert.equal(FORBIDDEN_RAW_EN_RE.test(abortedRes.errorMessage ?? ""), false);

			process.env.KKT_MODEL = "emulator";
			const emuRes = await transport.sendReceipt({
				externalRequestId: "01945000-0000-7000-8000-000000000002",
				operationType: "sell_correction",
				totalKopecks: 100_000,
				payload: {},
				signal: new AbortController().signal,
			});
			assert.equal(emuRes.status, "rejected_pre_fiscal");
			assert.equal(emuRes.errorCode, "NO_LIVE_KKT_CONFIGURED");
			assert.ok(emuRes.errorMessage?.includes("Оплата сохранена"));
			assert.equal(FORBIDDEN_RAW_EN_RE.test(emuRes.errorMessage ?? ""), false);

			process.env.KKT_MODEL = "shtrikh_m_tcp";
			const shtrikhRes = await transport.sendReceipt({
				externalRequestId: "01945000-0000-7000-8000-000000000003",
				operationType: "sell_correction",
				totalKopecks: 100_000,
				payload: {},
				signal: new AbortController().signal,
			});
			assert.equal(shtrikhRes.status, "rejected_pre_fiscal");
			assert.equal(shtrikhRes.errorCode, "SHTRIKH_DIRECT_CORRECTION_REQUIRES_QUEUE");
			assert.ok(shtrikhRes.errorMessage?.includes("оплата сохранена"));
			assert.equal(FORBIDDEN_RAW_EN_RE.test(shtrikhRes.errorMessage ?? ""), false);
		} finally {
			if (prevModel === undefined) delete process.env.KKT_MODEL;
			else process.env.KKT_MODEL = prevModel;
		}
	});

	test("probeUnknownReceipt returns Russian errorMessage on ATOL 404, ambiguous status, and emulator fallback", async () => {
		const prevModel = process.env.KKT_MODEL;
		const prevHost = process.env.KKT_LAN_HOST;
		const prevPort = process.env.KKT_LAN_PORT;
		let respondCode = 404;

		const server = http.createServer((_req, res) => {
			res.writeHead(respondCode, { "Content-Type": "application/json" });
			res.end(respondCode === 404 ? "" : JSON.stringify({ results: [{ status: "wait" }] }));
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");

		try {
			const transport = createDefaultLanFiscalSagaTransport();
			process.env.KKT_MODEL = "atol_web_server";
			process.env.KKT_LAN_HOST = "127.0.0.1";
			process.env.KKT_LAN_PORT = String(addr.port);

			const notFoundRes = await transport.probeUnknownReceipt({
				externalRequestId: "01945000-0000-7000-8000-000000000004",
				expectedFnSerial: null,
				lastKnownFdBeforeSend: 10,
				payloadSha256: "abc",
				receiptTotalKopecks: 100_000,
				signal: new AbortController().signal,
			});
			assert.equal(notFoundRes.outcome, "not_written_safe_to_retry");
			assert.ok(notFoundRes.errorMessage?.includes("не найден на кассе"));
			assert.equal(FORBIDDEN_RAW_EN_RE.test(notFoundRes.errorMessage ?? ""), false);

			respondCode = 200;
			const waitRes = await transport.probeUnknownReceipt({
				externalRequestId: "01945000-0000-7000-8000-000000000005",
				expectedFnSerial: null,
				lastKnownFdBeforeSend: 10,
				payloadSha256: "abc",
				receiptTotalKopecks: 100_000,
				signal: new AbortController().signal,
			});
			assert.equal(waitRes.outcome, "still_pending_ambiguous");
			assert.ok(waitRes.errorMessage?.includes("оплата сохранена"));
			assert.equal(FORBIDDEN_RAW_EN_RE.test(waitRes.errorMessage ?? ""), false);

			process.env.KKT_MODEL = "emulator";
			const fallbackRes = await transport.probeUnknownReceipt({
				externalRequestId: "01945000-0000-7000-8000-000000000006",
				expectedFnSerial: null,
				lastKnownFdBeforeSend: 10,
				payloadSha256: "abc",
				receiptTotalKopecks: 100_000,
				signal: new AbortController().signal,
			});
			assert.equal(fallbackRes.outcome, "still_pending_ambiguous");
			assert.ok(fallbackRes.errorMessage?.includes("оплата сохранена"));
			assert.equal(FORBIDDEN_RAW_EN_RE.test(fallbackRes.errorMessage ?? ""), false);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			if (prevModel === undefined) delete process.env.KKT_MODEL;
			else process.env.KKT_MODEL = prevModel;
			if (prevHost === undefined) delete process.env.KKT_LAN_HOST;
			else process.env.KKT_LAN_HOST = prevHost;
			if (prevPort === undefined) delete process.env.KKT_LAN_PORT;
			else process.env.KKT_LAN_PORT = prevPort;
		}
	});

	test("HTTP negative guards preserve 403 RBAC/BOLA, 400 strict Zod, and 422 window errors without leaks", async () => {
		const rbacRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/tax-profiles",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				taxSystem: "osn",
				usnVatRegime: "none",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_20",
				effectiveFrom: "2026-01-01",
			},
		});
		assert.equal(rbacRes.statusCode, 403);
		assert.equal(FORBIDDEN_LEAK_RE.test(rbacRes.payload), false);

		const crossOrgRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/tax-profiles",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenB,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				taxSystem: "osn",
				usnVatRegime: "none",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_20",
				effectiveFrom: "2026-01-01",
			},
		});
		assert.equal(crossOrgRes.statusCode, 403);
		assert.equal(FORBIDDEN_LEAK_RE.test(crossOrgRes.payload), false);

		const strictRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/tax-profiles",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				taxSystem: "osn",
				usnVatRegime: "none",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_20",
				effectiveFrom: "2026-01-01",
				unexpectedField: true,
			},
		});
		assert.equal(strictRes.statusCode, 400);
		assert.equal(FORBIDDEN_LEAK_RE.test(strictRes.payload), false);

		const invalidWindowRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/tax-profiles",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				taxSystem: "osn",
				usnVatRegime: "none",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_20",
				effectiveFrom: "2026-06-01",
				effectiveTo: "2026-01-01",
			},
		});
		assert.equal(invalidWindowRes.statusCode, 422);
		assert.equal(FORBIDDEN_LEAK_RE.test(invalidWindowRes.payload), false);
		const invalidWindowBody: unknown = JSON.parse(invalidWindowRes.payload);
		assert.ok(
			invalidWindowBody &&
				typeof invalidWindowBody === "object" &&
				Reflect.get(invalidWindowBody, "error") === "INVALID_TAX_PROFILE_WINDOW",
		);
	});
});
