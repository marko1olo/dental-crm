import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7, type Appointment } from "@dental/shared";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { organizations, users } from "../../db/schema.js";
import {
	AppointmentStatusTransitionError,
	assertAppointmentStatusTransition,
	classifyAppointmentStatusTransition,
	InvalidAppointmentStatusError,
} from "../../routes/appointments/appointmentStatusTransitions.js";
import { registerAppointmentsRoutes } from "../../routes/appointments.js";
import { TOKEN_SECRET } from "../../routes/auth.js";
import { auditEvents } from "../../sampleData/audit.js";
import {
	chairId as CHAIR_ID,
	marinaPatientId as PATIENT_ID,
} from "../../sampleData/fixtureIds.js";
import { appointments as inMemoryAppointments } from "../../sampleData.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const ORG_ID = fixtureUuid("appointmentStatusTransitionMatrix", 1);
const DOCTOR_ID = fixtureUuid("appointmentStatusTransitionMatrix", 2);
const SESSION_ID = generateUuidV7();

/**
 * ХРАПОВИК: матрица переходов статуса приёма (досье R16, P0).
 *
 * ЧТО БЫЛО, замерено этим же файлом до правки (git revert-прогон):
 *
 *   PATCH /api/appointments/<id>/status {status:"planned"}   по completed → 200, статус менялся молча
 *   PATCH /api/appointments/<id>/status {status:"cancelled"} по completed → 200, статус менялся молча
 *   PATCH /api/appointments/<id>/status {status:"abracadabra"} → 400 (zod-enum), но статус БД "abracadabra"
 *                                                          коэрсировался в "planned" в ответах и гард-сравнениях
 *
 * МАТРИЦА. Канон клиники: planned → confirmed → arrived → in_treatment →
 * completed, ответвления cancelled/no_show. Back-переход — только с явным
 * reason (пишется в журнал аудита). Перенос запланированного (status не
 * меняется) и отмена плана (forward) не задеты — проверено ниже.
 *
 * БЕЗ БАЗЫ: in-memory режим (DENTAL_STATE_PERSISTENCE=off), переходы,
 * открывающие визит (in_treatment/completed), покрыты юнит-тестами матрицы.
 */

const APPOINTMENT_ID = "00000000-0000-4000-8000-000000000421";

function makeAppointment(status: Appointment["status"]): Appointment {
	return {
		id: APPOINTMENT_ID,
		organizationId: ORG_ID,
		patientId: PATIENT_ID,
		doctorUserId: DOCTOR_ID,
		chairId: CHAIR_ID,
		status,
		startsAt: "2026-12-17T10:00:00.000Z",
		endsAt: "2026-12-17T11:00:00.000Z",
		reason: "Гигиена",
		comment: null,
	};
}

describe("матрица переходов статуса приёма (досье R16, P0)", {
	concurrency: 1,
}, () => {
	let app: FastifyInstance;
	let token: string;
	const savedPersistence = process.env.DENTAL_STATE_PERSISTENCE;

	before(async () => {
		process.env.DENTAL_STATE_PERSISTENCE = "off";
		await purgeFixtureOrganizations([ORG_ID]);
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Status Matrix Test Clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Матрица Статусов",
					role: "doctor",
					isActive: true,
					currentSessionId: SESSION_ID,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { currentSessionId: sql`excluded.current_session_id`, isActive: true },
				});
		});
		app = createTenantTestApp();
		await registerAppointmentsRoutes(app);
		await app.ready();
		token = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor", sessionId: SESSION_ID },
			TOKEN_SECRET(),
		);
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		if (savedPersistence === undefined)
			delete process.env.DENTAL_STATE_PERSISTENCE;
		else process.env.DENTAL_STATE_PERSISTENCE = savedPersistence;
	});

	async function patchStatus(payload: Record<string, unknown>): Promise<{
		statusCode: number;
		body: Record<string, unknown>;
	}> {
		const res = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPOINTMENT_ID}/status`,
			headers: {
				"x-dente-clinic-token": token,
				"x-dente-staff-token": token,
				"idempotency-key": generateUuidV7(),
				"x-organization-id": ORG_ID,
				"x-user-id": DOCTOR_ID,
				"x-user-role": "doctor",
			},
			payload,
		});
		return {
			statusCode: res.statusCode,
			body: res.json() as Record<string, unknown>,
		};
	}

	function seed(status: Appointment["status"]): void {
		const idx = inMemoryAppointments.findIndex((a) => a.id === APPOINTMENT_ID);
		if (idx >= 0) inMemoryAppointments.splice(idx, 1);
		inMemoryAppointments.push(makeAppointment(status));
	}

	test("ДО-замер корня: completed → planned без reason теперь 409 с reasonRequired", async () => {
		seed("completed");
		const res = await patchStatus({ status: "planned" });
		assert.equal(
			res.statusCode,
			409,
			`Ожидался 409, получен ${res.statusCode}: ${JSON.stringify(res.body)}`,
		);
		assert.equal(res.body.code, "AppointmentStatusTransitionForbidden");
		assert.equal(res.body.fromStatus, "completed");
		assert.equal(res.body.toStatus, "planned");
		assert.equal(res.body.reasonRequired, true);
		// Статус не изменился молча.
		assert.equal(
			inMemoryAppointments.find((a) => a.id === APPOINTMENT_ID)?.status,
			"completed",
		);
	});

	test("completed → planned С reason — осознанный back-переход с аудитом", async () => {
		seed("completed");
		const auditBefore = auditEvents.filter(
			(e) => e.entityId === APPOINTMENT_ID,
		).length;
		const res = await patchStatus({
			status: "planned",
			reason: "Завершено ошибочно: пациент не пришёл",
		});
		assert.ok(
			res.statusCode === 200 || res.statusCode === 201,
			`Back-переход с reason должен проходить, получен ${res.statusCode}: ${JSON.stringify(res.body)}`,
		);
		assert.equal(
			inMemoryAppointments.find((a) => a.id === APPOINTMENT_ID)?.status,
			"planned",
		);
		const auditEntries = auditEvents.filter(
			(e) => e.entityId === APPOINTMENT_ID,
		);
		assert.ok(
			auditEntries.length > auditBefore,
			"Аудит-событие о back-переходе не записано",
		);
		const latest = auditEntries[0];
		assert.ok(latest, "Аудит-событие не найдено");
		assert.equal(latest.reason, "Завершено ошибочно: пациент не пришёл");
	});

	test("completed → cancelled без reason — 409; с reason — back-переход с аудитом", async () => {
		seed("completed");
		const denied = await patchStatus({ status: "cancelled" });
		assert.equal(denied.statusCode, 409);
		assert.equal(denied.body.code, "AppointmentStatusTransitionForbidden");
		assert.equal(denied.body.reasonRequired, true);

		const allowed = await patchStatus({
			status: "cancelled",
			reason: "Отмена результата: перезапуск лечения",
		});
		assert.ok(allowed.statusCode === 200 || allowed.statusCode === 201);
		assert.equal(
			inMemoryAppointments.find((a) => a.id === APPOINTMENT_ID)?.status,
			"cancelled",
		);
		const latest = auditEvents.find((e) => e.entityId === APPOINTMENT_ID);
		assert.equal(latest?.reason, "Отмена результата: перезапуск лечения");
	});

	test("неизвестный статус из API — честный 4xx, а не молчаливый planned", async () => {
		seed("planned");
		const res = await patchStatus({ status: "abracadabra" });
		assert.ok(
			res.statusCode >= 400 && res.statusCode < 500,
			`Неизвестный статус должен давать 4xx, получен ${res.statusCode}`,
		);
		assert.equal(
			inMemoryAppointments.find((a) => a.id === APPOINTMENT_ID)?.status,
			"planned",
		);
		// Unknown-статус записи (порча БД) не коэрсируется в planned в матрице.
		assert.equal(
			classifyAppointmentStatusTransition("abracadabra", "planned"),
			"unknown",
		);
		assert.throws(
			() => assertAppointmentStatusTransition("abracadabra", "planned", null),
			InvalidAppointmentStatusError,
		);
	});

	test("легитимные forward-переходы проходят: planned → confirmed, planned → cancelled", async () => {
		seed("planned");
		const confirm = await patchStatus({ status: "confirmed" });
		assert.ok(
			confirm.statusCode === 200 || confirm.statusCode === 201,
			`planned → confirmed должен проходить: ${JSON.stringify(confirm.body)}`,
		);

		seed("planned");
		const cancel = await patchStatus({ status: "cancelled" });
		assert.ok(
			cancel.statusCode === 200 || cancel.statusCode === 201,
			`planned → cancelled должен проходить: ${JSON.stringify(cancel.body)}`,
		);
	});

	test("перенос запланированного на другой день не тронут: status не меняется", async () => {
		seed("planned");
		const res = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPOINTMENT_ID}`,
			headers: {
				"x-dente-clinic-token": token,
				"x-dente-staff-token": token,
				"idempotency-key": generateUuidV7(),
				"x-organization-id": ORG_ID,
				"x-user-id": DOCTOR_ID,
				"x-user-role": "doctor",
			},
			payload: {
				startsAt: "2026-12-18T10:00:00.000Z",
				endsAt: "2026-12-18T11:00:00.000Z",
			},
		});
		assert.ok(
			res.statusCode === 200 || res.statusCode === 201,
			`Перенос должен проходить: ${res.statusCode} ${res.body}`,
		);
		assert.equal(
			inMemoryAppointments.find((a) => a.id === APPOINTMENT_ID)?.status,
			"planned",
		);
	});

	test("юнит-матрица: канон forward, back только с reason, запрещённые — отказ", () => {
		// Канон вперёд.
		for (const [from, to] of [
			["planned", "confirmed"],
			["planned", "in_treatment"],
			["confirmed", "arrived"],
			["arrived", "in_treatment"],
			["in_treatment", "completed"],
			["in_treatment", "no_show"],
		] as const) {
			assert.equal(
				classifyAppointmentStatusTransition(from, to),
				"forward",
				`${from} → ${to}`,
			);
			assert.doesNotThrow(() =>
				assertAppointmentStatusTransition(from, to, null),
			);
		}
		// Отмена/неявка с любого живого этапа.
		for (const from of [
			"planned",
			"confirmed",
			"arrived",
			"in_treatment",
		] as const) {
			for (const to of ["cancelled", "no_show"] as const) {
				assert.equal(classifyAppointmentStatusTransition(from, to), "forward");
			}
		}
		// Back без reason — отказ, с reason — разрешён.
		assert.equal(
			classifyAppointmentStatusTransition("in_treatment", "arrived"),
			"backward",
		);
		assert.throws(
			() => assertAppointmentStatusTransition("in_treatment", "arrived", null),
			AppointmentStatusTransitionError,
		);
		assert.doesNotThrow(() =>
			assertAppointmentStatusTransition(
				"in_treatment",
				"arrived",
				"Пациент вышел в холл",
			),
		);
		// Запрещённые перепрыгивания.
		assert.equal(
			classifyAppointmentStatusTransition("planned", "completed"),
			"forbidden",
		);
		assert.equal(
			classifyAppointmentStatusTransition("cancelled", "in_treatment"),
			"backward",
		);
		assert.throws(
			() =>
				assertAppointmentStatusTransition("cancelled", "in_treatment", null),
			AppointmentStatusTransitionError,
		);
		assert.doesNotThrow(() =>
			assertAppointmentStatusTransition(
				"cancelled",
				"in_treatment",
				"Возобновление лечения после отмены",
			),
		);
		// Noop и unknown.
		assert.equal(
			classifyAppointmentStatusTransition("planned", "planned"),
			"noop",
		);
		assert.equal(
			classifyAppointmentStatusTransition("completed", "abracadabra"),
			"unknown",
		);
	});
});
