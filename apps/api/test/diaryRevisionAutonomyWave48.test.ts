/**
 * Wave 48 (Feature 230): Doctor Autonomy & Lock Revision Parity (Mandates 8e, 8i, 8n).
 *
 * Честный поведенческий интеграционный тест против PostgreSQL 18 и Fastify.inject:
 *   1. `isDoctorOrClinicalSigner` разрешает подпись и ревизию врачу, клиническим
 *      специалистам и руководителям, но запрещает неклиническим ролям.
 *   2. Повторная блокировка подписанного дневника (`POST /api/diaries/:id/lock`)
 *      возвращает `409 AlreadyLocked` с каноническим сообщением Мандата 8e
 *      («Исправленному верить», без устаревшего «её проводит администратор клиники»).
 *   3. Врач (`doctor`) автономно вносит ревизию подписанного дневника
 *      (`POST /api/diaries/:id/revise` -> `200 OK`, новая строка в `visit_diary_revisions`,
 *      видна через `GET /api/diaries/:id/revisions`), а ассистент получает
 *      `403 DoctorOrClinicalSignerRequired`.
 *   4. При попытке прикрепить файл (`POST /api/files/visits/:visitId/attachments`)
 *      к визиту с подписанным дневником сервер возвращает `409 DiaryLocked`
 *      с каноническим сообщением Мандата 8e («Исправленному верить»).
 *   5. D-01 / D-16: голый `clinic_token` получает `401 StaffAuthRequired`,
 *      а вызов без `Idempotency-Key` — `400 IdempotencyKeyRequired`.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { sql } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
} from "../src/db/schema.js";
import registerDiaryRoutes, { isDoctorOrClinicalSigner } from "../src/routes/diary.js";
import { registerVisitAttachmentsRoutes } from "../src/routes/fileModules/visitAttachmentsHandlers.js";
import { authTokenSecret } from "../src/security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../src/security/identity.js";
import { invalidateStaffSessionCache } from "../src/security/unifiedAuthPerimeter.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../src/tests/support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../src/tests/support/tenantTestApp.js";
import { signToken } from "../src/utils/cryptoHelper.js";

const TEST_ORG = fixtureUuid("diaryRevisionAutonomyWave48", 1);
const TEST_DOCTOR = fixtureUuid("diaryRevisionAutonomyWave48", 2);
const TEST_ASSISTANT = fixtureUuid("diaryRevisionAutonomyWave48", 3);
const TEST_PATIENT = fixtureUuid("diaryRevisionAutonomyWave48", 4);
const TEST_VISIT = fixtureUuid("diaryRevisionAutonomyWave48", 5);

interface JsonRecord {
	readonly [key: string]: unknown;
}

function parseJsonObject(raw: string): JsonRecord {
	const parsed: unknown = JSON.parse(raw);
	assert.equal(
		typeof parsed === "object" && parsed !== null && !Array.isArray(parsed),
		true,
		`Expected JSON object, got: ${raw}`,
	);
	return parsed as JsonRecord;
}

describe("Wave 48 (Feature 230): Doctor Autonomy & Lock Revision Parity (Mandates 8e, 8i)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let doctorToken: string;
	let assistantToken: string;
	let lockedDiaryId = "";

	before(async () => {
		await purgeFixtureOrganizations([TEST_ORG]);
		invalidateStaffSessionCache();

		const doctorSessionId = crypto.randomUUID();
		const assistantSessionId = crypto.randomUUID();

		await withFixtureTenant(TEST_ORG, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: TEST_ORG,
					name: "Wave 48 Autonomy Clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: TEST_DOCTOR,
						organizationId: TEST_ORG,
						fullName: "Врач Автономия Волна48",
						role: "doctor",
						isActive: true,
						currentSessionId: doctorSessionId,
					},
					{
						id: TEST_ASSISTANT,
						organizationId: TEST_ORG,
						fullName: "Ассистент Волна48",
						role: "assistant",
						isActive: true,
						currentSessionId: assistantSessionId,
					},
				])
				.onConflictDoUpdate({
					target: users.id,
					set: {
						currentSessionId: sql`excluded.current_session_id`,
						isActive: true,
						role: sql`excluded.role`,
					},
				});

			await tx
				.delete(visitDiaryRevisions)
				.where(eq(visitDiaryRevisions.organizationId, TEST_ORG));
			await tx
				.delete(visitDiaries)
				.where(eq(visitDiaries.organizationId, TEST_ORG));

			await tx
				.insert(patients)
				.values({
					id: TEST_PATIENT,
					organizationId: TEST_ORG,
					fullName: "Пациент Ревизия Волна48",
					phone: "+79990004848",
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: TEST_VISIT,
					organizationId: TEST_ORG,
					patientId: TEST_PATIENT,
					status: "draft",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: TEST_ORG }, secret, 3600);
		doctorToken = signToken(
			{
				organizationId: TEST_ORG,
				userId: TEST_DOCTOR,
				role: "doctor",
				sessionId: doctorSessionId,
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);
		assistantToken = signToken(
			{
				organizationId: TEST_ORG,
				userId: TEST_ASSISTANT,
				role: "assistant",
				sessionId: assistantSessionId,
				canSignMedicalRecords: false,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		await registerDiaryRoutes(app);
		registerVisitAttachmentsRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([TEST_ORG]);
	});

	it("1. isDoctorOrClinicalSigner authorizes doctor, clinical specialists, and leadership but forbids non-signers", () => {
		assert.equal(isDoctorOrClinicalSigner("doctor"), true);
		assert.equal(isDoctorOrClinicalSigner("Doctor"), true);
		assert.equal(isDoctorOrClinicalSigner("DOCTOR"), true);

		const clinicalSpecialties = [
			"therapist",
			"surgeon",
			"orthopedist",
			"orthodontist",
			"periodontist",
			"implantologist",
			"hygienist",
			"radiologist",
		];
		for (const role of clinicalSpecialties) {
			assert.equal(
				isDoctorOrClinicalSigner(role),
				true,
				`Role ${role} must be authorized to sign and revise diaries`,
			);
		}

		const leadershipRoles = [
			"owner",
			"head_doctor",
			"chief_doctor",
			"chiefdoctor",
			"cmo",
		];
		for (const role of leadershipRoles) {
			assert.equal(
				isDoctorOrClinicalSigner(role),
				true,
				`Role ${role} must be authorized to revise diaries`,
			);
		}
		assert.equal(isDoctorOrClinicalSigner("admin"), false, "Bare non-clinical admin must not revise diaries");
		assert.equal(
			isDoctorOrClinicalSigner("admin", { canSignMedicalRecords: true }),
			true,
			"Clinical admin with canSignMedicalRecords must be authorized to revise diaries",
		);

		const nonSigners = [
			"receptionist",
			"patient",
			"accountant",
			"cashier",
			"marketer",
			"call_center",
			"guest",
		];
		for (const role of nonSigners) {
			assert.equal(
				isDoctorOrClinicalSigner(role),
				false,
				`Non-signer role ${role} must not be authorized to revise diaries`,
			);
		}
	});

	it("2. POST /api/diaries/:id/lock returns canonical Mandate 8e AlreadyLocked message on repeated lock (no admin-only blocker)", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/diaries",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				visitId: TEST_VISIT,
				patientId: TEST_PATIENT,
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "36",
				complaint: "Боль от холодного в зубе 36",
				anamnesis: "Боли в течение 2 дней.",
				statusLocalis: "Зуб 36: кариозная полость на жевательной поверхности.",
				treatmentDescription: "Препарирование, пломба композит.",
				status: "draft",
			},
		});
		assert.equal(createRes.statusCode, 200, createRes.body);
		const created = parseJsonObject(createRes.body);
		assert.equal(typeof created.id, "string");
		lockedDiaryId = String(created.id);

		const lockRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${lockedDiaryId}/lock`,
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {},
		});
		assert.equal(lockRes.statusCode, 200, lockRes.body);

		// Повторная попытка блокировки уже подписанного дневника
		const relockRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${lockedDiaryId}/lock`,
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {},
		});
		assert.equal(relockRes.statusCode, 409, relockRes.body);
		const relockJson = parseJsonObject(relockRes.body);
		assert.equal(relockJson.error, "AlreadyLocked");
		const relockMessage = String(relockJson.message ?? "");
		assert.ok(
			relockMessage.includes("Исправленному верить"),
			`Expected canonical Mandate 8e revision message, got: ${relockMessage}`,
		);
		assert.equal(
			relockMessage.includes("её проводит администратор клиники"),
			false,
			`Obsolete admin-only message must not appear: ${relockMessage}`,
		);
	});

	it("3. Doctor autonomously revises locked diary in PG18 while assistant gets 403 and clinic-only token gets 401", async () => {
		assert.ok(lockedDiaryId, "lockedDiaryId must be created in test 2");

		// Голый clinic_token без staffToken -> 401 StaffAuthRequired (D-01)
		const clinicOnlyRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${lockedDiaryId}/revise`,
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: { revisionReason: "Попытка без личного токена" },
		});
		assert.equal(clinicOnlyRes.statusCode, 401, clinicOnlyRes.body);
		assert.equal(parseJsonObject(clinicOnlyRes.body).error, "StaffAuthRequired");

		// Врач без Idempotency-Key -> 400 IdempotencyKeyRequired (D-16)
		const missingKeyRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${lockedDiaryId}/revise`,
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
			},
			payload: { revisionReason: "Без ключа идемпотентности" },
		});
		assert.equal(missingKeyRes.statusCode, 400, missingKeyRes.body);
		assert.equal(parseJsonObject(missingKeyRes.body).error, "IdempotencyKeyRequired");

		// Ассистент -> 403 DoctorOrClinicalSignerRequired
		const assistantRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${lockedDiaryId}/revise`,
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: assistantToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: { revisionReason: "Попытка ассистента" },
		});
		assert.equal(assistantRes.statusCode, 403, assistantRes.body);
		const assistantJson = parseJsonObject(assistantRes.body);
		assert.equal(assistantJson.error, "DoctorOrClinicalSignerRequired");
		assert.ok(String(assistantJson.message ?? "").includes("Исправленному верить"));

		// Лечащий врач автономно вносит ревизию («Исправленному верить»)
		const reviseRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${lockedDiaryId}/revise`,
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				treatmentDescription: "Препарирование, адгезивный протокол, пломба композит A2.",
				revisionReason: "Уточнён оттенок материала после полировки",
			},
		});
		assert.equal(reviseRes.statusCode, 200, reviseRes.body);
		const reviseJson = parseJsonObject(reviseRes.body);
		assert.equal(reviseJson.success, true);
		assert.equal(reviseJson.revisionCount, 1);

		// Проверяем реальную запись в PG18 и чтение через GET /api/diaries/:id/revisions
		const dbRevisions = await withFixtureTenant(TEST_ORG, async (tx) =>
			tx
				.select()
				.from(visitDiaryRevisions)
				.where(
					and(
						eq(visitDiaryRevisions.organizationId, TEST_ORG),
						eq(visitDiaryRevisions.diaryId, lockedDiaryId),
					),
				),
		);
		assert.equal(dbRevisions.length, 1);

		const getRevRes = await app.inject({
			method: "GET",
			url: `/api/diaries/${lockedDiaryId}/revisions`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
			},
		});
		assert.equal(getRevRes.statusCode, 200, getRevRes.body);
		const getRevJson = parseJsonObject(getRevRes.body);
		assert.equal(Array.isArray(getRevJson.revisions), true);
		assert.equal((getRevJson.revisions as unknown[]).length, 1);

		const [diaryRow] = await withFixtureTenant(TEST_ORG, async (tx) =>
			tx
				.select({ isLocked: visitDiaries.isLocked })
				.from(visitDiaries)
				.where(
					and(
						eq(visitDiaries.organizationId, TEST_ORG),
						eq(visitDiaries.id, lockedDiaryId),
					),
				),
		);
		assert.equal(diaryRow?.isLocked, true);
	});

	it("4. POST /api/files/visits/:visitId/attachments rejects upload to locked diary with canonical Mandate 8e message", async () => {
		const attachRes = await app.inject({
			method: "POST",
			url: `/api/files/visits/${TEST_VISIT}/attachments`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
		});
		assert.equal(attachRes.statusCode, 409, attachRes.body);
		const attachJson = parseJsonObject(attachRes.body);
		assert.equal(attachJson.error, "DiaryLocked");
		const attachMessage = String(attachJson.message ?? "");
		assert.ok(
			attachMessage.includes("Исправленному верить"),
			`Expected canonical Mandate 8e message for attachments, got: ${attachMessage}`,
		);
		assert.equal(
			attachMessage.includes("Правку вносит администратор через ревизию"),
			false,
			`Obsolete admin-only attachment message must not appear: ${attachMessage}`,
		);
	});
});
