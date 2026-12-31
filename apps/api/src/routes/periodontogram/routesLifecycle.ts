import { isValidUuid } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { periodontogramSnapshots } from "../../db/schema.js";
import { computeSnapshotIndices } from "../../services/periodontogramIndices.js";
import {
	closeSnapshotBodySchema,
	fetchSnapshotTeethAndSites,
	resolveExistingPerioUserId,
} from "../../services/periodontogramService.js";
import { ensurePeriodontogramClinicalAccess } from "./routesMutationsSites.js";

const PERIO_AUTH = {
	allowClinicTokenWithoutStaff: false,
};
const PERIO_WRITE_PERMISSION = "clinical.write" as const;

const snapshotIdParamSchema = z.object({
	id: z
		.string()
		.refine((v) => v === v.trim() && isValidUuid(v), "Некорректный идентификатор осмотра"),
});

export async function registerLifecyclePeriodontogramRoutes(app: FastifyInstance) {
	/**
	 * 7. POST /api/periodontogram/snapshots/:id/close
	 * Расчет индексов, заморозка JSONB, перевод в closed
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/periodontogram/snapshots/:id/close",
		permission: PERIO_WRITE_PERMISSION,
		authOptions: PERIO_AUTH,
		idempotency: "optional_header",
		execute: async ({ tx, principal, organizationId: orgId, request: req, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.write")) return undefined;
			const paramParsed = snapshotIdParamSchema.safeParse(req.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					error: "InvalidSnapshotId",
					message: "Некорректный идентификатор осмотра",
				});
			}
			const { id } = paramParsed.data;
			const rawIdemHeader = req.headers["idempotency-key"] ?? req.headers["x-idempotency-key"];
			const idempotencyKey = typeof rawIdemHeader === "string" ? rawIdemHeader : undefined;
			if (idempotencyKey) {
				if (idempotencyKey !== idempotencyKey.trim() || !isValidUuid(idempotencyKey)) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
					});
				}
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const parsed = closeSnapshotBodySchema.safeParse(req.body);
			const parsedNotes = parsed.success ? parsed.data?.notes : undefined;

			const [snapshot] = await tx
				.select()
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.id, id),
						eq(periodontogramSnapshots.organizationId, orgId),
					),
				)
				.orderBy(asc(periodontogramSnapshots.id))
				.for("update")
				.limit(1);
			if (!snapshot) {
				return reply.code(404).send({
					error: "SnapshotNotFound",
					message: "Осмотр не найден",
				});
			}
			if (snapshot.status === "closed") {
				return reply.code(409).send({
					error: "SnapshotAlreadyClosed",
					message: "Осмотр уже закрыт",
				});
			}

			const notes = parsedNotes !== undefined ? parsedNotes : snapshot.notes;
			const rawUserId = principal.userId ?? snapshot.recordedByUserId ?? null;
			const closedByUserId = await resolveExistingPerioUserId(orgId, rawUserId, tx);

			const { teeth, sites, formattedTeeth } = await fetchSnapshotTeethAndSites(id, tx);
			const computedIndices = computeSnapshotIndices(teeth, sites);

			const existingIndices: Record<string, unknown> =
				snapshot.indices && typeof snapshot.indices === "object" && !Array.isArray(snapshot.indices)
					? { ...snapshot.indices }
					: {};

			const [closed] = await tx
				.update(periodontogramSnapshots)
				.set({
					status: "closed",
					closedAt: new Date(),
					closedByUserId,
					indices: {
						...existingIndices,
						...computedIndices,
					},
					notes,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(periodontogramSnapshots.id, id),
						eq(periodontogramSnapshots.organizationId, orgId),
						eq(periodontogramSnapshots.status, "draft"),
					),
				)
				.returning();

			if (!closed) {
				return reply.code(409).send({
					error: "SnapshotAlreadyClosed",
					message: "Осмотр уже закрыт",
				});
			}

			return reply.send({
				success: true,
				data: { ...closed, teeth: formattedTeeth },
			});
		},
	});

	/**
	 * 8. DELETE /api/periodontogram/snapshots/:id
	 * Удаление драфта (удаление закрытого снимка запрещено — 409 Conflict)
	 */
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/periodontogram/snapshots/:id",
		permission: PERIO_WRITE_PERMISSION,
		authOptions: PERIO_AUTH,
		idempotency: "optional_header",
		execute: async ({ tx, principal, organizationId: orgId, request: req, reply }) => {
			if (!ensurePeriodontogramClinicalAccess(principal, reply, "clinical.write")) return undefined;
			const paramParsed = snapshotIdParamSchema.safeParse(req.params);
			if (!paramParsed.success) {
				return reply.code(400).send({
					error: "InvalidSnapshotId",
					message: "Некорректный идентификатор осмотра",
				});
			}
			const { id } = paramParsed.data;

			const [snapshot] = await tx
				.select({
					id: periodontogramSnapshots.id,
					status: periodontogramSnapshots.status,
				})
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.id, id),
						eq(periodontogramSnapshots.organizationId, orgId),
					),
				)
				.orderBy(asc(periodontogramSnapshots.id))
				.for("update")
				.limit(1);
			if (!snapshot) {
				return reply.code(404).send({
					error: "SnapshotNotFound",
					message: "Осмотр не найден",
				});
			}
			if (snapshot.status !== "draft") {
				return reply.code(409).send({
					error: "CannotDiscardClosedSnapshot",
					message: "Удалить можно только черновик осмотра",
				});
			}

			const deletedRows = await tx
				.delete(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.id, id),
						eq(periodontogramSnapshots.organizationId, orgId),
						eq(periodontogramSnapshots.status, "draft"),
					),
				)
				.returning({ id: periodontogramSnapshots.id });

			if (deletedRows.length === 0) {
				return reply.code(409).send({
					error: "CannotDiscardClosedSnapshot",
					message: "Удалить можно только черновик осмотра",
				});
			}

			return reply.code(204).send();
		},
	});
}
