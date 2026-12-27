/**
 * PR #818: Server-side patientFieldRequirements enforcement on POST /api/patients.
 * Guarantees zero barriers when unset, solo_doctor, anonymous, or emergency (Mandates 8e / 8n).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { organizations, patients, users } from "../../db/schema.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "patientFieldReqPR818";
const ORG_UNSET_ID = fixtureUuid(NAMESPACE, 1);
const ORG_STRICT_ID = fixtureUuid(NAMESPACE, 2);
const ORG_SOLO_ID = fixtureUuid(NAMESPACE, 3);
const DOC_UNSET_ID = fixtureUuid(NAMESPACE, 11);
const DOC_STRICT_ID = fixtureUuid(NAMESPACE, 12);
const DOC_SOLO_ID = fixtureUuid(NAMESPACE, 13);

function makeHeaders(orgId: string, userId: string): Record<string, string> {
	const secret = authTokenSecret();
	return {
		"content-type": "application/json",
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, clinicId: orgId, type: "clinic" }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken({ organizationId: orgId, userId, role: "doctor" }, secret, 3600),
	};
}

describe("PR #818: server-side patientFieldRequirements enforcement", () => {
	let app: FastifyInstance;

	before(async () => {
		await purgeFixtureOrganizations([ORG_UNSET_ID, ORG_STRICT_ID, ORG_SOLO_ID]);

		await withFixtureTenant(ORG_UNSET_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_UNSET_ID,
				name: "Клиника без настроек полей",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: {},
			});
			await tx.insert(users).values({
				id: DOC_UNSET_ID,
				organizationId: ORG_UNSET_ID,
				fullName: "Врач Без Настроек",
				role: "doctor",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_STRICT_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_STRICT_ID,
				name: "Клиника с обязательными полями",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: {
					patientFieldRequirements: {
						requirePhone: true,
						requireAdvertisingSource: false,
						requireSnils: true,
						requireBirthDate: false,
						requireIdentityDocument: false,
					},
				},
			});
			await tx.insert(users).values({
				id: DOC_STRICT_ID,
				organizationId: ORG_STRICT_ID,
				fullName: "Врач Строгой Клиники",
				role: "doctor",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO_ID,
				name: "Соло-врач",
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: {
					patientFieldRequirements: {
						requirePhone: true,
						requireAdvertisingSource: true,
						requireSnils: true,
						requireBirthDate: true,
						requireIdentityDocument: true,
					},
				},
			});
			await tx.insert(users).values({
				id: DOC_SOLO_ID,
				organizationId: ORG_SOLO_ID,
				fullName: "Соло Стоматолог",
				role: "doctor",
				isActive: true,
			});
		});

		app = createTenantTestApp();
		await registerPatientRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_UNSET_ID, ORG_STRICT_ID, ORG_SOLO_ID]);
	});

	it("1. Без сохранённых настроек полей создание пациента одним ФИО проходит (201)", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: makeHeaders(ORG_UNSET_ID, DOC_UNSET_ID),
			payload: { fullName: "Свободный Пациент Тест" },
		});
		assert.equal(res.statusCode, 201, res.body);
	});

	it("2. Включённые обязательные поля в не-соло клинике возвращают 422 и проходят при заполнении", async () => {
		const strictHeaders = makeHeaders(ORG_STRICT_ID, DOC_STRICT_ID);

		const failRes = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: strictHeaders,
			payload: { fullName: "Без Телефона И СНИЛС" },
		});
		assert.equal(failRes.statusCode, 422, failRes.body);
		const failBody = failRes.json() as {
			error?: string;
			missingRequired?: Array<{ field: string }>;
		};
		assert.equal(failBody.error, "PatientFieldRequirementsViolation");
		const missingFields = (failBody.missingRequired ?? []).map((item) => item.field).sort();
		assert.deepEqual(missingFields, ["requirePhone", "requireSnils"]);

		const okRes = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: strictHeaders,
			payload: {
				fullName: "Полный Пациент Тест",
				phone: "+79991112233",
				snils: "112-233-445 95",
			},
		});
		assert.equal(okRes.statusCode, 201, okRes.body);
		const createdId = String(okRes.json().id);

		// PUT не должен блокироваться правилами создания карточки
		const putRes = await app.inject({
			method: "PUT",
			url: `/api/patients/${createdId}`,
			headers: strictHeaders,
			payload: { fullName: "Полный Пациент Тест", phone: null },
		});
		assert.equal(putRes.statusCode, 200, putRes.body);
	});

	it("3. Анонимный, экстренный (CITO) и solo_doctor приёмы никогда не блокируются (8e / 8n)", async () => {
		const strictHeaders = makeHeaders(ORG_STRICT_ID, DOC_STRICT_ID);

		const anonRes = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: strictHeaders,
			payload: { fullName: "Анонимный визит", isAnonymous: true },
		});
		assert.equal(anonRes.statusCode, 201, anonRes.body);

		const citoRes = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: strictHeaders,
			payload: { fullName: "Пациент Острая Боль", isEmergencyOrPrimary: true },
		});
		assert.equal(citoRes.statusCode, 201, citoRes.body);

		const soloRes = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: makeHeaders(ORG_SOLO_ID, DOC_SOLO_ID),
			payload: { fullName: "Пациент Соло Кабинета" },
		});
		assert.equal(soloRes.statusCode, 201, soloRes.body);

		const soloCount = await withFixtureTenant(ORG_SOLO_ID, async (tx) =>
			tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, ORG_SOLO_ID)),
		);
		assert.equal(soloCount.length, 1);
	});
});
