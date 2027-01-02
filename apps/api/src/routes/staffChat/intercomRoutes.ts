import {
	INTERCOM_PRESETS,
	sendIntercomAckInputSchema,
	sendIntercomPingInputSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { patients } from "../../db/schema.js";
import {
	getStaffChannelBySlug,
	insertStaffMessage,
	recordIntercomAck,
} from "../../db/staffChatQuery.js";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
} from "../../security/permissionsModules/index.js";
import { TelegramBotHostingService } from "../../services/telegram/TelegramBotHostingService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { sendMappedStaffChatError } from "./schemasAndErrors.js";

const DOCTOR_SOS_REQUIRED_PERMISSIONS = [
	"clinical.write",
	"inventory.write",
	"schedule.write",
] as const;

export function registerStaffChatIntercomRoutes(app: FastifyInstance): void {
	const staffChatAuthOptions = {
		allowClinicTokenWithoutStaff: false,
		requireStaffToken: true,
	} as const;
	const staffChatPermission = {
		anyOf: ["communications.write", "clinical.write", "inventory.write"],
	} as const;

	/**
	 * POST /api/staff-chat/intercom-ping
	 * Быстрый вызов с кресла врача (Интерком).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/staff-chat/intercom-ping",
		permission: staffChatPermission,
		authOptions: staffChatAuthOptions,
		idempotency: "optional_header",
		onHandlerError: (error, reply) => {
			sendMappedStaffChatError(
				reply.request,
				reply,
				error,
				"Ошибка при выполнении вызова интеркома.",
			);
			return true;
		},
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const parsed = sendIntercomPingInputSchema.strict().safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Неверные параметры вызова интеркома.",
					details: parsed.error.issues,
				};
			}

			const preset = INTERCOM_PRESETS[parsed.data.presetKey];
			if (!preset) {
				reply.code(400);
				return {
					error: "UnknownPreset",
					message: "Неизвестный пресет интеркома.",
				};
			}

			if (parsed.data.targetAudience === "doctor_sos") {
				const overrides = await fetchRoleMatrixOverrides(organizationId, tx);
				const clinicalContext = {
					clinicalRole: principal.clinicalRole ?? null,
					canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
					isMedicalWorker: principal.isMedicalWorker,
				};
				const canTriggerDoctorSos = DOCTOR_SOS_REQUIRED_PERMISSIONS.some((perm) =>
					roleHasPermissionWithOverrides(principal.role, perm, overrides, clinicalContext),
				);
				if (!canTriggerDoctorSos) {
					reply.code(403);
					return {
						error: "PermissionDenied",
						message:
							"Экстренный вызов врача недоступен для этой роли. Обратитесь к врачу, ассистенту или администратору смены.",
					};
				}
			}

			let targetSlug = preset.channelSlug;
			if (parsed.data.targetAudience === "reception") {
				targetSlug = "reception";
			} else if (parsed.data.targetAudience === "dental_lab") {
				targetSlug = "lab_ztl";
			} else if (parsed.data.targetAudience === "doctor_sos") {
				targetSlug = "general";
			} else if (parsed.data.targetAudience === "all_assistants") {
				targetSlug = "intercom_assistants";
			}

			let verifiedPatient: { id: string; fullName: string } | null = null;
			if (parsed.data.patientId) {
				const [patientRow] = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(
						and(
							eq(patients.id, parsed.data.patientId),
							eq(patients.organizationId, organizationId),
						),
					)
					.limit(1);
				if (!patientRow) {
					reply.code(404);
					return {
						error: "PatientNotFound",
						message: "Указанный пациент не найден в текущей клинике.",
					};
				}
				verifiedPatient = patientRow;
			}

			const formatParams: Parameters<typeof preset.formatMessage>[0] = {};
			if (verifiedPatient) {
				formatParams.patientName = verifiedPatient.fullName;
			} else if (parsed.data.patientName) {
				formatParams.patientName = parsed.data.patientName;
			}
			if (parsed.data.cabinetNumber) formatParams.cabinetNumber = parsed.data.cabinetNumber;
			if (parsed.data.reason) formatParams.reason = parsed.data.reason;
			if (parsed.data.delayMinutes !== undefined) {
				formatParams.delayMinutes = parsed.data.delayMinutes;
			}
			if (parsed.data.orderNumber) formatParams.orderNumber = parsed.data.orderNumber;
			if (parsed.data.customNote) formatParams.customNote = parsed.data.customNote;
			const resolvedDocName = parsed.data.doctorName || principal.fullName;
			if (resolvedDocName) formatParams.doctorName = resolvedDocName;

			const messageText = preset.formatMessage(formatParams);
			const senderName = principal.fullName?.trim() || "";
			const senderRole = principal.role?.trim() || "";
			let urgency = parsed.data.urgency || preset.defaultUrgency;
			if (parsed.data.targetAudience === "doctor_sos") {
				urgency = "critical";
			}

			const patientAttachment = verifiedPatient
				? {
						patientId: verifiedPatient.id,
						fullName: verifiedPatient.fullName,
						cabinetNumber: parsed.data.cabinetNumber || null,
						doctorName: parsed.data.doctorName || principal.fullName || null,
					}
				: null;

			const channel = await getStaffChannelBySlug(organizationId, targetSlug, tx);
			if (!channel) {
				reply.code(404);
				return {
					error: "ChannelNotFound",
					message: `Канал интеркома #${targetSlug} не найден.`,
				};
			}

			const saved = await insertStaffMessage({
				organizationId,
				channelId: channel.id,
				senderUserId: principal.userId,
				senderName,
				senderRole,
				messageType: "intercom_ping",
				content: messageText,
				urgency,
				intercomPreset: preset.key,
				targetAudience: parsed.data.targetAudience || null,
				patientAttachment,
				metadata: {
					cabinetNumber: parsed.data.cabinetNumber,
					chairId: parsed.data.chairId,
					reason: parsed.data.reason,
					specialtyCategory: parsed.data.specialtyCategory,
					delayMinutes: parsed.data.delayMinutes,
					orderNumber: parsed.data.orderNumber,
					customNote: parsed.data.customNote,
				},
				tx,
			});

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "INTERCOM_PING",
					payload: {
						ping: saved,
						preset: {
							key: preset.key,
							label: preset.label,
							badge: preset.badge,
							urgency,
						},
					},
				});

				wsBroker.broadcastToOrganization(organizationId, {
					type: "STAFF_CHAT_MESSAGE",
					payload: saved,
				});

				void TelegramBotHostingService.dispatchIntercomPingToTelegramStaff({
					organizationId,
					messageId: saved.id,
					senderName,
					content: messageText,
					urgency,
					intercomPreset: preset.key,
					targetAudience: parsed.data.targetAudience ?? null,
				}).catch((tgErr) => {
					request.log.warn(
						{ tgErr, messageId: saved.id },
						"[Telegram] Не удалось отправить интерком-пуш сотрудникам в Telegram",
					);
				});
			});

			reply.code(201);
			return {
				message: saved,
				preset: preset.key,
				channelSlug: targetSlug,
			};
		},
	});

	/**
	 * POST /api/staff-chat/intercom-ack
	 * Двустороннее подтверждение вызова интеркома.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/staff-chat/intercom-ack",
		permission: staffChatPermission,
		authOptions: staffChatAuthOptions,
		idempotency: "optional_header",
		onHandlerError: (error, reply) => {
			sendMappedStaffChatError(
				reply.request,
				reply,
				error,
				"Ошибка при записи ответа на интерком-вызов.",
			);
			return true;
		},
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const userId = principal.userId;
			if (!userId) {
				reply.code(400);
				return {
					error: "UserRequired",
					message: "Для подтверждения интерком-вызова требуется сессия сотрудника.",
				};
			}
			const parsed = sendIntercomAckInputSchema.strict().safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Неверный формат подтверждения интеркома.",
					details: parsed.error.issues,
				};
			}

			const staffName = principal.fullName?.trim() || "";
			const staffRole = principal.role?.trim() || "";

			const ackParams: Parameters<typeof recordIntercomAck>[0] = {
				organizationId,
				messageId: parsed.data.messageId,
				staffId: userId,
				staffName,
				staffRole,
				ackType: parsed.data.ackType,
				tx,
				...(parsed.data.customComment !== undefined
					? { customComment: parsed.data.customComment }
					: {}),
			};
			const updatedMessage = await recordIntercomAck(ackParams);
			if (!updatedMessage) {
				reply.code(404);
				return {
					error: "MessageNotFound",
					message: "Сообщение интерком-вызова не найдено.",
				};
			}

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "INTERCOM_ACK",
					payload: {
						message: updatedMessage,
						ack: {
							staffId: userId,
							staffName,
							staffRole,
							ackType: parsed.data.ackType,
							customComment: parsed.data.customComment,
						},
					},
				});

				wsBroker.broadcastToOrganization(organizationId, {
					type: "STAFF_CHAT_MESSAGE_UPDATED",
					payload: updatedMessage,
				});
			});

			return { message: updatedMessage };
		},
	});
}
