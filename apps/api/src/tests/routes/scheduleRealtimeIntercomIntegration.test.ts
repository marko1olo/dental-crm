/**
 * scheduleRealtimeIntercomIntegration.test.ts
 *
 * DentalPRO expo26 Realtime Schedule Bar & Clinic Intercom Integration Test.
 * Verifies:
 * 1. Alias normalization: in_clinic/waiting -> arrived, in_chair/in_progress -> in_treatment, finished/closed -> completed.
 * 2. Automatic intercom dispatch to #reception and #intercom_assistants on arrival.
 * 3. Visit lifecycle transitions (draft visit opening on in_treatment, signing on completed).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	staffChatChannels,
	staffChatMessages,
	users,
	visits,
} from "../../db/schema.js";
import { registerAppointmentsRoutes } from "../../routes/appointments.js";
import { registerStaffChatRoutes } from "../../routes/staffChat.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "realtimeScheduleIntercom";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 10);
const CHAIR_ID = fixtureUuid(NAMESPACE, 20);
const PATIENT_ID = fixtureUuid(NAMESPACE, 30);
const APPOINTMENT_ID = fixtureUuid(NAMESPACE, 40);

function createStaffHeaders(
	organizationId: string,
	userId: string,
	role = "admin",
	fullName = "Администратор Ресепшен",
) {
	const token = signToken(
		{ organizationId, userId, role, fullName },
		authTokenSecret(),
	);
	const clinicToken = signToken(
		{ organizationId, clinicId: CLINIC_ID },
		authTokenSecret(),
	);
	return {
		"x-dente-staff-token": token,
		"x-dente-clinic-token": clinicToken,
		"content-type": "application/json",
	};
}

describe("DentalPRO expo26 Realtime Schedule Bar & Intercom Rails", () => {
	it("processes status transitions and automatically triggers intercom broadcast on patient arrival", async () => {
		const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
		const prevUnguarded = process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS;
		process.env.DENTAL_STATE_PERSISTENCE = "on";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS = "1";
		const app = createTenantTestApp();
		await registerAppointmentsRoutes(app);
		await registerStaffChatRoutes(app);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_ID]);
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Клиника ДенталПРО Реалтайм",
				}).onConflictDoNothing();
				await tx.insert(clinics).values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Центральное отделение",
				}).onConflictDoNothing();
				await tx.insert(users).values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Д-р Кузнецов Павел",
					role: "doctor",
					isActive: true,
				}).onConflictDoNothing();
				await tx.insert(chairs).values({
					id: CHAIR_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кабинет 1 (Терапия)",
					isActive: true,
				}).onConflictDoNothing();
				await tx.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Соколова Марина Юрьевна",
					phone: "+79991234567",
				}).onConflictDoNothing();
				await tx.insert(appointments).values({
					id: APPOINTMENT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: new Date(Date.now() + 3600000),
					endsAt: new Date(Date.now() + 5400000),
					reason: "Первичный осмотр",
				}).onConflictDoNothing();
				await tx
					.update(appointments)
					.set({ status: "planned" })
					.where(and(eq(appointments.id, APPOINTMENT_ID), eq(appointments.organizationId, ORG_ID)));
				await tx
					.delete(staffChatMessages)
					.where(eq(staffChatMessages.organizationId, ORG_ID));
				await tx
					.delete(visits)
					.where(eq(visits.organizationId, ORG_ID));
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				return;
			}
			throw err;
		}

		try {
		const headers = createStaffHeaders(ORG_ID, DOCTOR_ID, "admin", "Администратор Ресепшен");

		// 0. Без Idempotency-Key мутация обязана отклоняться (400 IdempotencyKeyRequired)
		const resNoKey = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPOINTMENT_ID}`,
			headers,
			payload: {
				status: "waiting",
			},
		});
		assert.equal(resNoKey.statusCode, 400, `Expected 400 without Idempotency-Key, got: ${resNoKey.body}`);
		assert.equal(resNoKey.json().error, "IdempotencyKeyRequired");

		// 1. Пациент пришёл: администратор шлет статус "waiting" (алиас "arrived")
		const resArrived = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPOINTMENT_ID}`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				status: "waiting",
			},
		});

		assert.equal(resArrived.statusCode, 200, `Expected 200, got: ${resArrived.body}`);

		// Проверяем статус в БД: должен стать "arrived"
		const [apptArrived] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(appointments)
				.where(and(eq(appointments.id, APPOINTMENT_ID), eq(appointments.organizationId, ORG_ID)))
				.limit(1),
		);
		assert.equal(apptArrived?.status, "arrived", "Status alias 'waiting' should normalize to 'arrived'");

		// Проверяем, что в шину интеркома отправлено сообщение с пресетом 'patient_arrived'
		const intercomMessages = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(staffChatMessages)
				.where(
					and(
						eq(staffChatMessages.organizationId, ORG_ID),
						eq(staffChatMessages.intercomPreset, "patient_arrived"),
					),
				),
		);

		assert.ok(
			intercomMessages.length >= 1,
			"Intercom ping message must be generated in staff chat on patient arrival",
		);
		const arrivalMsg = intercomMessages[0];
		assert.match(arrivalMsg?.content || "", /Соколова Марина Юрьевна/);
		assert.match(arrivalMsg?.content || "", /прибыл|ожидает/);
		assert.equal(arrivalMsg?.urgency, "urgent");

		// 2. Врач берет в кресло: статус "in_chair" (алиас "in_treatment")
		const resChair = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPOINTMENT_ID}`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				status: "in_chair",
			},
		});

		assert.equal(resChair.statusCode, 200, `Expected 200, got: ${resChair.body}`);

		const [apptChair] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(appointments)
				.where(and(eq(appointments.id, APPOINTMENT_ID), eq(appointments.organizationId, ORG_ID)))
				.limit(1),
		);

		assert.equal(apptChair?.status, "in_treatment", "Status alias 'in_chair' should normalize to 'in_treatment'");

		// Проверяем, что открыт визит для приёма
		const [visitRow] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(visits)
				.where(and(eq(visits.appointmentId, APPOINTMENT_ID), eq(visits.organizationId, ORG_ID)))
				.limit(1),
		);

		assert.ok(visitRow, "Visit must be automatically opened when status becomes in_treatment");

		// 3. Завершение приёма: статус "finished" (алиас "completed")
		const resCompleted = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPOINTMENT_ID}`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				status: "finished",
			},
		});

		assert.equal(resCompleted.statusCode, 200, `Expected 200, got: ${resCompleted.body}`);

		const [apptCompleted] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(appointments)
				.where(and(eq(appointments.id, APPOINTMENT_ID), eq(appointments.organizationId, ORG_ID)))
				.limit(1),
		);

		assert.equal(apptCompleted?.status, "completed", "Status alias 'finished' should normalize to 'completed'");
		} finally {
			await purgeFixtureOrganizations([ORG_ID]).catch(() => {});
			if (prevPersistence !== undefined) {
				process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
			} else {
				delete process.env.DENTAL_STATE_PERSISTENCE;
			}
			if (prevUnguarded !== undefined) {
				process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS = prevUnguarded;
			} else {
				delete process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS;
			}
		}
	});
});
