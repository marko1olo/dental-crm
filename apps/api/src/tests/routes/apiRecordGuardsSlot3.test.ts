import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { eq, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { copilotSessions } from "../../db/schema/copilot.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { addMessageToDb, getMessagesFromDb } from "../../ai/session/copilotMessageDb.js";
import { executeSaveOrSignDiaryTx } from "../../routes/diary/crud/saveOrSignDiaryTx.js";
import {
	formatOutboxRowForJournal,
	type EgiszOutboxJournalDbRow,
} from "../../routes/egisz/outbox/outboxRowFormatter.js";
import { filterPatientsBySearchQuery } from "../../routes/patients/patientSearchFilter.js";
import { verifyAndResolveAcquiringWebhook } from "../../routes/sberbankRoutes/acquiringWebhookSecurity.js";
import { saveShiftAutoclaveRecords } from "../../routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.js";
import { dispatchWebhookMessage } from "../../routes/telegram/webhookMessageDispatch.js";
import { prepareDenteTelegramOutboxDelivery } from "../../routes/telegram/canonicalStore/telegramOutboxMessages.js";
import {
	defaultClinicProfile,
	denteTelegramBotSettings,
	inMemoryDomainState,
} from "../../routes/telegram/canonicalStore/telegramRuntimeDefaults.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const TEST_NS = "apiRecordGuardsSlot3";
const ORG_ID = fixtureUuid(TEST_NS, 1);
const SESSION_ID = fixtureUuid(TEST_NS, 2);
const PATIENT_ID = fixtureUuid(TEST_NS, 3);
const VISIT_ID = fixtureUuid(TEST_NS, 4);

function makeOutboxRow(overrides: Partial<EgiszOutboxJournalDbRow>): EgiszOutboxJournalDbRow {
	const now = new Date("2026-10-12T08:00:00.000Z");
	return {
		id: fixtureUuid(TEST_NS, 10),
		visitId: null,
		documentId: null,
		patientId: fixtureUuid(TEST_NS, 11),
		doctorId: fixtureUuid(TEST_NS, 12),
		docTypeNsiCode: "105",
		status: "queued",
		attempts: 0,
		maxAttempts: 5,
		scheduledAt: now,
		nextAttemptAt: now,
		remdDocumentId: null,
		remdTransactionId: null,
		lastErrorClass: null,
		lastErrorMessage: null,
		doctorSignaturePkcs7: null,
		doctorCertSerial: null,
		doctorCertSubject: null,
		doctorSignedAt: null,
		moSignaturePkcs7: null,
		moCertSerial: null,
		moCertSubject: null,
		moSignedAt: null,
		payloadHashSha256: null,
		dedupeKey: null,
		createdAt: now,
		updatedAt: now,
		patientFullName: "Тестов Пациент Граничный",
		patientBirthDate: "1991-03-14",
		patientAdministrativeProfile: null,
		doctorFullName: "Врач Тестов",
		doctorRole: "doctor",
		doctorSnils: "123-456-789 64",
		organizationName: "Тестовая Клиника",
		organizationInn: "7701234560",
		organizationOgrn: "1157746123457",
		...overrides,
	};
}

describe("Slot 3 Runtime Record Guards — Negative & Boundary Verification", () => {
	it("outboxRowFormatter rejects array/string/number administrativeProfile and non-date timestamps", () => {
		for (const badProfile of [["not-an-object"], "corrupted-string", 42, null]) {
			const formatted = formatOutboxRowForJournal(
				makeOutboxRow({ patientAdministrativeProfile: badProfile }),
			);
			assert.equal(formatted.patient.snils, "");
			assert.equal(formatted.patient.cardNumber, "");
			assert.notEqual(formatted.patient.cardNumber, "ЭМК");
			assert.equal(formatted.patient.polisOms, undefined);
		}

		const nullSignedAtFormatted = formatOutboxRowForJournal(
			makeOutboxRow({
				doctorSignaturePkcs7: "BASE64_DOC_SIG",
				doctorSignedAt: null,
				moSignaturePkcs7: "BASE64_MO_SIG",
				moSignedAt: null,
			}),
		);
		assert.equal(nullSignedAtFormatted.doctorSignature?.signedAt, "");
		assert.equal(nullSignedAtFormatted.moSignature?.signedAt, "");

		const explicitSignedAt = new Date("2026-10-12T09:15:00.000Z");
		const withSignedAtFormatted = formatOutboxRowForJournal(
			makeOutboxRow({
				doctorSignaturePkcs7: "BASE64_DOC_SIG",
				doctorSignedAt: explicitSignedAt,
				moSignaturePkcs7: "BASE64_MO_SIG",
				moSignedAt: explicitSignedAt,
			}),
		);
		assert.equal(withSignedAtFormatted.doctorSignature?.signedAt, explicitSignedAt.toISOString());
		assert.equal(withSignedAtFormatted.moSignature?.signedAt, explicitSignedAt.toISOString());

		const validFormatted = formatOutboxRowForJournal(
			makeOutboxRow({
				patientAdministrativeProfile: {
					snils: "112-233-445 95",
					cardNumber: "К-9001",
					polisOms: "7700112233445566",
				},
			}),
		);
		assert.equal(validFormatted.patient.snils, "112-233-445 95");
		assert.equal(validFormatted.patient.cardNumber, "К-9001");
		assert.equal(validFormatted.patient.polisOms, "7700112233445566");

		// Object passed as createdAt must safely fall back to ISO string instead of blind cast throw
		const fallbackRow = makeOutboxRow({});
		const badDateRow: EgiszOutboxJournalDbRow = Object.assign({}, fallbackRow, {
			createdAt: { invalid: true },
		});
		const badDateFormatted = formatOutboxRowForJournal(badDateRow);
		assert.match(badDateFormatted.createdAt, /^\d{4}-\d{2}-\d{2}T/);
	});

	it("patientSearchFilter handles corrupted array/string/null administrativeProfile without false matches or crashes", () => {
		const patients = [
			{
				id: "p-array",
				fullName: "Первый Тест",
				administrativeProfile: ["111-222-333 44"],
			},
			{
				id: "p-string",
				fullName: "Второй Тест",
				administrativeProfile: "111-222-333 44",
			},
			{
				id: "p-null",
				fullName: "Третий Тест",
				administrativeProfile: null,
			},
			{
				id: "p-valid",
				fullName: "Четвертый Тест",
				administrativeProfile: {
					snils: "111-222-333 44",
					insurancePolicyNumber: "9988776655443322",
					cardNumber: "CARD-77",
				},
			},
		];

		const bySnils = filterPatientsBySearchQuery(patients, "111-222-333 44");
		assert.deepEqual(
			bySnils.map((p) => p.id),
			["p-valid"],
		);

		const byOms = filterPatientsBySearchQuery(patients, "9988776655443322");
		assert.deepEqual(
			byOms.map((p) => p.id),
			["p-valid"],
		);

		const byCard = filterPatientsBySearchQuery(patients, "CARD-77");
		assert.deepEqual(
			byCard.map((p) => p.id),
			["p-valid"],
		);
	});

	it("acquiringWebhookSecurity rejects non-object body/query with HTTP 400 across acquiring channels", async () => {
		const app = Fastify();
		app.post("/test-webhook/:channel", async (request, reply) => {
			const params = request.params as { channel: "sber_pos" | "sberbank" | "sbp" };
			const result = await verifyAndResolveAcquiringWebhook(request, reply, params.channel);
			if (result.ok) {
				return reply.status(200).send({ ok: true });
			}
		});

		try {
			for (const channel of ["sber_pos", "sberbank", "sbp"] as const) {
				for (const badBody of [["bad"], "raw-text", 987, true]) {
					const res = await app.inject({
						method: "POST",
						url: `/test-webhook/${channel}`,
						headers: { "content-type": "application/json" },
						payload: JSON.stringify(badBody),
					});
					assert.equal(res.statusCode, 400);
					const json = res.json<{ error?: string }>();
					assert.equal(json.error, "InvalidWebhookBody");
				}
			}
		} finally {
			await app.close();
		}
	});

	it("dispatchWebhookMessage logs warning and throws TypeError on null, array, string, or non-finite update_id", async () => {
		const warnCalls: Array<{ obj: unknown; msg?: string | undefined }> = [];
		const fakeRequest = {
			log: {
				warn(obj: unknown, msg?: string) {
					warnCalls.push({ obj, msg });
				},
			},
		};
		const baseArgs: Parameters<typeof dispatchWebhookMessage>[0] = {
			request: fakeRequest as Parameters<typeof dispatchWebhookMessage>[0]["request"],
			runtime: {
				settings: denteTelegramBotSettings,
				organizationId: ORG_ID,
				clinicId: null,
				botConfigId: "bot-cfg-test",
				botUsername: "test_bot",
				botToken: null,
				webhookSecret: null,
				tokenConfigured: false,
				webhookSecretConfigured: false,
				webhookReady: false,
				clinicOwnedBotReady: false,
			},
			settings: denteTelegramBotSettings,
			update: { update_id: 1 },
			updateKind: "message",
			messageText: "hello",
			command: null,
			callbackAction: null,
			callbackQueryId: null,
			chatHash: null,
			chatId: null,
			chatType: "private",
			suppressPublicChatReply: false,
			supervisorBot: null,
			appointmentCallbackResult: {
				handled: false,
				ok: false,
				action: "none",
				appointmentId: null,
				taskId: null,
				eventId: null,
				suggestedReply: null,
				callbackAnswerText: "",
				warnings: [],
			},
			webhookClaim: {
				claimed: true,
				event: {
					id: fixtureUuid(TEST_NS, 20),
					organizationId: ORG_ID,
					botConfigId: "bot-cfg-test",
					updateId: 1,
					chatFingerprint: null,
					updateKind: "message",
					command: null,
					status: "processed",
					action: "queued_safe_triage",
					warnings: [],
					createdAt: new Date().toISOString(),
				},
			},
			domainState: inMemoryDomainState,
			expectedSecret: null,
			sendWebhookSuggestedReply: async () => null,
		};

		for (const badUpdate of [null, ["bad"], "str", { update_id: Number.NaN }]) {
			warnCalls.length = 0;
			await assert.rejects(
				() =>
					dispatchWebhookMessage({
						...baseArgs,
						update: badUpdate as Parameters<typeof dispatchWebhookMessage>[0]["update"],
					}),
				TypeError,
			);
			assert.equal(warnCalls.length, 1);
			assert.match(warnCalls[0]?.msg ?? "", /Rejected invalid Telegram update payload/);
		}
	});

	it("prepareDenteTelegramOutboxDelivery handles missing outbox item cleanly without crashing", () => {
		const res = prepareDenteTelegramOutboxDelivery(
			"missing-item-id",
			{
				settings: { ...denteTelegramBotSettings, organizationId: ORG_ID },
				botTokenConfigured: false,
			},
			{
				...inMemoryDomainState,
				clinicProfile: { ...defaultClinicProfile, organizationId: ORG_ID },
				communicationTasks: [],
				patients: [],
				treatmentPlanItems: [],
				payments: [],
			},
		);
		assert.equal(res.ok, false);
		if (!res.ok) {
			assert.equal(res.statusCode, 404);
			assert.equal(res.blockedReason, "outbox_item_not_found");
		}
	});

	it("shiftCloseAutoclaveSaver ignores non-record entries and stores honest null telemetry (draft/failed) in PG18", async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(schema.organizations)
					.values({ id: ORG_ID, name: "Клиника Тест Автоклав Гарды" })
					.onConflictDoNothing();
			});

			await withTenantWriteCtx(ORG_ID, async (tx) => {
				const ignoredCount = await saveShiftAutoclaveRecords(
					tx,
					ORG_ID,
					{ autoclaveCycles: [null, "bad", ["array"]] },
					null,
					"2026-10-12",
				);
				assert.equal(ignoredCount, 0);

				const emptyLogs = await tx
					.select({ id: schema.sterilizationLogs.id })
					.from(schema.sterilizationLogs)
					.where(eq(schema.sterilizationLogs.organizationId, ORG_ID));
				assert.equal(emptyLogs.length, 0);

				const savedCount = await saveShiftAutoclaveRecords(
					tx,
					ORG_ID,
					{
						autoclaveCycles: [
							{
								cycleNumber: 7,
								targetTemperatureC: "not-a-number",
								targetPressureBar: "bad",
								exposureTimeMinutes: "invalid",
								chemicalIndicator5Verified: true,
							},
							{
								cycleNumber: 8,
								targetTemperatureC: "not-a-number",
								targetPressureBar: "bad",
								exposureTimeMinutes: "invalid",
								chemicalIndicator5Verified: false,
							},
						],
					},
					null,
					"2026-10-12",
				);
				assert.equal(savedCount, 2);

				const logs = await tx
					.select({
						cycleNumber: schema.sterilizationLogs.cycleNumber,
						temperatureCelsius: schema.sterilizationLogs.temperatureCelsius,
						pressureBar: schema.sterilizationLogs.pressureBar,
						durationMin: schema.sterilizationLogs.durationMin,
						passedIndicator: schema.sterilizationLogs.passedIndicator,
						status: schema.sterilizationLogs.status,
					})
					.from(schema.sterilizationLogs)
					.where(eq(schema.sterilizationLogs.organizationId, ORG_ID));
				assert.equal(logs.length, 2);

				// B443 contract: corrupt/missing sensor telemetry stores null (never NaN, fake 0°C, or fake 5 min).
				const draftRow = logs.find((r) => r.cycleNumber === 7);
				assert.ok(draftRow);
				assert.equal(draftRow.temperatureCelsius, null);
				assert.equal(draftRow.pressureBar, null);
				assert.equal(draftRow.durationMin, null);
				assert.equal(draftRow.passedIndicator, true);
				assert.equal(draftRow.status, "draft");

				const failedRow = logs.find((r) => r.cycleNumber === 8);
				assert.ok(failedRow);
				assert.equal(failedRow.temperatureCelsius, null);
				assert.equal(failedRow.pressureBar, null);
				assert.equal(failedRow.durationMin, null);
				assert.equal(failedRow.passedIndicator, false);
				assert.equal(failedRow.status, "failed");
			});
		} finally {
			await purgeFixtureOrganizations([ORG_ID]);
		}
	});

	it("copilotMessageDb normalizes corrupted toolCalls JSONB and rejects corrupted role in PG18", async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(schema.organizations)
					.values({ id: ORG_ID, name: "Клиника Тест Копайлот Гарды" })
					.onConflictDoNothing();
				await tx
					.insert(copilotSessions)
					.values({ id: SESSION_ID, organizationId: ORG_ID })
					.onConflictDoNothing();
			});

			const saved = await addMessageToDb({
				sessionId: SESSION_ID,
				organizationId: ORG_ID,
				role: "assistant",
				content: "План готов",
				toolCalls: [{ name: "updateToothStatus", id: "call-1" }],
				autoCompact: false,
			});
			assert.equal(saved.role, "assistant");
			assert.equal(saved.toolCalls?.length, 1);

			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx.execute(sql`
					UPDATE copilot_messages
					SET tool_calls = '[{"name":"valid"}, "corrupt", null, ["nested"]]'::jsonb
					WHERE id = ${saved.id}::uuid
				`);
			});
			const loadedMixed = await getMessagesFromDb(SESSION_ID, ORG_ID);
			assert.deepEqual(loadedMixed[0]?.toolCalls, [{ name: "valid" }]);

			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx.execute(sql`
					UPDATE copilot_messages
					SET tool_calls = '"corrupted-string"'::jsonb
					WHERE id = ${saved.id}::uuid
				`);
			});
			const loadedCorruptTool = await getMessagesFromDb(SESSION_ID, ORG_ID);
			assert.equal(loadedCorruptTool[0]?.toolCalls, null);

			await assert.rejects(
				async () => {
					await withTenantWriteCtx(ORG_ID, async (tx) => {
						await tx.execute(sql`
							UPDATE copilot_messages
							SET role = 'corrupted_role'
							WHERE id = ${saved.id}::uuid
						`);
					});
				},
				(err: unknown) =>
					err instanceof Error &&
					typeof err.cause === "object" &&
					err.cause !== null &&
					"constraint" in err.cause &&
					err.cause.constraint === "copilot_messages_role_check",
			);
		} finally {
			await purgeFixtureOrganizations([ORG_ID]);
		}
	});

	it("saveOrSignDiaryTx rebuilds corrupted non-object draft_autosave without bricking doctor save in PG18", async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(schema.organizations)
					.values({ id: ORG_ID, name: "Клиника Тест Дневник Гарды" })
					.onConflictDoNothing();
				await tx
					.insert(schema.patients)
					.values({
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Пациент Дневник Тест",
					})
					.onConflictDoNothing();
				await tx
					.insert(schema.visits)
					.values({
						id: VISIT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						status: "draft",
					})
					.onConflictDoNothing();
				await tx.execute(sql`
					UPDATE visits
					SET draft_autosave = '["corrupted-array"]'::jsonb
					WHERE id = ${VISIT_ID}::uuid AND organization_id = ${ORG_ID}::uuid
				`);
			});

			const outcome = await executeSaveOrSignDiaryTx({
				orgId: ORG_ID,
				userId: null,
				data: {
					visitId: VISIT_ID,
					patientId: PATIENT_ID,
					status: "draft",
					complaint: "Чувствительность зуба 36",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "36",
					treatmentDescription: "Препарирование и реставрация",
				},
			});
			assert.ok(outcome.diaryId);

			const [visitRow] = await withFixtureTenant(ORG_ID, async (tx) =>
				tx
					.select({ draftAutosave: schema.visits.draftAutosave })
					.from(schema.visits)
					.where(eq(schema.visits.id, VISIT_ID)),
			);
			assert.ok(isPlainRecord(visitRow?.draftAutosave));
			assert.equal(visitRow.draftAutosave.visitId, VISIT_ID);
			assert.equal(visitRow.draftAutosave.selectedSpecialty, "therapist");
			assert.equal(visitRow.draftAutosave.transcript, "");
		} finally {
			await purgeFixtureOrganizations([ORG_ID]);
		}
	});
});
