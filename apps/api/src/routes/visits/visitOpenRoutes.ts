import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { isValidUuid } from "@dental/shared";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { appointments, visits } from "../../db/schema.js";
import { openVisitForAppointmentInDb } from "../../db/visitsQuery.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { sendVisitOpenError } from "./visitOpenErrors.js";

const VISIT_OPEN_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const appointmentIdParamsSchema = z.object({
	appointmentId: z.string().trim().uuid(),
});

const visitOpenBodyIdempotencySchema = z
	.object({
		idempotencyKey: z.string().optional(),
		clientMutationId: z.string().optional(),
	})
	.passthrough();

function extractVisitOpenIdempotencyKey(request: FastifyRequest): string | undefined {
	const headerPrimary = request.headers?.["idempotency-key"];
	const headerAlt = request.headers?.["x-idempotency-key"];
	const headerShort = request.headers?.["x-idempotence-key"];
	const parsedBody = visitOpenBodyIdempotencySchema.safeParse(request.body ?? {});
	const bodyKey = parsedBody.success
		? (parsedBody.data.idempotencyKey ?? parsedBody.data.clientMutationId)
		: undefined;
	const raw =
		(typeof headerPrimary === "string" ? headerPrimary : undefined) ??
		(typeof headerAlt === "string" ? headerAlt : undefined) ??
		(typeof headerShort === "string" ? headerShort : undefined) ??
		bodyKey;
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

export function registerVisitOpenRoutes(app: FastifyInstance) {
	app.register(async (scope) => {
		scope.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
			const rawText = typeof body === "string" ? body : body.toString("utf8");
			if (!rawText || rawText.trim() === "") return done(null, {});
			try {
				done(null, JSON.parse(rawText));
			} catch (err) {
				done(err instanceof Error ? err : new Error(String(err)), undefined);
			}
		});

		defineTenantQuery(scope, {
			method: "GET",
			path: "/api/appointments/:appointmentId/visit",
			permission: "clinical.read",
			authOptions: VISIT_OPEN_AUTH_OPTIONS,
			handler: async ({ organizationId: orgId, tx, request, reply }) => {
				const parsedParams = appointmentIdParamsSchema.safeParse(request.params ?? {});

				if (!parsedParams.success) {
					reply.code(400);
					return {
						error: "VisitValidationError",
						message: "Не передан или некорректен идентификатор записи на приём.",
					};
				}
				const trimmedAppointmentId = parsedParams.data.appointmentId;

				const [row] = await tx
					.select()
					.from(visits)
					.where(
						and(
							eq(visits.appointmentId, trimmedAppointmentId),
							eq(visits.organizationId, orgId),
						),
					)
					.orderBy(visits.createdAt)
					.limit(1);
				const existing = row ?? null;

				const visit = existing
					? {
							id: existing.id,
							organizationId: existing.organizationId,
							patientId: existing.patientId,
							appointmentId: existing.appointmentId,
							status: existing.status,
							createdAt: existing.createdAt.toISOString(),
							updatedAt: existing.updatedAt.toISOString(),
						}
					: null;
				return { success: true, visit };
			},
		});

		defineTenantMutation(scope, {
			method: "POST",
			path: "/api/appointments/:appointmentId/visit",
			permission: "clinical.write",
			idempotency: "optional_header",
			authOptions: VISIT_OPEN_AUTH_OPTIONS,
			onHandlerError: (error, reply) => {
				sendVisitOpenError(error, reply);
				return true;
			},
			handler: async ({ organizationId: orgId, tx, req, reply }) => {
				const parsedParams = appointmentIdParamsSchema.safeParse(req.params ?? {});

				if (!parsedParams.success) {
					reply.code(400);
					return {
						error: "VisitValidationError",
						message:
							"Прием не открыт: не передана запись расписания. Откройте строку расписания и повторите.",
					};
				}
				const trimmedAppointmentId = parsedParams.data.appointmentId;

				const idempotencyKey = extractVisitOpenIdempotencyKey(req);
				if (idempotencyKey && !isValidUuid(idempotencyKey)) {
					reply.code(400);
					return {
						error: "InvalidIdempotencyKey",
						message:
							"Заголовок Idempotency-Key / X-Idempotency-Key должен содержать валидный UUID (рекомендуется UUIDv7)",
					};
				}

				if (idempotencyKey) {
					reply.header("Idempotency-Key", idempotencyKey);
				}

				const res = await openVisitForAppointmentInDb(orgId, trimmedAppointmentId, tx);
				const updatedAppointments = await tx
					.update(appointments)
					.set({ status: "in_treatment" })
					.where(
						and(
							eq(appointments.id, trimmedAppointmentId),
							eq(appointments.organizationId, orgId),
							inArray(appointments.status, ["planned", "confirmed", "arrived"]),
						),
					)
					.returning({ id: appointments.id });

				const responseBody = {
					success: true,
					created: res.created,
					visit: res.visit,
				};
				const responseCode = res.created ? 201 : 200;

				if (updatedAppointments.length > 0) {
					onTenantTxCommit(() => {
						wsBroker.broadcastToOrganization(orgId, {
							type: "APPOINTMENT_UPDATED",
							payload: {
								appointmentId: trimmedAppointmentId,
								visitId: res.visit.id,
								status: "in_treatment",
							},
						});
					});
				}

				reply.code(responseCode);
				return responseBody;
			},
		});
	});
}
