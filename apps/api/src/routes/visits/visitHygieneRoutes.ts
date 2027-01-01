import {
	hygieneIndicesSchema,
	isValidUuid,
	type HygieneIndices,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { visitDiaries, visits } from "../../db/schema.js";
import { extractIdempotencyKey } from "../../utils/httpIdempotency.js";

const VISIT_HYGIENE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

function readVisitParam(rawParams: unknown, key: string): string {
	if (typeof rawParams !== "object" || rawParams === null) return "";
	const value = Reflect.get(rawParams, key);
	return typeof value === "string" ? value : "";
}

export function registerVisitHygieneRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/hygiene-indices/latest",
		permission: "clinical.read",
		authOptions: VISIT_HYGIENE_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, request, reply }) => {
			const patientId = readVisitParam(request.params, "patientId");
			if (patientId !== patientId.trim() || !isValidUuid(patientId)) {
				reply.code(400);
				return {
					error: "InvalidPatientId",
					message: "Некорректный идентификатор пациента",
				};
			}
			const [row] = await tx
				.select({
					id: visits.id,
					hygieneIndices: visits.hygieneIndices,
					createdAt: visits.createdAt,
				})
				.from(visits)
				.where(
					and(
						eq(visits.patientId, patientId),
						eq(visits.organizationId, organizationId),
						ne(visits.status, "voided"),
						sql`${visits.hygieneIndices} IS NOT NULL`,
					),
				)
				.orderBy(desc(visits.createdAt))
				.limit(1);
			const latest = row ?? null;

			const parsedLatest: HygieneIndices | null = latest?.hygieneIndices
				? (hygieneIndicesSchema.safeParse(latest.hygieneIndices).data ?? null)
				: null;

			return {
				latest: parsedLatest,
				visitId: latest?.id ?? null,
				createdAt: latest?.createdAt ? latest.createdAt.toISOString() : null,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/hygiene-indices",
		permission: "clinical.write",
		idempotency: "optional_header",
		authOptions: VISIT_HYGIENE_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, req, reply }) => {
			const visitId = readVisitParam(req.params, "visitId");
			if (visitId !== visitId.trim() || !isValidUuid(visitId)) {
				return reply.code(400).send({
					error: "InvalidVisitId",
					message: "Некорректный идентификатор приёма",
				});
			}
			const parsed = hygieneIndicesSchema.safeParse(req.body);
			if (!parsed.success) {
				reply.code(400);
				return { error: "ValidationError", issues: parsed.error.issues };
			}

			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey) {
				if (!isValidUuid(idempotencyKey)) {
					return reply.code(400).send({
						error: "InvalidIdempotencyKey",
						message:
							"Заголовок Idempotency-Key / X-Idempotency-Key должен содержать валидный UUID (рекомендуется UUIDv7).",
					});
				}
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const [visit] = await tx
					.select({
						id: visits.id,
						status: visits.status,
					})
					.from(visits)
					.where(
						and(
							eq(visits.id, visitId),
							eq(visits.organizationId, organizationId),
						),
					)
					.orderBy(asc(visits.id))
					.for("no key update")
					.limit(1);

			if (!visit) {
				return reply.code(404).send({
					error: "VisitNotFound",
					message: "Приём не найден",
				});
			}

			if (visit.status === "signed") {
				return reply.code(422).send({
					error: "VISIT_PROTOCOL_LOCKED",
					message: "Протокол приёма подписан и защищён от изменений.",
				});
			}

			const [lockedDiary] = await tx
				.select({ id: visitDiaries.id })
				.from(visitDiaries)
				.where(
					and(
						eq(visitDiaries.visitId, visitId),
						eq(visitDiaries.organizationId, organizationId),
						eq(visitDiaries.isLocked, true),
					),
				)
				.limit(1);

			if (lockedDiary) {
				return reply.code(422).send({
					error: "VISIT_PROTOCOL_LOCKED",
					message: "Протокол приёма подписан и защищён от изменений.",
				});
			}

			const [updated] = await tx
				.update(visits)
				.set({
					hygieneIndices: parsed.data,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(visits.id, visitId),
						eq(visits.organizationId, organizationId),
					),
				)
				.returning({ id: visits.id, hygieneIndices: visits.hygieneIndices });

			return {
				ok: true,
				visitId,
				hygieneIndices: updated?.hygieneIndices ?? parsed.data,
			};
		},
	});
}
