/**
 * messengerBridgeService.ts — TX-Split Orchestration Service for RF Messenger Bridges (W49C / H-23).
 *
 * Guarantees:
 * - Zero PG18 transactions held during external HTTP calls (Read TX -> External HTTP -> Write TX)
 * - Enforces 41-FZ patient messenger consent, 152-FZ zero-diagnosis filter, `rfMessengersOnly`,
 *   clinicTimezone quiet hours, and 12-25s anti-ban pacing
 * - Crypto-verified webhook processing (`crypto.timingSafeEqual`) + inbound persistence + DLR receipts
 */

import { generateUuidV7 } from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { onTenantTxCommit } from "../../../db/rls.js";
import {
	auditEvents,
	communicationEvents,
	communicationTemplates,
	messengerInboundEvents,
	patientCommunicationConsents,
	patients,
} from "../../../db/schema.js";
import { clinicEncryptedSecrets } from "../../../db/schema/settingsV2.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import { wsBroker } from "../../websocketBroker.js";
import { applyReceipts, type ParsedReceipt } from "../deliveryReceipts.js";
import {
	SERVICE_INTENT_CODES,
	resolveEffectiveOutboxScope,
} from "../deliveryPolicy.js";
import type { CommunicationChannelCode } from "../types.js";
import {
	createMessengerBridgeAdapter,
	loadClinicMessengerBridgeContextInTx,
	MESSENGER_BRIDGE_WEBHOOK_SECRET_KEYS,
	type ResolvedClinicMessengerBridgeContext,
} from "./messengerBridgeFactory.js";
import {
	BridgeAntiBanPacer,
	type BridgeHealthProbeResult,
	type BridgeHttpTransportOptions,
	type BridgeMessageChannel,
	type BridgeSendResult,
	type IMessengerBridgeAdapter,
	MessengerBridgeError,
	type MessengerBridgeProviderCode,
	type PatientMessengerConsentState,
	evaluateBridgeDispatchPolicy,
	normalizeDigitsPhone,
} from "./messengerBridgeTypes.js";
import {
	Wazzup24Adapter,
	type Wazzup24ConfigureWebhooksInput,
	type Wazzup24ConfigureWebhooksResult,
} from "./wazzup24Adapter.js";

const logger = createApiLogger("messengerBridgeService");

function toPgCommunicationChannel(
	channel: BridgeMessageChannel,
): CommunicationChannelCode | null {
	switch (channel) {
		case "whatsapp":
		case "telegram":
		case "vk":
		case "sms":
			return channel;
		case "viber":
			return null;
	}
}

export interface BridgeTxRunner {
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}

export interface MessengerBridgeServiceDeps {
	readonly transport?: BridgeHttpTransportOptions | undefined;
	readonly resolveContext?:
		| ((
				tx: TenantDb,
				organizationId: string,
				providerCode: MessengerBridgeProviderCode,
		  ) => Promise<ResolvedClinicMessengerBridgeContext>)
		| undefined;
	readonly createAdapter?:
		| ((ctx: ResolvedClinicMessengerBridgeContext) => IMessengerBridgeAdapter)
		| undefined;
	readonly pacer?: BridgeAntiBanPacer | undefined;
	readonly delayFn?: ((ms: number) => Promise<void>) | undefined;
	readonly now?: (() => Date) | undefined;
	readonly randomUnitFn?: (() => number) | undefined;
	readonly antiBanMinMs?: number | undefined;
	readonly antiBanMaxMs?: number | undefined;
}

export interface SendViaMessengerBridgeInput {
	readonly organizationId: string;
	readonly provider: MessengerBridgeProviderCode;
	readonly channel?: BridgeMessageChannel | undefined;
	readonly patientId?: string | null | undefined;
	readonly recipientPhoneOrId: string;
	readonly text?: string | undefined;
	readonly mediaUrl?: string | undefined;
	readonly fileName?: string | undefined;
	readonly scope?: "service" | "marketing" | undefined;
	readonly intent?: string | undefined;
	readonly crmMessageId?: string | undefined;
	readonly isCampaignOrBulk?: boolean | undefined;
	readonly enforceQuietHoursForService?: boolean | undefined;
	readonly requireExplicitMessengerConsent?: boolean | undefined;
	readonly templateId?: string | undefined;
	readonly templateValues?: readonly string[] | undefined;
}

export type SendViaMessengerBridgeOutput =
	| {
			readonly ok: true;
			readonly statusCode: 200 | 201;
			readonly result: BridgeSendResult & { readonly ok: true };
			readonly scope: "service" | "marketing";
			readonly antiBanDelayMs: number;
			readonly scheduledAtIso: string;
	  }
	| {
			readonly ok: false;
			readonly statusCode: 400 | 403 | 404 | 409 | 422 | 501 | 502;
			readonly errorCode: string;
			readonly message: string;
			readonly recommendedChannels?: readonly string[] | undefined;
			readonly detectedTerms?: readonly string[] | undefined;
	  };

function resolveDefaultChannelForProvider(
	provider: MessengerBridgeProviderCode,
	explicit?: BridgeMessageChannel,
): BridgeMessageChannel {
	if (explicit) return explicit;
	if (provider === "smsc_ru") return "sms";
	return "whatsapp";
}

function mapFailureStatusCode(
	errorClass: string,
	httpStatus?: number,
): 400 | 403 | 409 | 422 | 501 | 502 {
	if (errorClass === "not_configured") return 501;
	if (
		errorClass === "rf_messengers_only_blocked" ||
		errorClass === "consent_required" ||
		errorClass === "ssrf_blocked"
	) {
		return 403;
	}
	if (
		errorClass === "medical_secrecy_violation" ||
		errorClass === "recipient_unavailable"
	) {
		return 422;
	}
	if (errorClass === "quiet_hours_blocked" || errorClass === "bad_request") {
		return 400;
	}
	if (httpStatus === 401 || httpStatus === 403) return 502;
	return 502;
}

export async function sendViaMessengerBridgeService(
	txRunner: BridgeTxRunner,
	input: SendViaMessengerBridgeInput,
	deps: MessengerBridgeServiceDeps = {},
): Promise<SendViaMessengerBridgeOutput> {
	const rawDeclaredScope = input.scope;
	if (input.intent === "transactional_reply") {
		return {
			ok: false,
			statusCode: 400,
			errorCode: "INVALID_INTENT",
			message:
				"Назначение «transactional_reply» зарезервировано для автоматического ответа на входящее сообщение пациента.",
		};
	}

	const channel = resolveDefaultChannelForProvider(input.provider, input.channel);
	const crmMessageId = input.crmMessageId?.trim() || generateUuidV7();
	const now = deps.now ? deps.now() : new Date();
	const isUuidTemplateId = Boolean(
		input.templateId && isValidUuid(input.templateId),
	);

	// Phase 1: Short READ ONLY TX (load bridge credentials, template intent, clinicTimezone, rfMessengersOnly & 41-FZ/152-FZ consent)
	const preflight = await txRunner.runReadTx(async (tx) => {
		const ctx = deps.resolveContext
			? await deps.resolveContext(tx, input.organizationId, input.provider)
			: await loadClinicMessengerBridgeContextInTx(
					tx,
					input.organizationId,
					input.provider,
					{ transport: deps.transport },
				);

		let templateIntent: string | undefined;
		if (isUuidTemplateId && input.templateId) {
			const [tplRow] = await tx
				.select({ intent: communicationTemplates.intent })
				.from(communicationTemplates)
				.where(
					and(
						eq(communicationTemplates.organizationId, input.organizationId),
						eq(communicationTemplates.id, input.templateId),
					),
				)
				.limit(1);
			templateIntent = tplRow?.intent ?? undefined;
		}

		const effectiveIntent =
			templateIntent && !SERVICE_INTENT_CODES.includes(templateIntent)
				? templateIntent
				: templateIntent && templateIntent !== "transactional_reply"
					? templateIntent
					: input.intent;
		// 152-ФЗ / ФЗ-38 ст. 18: сервер не доверяет клиентскому scope.
		// Для массовых рассылок или без явного служебного интента — строго marketing.
		const resolvedScope: "service" | "marketing" = input.isCampaignOrBulk
			? "marketing"
			: resolveEffectiveOutboxScope(rawDeclaredScope, effectiveIntent);

		let patientExists = true;
		let consentState: PatientMessengerConsentState = "missing";
		const pgChannel = toPgCommunicationChannel(channel);
		if (input.patientId) {
			const [patientRow] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, input.organizationId),
						eq(patients.id, input.patientId),
					),
				)
				.limit(1);
			if (!patientRow) {
				patientExists = false;
			} else if (pgChannel) {
				const [consentRow] = await tx
					.select({ state: patientCommunicationConsents.state })
					.from(patientCommunicationConsents)
					.where(
						and(
							eq(patientCommunicationConsents.organizationId, input.organizationId),
							eq(patientCommunicationConsents.patientId, input.patientId),
							eq(patientCommunicationConsents.channel, pgChannel),
							eq(patientCommunicationConsents.scope, resolvedScope),
						),
					)
					.limit(1);
				if (consentRow?.state === "granted") {
					consentState = "granted";
				} else if (consentRow?.state === "revoked") {
					consentState = "revoked";
				}
			}
		} else if (resolvedScope === "service" && !input.isCampaignOrBulk) {
			// Manual test/direct service send without patient card does not have a patient_communication_consents row
			consentState = "granted";
		} else {
			// 152-ФЗ / ФЗ-38 ст. 18: маркетинг или массовая рассылка без карточки пациента не имеют доказанного согласия.
			consentState = "missing";
		}

		return {
			ctx,
			consentState,
			patientExists,
			effectiveScope: resolvedScope,
			effectiveIntent,
		};
	});

	const scope = preflight.effectiveScope;

	if (!preflight.patientExists) {
		return {
			ok: false,
			statusCode: 404,
			errorCode: "PATIENT_NOT_FOUND",
			message: "Пациент не найден в этой клинике.",
		};
	}

	// Phase 2: Policy gates & external HTTP call strictly OUTSIDE open PG transactions
	const textToCheck = input.text?.trim() ?? "";
	const policy = evaluateBridgeDispatchPolicy({
		organizationId: input.organizationId,
		providerCode: input.provider,
		channel,
		text: textToCheck,
		scope,
		rfMessengersOnly: preflight.ctx.rfMessengersOnly,
		consentState: preflight.consentState,
		requireExplicitMessengerConsent: input.requireExplicitMessengerConsent,
		clinicTimezone: preflight.ctx.clinicTimezone,
		quietHoursStartHour: preflight.ctx.quietHoursStartHour,
		quietHoursEndHour: preflight.ctx.quietHoursEndHour,
		isCampaignOrBulk: input.isCampaignOrBulk,
		enforceQuietHoursForService: input.enforceQuietHoursForService,
		now,
		pacer: deps.pacer,
		randomUnitFn: deps.randomUnitFn,
		antiBanMinMs: deps.antiBanMinMs,
		antiBanMaxMs: deps.antiBanMaxMs,
	});

	if (!policy.allowed) {
		if (policy.errorClass === "consent_required" && scope === "marketing") {
			const blockedEntityId = input.patientId ?? input.organizationId;
			const patientContext = input.patientId ? "" : " (пациент не привязан)";
			try {
				await txRunner.runWriteTx((tx) =>
					tx.insert(auditEvents).values({
						organizationId: input.organizationId,
						entityType: "communication_bridge",
						entityId: blockedEntityId,
						action: "MARKETING_ENQUEUE_BLOCKED",
						reason: `152-ФЗ / ФЗ-38 ст. 18: ${policy.reason}${patientContext} Канал: ${channel}, провайдер: ${input.provider}, интент: ${preflight.effectiveIntent ?? "none"}.`,
					}),
				);
			} catch (err: unknown) {
				logger.warn(
					{ err: safeLogError(err), organizationId: input.organizationId },
					"[messengerBridgeService] Failed to persist MARKETING_ENQUEUE_BLOCKED audit event",
				);
			}
			return {
				ok: false,
				statusCode: 422,
				errorCode: "MarketingConsentRequired",
				message: policy.reason,
			};
		}
		return {
			ok: false,
			statusCode: mapFailureStatusCode(policy.errorClass),
			errorCode: policy.errorClass.toUpperCase(),
			message: policy.reason,
			...(policy.recommendedChannels
				? { recommendedChannels: policy.recommendedChannels }
				: {}),
			...(policy.detectedTerms ? { detectedTerms: policy.detectedTerms } : {}),
		};
	}

	if (policy.antiBanDelayMs > 0 && deps.delayFn) {
		await deps.delayFn(policy.antiBanDelayMs);
	}

	const adapter = deps.createAdapter
		? deps.createAdapter(preflight.ctx)
		: createMessengerBridgeAdapter(
				preflight.ctx.providerConfig,
				deps.transport,
			);

	let sendResult: BridgeSendResult;
	try {
		sendResult = input.mediaUrl
			? await adapter.sendMedia({
					to: input.recipientPhoneOrId,
					mediaUrl: input.mediaUrl,
					fileName: input.fileName,
					caption: policy.sanitizedText || undefined,
					channel,
					crmMessageId,
				})
			: await adapter.sendText({
					to: input.recipientPhoneOrId,
					text: policy.sanitizedText,
					channel,
					crmMessageId,
					templateId: input.templateId,
					templateValues: input.templateValues,
				});
	} catch (err: unknown) {
		if (err instanceof MessengerBridgeError) {
			sendResult = {
				ok: false,
				providerCode: input.provider,
				crmMessageId,
				errorClass: err.errorClass,
				errorCode: err.code,
				errorMessage: err.message,
				httpStatus: err.statusCode,
			};
		} else {
			throw err;
		}
	}

	// Phase 3: Short WRITE TX to persist outbound audit trail in communication_events
	const pgChannel = toPgCommunicationChannel(channel);
	if (input.patientId && pgChannel) {
		const patientId = input.patientId;
		await txRunner.runWriteTx(async (tx) => {
			await tx.insert(communicationEvents).values({
				organizationId: input.organizationId,
				patientId,
				channel: pgChannel,
				direction: "outbound",
				status: sendResult.ok ? "sent" : "failed",
				message: policy.sanitizedText || `[Media: ${input.fileName ?? "file"}]`,
				idempotencyKey: crmMessageId,
				providerCallId: sendResult.ok ? sendResult.providerMessageId : null,
			});

			if (sendResult.ok) {
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(input.organizationId, {
						type: "INBOX_NEW_MESSAGE",
						payload: {
							channel: pgChannel,
							patientId,
							text: policy.sanitizedText,
							direction: "outbound",
							provider: input.provider,
						},
					});
				});
			}
		});
	}

	if (!sendResult.ok) {
		return {
			ok: false,
			statusCode: mapFailureStatusCode(
				sendResult.errorClass,
				sendResult.httpStatus,
			),
			errorCode: sendResult.errorCode ?? sendResult.errorClass.toUpperCase(),
			message: sendResult.errorMessage,
		};
	}

	return {
		ok: true,
		statusCode: sendResult.deduplicated ? 200 : 201,
		result: sendResult,
		scope,
		antiBanDelayMs: policy.antiBanDelayMs,
		scheduledAtIso: policy.scheduledAt.toISOString(),
	};
}

export async function configureWazzupWebhooksService(
	txRunner: BridgeTxRunner,
	organizationId: string,
	input: Wazzup24ConfigureWebhooksInput,
	deps: MessengerBridgeServiceDeps = {},
): Promise<Wazzup24ConfigureWebhooksResult> {
	// Phase 1: Short READ ONLY TX
	const ctx = await txRunner.runReadTx((tx) =>
		deps.resolveContext
			? deps.resolveContext(tx, organizationId, "wazzup24")
			: loadClinicMessengerBridgeContextInTx(tx, organizationId, "wazzup24", {
					transport: deps.transport,
				}),
	);

	if (ctx.providerConfig.providerCode !== "wazzup24") {
		throw new MessengerBridgeError(
			"wazzup24",
			"WAZZUP24_NOT_CONFIGURED",
			"Конфигурация Wazzup24 отсутствует.",
			501,
			"not_configured",
		);
	}

	// Phase 2: External PATCH /v3/webhooks strictly outside PG TX
	const adapter = new Wazzup24Adapter({
		...ctx.providerConfig,
		...(deps.transport ? { transport: deps.transport } : {}),
	});
	return adapter.configureWebhooks(input);
}

export async function probeMessengerBridgeHealthService(
	txRunner: BridgeTxRunner,
	organizationId: string,
	provider: MessengerBridgeProviderCode,
	deps: MessengerBridgeServiceDeps = {},
): Promise<BridgeHealthProbeResult> {
	const ctx = await txRunner.runReadTx((tx) =>
		deps.resolveContext
			? deps.resolveContext(tx, organizationId, provider)
			: loadClinicMessengerBridgeContextInTx(tx, organizationId, provider, {
					transport: deps.transport,
				}),
	);

	const adapter = deps.createAdapter
		? deps.createAdapter(ctx)
		: createMessengerBridgeAdapter(ctx.providerConfig, deps.transport);
	return adapter.healthProbe();
}

export interface ProcessBridgeWebhookInput {
	readonly provider: MessengerBridgeProviderCode;
	readonly rawBodyBuffer: Buffer;
	readonly parsedBody: Record<string, unknown>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly query?: Readonly<Record<string, unknown>> | undefined;
	readonly organizationIdHint?: string | undefined;
}

export interface ProcessBridgeWebhookOutput {
	readonly statusCode: 200 | 400 | 401 | 404 | 500 | 501;
	readonly body: Record<string, unknown>;
}

export type VerifiedBridgeWebhookContext = {
	readonly ok: true;
	readonly organizationId: string;
	readonly adapter: IMessengerBridgeAdapter;
};

export type VerifyBridgeWebhookResult =
	| VerifiedBridgeWebhookContext
	| {
			readonly ok: false;
			readonly statusCode: 400 | 401 | 404 | 500 | 501;
			readonly error: string;
			readonly message: string;
	  };

export interface BridgeWebhookLookupDeps extends MessengerBridgeServiceDeps {
	readonly resolveOrganizationIdOverride?:
		| ((
				provider: MessengerBridgeProviderCode,
				parsedBody: Record<string, unknown>,
		  ) => Promise<string | null>)
		| undefined;
	readonly resolveCandidateOrgIds?:
		| ((
				provider: MessengerBridgeProviderCode,
				input: ProcessBridgeWebhookInput,
		  ) => Promise<readonly string[]>)
		| undefined;
}

async function resolveBridgeWebhookCandidateOrgIds(
	provider: MessengerBridgeProviderCode,
): Promise<string[]> {
	const secretKey = MESSENGER_BRIDGE_WEBHOOK_SECRET_KEYS[provider];
	return withCrossTenantInfra(async (tx) => {
		const rows = await tx
			.selectDistinct({
				organizationId: clinicEncryptedSecrets.organizationId,
			})
			.from(clinicEncryptedSecrets)
			.where(
				and(
					eq(clinicEncryptedSecrets.secretKey, secretKey),
					sql`btrim(${clinicEncryptedSecrets.encryptedPayload}) <> ''`,
				),
			)
			.orderBy(asc(clinicEncryptedSecrets.organizationId));
		return rows.map((row) => row.organizationId);
	});
}

export async function verifyBridgeWebhookSignature(
	txRunnerFactory: (orgId: string) => BridgeTxRunner,
	input: ProcessBridgeWebhookInput,
	deps: BridgeWebhookLookupDeps = {},
): Promise<VerifyBridgeWebhookResult> {
	const tryOrg = async (
		orgId: string,
		allowEnvWebhookSecretFallback: boolean,
	): Promise<{
		readonly matched: boolean;
		readonly adapter?: IMessengerBridgeAdapter | undefined;
		readonly authFailedReason?: string | undefined;
		readonly decryptErrorMessage?: string | undefined;
	}> => {
		try {
			const runner = txRunnerFactory(orgId);
			const ctx = await runner.runReadTx((tx) =>
				deps.resolveContext
					? deps.resolveContext(tx, orgId, input.provider)
					: loadClinicMessengerBridgeContextInTx(tx, orgId, input.provider, {
							transport: deps.transport,
							allowEnvWebhookSecretFallback,
						}),
			);
			const adapter = deps.createAdapter
				? deps.createAdapter(ctx)
				: createMessengerBridgeAdapter(ctx.providerConfig, deps.transport);
			const auth = adapter.verifyWebhookSignature({
				rawBodyBuffer: input.rawBodyBuffer,
				parsedBody: input.parsedBody,
				headers: input.headers,
				query: input.query,
			});
			if (auth.valid) {
				return { matched: true, adapter };
			}
			return { matched: false, authFailedReason: auth.reason };
		} catch (err: unknown) {
			if (
				err instanceof MessengerBridgeError &&
				err.errorClass === "not_configured"
			) {
				return { matched: false };
			}
			if (
				err instanceof MessengerBridgeError &&
				err.code === "BRIDGE_SECRET_DECRYPT_FAILED"
			) {
				logger.error(
					{ orgId, provider: input.provider, err: safeLogError(err) },
					"Bridge webhook tenant vault secret failed to decrypt",
				);
				return { matched: false, decryptErrorMessage: err.message };
			}
			logger.warn(
				{ orgId, provider: input.provider, err: safeLogError(err) },
				"Failed to evaluate bridge webhook candidate org",
			);
			return { matched: false };
		}
	};

	const hintedOrgId =
		input.organizationIdHint?.trim() ||
		(deps.resolveOrganizationIdOverride
			? (
					await deps.resolveOrganizationIdOverride(
						input.provider,
						input.parsedBody,
					)
				)?.trim() || ""
			: "");

	if (hintedOrgId) {
		if (!isValidUuid(hintedOrgId)) {
			return {
				ok: false,
				statusCode: 400,
				error: "InvalidOrganizationId",
				message: "Некорректный идентификатор организации в запросе вебхука.",
			};
		}
		const check = await tryOrg(hintedOrgId, true);
		if (check.matched && check.adapter) {
			return { ok: true, organizationId: hintedOrgId, adapter: check.adapter };
		}
		if (check.decryptErrorMessage) {
			return {
				ok: false,
				statusCode: 500,
				error: "BRIDGE_SECRET_DECRYPT_FAILED",
				message: check.decryptErrorMessage,
			};
		}
		return {
			ok: false,
			statusCode: check.authFailedReason ? 401 : 501,
			error: check.authFailedReason
				? "BridgeWebhookUnauthorized"
				: "BridgeNotConfigured",
			message:
				check.authFailedReason ??
				`Мост ${input.provider} не настроен для клиники.`,
		};
	}

	// Single indexed cross-tenant pre-filter: only orgs with a stored provider
	// webhook secret row are probed inside runner.runReadTx(orgId).
	// Global env secrets are explicitly disabled here so multi-tenant traffic
	// without organizationIdHint can never authenticate against an arbitrary clinic.
	const rawCandidateOrgIds = deps.resolveCandidateOrgIds
		? await deps.resolveCandidateOrgIds(input.provider, input)
		: await resolveBridgeWebhookCandidateOrgIds(input.provider);
	const candidateOrgIds = [...new Set(rawCandidateOrgIds.map((id) => id.trim()).filter(isValidUuid))];

	let sawAuthFailure = false;
	for (const orgId of candidateOrgIds) {
		const check = await tryOrg(orgId, false);
		if (check.matched && check.adapter) {
			return {
				ok: true,
				organizationId: orgId,
				adapter: check.adapter,
			};
		}
		if (check.authFailedReason) {
			sawAuthFailure = true;
		}
	}

	return sawAuthFailure
		? {
				ok: false,
				statusCode: 401,
				error: "BridgeWebhookUnauthorized",
				message: `Подпись или токен вебхука ${input.provider} не прошли проверку.`,
			}
		: {
				ok: false,
				statusCode: 404,
				error: "BridgeWebhookTenantNotFound",
				message: `Не найдена активная настройка моста ${input.provider}.`,
			};
}

export interface ProcessBridgeWebhookDeps extends BridgeWebhookLookupDeps {
	readonly applyReceiptsFn?:
		| ((receipts: readonly ParsedReceipt[]) => Promise<unknown>)
		| undefined;
}

export async function processVerifiedBridgeWebhookService(
	txRunnerFactory: (orgId: string) => BridgeTxRunner,
	resolved: VerifiedBridgeWebhookContext,
	input: ProcessBridgeWebhookInput,
	deps: ProcessBridgeWebhookDeps = {},
): Promise<ProcessBridgeWebhookOutput> {
	const parsed = resolved.adapter.parseInboundWebhook({
		rawBodyBuffer: input.rawBodyBuffer,
		parsedBody: input.parsedBody,
		headers: input.headers,
		query: input.query,
	});

	if (parsed.isHandshakeTest) {
		return {
			statusCode: 200,
			body: { ok: true, received: true, test: true },
		};
	}

	let ingestedMessages = 0;
	if (parsed.inboundMessages.length > 0) {
		const runner = txRunnerFactory(resolved.organizationId);
		await runner.runWriteTx(async (tx) => {
			for (const msg of parsed.inboundMessages) {
				const [existing] = await tx
					.select({ id: messengerInboundEvents.id })
					.from(messengerInboundEvents)
					.where(
						and(
							eq(messengerInboundEvents.organizationId, resolved.organizationId),
							eq(messengerInboundEvents.externalId, msg.externalMessageId),
						),
					)
					.limit(1);
				if (existing) {
					continue;
				}

				let matchedPatientId: string | null = null;
				const digits = normalizeDigitsPhone(
					msg.senderPhoneE164 ?? msg.senderAddress,
				);
				if (digits && digits.length >= 10) {
					const suffix = digits.slice(-10);
					const matchedPatients = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, resolved.organizationId),
								sql`right(regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g'), 10) = ${suffix}`,
							),
						)
						.limit(2);
					if (matchedPatients.length === 1 && matchedPatients[0]) {
						matchedPatientId = matchedPatients[0].id;
					}
				}

				await tx.insert(messengerInboundEvents).values({
					organizationId: resolved.organizationId,
					channel: msg.channel,
					externalId: msg.externalMessageId,
					externalChatId: msg.senderAddress,
					patientId: matchedPatientId,
					messageText: msg.text,
					eventKind: "message",
					rawPayload: msg.rawPayload,
				});
				ingestedMessages += 1;
			}
		});
	}

	if (parsed.statusReceipts.length > 0) {
		const mappedReceipts: ParsedReceipt[] = parsed.statusReceipts.map((r) => ({
			providerMessageId: r.providerMessageId,
			state: r.status,
			detail: r.detail,
		}));
		const applyFn = deps.applyReceiptsFn ?? applyReceipts;
		await applyFn(mappedReceipts);
	}

	return {
		statusCode: 200,
		body: {
			ok: true,
			received: true,
			provider: input.provider,
			ingestedMessages,
			statusReceiptsCount: parsed.statusReceipts.length,
		},
	};
}

export async function processBridgeWebhookService(
	txRunnerFactory: (orgId: string) => BridgeTxRunner,
	input: ProcessBridgeWebhookInput,
	deps: ProcessBridgeWebhookDeps = {},
): Promise<ProcessBridgeWebhookOutput> {
	const resolved = await verifyBridgeWebhookSignature(txRunnerFactory, input, deps);
	if (!resolved.ok) {
		return {
			statusCode: resolved.statusCode,
			body: {
				error: resolved.error,
				message: resolved.message,
			},
		};
	}
	return processVerifiedBridgeWebhookService(txRunnerFactory, resolved, input, deps);
}
