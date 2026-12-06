import {
	dlpPatientIdParamsSchema,
	maskDlpPhoneNumber,
	revealPhoneRequestSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { dlpPhoneRevealLogs, patients } from "../../db/schema.js";
import {
	evaluateForeignPatientAccess,
	persistIncidentAndNotifyOwnerAsync,
} from "../../services/sec6/index.js";
import { TelephonyGatewayService } from "../../services/telephony/telephonyGatewayService.js";
import { normalizePhoneNumber } from "../../services/telephony/telephonySecurity.js";

export async function registerPatientRevealPhoneRoutes(app: FastifyInstance): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/patients/:id/reveal-phone",
		permission: "patients.read",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		paramsSchema: dlpPatientIdParamsSchema,
		bodySchema: revealPhoneRequestSchema,
		handler: async ({
			organizationId,
			principal,
			params,
			body,
			runReadTx,
			runWriteTx,
			request,
			reply,
		}) => {
			if (!organizationId || !principal?.userId) {
				return reply.code(401).send({
					error: "StaffAuthRequired",
					message: "Требуется авторизация сотрудника клиники.",
				});
			}
			const actorUserId = principal.userId;
			const ipAddress = request.ip ?? null;
			const rawUa = request.headers["user-agent"];
			const userAgent = typeof rawUa === "string" ? rawUa : null;

			const readCheck = await runReadTx(async (tx) => {
				const [patient] = await tx
					.select({
						id: patients.id,
						fullName: patients.fullName,
						phone: patients.phone,
					})
					.from(patients)
					.where(and(eq(patients.id, params.id), eq(patients.organizationId, organizationId)))
					.limit(1);

				if (!patient) {
					return { found: false as const };
				}

				const guard = await evaluateForeignPatientAccess({
					organizationId,
					principal,
					patientId: params.id,
					ipAddress,
					userAgent,
					tx,
					source: "reveal_phone",
				});

				return {
					found: true as const,
					patient,
					guard,
				};
			});

			if (!readCheck.found) {
				return reply.code(404).send({
					error: "NotFound",
					message: "Пациент не найден.",
				});
			}

			if (!readCheck.guard.allowed) {
				if (readCheck.guard.incidentToPersist) {
					await persistIncidentAndNotifyOwnerAsync(readCheck.guard.incidentToPersist);
				}
				return reply.code(429).send({
					error: readCheck.guard.errorCode,
					message: readCheck.guard.message,
					ownScheduleUnaffected: true,
				});
			}

			const { patient, guard } = readCheck;
			const isClickToCall = body.mode === "click_to_call" || body.reason === "click_to_call";

			await runWriteTx(async (tx) => {
				await tx.insert(dlpPhoneRevealLogs).values({
					organizationId,
					clinicId: body.clinicId ?? null,
					actorUserId,
					patientId: patient.id,
					reason: body.reason,
					wasInActorSchedule: guard.wasInActorSchedule,
					ipAddress,
				});

				await recordAuditEventInDb(
					organizationId,
					{
						entityType: "patient_phone_reveal",
						entityId: patient.id,
						action: isClickToCall ? "click_to_call" : "reveal",
						reason: `reason=${body.reason};inSchedule=${String(guard.wasInActorSchedule)}`,
						actorUserId,
					},
					tx,
				);
			});

			const phoneMasked = maskDlpPhoneNumber(patient.phone);

			if (isClickToCall) {
				const normalizedPhone = patient.phone
					? normalizePhoneNumber(patient.phone)
					: { isValid: false as const, raw: "", cleanDigits: "", e164: "", national10: "" };

				if (!normalizedPhone.isValid) {
					return reply.code(200).send({
						ok: true,
						patientId: patient.id,
						phone: null,
						phoneMasked,
						phoneRevealed: false,
						clickToCallInitiated: false,
						callId: null,
						wasInActorSchedule: guard.wasInActorSchedule,
						reason: body.reason,
					});
				}

				const outbound = await TelephonyGatewayService.initiateOutboundCall({
					organizationId,
					callerPhone: normalizedPhone,
					patientId: patient.id,
					patientName: patient.fullName,
					logger: request.log,
				});

				return reply.code(200).send({
					ok: true,
					patientId: patient.id,
					phone: null,
					phoneMasked,
					phoneRevealed: false,
					clickToCallInitiated: outbound.dispatched,
					callId: outbound.callId,
					wasInActorSchedule: guard.wasInActorSchedule,
					reason: body.reason,
				});
			}

			return reply.code(200).send({
				ok: true,
				patientId: patient.id,
				phone: patient.phone ?? null,
				phoneMasked,
				phoneRevealed: true,
				clickToCallInitiated: false,
				callId: null,
				wasInActorSchedule: guard.wasInActorSchedule,
				reason: body.reason,
			});
		},
	});
}
