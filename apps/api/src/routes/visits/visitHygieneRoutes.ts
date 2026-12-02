import {
	hygieneIndicesSchema,
	isValidUuid,
	type HygieneIndices,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { visitDiaries, visits } from "../../db/schema.js";
import { extractIdempotencyKey } from "../../utils/httpIdempotency.js";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VISIT_HYGIENE_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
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
			if (!UUID_REGEX.test(patientId)) {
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

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/visits/:visitId/hygiene-indices",
		permission: "clinical.write",
		authOptions: VISIT_HYGIENE_AUTH_OPTIONS,
		handler: async ({ organizationId, runWriteTx, request, reply }) => {
			const visitId = readVisitParam(request.params, "visitId");
			if (!UUID_REGEX.test(visitId)) {
				return reply.code(400).send({
					error: "InvalidVisitId",
					message: "Некорректный идентификатор приёма",
				});
			}
			const parsed = hygieneIndicesSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return { error: "ValidationError", issues: parsed.error.issues };
			}

			const idempotencyKey = extractIdempotencyKey(request);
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

			const txResult = await runWriteTx(async (tx) => {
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
					.for("update")
					.limit(1);

				if (!visit) {
					return { kind: "not_found" as const };
				}

				if (visit.status === "signed") {
					return { kind: "locked" as const };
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
					return { kind: "locked" as const };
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
					kind: "ok" as const,
					hygieneIndices: updated?.hygieneIndices ?? parsed.data,
				};
			});

			if (txResult.kind === "not_found") {
				return reply.code(404).send({
					error: "VisitNotFound",
					message: "Приём не найден",
				});
			}
			if (txResult.kind === "locked") {
				return reply.code(422).send({
					error: "VISIT_PROTOCOL_LOCKED",
					message: "Протокол приёма подписан и защищён от изменений.",
				});
			}

			return {
				ok: true,
				visitId,
				hygieneIndices: txResult.hygieneIndices,
			};
		},
	});
}
