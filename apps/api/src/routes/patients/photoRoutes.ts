import { and, asc, desc, eq, ilike, isNull, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantMutationContext,
	type TenantQueryContext,
} from "../../core/routeFactories.js";
import {
	attachments,
	patientPhotoProtocols,
	patients,
	visitExaminationPhotoLinks,
	visits,
} from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import { isDemoShowcaseMode } from "../../security/bypass.js";
import { getRequestIdentity } from "../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	readPatientRouteParam,
	sendPatientNotFound,
} from "./helpers.js";
import { dsdAnalysisDataSchema, isDemoOrganizationId, isValidUuid } from "@dental/shared";

const MAX_GALLERY_ITEMS = 200;

function isSafePhotoMediaUrl(raw: string): boolean {
	const trimmed = raw.trim();
	if (trimmed === "") return true;
	if (
		trimmed.startsWith("blob:") ||
		/^javascript:/i.test(trimmed) ||
		/^vbscript:/i.test(trimmed)
	) {
		return false;
	}
	return (
		trimmed.startsWith("/") ||
		trimmed.startsWith("https://") ||
		trimmed.startsWith("http://") ||
		/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed)
	);
}

const safePhotoUrlString = z.string().refine(isSafePhotoMediaUrl, {
	message:
		"Недопустимый URL снимка: разрешены только HTTPS/относительные пути или растровые изображения PNG/JPEG/WEBP.",
});

const photoSlotItemSchema = z.union([
	safePhotoUrlString,
	z.object({
		imageUrl: safePhotoUrlString.optional(),
		url: safePhotoUrlString.optional(),
		previewUrl: safePhotoUrlString.optional(),
		isUploading: z.boolean().optional(),
		storagePath: z.string().optional(),
		uploadedAt: z.string().optional(),
		toothCode: z.union([z.string(), z.number()]).optional(),
		stage: z.string().optional(),
		notes: z.string().optional().nullable(),
		rotationDegrees: z.number().optional(),
		flipHorizontal: z.boolean().optional(),
		flipVertical: z.boolean().optional(),
		brightness: z.number().optional(),
		contrast: z.number().optional(),
		exposure: z.number().optional(),
		warmth: z.number().optional(),
		detectedVitaShade: z.string().optional().nullable(),
		slotId: z.string().optional(),
		label: z.string().optional(),
		timestamp: z.string().optional(),
		dsdAnalysis: dsdAnalysisDataSchema.optional().nullable(),
		landmarks: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).optional().nullable(),
		paired_document_id: z.string().nullable().optional(),
		paired_photo_id: z.string().nullable().optional(),
		media_category: z.string().optional().nullable(),
		media_subtype: z.string().optional().nullable(),
		media_kind: z.string().optional().nullable(),
		id: z.string().optional(),
		name: z.string().optional(),
	}).strict(),
]);

const photoProtocolPayloadSchema = z
	.object({
		presetId: z.string().min(1).default("express_6_slots"),
		slots: z.record(z.string(), photoSlotItemSchema),
		visitId: z.string().uuid().optional().nullable(),
		stage: z.string().optional().default("before"),
		notes: z.string().optional().nullable(),
		dsdAnalysis: dsdAnalysisDataSchema.optional().nullable(),
	})
	.strict();

function ensureClinicalPhotoAccess(
	principal: VerifiedPrincipal | null,
	request: FastifyRequest,
	reply: FastifyReply,
	permission: string,
): boolean {
	const staffRole =
		principal?.authMode === "staff_token" || principal?.authMode === "demo_showcase"
			? principal.role
			: null;
	const reqIdentity = getRequestIdentity(request);
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		specialties: reqIdentity.specialties ?? null,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		void reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: staffRole,
			message:
				"Отказ в доступе к клиническому фотопротоколу пациента (152-ФЗ / 323-ФЗ ст. 13): просмотр и изменение снимков доступны только медицинскому персоналу.",
		});
		return false;
	}
	return true;
}

export function registerPatientPhotoRoutes(app: FastifyInstance) {
	/**
	 * Получение последнего фотопротокола и всех снимков пациента
	 * GET /api/patients/:patientId/photos
	 * GET /api/patients/:patientId/photo-protocol
	 */
	const getPatientPhotosHandler = async ({
		principal,
		organizationId: orgId,
		tx,
		afterRead,
		req,
		reply,
	}: TenantQueryContext) => {
		if (!ensureClinicalPhotoAccess(principal, req, reply, "patients.photos.read")) {
			return reply;
		}
		const patientId = readPatientRouteParam(req.params, "patientId");

		// Защита от краха PostgreSQL 22P02: валидация UUID перед запросом в БД (Мандат 8e / Дефект 2)
		if (!patientId || patientId.trim() !== patientId || !isValidUuid(patientId)) {
			if (
				isDemoShowcaseMode() &&
				isDemoOrganizationId(orgId) &&
				(patientId === "chairside" ||
					patientId === "chairside-unassigned" ||
					patientId === "test")
			) {
				return reply.send({
					success: true,
					protocol: null,
					photos: [],
				});
			}
			return sendPatientNotFound(reply);
		}

		try {
			const [patient] = await tx
					.select({ id: patients.id, fullName: patients.fullName })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);

			if (!patient) {
				return sendPatientNotFound(reply);
			}

				// 1. Получаем последний активный фотопротокол
				const [latestProtocol] = await tx
					.select()
					.from(patientPhotoProtocols)
					.where(
						and(
							eq(patientPhotoProtocols.patientId, patientId),
							eq(patientPhotoProtocols.organizationId, orgId),
						),
					)
					.orderBy(desc(patientPhotoProtocols.updatedAt))
					.limit(1);

				// 2. Получаем вложения изображений из attachments
				const imageAttachments = await tx
					.select({
						id: attachments.id,
						fileName: attachments.fileName,
						mimeType: attachments.mimeType,
						storagePath: attachments.storagePath,
						createdAt: attachments.createdAt,
						visitId: attachments.visitId,
					})
					.from(attachments)
					.where(
						and(
							eq(attachments.patientId, patientId),
							eq(attachments.organizationId, orgId),
							or(
								ilike(attachments.mimeType, "image/%"),
								ilike(attachments.fileName, "%.webp"),
								ilike(attachments.fileName, "%.jpg"),
								ilike(attachments.fileName, "%.jpeg"),
								ilike(attachments.fileName, "%.png"),
							),
						),
					)
					.orderBy(desc(attachments.createdAt))
					.limit(MAX_GALLERY_ITEMS);

				// 3. Получаем ссылки на фото визитов
				const examLinks = await tx
					.select({
						id: visitExaminationPhotoLinks.id,
						visitId: visitExaminationPhotoLinks.visitId,
						photoUrl: visitExaminationPhotoLinks.photoUrl,
						caption: visitExaminationPhotoLinks.caption,
						createdAt: visitExaminationPhotoLinks.createdAt,
					})
					.from(visitExaminationPhotoLinks)
					.where(
						and(
							eq(visitExaminationPhotoLinks.patientId, patientId),
							eq(visitExaminationPhotoLinks.organizationId, orgId),
						),
					)
					.orderBy(desc(visitExaminationPhotoLinks.createdAt))
					.limit(MAX_GALLERY_ITEMS);

			afterRead(async () => {
				await auditMedicalAccessFromRequest(req, {
					organizationId: orgId,
					patientId,
					action: "VIEW_PHOTO_PROTOCOL",
					diagnosis: "Клинический фотопротокол пациента",
					metadata: {
						hasProtocol: Boolean(latestProtocol),
						attachmentsCount: imageAttachments.length,
						examLinksCount: examLinks.length,
					},
				});
			});

			const photos = [
				...imageAttachments.map((att) => ({
					id: att.id,
					url: `/api/attachments/${att.id}/download`,
					name: att.fileName,
					type: att.mimeType,
					visitId: att.visitId,
					createdAt: att.createdAt,
					source: "attachment",
				})),
				...examLinks.map((link) => ({
					id: link.id,
					url: link.photoUrl,
					name: link.caption || "Фото осмотра",
					type: "image/jpeg",
					visitId: link.visitId,
					createdAt: link.createdAt,
					source: "visit_exam",
				})),
			];

			return reply.send({
				success: true,
				protocol: latestProtocol
					? {
							id: latestProtocol.id,
							patientId: latestProtocol.patientId,
							visitId: latestProtocol.visitId,
							presetId: latestProtocol.presetId,
							slots: latestProtocol.slots,
							stage: latestProtocol.stage,
							notes: latestProtocol.notes,
							createdAt: latestProtocol.createdAt,
							updatedAt: latestProtocol.updatedAt,
						}
					: null,
				photos,
			});
		} catch (error) {
			req.log.error(error, "Failed to fetch patient photo protocol");
			return reply.status(500).send({
				error: "InternalServerError",
				message: "Не удалось получить фотопротокол пациента.",
			});
		}
	};

	/**
	 * Сохранение фотопротокола пациента в PostgreSQL 18
	 * POST /api/patients/:patientId/photo-protocol
	 */
	const postPatientPhotosHandler = async ({
		principal,
		organizationId: orgId,
		tx,
		req,
		reply,
	}: TenantMutationContext) => {
		if (!ensureClinicalPhotoAccess(principal, req, reply, "patients.photos.write")) {
			return reply;
		}
		const patientId = readPatientRouteParam(req.params, "patientId");

		// Защита от краха PostgreSQL 22P02: валидация UUID перед запросом в БД
		if (!patientId || patientId.trim() !== patientId || !isValidUuid(patientId)) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор пациента (ожидается формат UUID).",
			});
		}

		// Проверка существования пациента (RLS-контекст клиники)
		const [patient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
			.limit(1);

		if (!patient) {
			return sendPatientNotFound(reply);
		}

		const parseResult = photoProtocolPayloadSchema.safeParse(req.body);
		if (!parseResult.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректная структура данных фотопротокола.",
				details: parseResult.error.format(),
			});
		}

		const { presetId, slots, visitId, stage, notes, dsdAnalysis } = parseResult.data;

		// Проверка, что все строковые URL в slots/imageUrl/url/previewUrl проходят allowlist (бан blob:, javascript:, data:text/html и пр.)
		const hasUnsafeUrl = Object.values(slots).some((item) => {
			if (typeof item === "string") return !isSafePhotoMediaUrl(item);
			if (item && typeof item === "object") {
				const imageUrl = Reflect.get(item, "imageUrl");
				const url = Reflect.get(item, "url");
				const previewUrl = Reflect.get(item, "previewUrl");
				if (typeof imageUrl === "string" && !isSafePhotoMediaUrl(imageUrl)) return true;
				if (typeof url === "string" && !isSafePhotoMediaUrl(url)) return true;
				if (typeof previewUrl === "string" && !isSafePhotoMediaUrl(previewUrl)) return true;
			}
			return false;
		});
		if (hasUnsafeUrl) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Недопустимый URL снимка: разрешены только HTTPS/относительные пути или растровые изображения PNG/JPEG/WEBP.",
			});
		}

		const effectiveSlots = dsdAnalysis ? { ...slots, dsdAnalysis } : slots;

		const effectiveStage = stage || "before";
		if (visitId) {
				const [visitRow] = await tx
					.select({ id: visits.id })
					.from(visits)
					.where(
						and(
							eq(visits.id, visitId),
							eq(visits.patientId, patientId),
							eq(visits.organizationId, orgId),
						),
					)
					.limit(1);
				if (!visitRow) {
					return reply.code(404).send({
						error: "VisitNotFound",
						message: "Указанный приём не найден у этого пациента в текущей клинике.",
					});
				}
			}

				// Проверяем наличие существующего протокола той же стадии (stage) и визита для версионности (Мандат 8aq, D-12)
				const conditions = [
					eq(patientPhotoProtocols.patientId, patientId),
					eq(patientPhotoProtocols.organizationId, orgId),
					eq(patientPhotoProtocols.stage, effectiveStage),
					visitId
						? eq(patientPhotoProtocols.visitId, visitId)
						: isNull(patientPhotoProtocols.visitId),
				];

				const [existing] = await tx
					.select({ id: patientPhotoProtocols.id })
					.from(patientPhotoProtocols)
					.where(and(...conditions))
					.orderBy(desc(patientPhotoProtocols.updatedAt), asc(patientPhotoProtocols.id))
					.for("update")
					.limit(1);

				let savedProtocol;
				if (existing) {
					const [updated] = await tx
						.update(patientPhotoProtocols)
						.set({
							presetId,
							slots: effectiveSlots,
							notes: notes || null,
							visitId: visitId || null,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(patientPhotoProtocols.id, existing.id),
								eq(patientPhotoProtocols.organizationId, orgId),
							),
						)
						.returning();
					savedProtocol = updated;
				} else {
					const [created] = await tx
						.insert(patientPhotoProtocols)
						.values({
							organizationId: orgId,
							patientId,
							visitId: visitId || null,
							presetId,
							slots: effectiveSlots,
							stage: effectiveStage,
							notes: notes || null,
						})
						.returning();
					savedProtocol = created;
				}

			await auditMedicalAccessFromRequest(req, {
				organizationId: orgId,
				patientId,
				action: existing ? "UPDATE_PHOTO_PROTOCOL" : "CREATE_PHOTO_PROTOCOL",
				diagnosis: "Клинический фотопротокол пациента",
				metadata: {
					protocolId: savedProtocol?.id ?? null,
					visitId: visitId ?? null,
					stage: effectiveStage,
				},
				tx,
			});

			return reply.code(200).send({
				success: true,
				protocol: savedProtocol,
			});
	};

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/photos",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: getPatientPhotosHandler,
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/photo-protocol",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: getPatientPhotosHandler,
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/photo-protocol",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: async (err, reply) => {
			reply.log.error({ err: safeLogError(err) }, "Failed to persist patient photo protocol");
			await reply.status(500).send({
				error: "InternalServerError",
				message: "Не удалось сохранить клинический фотопротокол.",
			});
			return true;
		},
		handler: postPatientPhotosHandler,
	});

	// Роуты для визита (зеркалирование)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/visits/:visitId/photo-protocol",
		permission: "clinical.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, tx, afterRead, request, reply }) => {
			if (!ensureClinicalPhotoAccess(principal, request, reply, "visits.photos.read")) {
				return reply;
			}
			const visitId = readPatientRouteParam(request.params, "visitId");

			if (!visitId || visitId.trim() !== visitId || !isValidUuid(visitId)) {
				reply.code(404);
				return { error: "VisitNotFound", message: "Приём не найден." };
			}

			const [visit] = await tx
				.select({ id: visits.id, patientId: visits.patientId })
				.from(visits)
				.where(and(eq(visits.id, visitId), eq(visits.organizationId, orgId)))
				.limit(1);
			if (!visit) {
				reply.code(404);
				return { error: "VisitNotFound", message: "Приём не найден." };
			}

			const [protocol] = await tx
				.select()
				.from(patientPhotoProtocols)
				.where(
					and(
						eq(patientPhotoProtocols.visitId, visitId),
						eq(patientPhotoProtocols.organizationId, orgId),
					),
				)
				.orderBy(desc(patientPhotoProtocols.updatedAt))
				.limit(1);

			afterRead(async () => {
				await auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId: visit.patientId,
					action: "VIEW_PHOTO_PROTOCOL",
					diagnosis: "Клинический фотопротокол визита",
					metadata: {
						visitId,
						hasProtocol: Boolean(protocol),
					},
				});
			});

			return { success: true, protocol: protocol || null };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/visits/:visitId/photo-protocol",
		permission: "clinical.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, tx, req, reply }) => {
		if (!ensureClinicalPhotoAccess(principal, req, reply, "visits.photos.write")) {
			return reply;
		}
		const visitId = readPatientRouteParam(req.params, "visitId");

		if (!visitId || visitId.trim() !== visitId || !isValidUuid(visitId)) {
			return reply.code(404).send({ error: "VisitNotFound", message: "Приём не найден." });
		}

		const parseResult = photoProtocolPayloadSchema.safeParse(req.body);
		if (!parseResult.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректная структура данных фотопротокола.",
			});
		}

		const { presetId, slots, stage, notes, dsdAnalysis } = parseResult.data;

		// Проверка, что все строковые URL в slots/imageUrl/url/previewUrl проходят allowlist (бан blob:, javascript:, data:text/html и пр.)
		const hasUnsafeUrl = Object.values(slots).some((item) => {
			if (typeof item === "string") return !isSafePhotoMediaUrl(item);
			if (item && typeof item === "object") {
				const imageUrl = Reflect.get(item, "imageUrl");
				const url = Reflect.get(item, "url");
				const previewUrl = Reflect.get(item, "previewUrl");
				if (typeof imageUrl === "string" && !isSafePhotoMediaUrl(imageUrl)) return true;
				if (typeof url === "string" && !isSafePhotoMediaUrl(url)) return true;
				if (typeof previewUrl === "string" && !isSafePhotoMediaUrl(previewUrl)) return true;
			}
			return false;
		});
		if (hasUnsafeUrl) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Недопустимый URL снимка: разрешены только HTTPS/относительные пути или растровые изображения PNG/JPEG/WEBP.",
			});
		}

		const effectiveSlots = dsdAnalysis ? { ...slots, dsdAnalysis } : slots;
		const effectiveStage = stage || "during";

		const [visit] = await tx
			.select({ id: visits.id, patientId: visits.patientId })
			.from(visits)
			.where(and(eq(visits.id, visitId), eq(visits.organizationId, orgId)))
			.limit(1);

		if (!visit) {
			return reply.code(404).send({ error: "VisitNotFound", message: "Приём не найден." });
		}

		const [existing] = await tx
			.select({ id: patientPhotoProtocols.id })
			.from(patientPhotoProtocols)
			.where(
				and(
					eq(patientPhotoProtocols.visitId, visitId),
					eq(patientPhotoProtocols.organizationId, orgId),
					eq(patientPhotoProtocols.stage, effectiveStage),
				),
			)
			.orderBy(desc(patientPhotoProtocols.updatedAt), asc(patientPhotoProtocols.id))
			.for("update")
			.limit(1);

		if (existing) {
			const [updated] = await tx
				.update(patientPhotoProtocols)
				.set({
					presetId,
					slots: effectiveSlots,
					notes: notes || null,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patientPhotoProtocols.id, existing.id),
						eq(patientPhotoProtocols.organizationId, orgId),
					),
				)
				.returning();
			await auditMedicalAccessFromRequest(req, {
				organizationId: orgId,
				patientId: visit.patientId,
				action: "UPDATE_PHOTO_PROTOCOL",
				diagnosis: "Клинический фотопротокол визита",
				metadata: { protocolId: updated?.id ?? null, visitId, stage: effectiveStage },
				tx,
			});
			return reply.send({ success: true, protocol: updated });
		}

		const [created] = await tx
			.insert(patientPhotoProtocols)
			.values({
				organizationId: orgId,
				patientId: visit.patientId,
				visitId,
				presetId,
				slots: effectiveSlots,
				stage: effectiveStage,
				notes: notes || null,
			})
			.returning();
		await auditMedicalAccessFromRequest(req, {
			organizationId: orgId,
			patientId: visit.patientId,
			action: "CREATE_PHOTO_PROTOCOL",
			diagnosis: "Клинический фотопротокол визита",
			metadata: { protocolId: created?.id ?? null, visitId, stage: effectiveStage },
			tx,
		});
		return reply.send({ success: true, protocol: created });
		},
	});
}
