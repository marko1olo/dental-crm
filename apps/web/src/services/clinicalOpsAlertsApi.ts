/**
 * clinicalOpsAlertsApi.ts — Типизированный HTTP-клиент оперативных задач смены
 * (`GET /api/clinical/ops-alerts` и `POST /api/clinical/ops-alerts/:id/acknowledge`).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - На мутациях обязателен RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, мягкий парсинг `.passthrough()` (прямая совместимость во времени).
 * - Ноль тихих `catch` и слепых `as T`.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	parseJsonEnvelope,
	readApiErrorMessage,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";

function apiPath(path: string): string {
	return typeof window !== "undefined" ? resolveApiUrl(path) : path;
}

export interface ClinicalOpsAlertsRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly headers?: Readonly<Record<string, string>> | undefined;
}

export const clinicalOpsAlertItemSchema = z
	.object({
		id: z.string().min(1),
		alertDomain: z.string(),
		severity: z.enum(["critical", "warning", "info"]),
		status: z.enum(["active", "acknowledged", "resolved", "dismissed"]),
		title: z.string(),
		message: z.string(),
		patientId: z.string().nullable().optional(),
		appointmentId: z.string().nullable().optional(),
		visitId: z.string().nullable().optional(),
		taskCode: z.string().nullable().optional(),
		actionKind: z.string().nullable().optional(),
		actionLabel: z.string().nullable().optional(),
		studyId: z.string().nullable().optional(),
		labOrderId: z.string().nullable().optional(),
		escalationLevel: z.string().nullable().optional(),
		dueDate: z.string().nullable().optional(),
		ageHours: z.number().finite().nullable().optional(),
		hasTreatmentItems: z.boolean().nullable().optional(),
		canCloseShiftWithoutBlocking: z.boolean().optional(),
		expiresAt: z.string().nullable().optional(),
		acknowledgedAt: z.string().nullable().optional(),
		createdAt: z.string(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

const clinicalOpsAlertsListResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		items: z.array(clinicalOpsAlertItemSchema).default([]),
		activeCount: z.number().int().nonnegative().default(0),
		totalActiveCount: z.number().int().nonnegative().optional(),
		clinicMode: z.string().nullable().optional(),
	})
	.passthrough();

const acknowledgeClinicalOpsAlertResponseSchema = z
	.object({
		success: z.boolean().optional(),
		id: z.string().min(1),
		status: z.string(),
		acknowledgedAt: z.string().nullable().optional(),
	})
	.passthrough();

export interface ClinicalOpsAlertDto {
	readonly id: string;
	readonly alertDomain: string;
	readonly severity: "critical" | "warning" | "info";
	readonly status: "active" | "acknowledged" | "resolved" | "dismissed";
	readonly title: string;
	readonly message: string;
	readonly patientId: string | null;
	readonly appointmentId: string | null;
	readonly visitId: string | null;
	readonly taskCode: string | null;
	readonly actionKind: string | null;
	readonly actionLabel: string | null;
	readonly studyId: string | null;
	readonly labOrderId: string | null;
	readonly escalationLevel: string | null;
	readonly dueDate: string | null;
	readonly ageHours: number | null;
	readonly hasTreatmentItems: boolean | null;
	readonly canCloseShiftWithoutBlocking: boolean;
	readonly expiresAt: string | null;
	readonly acknowledgedAt: string | null;
	readonly createdAt: string;
}

export interface ClinicalOpsAlertsResult {
	readonly items: readonly ClinicalOpsAlertDto[];
	readonly activeCount: number;
	readonly totalActiveCount: number;
	readonly clinicMode: string | null;
}

export async function fetchClinicalOpsAlertsApi(
	params?: {
		readonly status?: "active" | "acknowledged" | "all" | undefined;
		readonly limit?: number | undefined;
		readonly excludePatientReplies?: boolean | undefined;
	},
	options?: ClinicalOpsAlertsRequestOptions,
): Promise<ClinicalOpsAlertsResult> {
	const search = new URLSearchParams();
	if (params?.status) search.set("status", params.status);
	if (params?.limit !== undefined) search.set("limit", String(params.limit));
	if (params?.excludePatientReplies) search.set("excludePatientReplies", "true");
	const suffix = search.toString();

	const res = await fetch(
		apiPath(`/api/clinical/ops-alerts${suffix ? `?${suffix}` : ""}`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({
				Accept: "application/json",
				...stripForbiddenAdminSecret(options?.headers),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось загрузить задачи смены",
		);
		throw new HttpResponseError(msg, res.status);
	}

	const parsed = await parseJsonEnvelope(
		res,
		clinicalOpsAlertsListResponseSchema,
		"Сервер вернул некорректный список задач смены",
	);

	return {
		items: parsed.items.map((item) => ({
			id: item.id,
			alertDomain: item.alertDomain,
			severity: item.severity,
			status: item.status,
			title: item.title,
			message: item.message,
			patientId: item.patientId ?? null,
			appointmentId: item.appointmentId ?? null,
			visitId: item.visitId ?? null,
			taskCode: item.taskCode ?? null,
			actionKind: item.actionKind ?? null,
			actionLabel: item.actionLabel ?? null,
			studyId: item.studyId ?? null,
			labOrderId: item.labOrderId ?? null,
			escalationLevel: item.escalationLevel ?? null,
			dueDate: item.dueDate ?? null,
			ageHours: item.ageHours ?? null,
			hasTreatmentItems: item.hasTreatmentItems ?? null,
			canCloseShiftWithoutBlocking: item.canCloseShiftWithoutBlocking ?? true,
			expiresAt: item.expiresAt ?? null,
			acknowledgedAt: item.acknowledgedAt ?? null,
			createdAt: item.createdAt,
		})),
		activeCount: parsed.activeCount,
		totalActiveCount: parsed.totalActiveCount ?? parsed.activeCount,
		clinicMode: parsed.clinicMode ?? null,
	};
}

export async function acknowledgeClinicalOpsAlertApi(
	alertId: string,
	options?: ClinicalOpsAlertsRequestOptions,
): Promise<{
	readonly id: string;
	readonly status: string;
	readonly acknowledgedAt: string | null;
}> {
	const trimmedId = alertId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Не указана задача для закрытия.", 400);
	}

	const res = await fetch(
		apiPath(`/api/clinical/ops-alerts/${encodeURIComponent(trimmedId)}/acknowledge`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
				...stripForbiddenAdminSecret(options?.headers),
			}),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось закрыть задачу смены",
		);
		throw new HttpResponseError(msg, res.status);
	}

	const parsed = await parseJsonEnvelope(
		res,
		acknowledgeClinicalOpsAlertResponseSchema,
		"Сервер вернул некорректный ответ при закрытии задачи",
	);

	return {
		id: parsed.id,
		status: parsed.status,
		acknowledgedAt: parsed.acknowledgedAt ?? null,
	};
}
