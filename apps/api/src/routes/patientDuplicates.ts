/**
 * Маршруты разбора дублей пациентов.
 *
 * ЗАЧЕМ: карточка одного человека заводится дважды — «Иванов И.» по телефону и
 * «Иванов Иван Иванович» на приёме. Дальше снимки в одной карточке, оплаты в
 * другой, долг не виден ни там, ни там, напоминание уходит дважды.
 *
 * Виджет PatientDuplicateMergeQueuesWidget и модалка разбора дублей читают
 * эти канонические маршруты через apps/web/src/lib/patientDuplicatesApi.ts.
 *
 * ДОСТУП: чтение — patients.read, слияние и dismiss — patients.write со строгим
 * requireStaffToken: true (необратимое слияние медкарт обязано фиксировать
 * персонального actorUserId в audit_events).
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import {
	duplicatesForPatient,
	findDuplicateCandidates,
	patientBelongsToOrganization,
} from "../services/patients/duplicateDetection.js";
import {
	dismissDuplicatePair,
	formatMergeSummary,
	mergePatients,
} from "../services/patients/patientMerge.js";

const PATIENT_DUPLICATES_UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const listQuerySchema = z
	.object({
		minConfidence: z.coerce.number().min(0).max(1).optional(),
		limit: z.coerce.number().int().min(1).max(500).optional(),
	})
	.strict();

const mergeSchema = z
	.object({
		/** Карточка, которая останется. */
		primaryPatientId: z.string().uuid(),
		/** Карточка, которая станет архивной ссылкой на основную. */
		duplicatePatientId: z.string().uuid(),
		reason: z.string().trim().max(500).optional(),
	})
	.strict()
	// Одна и та же карточка — это испорченный запрос, а не конфликт состояний:
	// отвечать на него 409 неверно, потому что конфликтовать тут не с чем.
	.refine((value) => value.primaryPatientId !== value.duplicatePatientId, {
		message: "Указана одна и та же карточка",
	});

const dismissSchema = z
	.object({
		leftPatientId: z.string().uuid(),
		rightPatientId: z.string().uuid(),
		reason: z.string().trim().max(500).optional(),
	})
	.strict()
	.refine((value) => value.leftPatientId !== value.rightPatientId, {
		message: "Указана одна и та же карточка",
	});

function validationError(reply: FastifyReply, message: string) {
	return reply
		.code(400)
		.send({ error: "PatientDuplicateValidationError", message });
}

const duplicateReadAuthOptions = {
	allowClinicTokenWithoutStaff: true,
} as const;

const duplicateMutationAuthOptions = {
	requireStaffToken: true,
} as const;

export async function registerPatientDuplicateRoutes(app: FastifyInstance) {
	/** Список вероятных дублей по всей картотеке. */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/duplicates",
		permission: "patients.read",
		authOptions: duplicateReadAuthOptions,
		handler: async ({ organizationId, tx, request, reply }) => {
			const parsed = listQuerySchema.safeParse(request.query);
			if (!parsed.success)
				return validationError(
					reply,
					"Проверьте параметры: порог уверенности и предел списка.",
				);

			const options: { minConfidence?: number; limit?: number } = {};
			if (parsed.data.minConfidence !== undefined)
				options.minConfidence = parsed.data.minConfidence;
			if (parsed.data.limit !== undefined) options.limit = parsed.data.limit;

			return findDuplicateCandidates(organizationId, options, tx);
		},
	});

	/** Дубли конкретной карточки — для показа в самой карточке пациента. */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/duplicates",
		permission: "patients.read",
		authOptions: duplicateReadAuthOptions,
		handler: async ({ organizationId, tx, request, reply }) => {
			const rawPatientId =
				typeof request.params === "object" && request.params !== null
					? Reflect.get(request.params, "patientId")
					: undefined;
			const patientId = typeof rawPatientId === "string" ? rawPatientId : undefined;
			if (!patientId || !PATIENT_DUPLICATES_UUID_PATTERN.test(patientId)) {
				return validationError(reply, "Некорректный идентификатор пациента (ожидается формат UUID).");
			}
			const belongs = await patientBelongsToOrganization(organizationId, patientId, tx);
			if (!belongs) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в этой клинике.",
				});
			}

			const candidates = await duplicatesForPatient(organizationId, patientId, tx);
			return { patientId, candidates };
		},
	});

	/**
	 * Слияние. Ответ перечисляет, что именно перенесено — по таблицам и числу
	 * строк. Администратор должен видеть результат, а не «готово».
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/duplicates/merge",
		permission: "patients.write",
		authOptions: duplicateMutationAuthOptions,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const parsed = mergeSchema.safeParse(request.body);
			if (!parsed.success) {
				return validationError(
					reply,
					"Укажите две разные карточки: какая останется и какая объединяется в неё.",
				);
			}

			const result = await mergePatients({
				organizationId,
				primaryPatientId: parsed.data.primaryPatientId,
				duplicatePatientId: parsed.data.duplicatePatientId,
				performedByUserId: principal.userId ?? null,
				reason: parsed.data.reason ?? null,
				tx,
			});

			if (!result.ok)
				return reply
					.code(409)
					.send({ error: "PatientMergeRejected", message: result.reason });

			return {
				success: true,
				...result,
				summary: formatMergeSummary(result),
			};
		},
	});

	const duplicateMutationSchema = {
		description: "Patient duplicate dismiss with mandatory RFC 9562 Idempotency-Key",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
				organizationid: { type: "string" },
				"x-organization-id": { type: "string" },
			},
		},
	} as const;

	/** «Это разные люди» — пара больше не предлагается. */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/duplicates/dismiss",
		permission: "patients.write",
		authOptions: duplicateMutationAuthOptions,
		idempotency: "optional_header",
		schema: duplicateMutationSchema,
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const parsed = dismissSchema.safeParse(request.body);
			if (!parsed.success)
				return validationError(reply, "Укажите две разные карточки.");

			const result = await dismissDuplicatePair({
				organizationId,
				leftPatientId: parsed.data.leftPatientId,
				rightPatientId: parsed.data.rightPatientId,
				performedByUserId: principal.userId ?? null,
				reason: parsed.data.reason ?? null,
				tx,
			});

			if (!result.ok) {
				const isNotFound = result.reason?.includes("не найдена");
				return isNotFound
					? reply.code(404).send({
							error: "PatientNotFound",
							message: result.reason,
						})
					: validationError(reply, result.reason ?? "Пара не сохранена.");
			}
			return {
				ok: true,
				message: "Пара помечена как разные люди и больше не предлагается.",
			};
		},
	});
}
