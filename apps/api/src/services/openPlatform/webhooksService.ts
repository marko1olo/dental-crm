import crypto from "node:crypto";
import {
	OUTBOUND_WEBHOOK_RETRY_DELAYS_MS,
	type CreateOutboundWebhookInput,
	type OutboundWebhookDeliveryDto,
	type OutboundWebhookDeliveryStatus,
	type OutboundWebhookEventType,
	type OutboundWebhookSubscriptionDto,
	type UpdateOutboundWebhookInput,
} from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	onTenantTxCommit,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import {
	outboundWebhookDeliveries,
	outboundWebhookSubscriptions,
	type OutboundWebhookDeliveryRow,
	type OutboundWebhookSubscriptionRow,
} from "../../db/schema.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	decryptSecretWithKeyRing,
	encryptSecretWithKeyRing,
} from "../../security/keyRing.js";
import { stripDiagnosisPayload } from "../../security/medicalSecrecyWarden.js";
import {
	resolveOperationalVaultSecret,
	upsertClinicSecret,
} from "../settings/clinicSecretVaultService.js";
import { TaskQueueService } from "../tasks/TaskQueueService.js";
import {
	assertSafeOutboundWebhookUrl,
	type DnsLookupFn,
	WebhookSsrfError,
} from "./ssrfGuard.js";

const logger = createApiLogger("openPlatformWebhooks");

export const OPEN_PLATFORM_WEBHOOK_TASK_NAME =
	"open_platform.deliver_webhook";
const WEBHOOK_SECRET_VAULT_PREFIX = "open_platform.webhook.";
const WEBHOOK_CIRCUIT_PREFIX = "open_platform_webhook:";
const MAX_CONSECUTIVE_FAILURES_AUTO_DISABLE = 20;

let webhookHandlersRegistered = false;

function buildWebhookSecretKey(subscriptionId: string): string {
	return `${WEBHOOK_SECRET_VAULT_PREFIX}${subscriptionId}.signing_secret`;
}

function buildWebhookKeyRingAad(
	organizationId: string,
	subscriptionId: string,
): string {
	return `${organizationId}:webhook:${subscriptionId}`;
}

export function computeWebhookHmacSignature(
	signingSecret: string,
	rawBody: string,
): string {
	const digest = crypto
		.createHmac("sha256", signingSecret)
		.update(rawBody, "utf8")
		.digest("hex");
	return `sha256=${digest}`;
}

export function toOutboundWebhookSubscriptionDto(
	row: OutboundWebhookSubscriptionRow,
): OutboundWebhookSubscriptionDto {
	return {
		id: row.id,
		organizationId: row.organizationId,
		name: row.name,
		targetUrl: row.targetUrl,
		eventTypes: row.eventTypes,
		allowClinicalDiagnoses: row.allowClinicalDiagnoses,
		isActive: row.isActive,
		consecutiveFailures: row.consecutiveFailures,
		disabledReason: row.disabledReason ?? null,
		createdAt: row.createdAt.toISOString(),
	};
}

export function toOutboundWebhookDeliveryDto(
	row: OutboundWebhookDeliveryRow,
): OutboundWebhookDeliveryDto {
	return {
		id: row.id,
		subscriptionId: row.subscriptionId,
		eventId: row.eventId,
		eventType: row.eventType,
		status: row.status,
		attemptCount: row.attemptCount,
		lastHttpStatus: row.lastHttpStatus ?? null,
		lastError: row.lastError ?? null,
		nextRetryAt: row.nextRetryAt ? row.nextRetryAt.toISOString() : null,
		deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
	};
}

function generateWebhookSigningSecret(): string {
	return `whsec_${crypto.randomBytes(24).toString("base64url")}`;
}

export async function createWebhookSubscriptionInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly actorUserId?: string | null | undefined;
		readonly input: CreateOutboundWebhookInput;
	},
): Promise<{
	readonly subscription: OutboundWebhookSubscriptionDto;
	readonly signingSecret: string;
}> {
	const subscriptionId = crypto.randomUUID();
	const signingSecret = generateWebhookSigningSecret();
	const encrypted = encryptSecretWithKeyRing(
		signingSecret,
		buildWebhookKeyRingAad(params.organizationId, subscriptionId),
		{ purpose: "webhook-signing" },
	);

	await upsertClinicSecret({
		organizationId: params.organizationId,
		scopeType: "org",
		scopeId: params.organizationId,
		secretKey: buildWebhookSecretKey(subscriptionId),
		providerGroup: "network",
		plaintextValue: signingSecret,
		actorUserId: params.actorUserId ?? null,
		changeSource: "api",
		reason: "Создание подписывающего секрета исходящего вебхука",
		tx,
	});

	const [inserted] = await tx
		.insert(outboundWebhookSubscriptions)
		.values({
			id: subscriptionId,
			organizationId: params.organizationId,
			name: params.input.name.trim(),
			targetUrl: params.input.targetUrl.trim(),
			signingSecretVaultKey: encrypted.payload,
			eventTypes: Array.from(new Set(params.input.eventTypes)),
			allowClinicalDiagnoses: params.input.allowClinicalDiagnoses,
			isActive: params.input.isActive,
			consecutiveFailures: 0,
			disabledReason: null,
		})
		.returning();

	if (!inserted) {
		throw new Error("Не удалось создать подписку на вебхук.");
	}

	return {
		subscription: toOutboundWebhookSubscriptionDto(inserted),
		signingSecret,
	};
}

export async function listWebhookSubscriptionsInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<OutboundWebhookSubscriptionDto[]> {
	const rows = await tx
		.select()
		.from(outboundWebhookSubscriptions)
		.where(eq(outboundWebhookSubscriptions.organizationId, organizationId))
		.orderBy(desc(outboundWebhookSubscriptions.createdAt));
	return rows.map(toOutboundWebhookSubscriptionDto);
}

export async function updateWebhookSubscriptionInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly subscriptionId: string;
		readonly actorUserId?: string | null | undefined;
		readonly input: UpdateOutboundWebhookInput;
	},
): Promise<{
	readonly subscription: OutboundWebhookSubscriptionDto;
	readonly rotatedSigningSecret?: string | undefined;
} | null> {
	const [existing] = await tx
		.select()
		.from(outboundWebhookSubscriptions)
		.where(
			and(
				eq(outboundWebhookSubscriptions.organizationId, params.organizationId),
				eq(outboundWebhookSubscriptions.id, params.subscriptionId),
			),
		)
		.limit(1);
	if (!existing) return null;

	let rotatedSigningSecret: string | undefined;
	let nextSecretEnvelope = existing.signingSecretVaultKey;
	if (params.input.rotateSecret) {
		rotatedSigningSecret = generateWebhookSigningSecret();
		const encrypted = encryptSecretWithKeyRing(
			rotatedSigningSecret,
			buildWebhookKeyRingAad(params.organizationId, params.subscriptionId),
			{ purpose: "webhook-signing" },
		);
		nextSecretEnvelope = encrypted.payload;
		await upsertClinicSecret({
			organizationId: params.organizationId,
			scopeType: "org",
			scopeId: params.organizationId,
			secretKey: buildWebhookSecretKey(params.subscriptionId),
			providerGroup: "network",
			plaintextValue: rotatedSigningSecret,
			actorUserId: params.actorUserId ?? null,
			changeSource: "api",
			reason: "Ротация подписывающего секрета исходящего вебхука",
			tx,
		});
	}

	const nextIsActive = params.input.isActive ?? existing.isActive;
	const [updated] = await tx
		.update(outboundWebhookSubscriptions)
		.set({
			name: params.input.name?.trim() ?? existing.name,
			targetUrl: params.input.targetUrl?.trim() ?? existing.targetUrl,
			eventTypes: params.input.eventTypes
				? Array.from(new Set(params.input.eventTypes))
				: existing.eventTypes,
			allowClinicalDiagnoses:
				params.input.allowClinicalDiagnoses ?? existing.allowClinicalDiagnoses,
			isActive: nextIsActive,
			consecutiveFailures:
				params.input.isActive === true ? 0 : existing.consecutiveFailures,
			disabledReason:
				params.input.isActive === true ? null : existing.disabledReason,
			signingSecretVaultKey: nextSecretEnvelope,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(outboundWebhookSubscriptions.organizationId, params.organizationId),
				eq(outboundWebhookSubscriptions.id, params.subscriptionId),
			),
		)
		.returning();

	if (!updated) return null;
	return {
		subscription: toOutboundWebhookSubscriptionDto(updated),
		...(rotatedSigningSecret !== undefined ? { rotatedSigningSecret } : {}),
	};
}

export async function deleteWebhookSubscriptionInTx(
	tx: TenantDb,
	organizationId: string,
	subscriptionId: string,
): Promise<boolean> {
	const [deleted] = await tx
		.delete(outboundWebhookSubscriptions)
		.where(
			and(
				eq(outboundWebhookSubscriptions.organizationId, organizationId),
				eq(outboundWebhookSubscriptions.id, subscriptionId),
			),
		)
		.returning({ id: outboundWebhookSubscriptions.id });
	return Boolean(deleted);
}

export async function listWebhookDeliveriesInTx(
	tx: TenantDb,
	organizationId: string,
	subscriptionId: string,
	limit = 50,
): Promise<OutboundWebhookDeliveryDto[]> {
	const safeLimit = Math.min(200, Math.max(1, limit));
	const rows = await tx
		.select()
		.from(outboundWebhookDeliveries)
		.where(
			and(
				eq(outboundWebhookDeliveries.organizationId, organizationId),
				eq(outboundWebhookDeliveries.subscriptionId, subscriptionId),
			),
		)
		.orderBy(desc(outboundWebhookDeliveries.createdAt))
		.limit(safeLimit);
	return rows.map(toOutboundWebhookDeliveryDto);
}

function sanitizePayloadForSubscription(
	payload: Readonly<Record<string, unknown>>,
	allowClinicalDiagnoses: boolean,
): Record<string, unknown> {
	const shallowCopy: Record<string, unknown> = { ...payload };
	if (allowClinicalDiagnoses) {
		return shallowCopy;
	}
	return stripDiagnosisPayload(shallowCopy, { strict: true });
}

export async function enqueueOutboundWebhookEventInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly eventType: OutboundWebhookEventType;
		readonly eventId?: string | undefined;
		readonly subscriptionId?: string | undefined;
		readonly payload: Readonly<Record<string, unknown>>;
		readonly enqueueTask?: boolean | undefined;
	},
): Promise<OutboundWebhookDeliveryDto[]> {
	const subscriptions = await tx
		.select()
		.from(outboundWebhookSubscriptions)
		.where(
			and(
				eq(outboundWebhookSubscriptions.organizationId, params.organizationId),
				eq(outboundWebhookSubscriptions.isActive, true),
				params.subscriptionId
					? eq(outboundWebhookSubscriptions.id, params.subscriptionId)
					: sql`${params.eventType} = ANY(${outboundWebhookSubscriptions.eventTypes})`,
			),
		);

	if (subscriptions.length === 0) {
		return [];
	}

	const eventId = params.eventId ?? crypto.randomUUID();
	const insertedRows: OutboundWebhookDeliveryRow[] = [];

	for (const subscription of subscriptions) {
		const safePayload = sanitizePayloadForSubscription(
			params.payload,
			subscription.allowClinicalDiagnoses,
		);
		const [inserted] = await tx
			.insert(outboundWebhookDeliveries)
			.values({
				organizationId: params.organizationId,
				subscriptionId: subscription.id,
				eventId,
				eventType: params.eventType,
				payloadJson: safePayload,
				status: "pending",
				attemptCount: 0,
			})
			.returning();
		if (inserted) {
			insertedRows.push(inserted);
		}
	}

	if (params.enqueueTask !== false && insertedRows.length > 0) {
		onTenantTxCommit(() => {
			for (const delivery of insertedRows) {
				void TaskQueueService.enqueue({
					organizationId: params.organizationId,
					queueName: "communications",
					taskName: OPEN_PLATFORM_WEBHOOK_TASK_NAME,
					payload: { deliveryId: delivery.id },
					maxRetries: 1,
					idempotencyKey: `wh_deliver:${delivery.id}:0`,
				}).catch((err: unknown) => {
					logger.warn(
						{
							err: safeLogError(err),
							organizationId: params.organizationId,
							deliveryId: delivery.id,
						},
						"Не удалось поставить задачу доставки вебхука в очередь",
					);
				});
			}
		});
	}

	return insertedRows.map(toOutboundWebhookDeliveryDto);
}

async function resolveSubscriptionSigningSecret(
	organizationId: string,
	subscription: OutboundWebhookSubscriptionRow,
	tx: TenantDb,
): Promise<string> {
	const vaultEntry = await resolveOperationalVaultSecret(
		organizationId,
		buildWebhookSecretKey(subscription.id),
		{ tx },
	);
	if (vaultEntry?.plaintext) {
		return vaultEntry.plaintext;
	}
	return decryptSecretWithKeyRing(
		subscription.signingSecretVaultKey,
		buildWebhookKeyRingAad(organizationId, subscription.id),
		{ purpose: "webhook-signing" },
	);
}

export interface DeliverWebhookResult {
	readonly deliveryId: string;
	readonly status: OutboundWebhookDeliveryStatus;
	readonly httpStatus: number | null;
	readonly errorMessage: string | null;
	readonly signatureHeader: string | null;
	readonly deliveredPayload: Record<string, unknown> | null;
}

export async function deliverWebhookDelivery(params: {
	readonly organizationId: string;
	readonly deliveryId: string;
	readonly allowHttp?: boolean | undefined;
	readonly resolveDns?: DnsLookupFn | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly enqueueNextRetry?: boolean | undefined;
	readonly now?: (() => Date) | undefined;
}): Promise<DeliverWebhookResult> {
	const nowFn = params.now ?? (() => new Date());

	const loaded = await withTenantReadCtx(params.organizationId, async (tx) => {
		const [delivery] = await tx
			.select()
			.from(outboundWebhookDeliveries)
			.where(
				and(
					eq(outboundWebhookDeliveries.organizationId, params.organizationId),
					eq(outboundWebhookDeliveries.id, params.deliveryId),
				),
			)
			.limit(1);
		if (!delivery) {
			return null;
		}
		const [subscription] = await tx
			.select()
			.from(outboundWebhookSubscriptions)
			.where(
				and(
					eq(outboundWebhookSubscriptions.organizationId, params.organizationId),
					eq(outboundWebhookSubscriptions.id, delivery.subscriptionId),
				),
			)
			.limit(1);
		if (!subscription) {
			return null;
		}
		const signingSecret = await resolveSubscriptionSigningSecret(
			params.organizationId,
			subscription,
			tx,
		);
		return { delivery, subscription, signingSecret };
	});

	if (!loaded) {
		throw new Error("Запись доставки вебхука не найдена.");
	}

	const { delivery, subscription, signingSecret } = loaded;
	if (delivery.status === "delivered" || delivery.status === "dead_letter") {
		return {
			deliveryId: delivery.id,
			status: delivery.status,
			httpStatus: delivery.lastHttpStatus ?? null,
			errorMessage: delivery.lastError ?? null,
			signatureHeader: null,
			deliveredPayload: null,
		};
	}

	let safeUrl: URL;
	try {
		const ssrfResult = await assertSafeOutboundWebhookUrl(subscription.targetUrl, {
			requireHttps: params.allowHttp === true ? false : true,
			resolveDns: params.resolveDns,
		});
		safeUrl = ssrfResult.url;
	} catch (err: unknown) {
		const reason =
			err instanceof WebhookSsrfError
				? err.message
				: "Адрес вебхука заблокирован проверкой сетевой безопасности.";
		await withTenantWriteCtx(params.organizationId, async (tx) => {
			await tx
				.update(outboundWebhookDeliveries)
				.set({
					status: "dead_letter",
					attemptCount: delivery.attemptCount + 1,
					lastHttpStatus: null,
					lastError: reason,
					nextRetryAt: null,
				})
				.where(
					and(
						eq(outboundWebhookDeliveries.organizationId, params.organizationId),
						eq(outboundWebhookDeliveries.id, delivery.id),
					),
				);
		});
		return {
			deliveryId: delivery.id,
			status: "dead_letter",
			httpStatus: null,
			errorMessage: reason,
			signatureHeader: null,
			deliveredPayload: null,
		};
	}

	const sanitizedData = sanitizePayloadForSubscription(
		delivery.payloadJson,
		subscription.allowClinicalDiagnoses,
	);
	const envelope = {
		eventId: delivery.eventId,
		eventType: delivery.eventType,
		occurredAt: delivery.createdAt.toISOString(),
		data: sanitizedData,
	};
	const bodyJson = JSON.stringify(envelope);
	const signatureHeader = computeWebhookHmacSignature(signingSecret, bodyJson);

	const circuitKey = `${WEBHOOK_CIRCUIT_PREFIX}${safeUrl.hostname}`;
	const requestInit: RequestInit = {
		method: "POST",
		redirect: "manual",
		headers: {
			"content-type": "application/json; charset=utf-8",
			"x-dente-signature": signatureHeader,
			"x-dente-event": delivery.eventType,
			"x-dente-delivery": delivery.id,
		},
		body: bodyJson,
	};

	let httpStatus: number | null = null;
	let errorMessage: string | null = null;
	let succeeded = false;

	try {
		const fetchFn = params.fetchImpl;
		const response = fetchFn
			? await outboundCircuitBreakerRegistry.execute(
					circuitKey,
					(signal) => fetchFn(safeUrl, { ...requestInit, signal }),
					{ requestTimeoutMs: 10_000 },
			  )
			: await outboundCircuitBreakerRegistry.fetchWithCircuit(
					circuitKey,
					safeUrl,
					requestInit,
					{ requestTimeoutMs: 10_000, tripOn429: true },
			  );
		httpStatus = response.status;
		if (response.status >= 200 && response.status < 300) {
			succeeded = true;
		} else if (response.status >= 300 && response.status < 400) {
			errorMessage = `Редирект HTTP ${response.status} запрещён для доставки вебхука.`;
		} else {
			errorMessage = `Сервер получателя вернул HTTP ${response.status}.`;
		}
	} catch (err: unknown) {
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				deliveryId: delivery.id,
				targetHost: safeUrl.hostname,
			},
			"Outbound webhook HTTP delivery threw network error",
		);
		errorMessage =
			err instanceof Error ? err.message : "Сетевая ошибка при отправке вебхука.";
	}

	const attemptTime = nowFn();
	const nextAttempt = delivery.attemptCount + 1;

	if (succeeded) {
		await withTenantWriteCtx(params.organizationId, async (tx) => {
			await tx
				.update(outboundWebhookDeliveries)
				.set({
					status: "delivered",
					attemptCount: nextAttempt,
					lastHttpStatus: httpStatus,
					lastError: null,
					deliveredAt: attemptTime,
					nextRetryAt: null,
				})
				.where(
					and(
						eq(outboundWebhookDeliveries.organizationId, params.organizationId),
						eq(outboundWebhookDeliveries.id, delivery.id),
					),
				);
			await tx
				.update(outboundWebhookSubscriptions)
				.set({
					consecutiveFailures: 0,
					updatedAt: attemptTime,
				})
				.where(
					and(
						eq(outboundWebhookSubscriptions.organizationId, params.organizationId),
						eq(outboundWebhookSubscriptions.id, subscription.id),
					),
				);
		});

		return {
			deliveryId: delivery.id,
			status: "delivered",
			httpStatus,
			errorMessage: null,
			signatureHeader,
			deliveredPayload: sanitizedData,
		};
	}

	const retryDelay = OUTBOUND_WEBHOOK_RETRY_DELAYS_MS[nextAttempt - 1];
	const nextStatus: OutboundWebhookDeliveryStatus =
		retryDelay !== undefined ? "retrying" : "dead_letter";
	const nextRetryAt =
		retryDelay !== undefined ? new Date(attemptTime.getTime() + retryDelay) : null;

	await withTenantWriteCtx(params.organizationId, async (tx) => {
		await tx
			.update(outboundWebhookDeliveries)
			.set({
				status: nextStatus,
				attemptCount: nextAttempt,
				lastHttpStatus: httpStatus,
				lastError: errorMessage,
				nextRetryAt,
			})
			.where(
				and(
					eq(outboundWebhookDeliveries.organizationId, params.organizationId),
					eq(outboundWebhookDeliveries.id, delivery.id),
				),
			);

		await tx
			.update(outboundWebhookSubscriptions)
			.set({
				consecutiveFailures: sql`${outboundWebhookSubscriptions.consecutiveFailures} + 1`,
				isActive: sql`CASE WHEN ${outboundWebhookSubscriptions.consecutiveFailures} + 1 >= ${MAX_CONSECUTIVE_FAILURES_AUTO_DISABLE} THEN false ELSE ${outboundWebhookSubscriptions.isActive} END`,
				disabledReason: sql`CASE WHEN ${outboundWebhookSubscriptions.consecutiveFailures} + 1 >= ${MAX_CONSECUTIVE_FAILURES_AUTO_DISABLE} THEN ${"Автоматически отключена после серии неудачных доставок."} ELSE ${outboundWebhookSubscriptions.disabledReason} END`,
				updatedAt: attemptTime,
			})
			.where(
				and(
					eq(outboundWebhookSubscriptions.organizationId, params.organizationId),
					eq(outboundWebhookSubscriptions.id, subscription.id),
				),
			);

		if (
			nextStatus === "retrying" &&
			nextRetryAt !== null &&
			params.enqueueNextRetry !== false
		) {
			onTenantTxCommit(() => {
				void TaskQueueService.enqueue({
					organizationId: params.organizationId,
					queueName: "communications",
					taskName: OPEN_PLATFORM_WEBHOOK_TASK_NAME,
					payload: { deliveryId: delivery.id },
					scheduledFor: nextRetryAt,
					maxRetries: 1,
					idempotencyKey: `wh_deliver:${delivery.id}:${nextAttempt}`,
				}).catch((err: unknown) => {
					logger.warn(
						{
							err: safeLogError(err),
							organizationId: params.organizationId,
							deliveryId: delivery.id,
						},
						"Не удалось запланировать повторную доставку вебхука",
					);
				});
			});
		}
	});

	return {
		deliveryId: delivery.id,
		status: nextStatus,
		httpStatus,
		errorMessage,
		signatureHeader,
		deliveredPayload: sanitizedData,
	};
}

export function registerOpenPlatformTaskHandlers(): void {
	if (webhookHandlersRegistered) return;
	webhookHandlersRegistered = true;

	TaskQueueService.registerHandler(
		OPEN_PLATFORM_WEBHOOK_TASK_NAME,
		async ({ job }) => {
			const organizationId = job.organizationId;
			const rawDeliveryId = job.payload.deliveryId;
			if (!organizationId || typeof rawDeliveryId !== "string") {
				logger.warn(
					{ jobId: job.id },
					"Пропущена задача вебхука с некорректным составом",
				);
				return { skipped: true };
			}
			return deliverWebhookDelivery({
				organizationId,
				deliveryId: rawDeliveryId,
			});
		},
	);
}
