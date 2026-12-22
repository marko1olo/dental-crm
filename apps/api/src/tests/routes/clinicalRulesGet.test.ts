import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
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
 * GET /api/clinical/rules — проверка маршрута чтения клинических правил на живой PG18 (FORCE RLS).
 * Доказывает изоляцию по organizationId, парсинг JSON-полей и работу авторизации врачей.
 */
const NS = "clinicalRulesGetPg18";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOCTOR_A = fixtureUuid(NS, 11);
const DOCTOR_B = fixtureUuid(NS, 12);
const RULE_IN_ORG_A = fixtureUuid(NS, 21);
const RULE_IN_ORG_B = fixtureUuid(NS, 22);

describe("GET /api/clinical/rules", () => {
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	let headersB: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника А (чтение правил)",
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
			await tx.insert(clinicalRules).values({
				id: RULE_IN_ORG_A,
				organizationId: ORG_A,
				title: "Правило Клиники А",
				category: "consultation",
				specialty: "therapist",
				action: "block_service",
				severity: "blocker",
				ownerRole: "doctor",
				triggerServiceIdsJson: '["s1"]',
				requiredServiceIdsJson: '["req1"]',
				requiresCompletedServiceIdsJson: "[]",
				blockedServiceIdsJson: '["block1"]',
				condition: "allergies.includes('articaine')",
				warningText: "Проверьте анестезию",
				patientText: "Сообщите об аллергии на анестетик",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б (чтение правил)",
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
			await tx.insert(clinicalRules).values({
				id: RULE_IN_ORG_B,
				organizationId: ORG_B,
				title: "Правило Клиники Б",
				category: "consultation",
				specialty: "therapist",
				action: "block_service",
				severity: "blocker",
				ownerRole: "doctor",
				triggerServiceIdsJson: '["s1"]',
				requiredServiceIdsJson: '["req1"]',
				requiresCompletedServiceIdsJson: "[]",
				blockedServiceIdsJson: '["block1"]',
				condition: "allergies.includes('articaine')",
				warningText: "Проверьте анестезию",
				patientText: "Сообщите об аллергии на анестетик",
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

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_B, ORG_B);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("без авторизации отвечает 401 AuthRequired", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/clinical/rules",
		});

		assert.equal(response.statusCode, 401, response.body);
		assert.equal(JSON.parse(response.body).error, "AuthRequired");
	});

	test("возвращает только правила организации из заголовка (строгая multi-tenant изоляция)", async () => {
		const responseA = await app.inject({
			method: "GET",
			url: "/api/clinical/rules",
			headers: headersA,
		});

		assert.equal(responseA.statusCode, 200, responseA.body);
		const rulesA = JSON.parse(responseA.body);
		assert.equal(rulesA.length, 1);
		assert.equal(rulesA[0].id, RULE_IN_ORG_A);
		assert.equal(rulesA[0].title, "Правило Клиники А");
		assert.deepEqual(rulesA[0].triggerServiceIds, ["s1"]);
		assert.deepEqual(rulesA[0].requiredServiceIds, ["req1"]);
		assert.deepEqual(rulesA[0].blockedServiceIds, ["block1"]);

		const responseB = await app.inject({
			method: "GET",
			url: "/api/clinical/rules",
			headers: headersB,
		});

		assert.equal(responseB.statusCode, 200, responseB.body);
		const rulesB = JSON.parse(responseB.body);
		assert.equal(rulesB.length, 1);
		assert.equal(rulesB[0].id, RULE_IN_ORG_B);
		assert.equal(rulesB[0].title, "Правило Клиники Б");
	});

	test("контроль: несуществующий адрес рядом даёт 404", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/clinical/rules-non-existent",
			headers: headersA,
		});

		assert.equal(response.statusCode, 404);
	});
});
