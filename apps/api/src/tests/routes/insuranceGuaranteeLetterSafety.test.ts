/**
 * insuranceGuaranteeLetterSafety.test.ts
 *
 * Verifies SEV-1 Postgres 22P02 and Date safety for DMS Guarantee Letters:
 * 1. GET /api/insurance/guarantee-letters/:letterId with invalid UUID returns 400 (not 500 / 22P02)
 * 2. PUT /api/insurance/guarantee-letters/:letterId with invalid UUID returns 400 (not 500)
 * 3. DELETE /api/insurance/guarantee-letters/:letterId with invalid UUID returns 400 (not 500)
 * 4. POST /api/insurance/guarantee-letters/:letterId/record-usage with invalid UUID returns 400 (not 500)
 * 5. POST /api/insurance/guarantee-letters/emergency/record-usage returns 200 (Mandate 8e emergency alias)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { registerInsuranceRoutes } from "../../routes/insurance.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { organizations, users } from "../../db/schema.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { fixtureUuid, purgeFixtureOrganizations, withFixtureTenant } from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "guaranteeSafety";
const ORGANIZATION_ID = fixtureUuid(NAMESPACE, 1);
const STAFF_ID = fixtureUuid(NAMESPACE, 2);

describe("DMS Guarantee Letters — Postgres 22P02 & Date Safety", () => {
	let app: FastifyInstance;
	let staffToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORGANIZATION_ID]);
		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORGANIZATION_ID,
				name: `Клиника ДМС Тест-${Date.now()}`,
			}).onConflictDoNothing();
			await tx.insert(users).values({
				id: STAFF_ID,
				organizationId: ORGANIZATION_ID,
				fullName: "Администратор ДМС Тест",
				role: "admin",
				isActive: true,
			}).onConflictDoNothing();
		});

		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await app.register(registerInsuranceRoutes);
		await app.ready();

		const issued = await issueStaffSession({
			organizationId: ORGANIZATION_ID,
			user: {
				id: STAFF_ID,
				fullName: "Администратор ДМС Тест",
				role: "admin",
			},
		});
		staffToken = issued.staffToken;
	});

	after(async () => {
		await purgeFixtureOrganizations([ORGANIZATION_ID]);
		await app?.close();
	});

	test("1. GET /api/insurance/guarantee-letters/:letterId with malformed UUID returns 400", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/insurance/guarantee-letters/not-a-valid-uuid",
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
		});

		assert.equal(res.statusCode, 400, `Expected 400 Bad Request, got ${res.statusCode}: ${res.body}`);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
		assert.ok(json.message.includes("UUID"));
	});

	test("2. PUT /api/insurance/guarantee-letters/:letterId with malformed UUID returns 400", async () => {
		const res = await app.inject({
			method: "PUT",
			url: "/api/insurance/guarantee-letters/not-a-valid-uuid",
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
				"idempotency-key": randomUUID(),
			},
			payload: {
				notes: "Попытка обновления",
			},
		});

		assert.equal(res.statusCode, 400, `Expected 400 Bad Request, got ${res.statusCode}: ${res.body}`);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
		assert.ok(json.message.includes("UUID"));
	});

	test("3. DELETE /api/insurance/guarantee-letters/:letterId with malformed UUID returns 400", async () => {
		const res = await app.inject({
			method: "DELETE",
			url: "/api/insurance/guarantee-letters/not-a-valid-uuid",
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
				"idempotency-key": randomUUID(),
			},
		});

		assert.equal(res.statusCode, 400, `Expected 400 Bad Request, got ${res.statusCode}: ${res.body}`);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
		assert.ok(json.message.includes("UUID"));
	});

	test("4. POST /api/insurance/guarantee-letters/:letterId/record-usage with malformed UUID returns 400", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/not-a-valid-uuid/record-usage",
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
				"idempotency-key": "018f0000-0000-7000-8000-000000000001",
			},
			payload: {
				amountRub: 1500,
			},
		});

		assert.equal(res.statusCode, 400, `Expected 400 Bad Request, got ${res.statusCode}: ${res.body}`);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "ValidationError");
		assert.ok(json.message.includes("UUID"));
	});

	test("5. POST /api/insurance/guarantee-letters/:letterId/record-usage strictly requires Idempotency-Key (Mandate 8zp/8bo)", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${fixtureUuid(NAMESPACE, 9)}/record-usage`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
			payload: {
				amountRub: 1500,
			},
		});

		assert.equal(res.statusCode, 400, `Expected 400 Bad Request without Idempotency-Key, got ${res.statusCode}: ${res.body}`);
		const json = JSON.parse(res.body);
		assert.equal(json.error, "IdempotencyKeyRequired");
		assert.equal(
			json.message,
			"Не удалось подтвердить уникальность операции. Обновите страницу и повторите действие.",
		);
		assert.equal(json.message.includes("Idempotency-Key"), false);
	});

	test("6. POST /api/insurance/guarantee-letters/emergency/record-usage preserves Mandate 8e acute pain fallback", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/insurance/guarantee-letters/emergency/record-usage",
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
				"idempotency-key": "018f0000-0000-7000-8000-000000000002",
			},
			payload: {
				amountRub: 3500,
				isEmergency: true,
			},
		});

		assert.equal(res.statusCode, 200, `Expected 200 OK, got ${res.statusCode}: ${res.body}`);
		const json = JSON.parse(res.body);
		assert.equal(json.success, true);
		assert.equal(json.status, "pending_letter");
		assert.equal(json.isEmergency, true);
		assert.equal(json.persisted, false);
		assert.equal(json.debitedAmountRub, 0);
		assert.equal(json.debitedAmountKopecks, 0);
		assert.equal(json.pendingAmountRub, 3500);
		assert.equal(json.pendingAmountKopecks, 350000);
	});
});
