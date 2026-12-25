import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { logger } from "../utils/logger";
import { isPlainRecord } from "./apiResponseHandler";

export interface PatientArchivePreconditionBlockers {
	readonly activeUpcomingAppointmentsCount: number;
	readonly nextAppointmentAt: string | null;
	readonly accountBalanceKopecks: number;
	readonly unpaidDebtKopecks: number;
	readonly depositKopecks: number;
	readonly familyWalletKopecks: number;
	readonly openInstallmentsCount?: number | undefined;
	readonly openInstallmentsRemainingKopecks?: number | undefined;
	readonly hasBlockers: boolean;
}

export type ArchivePatientApiResult =
	| {
			readonly ok: true;
			readonly status: number;
			readonly isBookingBlocked: boolean;
			readonly legalBasis: string;
			readonly reasonName: string;
	  }
	| {
			readonly ok: false;
			readonly status: 409;
			readonly kind: "precondition_blocked";
			readonly message: string;
			readonly blockers: PatientArchivePreconditionBlockers;
			readonly canForceArchive: boolean;
	  }
	| {
			readonly ok: false;
			readonly status: number;
			readonly kind: "error";
			readonly message: string;
	  };

const archiveBlockersSchema: z.ZodType<PatientArchivePreconditionBlockers, z.ZodTypeDef, unknown> =
	z.object({
		activeUpcomingAppointmentsCount: z.number().int().nonnegative(),
		nextAppointmentAt: z.string().nullable(),
		accountBalanceKopecks: z.number().int(),
		unpaidDebtKopecks: z.number().int().nonnegative(),
		depositKopecks: z.number().int().nonnegative(),
		familyWalletKopecks: z.number().int().nonnegative(),
		openInstallmentsCount: z.number().int().nonnegative().optional(),
		openInstallmentsRemainingKopecks: z.number().int().nonnegative().optional(),
		hasBlockers: z.boolean(),
	});

const archivePreconditionBlockedSchema = z.object({
	error: z.literal("PatientArchivePreconditionBlocked"),
	message: z.string().min(1),
	blockers: archiveBlockersSchema,
	canForceArchive: z.boolean().optional(),
});

const archiveSuccessSchema = z.object({
	success: z.literal(true),
	isBookingBlocked: z.boolean().optional(),
	legalBasis: z.string().optional(),
	reasonName: z.string().optional(),
});

export interface ArchivePatientPayload {
	readonly archiveReason?: string | undefined;
	readonly reasonCode?: string | undefined;
	readonly isBlacklisted?: boolean | undefined;
	readonly blacklistReason?: string | undefined;
	readonly notes?: string | undefined;
	readonly forceArchive?: boolean | undefined;
}

/**
 * Отправка карты пациента в архив (`POST /api/patients/:patientId/archive`)
 * с разбором 409-блокировки при наличии будущих записей, долга или депозита.
 */
export async function archivePatientWithPreconditionsApi(
	patientId: string,
	payload: ArchivePatientPayload,
	headers: Record<string, string>,
	idempotencyKey?: string | undefined,
): Promise<ArchivePatientApiResult> {
	const key = idempotencyKey ?? generateUuidV7();
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/archive`, {
		method: "POST",
		headers: {
			...headers,
			"content-type": "application/json",
			"Idempotency-Key": key,
			"X-Idempotency-Key": key,
		},
		body: JSON.stringify(payload),
	});

	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (parseErr: unknown) {
		logger.warn(`[patientArchiveApi] Failed to parse archive response (${res.status}):`, parseErr);
	}

	if (res.status === 409) {
		const blockedParsed = archivePreconditionBlockedSchema.safeParse(raw);
		if (blockedParsed.success) {
			return {
				ok: false,
				status: 409,
				kind: "precondition_blocked",
				message: blockedParsed.data.message,
				blockers: blockedParsed.data.blockers,
				canForceArchive: blockedParsed.data.canForceArchive ?? true,
			};
		}
	}

	if (!res.ok) {
		const message =
			isPlainRecord(raw) && typeof raw.message === "string" && raw.message.trim().length > 0
				? raw.message
				: "Не удалось отправить карту в архив. Повторите попытку.";
		return {
			ok: false,
			status: res.status,
			kind: "error",
			message,
		};
	}

	const okParsed = archiveSuccessSchema.safeParse(raw);
	if (!okParsed.success) {
		return {
			ok: false,
			status: res.status,
			kind: "error",
			message: "Сервер вернул неожиданный ответ при архивации. Обновите карточку пациента.",
		};
	}

	return {
		ok: true,
		status: res.status,
		isBookingBlocked: okParsed.data.isBookingBlocked ?? true,
		legalBasis: okParsed.data.legalBasis ?? "",
		reasonName: okParsed.data.reasonName ?? payload.archiveReason ?? "Архив",
	};
}
