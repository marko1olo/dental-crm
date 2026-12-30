import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	ORDER_804N_STATUTORY_REGISTRY,
	SHARED_BASELINE_API_SERVICES,
	generateUuidV7,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { db } from "../db/client.js";
import { organizations, patients, users } from "../db/schema.js";
import { idempotencyPlugin } from "../plugins/idempotencyPlugin.js";
import { registerMaxRoutes } from "../routes/max.js";
import { registerOrthodonticsRoutes } from "../routes/orthodontics/index.js";
import {
	createInitialOrthoRecord,
	extractOrthoRecord,
	parseOrthoData,
} from "../routes/orthodontics/helpers.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	HYGIENE_STATUTORY_REGISTRY,
	ORTHOPEDIC_STATUTORY_REGISTRY,
	matchOrder804nNomenclature,
} from "../services/ai/pricelistIngest/nomenclatureMatcher.js";
import { STATUTORY_804N_CATALOG } from "../services/clinical/statutoryCatalogs/order804n.js";
import { HISTORY_DEMO_PLAN_ITEMS_BY_SEQ } from "../services/demo/deepSeeder/demoPlanItemsSeeder.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "batch43OrthoMax804n";
const ORG_ID = fixtureUuid(NS, 1);
const OWNER_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 4);
const OTHER_ORG_ID = fixtureUuid(NS, 5);
const OTHER_OWNER_ID = fixtureUuid(NS, 6);

describe("Batch43: MAX copy, Ortho helpers/aligners honesty & Order 804n three-way sync", () => {
	let app: FastifyInstance;
	let headers: Record<string, string> = {};
	let otherHeaders: Record<string, string> = {};
	let databaseAvailable = true;
	const savedEnv = {
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		NODE_ENV: process.env.NODE_ENV,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET ??= "test-auth-token-secret";

		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerMaxRoutes(app);
		await registerOrthodonticsRoutes(app);

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
			await withFixtureTenant(ORG_ID, async () => {
				await db.insert(organizations).values({
					id: ORG_ID,
					name: "Тестовая клиника Batch43",
				});
				await db.insert(users).values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Тестовой Клиники",
					role: "owner",
					isActive: true,
				});
				await db.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Ортодонтии",
				});
			});
			await withFixtureTenant(OTHER_ORG_ID, async () => {
				await db.insert(organizations).values({
					id: OTHER_ORG_ID,
					name: "Соседняя клиника Batch43",
				});
				await db.insert(users).values({
					id: OTHER_OWNER_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Владелец Соседней Клиники",
					role: "owner",
					isActive: true,
				});
			});

			const secret = authTokenSecret();
			const sessionA = await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: OWNER_ID,
					fullName: "Владелец Тестовой Клиники",
					role: "owner",
				},
			});
			const sessionB = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_OWNER_ID,
					fullName: "Владелец Соседней Клиники",
					role: "owner",
				},
			});
			headers = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, secret, 3600),
				[STAFF_TOKEN_HEADER]: sessionA.staffToken,
			};
			otherHeaders = {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: OTHER_ORG_ID }, secret, 3600),
				[STAFF_TOKEN_HEADER]: sessionB.staffToken,
			};
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				databaseAvailable = false;
				return;
			}
			throw err;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_OWNER_ID, OTHER_ORG_ID);
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		await app.close();
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
	});

	it("1. GET /api/max/status removes duplicate 'MAX' and 'бота' words", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");
		const res = await app.inject({
			method: "GET",
			url: "/api/max/status",
			headers,
		});
		assert.equal(res.statusCode, 200, res.body);
		const detail = String(res.json().detail ?? "");
		assert.equal(
			detail,
			"MAX пока не подключён. Укажите идентификатор и ключ доступа из кабинета MAX для бизнеса.",
		);
		assert.equal(detail.includes("личного кабинета для бизнеса MAX"), false);
		assert.equal((detail.match(/MAX/g) ?? []).length, 2);
		assert.equal(/бота/i.test(detail), false);
	});

	it("2. parseOrthoData & createInitialOrthoRecord omit phantom 1/24/14 and respect clinicTimezone", () => {
		// Use opposite UTC-12 / UTC+14 edges so at least one strictly differs from any default TZ at any clock hour
		const westKey = todayDateKeyInTimeZone("Etc/GMT+12");
		const eastKey = todayDateKeyInTimeZone("Pacific/Kiritimati");
		assert.notEqual(westKey, eastKey, "Opposite extreme timezones must always fall on different calendar days");
		const westParsed = parseOrthoData({ applianceCategory: "aligners" }, "Etc/GMT+12");
		const eastParsed = parseOrthoData({ applianceCategory: "aligners" }, "Pacific/Kiritimati");
		assert.equal(westParsed?.startDate, westKey);
		assert.equal(eastParsed?.startDate, eastKey);
		assert.notEqual(westParsed?.startDate, eastParsed?.startDate);

		const sparseAligner = parseOrthoData({ applianceCategory: "aligners" }, "Asia/Vladivostok");
		assert.ok(sparseAligner);
		assert.equal(sparseAligner.currentAligner, undefined);
		assert.equal(sparseAligner.totalAligners, undefined);
		assert.equal(sparseAligner.wearDaysPerAligner, undefined);
		assert.equal(sparseAligner.startDate, todayDateKeyInTimeZone("Asia/Vladivostok"));
		assert.deepEqual(extractOrthoRecord({ applianceCategory: "aligners" }, "Asia/Vladivostok"), sparseAligner);

		const negativeAligner = parseOrthoData(
			{
				applianceCategory: "aligners",
				currentAligner: 0,
				totalAligners: -5,
				wearDaysPerAligner: 0,
			},
			"Pacific/Kiritimati",
		);
		assert.ok(negativeAligner);
		assert.equal(negativeAligner.currentAligner, undefined);
		assert.equal(negativeAligner.totalAligners, undefined);
		assert.equal(negativeAligner.wearDaysPerAligner, undefined);
		assert.equal(negativeAligner.startDate, todayDateKeyInTimeZone("Pacific/Kiritimati"));

		const explicitAligner = parseOrthoData(
			{
				applianceCategory: "aligners",
				currentAligner: 3,
				totalAligners: 20,
				wearDaysPerAligner: 10,
				startDate: "2026-05-01",
			},
			"Asia/Vladivostok",
		);
		assert.ok(explicitAligner);
		assert.equal(explicitAligner.currentAligner, 3);
		assert.equal(explicitAligner.totalAligners, 20);
		assert.equal(explicitAligner.wearDaysPerAligner, 10);
		assert.equal(explicitAligner.startDate, "2026-05-01");

		const initialEmpty = createInitialOrthoRecord({
			applianceCategory: "aligners",
			timeZone: "Pacific/Kiritimati",
		});
		assert.equal(initialEmpty.currentAligner, undefined);
		assert.equal(initialEmpty.totalAligners, undefined);
		assert.equal(initialEmpty.wearDaysPerAligner, undefined);
		assert.equal(initialEmpty.startDate, todayDateKeyInTimeZone("Pacific/Kiritimati"));
	});

	it("3. POST /api/orthodontics/:patientId/aligners/issue-set omits phantom totalAligners=24 when unset", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");
		const res = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				alignerCount: 2,
				wearDaysPerAligner: 10,
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json();
		assert.equal(body.issuedRange, "№1–2");
		assert.equal(body.progress.currentAligner, 2);
		assert.equal(body.progress.totalAligners, undefined);
		assert.equal(body.progress.wearDaysPerAligner, 10);
	});

	it("4. Order 804n statutory catalog aligns 1:1 with @dental/shared, matcher registries and demo seeder", () => {
		const orderByCode = new Map(STATUTORY_804N_CATALOG.map((item) => [item.code, item]));
		const baselineByCode = new Map(SHARED_BASELINE_API_SERVICES.map((item) => [item.code, item]));
		const sharedByCode = new Map(ORDER_804N_STATUTORY_REGISTRY.map((item) => [item.code, item]));
		const apiHygByCode = new Map(HYGIENE_STATUTORY_REGISTRY.map((item) => [item.code, item]));
		const apiOrthoByCode = new Map(ORTHOPEDIC_STATUTORY_REGISTRY.map((item) => [item.code, item]));

		// A22.07.002: Ultrasonic scaling (baseline + order804n + hygieneRegistry)
		const baseUs = baselineByCode.get("A22.07.002");
		const orderUs = orderByCode.get("A22.07.002");
		const regUs = apiHygByCode.get("A22.07.002");
		assert.ok(baseUs && orderUs && regUs);
		assert.equal(orderUs.name, baseUs.title);
		assert.equal(orderUs.defaultPriceRub, baseUs.basePriceRub);
		assert.equal(orderUs.defaultPriceKopecks, baseUs.basePriceKopecks);
		assert.equal(regUs.title, baseUs.title);
		assert.equal(regUs.defaultPriceRub, baseUs.basePriceRub);

		// A16.07.051.001: Air-abrasive prophylaxis (order804n + shared registry + hygieneRegistry)
		const sharedAir = sharedByCode.get("A16.07.051.001");
		const orderAir = orderByCode.get("A16.07.051.001");
		const regAir = apiHygByCode.get("A16.07.051.001");
		assert.ok(sharedAir && orderAir && regAir);
		assert.equal(orderAir.name, sharedAir.title);
		assert.equal(orderAir.defaultPriceRub, sharedAir.defaultPriceRub);
		assert.equal(regAir.title, sharedAir.title);
		assert.equal(regAir.defaultPriceRub, sharedAir.defaultPriceRub);

		// A16.07.020: General/manual calculus removal (no ultrasonic wording in hygieneRegistry)
		const regManual = apiHygByCode.get("A16.07.020");
		assert.ok(regManual);
		assert.equal(/ультразвук/i.test(regManual.title), false);
		assert.equal(
			matchOrder804nNomenclature("Ультразвуковое удаление зубных отложений", "Ультразвуковое удаление зубных отложений").code804n,
			"A22.07.002",
		);
		assert.equal(
			matchOrder804nNomenclature("Удаление зубных отложений ручным методом кюретами", "Удаление зубных отложений ручным методом кюретами").code804n,
			"A16.07.020",
		);
		assert.equal(
			matchOrder804nNomenclature("Удаление наддесневых зубных отложений", "Удаление наддесневых зубных отложений").code804n,
			"A16.07.020",
		);
		assert.equal(
			matchOrder804nNomenclature("Удаление зуба 46 простое", "Удаление зуба 46 простое").code804n,
			"A16.07.001",
		);

		// A16.07.004 & A16.07.004.002: permanent vs temporary provisional crown
		const sharedPerm = sharedByCode.get("A16.07.004");
		const orderPerm = orderByCode.get("A16.07.004");
		const regPerm = apiOrthoByCode.get("A16.07.004");
		assert.ok(sharedPerm && orderPerm && regPerm);
		assert.equal(orderPerm.name, sharedPerm.title);
		assert.equal(orderPerm.defaultPriceRub, sharedPerm.defaultPriceRub);
		assert.equal(regPerm.title, sharedPerm.title);

		const sharedTemp = sharedByCode.get("A16.07.004.002");
		const orderTemp = orderByCode.get("A16.07.004.002");
		const regTemp = apiOrthoByCode.get("A16.07.004.002");
		assert.ok(sharedTemp && orderTemp && regTemp);
		assert.equal(orderTemp.name, sharedTemp.title);
		assert.equal(orderTemp.defaultPriceRub, sharedTemp.defaultPriceRub);
		assert.equal(orderTemp.requiresXrayProof, false);
		assert.equal(regTemp.title, sharedTemp.title);

		// A06.07.003: contact intraoral radiography
		const baseXray = baselineByCode.get("A06.07.003");
		const orderXray = orderByCode.get("A06.07.003");
		assert.ok(baseXray && orderXray);
		assert.equal(orderXray.name, baseXray.title);

		// Demo plan items seeder: no misclassified A06.07.012 / A16.07.020 / A16.07.004.001
		const allDemoItems = Object.values(HISTORY_DEMO_PLAN_ITEMS_BY_SEQ).flat();
		assert.equal(allDemoItems.find((i) => i.seq === 14)?.serviceCode, "A16.07.003");
		assert.equal(allDemoItems.find((i) => i.seq === 15)?.serviceCode, "A16.07.003");
		assert.equal(allDemoItems.find((i) => i.seq === 22)?.serviceCode, "A06.07.006");
		assert.equal(allDemoItems.find((i) => i.seq === 27)?.serviceCode, "A11.07.012");
		assert.equal(allDemoItems.find((i) => i.seq === 34)?.serviceCode, "A11.07.012");
	});

	it("5. FORCE RLS & spoofed x-organization-id header cannot read or mutate another tenant's ortho patient", async () => {
		assert.ok(databaseAvailable, "Database is unavailable");

		const unauthMax = await app.inject({
			method: "GET",
			url: "/api/max/status",
			headers: { "x-organization-id": ORG_ID, organizationid: ORG_ID },
		});
		assert.equal(unauthMax.statusCode, 401, unauthMax.body);

		const unauthIssue = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: {
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
				"idempotency-key": generateUuidV7(),
			},
			payload: { alignerCount: 9, wearDaysPerAligner: 7 },
		});
		assert.equal(unauthIssue.statusCode, 401, unauthIssue.body);

		const [beforeRow] = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: ["patients"] },
			async (tx) =>
				tx
					.select({ administrativeProfile: patients.administrativeProfile })
					.from(patients)
					.where(and(eq(patients.organizationId, ORG_ID), eq(patients.id, PATIENT_ID))),
		);

		const spoofHeaders = {
			...otherHeaders,
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const spoofProgress = await app.inject({
			method: "GET",
			url: `/api/orthodontics/${PATIENT_ID}/progress`,
			headers: spoofHeaders,
		});
		assert.equal(spoofProgress.statusCode, 404, spoofProgress.body);

		const spoofIssue = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
			headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
			payload: { alignerCount: 9, wearDaysPerAligner: 7 },
		});
		assert.equal(spoofIssue.statusCode, 404, spoofIssue.body);

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: ["patients"] },
			async (tx) => {
				const leaked = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.organizationId, ORG_ID));
				assert.equal(leaked.length, 0);
			},
		);

		const [afterRow] = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: ["patients"] },
			async (tx) =>
				tx
					.select({ administrativeProfile: patients.administrativeProfile })
					.from(patients)
					.where(and(eq(patients.organizationId, ORG_ID), eq(patients.id, PATIENT_ID))),
		);
		assert.deepEqual(afterRow?.administrativeProfile, beforeRow?.administrativeProfile);
	});
});
