import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify from "fastify";
import { generateUuidV7, type ImportPreviewRequest } from "@dental/shared";
import { organizations, users } from "../db/schema.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../tests/support/fixtureOrganizations.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	buildPatientImportIntake,
	commitPatientImport,
	registerImportRoutes,
} from "./imports.js";

const ORG_A_ID = fixtureUuid("routesImportsTest", 1);
const ORG_B_ID = fixtureUuid("routesImportsTest", 2);
const OWNER_A_ID = fixtureUuid("routesImportsTest", 3);

describe("buildPatientImportIntake & /api/imports/patients/* (Real PG18 + FORCE RLS)", () => {
	let ownerStaffToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		for (const [id, name] of [
			[ORG_A_ID, "Клиника Импорт А"],
			[ORG_B_ID, "Клиника Импорт Б"],
		] as const) {
			await withFixtureTenant(id, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id, name, clinicMode: "solo_doctor" })
					.onConflictDoNothing();
				if (id === ORG_A_ID) {
					await tx
						.insert(users)
						.values({
							id: OWNER_A_ID,
							organizationId: ORG_A_ID,
							fullName: "Владелец Импорта",
							role: "owner",
							isActive: true,
						})
						.onConflictDoNothing();
				}
			});
		}
		const issued = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: {
				id: OWNER_A_ID,
				fullName: "Владелец Импорта",
				role: "owner",
			},
		});
		ownerStaffToken = issued.staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A_ID, ORG_A_ID);
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("processes unstructured text and normalizes it with real tenant DB lookup", async () => {
		const input: ImportPreviewRequest = {
			sourceName: "test-source",
			sourceKind: "free_text",
			rawText: "Иванов Иван Иванович 89001234567 01.01.1990 жалоба на боль",
		};

		const result = await buildPatientImportIntake(ORG_A_ID, input);

		assert.strictEqual(result.sourceName, "test-source");
		assert.strictEqual(result.sourceKind, "free_text");
		assert.ok(result.normalizedText.includes("ФИО;Телефон;Дата рождения;Комментарий"));
		assert.ok(
			result.normalizedText.includes(
				"Иванов Иван Иванович;+79001234567;1990-01-01;Иванов Иван Иванович 89001234567 01.01.1990 жалоба на боль",
			),
		);
		assert.strictEqual(result.recognitionNotes.length, 2);
		assert.strictEqual(result.preview.readyRows, 1);
	});

	test("processes image_ocr and voice_dictation notes and empty rawText", async () => {
		const ocrRes = await buildPatientImportIntake(ORG_A_ID, {
			sourceName: "ocr-source",
			sourceKind: "image_ocr",
			rawText: "Петров Петр 89111234567",
		});
		assert.strictEqual(ocrRes.recognitionNotes.length, 3);
		assert.ok(ocrRes.recognitionNotes[2]?.includes("OCR/vision worker"));

		const voiceRes = await buildPatientImportIntake(ORG_A_ID, {
			sourceName: "voice-source",
			sourceKind: "voice_dictation",
			rawText: "Смирнова Анна 89221234567",
		});
		assert.strictEqual(voiceRes.recognitionNotes.length, 3);
		assert.ok(voiceRes.recognitionNotes[2]?.includes("Диктовка превращается"));

		const emptyRes = await buildPatientImportIntake(ORG_A_ID, {
			sourceName: "empty-source",
			sourceKind: "free_text",
			rawText: "   \n\r\n   ",
		});
		assert.strictEqual(emptyRes.preview.totalRows, 0);
	});

	test("flags intra-file duplicates AND cross-commit PG18 duplicates while keeping tenants isolated", async () => {
		const dupInput: ImportPreviewRequest = {
			sourceName: "dup-file.csv",
			sourceKind: "csv_text",
			rawText:
				"ФИО;Телефон\nКовалёв Сергей;+79005556677\nКовалёв Сергей;+79005556677",
		};
		const dupIntake = await buildPatientImportIntake(ORG_A_ID, dupInput);
		assert.strictEqual(dupIntake.preview.totalRows, 2);
		assert.strictEqual(dupIntake.preview.readyRows, 1);
		assert.strictEqual(dupIntake.preview.warningRows, 1);
		assert.strictEqual(dupIntake.preview.rows[1]?.status, "warning");

		// Коммитим в ORG_A_ID
		const commitResult = await commitPatientImport(ORG_A_ID, dupInput);
		assert.strictEqual(commitResult.importedCount, 1);

		// В ORG_A_ID повторный импорт того же пациента ловится под FORCE RLS как дубликат
		const secondIntakeA = await buildPatientImportIntake(ORG_A_ID, {
			sourceName: "dup-file-2.csv",
			sourceKind: "csv_text",
			rawText: "ФИО;Телефон\nКовалёв Сергей;+79005556677",
		});
		assert.strictEqual(secondIntakeA.preview.warningRows, 1);

		// В ORG_B_ID тот же пациент НЕ конфликтует (изоляция арендаторов)
		const intakeB = await buildPatientImportIntake(ORG_B_ID, {
			sourceName: "org-b.csv",
			sourceKind: "csv_text",
			rawText: "ФИО;Телефон\nКовалёв Сергей;+79005556677",
		});
		assert.strictEqual(intakeB.preview.readyRows, 1);
	});

	test("Fastify routes /api/imports/patients/{intake,commit} work end-to-end and reject unauthenticated/unregistered sessions", async () => {
		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_A_ID }, secret, 3600);
		const forgedStaffToken = signToken(
			{ organizationId: ORG_A_ID, userId: fixtureUuid("routesImportsTest", 99), role: "owner" },
			secret,
			3600,
		);

		const app = Fastify();
		await registerImportRoutes(app);
		await app.ready();

		try {
			// Negative check: unregistered/forged session must be rejected fail-closed (401 invalid_session)
			const unauthRes = await app.inject({
				method: "POST",
				url: "/api/imports/patients/commit",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: forgedStaffToken,
				},
				payload: {
					sourceName: "forged.csv",
					sourceKind: "csv_text",
					rawText: "ФИО;Телефон\nФейк Пациент;+79030000001",
				},
			});
			assert.strictEqual(unauthRes.statusCode, 401, unauthRes.body);

			// Positive intake check with live staff_sessions row
			const intakeRes = await app.inject({
				method: "POST",
				url: "/api/imports/patients/intake",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerStaffToken,
				},
				payload: {
					sourceName: "http-route.csv",
					sourceKind: "csv_text",
					rawText: "ФИО;Телефон\nОрлова Елена;+79031112299",
				},
			});
			assert.strictEqual(intakeRes.statusCode, 200, intakeRes.body);
			const intakeBody = intakeRes.json() as { preview: { readyRows: number } };
			assert.strictEqual(intakeBody.preview.readyRows, 1);

			// Validation error check: empty payload -> 400
			const invalidRes = await app.inject({
				method: "POST",
				url: "/api/imports/patients/commit",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerStaffToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {},
			});
			assert.strictEqual(invalidRes.statusCode, 400, invalidRes.body);

			// Negative check: >2000 CSV rows (row-bomb) must return 413 ImportRowLimitExceeded on both intake and commit
		const bombRows = [
			"ФИО;Телефон",
			...Array.from({ length: 2005 }, (_, i) => `Тест ${i};+7903000${String(i).padStart(4, "0")}`),
		].join("\n");
		const bombIntakeRes = await app.inject({
			method: "POST",
			url: "/api/imports/patients/intake",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
			},
			payload: {
				sourceName: "bomb.csv",
				sourceKind: "csv_text",
				rawText: bombRows,
			},
		});
		assert.strictEqual(bombIntakeRes.statusCode, 413, bombIntakeRes.body);
		assert.strictEqual(
			(bombIntakeRes.json() as { error: string }).error,
			"ImportRowLimitExceeded",
		);

		const bombCommitRes = await app.inject({
			method: "POST",
			url: "/api/imports/patients/commit",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				sourceName: "bomb.csv",
				sourceKind: "csv_text",
				rawText: bombRows,
			},
		});
		assert.strictEqual(bombCommitRes.statusCode, 413, bombCommitRes.body);
		assert.strictEqual(
			(bombCommitRes.json() as { error: string }).error,
			"ImportRowLimitExceeded",
		);

		// Positive commit check with live staff_sessions row + UUIDv7 Idempotency-Key
			const res = await app.inject({
				method: "POST",
				url: "/api/imports/patients/commit",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerStaffToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					sourceName: "http-route.csv",
					sourceKind: "csv_text",
					rawText: "ФИО;Телефон\nОрлова Елена;+79031112299",
				},
			});
			assert.strictEqual(res.statusCode, 200, res.body);
			const body = res.json() as { importedCount: number };
			assert.strictEqual(body.importedCount, 1);
		} finally {
			await app.close();
		}
	});
});
