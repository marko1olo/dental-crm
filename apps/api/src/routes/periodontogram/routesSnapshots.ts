import { isValidUuid } from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { getPgErrorCode } from "../../db/resilientTransaction.js";
import { periodontogramSnapshots } from "../../db/schema.js";
import { getPatientPerioHealingTimeline } from "../../services/aesthetic/perioTimelineAndRecallService.js";
import {
	createDraftWithInitialTeeth,
	fetchSnapshotTeethAndSites,
	resolvePerioPatientId,
} from "../../services/periodontogramService.js";
import { ensurePeriodontogramClinicalAccess } from "./routesMutationsSites.js";

const PERIO_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
};
const PERIO_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
};
const PERIO_READ_PERMISSION = {
	anyOf: ["clinical.read", "patients.read"],
} as const;
const PERIO_WRITE_PERMISSION = "clinical.write" as const;

const patientIdParamSchema = z.object({
	patientId: z.string().trim().min(1),
});

const snapshotIdParamSchema = z.object({
	id: z
		.string()
		.refine((v) => v === v.trim() && isValidUuid(v), "Некорректный идентификатор осмотра"),
});

function readPerioErrorInfo(err: unknown): {
	statusCode?: number | undefined;
	code?: string | undefined;
	message?: string | undefined;
} {
	if (!err || typeof err !== "object" || Array.isArray(err)) return {};
	const statusCode = Reflect.get(err, "statusCode");
	const code = Reflect.get(err, "code");
	const message = Reflect.get(err, "message");
	return {
		statusCode: typeof statusCode === "number" ? statusCode : undefined,
		code: typeof code === "string" ? code : undefined,
		message: typeof message === "string" ? message : undefined,
	};
}

function handlePerioDraftMutationError(err: unknown, reply: FastifyReply): boolean {
	const e = readPerioErrorInfo(err);
	if (e.statusCode === 404 || e.code === "PatientNotFound") {
		reply.code(404).send({
			error: "PatientNotFound",
			message: e.message || "Пациент не найден в этой клинике",
		});
		return true;
	}
	if (e.statusCode === 400 || e.code === "InvalidPatientId") {
		reply.code(400).send({
			error: "InvalidPatientId",
			message: e.message || "Некорректный идентификатор пациента",
		});
		return true;
	}
	const errMsg = String(err);
	if (
		getPgErrorCode(err) === "23505" ||
		errMsg.includes("uq_perio_snap_one_draft_per_patient") ||
		errMsg.includes("duplicate key")
	) {
		reply.code(409).send({
			error: "DraftConflict",
			message: "У пациента уже есть открытый черновик осмотра",
		});
		return true;
	}
	return false;
}

export async function registerSnapshotPeriodontogramRoutes(
	app: FastifyInstance,
	demoOptions?: { readonly allowSyntheticDemoIds?: boolean | undefined },
) {
	/**
	 * 1. GET /api/periodontogram/patients/:patientId/snapshots
	 * История закрытых осмотров пациента
	 */
	defineTenantQuery(app, {
		path: "/api/periodontogram/patients/:patientId/snapshots",
		permission: PERIO_READ_PERMISSION,
		authOptions: PERIO_READ_AUTH,
		paramsSchema: patientIdParamSchema,
		validationErrorCode: "InvalidPatientId",
		validationErrorMessage: "Некорректный идентификатор пациента",
		handler: async ({ principal, organizationId: orgId, tx, params, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.read")) return undefined;
			const rawPatientId = params.patientId;
			try {
				const patientId = await resolvePerioPatientId(
					orgId,
					rawPatientId,
					tx,
					demoOptions,
				);
				const snapshots = await tx
					.select()
					.from(periodontogramSnapshots)
					.where(
						and(
							eq(periodontogramSnapshots.organizationId, orgId),
							eq(periodontogramSnapshots.patientId, patientId),
							eq(periodontogramSnapshots.status, "closed"),
						),
					)
					.orderBy(desc(periodontogramSnapshots.recordedAt));
				return reply.send({ success: true, data: snapshots });
			} catch (err: unknown) {
				const e = readPerioErrorInfo(err);
				if (e.statusCode === 404 || e.code === "PatientNotFound") {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: e.message || "Пациент не найден в этой клинике",
					});
				}
				if (e.statusCode === 400 || e.code === "InvalidPatientId") {
					return reply.code(400).send({
						error: "InvalidPatientId",
						message: e.message || "Некорректный идентификатор пациента",
					});
				}
				throw err;
			}
		},
	});

	/**
	 * 1b. GET /api/periodontogram/patients/:patientId/healing-timeline
	 * Динамика заживления тканей пародонта (BOP%, PI%, карманы >= 5 мм) + 3-мес. реколл
	 */
	defineTenantQuery(app, {
		path: "/api/periodontogram/patients/:patientId/healing-timeline",
		permission: PERIO_READ_PERMISSION,
		authOptions: PERIO_READ_AUTH,
		paramsSchema: patientIdParamSchema,
		validationErrorCode: "InvalidPatientId",
		validationErrorMessage: "Некорректный идентификатор пациента",
		handler: async ({ principal, organizationId: orgId, tx, params, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.read")) return undefined;
			try {
				const patientId = await resolvePerioPatientId(
					orgId,
					params.patientId,
					tx,
					demoOptions,
				);
				const timeline = await getPatientPerioHealingTimeline(tx, orgId, patientId);
				return reply.send({ success: true, data: timeline });
			} catch (err: unknown) {
				const e = readPerioErrorInfo(err);
				if (e.statusCode === 404 || e.code === "PatientNotFound") {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: e.message || "Пациент не найден в этой клинике",
					});
				}
				if (e.statusCode === 400 || e.code === "InvalidPatientId") {
					return reply.code(400).send({
						error: "InvalidPatientId",
						message: e.message || "Некорректный идентификатор пациента",
					});
				}
				throw err;
			}
		},
	});

	/**
	 * 2. GET /api/periodontogram/patients/:patientId/draft
	 * Активный драфт пациента с предзагрузкой зубов и сайтов
	 */
	defineTenantQuery(app, {
		path: "/api/periodontogram/patients/:patientId/draft",
		permission: PERIO_READ_PERMISSION,
		authOptions: PERIO_READ_AUTH,
		paramsSchema: patientIdParamSchema,
		validationErrorCode: "InvalidPatientId",
		validationErrorMessage: "Некорректный идентификатор пациента",
		handler: async ({ principal, organizationId: orgId, tx, params, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.read")) return undefined;
			const rawPatientId = params.patientId;
			try {
				const patientId = await resolvePerioPatientId(
					orgId,
					rawPatientId,
					tx,
					demoOptions,
				);
				const [draft] = await tx
					.select()
					.from(periodontogramSnapshots)
					.where(
						and(
							eq(periodontogramSnapshots.organizationId, orgId),
							eq(periodontogramSnapshots.patientId, patientId),
							eq(periodontogramSnapshots.status, "draft"),
						),
					)
					.limit(1);
				if (!draft) {
					return reply.send({ success: true, data: null });
				}
				const { formattedTeeth } = await fetchSnapshotTeethAndSites(draft.id, tx);
				return reply.send({ success: true, data: { ...draft, teeth: formattedTeeth } });
			} catch (err: unknown) {
				const e = readPerioErrorInfo(err);
				if (e.statusCode === 404 || e.code === "PatientNotFound") {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: e.message || "Пациент не найден в этой клинике",
					});
				}
				if (e.statusCode === 400 || e.code === "InvalidPatientId") {
					return reply.code(400).send({
						error: "InvalidPatientId",
						message: e.message || "Некорректный идентификатор пациента",
					});
				}
				throw err;
			}
		},
	});

	/**
	 * 3. POST /api/periodontogram/patients/:patientId/draft
	 * Создание драфта с авто-подтягиванием статуса зубов
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/periodontogram/patients/:patientId/draft",
		permission: PERIO_WRITE_PERMISSION,
		authOptions: PERIO_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: patientIdParamSchema,
		validationErrorCode: "InvalidPatientId",
		validationErrorMessage: "Некорректный идентификатор пациента",
		onHandlerError: handlePerioDraftMutationError,
		execute: async ({ principal, organizationId: orgId, tx, params, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.write")) return undefined;
			const rawPatientId = params.patientId;
			const patientId = await resolvePerioPatientId(
				orgId,
				rawPatientId,
				tx,
				demoOptions,
			);
			const [existing] = await tx
				.select()
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.organizationId, orgId),
						eq(periodontogramSnapshots.patientId, patientId),
						eq(periodontogramSnapshots.status, "draft"),
					),
				)
				.limit(1);
			if (existing) {
				const { formattedTeeth } = await fetchSnapshotTeethAndSites(existing.id, tx);
				return reply.code(200).send({
					success: true,
					data: { ...existing, teeth: formattedTeeth },
				});
			}
			const created = await createDraftWithInitialTeeth(
				orgId,
				patientId,
				principal.userId ?? null,
				null,
				rawPatientId,
				tx,
				demoOptions,
			);
			return reply.code(201).send({
				success: true,
				data: created,
			});
		},
	});

	/**
	 * 4. GET /api/periodontogram/snapshots/:id
	 * Просмотр конкретного снимка по ID
	 */
	defineTenantQuery(app, {
		path: "/api/periodontogram/snapshots/:id",
		permission: PERIO_READ_PERMISSION,
		authOptions: PERIO_READ_AUTH,
		handler: async ({ principal, organizationId: orgId, tx, request: req, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.read")) return undefined;
			const paramParsed = snapshotIdParamSchema.safeParse(req.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					error: "InvalidSnapshotId",
					message: "Некорректный идентификатор осмотра",
				});
			}
			const { id } = paramParsed.data;
			const [snapshot] = await tx
				.select()
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.id, id),
						eq(periodontogramSnapshots.organizationId, orgId),
					),
				)
				.limit(1);
			if (!snapshot) {
				return reply.code(404).send({
					error: "SnapshotNotFound",
					message: "Осмотр пародонтограммы не найден",
				});
			}
			const { formattedTeeth } = await fetchSnapshotTeethAndSites(snapshot.id, tx);
			return reply.send({ success: true, data: { ...snapshot, teeth: formattedTeeth } });
		},
	});
}
