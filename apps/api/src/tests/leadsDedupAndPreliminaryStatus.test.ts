import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	crmLeads,
	organizations,
	users,
} from "../db/schema.js";
import { registerLeadsRoutes } from "../routes/leads.js";
import { registerPublicBookingRoutes } from "../routes/publicBooking/publicBookingHandlers.js";
import {
	getActiveCodeForTesting,
	requestPhoneVerification,
} from "../routes/publicBooking/smsVerificationAndSpamGate.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NAMESPACE = "leadsDedupPreliminaryF19";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 3);

const BOOKING_DOCTOR_ID = fixtureUuid(NAMESPACE, 4);

describe("F19/R29: POST /api/leads dedup + honest preliminary lead status", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let staffToken: string;

	function leadHeaders(): Record<string, string> {
		return {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
		};
	}


	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника F19 Дедуп Лидов",
				clinicSchedule: {
					monday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
					tuesday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
					wednesday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
					thursday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
					friday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
					saturday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					sunday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					requireSmsVerification: false,
				},
			});

			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Центральный филиал F19",
				timezone: "Europe/Moscow",
			});

			await tx.insert(users).values([
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор F19",
					role: "doctor",
					isActive: true,
				},
				{
					id: BOOKING_DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор F19 Букинг",
					role: "doctor",
					email: "f19-booking@dente.local",
					isActive: true,
					workingHours: {
						monday: { isWorking: true, startMinute: 8 * 60, endMinute: 20 * 60 },
						tuesday: { isWorking: true, startMinute: 8 * 60, endMinute: 20 * 60 },
						wednesday: { isWorking: true, startMinute: 8 * 60, endMinute: 20 * 60 },
						thursday: { isWorking: true, startMinute: 8 * 60, endMinute: 20 * 60 },
						friday: { isWorking: true, startMinute: 8 * 60, endMinute: 20 * 60 },
						saturday: { isWorking: true, startMinute: 9 * 60, endMinute: 18 * 60 },
						sunday: { isWorking: true, startMinute: 9 * 60, endMinute: 18 * 60 },
					},
				},
			]);
		});

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		staffToken = signToken(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				role: "doctor",
				clinicalRole: "dentist",
				canSignMedicalRecords: true,
			},
			secret,
			3600,
		);

		app = createTenantTestApp();
		await registerLeadsRoutes(app);
		await registerPublicBookingRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (e) {
			console.warn("[F19 Cleanup] Purge warning:", e);
		}
	});

	it("T1: двойной POST /api/leads без ключа создаёт ровно 1 лид, второй ответ — честный дедуп", async () => {
		const phone = "+79990001122";
		const payload = {
			name: "Дублёр Тестович",
			patientName: "Дублёр Тестович",
			phone,
			source: "website_form",
			notes: "F19 T1",
		};

		const first = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers: leadHeaders(),
			payload,
		});
		assert.equal(first.statusCode, 200, `first POST: ${first.body}`);

		const second = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers: leadHeaders(),
			payload,
		});

		// Честный дедуп: не 200-молчанка и не второй успешный лид.
		assert.equal(
			second.statusCode,
			409,
			`second POST must be 409 dedup, got ${second.statusCode}: ${second.body}`,
		);
		const secondBody = JSON.parse(second.body) as { error?: string; existingLeadId?: string };
		assert.equal(secondBody.error, "LeadDuplicateError");
		assert.ok(
			typeof secondBody.existingLeadId === "string" && secondBody.existingLeadId.length > 0,
			"dedup response must carry existingLeadId",
		);

		const rows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(crmLeads)
				.where(and(eq(crmLeads.organizationId, ORG_ID), eq(crmLeads.phone, phone))),
		);
		assert.equal(rows.length, 1, `expected exactly 1 lead, got ${rows.length}`);
	});

	it("T2: тот же телефон, другой источник (или за окном) — новый лид создаётся", async () => {
		const phone = "+79990003344";
		const base = {
			name: "Друг Источник Тест",
			patientName: "Друг Источник Тест",
			phone,
			source: "website_form",
			notes: "F19 T2",
		};

		const first = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers: leadHeaders(),
			payload: base,
		});
		assert.equal(first.statusCode, 200, `first POST: ${first.body}`);

		const otherSource = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers: leadHeaders(),
			payload: { ...base, source: "telephony_missed" },
		});
		assert.equal(
			otherSource.statusCode,
			200,
			`different source must create a new lead: ${otherSource.body}`,
		);

		const sameSource = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers: leadHeaders(),
			payload: { ...base, notes: "F19 T2 dup" },
		});
		assert.equal(sameSource.statusCode, 409, `same source within window must be 409: ${sameSource.body}`);
	});

	it("T3: POST без телефона не проходит дедуп-гейт (нет ключа дедупликации)", async () => {
		const first = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers: leadHeaders(),
			payload: { name: "Без Телефона А", source: "website_form", notes: "F19 T3" },
		});
		assert.equal(first.statusCode, 200, `first POST: ${first.body}`);

		const second = await app.inject({
			method: "POST",
			url: "/api/leads",
			headers: leadHeaders(),
			payload: { name: "Без Телефона А", source: "website_form", notes: "F19 T3 again" },
		});
		assert.equal(second.statusCode, 200, `no phone => no dedup gate: ${second.body}`);
	});

	it("T4: предбронь без OTP создаёт лид со статусом new (не consult_booked)", async () => {
		const startsAt = "2029-08-01T10:00:00.000Z";
		const endsAt = "2029-08-01T10:30:00.000Z";
		const phone = "+7 (927) 000-11-22";

		const bookRes = await app.inject({
			method: "POST",
			url: `/${ORG_ID}/book`,
			payload: {
				doctorId: BOOKING_DOCTOR_ID,
				startsAt,
				endsAt,
				patientName: "Предбронь Ф19",
				patientPhone: phone,
				comment: "F19 предбронь",
			},
		});
		assert.equal(bookRes.statusCode, 200, `book: ${bookRes.body}`);
		const bookBody = JSON.parse(bookRes.body) as { status?: string };
		assert.equal(bookBody.status, "preliminary");

		const [lead] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, ORG_ID),
						eq(crmLeads.patientName, "Предбронь Ф19"),
					),
				)
				.limit(1),
		);
		assert.ok(lead, "lead from preliminary booking must exist");
		assert.equal(
			lead?.status,
			"new",
			`preliminary booking lead must be "new", got: ${lead?.status}`,
		);
	});

	it("T5: подтверждённая запись (OTP-код) по-прежнему даёт lead consult_booked (регресс R21)", async () => {
		const testPhone = "+7 (927) 000-33-44";
		await requestPhoneVerification(testPhone, "sms", "127.0.0.1", ORG_ID);
		const code = getActiveCodeForTesting(testPhone);
		assert.ok(code, "active OTP code must exist");

		const startsAt = "2029-08-01T11:00:00.000Z";
		const endsAt = "2029-08-01T11:30:00.000Z";

		const bookRes = await app.inject({
			method: "POST",
			url: `/${ORG_ID}/book`,
			payload: {
				doctorId: BOOKING_DOCTOR_ID,
				startsAt,
				endsAt,
				patientName: "Подтверждение Ф19",
				patientPhone: testPhone,
				comment: "F19 подтверждённая",
				verificationCode: code,
			},
		});
		assert.equal(bookRes.statusCode, 200, `book: ${bookRes.body}`);
		const bookBody = JSON.parse(bookRes.body) as { status?: string };
		assert.equal(bookBody.status, "confirmed");

		const [lead] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, ORG_ID),
						eq(crmLeads.patientName, "Подтверждение Ф19"),
					),
				)
				.limit(1),
		);
		assert.ok(lead, "lead from confirmed booking must exist");
		assert.equal(
			lead?.status,
			"consult_booked",
			`confirmed booking lead must be "consult_booked", got: ${lead?.status}`,
		);
	});
});
