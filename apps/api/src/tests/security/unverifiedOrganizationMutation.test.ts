import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { registerClinicalRoutes } from "../../routes/clinical.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { users } from "../../db/schema.js";
import {
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { signToken } from "../../utils/cryptoHelper.js";

/**
 * Организация из заголовка x-organization-id не имеет права менять данные.
 *
 * ЧТО БЫЛО СЛОМАНО. security/identity.ts помечал такую организацию
 * `verified: false` (identity.ts:107-113), но это поле не читал никто:
 * единственным чтением во всём apps/api/src было утверждение в
 * tests/security.test.ts. requireOrganizationId проверял только, что
 * organizationId не null, поэтому при DENTE_DEV_ALLOW_HEADER_ORG=1 запрос вообще
 * без токена — с одним лишь заголовком организации — создавал клиническую запись
 * в клинике, которую назвал сам (ревизор снял 201 Created).
 *
 * ЧЕМ РАЗЛИЧАЮТСЯ ДОПУСТИМЫЙ И НЕДОПУСТИМЫЙ ВЫЗОВ. Ни NODE_ENV, ни request.ip
 * тут не помогают: при app.inject request.ip равен 127.0.0.1 точно так же, как у
 * локального curl. Различие — слушает ли процесс порт. Пока не слушает,
 * отправитель может быть только внутрипроцессным (app.inject в тестах
 * routes/*), и постороннего запроса физически не существует. Как только сервер
 * поднят, заголовок становится вводом злоумышленника.
 *
 * Поэтому здесь ДВА приложения на одних и тех же настоящих маршрутах
 * routes/clinical.ts: одно слушает 127.0.0.1 на свободном порту и получает
 * настоящие HTTP-запросы, второе не слушает и вызывается через app.inject.
 * Окружение самое разрешающее из возможных — ровно то, в котором ревизор
 * воспроизвёл дефект.
 */

const ATTACKER_ORG = "dce70000-0000-4000-8000-0000000009c1";
const TOKEN_ORG = "dce70000-0000-4000-8000-0000000009c2";
const PATIENT_ID = "dce70000-0000-4000-8000-0000000009c3";
const DOCTOR_ID = "dce70000-0000-4000-8000-0000000009c4";
const TEST_SECRET = "u1-identity-verified-secret-".padEnd(48, "x");

function createRulePayload() {
	return {
		title: "Ревизорское правило U1",
		category: "consultation",
		specialty: "therapist",
		action: "show_warning",
		severity: "warning",
		ownerRole: "doctor",
		triggerServiceIds: ["s1"],
		requiredServiceIds: [],
		requiresCompletedServiceIds: [],
		blockedServiceIds: [],
		warningText: "Предупреждение",
		patientText: "Текст для пациента",
		active: true,
	};
}

function evaluatePayload() {
	return {
		patientId: PATIENT_ID,
		scenarioId: null,
		serviceIds: ["s1"],
		completedServiceIds: ["s2"],
	};
}

describe("непроверенная организация из заголовка не может изменять данные", () => {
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
	let listeningApp: FastifyInstance;
	let inProcessApp: FastifyInstance;
	let baseUrl = "";
	let clinicToken = "";
	let staffToken = "";

	before(async () => {
		// Самое разрешающее окружение: клинические гейты пропускают запрос без
		// секрета, а заголовок организации разрешён. Если защита держалась бы на
		// переменных окружения, тесты на 401 ниже провалились бы.
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		clinicToken = signToken(
			{ organizationId: TOKEN_ORG },
			authTokenSecret(),
			3600,
		);

		listeningApp = Fastify();
		await registerClinicalRoutes(listeningApp);
		await listeningApp.listen({ host: "127.0.0.1", port: 0 });
		const address = listeningApp.server.address();
		const port = typeof address === "object" && address ? address.port : 0;
		assert.ok(port > 0, "тестовый сервер не получил порт");
		baseUrl = `http://127.0.0.1:${port}`;

		inProcessApp = Fastify();
		await registerClinicalRoutes(inProcessApp);
		await inProcessApp.ready();

		await purgeFixtureOrganizations([TOKEN_ORG]);
		await withFixtureTenant(TOKEN_ORG, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: TOKEN_ORG, name: "Клиника U1 Verified Org" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: TOKEN_ORG,
					fullName: "Врач U1",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				})
				.onConflictDoNothing();
		});
		const issued = await issueStaffSession({
			organizationId: TOKEN_ORG,
			user: {
				id: DOCTOR_ID,
				fullName: "Врач U1",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		staffToken = issued.staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, TOKEN_ORG);
		await purgeFixtureOrganizations([TOKEN_ORG]);
		await listeningApp?.close();
		await inProcessApp?.close();
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		resetAuthSecretCacheForTests();
	});

	test("живой сервер: клиническая запись по одному заголовку организации отклонена", async () => {
		const response = await fetch(`${baseUrl}/api/clinical/rules`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[ORGANIZATION_HEADER]: ATTACKER_ORG,
			},
			body: JSON.stringify(createRulePayload()),
		});

		assert.equal(response.status, 401);
		const body = (await response.json()) as { error?: string };
		assert.equal(body.error, "UnverifiedOrganizationCannotMutate");
	});

	test("живой сервер: POST-чтение по одному заголовку организации тоже отклонено", async () => {
		// Отличить читающий POST от пишущего до выбора обработчика нельзя, поэтому
		// любой не-GET считается записью. Ошибка в эту сторону стоит логина.
		const response = await fetch(`${baseUrl}/api/clinical/rules/evaluate`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[ORGANIZATION_HEADER]: ATTACKER_ORG,
			},
			body: JSON.stringify(evaluatePayload()),
		});

		assert.equal(response.status, 401);
		const body = (await response.json()) as { error?: string };
		assert.equal(body.error, "UnverifiedOrganizationCannotMutate");
	});

	test("живой сервер: запрос вообще без заголовков получает обычный AuthRequired", async () => {
		// Код отказа должен различать «нет удостоверения вовсе» и «заголовок принят
		// настройкой, но на запись его недостаточно», иначе причину не найти.
		const response = await fetch(`${baseUrl}/api/clinical/rules`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(createRulePayload()),
		});

		assert.equal(response.status, 401);
		const body = (await response.json()) as { error?: string };
		assert.equal(body.error, "AuthRequired");
	});

	test("живой сервер: подписанный токен кабинета и сотрудника по-прежнему пишет", async () => {
		const response = await fetch(`${baseUrl}/api/clinical/rules/evaluate`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			body: JSON.stringify(evaluatePayload()),
		});

		const rawBody = await response.text();
		assert.equal(response.status, 200, rawBody);
		const body = JSON.parse(rawBody) as { evaluations?: unknown[] };
		assert.ok(Array.isArray(body.evaluations));
	});

	test("живой сервер: чтение по сырому заголовку организации отклонено, подписанный токен работает", async () => {
		const unsignedRes = await fetch(`${baseUrl}/api/clinical/tasks`, {
			method: "GET",
			headers: { [ORGANIZATION_HEADER]: ATTACKER_ORG },
		});
		const rawUnsigned = await unsignedRes.text();
		assert.equal(unsignedRes.status, 401, rawUnsigned);
		const unsignedBody: unknown = JSON.parse(rawUnsigned);
		assert.equal(
			typeof unsignedBody === "object" && unsignedBody !== null && "error" in unsignedBody
				? unsignedBody.error
				: null,
			"UnverifiedOrganizationCannotMutate",
		);

		const signedRes = await fetch(`${baseUrl}/api/clinical/tasks`, {
			method: "GET",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(signedRes.status, 200, await signedRes.text());
	});

	test("app.inject без слушающего порта: сырой заголовок организации на POST тоже отклонён", async () => {

		const response = await inProcessApp.inject({
			method: "POST",
			url: "/api/clinical/rules/evaluate",
			headers: { [ORGANIZATION_HEADER]: ATTACKER_ORG },
			payload: evaluatePayload(),
		});

		assert.equal(response.statusCode, 401, response.body);
		const body: unknown = JSON.parse(response.body);
		assert.equal(
			typeof body === "object" && body !== null && "error" in body
				? body.error
				: null,
			"UnverifiedOrganizationCannotMutate",
		);
	});
});
