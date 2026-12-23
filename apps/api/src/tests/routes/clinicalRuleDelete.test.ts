import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { getClinicalRules } from "../../db/clinicalQuery.js";
import { clinicalRules, organizations, users } from "../../db/schema.js";
import { registerClinicalRoutes } from "../../routes/clinical.js";
import { authTokenSecret } from "../../security/authSecret.js";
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

/**
 * DELETE /api/clinical/rules/:ruleId — интеграционные проверки на живой PG18 (FORCE RLS)
 * с реальными сессиями врачей (issueStaffSession) и проверкой межтенантной изоляции.
 */
const NS = "clinicalRuleDeletePg18";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOCTOR_A = fixtureUuid(NS, 11);
const DOCTOR_B = fixtureUuid(NS, 12);
const RULE_IN_ORG_A = fixtureUuid(NS, 21);
const MISSING_RULE_ID = fixtureUuid(NS, 29);

describe("DELETE /api/clinical/rules/:ruleId", () => {
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	let headersB: Record<string, string>;

	async function seedRuleA() {
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.delete(clinicalRules)
				.where(eq(clinicalRules.organizationId, ORG_A));
			await tx.insert(clinicalRules).values({
				id: RULE_IN_ORG_A,
				organizationId: ORG_A,
				title: "Аллергия на артикаин — блокирующее",
				category: "consultation",
				specialty: "therapist",
				action: "block_service",
				severity: "blocker",
				ownerRole: "doctor",
				triggerServiceIdsJson: '["s1"]',
				requiredServiceIdsJson: "[]",
				requiresCompletedServiceIdsJson: "[]",
				blockedServiceIdsJson: "[]",
				condition: null,
				warningText: "Проверьте анестезию",
				patientText: "Сообщите об аллергии",
				isActive: true,
			});
		});
	}

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника А (удаление правил)",
			});
			await tx.insert(users).values({
				id: DOCTOR_A,
				organizationId: ORG_A,
				fullName: "Врач А",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б (удаление правил)",
			});
			await tx.insert(users).values({
				id: DOCTOR_B,
				organizationId: ORG_B,
				fullName: "Врач Б",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		const tokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Врач А",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		const tokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: DOCTOR_B,
					fullName: "Врач Б",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		const secret = authTokenSecret();
		headersA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret),
			[STAFF_TOKEN_HEADER]: tokenA,
		};
		headersB = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, secret),
			[STAFF_TOKEN_HEADER]: tokenB,
		};

		app = Fastify({ logger: false });
		await registerClinicalRoutes(app);
		await app.ready();
	});

	beforeEach(async () => {
		await seedRuleA();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_B, ORG_B);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("без удостоверения отвечает 401, а не 404: маршрут существует", async () => {
		const response = await app.inject({
			method: "DELETE",
			url: `/api/clinical/rules/${RULE_IN_ORG_A}`,
		});

		assert.equal(response.statusCode, 401, response.body);
		assert.equal(JSON.parse(response.body).error, "AuthRequired");
		const remaining = await withFixtureTenant(ORG_A, (tx) =>
			getClinicalRules(ORG_A, tx),
		);
		assert.equal(remaining.length, 1, "отказ в доступе не должен ничего удалять");
	});

	test("контроль: несуществующий адрес рядом всё ещё даёт 404", async () => {
		const response = await app.inject({
			method: "DELETE",
			url: "/api/clinical/rules-that-do-not-exist/x",
		});

		assert.equal(response.statusCode, 404, response.body);
	});

	test("чужая клиника получает 404, и правило остаётся на месте", async () => {
		const response = await app.inject({
			method: "DELETE",
			url: `/api/clinical/rules/${RULE_IN_ORG_A}`,
			headers: { ...headersB, "idempotency-key": generateUuidV7() },
		});

		assert.equal(response.statusCode, 404, response.body);
		assert.equal(JSON.parse(response.body).error, "ClinicalRuleNotFound");

		const remaining = await withFixtureTenant(ORG_A, (tx) =>
			getClinicalRules(ORG_A, tx),
		);
		assert.equal(remaining.length, 1, "правило клиники А удалено запросом клиники Б");
		assert.equal(remaining[0]?.id, RULE_IN_ORG_A);
	});

	test("несуществующее правило своей клиники — тоже 404", async () => {
		const response = await app.inject({
			method: "DELETE",
			url: `/api/clinical/rules/${MISSING_RULE_ID}`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
		});

		assert.equal(response.statusCode, 404, response.body);
		assert.equal(JSON.parse(response.body).error, "ClinicalRuleNotFound");
		const remaining = await withFixtureTenant(ORG_A, (tx) =>
			getClinicalRules(ORG_A, tx),
		);
		assert.equal(remaining.length, 1);
	});

	test("своё правило удаляется, и повторное чтение его больше не возвращает", async () => {
		const beforeRows = await withFixtureTenant(ORG_A, (tx) =>
			getClinicalRules(ORG_A, tx),
		);
		assert.equal(beforeRows.length, 1, "правило не засеялось");

		const response = await app.inject({
			method: "DELETE",
			url: `/api/clinical/rules/${RULE_IN_ORG_A}`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
		});

		assert.equal(response.statusCode, 200, response.body);
		assert.deepEqual(JSON.parse(response.body), {
			id: RULE_IN_ORG_A,
			deleted: true,
		});

		const afterRows = await withFixtureTenant(ORG_A, (tx) =>
			getClinicalRules(ORG_A, tx),
		);
		assert.deepEqual(afterRows, []);
	});

	test("повторное удаление того же правила отвечает 404, а не успехом", async () => {
		const first = await app.inject({
			method: "DELETE",
			url: `/api/clinical/rules/${RULE_IN_ORG_A}`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
		});
		assert.equal(first.statusCode, 200, first.body);

		const second = await app.inject({
			method: "DELETE",
			url: `/api/clinical/rules/${RULE_IN_ORG_A}`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
		});
		assert.equal(second.statusCode, 404, second.body);
	});

	test("идентификатор не в формате UUID отклоняется до похода в базу", async () => {
		const response = await app.inject({
			method: "DELETE",
			url: "/api/clinical/rules/rule1",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
		});

		assert.equal(response.statusCode, 400, response.body);
		assert.equal(JSON.parse(response.body).error, "ClinicalRuleValidationError");
		const remaining = await withFixtureTenant(ORG_A, (tx) =>
			getClinicalRules(ORG_A, tx),
		);
		assert.equal(remaining.length, 1);
	});
});
