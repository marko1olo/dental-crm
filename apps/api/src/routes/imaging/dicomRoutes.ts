/**
 * dicomRoutes.ts — API маршруты управления демоном автодетекта томографов и очередью КТ.
 *
 * МАРШРУТЫ:
 * - GET  /api/imaging/daemon/status       — текущий статус демона, пути, статистика
 * - POST /api/imaging/daemon/start        — запуск фонового мониторинга
 * - POST /api/imaging/daemon/stop         — остановка фонового мониторинга
 * - POST /api/imaging/daemon/scan-now     — немедленный ручной прогон поиска КТ
 * - POST /api/imaging/daemon/config       — обновление конфигурации (пути, интервалы)
 * - GET  /api/imaging/daemon/pending      — список КТ, требующих подтверждения или нераспознанных
 * - POST /api/imaging/daemon/bind-patient — привязка КТ к пациенту
 * - POST /api/imaging/daemon/dismiss      — архивация / исключение снимка
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	dicomCrawlerDaemon,
	type DicomCrawlerDaemonConfig,
	type DicomCrawlerDaemonStatus,
} from "../../services/dicom/DicomCrawlerDaemon.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import * as schema from "../../db/schema.js";
import { and, desc, eq, inArray, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { mapImagingStudy } from "../../db/imaging/imagingMappers.js";
import {
	mirrorBoundStudyToXrayScansInTx,
	resolveCanonicalPatientInTx,
} from "../../db/imaging/imagingStudyBinding.js";
import { recordStudySanpinDose, removeStudySanpinDoseInTx } from "../../services/dicom/ingest/metadataParser.js";
import { resolveUnmatchedImagingTaskInTx } from "../../services/tasks/actionTaskMaterializer.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { validateAndResolvePacsLocalFilePath } from "../../services/imaging/localPacsSanitizer.js";
import { ensureClinicalImagingAccess, inferMimeTypeFromStoragePath } from "./imagingHelpers.js";

async function rejectDoctorImagingAction(
	organizationId: string,
	principal: VerifiedPrincipal | null,
	request: import("fastify").FastifyRequest,
	reply: import("fastify").FastifyReply,
	protectedArea: string,
	tx: TenantDb,
): Promise<boolean> {
	if (principal?.role !== "doctor") {
		return false;
	}

	let clinicMode: string | null = null;
	try {
		const [org] = await tx
			.select({ clinicMode: schema.organizations.clinicMode })
			.from(schema.organizations)
			.where(eq(schema.organizations.id, organizationId))
			.limit(1);
		clinicMode = org?.clinicMode ?? null;
	} catch (err: unknown) {
		request.log?.warn?.(
			{ err, organizationId, protectedArea },
			"[dicomRoutes] Failed to read clinicMode while checking solo_doctor imaging access",
		);
	}

	// Только в явном solo_doctor врач самостоятельно управляет приёмом и службой снимков.
	// (DEFAULT_CLINIC_MODE = "one_chair" — не должен молча снимать запрет, если режим не переключён на solo_doctor!)
	if (clinicMode === "solo_doctor") {
		return false;
	}

	reply.code(403).send({
		error: "DoctorsNotAllowed",
		protectedArea,
		message:
			"Врачам это действие в программе клиники закрыто. " +
			"Попросите администратора ресепшена, управляющего или владельца клиники выполнить его.",
	});
	return true;
}

class BindPatientNotFoundError extends Error {
	constructor(readonly code: "ImagingStudyNotFound") {
		super("Исследование КТ не найдено в базе клиники.");
		this.name = "BindPatientNotFoundError";
	}
}

const DICOM_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const DICOM_READ_PERMISSION = {
	anyOf: ["workstation.read", "clinical.read"],
} as const;

const DICOM_WRITE_PERMISSION = {
	anyOf: ["workstation.write", "clinical.write"],
} as const;

function isDaemonOwnedByOtherTenant(
	status: DicomCrawlerDaemonStatus,
	organizationId: string,
): boolean {
	return Boolean(status.defaultOrganizationId && status.defaultOrganizationId !== organizationId);
}

interface DaemonBindingCounts {
	readonly autoBoundCount: number;
	readonly pendingReviewCount: number;
	readonly unassignedCount: number;
}

const ZERO_BINDING_COUNTS: DaemonBindingCounts = {
	autoBoundCount: 0,
	pendingReviewCount: 0,
	unassignedCount: 0,
};

function sanitizeDaemonStatusForTenant(
	status: DicomCrawlerDaemonStatus,
	organizationId: string,
	bindingCounts: DaemonBindingCounts = ZERO_BINDING_COUNTS,
): DicomCrawlerDaemonStatus {
	if (!isDaemonOwnedByOtherTenant(status, organizationId)) {
		return {
			...status,
			defaultOrganizationId: status.defaultOrganizationId ?? null,
			watchPaths: status.watchPaths ?? status.scannedDirectories,
			pollIntervalMinutes: status.pollIntervalMinutes ?? 15,
			autoBoundCount: bindingCounts.autoBoundCount,
			pendingReviewCount: bindingCounts.pendingReviewCount,
			unassignedCount: bindingCounts.unassignedCount,
		};
	}
	return {
		isRunning: false,
		isScanning: false,
		enabled: false,
		autoUnpack: false,
		defaultOrganizationId: null,
		lastScanAt: null,
		lastScanDurationMs: 0,
		totalStudiesFound: 0,
		totalArchivesFound: 0,
		totalArchivesUnpacked: 0,
		duplicatesAvoided: 0,
		totalJunkFilesSkipped: 0,
		totalJunkBytesFiltered: 0,
		scannedDirectories: [],
		watchPaths: [],
		pollIntervalMinutes: 15,
		autoBoundCount: bindingCounts.autoBoundCount,
		pendingReviewCount: bindingCounts.pendingReviewCount,
		unassignedCount: bindingCounts.unassignedCount,
		discoveredStudies: [],
		errors: [],
	};
}

export async function registerDicomRoutes(app: FastifyInstance) {
	/**
	 * GET /api/imaging/daemon/status
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/imaging/daemon/status",
		permission: DICOM_READ_PERMISSION,
		authOptions: DICOM_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, reply }) => {
			const bindingRows = await tx
				.select({
					bindingStatus: schema.imagingStudies.bindingStatus,
					count: sql<number>`count(*)::int`,
				})
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, organizationId),
						ne(schema.imagingStudies.status, "failed"),
					),
				)
				.groupBy(schema.imagingStudies.bindingStatus);

			let autoBoundCount = 0;
			let pendingReviewCount = 0;
			let unassignedCount = 0;
			for (const row of bindingRows) {
				const cnt = Number(row.count ?? 0);
				if (row.bindingStatus === "auto_bound") autoBoundCount += cnt;
				else if (row.bindingStatus === "pending_review") pendingReviewCount += cnt;
				else if (row.bindingStatus === "unassigned") unassignedCount += cnt;
			}

			const status = dicomCrawlerDaemon.getStatus();
			return reply.send({
				success: true,
				status: sanitizeDaemonStatusForTenant(status, organizationId, {
					autoBoundCount,
					pendingReviewCount,
					unassignedCount,
				}),
			});
		},
	});

	/**
	 * POST /api/imaging/daemon/start
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/daemon/start",
		permission: { anyOf: ["workstation.write", "settings.write"] },
		authOptions: DICOM_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ organizationId, principal, tx, request, reply }) => {
			if (await rejectDoctorImagingAction(organizationId, principal, request, reply, "start dicom daemon", tx)) return;

			const currentStatus = dicomCrawlerDaemon.getStatus();
			if (isDaemonOwnedByOtherTenant(currentStatus, organizationId)) {
				return reply.code(409).send({
					error: "TenantSingletonConflict",
					message: "Служба автопоиска КТ уже настроена для другой организации.",
				});
			}

			dicomCrawlerDaemon.start(organizationId);
			return reply.send({
				success: true,
				message: "Фоновый автопоиск КТ томографов запущен.",
				status: sanitizeDaemonStatusForTenant(dicomCrawlerDaemon.getStatus(), organizationId),
			});
		},
	});

	/**
	 * POST /api/imaging/daemon/stop
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/daemon/stop",
		permission: { anyOf: ["workstation.write", "settings.write"] },
		authOptions: DICOM_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ organizationId, principal, tx, request, reply }) => {
			if (await rejectDoctorImagingAction(organizationId, principal, request, reply, "stop dicom daemon", tx)) return;

			const currentStatus = dicomCrawlerDaemon.getStatus();
			if (isDaemonOwnedByOtherTenant(currentStatus, organizationId)) {
				return reply.code(409).send({
					error: "TenantSingletonConflict",
					message: "Нельзя остановить службу автопоиска КТ другой организации.",
				});
			}

			dicomCrawlerDaemon.stop();
			return reply.send({
				success: true,
				message: "Фоновый автопоиск КТ томографов остановлен.",
				status: sanitizeDaemonStatusForTenant(dicomCrawlerDaemon.getStatus(), organizationId),
			});
		},
	});

	/**
	 * POST /api/imaging/daemon/scan-now
	 * Stays on `defineStreamRoute` because `scanNow()` awaits filesystem crawling, archive extraction,
	 * and nested `withTenantReadCtx`/`withTenantWriteCtx` calls (must NOT hold a PG TX across disk I/O).
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/daemon/scan-now",
		permission: DICOM_WRITE_PERMISSION,
		authOptions: DICOM_AUTH_OPTIONS,
		handler: async ({ organizationId, principal, runReadTx, request, reply }) => {
		const doctorBlocked = await runReadTx((tx) =>
			rejectDoctorImagingAction(organizationId, principal, request, reply, "scan dicom daemon", tx),
		);
		if (doctorBlocked) return;

		const currentStatus = dicomCrawlerDaemon.getStatus();
		if (isDaemonOwnedByOtherTenant(currentStatus, organizationId)) {
			return reply.code(409).send({
				error: "TenantSingletonConflict",
				message: "Служба автопоиска КТ настроена для другой организации.",
			});
		}

		const idempotencyKey = extractIdempotencyKey(request);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "InvalidIdempotencyKey",
				message: "Некорректный заголовок Idempotency-Key (ожидается UUID RFC 9562)",
			});
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		const bodySchema = z
			.object({
				paths: z.array(z.string()).optional(),
			})
			.strict();
		const parsed = bodySchema.safeParse(request.body ?? {});
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры запуска сканирования КТ.",
			});
		}
		const rawPaths = parsed.data.paths;

		let explicitPaths: string[] | undefined;
		if (rawPaths && rawPaths.length > 0) {
			try {
				explicitPaths = rawPaths.map((p) => validateAndResolvePacsLocalFilePath(organizationId, p));
			} catch (err: unknown) {
				request.log.warn({ err, organizationId }, "Rejected invalid scan-now DICOM watch path");
				return reply.code(400).send({
					error: "PathValidationError",
					message: "Недопустимый путь к папке КТ (вне разрешённого хранилища организации).",
				});
			}
		}

		const result = await dicomCrawlerDaemon.scanNow(explicitPaths);
		return reply.send({
			success: true,
			message: `Сканирование завершено: обнаружено ${result.newStudiesDiscovered} новых серий КТ (${result.archivesFound} архивов найдено, ${result.archivesUnpacked} распаковано).`,
			result,
			status: sanitizeDaemonStatusForTenant(dicomCrawlerDaemon.getStatus(), organizationId),
		});
		},
	});

	/**
	 * POST /api/imaging/daemon/config
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/daemon/config",
		permission: DICOM_WRITE_PERMISSION,
		authOptions: DICOM_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ organizationId, principal, tx, request, reply }) => {
		if (await rejectDoctorImagingAction(organizationId, principal, request, reply, "configure dicom daemon", tx)) return;

		const currentStatus = dicomCrawlerDaemon.getStatus();
		if (isDaemonOwnedByOtherTenant(currentStatus, organizationId)) {
			return reply.code(409).send({
				error: "TenantSingletonConflict",
				message: "Служба автопоиска КТ уже настроена для другой организации.",
			});
		}

		const configSchema = z
			.object({
				watchPaths: z.array(z.string()).optional(),
				pollIntervalMinutes: z.number().int().min(1).max(1440).optional(),
				pollIntervalMs: z.number().int().min(5000).max(3600000).optional(),
				autoUnpack: z.boolean().optional(),
				enabled: z.boolean().optional(),
			})
			.strict();

		const parsed = configSchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры настройки демона КТ.",
				details: parsed.error.issues,
			});
		}

		const updatePayload: Partial<DicomCrawlerDaemonConfig> = {};
		if (parsed.data.watchPaths !== undefined) {
			try {
				updatePayload.watchPaths = parsed.data.watchPaths.map((p) =>
					validateAndResolvePacsLocalFilePath(organizationId, p),
				);
			} catch (err: unknown) {
				request.log.warn({ err, organizationId }, "Rejected invalid watchPaths in dicom daemon config");
				return reply.code(400).send({
					error: "PathValidationError",
					message: "Недопустимый путь для мониторинга КТ (вне разрешённого хранилища организации).",
				});
			}
			// Bind singleton ownership immediately so another tenant cannot scan this tenant's watchPaths
			if (!currentStatus.defaultOrganizationId) {
				updatePayload.defaultOrganizationId = organizationId;
			}
		}
		if (parsed.data.autoUnpack !== undefined) updatePayload.autoUnpack = parsed.data.autoUnpack;
		if (parsed.data.enabled !== undefined) {
			updatePayload.enabled = parsed.data.enabled;
			if (parsed.data.enabled) {
				updatePayload.defaultOrganizationId = organizationId;
			}
		}
		if (parsed.data.pollIntervalMinutes !== undefined) {
			updatePayload.pollIntervalMinutes = parsed.data.pollIntervalMinutes;
		} else if (parsed.data.pollIntervalMs !== undefined) {
			updatePayload.pollIntervalMinutes = Math.max(1, Math.round(parsed.data.pollIntervalMs / 60000));
		}

		const updatedStatus = dicomCrawlerDaemon.updateConfig(updatePayload);
		return reply.send({
			success: true,
			message: "Настройки автопоиска томографов сохранены.",
			status: sanitizeDaemonStatusForTenant(updatedStatus, organizationId),
		});
		},
	});

	/**
	 * GET /api/imaging/daemon/pending
	 * Исследования, ожидающие решения врача или нераспознанные
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/imaging/daemon/pending",
		permission: DICOM_READ_PERMISSION,
		authOptions: DICOM_AUTH_OPTIONS,
		handler: async ({ principal, organizationId, tx, request, reply }) => {
		const staffRole = principal?.role ?? request.user?.role ?? null;
		const evalAccess = evaluateClinicalAccess(staffRole, { isMedicalWorker: principal?.isMedicalWorker });
		if (!evalAccess.hasClinicalAccess) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.imaging.read",
				role: staffRole,
				message: "Доступ к очереди КТ разрешен только клиническому персоналу.",
			});
		}

		const querySchema = z
			.object({
				limit: z.coerce.number().int().min(1).max(200).default(100),
				offset: z.coerce.number().int().min(0).default(0),
				cursor: z.string().trim().min(1).max(160).optional(),
			})
			.strict();
		const parsedQuery = querySchema.safeParse(request.query ?? {});
		if (!parsedQuery.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры пагинации очереди КТ.",
				details: parsedQuery.error.issues,
			});
		}
		const { limit, offset, cursor } = parsedQuery.data;

		let cursorDate: Date | null = null;
		let cursorId: string | null = null;
		if (cursor !== undefined) {
			const sepIdx = cursor.lastIndexOf("|");
			const rawTs = sepIdx > 0 ? cursor.slice(0, sepIdx) : "";
			const rawId = sepIdx > 0 ? cursor.slice(sepIdx + 1) : "";
			const parsedTs = new Date(rawTs);
			if (!rawTs || Number.isNaN(parsedTs.getTime()) || !isValidUuid(rawId)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный курсор пагинации очереди КТ.",
				});
			}
			cursorDate = parsedTs;
			cursorId = rawId;
		}

		const baseConditions: SQL[] = [
			eq(schema.imagingStudies.organizationId, organizationId),
			inArray(schema.imagingStudies.bindingStatus, ["pending_review", "unassigned"]),
			ne(schema.imagingStudies.status, "failed"),
		];
		const baseWhere = and(...baseConditions);

		const [countRow] = await tx
			.select({ totalCount: sql<number>`count(*)::int` })
			.from(schema.imagingStudies)
			.where(baseWhere);
		const rawTotalCount = countRow?.totalCount;
		const totalCount =
			typeof rawTotalCount === "number" && Number.isInteger(rawTotalCount) && rawTotalCount >= 0
				? rawTotalCount
				: 0;

		const pageConditions: SQL[] = [...baseConditions];
		if (cursorDate && cursorId) {
			const keysetClause = or(
				lt(schema.imagingStudies.capturedAt, cursorDate),
				and(
					eq(schema.imagingStudies.capturedAt, cursorDate),
					lt(schema.imagingStudies.id, cursorId),
				),
			);
			if (keysetClause) {
				pageConditions.push(keysetClause);
			}
		}

		const rows = await tx
			.select({
				id: schema.imagingStudies.id,
				title: schema.imagingStudies.title,
				patientId: schema.imagingStudies.patientId,
				kind: schema.imagingStudies.kind,
				modality: schema.imagingStudies.modality,
				capturedAt: schema.imagingStudies.capturedAt,
				storagePath: schema.imagingStudies.storagePath,
				sliceCount: schema.imagingStudies.sliceCount,
				dimensions: schema.imagingStudies.dimensions,
				voxelSpacing: schema.imagingStudies.voxelSpacing,
				fileSizeBytes: schema.imagingStudies.fileSizeBytes,
				bindingStatus: schema.imagingStudies.bindingStatus,
				bindingConfidence: schema.imagingStudies.bindingConfidence,
				dicomPatientName: schema.imagingStudies.dicomPatientName,
				dicomPatientId: schema.imagingStudies.dicomPatientId,
				dicomBirthDate: schema.imagingStudies.dicomBirthDate,
				aiSummary: schema.imagingStudies.aiSummary,
				patientFullName: schema.patients.fullName,
			})
			.from(schema.imagingStudies)
			.leftJoin(
				schema.patients,
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, schema.imagingStudies.patientId),
				),
			)
			.where(and(...pageConditions))
			.orderBy(desc(schema.imagingStudies.capturedAt), desc(schema.imagingStudies.id))
			.limit(limit + 1)
			.offset(cursorDate ? 0 : offset);

		const hasMore = rows.length > limit;
		const studies = hasMore ? rows.slice(0, limit) : rows;
		const lastRow = studies[studies.length - 1];
		const nextCursor =
			hasMore && lastRow ? `${lastRow.capturedAt.toISOString()}|${lastRow.id}` : null;

		return reply.send({
			success: true,
			pendingStudies: studies,
			count: studies.length,
			totalCount,
			hasMore,
			nextCursor,
			limit,
			offset: cursorDate ? 0 : offset,
		});
		},
	});

	/**
	 * POST /api/imaging/daemon/bind-patient
	 * Привязка КТ к пациенту
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/daemon/bind-patient",
		permission: DICOM_WRITE_PERMISSION,
		authOptions: DICOM_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId, tx, request, reply }) => {
		if (!ensureClinicalImagingAccess(principal, request, reply, "привязке снимка к пациенту")) {
			return;
		}
		const schemaBody = z
			.object({
				studyId: z.string().uuid(),
				patientId: z.string().uuid(),
			})
			.strict();

		const parsed = schemaBody.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Требуется studyId и patientId для привязки КТ.",
				details: parsed.error.issues,
			});
		}

		const { studyId, patientId } = parsed.data;

		const patient = await resolveCanonicalPatientInTx(tx, organizationId, patientId);

		if (!patient) {
			return reply.code(404).send({
				error: "PatientNotFound",
				message: "Пациент не найден в базе клиники.",
			});
		}

		const [existingStudy] = await tx
			.select({
				id: schema.imagingStudies.id,
				patientId: schema.imagingStudies.patientId,
				dicomStudyUid: schema.imagingStudies.dicomStudyUid,
				studyInstanceUid: schema.imagingStudies.studyInstanceUid,
			})
			.from(schema.imagingStudies)
			.where(and(eq(schema.imagingStudies.organizationId, organizationId), eq(schema.imagingStudies.id, studyId)))
			.for("update")
			.limit(1);

		if (!existingStudy) {
			throw new BindPatientNotFoundError("ImagingStudyNotFound");
		}

		const [updatedStudy] = await tx
			.update(schema.imagingStudies)
			.set({
				patientId: patient.id,
				status: "available",
				bindingStatus: "manual_bound",
				bindingConfidence: 100,
				aiSummary: `Вручную привязано врачом к пациенту: ${patient.fullName}`,
			})
			.where(and(eq(schema.imagingStudies.organizationId, organizationId), eq(schema.imagingStudies.id, studyId)))
			.returning();

		if (!updatedStudy) {
			throw new BindPatientNotFoundError("ImagingStudyNotFound");
		}

		// При перепривязке A -> B снимаем прежнюю запись дозы по DICOM UID у фактического и канонического пациента A (A59-20)
		if (existingStudy.patientId && existingStudy.patientId !== patient.id) {
			const previousPatientIds = new Set<string>([existingStudy.patientId]);
			const canonicalPrev = await resolveCanonicalPatientInTx(tx, organizationId, existingStudy.patientId);
			if (canonicalPrev && canonicalPrev.id !== patient.id) {
				previousPatientIds.add(canonicalPrev.id);
			}
			const doseTokens = [
				existingStudy.dicomStudyUid,
				existingStudy.studyInstanceUid,
				`study-${studyId}`,
			];
			const sortedPrevPatientIds = [...previousPatientIds].sort();
			for (const prevPatientId of sortedPrevPatientIds) {
				await removeStudySanpinDoseInTx(tx, organizationId, prevPatientId, doseTokens);
			}
		}

		const mappedStudy = mapImagingStudy(updatedStudy, patient.fullName);

		await mirrorBoundStudyToXrayScansInTx(
			tx,
			organizationId,
			mappedStudy,
			patient.id,
			inferMimeTypeFromStoragePath(mappedStudy.storagePath),
		);

		await resolveUnmatchedImagingTaskInTx(tx, organizationId, studyId, "bound");

		await recordStudySanpinDose(
			organizationId,
			patient.id,
			mappedStudy,
			principal?.userId ?? null,
			tx,
		);

		return reply.send({
			success: true,
			message: `Исследование КТ привязано к пациенту ${patient.fullName}.`,
			studyId,
			patientId: patient.id,
			patientFullName: patient.fullName,
		});
		},
		onHandlerError: async (error, reply) => {
			if (error instanceof BindPatientNotFoundError) {
				await reply.code(404).send({
					error: error.code,
					message: error.message,
				});
				return true;
			}
			return false;
		},
	});

	/**
	 * POST /api/imaging/daemon/dismiss
	 * Архивация исследования
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/daemon/dismiss",
		permission: DICOM_WRITE_PERMISSION,
		authOptions: DICOM_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId, tx, request, reply }) => {
		if (!ensureClinicalImagingAccess(principal, request, reply, "отклонении входящего снимка")) {
			return;
		}
		const schemaBody = z
			.object({
				studyId: z.string().uuid(),
			})
			.strict();

		const parsed = schemaBody.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Требуется studyId.",
			});
		}

		const [dismissed] = await tx
			.update(schema.imagingStudies)
			.set({
				// Без DDL: enum imaging_study_status не содержит 'dismissed', поэтому 'failed' остаётся строго
				// для физически повреждённых файлов, а ручное отклонение помечается bindingStatus = 'dismissed'.
				status: "available",
				bindingStatus: "dismissed",
				aiSummary: "Отклонено врачом (скрыто из очереди автодетекта КТ)",
			})
			.where(and(eq(schema.imagingStudies.organizationId, organizationId), eq(schema.imagingStudies.id, parsed.data.studyId)))
			.returning({ id: schema.imagingStudies.id });

		if (!dismissed) {
			return reply.code(404).send({
				error: "ImagingStudyNotFound",
				message: "Исследование КТ не найдено.",
			});
		}

		await resolveUnmatchedImagingTaskInTx(tx, organizationId, parsed.data.studyId, "dismissed");

		return reply.send({
			success: true,
			message: "Исследование скрыто из очереди входящих КТ.",
		});
		},
	});
}
