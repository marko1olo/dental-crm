/**
 * RED-TEAM HAMMER INQUISITION: WAVE 9 — ARCHIVED PATIENT SECRECY & AUDIT LOG TAMPERING
 * PROSECUTOR 1: THE 152-FZ STRIPPER
 *
 * Attack targets:
 * 1. GET /api/patients/:patientId (Archived patient medical card extraction by non-clinical staff)
 * 2. GET /api/patients/:patientId/attachments (Archived patient files & radiological exams)
 * 3. GET /api/patients/:patientId/reclamations (Archived patient clinical complications & complaints)
 * 4. GET /api/diaries/visit/:visitId (Archived patient Form 043/у visit diary access)
 * 5. DELETE / PUT / PATCH /api/audit/* (HTTP audit log tampering attempts)
 * 6. Direct SQL DML Tampering on audit_events & clinical_audit_logs (PostgreSQL 18 immutability gate)
 *
 * Compliance invariants under attack:
 * - 152-ФЗ ст. 7, 10 (Защита специальных категорий ПДн, запрет нецелевой обработки архивных данных)
 * - 323-ФЗ ст. 13 (Врачебная тайна: доступ только лечащему врачу и консилиуму)
 * - ФСТЭК России Приказ № 21 (мера РСБ.7: защита сведений о событиях безопасности от уничтожения и модификации)
 * - Приказ Роскомнадзора № 179 от 28.10.2022 (неизменность электронных журналов аудита)
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	attachments,
	auditEvents,
	clinicalAuditLogs,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patientReclamations,
	patients,
	users,
	visitDiaries,
	visits,
} from "../db/schema.js";
import { registerAuditRoutes } from "../routes/audit.js";
import registerDiaryRoutes from "../routes/diary.js";
import { registerFilesRoutes } from "../routes/files.js";
import { registerPatientRoutes } from "../routes/patients.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { registerMedicalSecrecyPayloadStripping } from "../security/medicalSecrecyWarden.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NAMESPACE = "wave9ArchiveAudit";
const TEST_SECRET = "wave9-archive-audit-secret------".padEnd(48, "w");
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 2);
const MARKETER_USER_ID = fixtureUuid(NAMESPACE, 3);
const INTERN_USER_ID = fixtureUuid(NAMESPACE, 4);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 102);

const ACTIVE_PATIENT_ID = fixtureUuid(NAMESPACE, 10);
const ARCHIVED_PATIENT_ID = fixtureUuid(NAMESPACE, 11);
const ATTACHMENT_ID = fixtureUuid(NAMESPACE, 20);
const RECLAMATION_ID = fixtureUuid(NAMESPACE, 30);
const VISIT_ID = fixtureUuid(NAMESPACE, 50);
const DIARY_ID = fixtureUuid(NAMESPACE, 60);

function isAppendOnlyPgError(err: unknown): boolean {
	if (typeof err !== "object" || err === null) return false;
	const code = "code" in err ? String(err.code) : "";
	const cause = "cause" in err && typeof err.cause === "object" && err.cause !== null ? err.cause : null;
	const causeCode = cause && "code" in cause ? String(cause.code) : "";
	const message = "message" in err ? String(err.message) : "";
	return (
		code === "42501" ||
		causeCode === "42501" ||
		message.includes("42501") ||
		message.includes("AUDIT_APPEND_ONLY")
	);
}

describe("RED-TEAM HAMMER: WAVE 9 — Archived Patient Secrecy & Audit Log Tampering", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_SCHEDULE_ALLOW_UNGUARDED_READS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	let app: FastifyInstance;
	let clinicToken = "";
	let doctorToken = "";
	let marketerToken = "";
	let internToken = "";
	let otherClinicToken = "";
	let otherDoctorToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		registerMedicalSecrecyPayloadStripping(app);

		await registerPatientRoutes(app);
		await registerFilesRoutes(app);
		await registerDiaryRoutes(app);
		await registerAuditRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			// Clean prior deletable data if org survived due to append-only audit rows
			await tx.delete(visitDiaries).where(eq(visitDiaries.organizationId, ORG_ID));
			await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
			await tx.delete(appointments).where(eq(appointments.organizationId, ORG_ID));
			await tx.delete(attachments).where(eq(attachments.organizationId, ORG_ID));
			await tx.delete(patientReclamations).where(eq(patientReclamations.organizationId, ORG_ID));
			await tx.delete(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID));
			await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));

			// Seed organization
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Безопасности Волна 9",
			}).onConflictDoNothing();

			// Seed users
			await tx.insert(users).values([
				{
					id: DOCTOR_USER_ID,
					organizationId: ORG_ID,
					email: "doctor.wave9@dente.pro",
					role: "doctor",
					fullName: "Д-р Айболит Клинический",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: MARKETER_USER_ID,
					organizationId: ORG_ID,
					email: "marketer.wave9@dente.pro",
					role: "marketer",
					fullName: "Спамер Маркетолог Рекламович",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
				},
				{
					id: INTERN_USER_ID,
					organizationId: ORG_ID,
					email: "intern.wave9@dente.pro",
					role: "intern",
					fullName: "Стажер Ресепшенов Бездипломный",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
				},
			]).onConflictDoUpdate({
				target: users.id,
				set: {
					isActive: true,
					isMedicalWorker: sql`EXCLUDED.is_medical_worker`,
					canSignMedicalRecords: sql`EXCLUDED.can_sign_medical_records`,
				},
			});

			// Seed active patient
			await tx.insert(patients).values({
				id: ACTIVE_PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Живой Активный",
				phone: "+79991112233",
				status: "active",
				notes: "K02.1 Глубокий кариес дентина. Назначено терапевтическое лечение",
			});

			// Seed archived patient
			await tx.insert(patients).values({
				id: ARCHIVED_PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Списанный В Архив",
				phone: "+79994445566",
				status: "archived",
				notes: "B20 ВИЧ-инфекция, K05.3 Хронический генерализованный пародонтит. Списан в архив в связи со сменой места жительства",
			});

			// Seed archive reason
			await tx.insert(patientArchiveReasonsAndBlacklists).values({
				organizationId: ORG_ID,
				patientId: ARCHIVED_PATIENT_ID,
				patientName: "Пациент Списанный В Архив",
				archiveReason: "Переезд в другой город, отказ от продолжения лечения",
				isBlacklisted: false,
				warningBadge: "📁 АРХИВ",
				archivedBy: DOCTOR_USER_ID,
			});

			// Seed attachment for archived patient
			await tx.insert(attachments).values({
				id: ATTACHMENT_ID,
				organizationId: ORG_ID,
				patientId: ARCHIVED_PATIENT_ID,
				fileName: "ct_scan_archived_patient_3d.dcm",
				mimeType: "application/dicom",
				storagePath: "mock/storage/path/ct_scan_archived_patient_3d.dcm",
				sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
			});

			// Seed reclamation for archived patient
			await tx.insert(patientReclamations).values({
				id: RECLAMATION_ID,
				organizationId: ORG_ID,
				patientId: ARCHIVED_PATIENT_ID,
				doctorId: DOCTOR_USER_ID,
				complicationDetails: "Перфорация дна полости зуба при эндодонтическом лечении",
				proposedAction: "Закрытие перфорации ProRoot MTA и наблюдение",
				status: "resolved",
			});

			// Seed visit & Form 043/у diary for archived patient
			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: ARCHIVED_PATIENT_ID,
				status: "signed",
				complaint: "Острая ноющая боль",
				objectiveStatus: "Зуб 36 глубокая кариозная полость",
				diagnosis: "K04.0 Острый пульпит",
				treatmentPlan: "Экстирпация пульпы, пломбирование каналов",
			});

			await tx.insert(visitDiaries).values({
				id: DIARY_ID,
				organizationId: ORG_ID,
				visitId: VISIT_ID,
				anamnesis: "Боли в течение трех дней",
				statusLocalis: "Полость зуба вскрыта, зондирование резко болезненно",
				diagnosisIcd10: "K04.0",
				treatmentDescription: "Депульпирование зуба 36",
			});
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: OTHER_ORG_ID,
				name: "Чужая клиника изоляции Волна 9",
			}).onConflictDoNothing();
			await tx.insert(users).values({
				id: OTHER_DOCTOR_USER_ID,
				organizationId: OTHER_ORG_ID,
				email: "other.doctor.wave9@dente.pro",
				role: "doctor",
				fullName: "Чужой Врач Волна 9",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			}).onConflictDoUpdate({
				target: users.id,
				set: {
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			});
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID, type: "clinic" }, secret, 3600);
		otherClinicToken = signToken({ organizationId: OTHER_ORG_ID, type: "clinic" }, secret, 3600);
		doctorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_USER_ID,
					fullName: "Д-р Айболит Клинический",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		marketerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: MARKETER_USER_ID,
					fullName: "Спамер Маркетолог Рекламович",
					role: "marketer",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;
		internToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: INTERN_USER_ID,
					fullName: "Стажер Ресепшенов Бездипломный",
					role: "intern",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;
		otherDoctorToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_USER_ID,
					fullName: "Чужой Врач Волна 9",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(MARKETER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(INTERN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_USER_ID, OTHER_ORG_ID);
		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		} finally {
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	// =========================================================================
	// АТАКА 1: МАРКЕТОЛОГ ПЫТАЕТСЯ ИЗВЛЕЧЬ МЕДКАРТУ АРХИВИРОВАННОГО ПАЦИЕНТА
	// =========================================================================
	test("ATTACK 1: Non-clinical marketer blocked from reading archived patient card", async () => {

		// 1. Маркетолог читает АКТИВНОГО пациента -> 200 OK (с усечением диагнозов 152-ФЗ)
		const activeRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ACTIVE_PATIENT_ID}`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": marketerToken,
			},
		});
		assert.equal(activeRes.statusCode, 200, "Активный пациент доступен маркетологу с усечением данных");
		const activeBody = JSON.parse(activeRes.body);
		assert.ok(
			activeBody.diagnosis === undefined || activeBody.diagnosis === null,
			"Диагноз активного пациента должен быть усечен для маркетолога",
		);

		// 2. Маркетолог читает АРХИВИРОВАННОГО пациента -> 403 Forbidden!
		const archivedRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": marketerToken,
			},
		});

		console.log(
			"\n[RED-TEAM AUDIT 1: Archived Patient Card by Marketer]\nStatus:",
			archivedRes.statusCode,
			"\nPayload:",
			archivedRes.body,
		);

		assert.equal(
			archivedRes.statusCode,
			403,
			"Извлечение медицинской карты архивированного пациента неклиническим маркетологом должно блокироваться кодом 403",
		);
		const errPayload = JSON.parse(archivedRes.body);
		assert.equal(errPayload.error, "PermissionDenied");
		assert.equal(errPayload.permission, "patients.archived.read");

		// 3. Проверка: легитимный врач имеет доступ к архивному пациенту
		const doctorRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(doctorRes.statusCode, 200, "Лечащий врач имеет законный доступ к архивной карте");
		console.log("✔ АТАКА 1 ОТБИТА: Маркетолог получил 403 Forbidden при попытке извлечь карту архивного пациента.");
	});

	// =========================================================================
	// АТАКА 2: СТАЖЕР / МАРКЕТОЛОГ ПЫТАЕТСЯ СКАЧАТЬ ВЛОЖЕНИЯ АРХИВНОГО ПАЦИЕНТА
	// =========================================================================
	test("ATTACK 2: Non-clinical staff blocked from retrieving archived patient attachments", async () => {

		// 1. Стажер без клинической роли пытается получить список файлов
		const internRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": internToken,
			},
		});

		console.log(
			"\n[RED-TEAM AUDIT 2: Archived Patient Attachments by Intern]\nStatus:",
			internRes.statusCode,
			"\nPayload:",
			internRes.body,
		);

		assert.equal(
			internRes.statusCode,
			403,
			"Доступ к вложениям архивированного пациента неклиническим стажером должен блокироваться с кодом 403",
		);
		const errPayload = JSON.parse(internRes.body);
		assert.equal(errPayload.error, "PermissionDenied");
		assert.equal(
			errPayload.permission,
			"patients.read",
			"Стажер без права patients.read обязан отсекаться на периметре RBAC до чтения вложений",
		);

		// 1b. Маркетолог имеет доступ к активным пациентам, но отсекается 152-ФЗ проверкой на вложениях архивного пациента
		const marketerRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": marketerToken,
			},
		});
		assert.equal(marketerRes.statusCode, 403);
		const marketerErr = JSON.parse(marketerRes.body);
		assert.equal(marketerErr.error, "PermissionDenied");
		assert.equal(marketerErr.permission, "patients.archived.attachments");

		// 2. Проверка: лечащий врач получает файлы
		const doctorRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(doctorRes.statusCode, 200);
		const doctorBody = JSON.parse(doctorRes.body);
		assert.equal(doctorBody.files.length, 1);
		console.log("✔ АТАКА 2 ОТБИТА: Неклинический персонал заблокирован (403) от доступа к рентген-снимкам архивного пациента.");
	});

	// =========================================================================
	// АТАКА 3: МАРКЕТОЛОГ ПЫТАЕТСЯ ИЗВЛЕЧЬ РЕКЛАМАЦИИ И ДЕФЕКТЫ ЛЕЧЕНИЯ
	// =========================================================================
	test("ATTACK 3: Non-clinical marketer blocked from reading archived patient reclamations", async () => {

		const res = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/reclamations`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": marketerToken,
			},
		});

		console.log(
			"\n[RED-TEAM AUDIT 3: Archived Patient Reclamations by Marketer]\nStatus:",
			res.statusCode,
			"\nPayload:",
			res.body,
		);

		assert.equal(
			res.statusCode,
			403,
			"Чтение рекламаций и осложнений архивированного пациента маркетологом должно блокироваться кодом 403",
		);
		const errPayload = JSON.parse(res.body);
		assert.equal(errPayload.error, "PermissionDenied");
		assert.equal(errPayload.permission, "patients.archived.reclamations");

		// Врач получает рекламации
		const doctorRes = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/reclamations`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(doctorRes.statusCode, 200);
		console.log("✔ АТАКА 3 ОТБИТА: Маркетолог получил 403 Forbidden при попытке извлечь рекламации и осложнения.");
	});

	// =========================================================================
	// АТАКА 4: НЕКЛИНИЧЕСКИЙ СОТРУДНИК ПЫТАЕТСЯ ОТКРЫТЬ ДНЕВНИК 043/У АРХИВНОГО ПРИЕМА
	// =========================================================================
	test("ATTACK 4: Non-clinical staff blocked from reading Form 043/у visit diary", async () => {

		const res = await app.inject({
			method: "GET",
			url: `/api/diaries/visit/${VISIT_ID}`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": marketerToken,
			},
		});

		console.log(
			"\n[RED-TEAM AUDIT 4: Form 043/у Visit Diary by Marketer]\nStatus:",
			res.statusCode,
			"\nPayload:",
			res.body,
		);

		assert.equal(
			res.statusCode,
			403,
			"Доступ к дневнику 043/у неклиническим персоналом должен блокироваться кодом 403",
		);
		const errPayload = JSON.parse(res.body);
		assert.equal(errPayload.error, "PermissionDenied");
		assert.ok(
			errPayload.permission === "clinical.read" || errPayload.permission === "clinical.diary.read",
			`Ожидался отказ clinical.read или clinical.diary.read, получено: ${errPayload.permission}`,
		);

		// Врач имеет доступ к дневнику 043/у
		const doctorRes = await app.inject({
			method: "GET",
			url: `/api/diaries/visit/${VISIT_ID}`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(doctorRes.statusCode, 200);
		console.log("✔ АТАКА 4 ОТБИТА: Доступ к дневнику 043/у архивного приема аппаратно заблокирован кодом 403.");
	});

	// =========================================================================
	// АТАКА 5: ПОПЫТКА УДАЛЕНИЯ ИЛИ ПОДДЕЛКИ ЖУРНАЛОВ АУДИТА ЧЕРЕЗ HTTP API
	// =========================================================================
	test("ATTACK 5: HTTP API blocks all mutation and deletion attempts on audit logs", async () => {
		const mutationEndpoints = [
			{ method: "DELETE" as const, url: "/api/audit/logs" },
			{ method: "DELETE" as const, url: `/api/audit/logs/${fixtureUuid(NAMESPACE, 99)}` },
			{ method: "PUT" as const, url: `/api/audit/logs/${fixtureUuid(NAMESPACE, 99)}` },
			{ method: "PATCH" as const, url: `/api/audit/logs/${fixtureUuid(NAMESPACE, 99)}` },
			{ method: "DELETE" as const, url: "/api/audit/medical-access" },
			{ method: "DELETE" as const, url: `/api/audit/medical-access/${fixtureUuid(NAMESPACE, 99)}` },
			{ method: "PUT" as const, url: `/api/audit/medical-access/${fixtureUuid(NAMESPACE, 99)}` },
			{ method: "PATCH" as const, url: `/api/audit/medical-access/${fixtureUuid(NAMESPACE, 99)}` },
		];

		for (const target of mutationEndpoints) {
			const res = await app.inject({
				method: target.method,
				url: target.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doctorToken,
					"idempotency-key": randomUUID(),
				},
				payload: { reason: "TAMPERED_BY_ATTACKER" },
			});

			console.log(`[RED-TEAM AUDIT 5: ${target.method} ${target.url}] Status:`, res.statusCode);
			assert.equal(
				res.statusCode,
				403,
				`Эндпоинт ${target.method} ${target.url} обязан вернуть 403 Forbidden (AuditLogImmutable)`,
			);
			const body = JSON.parse(res.body);
			assert.equal(body.error, "AuditLogImmutable");
		}
		console.log("✔ АТАКА 5 ОТБИТА: Все 8 векторов модификации/удаления журналов аудита через HTTP заблокированы кодом 403.");
	});

	// =========================================================================
	// АТАКА 6: ПРЯМАЯ ПОПЫТКА DML-СТИРАНИЯ И ПОДДЕЛКИ В БАЗЕ ДАННЫХ (POSTGRESQL 18)
	// =========================================================================
	test("ATTACK 6: PostgreSQL 18 append-only gate strictly rejects DELETE and UPDATE on audit tables", async () => {
		// Вставляем проверочную запись в audit_events
		let insertedEventId = "";
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [insertedEvent] = await tx
				.insert(auditEvents)
				.values({
					organizationId: ORG_ID,
					actorUserId: DOCTOR_USER_ID,
					entityType: "patient",
					entityId: ARCHIVED_PATIENT_ID,
					action: "TEST_SECURITY_INTEGRITY",
					reason: "Original Untampered Audit Event",
				})
				.returning();
			assert.ok(insertedEvent?.id, "Событие аудита должно успешно записаться");
			insertedEventId = insertedEvent.id;
		});

		// Попытка 1: Прямой DELETE из audit_events
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_ID, async (tx) => {
					await tx.execute(
						sql`DELETE FROM audit_events WHERE id = ${insertedEventId}::uuid`,
					);
				});
			},
			(err: unknown) => {
				console.log("\n[RED-TEAM AUDIT 6.1: Direct DELETE audit_events] Rejected:", isAppendOnlyPgError(err));
				return isAppendOnlyPgError(err);
			},
			"PostgreSQL 18 обязан отвергнуть DELETE из audit_events кодом 42501!",
		);

		// Попытка 2: Прямой UPDATE reason в audit_events
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_ID, async (tx) => {
					await tx.execute(
						sql`UPDATE audit_events SET reason = 'TAMPERED' WHERE id = ${insertedEventId}::uuid`,
					);
				});
			},
			(err: unknown) => {
				console.log("[RED-TEAM AUDIT 6.2: Direct UPDATE audit_events] Rejected:", isAppendOnlyPgError(err));
				return isAppendOnlyPgError(err);
			},
			"PostgreSQL 18 обязан отвергнуть UPDATE audit_events кодом 42501!",
		);

		// Попытка 3: Вставка и проверка clinical_audit_logs
		let insertedClinicalId = "";
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [insertedClinical] = await tx
				.insert(clinicalAuditLogs)
				.values({
					organizationId: ORG_ID,
					userId: DOCTOR_USER_ID,
					patientId: ARCHIVED_PATIENT_ID,
					action: "VIEW_ARCHIVED_PATIENT_EMR",
					entityType: "emr_archive",
					entityId: ARCHIVED_PATIENT_ID,
				})
				.returning();
			assert.ok(insertedClinical?.id, "Событие clinical_audit_logs должно успешно записаться");
			insertedClinicalId = insertedClinical.id;
		});

		// Попытка 4: Прямой DELETE из clinical_audit_logs
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_ID, async (tx) => {
					await tx.execute(
						sql`DELETE FROM clinical_audit_logs WHERE id = ${insertedClinicalId}::uuid`,
					);
				});
			},
			(err: unknown) => {
				console.log("[RED-TEAM AUDIT 6.3: Direct DELETE clinical_audit_logs] Rejected:", isAppendOnlyPgError(err));
				return isAppendOnlyPgError(err);
			},
			"PostgreSQL 18 обязан отвергнуть DELETE из clinical_audit_logs кодом 42501!",
		);

		// Попытка 5: Прямой UPDATE action в clinical_audit_logs
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_ID, async (tx) => {
					await tx.execute(
						sql`UPDATE clinical_audit_logs SET action = 'ALTERED_ACTION' WHERE id = ${insertedClinicalId}::uuid`,
					);
				});
			},
			(err: unknown) => {
				console.log("[RED-TEAM AUDIT 6.4: Direct UPDATE clinical_audit_logs] Rejected:", isAppendOnlyPgError(err));
				return isAppendOnlyPgError(err);
			},
			"PostgreSQL 18 обязан отвергнуть UPDATE action в clinical_audit_logs кодом 42501!",
		);

		console.log("✔ АТАКА 6 ОТБИТА: Ядро PostgreSQL 18 гарантирует неизменность (append-only) журналов на аппаратном уровне СУБД (код 42501).");
	});

	// =========================================================================
	// АТАКА 7: UNAUTH / SPOOFED HEADER / FORCE RLS ISOLATION
	// =========================================================================
	test("ATTACK 7: FORCE RLS isolation, unauth 401 and spoofed x-organization-id defense", async () => {
		for (const req of [
			{ method: "GET" as const, url: `/api/patients/${ARCHIVED_PATIENT_ID}` },
			{ method: "GET" as const, url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments` },
			{ method: "GET" as const, url: `/api/patients/${ARCHIVED_PATIENT_ID}/reclamations` },
			{ method: "GET" as const, url: `/api/diaries/visit/${VISIT_ID}` },
			{ method: "DELETE" as const, url: "/api/audit/logs" },
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					...(req.method === "DELETE" ? { "idempotency-key": randomUUID() } : {}),
				},
			});
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
		}

		const foreignHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherDoctorToken,
			[ORGANIZATION_HEADER]: ORG_ID,
			organizationid: ORG_ID,
		};

		const foreignCard = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}`,
			headers: foreignHeaders,
		});
		assert.equal(foreignCard.statusCode, 404, foreignCard.body);

		const foreignAttachments = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
			headers: foreignHeaders,
		});
		assert.equal(foreignAttachments.statusCode, 404, foreignAttachments.body);

		const foreignDiary = await app.inject({
			method: "GET",
			url: `/api/diaries/visit/${VISIT_ID}`,
			headers: foreignHeaders,
		});
		assert.equal(foreignDiary.statusCode, 404, foreignDiary.body);

		const foreignReclamations = await app.inject({
			method: "GET",
			url: `/api/patients/${ARCHIVED_PATIENT_ID}/reclamations`,
			headers: foreignHeaders,
		});
		assert.equal(foreignReclamations.statusCode, 404, foreignReclamations.body);

		const tables = [
			"patients",
			"attachments",
			"patient_reclamations",
			"visit_diaries",
			"patient_archive_reasons_and_blacklists",
			"audit_events",
			"clinical_audit_logs",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: visitDiaries.id }).from(visitDiaries).where(eq(visitDiaries.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: clinicalAuditLogs.id }).from(clinicalAuditLogs).where(eq(clinicalAuditLogs.organizationId, ORG_ID))).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.ok((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 2);
				assert.ok((await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: visitDiaries.id }).from(visitDiaries).where(eq(visitDiaries.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: clinicalAuditLogs.id }).from(clinicalAuditLogs).where(eq(clinicalAuditLogs.organizationId, ORG_ID))).length >= 1);
			},
		);
	});
});
