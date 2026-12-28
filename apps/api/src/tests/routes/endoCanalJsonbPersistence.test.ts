import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerEndoRoutes } from "../../routes/odontogram/endoRoutes.js";
import { registerStatusRoutes } from "../../routes/odontogram/statusRoutes.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { organizations, patients, staffSessions, toothStates, toothStateHistory, users } from "../../db/schema.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { and, eq } from "drizzle-orm";

describe("Red Team Endo JSONB & Wheeler Persistence [END-03..07]", () => {
	const app = Fastify({ logger: false });
	const testOrgId = "a1111111-1111-4111-8111-111111111111";
	const testPatientId = "b2222222-2222-4222-8222-222222222222";
	const testDoctorId = "c3333333-3333-4333-8333-333333333333";
	const testToothNumber = 16; // Верхний моляр Wheeler (4 канала: MB1, MB2, DB, P)
	let doctorAuthHeaders: Record<string, string> = {};

	before(async () => {
		registerEndoRoutes(app);
		registerStatusRoutes(app);
		await app.ready();

		// Инициализация тестовой организации, врача и пациента в БД
		await withTenantWriteCtx(testOrgId, async (tx) => {
			await tx.insert(organizations).values({
				id: testOrgId,
				name: "Клиника Эндодонтии Red Team",
				createdAt: new Date(),
				updatedAt: new Date(),
			}).onConflictDoNothing();

			await tx.insert(users).values({
				id: testDoctorId,
				organizationId: testOrgId,
				fullName: "Доктор Эндодонтист",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			}).onConflictDoNothing();

			await tx.insert(patients).values({
				id: testPatientId,
				organizationId: testOrgId,
				fullName: "Кузнецов Эндодонтический Пациент",
				phone: "+79991112233",
				birthDate: "1988-04-12",
				administrativeProfile: {
					gender: "male",
				},
				createdAt: new Date(),
				updatedAt: new Date(),
			}).onConflictDoNothing();

			// Очистка предыдущего состояния зуба
			await tx.delete(toothStates).where(
				and(
					eq(toothStates.organizationId, testOrgId),
					eq(toothStates.patientId, testPatientId),
					eq(toothStates.toothNumber, testToothNumber),
				),
			);
		});

		const doctorSession = await issueStaffSession({
			organizationId: testOrgId,
			user: {
				id: testDoctorId,
				fullName: "Доктор Эндодонтист",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		doctorAuthHeaders = {
			authorization: `Bearer ${doctorSession.staffToken}`,
		};
	});

	after(async () => {
		// Очистка тестовых данных
		try {
			await withTenantWriteCtx(testOrgId, async (tx) => {
				await tx.delete(toothStates).where(
					and(
						eq(toothStates.organizationId, testOrgId),
						eq(toothStates.patientId, testPatientId),
					),
				);
				await tx.delete(toothStateHistory).where(
					and(
						eq(toothStateHistory.organizationId, testOrgId),
						eq(toothStateHistory.patientId, testPatientId),
					),
				);
				await tx.delete(staffSessions).where(
					and(
						eq(staffSessions.organizationId, testOrgId),
						eq(staffSessions.userId, testDoctorId),
					),
				);
			});
		} catch (cleanupErr) {
			console.warn("endoCanalJsonbPersistence cleanup warning:", cleanupErr);
		}
		await app.close();
	});

	it("[END-03 & END-04] Сохраняет canalMeasurements в типизированный JSONB, чистый notes и реальный апекслокатор", async () => {
		const payload = {
			canals: [
				{ canalName: "MB1", workingLengthMm: 21.0, masterFile: "#25.04", masterCone: "Гуттаперча 0.04", referencePoint: "MB бугор", apexLocatorReading: "0.0 (Apex)" },
				{ canalName: "MB2", workingLengthMm: 20.0, masterFile: "#20.04", masterCone: "Гуттаперча 0.04", referencePoint: "MB бугор", apexLocatorReading: "-0.5 мм" },
				{ canalName: "DB", workingLengthMm: 20.5, masterFile: "#25.04", masterCone: "Гуттаперча 0.04", referencePoint: "DB бугор", apexLocatorReading: "0.0 (Apex)" },
				{ canalName: "P", workingLengthMm: 22.0, masterFile: "#30.04", masterCone: "Гуттаперча 0.04", referencePoint: "P бугор", apexLocatorReading: "0.0 (Apex)" },
			],
			notes: "Болезненность при перкуссии отсутствует. Полость раскрыта, каналы высушены.",
			irrigation: "NaOCl 3% + EDTA 17% (УЗ-активация)",
			rotarySystem: "WaveOne Gold / ProTaper Next",
			stageStamp: "COMPLETED",
			apexLocator: "MB1,DB,P: 0.0; MB2: -0.5",
		};

		const postRes = await app.inject({
			method: "POST",
			url: `/api/patients/${testPatientId}/tooth-states/${testToothNumber}/endo`,
			headers: doctorAuthHeaders,
			payload,
		});

		assert.equal(postRes.statusCode, 200);
		const postBody = postRes.json();
		assert.equal(postBody.success, true);
		assert.equal(postBody.toothNumber, testToothNumber);
		assert.equal(postBody.notes, payload.notes, "Заметки врача не должны быть JSON.stringify помойкой!");
		assert.equal(postBody.canalMeasurements.length, 4, "Все 4 канала Wheeler сохранены в JSONB");

		// Проверка чтения из БД через GET
		const getRes = await app.inject({
			method: "GET",
			url: `/api/patients/${testPatientId}/tooth-states/${testToothNumber}/endo`,
			headers: doctorAuthHeaders,
		});

		assert.equal(getRes.statusCode, 200);
		const getBody = getRes.json();
		assert.equal(getBody.success, true);
		assert.equal(getBody.notes, payload.notes);
		assert.ok(Array.isArray(getBody.canalMeasurements));
		assert.equal(getBody.canalMeasurements.length, 4);

		// Проверка сохранности показаний апекслокатора по каждому каналу
		const mb2 = getBody.canalMeasurements.find((c: { canalName?: string }) => c.canalName === "MB2");
		assert.ok(mb2);
		assert.equal(mb2.workingLengthMm, 20.0);
		assert.equal(mb2.apexLocatorReading, "-0.5 мм");
		assert.equal(mb2.masterFile, "#20.04");

		// Проверка физической записи в PostgreSQL 18
		const [dbRow] = await withTenantReadCtx(testOrgId, (tx) =>
			tx.select().from(toothStates).where(
				and(
					eq(toothStates.organizationId, testOrgId),
					eq(toothStates.patientId, testPatientId),
					eq(toothStates.toothNumber, testToothNumber),
				),
			),
		);
		assert.ok(dbRow);
		assert.equal(dbRow.notes, payload.notes);
		assert.ok(Array.isArray(dbRow.canalMeasurements));
		assert.equal(dbRow.canalMeasurements.length, 4);
		assert.ok(dbRow.clinicalData && typeof dbRow.clinicalData === "object", "Колонка clinical_data в tooth_states должна быть заполнена");
		assert.equal(Reflect.get(dbRow.clinicalData, "irrigation"), payload.irrigation);
		assert.equal(Reflect.get(dbRow.clinicalData, "rotarySystem"), payload.rotarySystem);
		assert.equal(Reflect.get(dbRow.clinicalData, "stageStamp"), payload.stageStamp);
	});

	it("[DEF-ENDO-01] POST /api/odontogram/status сохраняет canalMeasurements в toothStates без потерь", async () => {
		const statusPayload = {
			patientId: testPatientId,
			toothNumber: 46, // Нижний моляр
			toothNumbers: [46],
			state: "Root_Canal_Treated",
			canalMeasurements: [
				{ canalName: "MB", workingLengthMm: 21.5, masterFile: "#25.04", apexLocatorReading: "0.0 (Apex)" },
				{ canalName: "ML", workingLengthMm: 21.0, masterFile: "#25.04", apexLocatorReading: "0.0 (Apex)" },
				{ canalName: "D", workingLengthMm: 22.0, masterFile: "#30.04", apexLocatorReading: "0.0 (Apex)" },
			],
			notes: "Обтурация каналов зуба 46",
		};

		const res = await app.inject({
			method: "POST",
			url: "/api/odontogram/status",
			headers: doctorAuthHeaders,
			payload: statusPayload,
		});

		assert.equal(res.statusCode, 200);
		const body = res.json();
		assert.equal(body.success, true);
		assert.ok(Array.isArray(body.states));
		assert.equal(body.states[0]?.toothNumber, 46);
		assert.ok(Array.isArray(body.states[0]?.canalMeasurements));
		assert.equal(body.states[0]?.canalMeasurements.length, 3, "canalMeasurements сохранены в statusRoutes.ts");

		// Проверка чтения из БД
		const [dbRow46] = await withTenantReadCtx(testOrgId, (tx) =>
			tx.select().from(toothStates).where(
				and(
					eq(toothStates.organizationId, testOrgId),
					eq(toothStates.patientId, testPatientId),
					eq(toothStates.toothNumber, 46),
				),
			),
		);
		assert.ok(dbRow46);
		assert.ok(Array.isArray(dbRow46.canalMeasurements));
		assert.equal(dbRow46.canalMeasurements.length, 3);
	});
});
