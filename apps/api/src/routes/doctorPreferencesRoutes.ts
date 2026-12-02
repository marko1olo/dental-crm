import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import {
	getDoctorPreferencesFromDb,
	saveDoctorPreferencesInDb,
} from "../db/doctorPreferencesQuery.js";

const getDoctorPreferencesQuerySchema = z
	.object({
		doctorId: z.string().trim().optional(),
	})
	.strict();

const putDoctorPreferencesBodySchema = z
	.object({
		preferences: z.record(z.unknown()),
		specialty: z.string().max(80).optional(),
		doctorId: z.string().uuid().optional().nullable(),
	})
	.strict();

const DOCTOR_PREFERENCES_AUTH = {
	requireStaffToken: true,
} as const;

export async function registerDoctorPreferencesRoutes(app: FastifyInstance) {
	/**
	 * GET /api/settings/doctor-preferences
	 * Reads doctor clinical preferences from PostgreSQL (127.0.0.1:5432).
	 * Ensures cross-device and remote workstation persistence.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/doctor-preferences",
		permission: { anyOf: ["clinical.read", "settings.read"] },
		authOptions: DOCTOR_PREFERENCES_AUTH,
		handler: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const parsedQuery = getDoctorPreferencesQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса настроек врача.",
					issues: parsedQuery.error.issues,
				});
			}
			const requestedDoctorId = parsedQuery.data.doctorId?.trim() || null;

			// IDOR защита (DEF-DOCPREF-01): врач может запрашивать только свои настройки,
			// если запрашивается чужой doctorId — требуется роль admin или owner.
			const isPrivileged = principal.role === "admin" || principal.role === "owner";
			if (
				requestedDoctorId &&
				principal.userId &&
				requestedDoctorId !== principal.userId &&
				!isPrivileged
			) {
				return reply.code(403).send({
					error: "Forbidden",
					message: "Доступ к индивидуальным клиническим настройкам других врачей ограничен.",
				});
			}

			const targetDoctorId = requestedDoctorId || principal.userId || null;

			const record = await getDoctorPreferencesFromDb(orgId, targetDoctorId, tx);
			if (!record) {
				return reply.send({
					preferences: null,
					specialty: "therapist",
					updatedAt: null,
				});
			}

			return reply.send({
				preferences: record.preferences,
				specialty: record.specialty,
				updatedAt: record.updatedAt.toISOString(),
			});
		},
	});

	/**
	 * PUT /api/settings/doctor-preferences
	 * Saves doctor clinical preferences (anesthesia, materials, 6-specialty presets, 043/u templates)
	 * directly to PostgreSQL (127.0.0.1:5432).
	 */
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/doctor-preferences",
		permission: { anyOf: ["clinical.write", "settings.write"] },
		authOptions: DOCTOR_PREFERENCES_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const parsed = putDoctorPreferencesBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Некорректный формат клинических настроек врача. Ожидается объект preferences.",
					issues: parsed.error.issues,
				});
			}

			const requestedDoctorId = parsed.data.doctorId?.trim() || null;

			// IDOR защита (DEF-DOCPREF-01): сохранять настройки чужого врача могут только admin и owner
			const isPrivileged = principal.role === "admin" || principal.role === "owner";
			if (
				requestedDoctorId &&
				principal.userId &&
				requestedDoctorId !== principal.userId &&
				!isPrivileged
			) {
				return reply.code(403).send({
					error: "Forbidden",
					message:
						"Изменение индивидуальных клинических настроек других врачей доступно только руководству.",
				});
			}

			const doctorId = requestedDoctorId || principal.userId || null;
			const specialty = parsed.data.specialty || "therapist";

			const saved = await saveDoctorPreferencesInDb(
				orgId,
				doctorId,
				parsed.data.preferences,
				specialty,
				tx,
			);

			return reply.send({
				success: true,
				preferences: saved.preferences,
				specialty: saved.specialty,
				updatedAt: saved.updatedAt.toISOString(),
			});
		},
	});
}
