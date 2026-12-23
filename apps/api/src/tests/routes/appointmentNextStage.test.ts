import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import {
  appointments,
  chairs,
  clinics,
  idempotencyKeys,
  organizations,
  patients,
  users,
} from "../../db/schema.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import { registerAppointmentsRoutes } from "../../routes/appointments.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { TOKEN_SECRET } from "../../routes/auth.js";
import {
  fixtureUuid,
  purgeFixtureOrganizations,
  withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("appointmentNextStage", 1);
const DOCTOR_ID = fixtureUuid("appointmentNextStage", 2);
const CLINIC_ID = fixtureUuid("appointmentNextStage", 3);
const CHAIR_ID = fixtureUuid("appointmentNextStage", 4);
const PATIENT_ID = fixtureUuid("appointmentNextStage", 5);
const PARENT_APPT_ID = fixtureUuid("appointmentNextStage", 6);
const SESSION_ID = generateUuidV7();

describe("Appointment Next Stage Sequential Visits", () => {
  let app: FastifyInstance;

  before(async () => {
    await purgeFixtureOrganizations([ORG_ID]);
    invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
    await withFixtureTenant(ORG_ID, async (tx) => {
      await tx.insert(organizations).values({
        id: ORG_ID,
        name: "Appointment Next Stage Clinic",
      }).onConflictDoNothing();
      await tx.insert(users).values({
        id: DOCTOR_ID,
        organizationId: ORG_ID,
        fullName: "Врач Следующий Этап",
        role: "doctor",
        isActive: true,
        currentSessionId: SESSION_ID,
      }).onConflictDoUpdate({
        target: users.id,
        set: { currentSessionId: sql`excluded.current_session_id`, isActive: true },
      });
      await tx.insert(clinics).values({
        id: CLINIC_ID,
        organizationId: ORG_ID,
        name: "Отделение Этапов",
      }).onConflictDoNothing();
      await tx.insert(chairs).values({
        id: CHAIR_ID,
        organizationId: ORG_ID,
        clinicId: CLINIC_ID,
        name: "Кресло 1",
        isActive: true,
      }).onConflictDoNothing();
      await tx.insert(patients).values({
        id: PATIENT_ID,
        organizationId: ORG_ID,
        fullName: "Пациент Этапов",
        phone: "+79991112233",
      }).onConflictDoNothing();
      await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_ID));
      await tx.delete(appointments).where(eq(appointments.organizationId, ORG_ID));
      await tx.insert(appointments).values({
        id: PARENT_APPT_ID,
        organizationId: ORG_ID,
        patientId: PATIENT_ID,
        doctorUserId: DOCTOR_ID,
        chairId: CHAIR_ID,
        status: "completed",
        startsAt: new Date("2026-08-10T10:00:00.000Z"),
        endsAt: new Date("2026-08-10T11:00:00.000Z"),
        reason: "Эндодонтия: этап 1 (мех. обработка каналов)",
        comment: "Полость вскрыта, каналы расширены",
        stageIndex: 1,
        clinicalStage: "Этап 1: Экстирпация пульпы",
        toothNumber: 16,
        diagnosisMkb10: "K04.0",
      });
    });

    app = createTenantTestApp();
    await registerAppointmentsRoutes(app);
  });

  after(async () => {
    await app.close();
    invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
    await purgeFixtureOrganizations([ORG_ID]);
  });

  test("creates next-stage appointment with inherited clinical fields without admin secret (Mandate 8e)", async () => {
    const token = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor", sessionId: SESSION_ID }, TOKEN_SECRET());

    const parentId = PARENT_APPT_ID;

    const payload = {
      clinicalStage: "Этап 2: Обтурация корневых каналов",
      intervalDays: 10,
      durationMinutes: 45,
      startsAt: "2026-08-20T10:00:00.000Z",
      endsAt: "2026-08-20T10:45:00.000Z",
    };

    const response = await app.inject({
      method: "POST",
      url: `/api/appointments/${parentId}/next-stage`,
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

    assert.equal(response.statusCode, 201, `Failed with ${response.body}`);
    const body = JSON.parse(response.body);
    assert.equal(body.success, true);
    assert.ok(body.appointment);

    const nextAppt = body.appointment;
    assert.equal(nextAppt.parentAppointmentId, parentId);
    assert.equal(nextAppt.stageIndex, 2);
    assert.equal(nextAppt.toothNumber, 16);
    assert.equal(nextAppt.diagnosisMkb10, "K04.0");
    assert.equal(nextAppt.patientId, PATIENT_ID);
    assert.equal(nextAppt.doctorUserId, DOCTOR_ID);
    assert.equal(nextAppt.chairId, CHAIR_ID);
    assert.equal(nextAppt.clinicalStage, "Этап 2: Обтурация корневых каналов");
  });

  test("returns 404 if parent appointment does not exist", async () => {
    const token = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor", sessionId: SESSION_ID }, TOKEN_SECRET());

    const response = await app.inject({
      method: "POST",
      url: "/api/appointments/00000000-0000-4000-8000-000000000999/next-stage",
      headers: {
        "x-dente-clinic-token": token,
        "x-dente-staff-token": token,
        "idempotency-key": generateUuidV7(),
        "x-organization-id": ORG_ID,
        "x-user-id": DOCTOR_ID,
        "x-user-role": "doctor",
      },
      payload: {},
    });

    assert.equal(response.statusCode, 404);
  });
});
