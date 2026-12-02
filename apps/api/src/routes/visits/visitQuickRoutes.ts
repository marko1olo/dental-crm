import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	defineStreamRoute,
	type TenantTxRunner,
	type VerifiedPrincipal,
} from "../../core/routeFactories.js";
import { createPatientInDb } from "../../db/patientsQuery.js";
import { createAppointmentInDb } from "../../db/appointmentsQuery.js";
import { openVisitForAppointmentInDb } from "../../db/visitsQuery.js";
import { resolveDefaultChairForCreate } from "../appointments/queries/appointmentDefaults.js";

const VISIT_QUICK_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

function readRecordString(obj: unknown, key: string): string {
	if (typeof obj !== "object" || obj === null) return "";
	const value = Reflect.get(obj, key);
	return typeof value === "string" ? value : "";
}

function isOverlapError(error: unknown): boolean {
	const cause =
		typeof error === "object" && error !== null
			? Reflect.get(error, "cause")
			: undefined;
	const code = readRecordString(error, "code") || readRecordString(cause, "code");
	const msg = readRecordString(error, "message") || readRecordString(cause, "message");
	const cstr =
		readRecordString(error, "constraint") ||
		readRecordString(cause, "constraint") ||
		readRecordString(error, "constraint_name") ||
		readRecordString(cause, "constraint_name");
	return (
		code === "23P01" ||
		cstr.includes("overlap_excl") ||
		msg.includes("23P01") ||
		msg.includes("exclusion constraint") ||
		msg.includes("overlap_excl") ||
		msg.includes("уже есть запись") ||
		msg.includes("уже занято")
	);
}

export function registerVisitQuickRoutes(app: FastifyInstance) {
	const quickVisitHandler = async (
		principal: VerifiedPrincipal | null,
		orgId: string,
		runWriteTx: TenantTxRunner,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const doctorUserId = principal?.userId ?? request.user?.id;

		if (!doctorUserId) {
			reply.code(400);
			return {
				error: "QuickVisitValidationError",
				message: "Не удалось определить врача",
			};
		}

		const startsAt = new Date().toISOString();
		const endsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
		try {
			const txResult = await runWriteTx(async (tx) => {
				const chairId = await resolveDefaultChairForCreate(tx, orgId);
				if (!chairId) {
					return { kind: "no_chair" as const };
				}

				const patient = await createPatientInDb(
					orgId,
					{
						fullName: "Быстрый прием",
						isAnonymous: false,
						phone: null,
						birthDate: null,
					},
					tx,
				);

				const appointment = await createAppointmentInDb(
					orgId,
					{
						patientId: patient.id,
						doctorUserId,
						chairId,
						status: "in_treatment",
						startsAt,
						endsAt,
						reason: "Быстрый прием",
						comment: null,
						assistantUserId: null,
					},
					tx,
				);

				await openVisitForAppointmentInDb(orgId, appointment.id, tx);

				return {
					kind: "created" as const,
					patientId: patient.id,
					appointmentId: appointment.id,
				};
			});

			if (txResult.kind === "no_chair") {
				reply.code(400);
				return {
					error: "QuickVisitValidationError",
					message: "В клинике не настроены активные кресла",
				};
			}

			reply.code(201);
			return {
				patientId: txResult.patientId,
				appointmentId: txResult.appointmentId,
			};
		} catch (error: unknown) {
			if (isOverlapError(error)) {
				return reply.code(409).send({
					code: "CHAIR_OVERBOOKING_COLLISION",
					reason: "resource_overlap",
					message: "Выбранное кресло или врач уже заняты в это время.",
				});
			}
			throw error;
		}
	};

	const quickVisitRouteSchema: Record<string, unknown> = {
		description:
			"Fast visit creation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
				organizationid: { type: "string" },
				"x-organization-id": { type: "string" },
			},
		},
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/visits/quick",
		permission: "clinical.write",
		authOptions: VISIT_QUICK_AUTH_OPTIONS,
		schema: quickVisitRouteSchema,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) =>
			quickVisitHandler(principal, organizationId, runWriteTx, request, reply),
	});
}
