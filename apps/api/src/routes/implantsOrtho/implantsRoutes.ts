import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	manufacturerClaimBodySchema,
	scanInstallImplantBodySchema,
	updateImplantCheckpointBodySchema,
} from "@dental/shared";
import {
	definePublicRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import {
	createManufacturerClaimInTx,
	getPublicImplantPassportByToken,
	ImplantOrthoDomainError,
	listPatientImplantPassportsInTx,
	scanInstallImplantInTx,
	updateOsseointegrationCheckpointInTx,
} from "../../services/implantsOrtho/index.js";
import { enqueueVisitUnitMarginRecompute } from "../../services/supplyEdo/unitEconomicsMaterializer.js";
import { logAndCountRejection } from "../../observability/detachedPromise.js";

const patientIdParamsSchema = z
	.object({
		patientId: z.string().uuid(),
	})
	.strict();

const idParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const publicTokenParamsSchema = z
	.object({
		token: z.string().trim().min(12).max(256),
	})
	.strict();

function handleImplantDomainError(err: unknown, reply: FastifyReply): boolean {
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

export async function registerImplantPassportRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/implants/scan-install",
		permission: "clinical.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: scanInstallImplantBodySchema,
		onHandlerError: handleImplantDomainError,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const result = await scanInstallImplantInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				body,
			});

			const visitIdForMargin = result.postCommitUnitMarginVisitId;
			if (visitIdForMargin) {
				onTenantTxCommit(() => {
					// F26: пересчёт маржинальности — фоновая задача: catch+лог+метрика.
					void enqueueVisitUnitMarginRecompute(
						organizationId,
						visitIdForMargin,
						`implant_passport:${result.passport.id}`,
					).catch(
						logAndCountRejection(
							request.log,
							"Visit unit margin recompute enqueue failed after implant passport",
							{ organizationId, visitId: visitIdForMargin },
						),
					);
				});
			}

			void reply.code(201);
			return {
				passport: result.passport,
				checkpoints: result.checkpoints,
				qrToken: result.qrToken,
				qrPublicPath: result.qrPublicPath,
				parsedUdi: result.parsedUdi,
				stockDeducted: result.stockDeducted,
				mdlpEnqueued: result.mdlpEnqueued,
			};
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/implants/:patientId/passports",
		permission: "clinical.read",
		authOptions: { allowClinicTokenWithoutStaff: true },
		paramsSchema: patientIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			try {
				const passports = await listPatientImplantPassportsInTx(
					tx,
					organizationId,
					params.patientId,
				);
				return { passports };
			} catch (err) {
				if (handleImplantDomainError(err, reply)) return;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/clinical/implants/checkpoints/:id",
		permission: "clinical.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: idParamsSchema,
		bodySchema: updateImplantCheckpointBodySchema,
		onHandlerError: handleImplantDomainError,
		handler: async ({ tx, organizationId, principal, params, body }) => {
			return updateOsseointegrationCheckpointInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				checkpointId: params.id,
				body,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/implants/:id/manufacturer-claim",
		permission: "clinical.write",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: idParamsSchema,
		bodySchema: manufacturerClaimBodySchema,
		onHandlerError: handleImplantDomainError,
		handler: async ({ tx, organizationId, principal, params, body }) => {
			return createManufacturerClaimInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				passportId: params.id,
				body,
			});
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/implant-passport/:token",
		paramsSchema: publicTokenParamsSchema,
		handler: async ({ params, reply }) => {
			const passport = await getPublicImplantPassportByToken(params.token);
			if (!passport) {
				void reply.code(404).send({
					error: "ImplantPassportNotFound",
					message: "Цифровой паспорт имплантата не найден.",
				});
				return;
			}
			return { passport };
		},
	});
}
