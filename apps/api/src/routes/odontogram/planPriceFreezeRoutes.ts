import { nonNegativeMoneyRubSchema } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	getActivePriceFreezeToken,
	issuePriceFreezeToken,
	setPlanDiscountMode,
} from "../../db/priceFreezeTokensQuery.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { treatmentPlans } from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { ensurePatientInOrganization } from "./planHelpers.js";
import { UUID_SHAPE } from "./types.js";

const PRICE_FREEZE_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

class PlanPriceFreezeHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		const rawMsg = payload.message;
		super(
			typeof rawMsg === "string"
				? rawMsg
				: String(payload.error ?? "PlanPriceFreezeError"),
		);
		this.name = "PlanPriceFreezeHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

function readHttpError(err: unknown): { statusCode?: number; message?: string } {
	if (typeof err !== "object" || err === null) return {};
	const statusCode = Reflect.get(err, "statusCode");
	const message = Reflect.get(err, "message");
	return {
		...(typeof statusCode === "number" ? { statusCode } : {}),
		...(typeof message === "string" ? { message } : {}),
	};
}

function readParam(rawParams: unknown, key: string): string {
	if (typeof rawParams !== "object" || rawParams === null) return "";
	const val = Reflect.get(rawParams, key);
	return typeof val === "string" ? val : "";
}

const priceFreezeBodySchema = z
	.object({
		policyKind: z
			.enum([
				"standard_30_days",
				"surgery_implant_90_days",
				"ortho_vip_180_days",
				"strict_fixed_contract",
				"market_floating",
			])
			.optional(),
		customValidityDays: z.number().int().positive().max(3650).optional(),
		notes: z.string().trim().max(1000).optional(),
	})
	.strict();

const discountModeBodySchema = z
	.object({
		discountMode: z.enum(["none", "plan_fixed", "on_selection"]),
		planDiscountPercent: z.number().min(0).max(100).optional(),
		planDiscountRub: nonNegativeMoneyRubSchema.optional(),
	})
	.strict();

function resolveStaffRole(
	principalRole: string | null | undefined,
	request: FastifyRequest,
): string | null {
	if (principalRole) return principalRole;
	if (
		"user" in request &&
		typeof request.user === "object" &&
		request.user !== null
	) {
		const role = Reflect.get(request.user, "role");
		return typeof role === "string" ? role : null;
	}
	return null;
}

function hasRegisteredRoute(
	app: FastifyInstance,
	method: "GET" | "POST",
	url: string,
): boolean {
	return app.hasRoute({ method, url });
}

export function registerPlanPriceFreezeRoutes(app: FastifyInstance): void {
	const freezeUrl =
		"/api/patients/:patientId/treatment-plans/:planId/price-freeze";
	const discountUrl =
		"/api/patients/:patientId/treatment-plans/:planId/discount-mode";

	if (!hasRegisteredRoute(app, "POST", freezeUrl)) {
		defineTenantMutation(app, {
			method: "POST",
			path: freezeUrl,
			permission: "clinical.write",
			authOptions: PRICE_FREEZE_AUTH,
			idempotency: "optional_header",
			onHandlerError: async (err, reply) => {
				if (err instanceof PlanPriceFreezeHttpError) {
					await reply.code(err.statusCode).send(err.payload);
					return true;
				}
				const httpErr = readHttpError(err);
				if (
					typeof httpErr.statusCode === "number" &&
					httpErr.statusCode >= 400 &&
					httpErr.statusCode < 500
				) {
					await reply.code(httpErr.statusCode).send({
						error: "PriceFreezeError",
						message: httpErr.message,
					});
					return true;
				}
				return false;
			},
			handler: async ({ principal, organizationId, tx, request, reply }) => {
				const staffRole = resolveStaffRole(principal?.role, request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.treatment_plan.manage",
						role: staffRole,
						message: `Отказ в закреплении цен плана: ${evalAccess.reason}`,
					});
				}

				const patientId = readParam(request.params, "patientId");
				const planId = readParam(request.params, "planId");
				if (!UUID_SHAPE.test(patientId) || !UUID_SHAPE.test(planId)) {
					throw new PlanPriceFreezeHttpError(400, {
						error: "InvalidRequestParameters",
					});
				}

				const parsedBody = priceFreezeBodySchema.safeParse(request.body ?? {});
				if (!parsedBody.success) {
					throw new PlanPriceFreezeHttpError(400, {
						error: "ValidationError",
						message: "Некорректные параметры закрепления цен.",
						details: parsedBody.error.issues,
					});
				}
				const body = parsedBody.data;
				const actorUserId = principal?.userId ?? undefined;

				if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
					throw new PlanPriceFreezeHttpError(404, {
						error: "PatientNotFound",
					});
				}
				const tokenResult = await issuePriceFreezeToken(tx, {
					organizationId,
					patientId,
					planId,
					...(body.policyKind ? { policyKind: body.policyKind } : {}),
					...(body.customValidityDays !== undefined
						? { customValidityDays: body.customValidityDays }
						: {}),
					...(actorUserId ? { actorUserId } : {}),
					...(body.notes ? { notes: body.notes } : {}),
				});
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "PRICE_FREEZE_TOKEN_ISSUED",
						organizationId,
						payload: {
							patientId,
							planId,
							token: tokenResult.token,
							policyKind: tokenResult.policyKind,
							validUntil: tokenResult.validUntil,
						},
					});
				});

				return reply.code(201).send({ success: true, ...tokenResult });
			},
		});
	}

	if (!hasRegisteredRoute(app, "GET", freezeUrl)) {
		defineTenantQuery(app, {
			method: "GET",
			path: freezeUrl,
			permission: "clinical.read",
			authOptions: PRICE_FREEZE_AUTH,
			handler: async ({ principal, organizationId, tx, request, reply }) => {
				const staffRole = resolveStaffRole(principal?.role, request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.treatment_plan.read",
						role: staffRole,
						message: `Отказ в чтении статуса закрепления цен: ${evalAccess.reason}`,
					});
				}

				const patientId = readParam(request.params, "patientId");
				const planId = readParam(request.params, "planId");
				if (!UUID_SHAPE.test(patientId) || !UUID_SHAPE.test(planId)) {
					return reply.code(400).send({ error: "InvalidRequestParameters" });
				}

				if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
					return reply.code(404).send({ error: "PatientNotFound" });
				}
				const [plan] = await tx
					.select({ id: treatmentPlans.id })
					.from(treatmentPlans)
					.where(
						and(
							eq(treatmentPlans.id, planId),
							eq(treatmentPlans.patientId, patientId),
							eq(treatmentPlans.organizationId, organizationId),
						),
					)
					.limit(1);

				if (!plan) {
					return reply.code(404).send({
						error: "TreatmentPlanNotFound",
						message: "План лечения не найден для указанного пациента",
					});
				}

				const tokenStatus = await getActivePriceFreezeToken(
					tx,
					organizationId,
					planId,
					patientId,
				);

				return reply.send({
					success: true,
					hasActiveFreeze: Boolean(tokenStatus && tokenStatus.isPriceLocked),
					token: tokenStatus,
				});
			},
		});
	}

	if (!hasRegisteredRoute(app, "POST", discountUrl)) {
		defineTenantMutation(app, {
			method: "POST",
			path: discountUrl,
			permission: "clinical.write",
			authOptions: PRICE_FREEZE_AUTH,
			idempotency: "optional_header",
			onHandlerError: async (err, reply) => {
				if (err instanceof PlanPriceFreezeHttpError) {
					await reply.code(err.statusCode).send(err.payload);
					return true;
				}
				const httpErr = readHttpError(err);
				if (
					typeof httpErr.statusCode === "number" &&
					httpErr.statusCode >= 400 &&
					httpErr.statusCode < 500
				) {
					await reply.code(httpErr.statusCode).send({
						error: "DiscountModeError",
						message: httpErr.message,
					});
					return true;
				}
				return false;
			},
			handler: async ({ principal, organizationId, tx, request, reply }) => {
				const staffRole = resolveStaffRole(principal?.role, request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.treatment_plan.manage",
						role: staffRole,
						message: `Отказ в настройке скидок плана: ${evalAccess.reason}`,
					});
				}

				const patientId = readParam(request.params, "patientId");
				const planId = readParam(request.params, "planId");
				if (!UUID_SHAPE.test(patientId) || !UUID_SHAPE.test(planId)) {
					throw new PlanPriceFreezeHttpError(400, {
						error: "InvalidRequestParameters",
					});
				}

				const parsedBody = discountModeBodySchema.safeParse(request.body);
				if (!parsedBody.success) {
					throw new PlanPriceFreezeHttpError(400, {
						error: "InvalidDiscountMode",
						message:
							"Недопустимый режим скидок. Разрешены: 'none' (скидки не действуют), 'plan_fixed' (задать на план), 'on_selection' (при выборе в наряд).",
						details: parsedBody.error.issues,
					});
				}
				const body = parsedBody.data;
				const actorUserId = principal?.userId ?? undefined;

				if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
					throw new PlanPriceFreezeHttpError(404, {
						error: "PatientNotFound",
					});
				}
				const discountResult = await setPlanDiscountMode(tx, {
					organizationId,
					patientId,
					planId,
					discountMode: body.discountMode,
					...(body.planDiscountPercent !== undefined
						? { planDiscountPercent: body.planDiscountPercent }
						: {}),
					...(body.planDiscountRub !== undefined
						? { planDiscountRub: body.planDiscountRub }
						: {}),
					...(actorUserId ? { actorUserId } : {}),
				});
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "TREATMENT_PLAN_DISCOUNT_MODE_CHANGED",
						organizationId,
						payload: {
							patientId,
							planId,
							discountMode: discountResult.discountMode,
							planDiscountPercent: discountResult.planDiscountPercent,
							totalDiscountRub: discountResult.totalDiscountRub,
							totalPriceRub: discountResult.totalPriceRub,
						},
					});
				});

				return reply.send(discountResult);
			},
		});
	}
}
