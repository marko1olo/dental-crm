import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
	createDenteTelegramLinkCode,
	denteTelegramChatLinks,
	denteTelegramLinkCodes,
	inMemoryDomainState,
} from "../../routes/telegram/telegramCanonicalStore.js";
import {
	persistTelegramChatLinkToDatabase,
	type TelegramRequestLogHost,
} from "../../routes/telegram/telegramDbSync.js";
import { dispatchWebhookMessage } from "../../routes/telegram/webhookMessageDispatch.js";
import type { TelegramRuntimeContext } from "../../routes/telegram/types.js";
import { TelegramStaffCockpitService } from "../../services/telegram/staffCockpit/cockpitService.js";
import { fixtureUuid } from "../support/fixtureOrganizations.js";

const NON_EXISTENT_ORG_ID = fixtureUuid("mine5TelegramDbFailureNonExistentOrg", 99);
const STAFF_USER_ID = fixtureUuid("mine5TelegramDbFailureStaff", 1);
const PATIENT_ID = fixtureUuid("mine5TelegramDbFailurePatient", 2);

function makeTestTelegramSettings(): TelegramRuntimeContext["settings"] {
	return {
		version: 1,
		organizationId: NON_EXISTENT_ORG_ID,
		mode: "shared_dente_bot",
		botUsername: "dentecrm_bot",
		ownBotUsername: null,
		webhookBaseUrl: null,
		patientPortalBaseUrl: null,
		welcomeImageUrl: null,
		visualCardUrls: {
			mainMenu: null,
			appointment: null,
			documents: null,
			tax: null,
			billing: null,
			care: null,
			review: null,
			staff: null,
		},
		clinicReviewUrl: null,
		clinicMapsUrl: null,
		enabledFeatures: [],
		patientLinkTokenTtlMinutes: 30,
		appointmentReminderLeadTimesHours: [24],
		reviewRequestDelayHours: 24,
		postVisitCheckupDelayHoursByTopic: {
			extraction: 24,
			implantation: 24,
			surgery_aftercare: 24,
			fixation_aftercare: 48,
			filling_restoration: 48,
			endo: 48,
			surgery: 24,
			local_anesthesia: 24,
			hygiene: 72,
			prosthetics: 48,
			orthodontics: 72,
			periodontology: 72,
			other: 48,
		},
		allowVoiceIntake: false,
		staffEscalationChannel: "telegram_and_crm",
		privacyMode: "no_phi_by_default",
		updatedAt: new Date().toISOString(),
	};
}

function makeTestTelegramRuntime(
	botConfigId: string,
	settings: TelegramRuntimeContext["settings"],
): TelegramRuntimeContext {
	return {
		organizationId: NON_EXISTENT_ORG_ID,
		clinicId: null,
		botConfigId,
		botUsername: "dentecrm_bot",
		botToken: null,
		webhookSecret: "sec",
		tokenConfigured: false,
		webhookSecretConfigured: true,
		webhookReady: false,
		clinicOwnedBotReady: false,
		settings,
	};
}

describe("Mine 5B: Telegram chat link never swallows DB failure and rolls back in-memory code consumption", () => {
	const prevEncKey = process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY;

	before(() => {
		process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY = "synthetic-test-telegram-enc-key-mine5";
	});

	after(() => {
		if (prevEncKey === undefined) {
			delete process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY;
		} else {
			process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY = prevEncKey;
		}
	});

	it("persistTelegramChatLinkToDatabase logs via request.log.error and rethrows on DB FK failure", async () => {
		const loggedErrors: Array<{ obj: unknown; msg: string }> = [];
		const fakeRequest: TelegramRequestLogHost = {
			log: {
				error: (obj: unknown, msg?: string) => {
					loggedErrors.push({ obj, msg: msg ?? "" });
				},
				warn: () => {},
			},
		};

		const runtime = makeTestTelegramRuntime(
			"bot-mine5-test",
			makeTestTelegramSettings(),
		);

		await assert.rejects(() =>
			persistTelegramChatLinkToDatabase(fakeRequest, runtime, {
				id: fixtureUuid("mine5ChatLink", 1),
				organizationId: NON_EXISTENT_ORG_ID,
				clinicId: null,
				botConfigId: "bot-mine5-test",
				subjectType: "patient",
				subjectId: PATIENT_ID,
				chatFingerprint: "fp-mine5-fail-1",
				chatTransportRef: "enc:synthetic-chat-ref",
				chatIdLast4: "9999",
				status: "active",
				linkedAt: new Date().toISOString(),
				revokedAt: null,
				lastUpdateAt: new Date().toISOString(),
			}),
		);

		assert.equal(loggedErrors.length, 1, "DB error must be logged via request.log.error");
		assert.ok(loggedErrors[0]?.msg.includes("Связка чата не записана в базу"));
	});

	it("dispatchWebhookMessage rolls back consumed one-time code and phantom in-memory chatLink when DB persist fails", async () => {
		const botConfigId = "bot-mine5-dispatch-rollback";
		const created = createDenteTelegramLinkCode({
			organizationId: NON_EXISTENT_ORG_ID,
			clinicId: null,
			botConfigId,
			subjectType: "patient",
			subjectId: PATIENT_ID,
			ttlMinutes: 15,
		});

		const loggedErrors: string[] = [];
		const fakeRequest: TelegramRequestLogHost = {
			log: {
				error: (_obj: unknown, msg?: string) => {
					loggedErrors.push(msg ?? "");
				},
				warn: () => {},
			},
		};

		const settings = makeTestTelegramSettings();
		const runtime = makeTestTelegramRuntime(botConfigId, settings);

		await assert.rejects(() =>
			dispatchWebhookMessage({
				request: fakeRequest,
				runtime,
				settings,
				update: { update_id: 9912345 },
				updateKind: "command",
				messageText: `/start ${created.code}`,
				command: "/start",
				callbackAction: null,
				callbackQueryId: null,
				chatHash: "fp-mine5-rollback-1",
				chatId: "770199999",
				chatType: "private",
				suppressPublicChatReply: false,
				supervisorBot: null,
				appointmentCallbackResult: {
					handled: false,
					ok: false,
					action: "appointment_not_handled",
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
						id: fixtureUuid("mine5ClaimEvent", 1),
						updateId: 9912345,
						organizationId: NON_EXISTENT_ORG_ID,
						botConfigId,
						chatFingerprint: "fp-mine5-rollback-1",
						updateKind: "command",
						command: "/start",
						status: "processed",
						action: "claimed",
						warnings: [],
						createdAt: new Date().toISOString(),
					},
				},
				domainState: inMemoryDomainState,
				expectedSecret: "sec",
				sendWebhookSuggestedReply: async () => null,
			}),
		);

		assert.equal(loggedErrors.length, 1);
		const codeRow = denteTelegramLinkCodes.find((c) => c.id === created.id);
		assert.equal(codeRow?.status, "pending", "One-time link code must be rolled back to pending on DB failure");
		assert.equal(codeRow?.usedAt, null);
		const phantomLink = denteTelegramChatLinks.find(
			(l) => l.organizationId === NON_EXISTENT_ORG_ID && l.chatFingerprint === "fp-mine5-rollback-1",
		);
		assert.equal(phantomLink, undefined, "Phantom in-memory chatLink must be removed on DB failure");
	});

	it("TelegramStaffCockpitService.handleStaffAuthStart returns failure and rolls back usedAt on DB failure", async () => {
		const generated = await TelegramStaffCockpitService.generateStaffAuthToken({
			organizationId: NON_EXISTENT_ORG_ID,
			staffUserId: STAFF_USER_ID,
			role: "doctor",
			fullName: "Доктор Тест",
		});

		const firstAttempt = await TelegramStaffCockpitService.handleStaffAuthStart({
			organizationId: NON_EXISTENT_ORG_ID,
			chatId: "770188888",
			chatFingerprint: "fp-mine5-staff-1",
			startPayload: generated.token,
			allowInMemoryChatLinkFallback: false,
		});
		assert.equal(firstAttempt.success, false);
		assert.equal(firstAttempt.errorMessage, "chat_link_persistence_failed");

		const secondAttempt = await TelegramStaffCockpitService.handleStaffAuthStart({
			organizationId: NON_EXISTENT_ORG_ID,
			chatId: "770188888",
			chatFingerprint: "fp-mine5-staff-1",
			startPayload: generated.token,
			allowInMemoryChatLinkFallback: false,
		});
		assert.equal(
			secondAttempt.errorMessage,
			"chat_link_persistence_failed",
			"Retry after DB failure must NOT fail with token_already_used",
		);
	});
});
