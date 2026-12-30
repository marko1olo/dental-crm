import assert from "node:assert";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { clinicalRules, organizations, users } from "../../db/schema.js";
import { registerClinicalRoutes } from "../../routes/clinical.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * Интеграционный тест клинических правил поверх живой PG18 (FORCE RLS).
 *
 * Проверяет сквозную цепочку: Fastify -> routeFactories -> withTenantReadCtx /
 * withTenantWriteCtx(tx) -> clinicalQuery -> PostgreSQL 18.
 */
const ORG_ID = fixtureUuid("clinicalRoutes", 1);
const OTHER_ORG_ID = fixtureUuid("clinicalRoutes", 101);
const PATIENT_ID = fixtureUuid("clinicalRoutes", 2);
const DOCTOR_ID = fixtureUuid("clinicalRoutes", 3);
const OTHER_DOCTOR_ID = fixtureUuid("clinicalRoutes", 103);
const TEST_SECRET = "c".repeat(48);
const RAW_ORG_HEADERS = {
	"x-organization-id": ORG_ID,
	organizationid: ORG_ID,
};
let doctorStaffToken = "";
let otherDoctorStaffToken = "";
const ORG_HEADERS = () => ({
	[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
	[STAFF_TOKEN_HEADER]: doctorStaffToken,
});
const OTHER_ORG_HEADERS = () => ({
	[CLINIC_TOKEN_HEADER]: signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600),
	[STAFF_TOKEN_HEADER]: otherDoctorStaffToken,
});
const ORG_MUTATION_HEADERS = () => ({
	...ORG_HEADERS(),
	"idempotency-key": generateUuidV7(),
});

describe("clinical routes integration", () => {
	let app: FastifyInstance;
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	async function createRuleInPg(overrides: Record<string, unknown> = {}) {
		const res = await app.inject({
			method: "POST",
			url: "/api/clinical/rules",
			headers: ORG_MUTATION_HEADERS(),
			payload: {
				title: "Анестезия обязательна при удалении",
				category: "surgery",
				specialty: "surgeon",
				action: "add_required_service",
				severity: "blocker",
				ownerRole: "doctor",
				triggerServiceIds: ["srv-extract"],
				requiredServiceIds: ["srv-anes"],
				requiresCompletedServiceIds: [],
				blockedServiceIds: [],
				condition: null,
				warningText: "Добавьте местную анестезию перед удалением зуба",
				patientText: "Перед процедурой требуется обезболивание",
				active: true,
				...overrides,
			},
		});
		assert.strictEqual(res.statusCode, 200, res.body);
		return JSON.parse(res.body) as {
			id: string;
			organizationId: string;
			title: string;
		};
	}

	async function deleteRuleIfExists(ruleId: string) {
		await app.inject({
			method: "DELETE",
			url: `/api/clinical/rules/${ruleId}`,
			headers: ORG_MUTATION_HEADERS(),
		});
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест Клинических Правил",
				inn: "7701234568",
				kpp: "770101001",
				ogrn: "1027700132196",
				legalAddress: "г. Москва, ул. Клиническая, д. 2",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Врач Клинических Правил",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});
		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: OTHER_ORG_ID,
				name: "Чужая Клиника Правил",
			});
			await tx.insert(users).values({
				id: OTHER_DOCTOR_ID,
				organizationId: OTHER_ORG_ID,
				fullName: "Врач Чужих Правил",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});
		doctorStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач Клинических Правил",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		otherDoctorStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Врач Чужих Правил",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	beforeEach(async () => {
		app = createTenantTestApp();
		await registerClinicalRoutes(app);
	});

	afterEach(async () => {
		await app.close();
	});

	test("POST /api/clinical/rules/evaluate validates input", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/clinical/rules/evaluate",
			headers: ORG_HEADERS(),
			payload: {},
		});

		assert.strictEqual(response.statusCode, 400);
		const body = JSON.parse(response.body);
		assert.strictEqual(body.error, "ClinicalRuleValidationError");
	});

	test("POST /api/clinical/rules/evaluate требует организацию", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/clinical/rules/evaluate",
			payload: {
				patientId: PATIENT_ID,
				scenarioId: null,
				serviceIds: ["s1"],
				completedServiceIds: ["s2"],
			},
		});

		assert.strictEqual(response.statusCode, 401);
		const body = JSON.parse(response.body);
		assert.strictEqual(body.error, "AuthRequired");
	});

	test("POST /api/clinical/rules/evaluate игнорирует заголовок организации без DENTE_DEV_ALLOW_HEADER_ORG", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/clinical/rules/evaluate",
			headers: RAW_ORG_HEADERS,
			payload: {
				patientId: PATIENT_ID,
				scenarioId: null,
				serviceIds: ["s1"],
				completedServiceIds: ["s2"],
			},
		});

		assert.strictEqual(response.statusCode, 401);
		assert.strictEqual(JSON.parse(response.body).error, "AuthRequired");
	});

	test("POST /api/clinical/rules/evaluate detects missing required service in PG18 rule", async () => {
		const created = await createRuleInPg();
		try {
			const response = await app.inject({
				method: "POST",
				url: "/api/clinical/rules/evaluate",
				headers: ORG_HEADERS(),
				payload: {
					patientId: PATIENT_ID,
					scenarioId: null,
					serviceIds: ["srv-extract"],
					completedServiceIds: [],
				},
			});

			assert.strictEqual(response.statusCode, 200, response.body);
			const body = JSON.parse(response.body) as {
				evaluations: Array<{
					ruleId: string;
					resolved: boolean;
					missingRequiredServiceIds: string[];
				}>;
				summary: {
					activeRules: number;
					evaluatedRules: number;
					unresolved: number;
					blockers: number;
				};
				hasWarnings: boolean;
				warningMessage: string | null;
			};
			assert.strictEqual(body.evaluations.length, 1);
			assert.strictEqual(body.evaluations[0]?.ruleId, created.id);
			assert.strictEqual(body.evaluations[0]?.resolved, false);
			assert.deepStrictEqual(
				body.evaluations[0]?.missingRequiredServiceIds,
				["srv-anes"],
			);
			assert.strictEqual(body.summary.activeRules, 1);
			assert.strictEqual(body.summary.blockers, 1);
			assert.strictEqual(body.hasWarnings, true);
			assert.ok(
				body.warningMessage?.includes(
					"Добавьте местную анестезию перед удалением зуба",
				),
			);
		} finally {
			await deleteRuleIfExists(created.id);
		}
	});

	test("POST /api/clinical/rules/evaluate marks rule covered when required service is present", async () => {
		const created = await createRuleInPg();
		try {
			const response = await app.inject({
				method: "POST",
				url: "/api/clinical/rules/evaluate",
				headers: ORG_HEADERS(),
				payload: {
					patientId: PATIENT_ID,
					scenarioId: null,
					serviceIds: ["srv-extract", "srv-anes"],
					completedServiceIds: [],
				},
			});

			assert.strictEqual(response.statusCode, 200, response.body);
			const body = JSON.parse(response.body) as {
				evaluations: Array<{ ruleId: string; resolved: boolean }>;
				summary: { coveredRules: number; blockers: number };
				hasWarnings: boolean;
				warningMessage: string | null;
			};
			assert.strictEqual(body.evaluations.length, 1);
			assert.strictEqual(body.evaluations[0]?.ruleId, created.id);
			assert.strictEqual(body.evaluations[0]?.resolved, true);
			assert.strictEqual(body.summary.coveredRules, 1);
			assert.strictEqual(body.summary.blockers, 0);
			assert.strictEqual(body.hasWarnings, false);
			assert.strictEqual(body.warningMessage, null);
		} finally {
			await deleteRuleIfExists(created.id);
		}
	});

	test("POST /api/clinical/rules validates input", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/clinical/rules",
			headers: ORG_MUTATION_HEADERS(),
			payload: {},
		});

		assert.strictEqual(response.statusCode, 400);
		const body = JSON.parse(response.body);
		assert.strictEqual(body.error, "ClinicalRuleValidationError");
	});

	test("POST /api/clinical/rules требует организацию", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/clinical/rules",
			payload: {
				title: "t",
				category: "consultation",
				specialty: "therapist",
				action: "show_warning",
				severity: "warning",
				ownerRole: "doctor",
				triggerServiceIds: ["s1"],
				requiredServiceIds: [],
				requiresCompletedServiceIds: [],
				blockedServiceIds: [],
				warningText: "warning",
				patientText: "patient",
				active: true,
			},
		});

		assert.strictEqual(response.statusCode, 401);
		assert.strictEqual(JSON.parse(response.body).error, "AuthRequired");
	});

	test("POST /api/clinical/rules succeeds and persists rule in PG18", async () => {
		const created = await createRuleInPg({
			title: "Контроль анестезии",
		});
		try {
			assert.match(
				created.id,
				/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
			);
			assert.strictEqual(created.organizationId, ORG_ID);
			assert.strictEqual(created.title, "Контроль анестезии");
		} finally {
			await deleteRuleIfExists(created.id);
		}
	});

	test("PATCH /api/clinical/rules/:ruleId validates input", async () => {
		const response = await app.inject({
			method: "PATCH",
			url: "/api/clinical/rules/00000000-0000-0000-0000-000000000101",
			headers: ORG_MUTATION_HEADERS(),
			payload: { action: "invalid" },
		});

		assert.strictEqual(response.statusCode, 400);
	});

	test("PATCH /api/clinical/rules/:ruleId rejects non-UUID ruleId with 400", async () => {
		const response = await app.inject({
			method: "PATCH",
			url: "/api/clinical/rules/rule1",
			headers: ORG_MUTATION_HEADERS(),
			payload: { title: "t" },
		});

		assert.strictEqual(response.statusCode, 400);
		assert.strictEqual(
			JSON.parse(response.body).error,
			"ClinicalRuleValidationError",
		);
	});

	test("PATCH /api/clinical/rules/:ruleId требует организацию", async () => {
		const response = await app.inject({
			method: "PATCH",
			url: "/api/clinical/rules/00000000-0000-0000-0000-000000000101",
			payload: { title: "t" },
		});

		assert.strictEqual(response.statusCode, 401);
		assert.strictEqual(JSON.parse(response.body).error, "AuthRequired");
	});

	test("PATCH /api/clinical/rules/:ruleId succeeds and updates persisted rule in PG18", async () => {
		const created = await createRuleInPg();
		try {
			const response = await app.inject({
				method: "PATCH",
				url: `/api/clinical/rules/${created.id}`,
				headers: ORG_MUTATION_HEADERS(),
				payload: {
					title: "Обновлённый контроль анестезии",
					warningText: "Проверьте наличие анестезии",
					patientText: "Требуется обезболивание",
					action: "add_required_service",
				},
			});

			assert.strictEqual(response.statusCode, 200, response.body);
			const body = JSON.parse(response.body) as { id: string; title: string };
			assert.strictEqual(body.id, created.id);
			assert.strictEqual(body.title, "Обновлённый контроль анестезии");

			const listRes = await app.inject({
				method: "GET",
				url: "/api/clinical/rules",
				headers: ORG_HEADERS(),
			});
			assert.strictEqual(listRes.statusCode, 200, listRes.body);
			const listed = JSON.parse(listRes.body) as Array<{
				id: string;
				title: string;
			}>;
			assert.strictEqual(listed.length, 1);
			assert.strictEqual(listed[0]?.id, created.id);
			assert.strictEqual(listed[0]?.title, "Обновлённый контроль анестезии");
		} finally {
			await deleteRuleIfExists(created.id);
		}
	});

	test("FORCE RLS & spoofed x-organization-id isolate clinical_rules across tenants", async () => {
		const created = await createRuleInPg({ title: "Изолированное правило ОРГ А" });
		try {
			const spoofHeaders = {
				...OTHER_ORG_HEADERS(),
				...RAW_ORG_HEADERS,
			};

			const listRes = await app.inject({
				method: "GET",
				url: "/api/clinical/rules",
				headers: spoofHeaders,
			});
			assert.strictEqual(listRes.statusCode, 200, listRes.body);
			assert.strictEqual(listRes.body.includes(created.id), false);
			assert.strictEqual(listRes.body.includes(ORG_ID), false);

			const evalRes = await app.inject({
				method: "POST",
				url: "/api/clinical/rules/evaluate",
				headers: spoofHeaders,
				payload: {
					patientId: PATIENT_ID,
					scenarioId: null,
					serviceIds: ["srv-extract"],
					completedServiceIds: [],
				},
			});
			assert.strictEqual(evalRes.statusCode, 200, evalRes.body);
			assert.strictEqual(evalRes.body.includes(created.id), false);
			assert.strictEqual(JSON.parse(evalRes.body).evaluations.length, 0);

			const patchRes = await app.inject({
				method: "PATCH",
				url: `/api/clinical/rules/${created.id}`,
				headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
				payload: { title: "Подмена чужого правила" },
			});
			assert.strictEqual(patchRes.statusCode, 404, patchRes.body);

			const delRes = await app.inject({
				method: "DELETE",
				url: `/api/clinical/rules/${created.id}`,
				headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
			});
			assert.strictEqual(delRes.statusCode, 404, delRes.body);

			await withTxLocalRlsTesterRole(
				{ tenantId: OTHER_ORG_ID, selectTables: ["clinical_rules"] },
				async (tx) => {
					const leaked = await tx
						.select({ id: clinicalRules.id })
						.from(clinicalRules)
						.where(eq(clinicalRules.id, created.id));
					assert.strictEqual(leaked.length, 0);
				},
			);

			await withTxLocalRlsTesterRole(
				{ tenantId: ORG_ID, selectTables: ["clinical_rules"] },
				async (tx) => {
					const visible = await tx
						.select({ id: clinicalRules.id })
						.from(clinicalRules)
						.where(eq(clinicalRules.id, created.id));
					assert.strictEqual(visible.length, 1);
				},
			);
		} finally {
			await deleteRuleIfExists(created.id);
		}
	});
});
