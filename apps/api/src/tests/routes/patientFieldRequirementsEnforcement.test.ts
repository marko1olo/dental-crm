/**
 * patientFieldRequirementsEnforcement.test.ts
 *
 * R34 FR-1: сервер применяет настройки обязательности полей пациента при
 * СОЗДАНИИ карточки (POST /api/patients). Тумблер «СНИЛС обязателен» = 422
 * с перечнем незаполненных полей; без тумблера — 201 как раньше.
 *
 * ДО фикса: пациент без СНИЛС создавался (201) при любом тумблере —
 * требования использовались только marketing-модулем.
 *
 * Обновление (PUT/PATCH) сознательно НЕ enforce'ится: у легитимных старых
 * записей обязательного поля может не быть — редактирование не должно
 * требовать его дозаполнения (решение задокументировано в PR).
 */

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import { clinics, organizations, users } from "../../db/schema.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "patient-field-req-enforce-test";

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 3);

let app: FastifyInstance;
let databaseReady = false;
let doctorToken = "";

const VALID_DRAFT = {
	fullName: "Тестов Тест Тестович",
	phone: "+7 (916) 555-00-11",
	birthDate: "1990-01-01",
};

async function setOrgRequirements(requirements: Record<string, boolean>): Promise<void> {
	await withFixtureTenant(ORG_ID, async (tx) => {
		const [org] = await tx
			.select({ flags: organizations.workspaceFeatureFlags })
			.from(organizations)
			.where(eq(organizations.id, ORG_ID))
			.limit(1);
		const existingFlags: Record<string, unknown> =
			org?.flags && typeof org.flags === "object" && !Array.isArray(org.flags)
				? { ...org.flags }
				: {};
		await tx
			.update(organizations)
			.set({
				workspaceFeatureFlags: {
					...existingFlags,
					patientFieldRequirements: requirements,
				},
			})
			.where(eq(organizations.id, ORG_ID));
	});
}

before(async () => {
	try {
		await purgeFixtureOrganizations([ORG_ID]);
	} catch (e) {
		console.warn("[FieldReqEnforce Before] Purge warning:", e);
	}

	app = createTenantTestApp();
	await registerPatientRoutes(app);
	await registerMarketingRoutes(app);
	await app.ready();

	doctorToken = signToken(
		{
			organizationId: ORG_ID,
			userId: DOCTOR_USER_ID,
			role: "doctor",
			clinicalRole: "dentist",
			canSignMedicalRecords: true,
		},
		authTokenSecret(),
	);

	try {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника теста enforce обязательных полей",
				inn: "7709999993",
				kpp: "770901002",
				ogrn: "1237700999993",
			}).onConflictDoNothing();
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Отделение enforce-теста",
				address: "г. Тест, ул. Обязательных полей, д. 1",
				phone: "+74959990011",
			}).onConflictDoNothing();
			await tx.insert(users).values({
				id: DOCTOR_USER_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Enforce Т.Т.",
				role: "doctor",
			}).onConflictDoNothing();
		});
		databaseReady = true;
	} catch (error) {
		if (!isDatabaseUnavailable(error)) throw error;
		databaseReady = false;
	}
});

after(async () => {
	if (databaseReady) {
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (cleanupErr: unknown) {
			process.stderr.write(`[FieldReqEnforce] cleanup error: ${String(cleanupErr)}\n`);
		}
	}
	await app.close();
});

test("R34 FR-1: server-side enforcement of patient field requirements on create", async (t) => {
	if (!databaseReady) return t.skip("БД недоступна");

	await t.test("ДО-поведение отменено: без требований пациент без СНИЛС создаётся (201)", async () => {
		await setOrgRequirements({ requireSnils: false });
		const res = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: {
				"x-dente-clinic-token": doctorToken,
				"content-type": "application/json",
			},
			payload: { ...VALID_DRAFT },
		});
		assert.equal(res.statusCode, 201, res.body);
	});

	await t.test("ПОСЛЕ: тумблер «СНИЛС обязателен» → 422 с перечнем (пациент без СНИЛС)", async () => {
		await setOrgRequirements({ requireSnils: true });
		const res = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: {
				"x-dente-clinic-token": doctorToken,
				"content-type": "application/json",
			},
			payload: { ...VALID_DRAFT },
		});
		assert.equal(res.statusCode, 422, res.body);
		const body = JSON.parse(res.body) as {
			error?: string;
			missingRequired?: Array<{ field?: string; label?: string }>;
		};
		assert.equal(body.error, "PatientFieldRequirementsViolation");
		assert.ok(
			body.missingRequired?.some((v) => v.field === "requireSnils"),
			"перечень должен называть requireSnils",
		);
		assert.ok(
			body.missingRequired?.some((v) => v.label === "СНИЛС"),
			"перечень должен содержать человекочитаемый ярлык «СНИЛС»",
		);
	});

	await t.test("ПОСЛЕ: со СНИЛС тот же тумблер пропускает (201)", async () => {
		await setOrgRequirements({ requireSnils: true });
		const res = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: {
				"x-dente-clinic-token": doctorToken,
				"content-type": "application/json",
			},
			payload: {
				...VALID_DRAFT,
				snils: "112-233-445 95",
			},
		});
		assert.equal(res.statusCode, 201, res.body);
	});

	await t.test("экстренный приём (isEmergencyOrPrimary) не блокируется тумблерами", async () => {
		await setOrgRequirements({ requireSnils: true, requireBirthDate: true, requirePhone: true });
		const res = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: {
				"x-dente-clinic-token": doctorToken,
				"content-type": "application/json",
			},
			payload: {
				fullName: "Экстренный Пациент",
				isEmergencyOrPrimary: true,
			},
		});
		assert.equal(res.statusCode, 201, res.body);
	});

	await t.test("анонимная карта не блокируется тумблерами", async () => {
		await setOrgRequirements({ requireSnils: true, requirePhone: true });
		const res = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: {
				"x-dente-clinic-token": doctorToken,
				"content-type": "application/json",
			},
			payload: {
				fullName: "Аноним Анонимович",
				isAnonymous: true,
			},
		});
		assert.equal(res.statusCode, 201, res.body);
	});

	await t.test("PUT /api/patients НЕ enforce'ится: старую запись без СНИЛС можно редактировать", async () => {
		await setOrgRequirements({ requireSnils: true });
		const createRes = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: {
				"x-dente-clinic-token": doctorToken,
				"content-type": "application/json",
			},
			payload: {
				fullName: "Старая Запись Без Снилс",
				phone: "+7 (916) 555-00-22",
				isEmergencyOrPrimary: true,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = JSON.parse(createRes.body) as { id?: string; updatedAt?: string };
		assert.ok(created.id);

		const updateRes = await app.inject({
			method: "PUT",
			url: `/api/patients/${created.id}`,
			headers: {
				"x-dente-clinic-token": doctorToken,
				"content-type": "application/json",
			},
			payload: {
				fullName: "Старая Запись Без Снилс (обновлено)",
				notes: "правка без дозаполнения СНИЛС",
				expectedUpdatedAt: created.updatedAt,
			},
		});
		assert.equal(updateRes.statusCode, 200, updateRes.body);
	});
});
