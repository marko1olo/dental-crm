import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { MessageTemplateEngine } from "../../services/communications/MessageTemplateEngine.js";
import {
	checkChannelFit,
	communicationTemplateVariables,
	renderTemplate,
	validateTemplateBody,
} from "../../services/communications/templateEngine/templateRenderer.js";
import {
	insertTemplate,
	saveSettingsRow,
	updateTemplateRow,
	upsertPatientConsents,
} from "./outboxDispatcher.js";
import {
	fetchActiveReminderTemplate,
	fetchPatientConsents,
	fetchSettings,
	fetchTemplateById,
	fetchTemplateList,
	findPatientById,
} from "./outboxQueries.js";
import {
	consentUpdateSchema,
	previewSchema,
	settingsSchema,
	templateCreateSchema,
	templateUpdateSchema,
	validationError,
} from "./types.js";

const templateIdParamsSchema = z
	.object({
		templateId: z.string().trim().min(1),
	})
	.strict();

const patientIdParamsSchema = z
	.object({
		patientId: z.string().trim().min(1),
	})
	.strict();

export async function registerTemplateAndSettingsRoutes(app: FastifyInstance) {
	const outboxAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	};

	// ─── Справочник переменных ────────────────────────────────────────────────

	defineTenantQuery(app, {
		path: "/api/communications/variables",
		permission: "communications.read",
		authOptions: outboxAuthOptions,
		handler: async () => ({ variables: communicationTemplateVariables }),
	});

	// ─── Шаблоны ──────────────────────────────────────────────────────────────

	defineTenantQuery(app, {
		path: "/api/communications/templates",
		permission: "communications.read",
		authOptions: outboxAuthOptions,
		handler: async ({ organizationId }) => {
			const templates = await fetchTemplateList(organizationId);
			return { templates };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/templates",
		permission: "communications.write",
		authOptions: outboxAuthOptions,
		idempotency: "optional_header",
		execute: async ({ organizationId, request, reply }) => {
			const parsed = templateCreateSchema.safeParse(request.body);
			if (!parsed.success) {
				return validationError(reply, [
					"Проверьте название, канал, назначение и текст шаблона.",
				]);
			}

			const validation = validateTemplateBody(parsed.data.body, {
				allowPhi: parsed.data.allowPhi,
			});
			if (!validation.ok) return validationError(reply, validation.problems);

			if (!parsed.data.allowPhi) {
				const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(
					parsed.data.body,
				);
				if (secrecy.hasLeak) {
					return reply.code(422).send({
						error: "MedicalSecrecyViolation",
						message: `Шаблон не может содержать сведения о здоровье, диагнозах или зубах (152-ФЗ / 323-ФЗ ст. 13): ${secrecy.reasons.join("; ")}`,
						detectedTerms: secrecy.detectedTerms,
					});
				}
			}

			const fit = checkChannelFit(parsed.data.channel, parsed.data.body);
			if (!fit.ok) return validationError(reply, fit.problems);

			const created = await insertTemplate({
				organizationId,
				clinicId: parsed.data.clinicId ?? null,
				title: parsed.data.title,
				channel: parsed.data.channel,
				intent: parsed.data.intent,
				audienceRole: parsed.data.audienceRole,
				body: parsed.data.body,
				variables: validation.variables,
				isActive: parsed.data.isActive,
			});

			return reply.code(201).send({ template: created, sms: fit.sms });
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/communications/templates/:templateId",
		permission: "communications.write",
		authOptions: outboxAuthOptions,
		idempotency: "optional_header",
		execute: async ({ organizationId, request, reply }) => {
			const paramsParsed = templateIdParamsSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return validationError(reply, ["Не указан шаблон."]);
			}
			const { templateId } = paramsParsed.data;

			const parsed = templateUpdateSchema.safeParse(request.body);
			if (!parsed.success)
				return validationError(reply, ["Проверьте изменяемые поля шаблона."]);

			const existing = await fetchTemplateById(organizationId, templateId);
			if (!existing) {
				return reply.code(404).send({
					error: "TemplateNotFound",
					message: "Шаблон не найден в этой клинике.",
				});
			}

			const nextBody = parsed.data.body ?? existing.body;
			const nextChannel = parsed.data.channel ?? existing.channel;
			const validation = validateTemplateBody(nextBody, {
				allowPhi: parsed.data.allowPhi,
			});
			if (!validation.ok) return validationError(reply, validation.problems);

			if (!parsed.data.allowPhi) {
				const secrecy = MessageTemplateEngine.detectMedicalSecrecyLeaks(nextBody);
				if (secrecy.hasLeak) {
					return reply.code(422).send({
						error: "MedicalSecrecyViolation",
						message: `Шаблон не может содержать сведения о здоровье, диагнозах или зубах (152-ФЗ / 323-ФЗ ст. 13): ${secrecy.reasons.join("; ")}`,
						detectedTerms: secrecy.detectedTerms,
					});
				}
			}

			const fit = checkChannelFit(nextChannel, nextBody);
			if (!fit.ok) return validationError(reply, fit.problems);

			const updated = await updateTemplateRow({
				organizationId,
				templateId,
				title: parsed.data.title ?? existing.title,
				channel: nextChannel,
				intent: parsed.data.intent ?? existing.intent,
				audienceRole: parsed.data.audienceRole ?? existing.audienceRole,
				body: nextBody,
				variables: validation.variables,
				isActive: parsed.data.isActive ?? existing.isActive,
				clinicId:
					parsed.data.clinicId === undefined
						? existing.clinicId
						: parsed.data.clinicId,
			});

			if (!updated) {
				return reply.code(404).send({
					error: "TemplateNotFound",
					message: "Шаблон не найден в этой клинике.",
				});
			}

			return { template: updated, sms: fit.sms };
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/communications/templates/preview",
		permission: "communications.read",
		authOptions: outboxAuthOptions,
		handler: async ({ principal, request, reply }) => {
			const parsed = previewSchema.safeParse(request.body);
			if (!parsed.success)
				return validationError(reply, [
					"Проверьте текст шаблона и значения переменных.",
				]);

			if (parsed.data.allowPhi) {
				const staffRole = principal.userId
					? principal.role
					: (request.user?.role ?? null);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal.clinicalRole ?? null,
					canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
					isMedicalWorker: principal.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.phi.preview",
						role: staffRole,
						message: `Отказ в предпросмотре медицинских сведений (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
					});
				}
			}

			const rendered = renderTemplate(parsed.data.body, parsed.data.values, {
				allowPhi: parsed.data.allowPhi,
				allowEmptyValues: true,
			});
			if (!rendered.ok) {
				return reply.code(400).send({
					error: "TemplateRenderError",
					message: rendered.problems.join(" "),
					problems: rendered.problems,
					unknownVariables: rendered.unknownVariables,
				});
			}

			const fit = checkChannelFit(parsed.data.channel, rendered.text);
			return {
				text: rendered.text,
				usedVariables: rendered.usedVariables,
				channel: parsed.data.channel,
				fits: fit.ok,
				problems: fit.problems,
				length: fit.length,
				limit: fit.limit,
				sms: fit.sms,
			};
		},
	});

	// ─── Настройки рассылки ───────────────────────────────────────────────────

	defineTenantQuery(app, {
		path: "/api/communications/settings",
		permission: "communications.read",
		authOptions: outboxAuthOptions,
		handler: async ({ organizationId }) => ({
			settings: await fetchSettings(organizationId),
		}),
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/communications/settings",
		permission: "communications.write",
		authOptions: outboxAuthOptions,
		idempotency: "optional_header",
		execute: async ({ organizationId, request, reply }) => {
			const parsed = settingsSchema.safeParse(request.body);
			if (!parsed.success)
				return validationError(reply, ["Проверьте значения настроек рассылки."]);

			const current = await fetchSettings(organizationId);
			const next = {
				timezone: parsed.data.timezone ?? current.timezone,
				quietHoursStartMinute:
					parsed.data.quietHoursStartMinute ?? current.quietHoursStartMinute,
				quietHoursEndMinute:
					parsed.data.quietHoursEndMinute ?? current.quietHoursEndMinute,
				deferServiceInQuietHours:
					parsed.data.deferServiceInQuietHours ??
					current.deferServiceInQuietHours,
				blockMarketingInQuietHours:
					parsed.data.blockMarketingInQuietHours ??
					current.blockMarketingInQuietHours,
				dailyLimitPerPatient:
					parsed.data.dailyLimitPerPatient ?? current.dailyLimitPerPatient,
				maxAttempts: parsed.data.maxAttempts ?? current.maxAttempts,
				retryBaseSeconds:
					parsed.data.retryBaseSeconds ?? current.retryBaseSeconds,
				retryMaxSeconds: parsed.data.retryMaxSeconds ?? current.retryMaxSeconds,
				channelFallbackJson: JSON.stringify(
					parsed.data.channelFallback ?? current.channelFallback,
				),
				appointmentReminderEnabled:
					parsed.data.appointmentReminderEnabled ??
					current.appointmentReminderEnabled,
				appointmentReminderLeadHoursJson: JSON.stringify(
					parsed.data.appointmentReminderLeadHours ??
						current.appointmentReminderLeadHours,
				),
				appointmentReminderWindowMinutes:
					parsed.data.appointmentReminderWindowMinutes ??
					current.appointmentReminderWindowMinutes,
			};

			if (next.retryMaxSeconds < next.retryBaseSeconds) {
				return validationError(reply, [
					"Потолок паузы между попытками меньше её начального значения.",
				]);
			}

			if (
				next.appointmentReminderEnabled &&
				!current.appointmentReminderEnabled
			) {
				const reminderTemplate = await fetchActiveReminderTemplate(organizationId);
				if (!reminderTemplate) {
					return validationError(reply, [
						"Нет активного шаблона с назначением «Подтверждение приёма» — напоминания отправлять нечем.",
						"Создайте шаблон для нужного канала и включите напоминания снова.",
					]);
				}
			}

			await saveSettingsRow(organizationId, next);

			return {
				settings: await fetchSettings(organizationId),
			};
		},
	});

	// ─── Согласия пациента ────────────────────────────────────────────────────

	defineTenantQuery(app, {
		path: "/api/communications/consents/:patientId",
		permission: "communications.read",
		authOptions: outboxAuthOptions,
		handler: async ({ organizationId, request, reply }) => {
			const paramsParsed = patientIdParamsSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return validationError(reply, ["Не указан пациент."]);
			}
			const { patientId } = paramsParsed.data;

			const rows = await fetchPatientConsents(organizationId, patientId);

			return {
				patientId,
				defaults: { service: "granted", marketing: "revoked" },
				consents: rows.map((row) => ({
					channel: row.channel,
					scope: row.scope,
					state: row.state,
					source: row.source,
					evidence: row.evidence,
					decidedAt: row.decidedAt,
				})),
			};
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/communications/consents/:patientId",
		permission: "communications.write",
		authOptions: outboxAuthOptions,
		idempotency: "optional_header",
		execute: async ({ organizationId, request, reply }) => {
			const paramsParsed = patientIdParamsSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return validationError(reply, ["Не указан пациент."]);
			}
			const { patientId } = paramsParsed.data;

			const parsed = consentUpdateSchema.safeParse(request.body);
			if (!parsed.success)
				return validationError(reply, ["Проверьте список согласий."]);

			const patient = await findPatientById(organizationId, patientId);
			if (!patient) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в этой клинике.",
				});
			}

			const updatedCount = await upsertPatientConsents({
				organizationId,
				patientId,
				entries: parsed.data.entries,
			});

			return { ok: true, updated: updatedCount };
		},
	});
}
