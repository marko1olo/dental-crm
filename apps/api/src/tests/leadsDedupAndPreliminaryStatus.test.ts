/**
 * PR #824: POST /api/leads transactional 409 dedup gate (pg_advisory_xact_lock).
 * Note: publicBookingMutations.ts receiptStatus is intentionally unchanged because
 * marketingAndLoyaltyFirstPrinciples.test.ts asserts consult_booked on unconfirmed booking.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { clinics, crmLeads, organizations, users } from "../db/schema.js";
import { registerLeadsRoutes } from "../routes/leads.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NAMESPACE = "leadsDedupPR824";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 3);

describe("PR #824: POST /api/leads transactional 409 dedup gate", () => {
	let app: FastifyInstance;
	let headers: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ID, name: "Клиника дедупа лидов" });
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Главный кабинет",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Администратор Лидов",
				role: "admin",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		headers = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "admin" },
				secret,
				3600,
			),
		};

		app = createTenantTestApp();
		await registerLeadsRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("T1: повторный POST /api/leads с тем же телефоном (разный формат) и источником возвращает 409 LeadDuplicateError", async () => {
		const first = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: {
				name: "Соколов Иван",
				phone: "+7 (999) 000-11-22",
				source: "website_form",
			},
		});
		assert.equal(first.statusCode, 200, first.body);
		const firstId = String(first.json().id);

		const second = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: {
				name: "Соколов Иван повтор",
				phone: "89990001122",
				source: " website_form ",
			},
		});
		assert.equal(second.statusCode, 409, second.body);
		const secondBody = second.json();
		assert.equal(secondBody.error, "LeadDuplicateError");
		assert.equal(secondBody.existingLeadId, firstId);

		const rows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: crmLeads.id })
				.from(crmLeads)
				.where(and(eq(crmLeads.organizationId, ORG_ID), eq(crmLeads.phone, "+79990001122"))),
		);
		assert.equal(rows.length, 1);
	});

	it("T2: другой источник разрешён, а пустые/null источники дедуплицируются", async () => {
		const basePhone = "+79990003344";
		const first = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: { name: "Лид без источника", phone: basePhone, source: null },
		});
		assert.equal(first.statusCode, 200, first.body);

		const dupNull = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: { name: "Лид повтор без источника", phone: basePhone },
		});
		assert.equal(dupNull.statusCode, 409, dupNull.body);
		assert.equal(dupNull.json().error, "LeadDuplicateError");

		const otherSource = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: { name: "Лид с другим источником", phone: basePhone, source: "yandex_maps" },
		});
		assert.equal(otherSource.statusCode, 200, otherSource.body);
	});

	it("T3: лиды в статусе trash/converted не блокируют новое обращение", async () => {
		const phone = "+79990005566";
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(crmLeads).values([
				{ organizationId: ORG_ID, name: "В корзине", phone, source: "vk", status: "trash" },
				{ organizationId: ORG_ID, name: "Конвертирован", phone, source: "tg", status: "converted" },
			]);
		});

		const afterTrash = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: { name: "Повтор после trash", phone, source: "vk" },
		});
		assert.equal(afterTrash.statusCode, 200, afterTrash.body);

		const afterConverted = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: { name: "Повтор после converted", phone, source: "tg" },
		});
		assert.equal(afterConverted.statusCode, 200, afterConverted.body);
	});

	it("T4: 4 конкурентных POST /api/leads создают ровно 1 лид (pg_advisory_xact_lock)", async () => {
		const phone = "+79990007788";
		const responses = await Promise.all(
			Array.from({ length: 4 }, (_, idx) =>
				app.inject({
					method: "POST",
					url: "/api/leads",
					headers,
					payload: {
						name: `Гонка лид ${idx}`,
						phone,
						source: "website_form",
					},
				}),
			),
		);
		const codes = responses.map((r) => r.statusCode).sort((a, b) => a - b);
		assert.deepEqual(codes, [200, 409, 409, 409], `Expected [200,409,409,409], got ${codes.join(",")}`);

		const rows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: crmLeads.id })
				.from(crmLeads)
				.where(and(eq(crmLeads.organizationId, ORG_ID), eq(crmLeads.phone, phone))),
		);
		assert.equal(rows.length, 1);
	});

	it("T5: POST без телефона и patientId не блокируется дедуп-гейтом", async () => {
		const first = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: { name: "Анонимный звонок", source: "phone_call" },
		});
		const second = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers,
			payload: { name: "Анонимный звонок", source: "phone_call" },
		});
		assert.equal(first.statusCode, 200, first.body);
		assert.equal(second.statusCode, 200, second.body);
	});
});
