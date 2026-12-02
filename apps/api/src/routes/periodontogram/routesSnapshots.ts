import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { periodontogramSnapshots } from "../../db/schema.js";
import {
	createDraftWithInitialTeeth,
	fetchSnapshotTeethAndSites,
	resolvePerioPatientId,
} from "../../services/periodontogramService.js";

const PERIO_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};
const PERIO_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	allowAdminSecretBypass: true,
};
const PERIO_READ_PERMISSION = {
	anyOf: ["clinical.read", "patients.read"],
} as const;
const PERIO_WRITE_PERMISSION = {
	anyOf: ["clinical.write", "patients.write"],
} as const;

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patientIdParamSchema = z.object({
	patientId: z.string().trim().min(1),
});

const snapshotIdParamSchema = z.object({
	id: z.string().regex(UUID_REGEX, "Некорректный идентификатор осмотра"),
});

function readPerioErrorInfo(err: unknown): {
	statusCode?: number | undefined;
	code?: string | undefined;
	message?: string | undefined;
} {
	if (!err || typeof err !== "object") return {};
	const rec = err as Record<string, unknown>;
	return {
		statusCode: typeof rec.statusCode === "number" ? rec.statusCode : undefined,
		code: typeof rec.code === "string" ? rec.code : undefined,
		message: typeof rec.message === "string" ? rec.message : undefined,
	};
}

export async function registerSnapshotPeriodontogramRoutes(
	app: FastifyInstance,
	demoOptions?: { readonly allowSyntheticDemoIds?: boolean | undefined },
) {
	/**
	 * 1. GET /api/periodontogram/patients/:patientId/snapshots
	 * История закрытых осмотров пациента
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/periodontogram/patients/:patientId/snapshots",
		permission: PERIO_READ_PERMISSION,
		authOptions: PERIO_READ_AUTH,
		handler: async ({ organizationId: orgId, runReadTx, request: req, reply }) => {
			const paramParsed = patientIdParamSchema.safeParse(req.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента",
				});
			}
			const rawPatientId = paramParsed.data.patientId;
			try {
				const snapshots = await runReadTx(async (tx) => {
					const patientId = await resolvePerioPatientId(
						orgId,
						rawPatientId,
						tx,
						demoOptions,
					);
					return tx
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
				});
				return reply.send({ success: true, data: snapshots });
			} catch (err: unknown) {
				const e = readPerioErrorInfo(err);
				if (e.statusCode === 404 || e.code === "PatientNotFound") {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: e.message || "Пациент не найден в данной организации",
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
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/periodontogram/patients/:patientId/draft",
		permission: PERIO_READ_PERMISSION,
		authOptions: PERIO_READ_AUTH,
		handler: async ({ organizationId: orgId, runReadTx, request: req, reply }) => {
			const paramParsed = patientIdParamSchema.safeParse(req.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента",
				});
			}
			const rawPatientId = paramParsed.data.patientId;
			try {
				const data = await runReadTx(async (tx) => {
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
					if (!draft) return null;
					const { formattedTeeth } = await fetchSnapshotTeethAndSites(draft.id, tx);
					return { ...draft, teeth: formattedTeeth };
				});
				return reply.send({ success: true, data });
			} catch (err: unknown) {
				const e = readPerioErrorInfo(err);
				if (e.statusCode === 404 || e.code === "PatientNotFound") {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: e.message || "Пациент не найден в данной организации",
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
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/periodontogram/patients/:patientId/draft",
		permission: PERIO_WRITE_PERMISSION,
		authOptions: PERIO_WRITE_AUTH,
		handler: async ({ principal, organizationId: orgId, runWriteTx, request: req, reply }) => {
			const paramParsed = patientIdParamSchema.safeParse(req.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента",
				});
			}
			const rawPatientId = paramParsed.data.patientId;
			try {
				const txOutcome = await runWriteTx(async (tx) => {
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
						return { created: false as const, data: { ...existing, teeth: formattedTeeth } };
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
					return { created: true as const, data: created };
				});
				return reply.code(txOutcome.created ? 201 : 200).send({
					success: true,
					data: txOutcome.data,
				});
			} catch (err: unknown) {
				const e = readPerioErrorInfo(err);
				if (e.statusCode === 404 || e.code === "PatientNotFound") {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: e.message || "Пациент не найден в данной организации",
					});
				}
				if (e.statusCode === 400 || e.code === "InvalidPatientId") {
					return reply.code(400).send({
						error: "InvalidPatientId",
						message: e.message || "Некорректный идентификатор пациента",
					});
				}
				const errMsg = String(err);
				if (
					errMsg.includes("uq_perio_snap_one_draft_per_patient") ||
					errMsg.includes("duplicate key")
				) {
					return reply.code(409).send({
						error: "DraftConflict",
						message: "Another draft already exists for this patient",
					});
				}
				throw err;
			}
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
		handler: async ({ organizationId: orgId, tx, request: req, reply }) => {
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
