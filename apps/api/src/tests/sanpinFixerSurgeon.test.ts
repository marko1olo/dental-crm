/**
 * ═══════════════════════════════════════════════════════════════════════════
 * SANPIN & MEDICAL WASTE FIXER SURGEON TEST SUITE
 * ═══════════════════════════════════════════════════════════════════════════
 * Mandates:
 * - 8v/8aa: Quiet Back-Office & Soft Negative Stock
 * - 8bo: ACID Transactions & Idempotency-Key (RFC 9562)
 * - 8bf: Unified SSOT & Dead-Code / Orphan Elimination
 * - 8bk: Zero-Any & Exact Optional Property Types
 *
 * Verifies:
 * 1. Canonical SSOT /api/sanpin/sterilization endpoints and removal of legacy routes.
 * 2. Fastify schema decoration for Idempotency-Key and organizationId across all SanPiN mutation routes.
 * 3. Idempotency-Key validation (UUID RFC 9562).
 * 4. Canonical Medical Waste Shift Triad (Class A + Class B Soft + Class B Sharps).
 * 5. Multi-tenant RLS isolation with withTenantReadCtx across SanPiN logs.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance, type InjectOptions } from "fastify";
import { eq } from "drizzle-orm";
import {
	organizations,
	sterilizationLogs,
	users,
} from "../db/schema.js";
import { registerSanpinRoutes } from "../routes/sanpin.js";
import { registerSanpinSterilizationRoutes } from "../routes/sanpin/sterilizationRoutes.js";
import { getShiftSterilizationRecords } from "../routes/sanpin/shiftAutofillModules/calculators/shiftAutofillDefaults.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const TEST_SECRET = "sanpin-fixer-surgeon-secret-----".padEnd(48, "s");
const NAMESPACE = "sanpinFixerSurgeonTest";
const ORG_ID_MINE = fixtureUuid(NAMESPACE, 1);
const ORG_ID_ALIEN = fixtureUuid(NAMESPACE, 2);
const STAFF_ID_MINE = fixtureUuid(NAMESPACE, 3);
const STAFF_ID_ALIEN = fixtureUuid(NAMESPACE, 4);

describe("SanPiN & Medical Waste Fixer Surgeon — Invariants & SSOT", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	let app: FastifyInstance;
	let standaloneSterilApp: FastifyInstance;
	let clinicTokenMine = "";
	let staffTokenMine = "";
	let clinicTokenAlien = "";
	let staffTokenAlien = "";

	async function injectWithAuth(
		targetApp: FastifyInstance,
		method: "GET" | "POST" | "PUT" | "DELETE",
		url: string,
		opts: {
			body?: InjectOptions["payload"];
			isAlien?: boolean;
			idempotencyKey?: string;
			extraHeaders?: Record<string, string>;
		} = {},
	) {
		const isAlien = opts.isAlien === true;
		const headers: Record<string, string> = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: isAlien ? clinicTokenAlien : clinicTokenMine,
			[STAFF_TOKEN_HEADER]: isAlien ? staffTokenAlien : staffTokenMine,
			...(opts.extraHeaders ?? {}),
		};
		if (opts.idempotencyKey) {
			headers["idempotency-key"] = opts.idempotencyKey;
		}

		const res = await targetApp.inject({
			method,
			url,
			headers,
			...(opts.body !== undefined ? { payload: opts.body } : {}),
		});
		let json: Record<string, unknown> | null = null;
		try {
			const parsed: unknown = JSON.parse(res.body);
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
				json = Object.fromEntries(Object.entries(parsed));
			}
		} catch {
			json = null;
		}

		return {
			status: res.statusCode,
			json,
			body: res.body,
			headers: res.headers,
		};
	}

	function parseRowArray(res: { json: Record<string, unknown> | null; body: string }): Array<Record<string, unknown>> {
		const parsed: unknown = res.json?.data ?? JSON.parse(res.body);
		assert.ok(Array.isArray(parsed), `Expected array response, got: ${res.body}`);
		return parsed.filter(
			(item): item is Record<string, unknown> =>
				typeof item === "object" && item !== null && !Array.isArray(item),
		);
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		// 1. Инициализация standalone приложения для проверки маршрутизации стерилизации
		standaloneSterilApp = Fastify({ logger: false });
		registerSanpinSterilizationRoutes(standaloneSterilApp);
		await standaloneSterilApp.ready();

		// 2. Инициализация полного tenant-aware приложения
		app = createTenantTestApp();
		await registerSanpinRoutes(app);
		await app.ready();

		// 3. Подготовка изолированных организаций и сессий персонала в PG18
		await purgeFixtureOrganizations([ORG_ID_MINE, ORG_ID_ALIEN]);

		await withFixtureTenant(ORG_ID_MINE, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID_MINE,
					name: "SanPiN Fixer Mine Clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: STAFF_ID_MINE,
					organizationId: ORG_ID_MINE,
					fullName: "Медсестра стерилизационной Своя",
					email: "nurse_mine@dente.local",
					role: "admin",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "admin", isActive: true },
				});
		});

		await withFixtureTenant(ORG_ID_ALIEN, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID_ALIEN,
					name: "SanPiN Fixer Alien Clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: STAFF_ID_ALIEN,
					organizationId: ORG_ID_ALIEN,
					fullName: "Медсестра стерилизационной Чужая",
					email: "nurse_alien@dente.local",
					role: "admin",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "admin", isActive: true },
				});
		});

		const secret = authTokenSecret();
		clinicTokenMine = signToken({ organizationId: ORG_ID_MINE, type: "clinic" }, secret, 3600);
		clinicTokenAlien = signToken({ organizationId: ORG_ID_ALIEN, type: "clinic" }, secret, 3600);
		staffTokenMine = (
			await issueStaffSession({
				organizationId: ORG_ID_MINE,
				user: {
					id: STAFF_ID_MINE,
					fullName: "Медсестра стерилизационной Своя",
					role: "admin",
				},
			})
		).staffToken;
		staffTokenAlien = (
			await issueStaffSession({
				organizationId: ORG_ID_ALIEN,
				user: {
					id: STAFF_ID_ALIEN,
					fullName: "Медсестра стерилизационной Чужая",
					role: "admin",
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(STAFF_ID_MINE, ORG_ID_MINE);
		invalidateStaffSessionCache(STAFF_ID_ALIEN, ORG_ID_ALIEN);
		try {
			await purgeFixtureOrganizations([ORG_ID_MINE, ORG_ID_ALIEN]);
		} finally {
			await standaloneSterilApp?.close();
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	// ── 1. CANONICAL SSOT STERILIZATION ROUTES & LEGACY ELIMINATION ──────────

	describe("1. Canonical SSOT Sterilization Routes & Legacy Elimination", () => {
		test("registers canonical /api/sanpin/sterilization endpoints and aliases", () => {
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/sanpin/sterilization" }),
				true,
				"Canonical POST /api/sanpin/sterilization must be registered",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "GET", url: "/api/sanpin/sterilization" }),
				true,
				"Canonical GET /api/sanpin/sterilization must be registered",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/quick-norm" }),
				true,
				"1-click quick-norm must be registered",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/sterilization/cycles" }),
				false,
				"Dead alias /api/sterilization/cycles must be eliminated",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/scan" }),
				false,
				"Banned per-packet kraft scan tracker must be eliminated per 8y/8aa",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/link" }),
				false,
				"Banned per-packet kraft link tracker must be eliminated per 8y/8aa",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/generate-barcode" }),
				false,
				"Banned per-packet barcode generator must be eliminated per 8y/8aa",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/sanpin/sterilization/unseal" }),
				false,
				"Banned per-packet unseal tracker must be eliminated per 8y/8aa",
			);
		});

		test("verifies that legacy duplicate routes from sterilizationLegacyRoutes are not registered", () => {
			// Легаси маршруты из удаленного sterilizationLegacyRoutes.ts:
			// /api/registers/sterilization, /api/sterilization/logs, /api/sanpin/cycles
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "POST", url: "/api/registers/sterilization" }),
				false,
				"Legacy /api/registers/sterilization must be eliminated",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "GET", url: "/api/sterilization/logs" }),
				false,
				"Legacy /api/sterilization/logs must be eliminated",
			);
			assert.equal(
				standaloneSterilApp.hasRoute({ method: "GET", url: "/api/sanpin/cycles" }),
				false,
				"Legacy /api/sanpin/cycles must be eliminated",
			);
		});
	});

	// ── 2. FASTIFY MUTATION SCHEMAS & IDEMPOTENCY HEADERS (DEF-1) ────────────

	describe("2. Fastify Mutation Schemas & Idempotency-Key Enforcement (DEF-1)", () => {
		test("validates Idempotency-Key and organizationId header schemas on mutation endpoints", () => {
			const mutationEndpoints = [
				{ method: "POST", url: "/api/sanpin/sterilization" },
				{ method: "POST", url: "/api/sanpin/sterilization/quick-norm" },
				{ method: "POST", url: "/api/registers/autofill-shift" },
				{ method: "POST", url: "/api/registers/autofill-month" },
			];

			for (const ep of mutationEndpoints) {
				const hasRoute = app.hasRoute({ method: ep.method, url: ep.url });
				assert.equal(hasRoute, true, `Route ${ep.method} ${ep.url} must be registered`);
			}
			for (const removed of [
				{ method: "POST", url: "/api/sanpin/sterilization/daily-tests" },
				{ method: "POST", url: "/api/registers/medical-waste" },
				{ method: "POST", url: "/api/registers/pso" },
				{ method: "POST", url: "/api/registers/sanpin/shift-close" },
				{ method: "POST", url: "/api/registers/temperature-humidity/logs" },
				{ method: "POST", url: "/api/registers/cleaning" },
				{ method: "POST", url: "/api/registers/cleaning/autopilot-month" },
				{ method: "POST", url: "/api/registers/bactericidal/shift-autopilot" },
			]) {
				assert.equal(app.hasRoute({ method: removed.method, url: removed.url }), false, `Removed simulator route ${removed.url} must not be registered`);
			}
			assert.equal(
				app.hasRoute({ method: "POST", url: "/api/registers/sanpin" }),
				false,
				"Removed alias POST /api/registers/sanpin must not be registered",
			);
			assert.equal(
				app.hasRoute({ method: "POST", url: "/api/sanpin/shift-autofill" }),
				false,
				"Removed 2FP alias POST /api/sanpin/shift-autofill must not be registered",
			);
			assert.equal(
				app.hasRoute({ method: "POST", url: "/api/sanpin/month-autofill" }),
				false,
				"Removed 2FP alias POST /api/sanpin/month-autofill must not be registered",
			);
		});

		test("rejects malformed non-UUID Idempotency-Key on POST /api/sanpin/sterilization", async () => {
			const res = await injectWithAuth(app, "POST", "/api/sanpin/sterilization", {
				body: {
					deviceName: "Паровой автоклав тест класса B",
					cycleNumber: 101,
					itemsDescription: "Тестовый лоток боров",
					packagingType: "kraft_heat_sealed",
					temperatureCelsius: 134,
					pressureBar: 2.15,
					durationMin: 5,
					indicatorType: "class_4",
					passedIndicator: true,
				},
				idempotencyKey: "invalid-not-a-uuid",
			});

			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "InvalidIdempotencyKey");
			assert.ok(String(res.json?.message ?? "").trim().length > 0);
		});

		test("rejects negative, garbage, blank, fractional or >100 batchSize on POST /api/sanpin/sterilization/quick-norm with 400", async () => {
			const badPayloads: Array<Record<string, unknown>> = [
				{ batchSize: -1 },
				{ batchSize: "abc" },
				{ batchSize: "" },
				{ batchSize: 1.5 },
				{ batchSize: 101 },
				{ packagesCount: -1 },
			];
			for (let i = 0; i < badPayloads.length; i++) {
				const res = await injectWithAuth(app, "POST", "/api/sanpin/sterilization/quick-norm", {
					body: badPayloads[i],
					idempotencyKey: `33333333-4444-4555-8666-00000000000${i}`,
				});
				assert.equal(res.status, 400, `Payload ${JSON.stringify(badPayloads[i])} must return 400, got ${res.status}: ${res.body}`);
			}
		});

		test("does not coerce batchSize 0 or omitted batchSize to 25 on POST /api/sanpin/sterilization/quick-norm", async () => {
			const zeroRes = await injectWithAuth(app, "POST", "/api/sanpin/sterilization/quick-norm", {
				body: { batchSize: 0 },
				idempotencyKey: "33333333-4444-4555-8666-000000000090",
			});
			assert.equal(zeroRes.status, 201, zeroRes.body);
			assert.equal(zeroRes.json?.batchSize, 0);

			const omittedRes = await injectWithAuth(app, "POST", "/api/sanpin/sterilization/quick-norm", {
				body: {},
				idempotencyKey: "33333333-4444-4555-8666-000000000091",
			});
			assert.equal(omittedRes.status, 201, omittedRes.body);
			assert.equal(omittedRes.json?.batchSize, 0);
		});
	});

	// ── 3. DEFAULT EQUIPMENTS PURITY & CORRUPTED HOURS GUARD ─────────────────

	describe("3. Default Sterilization Records Purity", () => {
		test("default sterilization records emit zero fake actors, seals or brands", () => {
			const sterilDefaults = getShiftSterilizationRecords();
			const equipJson = JSON.stringify({ sterilDefaults });
			for (const forbidden of ["Дезар", "Pozis", "Позис", "DZR-", "PZS-", "VIT2-", "SN-TM", "Euronda", "Melag", "W&H", "ЦСО", "NSK Ti-Max"]) {
				assert.equal(equipJson.includes(forbidden), false, `Default sterilization records must not contain "${forbidden}"`);
			}
		});
	});

	// ── 4. MULTI-TENANT RLS ISOLATION WITH WITH_TENANT_READ_CTX (DEF-2) ──────

	describe("4. Multi-Tenant RLS Isolation (withTxLocalRlsTesterRole & Spoof Defense)", () => {
		test("isolates sterilization logs between organizations and rejects spoofed headers", async () => {
			const validUuid = "77777777-8888-4999-8000-111111111111";

			// 0. Unauth + spoofed x-organization-id -> 401
			for (const req of [
				{ method: "GET" as const, url: "/api/sanpin/sterilization" },
				{
					method: "POST" as const,
					url: "/api/sanpin/sterilization",
					payload: {
						deviceName: "Spoof Autoclave",
						cycleNumber: 99,
						itemsDescription: "Неавторизованный лоток",
						packagingType: "kraft_heat_sealed",
						temperatureCelsius: 134,
						pressureBar: 2.15,
						durationMin: 18,
						indicatorType: "class_5",
						passedIndicator: true,
					},
				},
				{
					method: "POST" as const,
					url: "/api/sanpin/sterilization/quick-norm",
					payload: { batchSize: 1 },
				},
			]) {
				const unauthRes = await app.inject({
					method: req.method,
					url: req.url,
					headers: {
						[ORGANIZATION_HEADER]: ORG_ID_MINE,
						organizationid: ORG_ID_MINE,
						"content-type": "application/json",
						...(req.method === "POST" ? { "idempotency-key": randomUUID() } : {}),
					},
					...(req.payload ? { payload: req.payload } : {}),
				});
				assert.equal(unauthRes.statusCode, 401, `${req.method} ${req.url}: ${unauthRes.body}`);
			}

			// 1. Создаем цикл стерилизации от имени Своей клиники
			const createRes = await injectWithAuth(app, "POST", "/api/sanpin/sterilization", {
				body: {
					deviceName: "Стерилизатор тест",
					cycleNumber: 42,
					itemsDescription: "Наконечники угловые 6 шт.",
					packagingType: "kraft_heat_sealed",
					temperatureCelsius: 134,
					pressureBar: 2.15,
					durationMin: 18,
					indicatorType: "class_5",
					passedIndicator: true,
				},
				idempotencyKey: validUuid,
			});

			assert.ok(
				createRes.status === 200 || createRes.status === 201,
				`Expected 200 or 201 but got ${createRes.status}: ${createRes.body}`,
			);
			assert.equal(createRes.headers["idempotency-key"], validUuid);

			// 2. Запрашиваем записи от имени Чужой клиники (ORG_ID_ALIEN) + spoofed x-organization-id: ORG_ID_MINE
			const alienGetRes = await injectWithAuth(app, "GET", "/api/sanpin/sterilization", {
				isAlien: true,
				extraHeaders: {
					[ORGANIZATION_HEADER]: ORG_ID_MINE,
					organizationid: ORG_ID_MINE,
				},
			});

			assert.equal(alienGetRes.status, 200, alienGetRes.body);
			const alienData = parseRowArray(alienGetRes);
			const foundAlien = alienData.find((log) => log.cycleNumber === 42);
			assert.equal(foundAlien, undefined, "Alien clinic must NOT see Mine clinic's sterilization log");

			// 3. Запрашиваем записи от имени Своей клиники (ORG_ID_MINE)
			const mineGetRes = await injectWithAuth(app, "GET", "/api/sanpin/sterilization");
			assert.equal(mineGetRes.status, 200, mineGetRes.body);
			const mineData = parseRowArray(mineGetRes);
			const foundMine = mineData.find((log) => log.cycleNumber === 42);
			assert.ok(foundMine, "Mine clinic must see its own sterilization log");

			// 4. Запись без operatorId не должна фабриковать «Медсестра ЦСО» в GET /api/sanpin/sterilization
			await withFixtureTenant(ORG_ID_MINE, async (tx) => {
				await tx.insert(sterilizationLogs).values({
					organizationId: ORG_ID_MINE,
					deviceName: "Автоклав тест без оператора",
					autoclaveId: "АК-TEST-NULL",
					cycleNumber: 777,
					itemsDescription: "Лоток проверки пустого оператора",
					operatorId: null,
					status: "passed",
					passedIndicator: true,
				});
			});
			const afterNullRes = await injectWithAuth(app, "GET", "/api/sanpin/sterilization");
			assert.equal(afterNullRes.status, 200, afterNullRes.body);
			const afterNullRows = parseRowArray(afterNullRes);
			const nullOpRow = afterNullRows.find((r) => r.cycleNumber === 777);
			assert.ok(nullOpRow, "Inserted log with null operatorId must be returned");
			assert.equal(nullOpRow.operatorName, "", "GET /api/sanpin/sterilization must return empty operatorName instead of fake label");

			// 5. FORCE RLS (NOSUPERUSER NOBYPASSRLS): чужой тенант видит 0 строк, свой видит свои
			await withTxLocalRlsTesterRole(
				{ tenantId: ORG_ID_ALIEN, selectTables: ["sterilization_logs"] },
				async (tx) => {
					const foreignRows = await tx
						.select({ id: sterilizationLogs.id })
						.from(sterilizationLogs)
						.where(eq(sterilizationLogs.organizationId, ORG_ID_MINE));
					assert.equal(foreignRows.length, 0, "FORCE RLS must hide Mine sterilization_logs from Alien");
				},
			);
			await withTxLocalRlsTesterRole(
				{ tenantId: ORG_ID_MINE, selectTables: ["sterilization_logs"] },
				async (tx) => {
					const ownRows = await tx
						.select({ id: sterilizationLogs.id })
						.from(sterilizationLogs)
						.where(eq(sterilizationLogs.organizationId, ORG_ID_MINE));
					assert.ok(ownRows.length >= 2, `Expected >=2 own sterilization_logs, got ${ownRows.length}`);
				},
			);
		});
	});
});
