import { fdiToothNumberSchema } from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { toothStateHistory } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { ensurePatientInOrganization } from "./planHelpers.js";
import {
	fetchToothConnectionsAndTimeline,
	fetchToothHistoryTimelinePaged,
} from "./toothHistoryTimeline.js";
import { UUID_SHAPE } from "./types.js";

const ODONTOGRAM_HISTORY_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

function readRouteParam(rawParams: unknown, key: string): string {
	if (typeof rawParams !== "object" || rawParams === null) return "";
	const value = Reflect.get(rawParams, key);
	return typeof value === "string" ? value : "";
}

const toothConnectionsParamsSchema = z
	.object({
		patientId: z.string().regex(UUID_SHAPE, "Некорректный идентификатор пациента"),
		toothId: z.coerce
			.number()
			.int()
			.pipe(fdiToothNumberSchema),
	})
	.strict();

const toothHistoryQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(200).optional().default(50),
		offset: z.coerce.number().int().min(0).max(5000).optional().default(0),
	})
	.strict();

const nullableStringSchema = { type: ["string", "null"] } as const;

const TOOTH_CONNECTIONS_RESPONSE_SCHEMA = {
	response: {
		200: {
			type: "object",
			required: [
				"success",
				"patientId",
				"toothNumber",
				"toothState",
				"summary",
				"events",
				"pagination",
				"connections",
				"links",
			],
			properties: {
				success: { type: "boolean" },
				patientId: { type: "string" },
				toothNumber: { type: "integer" },
				toothState: {
					type: "object",
					properties: {
						state: { type: "string" },
						stateRu: { type: "string" },
						surfaces: { type: "array", items: { type: "string" } },
						isExternalWork: { type: "boolean" },
						updatedAtIso: nullableStringSchema,
					},
				},
				summary: {
					type: "object",
					properties: {
						eventsCount: { type: "integer" },
						visitsCount: { type: "integer" },
						plansCount: { type: "integer" },
						invoicesCount: { type: "integer" },
						totalInvoicedKopecks: { type: "integer" },
						totalPaidKopecks: { type: "integer" },
						totalDebtKopecks: { type: "integer" },
						labOrdersCount: { type: "integer" },
						scansCount: { type: "integer" },
						hasActiveWarranty: { type: "boolean" },
						isExternalWork: { type: "boolean" },
					},
				},
				events: {
					type: "array",
					items: {
						type: "object",
						properties: {
							type: { type: "string" },
							date: { type: "string" },
							description: { type: "string" },
							authorId: { type: "string" },
							visitId: nullableStringSchema,
							isVoided: { type: "boolean" },
							studyId: nullableStringSchema,
							previewUrl: nullableStringSchema,
							scanType: nullableStringSchema,
							amountKopecks: { type: ["integer", "null"] },
							statusLabel: nullableStringSchema,
							links: {
								type: "object",
								properties: {
									visitId: nullableStringSchema,
									planId: nullableStringSchema,
									invoiceId: nullableStringSchema,
									labOrderId: nullableStringSchema,
									studyId: nullableStringSchema,
									certificateId: nullableStringSchema,
								},
							},
						},
					},
				},
				pagination: {
					type: "object",
					properties: {
						total: { type: "integer" },
						limit: { type: "integer" },
						offset: { type: "integer" },
						hasMore: { type: "boolean" },
					},
				},
				connections: {
					type: "object",
					properties: {
						diaries: { type: "array", items: { type: "object", additionalProperties: true } },
						plans: { type: "array", items: { type: "object", additionalProperties: true } },
						invoices: { type: "array", items: { type: "object", additionalProperties: true } },
						labOrders: { type: "array", items: { type: "object", additionalProperties: true } },
						scans: { type: "array", items: { type: "object", additionalProperties: true } },
						warranty: { type: "object", additionalProperties: true },
						periodontal: { type: "array", items: { type: "object", additionalProperties: true } },
					},
				},
				links: {
					type: "object",
					properties: {
						latestVisitId: nullableStringSchema,
						latestPlanId: nullableStringSchema,
						latestInvoiceId: nullableStringSchema,
						latestLabOrderId: nullableStringSchema,
						latestStudyId: nullableStringSchema,
						latestCertificateId: nullableStringSchema,
					},
				},
			},
		},
	},
} as const;

export type {
	ToothConnectionsResult,
	ToothHistoryTimelineEvent,
} from "./toothHistoryTimeline.js";
export {
	formatProcedureStatusRu,
	formatToothStateLabel,
	formatToothStateTransition,
	isToothReferenced,
	resolvePlanItemServiceTitle,
} from "./toothHistoryTimeline.js";

export function registerHistoryRoutes(app: FastifyInstance) {
	/**
	 * Получение хронологии изменений конкретного зуба (аудит медицинской карты приёма)
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/tooth-states/:toothNumber/history",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_HISTORY_AUTH,
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const staffRole = principal?.role ?? request.user?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "clinical.history.read",
					role: staffRole,
					message: `Отказ в доступе к истории зуба (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				};
			}

			const patientId = readRouteParam(request.params, "patientId");
			const toothParam = readRouteParam(request.params, "toothNumber");
			const parsedTooth = fdiToothNumberSchema.safeParse(Number.parseInt(toothParam, 10));
			if (!UUID_SHAPE.test(patientId) || !/^\d{2}$/.test(toothParam.trim()) || !parsedTooth.success) {
				reply.code(400);
				return { error: "InvalidParameters" };
			}
			const toothNumber = parsedTooth.data;

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				reply.code(404);
				return { error: "PatientNotFound" };
			}

			const rows = await tx
				.select({
					id: toothStateHistory.id,
					visitId: toothStateHistory.visitId,
					toothNumber: toothStateHistory.toothNumber,
					previousState: toothStateHistory.previousState,
					newState: toothStateHistory.newState,
					previousSurfaces: toothStateHistory.previousSurfaces,
					newSurfaces: toothStateHistory.newSurfaces,
					changedByUserId: toothStateHistory.changedByUserId,
					reason: toothStateHistory.reason,
					changedAt: toothStateHistory.changedAt,
				})
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, organizationId),
						eq(toothStateHistory.patientId, patientId),
						eq(toothStateHistory.toothNumber, toothNumber),
					),
				)
				.orderBy(desc(toothStateHistory.changedAt))
				.limit(200);

			return {
				success: true,
				toothNumber,
				history: rows.map((r) => ({
					...r,
					changedAt: r.changedAt ? new Date(r.changedAt).toISOString() : null,
				})),
			};
		},
	});

	/**
	 * Получение полного таймлайна эволюции зубной формулы пациента
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/tooth-states/history",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_HISTORY_AUTH,
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const staffRole = principal?.role ?? request.user?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "clinical.history.read",
					role: staffRole,
					message: `Отказ в доступе к истории одонтограммы (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				};
			}

			const patientId = readRouteParam(request.params, "patientId");
			if (!UUID_SHAPE.test(patientId)) {
				reply.code(400);
				return { error: "InvalidPatientId" };
			}

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				reply.code(404);
				return { error: "PatientNotFound" };
			}

			const rows = await tx
				.select({
					id: toothStateHistory.id,
					visitId: toothStateHistory.visitId,
					toothNumber: toothStateHistory.toothNumber,
					previousState: toothStateHistory.previousState,
					newState: toothStateHistory.newState,
					previousSurfaces: toothStateHistory.previousSurfaces,
					newSurfaces: toothStateHistory.newSurfaces,
					changedByUserId: toothStateHistory.changedByUserId,
					reason: toothStateHistory.reason,
					changedAt: toothStateHistory.changedAt,
				})
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, organizationId),
						eq(toothStateHistory.patientId, patientId),
					),
				)
				.orderBy(desc(toothStateHistory.changedAt))
				.limit(500);

			return {
				success: true,
				patientId,
				history: rows.map((r) => ({
					...r,
					changedAt: r.changedAt ? new Date(r.changedAt).toISOString() : null,
				})),
			};
		},
	});

	/**
	 * Получение полной хронологии зуба (дневники, снимки, планы, счета, ЗТЛ, гарантии, периодонтограмма, статусы)
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/odontogram/tooth-history/:patientId/:toothId",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_HISTORY_AUTH,
		querySchema: toothHistoryQuerySchema,
		handler: async ({ principal, organizationId, tx, query, request, reply }) => {
			const staffRole = principal?.role ?? request.user?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "clinical.history.read",
					role: staffRole,
					message: `Отказ в доступе к истории зуба (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				};
			}

			const patientId = readRouteParam(request.params, "patientId");
			const toothId = readRouteParam(request.params, "toothId");
			const parsedTooth = fdiToothNumberSchema.safeParse(Number.parseInt(toothId, 10));
			if (!UUID_SHAPE.test(patientId) || !/^\d{2}$/.test(toothId.trim()) || !parsedTooth.success) {
				reply.code(400);
				return { error: "InvalidParameters" };
			}
			const toothNum = parsedTooth.data;

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				reply.code(404);
				return { error: "PatientNotFound" };
			}

			const { events, pagination } = await fetchToothHistoryTimelinePaged(
				organizationId,
				patientId,
				toothNum,
				request.log,
				tx,
				{ limit: query.limit, offset: query.offset },
			);
			return {
				success: true,
				events,
				total: pagination.total,
				limit: pagination.limit,
				offset: pagination.offset,
				hasMore: pagination.hasMore,
			};
		},
	});

	/**
	 * Агрегированный граф сквозных связей зуба (Дневник / План / Счета / ЗТЛ / Снимки / Гарантия / Пародонт)
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/odontogram/tooth-connections/:patientId/:toothId",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_HISTORY_AUTH,
		paramsSchema: toothConnectionsParamsSchema,
		querySchema: toothHistoryQuerySchema,
		schema: TOOTH_CONNECTIONS_RESPONSE_SCHEMA,
		validationErrorCode: "InvalidParameters",
		validationErrorMessage: "Некорректные параметры запроса связей зуба.",
		handler: async ({
			principal,
			organizationId,
			tx,
			params,
			query,
			request,
			reply,
			afterRead,
		}) => {
			const staffRole = principal?.role ?? request.user?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "clinical.history.read",
					role: staffRole,
					message: `Отказ в доступе к связям зуба (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				};
			}

			const { patientId, toothId: toothNum } = params;

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				reply.code(404);
				return { error: "PatientNotFound" };
			}

			afterRead(async () => {
				await auditMedicalAccessFromRequest(request, {
					organizationId,
					patientId,
					action: "VIEW_TOOTH_CONNECTIONS",
					diagnosis: `Сквозные связи и история зуба ${toothNum}`,
				});
			});

			const result = await fetchToothConnectionsAndTimeline(
				organizationId,
				patientId,
				toothNum,
				request.log,
				tx,
				{ limit: query.limit, offset: query.offset },
			);

			return {
				success: true,
				...result,
				events: result.events.map((evt) => ({
					...evt,
					date:
						evt.date instanceof Date
							? evt.date.toISOString()
							: String(evt.date),
				})),
			};
		},
	});
}

export { registerHistoryRoutes as registerToothHistoryRoutes };
