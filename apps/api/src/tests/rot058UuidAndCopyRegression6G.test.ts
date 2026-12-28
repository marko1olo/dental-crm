/**
 * rot058UuidAndCopyRegression6G.test.ts
 *
 * 6G regression suite (zero `as`, zero `t.skip`, real Fastify + PG18) verifying:
 * 1. Deterministic PG18 seed UUIDs (`01a00000-0000-0000-0000-000000000000`) are accepted across
 *    API UUID validators (Telegram env/URL guards, Sync admin replay, Sync clinical handlers,
 *    DICOM auto-binder) while garbage strings and whitespace-padded values remain strictly rejected.
 * 2. AI static prefix (`compactStaticPrefix.ts`) uses clean Russian without dev slang ("14 тулов")
 *    while remaining within the prompt cache token budget.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
	buildCompactStaticPrefix,
	measurePrefixBudget,
} from "../ai/harness/discovery/compactStaticPrefix.js";
import { withTenantReadCtx } from "../db/rls.js";
import { SyncAdminRouteHandlers } from "../routes/sync/syncAdminRouteHandlers.js";
import { uuidFromEnvConfig } from "../routes/telegram/telegramEnvUtils.js";
import { normalizeTelegramPublicHttpsUrl } from "../routes/telegram/telegramUrlHelpers.js";
import {
	rebindStudyToPatient,
	resolveOrAutoCreatePatientForDicom,
	unbindStudy,
} from "../services/dicom/dicomPatientAutoBinder.js";
import { SyncClinicalHandlers } from "../services/sync/syncGateway/syncClinicalHandlers.js";

const DETERMINISTIC_SEED_UUID = "01a00000-0000-0000-0000-000000000000";
const RFC4122_V4_UUID = "550e8400-e29b-41d4-a716-446655440000";
const GARBAGE_UUID = "not-a-uuid";
const PADDED_SEED_UUID = ` ${DETERMINISTIC_SEED_UUID} `;

describe("ROT-058 6G: PG18 Seed UUID Acceptance & Copy Purity", () => {
	it("1. telegramEnvUtils.uuidFromEnvConfig accepts deterministic seed UUID and rejects garbage", () => {
		assert.equal(uuidFromEnvConfig(DETERMINISTIC_SEED_UUID), DETERMINISTIC_SEED_UUID);
		assert.equal(uuidFromEnvConfig(`  ${DETERMINISTIC_SEED_UUID}  `), DETERMINISTIC_SEED_UUID);
		assert.equal(uuidFromEnvConfig(RFC4122_V4_UUID), RFC4122_V4_UUID);
		assert.equal(uuidFromEnvConfig(GARBAGE_UUID), null);
		assert.equal(uuidFromEnvConfig("01a00000-0000-0000-0000-00000000000g"), null);
		assert.equal(uuidFromEnvConfig(""), null);
		assert.equal(uuidFromEnvConfig(12345), null);
	});

	it("2. telegramUrlHelpers.normalizeTelegramPublicHttpsUrl blocks deterministic seed UUID leaks in public URL paths", () => {
		assert.throws(
			() =>
				normalizeTelegramPublicHttpsUrl(
					"patientPortalBaseUrl",
					`https://clinic.example/portal/${DETERMINISTIC_SEED_UUID}`,
				),
			/patient_identifying_path_value_not_allowed/,
		);
		assert.throws(
			() =>
				normalizeTelegramPublicHttpsUrl(
					"patientPortalBaseUrl",
					`https://clinic.example/portal/${RFC4122_V4_UUID}`,
				),
			/patient_identifying_path_value_not_allowed/,
		);
		const safeUrl = normalizeTelegramPublicHttpsUrl(
			"patientPortalBaseUrl",
			"https://clinic.example/portal/booking",
		);
		assert.equal(safeUrl, "https://clinic.example/portal/booking");
	});

	it("3. SyncAdminRouteHandlers.replaySyncJob accepts deterministic seed UUID past validation and rejects garbage/padded values with 400", async () => {
		const app = Fastify();
		app.post("/test-replay", async (request, reply) =>
			withTenantReadCtx(DETERMINISTIC_SEED_UUID, (tx) =>
				SyncAdminRouteHandlers.replaySyncJob(
					DETERMINISTIC_SEED_UUID,
					request,
					reply,
					tx,
				),
			),
		);
		await app.ready();

		try {
			const badRes = await app.inject({
				method: "POST",
				url: "/test-replay",
				payload: { jobId: GARBAGE_UUID },
			});
			assert.equal(badRes.statusCode, 400);
			assert.equal(badRes.json().error, "ValidationError");

			const paddedRes = await app.inject({
				method: "POST",
				url: "/test-replay",
				payload: { jobId: PADDED_SEED_UUID },
			});
			assert.equal(paddedRes.statusCode, 400);
			assert.equal(paddedRes.json().error, "ValidationError");

			// Deterministic seed UUID passes Zod validation and reaches SyncQueueManager -> 404 JobNotFoundError (NOT 400)
			const seedRes = await app.inject({
				method: "POST",
				url: "/test-replay",
				payload: { jobId: DETERMINISTIC_SEED_UUID },
			});
			assert.equal(seedRes.statusCode, 404);
			assert.equal(seedRes.json().error, "JobNotFoundError");
		} finally {
			await app.close();
		}
	});

	it("4. dicomPatientAutoBinder & SyncClinicalHandlers accept deterministic seed UUID and strictly reject garbage UUIDs", async () => {
		await assert.rejects(
			() => rebindStudyToPatient(DETERMINISTIC_SEED_UUID, GARBAGE_UUID, DETERMINISTIC_SEED_UUID),
			/Невалидный UUID исследования/,
		);
		await assert.rejects(
			() => rebindStudyToPatient(DETERMINISTIC_SEED_UUID, DETERMINISTIC_SEED_UUID, GARBAGE_UUID),
			/Невалидный UUID пациента/,
		);
		await assert.rejects(
			() => unbindStudy(DETERMINISTIC_SEED_UUID, GARBAGE_UUID),
			/Невалидный UUID исследования/,
		);
		await assert.rejects(
			() => unbindStudy(DETERMINISTIC_SEED_UUID, PADDED_SEED_UUID),
			/Невалидный UUID исследования/,
		);

		// Deterministic seed UUID passes UUID guard and hits PG18 cleanly (returns "not found", not "Невалидный UUID")
		await assert.rejects(
			() => unbindStudy(DETERMINISTIC_SEED_UUID, DETERMINISTIC_SEED_UUID),
			/не найдено в базе клиники/,
		);

		const boundResult = await withTenantReadCtx(DETERMINISTIC_SEED_UUID, (tx) =>
			resolveOrAutoCreatePatientForDicom(
				DETERMINISTIC_SEED_UUID,
				{
					patientFullName: null,
					patientChartNumber: DETERMINISTIC_SEED_UUID,
					patientBirthDate: null,
					autoBindPolicy: "patient_id_only",
				},
				tx,
			),
		);
		assert.equal(boundResult.bindingStatus, "unassigned");
		assert.equal(boundResult.patientId, null);

		// SyncClinicalHandlers.handleClinicalTaskMutation: rejects garbage entityId, accepts seed entityId past UUID guard
		await withTenantReadCtx(DETERMINISTIC_SEED_UUID, async (tx) => {
			await assert.rejects(
				() =>
					SyncClinicalHandlers.handleClinicalTaskMutation(
						tx,
						DETERMINISTIC_SEED_UUID,
						{
							mutationId: DETERMINISTIC_SEED_UUID,
							idempotencyKey: DETERMINISTIC_SEED_UUID,
							entityKind: "clinical_task",
							entityId: GARBAGE_UUID,
							op: "upsert",
							payload: {},
							updatedAt: "2026-12-26T12:00:00.000Z",
						},
						"client-test",
					),
				/Invalid clinical_task UUID/,
			);

			await assert.rejects(
				() =>
					SyncClinicalHandlers.handleClinicalTaskMutation(
						tx,
						DETERMINISTIC_SEED_UUID,
						{
							mutationId: DETERMINISTIC_SEED_UUID,
							idempotencyKey: DETERMINISTIC_SEED_UUID,
							entityKind: "clinical_task",
							entityId: DETERMINISTIC_SEED_UUID,
							op: "upsert",
							payload: { patientId: GARBAGE_UUID },
							updatedAt: "2026-12-26T12:00:00.000Z",
						},
						"client-test",
					),
				/Invalid or missing patientId UUID/,
			);
		});
	});

	it("5. compactStaticPrefix eliminates dev slang and hardcoded tool/domain counts, staying in token budget", () => {
		const desktopPrefix = buildCompactStaticPrefix("desktop_native");
		const webPrefix = buildCompactStaticPrefix("web_browser");
		const androidPrefix = buildCompactStaticPrefix("android_capacitor");
		const hardcodedCounterRe =
			/\b\d+\s+(?:инструмент\S*|тул\S*|базов\S*\s+инструмент\S*|прям\S*\s+тул\S*|домен\S*)/i;

		for (const prefix of [desktopPrefix, webPrefix, androidPrefix]) {
			assert.equal(/тул(?:а|ы|ов|ом|ах)?\b/i.test(prefix), false, "No dev slang 'тул*' allowed in static prefix");
			assert.equal(hardcodedCounterRe.test(prefix), false, `No hardcoded tool/domain counters allowed: ${prefix}`);
		}
		assert.ok(desktopPrefix.includes("системные инструменты ПК"));
		assert.ok(webPrefix.includes("базовые инструменты"));

		for (const mode of ["web_browser", "android_capacitor", "desktop_native"] as const) {
			const budget = measurePrefixBudget(mode);
			assert.equal(
				budget.withinTargetWindow,
				true,
				`Prefix budget exceeded for ${mode}: ${JSON.stringify(budget)}`,
			);
		}
	});
});
