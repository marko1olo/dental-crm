/**
 * manageCommunicationsTool.ts — Domain multiplexer for patient communication history,
 * templates, consent-checked outbox queue (`communicationOutbox`), campaigns,
 * patient imaging studies, and unassigned imaging inbox (`imagingStudies.bindingStatus = 'unassigned'`).
 *
 * Never bypasses consent records (`loadConsentsByPatient`) or `communicationOutbox`!
 * Outbound messaging and campaigns are HARD_LOCK actions (2-phase confirmation).
 */

import { and, desc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import {
	loadNonContactablePatients,
	type PatientNonContactableReason,
} from "../../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import {
	getAllTaskTicketsFromDb,
	setTaskTicketStatusByIdInDb,
} from "../../../db/patientTaskTicketsQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	communicationCampaigns,
	communicationEvents,
	communicationOutbox,
	communicationTemplates,
	imagingStudies,
	patients,
} from "../../../db/schema.js";
import { loadConsentsByPatient } from "../../../services/communications/consentLoader.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	buildConflictOutcome,
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	createMutationIdempotencyKey,
	readActionName,
	resolvePatientId,
} from "./domainToolGuards.js";

const READ_ACTIONS = new Set([
	"get_patient_history",
	"list_templates",
	"list_outbox_status",
	"list_patient_imaging",
	"list_unmatched_imaging",
	"list_clinical_tasks",
]);

const TOOL_NON_CONTACTABLE_REASONS: Readonly<Record<PatientNonContactableReason, string>> = {
	deceased: "Пациент умер — отправка сообщений запрещена.",
	merged: "Карта пациента объединена с другой — отправка сообщений запрещена.",
	blacklisted: "Пациент в чёрном списке — отправка сообщений запрещена.",
	archived: "Пациент в архиве — отправка сообщений запрещена.",
};

const HARD_LOCK_ACTIONS = new Set(["queue_message", "create_campaign", "bind_unmatched_imaging", "delete_study"]);

const CHANNEL_SCHEMA = z.enum(["phone", "sms", "whatsapp", "telegram", "email", "in_person", "vk", "max"]);

export const manageCommunicationsSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("get_patient_history"),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("list_templates"),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("upsert_template"),
		title: z.string().trim().min(2).max(160),
		channel: CHANNEL_SCHEMA,
		intent: z.enum([
			"appointment_confirmation",
			"payment_reminder",
			"post_visit_instruction",
			"recall",
			"document_ready",
			"imaging_review",
			"general",
		]).default("general"),
		body: z.string().trim().min(2).max(2000),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("queue_message"),
		patientId: z.string().uuid().optional(),
		channel: CHANNEL_SCHEMA,
		intent: z.enum([
			"appointment_confirmation",
			"payment_reminder",
			"post_visit_instruction",
			"recall",
			"document_ready",
			"imaging_review",
			"general",
		]).default("general"),
		scope: z.enum(["service", "marketing"]).default("service"),
		recipientAddress: z.string().trim().min(3).max(160).optional(),
		subject: z.string().trim().max(200).optional(),
		body: z.string().trim().min(2).max(2000),
		templateId: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("create_campaign"),
		title: z.string().trim().min(2).max(200),
		channel: CHANNEL_SCHEMA,
		templateId: z.string().uuid().optional(),
		scope: z.enum(["service", "marketing"]).default("marketing"),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_outbox_status"),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("list_patient_imaging"),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(40).default(20),
	}).strict(),
	z.object({
		action: z.literal("list_unmatched_imaging"),
		limit: z.number().int().min(1).max(40).default(20),
	}).strict(),
	z.object({
		action: z.literal("bind_unmatched_imaging"),
		studyId: z.string().uuid(),
		patientId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("delete_study"),
		studyId: z.string().uuid(),
		reason: z.string().trim().min(2).max(400).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_clinical_tasks"),
		patientId: z.string().uuid().optional(),
		status: z.enum(["pending", "in_progress", "completed", "cancelled"]).optional(),
		assignedToId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(60).default(25),
	}).strict(),
	z.object({
		action: z.literal("resolve_clinical_task"),
		taskId: z.string().uuid(),
		status: z.enum(["pending", "in_progress", "completed", "cancelled"]).default("completed"),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManageCommunicationsInput = z.infer<typeof manageCommunicationsSchema>;

export async function handleManageCommunications(
	args: ManageCommunicationsInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;

	if (
		args.action === "list_patient_imaging" ||
		args.action === "list_unmatched_imaging" ||
		args.action === "list_clinical_tasks"
	) {
		const permDenied = await checkToolPermissionWithOverrides(context, "clinical.read");
		if (permDenied) return permDenied;
	} else if (
		args.action === "bind_unmatched_imaging" ||
		args.action === "delete_study" ||
		args.action === "resolve_clinical_task"
	) {
		const permDenied = await checkToolPermissionWithOverrides(context, "clinical.write");
		if (permDenied) return permDenied;
	} else if (READ_ACTIONS.has(args.action)) {
		const permDenied = await checkToolPermissionWithOverrides(context, "communications.read");
		if (permDenied) return permDenied;
	} else {
		const permDenied = await checkToolPermissionWithOverrides(context, "communications.write");
		if (permDenied) return permDenied;
	}

	switch (args.action) {
		case "get_patient_history": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для истории переписки.");
			return withTenantReadCtx(orgId, async (tx) => {
				const rows = await tx
					.select()
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, orgId),
							eq(communicationEvents.patientId, patientId),
						),
					)
					.orderBy(desc(communicationEvents.createdAt))
					.limit(args.limit);
				return {
					success: true,
					patientId,
					count: rows.length,
					events: rows.map((e) => ({
						id: e.id,
						channel: e.channel,
						direction: e.direction,
						status: e.status,
						message: e.message,
						createdAt: e.createdAt.toISOString(),
					})),
					message: `Сообщений и звонков в истории: ${rows.length}.`,
				};
			});
		}

		case "list_templates": {
			return withTenantReadCtx(orgId, async (tx) => {
				const rows = await tx
					.select()
					.from(communicationTemplates)
					.where(eq(communicationTemplates.organizationId, orgId))
					.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					templates: rows,
					message: `Шаблонов сообщений: ${rows.length}.`,
				};
			});
		}

		case "upsert_template": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`сохранение шаблона сообщения «${args.title}»`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [created] = await tx
					.insert(communicationTemplates)
					.values({
						organizationId: orgId,
						title: args.title,
						channel: args.channel,
						intent: args.intent,
						audienceRole: "patient",
						body: args.body,
						isActive: true,
					})
					.returning();
				return {
					success: true,
					template: created,
					message: `Шаблон сообщения «${args.title}» сохранён.`,
				};
			});
		}

		case "queue_message": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для постановки сообщения в очередь.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`постановка сообщения в очередь отправки (${args.channel}, ${args.scope})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id, phone: patients.phone, email: patients.email, fullName: patients.fullName })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");

				const restrictions = await loadNonContactablePatients(tx, orgId, [patientId]);
				const restriction = restrictions.get(patientId);
				if (restriction) {
					return buildConflictOutcome(TOOL_NON_CONTACTABLE_REASONS[restriction]);
				}

				if (args.scope === "marketing") {
					const consentMap = await loadConsentsByPatient(orgId, [patientId], tx);
					const records = consentMap.get(patientId) ?? [];
					const optedIn = records.some(
						(r) =>
							r.scope === "marketing" &&
							(r.channel === args.channel || r.channel === "sms") &&
							r.state === "granted",
					);
					if (!optedIn) {
						return buildConflictOutcome(
							"У пациента нет действующего согласия на маркетинговые сообщения по выбранному каналу.",
						);
					}
				}

				const recipient =
					args.recipientAddress ??
					(args.channel === "email" ? pat.email : pat.phone);
				if (!recipient) {
					return buildValidationOutcome("У пациента не указан контакт (телефон или почта) для этого канала.");
				}

				const dedupeKey = createMutationIdempotencyKey();
				const [queued] = await tx
					.insert(communicationOutbox)
					.values({
						organizationId: orgId,
						patientId,
						templateId: args.templateId ?? null,
						channel: args.channel,
						intent: args.intent,
						scope: args.scope,
						recipientAddress: recipient,
						subject: args.subject ?? null,
						body: args.body,
						status: "queued",
						dedupeKey,
					})
					.returning();
				return {
					success: true,
					patientId,
					outboxId: queued?.id,
					status: queued?.status ?? "queued",
					channel: args.channel,
					dedupeKey,
					message: `Сообщение пациенту «${pat.fullName}» поставлено в очередь отправки (${args.channel}).`,
				};
			});
		}

		case "create_campaign": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание рассылки «${args.title}» (${args.channel})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [created] = await tx
					.insert(communicationCampaigns)
					.values({
						organizationId: orgId,
						title: args.title,
						channel: args.channel,
						templateId: args.templateId ?? null,
						scope: args.scope,
						status: "draft",
						createdByUserId: context.userId ?? null,
					})
					.returning();
				return {
					success: true,
					campaign: created,
					message: `Черновик рассылки «${args.title}» создан.`,
				};
			});
		}

		case "list_outbox_status": {
			return withTenantReadCtx(orgId, async (tx) => {
				const conds = [eq(communicationOutbox.organizationId, orgId)];
				if (args.patientId) conds.push(eq(communicationOutbox.patientId, args.patientId));
				const rows = await tx
					.select({
						id: communicationOutbox.id,
						patientId: communicationOutbox.patientId,
						channel: communicationOutbox.channel,
						status: communicationOutbox.status,
						deliveredAt: communicationOutbox.deliveredAt,
						sentAt: communicationOutbox.sentAt,
						receiptDetail: communicationOutbox.receiptDetail,
						createdAt: communicationOutbox.createdAt,
					})
					.from(communicationOutbox)
					.where(and(...conds))
					.orderBy(desc(communicationOutbox.createdAt))
					.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					items: rows.map((r) => ({
						...r,
						deliveredAt: r.deliveredAt ? r.deliveredAt.toISOString() : null,
						sentAt: r.sentAt ? r.sentAt.toISOString() : null,
						createdAt: r.createdAt.toISOString(),
					})),
					message: `В журнале отправки сообщений: ${rows.length}.`,
				};
			});
		}

		case "list_patient_imaging": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для просмотра снимков.");
			return withTenantReadCtx(orgId, async (tx) => {
				const rows = await tx
					.select({
						id: imagingStudies.id,
						kind: imagingStudies.kind,
						modality: imagingStudies.modality,
						title: imagingStudies.title,
						toothCode: imagingStudies.toothCode,
						capturedAt: imagingStudies.capturedAt,
						bindingStatus: imagingStudies.bindingStatus,
					})
					.from(imagingStudies)
					.where(
						and(
							eq(imagingStudies.organizationId, orgId),
							eq(imagingStudies.patientId, patientId),
						),
					)
					.orderBy(desc(imagingStudies.capturedAt))
					.limit(args.limit);
				return {
					success: true,
					patientId,
					count: rows.length,
					studies: rows.map((s) => ({ ...s, capturedAt: s.capturedAt.toISOString() })),
					message: `Найдено снимков и исследований: ${rows.length}.`,
				};
			});
		}

		case "list_unmatched_imaging": {
			return withTenantReadCtx(orgId, async (tx) => {
				const rows = await tx
					.select({
						id: imagingStudies.id,
						kind: imagingStudies.kind,
						modality: imagingStudies.modality,
						title: imagingStudies.title,
						dicomPatientName: imagingStudies.dicomPatientName,
						dicomBirthDate: imagingStudies.dicomBirthDate,
						bindingStatus: imagingStudies.bindingStatus,
						bindingConfidence: imagingStudies.bindingConfidence,
						capturedAt: imagingStudies.capturedAt,
					})
					.from(imagingStudies)
					.where(
						and(
							eq(imagingStudies.organizationId, orgId),
							or(
								isNull(imagingStudies.patientId),
								eq(imagingStudies.bindingStatus, "unassigned"),
							),
						),
					)
					.orderBy(desc(imagingStudies.capturedAt))
					.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					unmatchedStudies: rows.map((s) => ({ ...s, capturedAt: s.capturedAt.toISOString() })),
					message: `Непривязанных снимков во входящих: ${rows.length}.`,
				};
			});
		}

		case "bind_unmatched_imaging": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"привязка непривязанного снимка к карте пациента",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(and(eq(patients.id, args.patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const [updated] = await tx
					.update(imagingStudies)
					.set({
						patientId: pat.id,
						bindingStatus: "confirmed",
						bindingConfidence: 100,
					})
					.where(
						and(
							eq(imagingStudies.id, args.studyId),
							eq(imagingStudies.organizationId, orgId),
						),
					)
					.returning({
						id: imagingStudies.id,
						title: imagingStudies.title,
						bindingStatus: imagingStudies.bindingStatus,
					});
				if (!updated) return buildNotFoundOutcome("Снимок не найден в текущей клинике.");
				return {
					success: true,
					patientId: pat.id,
					study: updated,
					message: `Снимок «${updated.title}» привязан к карте «${pat.fullName}».`,
				};
			});
		}

		case "delete_study": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"удаление ошибочно загруженного снимка",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const deleted = await tx
					.delete(imagingStudies)
					.where(
						and(
							eq(imagingStudies.id, args.studyId),
							eq(imagingStudies.organizationId, orgId),
						),
					)
					.returning({ id: imagingStudies.id, title: imagingStudies.title });
				if (deleted.length === 0) {
					return buildNotFoundOutcome("Снимок не найден в текущей клинике.");
				}
				return {
					success: true,
					deletedStudyId: args.studyId,
					message: `Снимок «${deleted[0]?.title ?? args.studyId}» удалён.`,
				};
			});
		}

		case "list_clinical_tasks": {
			return withTenantReadCtx(orgId, async (tx) => {
				const filters: {
					patientId?: string;
					status?: "pending" | "in_progress" | "completed" | "cancelled";
					assignedToId?: string;
				} = {};
				if (args.patientId) filters.patientId = args.patientId;
				if (args.status) filters.status = args.status;
				if (args.assignedToId) filters.assignedToId = args.assignedToId;
				const tasks = await getAllTaskTicketsFromDb(orgId, filters, tx);
				const sliced = tasks.slice(0, args.limit);
				return {
					success: true,
					count: sliced.length,
					totalCount: tasks.length,
					tasks: sliced,
					message: `Найдено задач клиники: ${sliced.length}.`,
				};
			});
		}

		case "resolve_clinical_task": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`обновление статуса задачи клиники на «${args.status}»`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const updated = await setTaskTicketStatusByIdInDb(
					orgId,
					args.taskId,
					args.status,
					tx,
				);
				if (!updated) return buildNotFoundOutcome("Задача не найдена в текущей клинике.");
				return {
					success: true,
					task: updated,
					message: `Статус задачи «${updated.title}» изменён на «${updated.status}».`,
				};
			});
		}
	}
}

export const manageCommunicationsTool: DentalToolEntry<typeof manageCommunicationsSchema> = {
	name: "manage_communications",
	description:
		"Коммуникации и снимки: история переписки, шаблоны, очередь сообщений (с проверкой согласий), рассылки, статусы доставки, снимки пациента и привязка непривязанных исследований.",
	titleRu: "Управление связью, рассылками и входящими снимками",
	schema: manageCommunicationsSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_communications",
		"История переписки, шаблоны, очередь отправки с проверкой согласий, рассылки, снимки пациента и привязка непривязанных исследований.",
		manageCommunicationsSchema,
	),
	handler: handleManageCommunications,
};
