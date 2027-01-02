/**
 * clinicalOpsAlertsHandlers.ts — HTTP API для чтения и закрытия оперативных задач смены
 * (`proactive_clinical_alerts`: снимки без привязки, незаполненные дневники, неоплаченные
 * завершённые приёмы, контроль ЗТЛ, сверка склада и др.).
 *
 * Инварианты:
 * - Единая SSOT-политика видимости `resolveAlertVisibilityPolicy` (100% паритет с ИИ-ассистентом).
 * - `clinicMode` читается строго из PG18 `organizations`, никогда из заголовков клиента.
 * - Фильтрация по `expiresAt`, `allowedDomains` и `targetRoles` выполняется в SQL ДО `LIMIT`.
 * - Персональная аутентификация (`requireStaffToken: true`), `FORCE RLS`, обязательный UUIDv7 `Idempotency-Key`.
 */

import { sanitizeClinicalAiOutput } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	organizations,
	proactiveClinicalAlerts,
	type ProactiveClinicalAlertRow,
} from "../../db/schema.js";
import {
	acknowledgeProactiveClinicalAlertInTx,
	countProactiveClinicalAlertsInTx,
	isAlertRowVisibleToPolicy,
	listProactiveClinicalAlertsInTx,
	PATIENT_REPLY_ALERT_DOMAINS,
	resolveAlertVisibilityPolicy,
} from "../../services/daemons/proactiveAlertsRepository.js";
import { UUID_PATTERN } from "./types.js";

const OPS_ALERTS_AUTH = {
	requireStaffToken: true,
} as const;

const OPS_ALERTS_PERMISSION = {
	anyOf: [
		"clinical.read",
		"finance.read",
		"analytics.read",
		"communications.read",
		"settings.read",
		"system.it_admin",
	],
} as const;

class OpsAlertRouteError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "OpsAlertRouteError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

const opsAlertIdParamSchema = z
	.object({
		id: z.string().regex(UUID_PATTERN, "Идентификатор задачи должен быть корректным UUID."),
	})
	.strict();

const opsAlertsQuerySchema = z
	.object({
		status: z.enum(["active", "acknowledged", "all"]).default("active"),
		limit: z.coerce.number().int().min(1).max(100).default(50),
		excludePatientReplies: z.enum(["true", "false"]).optional(),
	})
	.strict();

const acknowledgeOpsAlertBodySchema = z.object({}).strict().optional();

function readStringPayloadField(
	payload: Record<string, unknown>,
	key: string,
): string | null {
	const raw = payload[key];
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function readBooleanPayloadField(
	payload: Record<string, unknown>,
	key: string,
): boolean | null {
	const raw = payload[key];
	return typeof raw === "boolean" ? raw : null;
}

function readFiniteNumberPayloadField(
	payload: Record<string, unknown>,
	key: string,
): number | null {
	const raw = payload[key];
	return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

const LEGACY_OPS_ALERT_TERM_MAP: ReadonlyMap<string, string> = new Map([
	["unmatched_imaging", "непривязанный снимок"],
	["emr_savior", "незаполненный дневник"],
	["ztl_lookahead", "работа лаборатории"],
	["sanpin_inventory", "сверка склада"],
	["duplicate_payment_conflict", "повторная оплата"],
	["weekly_retention", "незавершённые планы"],
	["acknowledge", "закрыта"],
	["acknowledged", "закрыта"],
]);

const LEGACY_OPS_ALERT_TERM_RE =
	/(?<![A-Za-zА-Яа-яЁё0-9_])(unmatched_imaging|emr_savior|ztl_lookahead|sanpin_inventory|duplicate_payment_conflict|weekly_retention|acknowledged?)(?![A-Za-zА-Яа-яЁё0-9_])/gi;

function sanitizeLegacyOpsAlertText(
	raw: string,
	taskCode?: string | null | undefined,
): string {
	return sanitizeClinicalAiOutput(raw)
		.replace(LEGACY_OPS_ALERT_TERM_RE, (match) => {
			const lower = match.toLowerCase();
			if (lower === "emr_savior" && taskCode === "UNBILLED_COMPLETED_VISIT") {
				return "завершённый приём без счёта";
			}
			return LEGACY_OPS_ALERT_TERM_MAP.get(lower) ?? match;
		})
		.replace(/\s{2,}/g, " ")
		.trim();
}

function serializeOpsAlertRow(row: ProactiveClinicalAlertRow) {
	const payload = row.payloadJson;
	const taskCode = readStringPayloadField(payload, "taskCode");
	return {
		id: row.id,
		alertDomain: row.alertDomain,
		severity: row.severity,
		status: row.status,
		title: sanitizeLegacyOpsAlertText(row.title, taskCode),
		message: sanitizeLegacyOpsAlertText(row.message, taskCode),
		patientId: row.patientId,
		appointmentId: row.appointmentId,
		visitId: row.visitId,
		taskCode,
		actionKind: readStringPayloadField(payload, "actionKind"),
		actionLabel: readStringPayloadField(payload, "actionLabel"),
		studyId: readStringPayloadField(payload, "studyId"),
		labOrderId: readStringPayloadField(payload, "labOrderId"),
		escalationLevel: readStringPayloadField(payload, "escalationLevel"),
		dueDate: readStringPayloadField(payload, "dueDate"),
		ageHours: readFiniteNumberPayloadField(payload, "ageHours"),
		hasTreatmentItems: readBooleanPayloadField(payload, "hasTreatmentItems"),
		canCloseShiftWithoutBlocking:
			readBooleanPayloadField(payload, "canCloseShiftWithoutBlocking") ?? true,
		expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
		acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function registerClinicalOpsAlertsRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/ops-alerts",
		permission: OPS_ALERTS_PERMISSION,
		authOptions: OPS_ALERTS_AUTH,
		querySchema: opsAlertsQuerySchema,
		validationErrorCode: "OpsAlertsValidationError",
		validationErrorMessage:
			"Проверьте параметры фильтра: status (active, acknowledged, all) и limit от 1 до 100.",
		handler: async ({ tx, principal, organizationId, query }) => {
			const [org] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			const clinicMode = org?.clinicMode ?? null;
			const soloMode = clinicMode === "solo_doctor";
			const visibility = resolveAlertVisibilityPolicy(principal.role ?? "", soloMode);
			const now = new Date();

			const rows = await listProactiveClinicalAlertsInTx(tx, organizationId, {
				status: query.status,
				visibility,
				includeExpired: false,
				orderBySeverity: true,
				now,
				limit: query.limit,
				...(query.excludePatientReplies === "true"
					? { excludeDomains: PATIENT_REPLY_ALERT_DOMAINS }
					: {}),
			});

			const items = rows.map(serializeOpsAlertRow);
			const activeCount = await countProactiveClinicalAlertsInTx(tx, organizationId, {
				status: "active",
				visibility,
				includeExpired: false,
				now,
				...(query.excludePatientReplies === "true"
					? { excludeDomains: PATIENT_REPLY_ALERT_DOMAINS }
					: {}),
			});

			return {
				ok: true,
				items,
				activeCount,
				totalActiveCount: activeCount,
				clinicMode,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/ops-alerts/:id/acknowledge",
		permission: OPS_ALERTS_PERMISSION,
		authOptions: OPS_ALERTS_AUTH,
		idempotency: "required_header",
		paramsSchema: opsAlertIdParamSchema,
		bodySchema: acknowledgeOpsAlertBodySchema,
		validationErrorCode: "OpsAlertValidationError",
		validationErrorMessage: "Некорректный идентификатор задачи или тело запроса.",
		onHandlerError: async (err, reply) => {
			if (err instanceof OpsAlertRouteError) {
				await reply.code(err.statusCode).send({
					success: false,
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, principal, organizationId, params }) => {
			const [existing] = await tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.id, params.id),
						eq(proactiveClinicalAlerts.organizationId, organizationId),
					),
				)
				.limit(1);

			if (!existing) {
				throw new OpsAlertRouteError(
					404,
					"NotFound",
					"Задача смены не найдена в этой клинике.",
				);
			}

			const [org] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			const soloMode = org?.clinicMode === "solo_doctor";
			const visibility = resolveAlertVisibilityPolicy(principal.role ?? "", soloMode);
			const now = new Date();

			if (!isAlertRowVisibleToPolicy(existing, visibility, { now, includeExpired: true })) {
				throw new OpsAlertRouteError(
					403,
					"PermissionDenied",
					"У вашей роли нет доступа к этой задаче смены.",
				);
			}

			if (existing.expiresAt && existing.expiresAt.getTime() <= now.getTime()) {
				throw new OpsAlertRouteError(
					409,
					"AlertExpired",
					"Срок актуальности этой задачи истёк — обновите список.",
				);
			}

			if (existing.status === "resolved" || existing.status === "dismissed") {
				throw new OpsAlertRouteError(
					409,
					"AlertAlreadyClosed",
					"Эта задача уже закрыта автоматически — обновите список.",
				);
			}

			if (existing.status === "acknowledged") {
				return {
					success: true,
					id: existing.id,
					status: existing.status,
					acknowledgedAt: existing.acknowledgedAt
						? existing.acknowledgedAt.toISOString()
						: null,
				};
			}

			const updated = await acknowledgeProactiveClinicalAlertInTx(
				tx,
				organizationId,
				params.id,
				principal.userId ?? null,
				{
					onlyActive: true,
					...(visibility !== null
						? { allowedDomains: visibility.allowedDomains }
						: {}),
				},
			);

			if (!updated) {
				throw new OpsAlertRouteError(
					409,
					"AlertAlreadyClosed",
					"Эта задача уже закрыта — обновите список.",
				);
			}

			return {
				success: true,
				id: updated.id,
				status: updated.status,
				acknowledgedAt: updated.acknowledgedAt
					? updated.acknowledgedAt.toISOString()
					: null,
			};
		},
	});
}
