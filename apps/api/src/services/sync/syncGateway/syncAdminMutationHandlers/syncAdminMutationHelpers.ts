import crypto from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import type { SyncProcessOptions } from "../types.js";

/**
 * Общие хелперы административных обработчиков офлайн-синка (S16-F2).
 * Логика перенесена 1:1 из монолита syncAdministrativeHandlers.ts.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(val: unknown): val is string {
	return typeof val === "string" && UUID_REGEX.test(val);
}

export function isFastifyBaseLogger(logger: SyncProcessOptions["logger"]): logger is FastifyBaseLogger {
	return Boolean(logger && typeof logger === "object" && "child" in logger && typeof logger.child === "function");
}

export function normalizeSyncCashboxMethod(rawMethod: unknown):
	| "card"
	| "cash"
	| "sbp"
	| "family_wallet"
	| "deposit"
	| "loyalty"
	| "split"
	| "warranty"
	| "online"
	| "insurance"
	| "certificate" {
	const raw = typeof rawMethod === "string" ? rawMethod.trim().toLowerCase() : "card";
	if (
		raw === "card" ||
		raw === "cash" ||
		raw === "sbp" ||
		raw === "family_wallet" ||
		raw === "deposit" ||
		raw === "loyalty" ||
		raw === "split" ||
		raw === "warranty" ||
		raw === "online" ||
		raw === "insurance" ||
		raw === "certificate"
	) {
		return raw;
	}
	if (raw === "bank_transfer") return "online";
	return "card";
}

export async function insertClinicalTaskCompat(
	tx: TenantDb,
	input: {
		organizationId: string;
		patientId: string;
		assignedDoctorId?: string | null | undefined;
		taskType: string;
		status: "pending" | "in_progress" | "completed" | "cancelled";
		title: string;
		description: string;
	},
): Promise<string> {
	const taskId = crypto.randomUUID();
	const doctorId =
		input.assignedDoctorId && isValidUuid(input.assignedDoctorId)
			? input.assignedDoctorId
			: null;
	await tx.execute(sql`
		INSERT INTO "clinical_tasks" (
			"id",
			"organization_id",
			"patient_id",
			"treatment_plan_id",
			"assigned_doctor_id",
			"task_type",
			"status",
			"title",
			"description",
			"due_at"
		) VALUES (
			${taskId}::uuid,
			${input.organizationId}::uuid,
			${input.patientId}::uuid,
			NULL,
			${doctorId}::uuid,
			${input.taskType},
			${input.status}::clinical_task_status,
			${input.title},
			${input.description},
			NULL
		)
	`);
	return taskId;
}

export function buildCashboxPayloadFromSync(
	payload: Record<string, unknown>,
	patientId: string,
	amountKopecks: bigint,
	method: ReturnType<typeof normalizeSyncCashboxMethod>,
	clientMutationId: string,
): Record<string, unknown> {
	const out: Record<string, unknown> = {
		patientId,
		amountKopecks: Number(amountKopecks),
		method,
		clientMutationId,
		idempotencyKey: clientMutationId,
	};
	const optionalUuidKeys = [
		"visitId",
		"invoiceId",
		"serviceId",
		"catalogItemId",
		"documentId",
		"familyGroupId",
		"cashierUserId",
		"operatorId",
		"dmsGuaranteeLetterId",
	] as const;
	for (const key of optionalUuidKeys) {
		if (isValidUuid(payload[key])) {
			out[key] = payload[key];
		}
	}
	const optionalPassKeys = [
		"payerFullName",
		"note",
		"paidAt",
		"taxCategory",
		"taxDeductionCode",
		"cashierFullName",
		"isElectronicReceiptOnly",
		"customerContact",
		"isAdvanceDeposit",
		"advanceDepositTarget",
		"clientType",
		"buyerInn",
		"fiscalReceiptNumber",
		"fiscalReceiptIssuedAt",
		"splitCashKopecks",
		"splitElectronicKopecks",
		"depositUsedKopecks",
		"giftCertificateNumber",
	] as const;
	for (const key of optionalPassKeys) {
		if (payload[key] !== undefined && payload[key] !== null) {
			out[key] = payload[key];
		}
	}
	return out;
}
