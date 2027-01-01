import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
	defineTenantMutation,
	type VerifiedPrincipal,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import { organizations, users } from "../../db/schema.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import { createPatientInDb } from "../../db/patientsQuery.js";
import { createAppointmentInDb } from "../../db/appointmentsQuery.js";
import { openVisitForAppointmentInDb } from "../../db/visitsQuery.js";
import { resolveDefaultChairForCreate } from "../appointments/queries/appointmentDefaults.js";
import { isBookableClinician } from "../publicBooking/slotAvailabilityEngine.js";

const quickVisitBodySchema = z
	.object({
		chairId: z.string().uuid("Некорректный идентификатор кабинета").optional(),
		durationMinutes: z.number().int().min(5).max(480).optional(),
	})
	.strict();

async function resolveDefaultVisitDurationMinutes(
	tx: TenantDb,
	orgId: string,
): Promise<number | null> {
	const [org] = await tx
		.select({
			clinicSchedule: organizations.clinicSchedule,
			workspaceFeatureFlags: organizations.workspaceFeatureFlags,
		})
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);
	if (!org) return null;
	const sched = toPlainRecord(org.clinicSchedule);
	if (
		typeof sched.defaultVisitMinutes === "number" &&
		Number.isFinite(sched.defaultVisitMinutes) &&
		sched.defaultVisitMinutes >= 5 &&
		sched.defaultVisitMinutes <= 480
	) {
		return Math.round(sched.defaultVisitMinutes);
	}
	const flags = toPlainRecord(org.workspaceFeatureFlags);
	if (
		typeof flags.defaultVisitMinutes === "number" &&
		Number.isFinite(flags.defaultVisitMinutes) &&
		flags.defaultVisitMinutes >= 5 &&
		flags.defaultVisitMinutes <= 480
	) {
		return Math.round(flags.defaultVisitMinutes);
	}
	return null;
}

const VISIT_QUICK_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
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
		tx: TenantDb,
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

		const parsedBody = quickVisitBodySchema.safeParse(request.body ?? {});
		if (!parsedBody.success) {
			reply.code(400);
			return {
				error: "QuickVisitValidationError",
				message:
					parsedBody.error.issues[0]?.message ??
					"Некорректные параметры быстрого приёма.",
			};
		}

		const [doctorRow] = await tx
			.select({
				id: users.id,
				role: users.role,
				specialties: users.specialties,
				isActive: users.isActive,
				isMedicalWorker: users.isMedicalWorker,
			})
			.from(users)
			.where(and(eq(users.organizationId, orgId), eq(users.id, doctorUserId)))
			.limit(1);
		const [orgForDoctor] = await tx
			.select({ clinicMode: organizations.clinicMode })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		const isPracticingOwner =
			doctorRow?.role === "owner" && doctorRow.isMedicalWorker === true;
		if (
			!doctorRow ||
			!doctorRow.isActive ||
			doctorRow.isMedicalWorker === false ||
			(!isPracticingOwner &&
				!isBookableClinician(doctorRow.role, orgForDoctor?.clinicMode, doctorRow.specialties))
		) {
			reply.code(403);
			return {
				error: "DoctorRoleRequired",
				message: "Быстрый приём может открыть только активный практикующий врач.",
			};
		}

		const configuredDuration =
			parsedBody.data.durationMinutes ??
			(await resolveDefaultVisitDurationMinutes(tx, orgId));
		if (configuredDuration === null) {
			reply.code(409);
			return {
				error: "ScheduleDurationNotConfigured",
				message:
					"Укажите длительность быстрого приёма или задайте стандартную длительность в настройках клиники.",
			};
		}

		const startMs = Date.now();
		const startsAt = new Date(startMs).toISOString();
		const endsAt = new Date(startMs + configuredDuration * 60 * 1000).toISOString();
		const chairId =
			parsedBody.data.chairId ?? (await resolveDefaultChairForCreate(tx, orgId));
		if (!chairId) {
			reply.code(409);
			return {
				error: "NoActiveChair",
				message: "В клинике не настроены активные кабинеты. Добавьте кабинет в настройках.",
			};
		}

		const patient = await createPatientInDb(
			orgId,
			{
				fullName: "Быстрый приём",
				isAnonymous: true,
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
				reason: "Быстрый приём",
				comment: null,
				assistantUserId: null,
			},
			tx,
		);

		await openVisitForAppointmentInDb(orgId, appointment.id, tx);

		reply.code(201);
		return {
			patientId: patient.id,
			appointmentId: appointment.id,
		};
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/quick",
		permission: "clinical.write",
		idempotency: "optional_header",
		authOptions: VISIT_QUICK_AUTH_OPTIONS,
		onHandlerError: (error, reply) => {
			if (isOverlapError(error)) {
				reply.code(409).send({
					code: "CHAIR_OVERBOOKING_COLLISION",
					reason: "resource_overlap",
					message: "Выбранное кресло или врач уже заняты в это время.",
				});
				return true;
			}
			return false;
		},
		handler: async ({ principal, organizationId, tx, req, reply }) =>
			quickVisitHandler(principal, organizationId, tx, req, reply),
	});
}
