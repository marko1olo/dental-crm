/**
 * PR #821 (8e-safe): Diary SOAP completeness & explicit confirmIcd10Default revision audit.
 * Draft saves remain completely unblocked (Mandate 8e).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
} from "../../db/schema.js";
import registerDiaryRoutes from "../../routes/diary.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = `diarySoapConfirmIcd10PR821-${randomUUID()}`;
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
const PATIENT_ID = fixtureUuid(NAMESPACE, 3);
const VISIT_EMPTY_ID = fixtureUuid(NAMESPACE, 10);
const VISIT_CONFIRM_ID = fixtureUuid(NAMESPACE, 11);

describe("PR #821: SOAP completeness & explicit Z01.2 confirmation on /lock", () => {
	let app: FastifyInstance;
	let headers: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ID, name: "Клиника SOAP PR821" }).onConflictDoNothing();
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Врач Дневников",
				role: "doctor",
				isActive: true,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Дневников",
			});
			await tx.insert(visits).values([
				{ id: VISIT_EMPTY_ID, organizationId: ORG_ID, patientId: PATIENT_ID, status: "draft" },
				{ id: VISIT_CONFIRM_ID, organizationId: ORG_ID, patientId: PATIENT_ID, status: "draft" },
			]);
		});

		const secret = authTokenSecret();
		headers = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID, clinicId: ORG_ID, type: "clinic" }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{
					organizationId: ORG_ID,
					userId: DOCTOR_ID,
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				secret,
				3600,
			),
		};

		app = createTenantTestApp();
		await registerDiaryRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. Черновик сохраняется свободно (8e), но пустой дневник нельзя подписать (422 SoapIncomplete)", async () => {
		const saveDraft = await app.inject({
			method: "POST",
			url: "/api/diaries",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				visitId: VISIT_EMPTY_ID,
				patientId: PATIENT_ID,
				complaint: "",
				anamnesis: "",
				statusLocalis: "",
				treatmentDescription: "",
				diagnosisIcd10: "",
				status: "draft",
			},
		});
		assert.equal(saveDraft.statusCode, 200, saveDraft.body);
		const diaryId = String(saveDraft.json().diary?.id ?? saveDraft.json().id);
		assert.ok(diaryId && diaryId !== "undefined", saveDraft.body);

		const lockRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${diaryId}/lock`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { pkcs7Signature: "SHIFT_SESSION", confirmIcd10Default: true },
		});
		assert.equal(lockRes.statusCode, 422, lockRes.body);
		assert.equal(lockRes.json().error, "SoapIncomplete");
	});

	it("2. Без confirmIcd10Default пустой МКБ-10 отклоняется (422 Icd10Required), а с флагом пишет ревизию Z01.2", async () => {
		const saveDraft = await app.inject({
			method: "POST",
			url: "/api/diaries",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				visitId: VISIT_CONFIRM_ID,
				patientId: PATIENT_ID,
				anamnesis: "Профилактический осмотр без жалоб.",
				diagnosisIcd10: "",
				status: "draft",
			},
		});
		assert.equal(saveDraft.statusCode, 200, saveDraft.body);
		const diaryId = String(saveDraft.json().diary?.id ?? saveDraft.json().id);
		assert.ok(diaryId && diaryId !== "undefined", saveDraft.body);

		const refuseRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${diaryId}/lock`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { pkcs7Signature: "SHIFT_SESSION" },
		});
		assert.equal(refuseRes.statusCode, 422, refuseRes.body);
		assert.equal(refuseRes.json().error, "Icd10Required");

		const confirmRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${diaryId}/lock`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { pkcs7Signature: "SHIFT_SESSION", confirmIcd10Default: true },
		});
		assert.equal(confirmRes.statusCode, 200, confirmRes.body);
		assert.equal(confirmRes.json().icd10DefaultApplied, true);

		const { diary, revisions } = await withFixtureTenant(ORG_ID, async (tx) => {
			const [d] = await tx
				.select()
				.from(visitDiaries)
				.where(and(eq(visitDiaries.id, diaryId), eq(visitDiaries.organizationId, ORG_ID)))
				.limit(1);
			const revs = await tx
				.select()
				.from(visitDiaryRevisions)
				.where(and(eq(visitDiaryRevisions.diaryId, diaryId), eq(visitDiaryRevisions.organizationId, ORG_ID)));
			return { diary: d, revisions: revs };
		});

		assert.equal(diary?.isLocked, true);
		assert.equal(diary?.diagnosisIcd10, "Z01.2");
		assert.ok(revisions.length >= 1, "Ожидается запись ревизии при явном подтверждении Z01.2");
		assert.match(revisions[0]?.revisionReason ?? "", /Z01\.2/);
	});
});
