import { readFile } from "node:fs/promises";
import {
	LocalPacsStorageService,
	PathTraversalError,
	TenantIsolationError,
	assertPacsPathNoSymlinkEscapeInAllowedRoots,
} from "../../services/imaging/localPacsStorageService.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { sendImagingStudyNotFound } from "./imagingHelpers.js";
import { analyzeVisiographImage } from "../../ai/visiograph.js";
import { analyzeImagingStudy } from "../../ai/visionAnalyzer.js";
import type {
	ToothFindingUpdate,
	VisionAttentionZone,
} from "../../ai/vision/visionTypes.js";
import { runWithAiPrivacyContext } from "../../ai/privacy/index.js";
import {
	getImagingStudyById,
	updateImagingStudyAiSummaryInDb,
} from "../../db/imagingQuery.js";
import {
	saveImagingAiAnnotationsForStudy,
	saveRadiologyAiFindingsForStudy,
} from "../../db/imagingMeasurementsQuery.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import type { ImagingQualityGateResult } from "@dental/shared";
import { parseDicomFirstFramePixel } from "./previewModules/firstFramePixelParser.js";
import { assessImagingQualitySafe } from "../../services/ai/imagingQualityGate.js";

const MAX_AI_BASE64_CHARS = 32 * 1024 * 1024;

export const imagingAiAnalysisBodySchema = z
	.object({
		imageBase64: z.string().max(MAX_AI_BASE64_CHARS).optional().default(""),
		toothCode: z.string().trim().min(1).max(16).optional().nullable(),
		patientId: z.string().uuid().optional().nullable(),
		visitId: z.string().uuid().optional().nullable(),
		studyId: z.string().uuid().optional().nullable(),
		focus: z.enum(["caries", "perio", "endo"]).optional().nullable(),
	})
	.strict();

export type ImagingAiAnalysisBody = z.infer<typeof imagingAiAnalysisBodySchema>;

const studyAnalyzeParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор снимка (ожидается UUID)."),
	})
	.strict();

function convertBufferToVisionDataUrl(buf: Buffer, filePath?: string): string {
	const isJpeg =
		buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
	const isPng =
		buf.length > 4 &&
		buf[0] === 0x89 &&
		buf[1] === 0x50 &&
		buf[2] === 0x4e &&
		buf[3] === 0x47;
	if (isJpeg) {
		return `data:image/jpeg;base64,${buf.toString("base64")}`;
	}
	if (isPng) {
		return `data:image/png;base64,${buf.toString("base64")}`;
	}

	const isDicom =
		(buf.length >= 132 && buf.toString("latin1", 128, 132) === "DICM") ||
		(filePath ? /\.dcm$/i.test(filePath) : false);

	if (isDicom) {
		const parsed = parseDicomFirstFramePixel(buf, 1024);
		if (parsed.status === "ready" && parsed.imageDataUrl) {
			return parsed.imageDataUrl;
		}
		throw new Error(
			"Не удалось декодировать срез DICOM для ИИ-анализа. Формат требует конвертации или внешнего просмотрщика.",
		);
	}

	return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

function makeClinicalImagingPermission(
	permissionCode: string,
	actionLabel: string,
) {
	return {
		customCheck: (
			principal: VerifiedPrincipal,
			request: FastifyRequest,
			reply: FastifyReply,
		): boolean => {
			const staffRole = principal.userId
				? principal.role
				: (request.user?.role ?? null);
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
				isMedicalWorker: principal.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission: permissionCode,
					role: staffRole,
					message: `Отказ в ${actionLabel}: ${evalAccess.reason}`,
				});
				return false;
			}
			return true;
		},
	};
}

export async function registerAiAnalysisRoutes(app: FastifyInstance) {
	const imagingAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/ai-analysis",
		permission: makeClinicalImagingPermission(
			"clinical.imaging.read",
			"доступе к ИИ-анализу снимков",
		),
		authOptions: imagingAuthOptions,
		bodyLimit: 34 * 1024 * 1024,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "Unauthorized",
					message: "Не указан идентификатор организации.",
				});
			}
			const orgId = organizationId;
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

			if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
				return reply.code(400).send({
					error: "Missing imageBase64",
					message: "Missing imageBase64 or valid studyId",
				});
			}

			const parseResult = imagingAiAnalysisBodySchema.safeParse(request.body);
			if (!parseResult.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса ИИ-анализа снимка",
					details: parseResult.error.flatten(),
				});
			}

			const body = parseResult.data;
			let imageBase64 = body.imageBase64.trim();
			const toothCode = body.toothCode?.trim() ?? null;
			const patientId = body.patientId?.trim() ?? null;
			const studyId = body.studyId?.trim() ?? null;

			let loadedStudyPatientId: string | null = null;
			if (studyId) {
				const study = await runReadTx((tx) =>
					getImagingStudyById(orgId, studyId, tx),
				);
				if (!study) {
					return sendImagingStudyNotFound(reply);
				}
				if (patientId && study.patientId && study.patientId !== patientId) {
					return reply.code(409).send({
						error: "StudyPatientMismatch",
						message: "Указанное исследование принадлежит другому пациенту.",
					});
				}
				loadedStudyPatientId = study.patientId ?? null;
				if (!imageBase64 && study.storagePath) {
					const maxAnalyzableBytes = Number(
						process.env.DENTE_AI_IMAGE_MAX_BYTES ?? 24 * 1024 * 1024,
					);
					try {
						const resolved = LocalPacsStorageService.validateAndResolveLocalFilePath(
							orgId,
							study.storagePath,
						);
						const verified = await assertPacsPathNoSymlinkEscapeInAllowedRoots(
							orgId,
							resolved,
						);
						if (verified.lstat.isFile()) {
							if (verified.lstat.size > maxAnalyzableBytes) {
								return reply.code(413).send({
									ok: false,
									error: "ImagingFileTooLarge",
									message: `Файл снимка слишком велик для анализа (${Math.round(verified.lstat.size / 1024 / 1024)} МБ, предел ${Math.round(maxAnalyzableBytes / 1024 / 1024)} МБ). Используйте отдельный кадр вместо полного тома.`,
								});
							}
							const buf = await readFile(resolved);
							imageBase64 = convertBufferToVisionDataUrl(buf, resolved);
						}
					} catch (readErr) {
						if (readErr instanceof PathTraversalError || readErr instanceof TenantIsolationError) {
							return reply.code(403).send({
								ok: false,
								error: "ImagingStorageAccessDenied",
								message: "Файл снимка находится за пределами разрешенного хранилища клиники.",
							});
						}
						request.log.warn(
							{ readErr, studyId },
							"Could not read study storage file for AI analysis",
						);
					}
				}
			}

			if (!imageBase64) {
				return reply.code(400).send({
					error: "Missing imageBase64",
					message: "Missing imageBase64 or valid studyId",
				});
			}

			try {
				// First attempt deep analysis via visionAnalyzer (CLAHE + Pass-1/Pass-2)
				let report = "";
				let summary = "";
				let toothStates: Record<string, string> = {};
				let toothUpdates: ToothFindingUpdate[] = [];
				let attentionZones: VisionAttentionZone[] = [];
				let warnings: string[] = [];
				const qualityGate: ImagingQualityGateResult | null =
					await assessImagingQualitySafe(imageBase64);

				await runWithAiPrivacyContext(
					{
						organizationId: orgId,
						...(principal?.userId ? { userId: principal.userId } : {}),
						feature: "vision_radiograph_analysis",
					},
					async () => {
						try {
							const analysis = await analyzeImagingStudy(imageBase64, {
								organizationId: orgId,
								...(principal?.userId ? { userId: principal.userId } : {}),
								toothCode: toothCode || undefined,
							});
							summary = analysis.summary;
							report = `### Вспомогательное визуальное описание области интереса\n\n${summary}`;
							toothUpdates = analysis.toothUpdates;
							attentionZones = analysis.attentionZones ?? [];
							for (const u of analysis.toothUpdates) {
								toothStates[u.code] = u.state;
							}
						} catch (primaryErr: unknown) {
							// Secondary attempt: analyzeVisiographImage
							try {
								const visioRes = await analyzeVisiographImage(imageBase64);
								report = visioRes.report;
								summary = visioRes.report.slice(0, 300);
								toothStates = visioRes.toothStates;
								warnings = visioRes.warnings;
								attentionZones = visioRes.attentionZones ?? [];
								if (visioRes.toothUpdates && visioRes.toothUpdates.length > 0) {
									toothUpdates = visioRes.toothUpdates;
								} else {
									for (const [code, state] of Object.entries(toothStates)) {
										toothUpdates.push({
											code,
											state,
											visualRegionNote:
												state === "sound" ? "Без визуальных особенностей" : `Зона визуального внимания: ${state}`,
										});
									}
								}
							} catch (fallbackErr: unknown) {
								request.log.warn(
									{ primaryErr, fallbackErr },
									"AI analysis models unavailable",
								);
								throw Object.assign(new Error("AI_ANALYSIS_FAILED"), {
									isAiUnavailable: true,
								});
							}
						}
					},
				);

				// If studyId is present, persist aiSummary and toothUpdates annotations to db
				if (studyId) {
					const targetPatientId = patientId ?? loadedStudyPatientId;
					await runWriteTx(async (tx) => {
						await updateImagingStudyAiSummaryInDb(orgId, studyId, summary || report, tx);
						if (targetPatientId && toothUpdates.length > 0) {
							await saveImagingAiAnnotationsForStudy(
								orgId,
								studyId,
								targetPatientId,
								toothUpdates,
								tx,
							);
						}
						await saveRadiologyAiFindingsForStudy(
							{
								organizationId: orgId,
								studyId,
								patientId: targetPatientId,
								summary: summary || report,
								toothUpdates,
								attentionZones,
							},
							tx,
						);
					});
				}

				return reply.send({
					ok: true,
					report,
					summary,
					toothStates,
					toothUpdates,
					attentionZones,
					warnings,
					qualityGate,
				});
			} catch (err: unknown) {
				if (err instanceof Error && "isAiUnavailable" in err) {
					return reply.code(503).send({
						ok: false,
						error: "AI_ANALYSIS_FAILED",
						message:
							"Сервис искусственного интеллекта временно недоступен или ключи API не настроены. Повторите попытку позже.",
					});
				}
				request.log.error({ err }, "Imaging AI analysis failed");
				return reply.code(500).send({
					error: "AiAnalysisFailed",
					message: "Ошибка обработки ИИ-анализа снимка.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/studies/:id/analyze",
		permission: makeClinicalImagingPermission(
			"clinical.imaging.write",
			"запуске ИИ-анализа снимка",
		),
		authOptions: imagingAuthOptions,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "Unauthorized",
					message: "Не указан идентификатор организации.",
				});
			}
			const orgId = organizationId;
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

			const paramsParsed = studyAnalyzeParamsSchema.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор снимка (ожидается UUID).",
				});
			}
			const { id } = paramsParsed.data;
			const study = await runReadTx((tx) => getImagingStudyById(orgId, id, tx));
			if (!study) return sendImagingStudyNotFound(reply);

			// БЫЛО: если файл снимка отсутствовал или не читался, в модель отправлялся
			// ПУСТОЙ БЕЛЫЙ ПИКСЕЛЬ 1×1, а результат возвращался как ok:true вместе с
			// предложениями по изменению зубной формулы. Врач получал уверенное
			// заключение по снимку, который никто не открывал, и не мог отличить его
			// от настоящего: блок catch превращал ошибку доступа к файлу в «анализ».
			if (!study.storagePath) {
				return reply.code(422).send({
					ok: false,
					error: "ImagingFileMissing",
					message:
						"У исследования не указан файл снимка. Анализ невозможен — загрузите изображение.",
				});
			}
			let resolvedStoragePath: string;
			try {
				resolvedStoragePath = LocalPacsStorageService.validateAndResolveLocalFilePath(
					orgId,
					study.storagePath,
				);
			} catch (err) {
				if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
					return reply.code(403).send({
						ok: false,
						error: "ImagingStorageAccessDenied",
						message:
							"Файл снимка находится за пределами разрешенного хранилища клиники.",
					});
				}
				return reply.code(400).send({
					ok: false,
					error: "InvalidPath",
					message: "Недопустимый путь к файлу снимка.",
				});
			}

			const maxAnalyzableBytes = Number(
				process.env.DENTE_AI_IMAGE_MAX_BYTES ?? 24 * 1024 * 1024,
			);
			let imageBase64: string;
			try {
				const verified = await assertPacsPathNoSymlinkEscapeInAllowedRoots(
					orgId,
					resolvedStoragePath,
				);
				if (!verified.lstat.isFile()) {
					return reply.code(422).send({
						ok: false,
						error: "ImagingFileNotFound",
						message:
							"Файл снимка не найден на диске. Проверьте, что хранилище подключено, и повторите загрузку.",
					});
				}
				const fileSizeBytes = verified.lstat.size;
				if (fileSizeBytes > maxAnalyzableBytes) {
					return reply.code(413).send({
						ok: false,
						error: "ImagingFileTooLarge",
						message: `Файл снимка слишком велик для анализа (${Math.round(fileSizeBytes / 1024 / 1024)} МБ, предел ${Math.round(maxAnalyzableBytes / 1024 / 1024)} МБ). Используйте отдельный кадр вместо полного тома.`,
					});
				}
				const buf = await readFile(resolvedStoragePath);
				imageBase64 = convertBufferToVisionDataUrl(buf, resolvedStoragePath);
			} catch (readError) {
				if (readError instanceof PathTraversalError || readError instanceof TenantIsolationError) {
					return reply.code(403).send({
						ok: false,
						error: "ImagingStorageAccessDenied",
						message:
							"Файл снимка находится за пределами разрешенного хранилища клиники.",
					});
				}
				const errCode =
					typeof readError === "object" && readError !== null && "code" in readError
						? Reflect.get(readError, "code")
						: undefined;
				if (errCode === "ENOENT") {
					return reply.code(422).send({
						ok: false,
						error: "ImagingFileNotFound",
						message:
							"Файл снимка не найден на диске. Проверьте, что хранилище подключено, и повторите загрузку.",
					});
				}
				request.log.error(
					{ err: readError, storagePath: resolvedStoragePath },
					"[imaging] Не удалось прочитать файл снимка",
				);
				return reply.code(422).send({
					ok: false,
					error: "ImagingFileUnreadable",
					message:
						"Файл снимка не читается: нет прав доступа или файл повреждён. Анализ не выполнялся.",
				});
			}

			try {
				const qualityGate: ImagingQualityGateResult | null =
					await assessImagingQualitySafe(imageBase64);
				const analysisResult = await runWithAiPrivacyContext(
					{
						organizationId: orgId,
						...(principal?.userId ? { userId: principal.userId } : {}),
						feature: "vision_radiograph_analysis",
					},
					() =>
						analyzeImagingStudy(imageBase64, {
							organizationId: orgId,
							...(principal?.userId ? { userId: principal.userId } : {}),
						}),
				);
				await runWriteTx(async (tx) => {
					await updateImagingStudyAiSummaryInDb(orgId, id, analysisResult.summary, tx);
					if (
						study.patientId &&
						Array.isArray(analysisResult.toothUpdates) &&
						analysisResult.toothUpdates.length > 0
					) {
						await saveImagingAiAnnotationsForStudy(
							orgId,
							id,
							study.patientId,
							analysisResult.toothUpdates,
							tx,
						);
					}
					await saveRadiologyAiFindingsForStudy(
						{
							organizationId: orgId,
							studyId: id,
							patientId: study.patientId,
							summary: analysisResult.summary,
							toothUpdates: analysisResult.toothUpdates,
							attentionZones: analysisResult.attentionZones,
						},
						tx,
					);
				});
				return reply.code(200).send({ ok: true, analysisResult, qualityGate });
			} catch (err: unknown) {
				request.log.error(
					{ err, studyId: id },
					"[imaging] Ошибка анализа снимка или сохранения визуального описания",
				);
				return reply.code(502).send({
					ok: false,
					message: "Не удалось завершить или сохранить ИИ-анализ снимка.",
				});
			}
		},
	});
}
