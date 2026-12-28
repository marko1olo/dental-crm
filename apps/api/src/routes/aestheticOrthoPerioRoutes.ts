import {
	canAccessGnathologyModule,
	cephCollageCriticRequestSchema,
	createGnathoAssessmentSchema,
	createOrUpdateDsdDesignSchema,
	createOrthoActivationSchema,
	createOrthoTimelapseSchema,
	exportDsdToLabAndPlanSchema,
	isValidUuid,
	saveCephAnalysisSchema,
	submitDoctorCheckinVerdictSchema,
	submitPatientAlignerCheckinSchema,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { getPgErrorCode } from "../db/resilientTransaction.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	clinicMobileApps,
	organizations,
	patientAlignerHomeCheckins,
} from "../db/schema.js";
import { safeLogError } from "../observability/logger.js";
import { evaluateClinicalAccess } from "../security/medicalSecrecyWarden.js";
import { resolvePublicRouteIndex } from "../security/publicRouteIndex.js";
import { executeIdempotentMutationTx } from "../security/unifiedAuthPerimeter.js";
import {
	AestheticPerioServiceError,
	createGnathoAssessment,
	createOrthoActivation,
	createOrthoTimelapseExport,
	decideCheckinVerdict,
	exportDsdDesignToLabAndPlan,
	listOrthoActivations,
	listOrthoRemoteInbox,
	listOrthoTimelapseExports,
	listPatientCephAnalyses,
	listPatientDsdDesigns,
	listPatientGnathoAssessments,
	runCephCollageCritic,
	saveCephAnalysis,
	submitPatientAlignerCheckin,
	upsertDsdDesign,
} from "../services/aesthetic/index.js";
import { extractPortalPatient } from "./portal/portalAuthStore.js";

const uuidParam = z
	.string()
	.trim()
	.refine((v) => isValidUuid(v), "Некорректный идентификатор UUID");

const patientIdParamsSchema = z.object({ patientId: uuidParam }).strict();
const checkinIdParamsSchema = z.object({ checkinId: uuidParam }).strict();
const clinicSlugCheckinParamsSchema = z
	.object({
		clinicSlug: z
			.string()
			.trim()
			.regex(/^[a-z][a-z0-9_-]{1,40}$/),
	})
	.strict();

const inboxQuerySchema = z
	.object({
		status: z
			.enum([
				"all",
				"pending_review",
				"approved_next_stage",
				"hold_wear_extra_days",
				"urgent_visit_required",
				"retake_photo",
			])
			.default("pending_review"),
	})
	.strict();

function handleAestheticMutationError(err: unknown, reply: FastifyReply): boolean {
	if (
		err instanceof AestheticPerioServiceError &&
		err.statusCode >= 400 &&
		err.statusCode < 500
	) {
		reply.code(err.statusCode).send({
			ok: false,
			error: err.code,
			message: err.message,
		});
		return true;
	}
	if (getPgErrorCode(err) === "23514") {
		reply.code(422).send({
			ok: false,
			error: "CONSENT_152_1_GK_RF_REQUIRED_OR_REVOKED",
			message:
				"Операция отклонена ограничением целостности БД (проверьте согласие ст. 152.1 ГК РФ или параметры).",
		});
		return true;
	}
	return false;
}

function handleAestheticError(err: unknown, reply: FastifyReply) {
	if (err instanceof AestheticPerioServiceError) {
		return reply.code(err.statusCode).send({
			ok: false,
			error: err.code,
			message: err.message,
		});
	}
	if (getPgErrorCode(err) === "23514") {
		return reply.code(422).send({
			ok: false,
			error: "CONSENT_152_1_GK_RF_REQUIRED_OR_REVOKED",
			message:
				"Операция отклонена ограничением целостности БД (проверьте согласие ст. 152.1 ГК РФ или параметры).",
		});
	}
	throw err;
}

function assertClinicalAccess(
	principal: {
		role?: string | null | undefined;
		clinicalRole?: string | null | undefined;
		canSignMedicalRecords?: boolean | undefined;
		isMedicalWorker?: boolean | undefined;
	} | null | undefined,
	reply: FastifyReply,
	permission: string,
): boolean {
	const staffRole = principal?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		void reply.code(403).send({
			ok: false,
			error: "PermissionDenied",
			permission,
			role: staffRole,
			message: `Отказ в доступе к клиническим данным: ${evalAccess.reason}`,
		});
		return false;
	}
	return true;
}

export async function registerAestheticOrthoPerioRoutes(
	app: FastifyInstance,
): Promise<void> {
	// =========================================================================
	// 1. DSD 2.0 (Image-Space [0..1] Designs & Lab/Plan Export)
	// =========================================================================
	for (const basePrefix of ["/api/aesthetic/dsd"] as const) {
		defineTenantQuery(app, {
			path: `${basePrefix}/patients/:patientId/designs`,
			permission: "clinical.read",
			paramsSchema: patientIdParamsSchema,
			handler: async ({ organizationId, principal, tx, params, reply }) => {
				if (!assertClinicalAccess(principal, reply, "clinical.aesthetic.read")) return;
				try {
					const data = await listPatientDsdDesigns(tx, organizationId, params.patientId);
					return reply.send({ ok: true, data });
				} catch (err) {
					return handleAestheticError(err, reply);
				}
			},
		});

		defineTenantMutation(app, {
			method: "POST",
			path: `${basePrefix}/patients/:patientId/designs`,
			permission: "clinical.write",
			idempotency: "optional_header",
			paramsSchema: patientIdParamsSchema,
			bodySchema: createOrUpdateDsdDesignSchema.omit({ patientId: true }).strict(),
			onHandlerError: handleAestheticMutationError,
			execute: async ({ organizationId, principal, tx, params, body, reply }) => {
				if (!assertClinicalAccess(principal, reply, "clinical.aesthetic.write")) return;
				const saved = await upsertDsdDesign(
					tx,
					organizationId,
					principal.userId ?? null,
					{ ...body, patientId: params.patientId },
				);
				return reply.code(201).send({ ok: true, data: saved });
			},
		});

		defineTenantMutation(app, {
			method: "POST",
			path: `${basePrefix}/patients/:patientId/export-lab-plan`,
			permission: "clinical.write",
			idempotency: "optional_header",
			paramsSchema: patientIdParamsSchema,
			bodySchema: exportDsdToLabAndPlanSchema,
			onHandlerError: handleAestheticMutationError,
			execute: async ({ organizationId, principal, tx, params, body, reply }) => {
				if (!assertClinicalAccess(principal, reply, "clinical.aesthetic.write")) return;
				const exported = await exportDsdDesignToLabAndPlan(
					tx,
					organizationId,
					principal.userId ?? null,
					params.patientId,
					body,
				);
				return reply.code(201).send({ ok: true, data: exported });
			},
		});
	}

	// =========================================================================
	// 2. Cephalometric Relational Analyses + MINE-10 Advisory Collage Critic
	// =========================================================================
	defineTenantQuery(app, {
		path: "/api/orthodontics/:patientId/ceph-analyses",
		permission: "clinical.read",
		paramsSchema: patientIdParamsSchema,
		handler: async ({ organizationId, principal, tx, params, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.read")) return;
			try {
				const data = await listPatientCephAnalyses(tx, organizationId, params.patientId);
				return reply.send({ ok: true, data });
			} catch (err) {
				return handleAestheticError(err, reply);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/orthodontics/:patientId/ceph-analyses",
		permission: "clinical.write",
		idempotency: "optional_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: saveCephAnalysisSchema.omit({ patientId: true }).strict(),
		onHandlerError: handleAestheticMutationError,
		execute: async ({ organizationId, principal, tx, params, body, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.write")) return;
			const result = await saveCephAnalysis(
				tx,
				organizationId,
				principal.userId ?? null,
				{ ...body, patientId: params.patientId },
			);
			return reply.code(201).send({ ok: true, data: result });
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/orthodontics/:patientId/ceph-critic",
		permission: "clinical.write",
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.write")) return;
			const paramParsed = patientIdParamsSchema.safeParse(request.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента.",
				});
			}
			const bodyParsed = cephCollageCriticRequestSchema.safeParse(request.body ?? {});
			if (!bodyParsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: "Некорректные параметры ТРГ-коллажа.",
					issues: bodyParsed.error.issues,
				});
			}
			try {
				const out = await runCephCollageCritic({
					organizationId,
					patientId: paramParsed.data.patientId,
					userId: principal.userId ?? null,
					request: bodyParsed.data,
				});
				return reply.code(200).send({ ok: true, data: out });
			} catch (err) {
				return handleAestheticError(err, reply);
			}
		},
	});

	// =========================================================================
	// 3. Ortho Cockpit 2.0: Activations, Remote Inbox, PWA Check-ins, Timelapse
	// =========================================================================
	defineTenantQuery(app, {
		path: "/api/orthodontics/:patientId/activations",
		permission: "clinical.read",
		paramsSchema: patientIdParamsSchema,
		handler: async ({ organizationId, principal, tx, params, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.read")) return;
			try {
				const data = await listOrthoActivations(tx, organizationId, params.patientId);
				return reply.send({ ok: true, data });
			} catch (err) {
				return handleAestheticError(err, reply);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/orthodontics/:patientId/activations",
		permission: "clinical.write",
		idempotency: "optional_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: createOrthoActivationSchema,
		onHandlerError: handleAestheticMutationError,
		execute: async ({ organizationId, principal, tx, params, body, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.write")) return;
			const out = await createOrthoActivation(
				tx,
				organizationId,
				principal.userId ?? null,
				params.patientId,
				body,
			);
			return reply.code(201).send({ ok: true, data: out });
		},
	});

	defineTenantQuery(app, {
		path: "/api/orthodontics/remote-inbox",
		permission: "clinical.read",
		querySchema: inboxQuerySchema,
		handler: async ({ organizationId, principal, tx, query, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.read")) return;
			try {
				const items = await listOrthoRemoteInbox(tx, organizationId, query.status);
				return reply.send({ ok: true, data: items });
			} catch (err) {
				return handleAestheticError(err, reply);
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/orthodontics/remote-inbox/:checkinId/verdict",
		permission: "clinical.write",
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.write")) return;
			const paramParsed = checkinIdParamsSchema.safeParse(request.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidCheckinId",
					message: "Некорректный идентификатор фотоотчёта.",
				});
			}
			const bodyParsed = submitDoctorCheckinVerdictSchema.safeParse(request.body ?? {});
			if (!bodyParsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: "Некорректные параметры вердикта врача.",
					issues: bodyParsed.error.issues,
				});
			}
			try {
				const out = await decideCheckinVerdict({
					organizationId,
					checkinId: paramParsed.data.checkinId,
					userId: principal.userId ?? null,
					input: bodyParsed.data,
				});
				return reply.code(200).send({ ok: true, data: out });
			} catch (err) {
				return handleAestheticError(err, reply);
			}
		},
	});

	defineTenantQuery(app, {
		path: "/api/orthodontics/:patientId/timelapse",
		permission: "clinical.read",
		paramsSchema: patientIdParamsSchema,
		handler: async ({ organizationId, principal, tx, params, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.read")) return;
			try {
				const data = await listOrthoTimelapseExports(tx, organizationId, params.patientId);
				return reply.send({ ok: true, data });
			} catch (err) {
				return handleAestheticError(err, reply);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/orthodontics/:patientId/timelapse/export",
		permission: "clinical.write",
		idempotency: "optional_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: createOrthoTimelapseSchema,
		onHandlerError: handleAestheticMutationError,
		execute: async ({ organizationId, principal, tx, params, body, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.ortho.write")) return;
			const exported = await createOrthoTimelapseExport(
				tx,
				organizationId,
				principal.userId ?? null,
				params.patientId,
				body,
			);
			return reply.code(201).send({ ok: true, data: exported });
		},
	});

	// Patient PWA Home Aligner/Bracket Monitoring endpoints (authenticated via patient portal JWT,
	// aligned with ALLOWED_RELAY_ROUTES and routes/portal/* canonical pattern).
	definePublicRoute(app, {
		method: "GET",
		path: "/api/portal/ortho/checkins",
		reason: "Получение пациентом статуса своих ортодонтических фотоотчётов в личном кабинете",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				return reply.code(401).send({
					ok: false,
					error: "PORTAL_AUTH_REQUIRED",
					message: "Требуется авторизация в кабинете пациента.",
				});
			}
			const rows = await withTenantReadCtx(auth.organizationId, async (tx) =>
				tx
					.select({
						id: patientAlignerHomeCheckins.id,
						alignerStep: patientAlignerHomeCheckins.alignerStep,
						deviceType: patientAlignerHomeCheckins.deviceType,
						trackingStatus: patientAlignerHomeCheckins.trackingStatus,
						doctorVerdict: patientAlignerHomeCheckins.doctorVerdict,
						doctorComment: patientAlignerHomeCheckins.doctorComment,
						nextStageUnlocked: patientAlignerHomeCheckins.nextStageUnlocked,
						createdAt: patientAlignerHomeCheckins.createdAt,
					})
					.from(patientAlignerHomeCheckins)
					.where(
						and(
							eq(patientAlignerHomeCheckins.organizationId, auth.organizationId),
							eq(patientAlignerHomeCheckins.patientId, auth.patientId),
						),
					)
					.orderBy(desc(patientAlignerHomeCheckins.createdAt))
					.limit(20),
			);
			return reply.send({ ok: true, data: rows });
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/portal/ortho/checkins",
		reason: "Загрузка пациентом 3-ракурсного фотоотчёта элайнеров/брекетов из PWA",
		bodySchema: submitPatientAlignerCheckinSchema,
		handler: async ({ body, request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				return reply.code(401).send({
					ok: false,
					error: "PORTAL_AUTH_REQUIRED",
					message: "Требуется авторизация в кабинете пациента.",
				});
			}
			try {
				if (request._idempotencyContext) {
					const out = await withTenantWriteCtx(auth.organizationId, (tx) =>
						submitPatientAlignerCheckin(tx, auth.organizationId, auth.patientId, body),
					);
					return reply.code(201).send({ ok: true, data: out });
				}
				await executeIdempotentMutationTx({
					request,
					reply,
					organizationId: auth.organizationId,
					requireHeader: false,
					execute: async (tx) => {
						const out = await submitPatientAlignerCheckin(
							tx,
							auth.organizationId,
							auth.patientId,
							body,
						);
						return reply.code(201).send({ ok: true, data: out });
					},
				});
				return reply;
			} catch (err) {
				request.log.warn({ err: safeLogError(err) }, "Portal ortho checkin failed");
				return handleAestheticError(err, reply);
			}
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/portal/:clinicSlug/ortho/checkins",
		reason: "Загрузка пациентом 3-ракурсного фотоотчёта через white-label PWA клиники",
		paramsSchema: clinicSlugCheckinParamsSchema,
		bodySchema: submitPatientAlignerCheckinSchema,
		handler: async ({ params, body, request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				return reply.code(401).send({
					ok: false,
					error: "PORTAL_AUTH_REQUIRED",
					message: "Требуется авторизация в кабинете пациента.",
				});
			}
			const pri = await resolvePublicRouteIndex("clinic_mobile_app_slug", params.clinicSlug);
			if (pri.status !== "found" || pri.organizationId !== auth.organizationId) {
				return reply.code(404).send({
					ok: false,
					error: "CLINIC_APP_NOT_FOUND",
					message: "Клиника не найдена.",
				});
			}

			try {
				const runSlugCheckin = async (tx: Parameters<typeof submitPatientAlignerCheckin>[0]) => {
					const [appRow] = await tx
						.select({ isEnabled: clinicMobileApps.isEnabled })
						.from(clinicMobileApps)
						.where(eq(clinicMobileApps.clinicSlug, params.clinicSlug))
						.limit(1);
					if (!appRow?.isEnabled) {
						return reply.code(404).send({
							ok: false,
							error: "CLINIC_APP_NOT_FOUND",
							message: "Мобильный кабинет клиники отключён.",
						});
					}
					const out = await submitPatientAlignerCheckin(
						tx,
						auth.organizationId,
						auth.patientId,
						body,
					);
					return reply.code(201).send({ ok: true, data: out });
				};

				// Single atomic tenant TX (replaces double read+write TX); avoid double idempotency lock when idempotencyPlugin is active.
				if (request._idempotencyContext) {
					return await withTenantWriteCtx(auth.organizationId, runSlugCheckin);
				}
				await executeIdempotentMutationTx({
					request,
					reply,
					organizationId: auth.organizationId,
					requireHeader: false,
					execute: runSlugCheckin,
				});
				return reply;
			} catch (err) {
				request.log.warn({ err: safeLogError(err) }, "Slug portal ortho checkin failed");
				return handleAestheticError(err, reply);
			}
		},
	});

	// =========================================================================
	// 4. Gnathology & TMJ Studio (Mandate 8n isolated from solo_doctor & general therapists)
	// =========================================================================
	defineTenantQuery(app, {
		path: "/api/gnathology/patients/:patientId/assessments",
		permission: "clinical.read",
		paramsSchema: patientIdParamsSchema,
		handler: async ({ organizationId, principal, tx, params, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.gnathology.read")) return;
			const [orgRow] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			if (
				!canAccessGnathologyModule({
					clinicMode: orgRow?.clinicMode ?? null,
					staffRole: principal.role,
				})
			) {
				return reply.code(403).send({
					ok: false,
					error: "GNATHOLOGY_ROLE_OR_SOLO_RESTRICTED",
					message:
						"Раздел гнатологии и ВНЧС скрыт для соло-кабинетов и непрофильных ролей.",
				});
			}
			try {
				const data = await listPatientGnathoAssessments(
					tx,
					organizationId,
					params.patientId,
				);
				return reply.send({ ok: true, data });
			} catch (err) {
				return handleAestheticError(err, reply);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/gnathology/patients/:patientId/assessments",
		permission: "clinical.write",
		idempotency: "optional_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: createGnathoAssessmentSchema.omit({ patientId: true }).strict(),
		onHandlerError: handleAestheticMutationError,
		execute: async ({ organizationId, principal, tx, params, body, reply }) => {
			if (!assertClinicalAccess(principal, reply, "clinical.gnathology.write")) return;
			const [orgRow] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			if (
				!canAccessGnathologyModule({
					clinicMode: orgRow?.clinicMode ?? null,
					staffRole: principal.role,
				})
			) {
				return reply.code(403).send({
					ok: false,
					error: "GNATHOLOGY_ROLE_OR_SOLO_RESTRICTED",
					message:
						"Раздел гнатологии и ВНЧС скрыт для соло-кабинетов и непрофильных ролей.",
				});
			}
			const created = await createGnathoAssessment(
				tx,
				organizationId,
				principal.userId ?? null,
				{ ...body, patientId: params.patientId },
			);
			return reply.code(201).send({ ok: true, data: created });
		},
	});
}
