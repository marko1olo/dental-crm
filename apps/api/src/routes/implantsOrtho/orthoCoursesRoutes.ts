import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	completeOrthoMilestoneBodySchema,
	createOrthoCourseBodySchema,
	terminateOrthoZozppExecuteBodySchema,
	terminateOrthoZozppPreviewBodySchema,
} from "@dental/shared";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";
import {
	completeOrthoMilestoneInTx,
	createOrthoCourseInTx,
	executeOrthoZozppTerminationInTx,
	ImplantOrthoDomainError,
	listPatientOrthoCoursesInTx,
	previewOrthoZozppTerminationInTx,
	recordWarrantyRemakeClearingRechargeInTx,
} from "../../services/implantsOrtho/index.js";

const patientIdParamsSchema = z
	.object({
		patientId: z.string().uuid(),
	})
	.strict();

const courseIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const courseMilestoneParamsSchema = z
	.object({
		id: z.string().uuid(),
		milestoneId: z.string().uuid(),
	})
	.strict();

const warrantyRemakeClearingBodySchema = z
	.object({
		fromClinicId: z.string().uuid(),
		toClinicId: z.string().uuid(),
		patientId: z.string().uuid().nullable().optional(),
		labRevisionId: z.string().uuid(),
		responsibleDoctorUserId: z.string().uuid().nullable().optional(),
		amountKopecks: z.number().int().positive(),
		notes: z.string().trim().max(1000).nullable().optional(),
	})
	.strict();

function handleOrthoDomainError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof ImplantOrthoDomainError) {
		void reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			...(err.details !== undefined ? { details: err.details } : {}),
		});
		return true;
	}
	return false;
}

export async function registerOrthoCoursesRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/ortho/courses",
		permission: "clinical.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createOrthoCourseBodySchema,
		onHandlerError: handleOrthoDomainError,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const created = await createOrthoCourseInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				body,
			});
			void reply.code(201);
			return created;
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/ortho/courses/:patientId",
		permission: "clinical.read",
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		paramsSchema: patientIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			try {
				const courses = await listPatientOrthoCoursesInTx(
					tx,
					organizationId,
					params.patientId,
				);
				return { courses };
			} catch (err) {
				if (handleOrthoDomainError(err, reply)) return;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/ortho/courses/:id/milestones/:milestoneId/complete",
		permission: "clinical.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: courseMilestoneParamsSchema,
		bodySchema: completeOrthoMilestoneBodySchema,
		onHandlerError: handleOrthoDomainError,
		handler: async ({ tx, organizationId, principal, params, body }) => {
			return completeOrthoMilestoneInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				courseId: params.id,
				milestoneId: params.milestoneId,
				body,
			});
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/ortho/courses/:id/terminate-zozpp/preview",
		permission: "finance.read",
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		paramsSchema: courseIdParamsSchema,
		bodySchema: terminateOrthoZozppPreviewBodySchema,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			try {
				return await previewOrthoZozppTerminationInTx(tx, {
					organizationId,
					courseId: params.id,
					body,
				});
			} catch (err) {
				if (handleOrthoDomainError(err, reply)) return;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/ortho/courses/:id/terminate-zozpp/execute",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: courseIdParamsSchema,
		bodySchema: terminateOrthoZozppExecuteBodySchema,
		onHandlerError: handleOrthoDomainError,
		handler: async ({
			tx,
			organizationId,
			principal,
			params,
			body,
			idempotencyKey,
			reply,
		}) => {
			if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
				return reply.code(400).send({
					error: "MissingIdempotencyKey",
					message: "Для расторжения ортодонтического курса обязателен заголовок Idempotency-Key.",
				});
			}
			return executeOrthoZozppTerminationInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				courseId: params.id,
				idempotencyKey: idempotencyKey.trim(),
				body,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/network/clearing/warranty-remake-recharge",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: warrantyRemakeClearingBodySchema,
		onHandlerError: handleOrthoDomainError,
		handler: async ({
			tx,
			organizationId,
			principal,
			body,
			idempotencyKey,
			reply,
		}) => {
			const entry = await recordWarrantyRemakeClearingRechargeInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				fromClinicId: body.fromClinicId,
				toClinicId: body.toClinicId,
				patientId: body.patientId ?? null,
				labRevisionId: body.labRevisionId,
				responsibleDoctorUserId: body.responsibleDoctorUserId ?? null,
				amountKopecks: body.amountKopecks,
				idempotencyKey:
					typeof idempotencyKey === "string" && idempotencyKey.length > 0
						? idempotencyKey
						: null,
				notes: body.notes ?? null,
			});
			void reply.code(201);
			return { entry };
		},
	});
}
