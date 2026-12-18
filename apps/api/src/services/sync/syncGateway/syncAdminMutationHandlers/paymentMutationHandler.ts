import crypto from "node:crypto";
import {
	type SyncMutationEnvelope,
	assertIntegerKopecks,
	parseKopecks,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import { payments } from "../../../../db/schema.js";
import { processCashboxPayment } from "../../../../routes/cashbox/cashboxPaymentProcessor.js";
import {
	type EntityMutationHandlerResult,
	type SyncProcessOptions,
	ensureEntityRecord,
} from "../types.js";
import {
	buildCashboxPayloadFromSync,
	insertClinicalTaskCompat,
	isFastifyBaseLogger,
	isValidUuid,
	normalizeSyncCashboxMethod,
} from "./syncAdminMutationHelpers.js";

/**
 * S16-F2: финансовый обработчик офлайн-платежей (SYNC-1), перенесён 1:1 из
 * монолита syncAdministrativeHandlers.ts.
 *
 * Маршрутизирует платежи через канонический `processCashboxPayment`, поэтому
 * фискальная очередь 54-ФЗ, кассовые смены/леджер, закрытие счётов и списание
 * BOM выполняются атомарно. Офлайн-возвраты и непокрытые списания депозита/
 * семейного кошелька чисто откладываются в статус "planned" с задачей
 * высокой важности, минуя балансы и чеки.
 */
export async function handlePaymentMutation(
	tx: TenantDb,
	organizationId: string,
	mutation: SyncMutationEnvelope,
	logger?: SyncProcessOptions["logger"],
): Promise<EntityMutationHandlerResult> {
	const payload = mutation.payload;
	const clientMutationId = mutation.idempotencyKey;

	const [existingPayment] = await tx
		.select()
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.clientMutationId, clientMutationId),
			),
		)
		.limit(1);

	if (existingPayment) {
		return {
			status: "duplicate",
			entity: ensureEntityRecord(existingPayment),
		};
	}

	let amountKopecks: bigint | null = null;
	if (payload.amountKopecks !== undefined && payload.amountKopecks !== null) {
		const rawStr = String(payload.amountKopecks).trim();
		if (/^-?\d+$/.test(rawStr)) {
			const rawKopecks = BigInt(rawStr);
			assertIntegerKopecks(rawKopecks);
			amountKopecks = rawKopecks;
		}
	}

	if (amountKopecks === null) {
		const fallbackRub =
			typeof payload.amountRub === "number" || typeof payload.amountRub === "string"
				? payload.amountRub
				: 0;
		amountKopecks = BigInt(parseKopecks(fallbackRub));
	}

	if (!isValidUuid(payload.patientId)) {
		throw new Error(
			`Invalid or missing patientId UUID for payment mutation: ${String(payload.patientId)}`,
		);
	}
	const patientId = String(payload.patientId);
	const normalizedMethod = normalizeSyncCashboxMethod(payload.method);
	const isOfflineRefund =
		payload.isRefund === true ||
		payload.action === "refund" ||
		payload.status === "refunded" ||
		amountKopecks < 0n;

	const deferOfflinePayment = async (
		reasonCode: string,
		reasonText: string,
		methodForRecord: "card" | "cash" | "bank_transfer" | "online" | "insurance" | "family_wallet" | "split" | "certificate" | "other",
	): Promise<EntityMutationHandlerResult> => {
		const paymentId = isValidUuid(mutation.entityId)
			? mutation.entityId
			: crypto.randomUUID();
		const absAmount = amountKopecks < 0n ? -amountKopecks : amountKopecks;
		const [deferredPayment] = await tx
			.insert(payments)
			.values({
				id: paymentId,
				organizationId,
				patientId,
				visitId: isValidUuid(payload.visitId) ? String(payload.visitId) : null,
				invoiceId: isValidUuid(payload.invoiceId) ? String(payload.invoiceId) : null,
				documentId: isValidUuid(payload.documentId) ? String(payload.documentId) : null,
				clientMutationId,
				amountKopecks: absAmount,
				method: methodForRecord,
				status: "planned",
				payerFullName: payload.payerFullName ? String(payload.payerFullName) : null,
				note: `[OFFLINE_DEFERRED:${reasonCode}] ${reasonText}`,
			})
			.returning();

		const reviewTaskId = await insertClinicalTaskCompat(tx, {
			organizationId,
			patientId,
			taskType: "cashbox_offline_review",
			status: "pending",
			title: "Требуется проверка отложенного офлайн-платежа/возврата",
			description: reasonText,
		});

		const entityOut = {
			...ensureEntityRecord(deferredPayment),
			deferred: true,
			deferredReason: reasonCode,
			reviewTaskId,
		};
		return {
			status: "conflict_resolved",
			conflicts: [
				{
					field: "status",
					clientValue: payload.status ?? "paid",
					serverValue: "planned",
					resolvedValue: "planned",
					strategy: "status_priority",
					winner: "server",
					reason: reasonText,
				},
			],
			entity: entityOut,
		};
	};

	if (isOfflineRefund) {
		return deferOfflinePayment(
			"offline_refund_requires_cashier",
			"Офлайн-возврат переведён в безопасный отложенный статус 'planned' до сверки в кассе.",
			normalizedMethod === "family_wallet" ? "family_wallet" : "card",
		);
	}

	const cashboxPayload = buildCashboxPayloadFromSync(
		payload,
		patientId,
		amountKopecks,
		normalizedMethod,
		clientMutationId,
	);
	const fastifyLogger = isFastifyBaseLogger(logger) ? logger : undefined;
	const outcome = await processCashboxPayment(
		organizationId,
		cashboxPayload,
		clientMutationId,
		fastifyLogger,
		tx,
	);

	if (outcome.statusCode === 200) {
		const data = outcome.body.data;
		const isReplay = data.idempotentReplay === true;
		const resolvedPayment = data.payment ?? data;
		return {
			status: isReplay ? "duplicate" : "applied",
			entity: ensureEntityRecord(resolvedPayment),
		};
	}

	if (
		(normalizedMethod === "deposit" || normalizedMethod === "family_wallet") &&
		(outcome.statusCode === 400 || outcome.statusCode === 402 || outcome.statusCode === 404)
	) {
		return deferOfflinePayment(
			outcome.body.error,
			`Офлайн-списание аванса/семейного кошелька отложено: ${outcome.body.message}`,
			normalizedMethod === "family_wallet" ? "family_wallet" : "other",
		);
	}

	throw new Error(`Cashbox sync rejection (${outcome.statusCode}): ${outcome.body.message}`);
}
