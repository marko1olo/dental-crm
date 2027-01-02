import { createReadStream } from "node:fs";
import { and, eq } from "drizzle-orm";
import { imagingStudySchema, isValidToothFdi } from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { imagingStudies, visits, xrayScans } from "../../../db/schema.js";
import {
	bindPatientToStudyInDb,
	getImagingStudyById,
	getImagingStudiesWithFilters,
	mirrorBoundStudyToXrayScansInTx,
	unbindPatientFromStudyInDb,
	updateImagingStudyInDb,
} from "../../../db/imagingQuery.js";
import { resolveCanonicalPatientInTx } from "../../../db/imaging/imagingStudyBinding.js";
import {
	LocalPacsStorageService,
	PathTraversalError,
	TenantIsolationError,
	assertPacsPathNoSymlinkEscapeInAllowedRoots,
} from "../../../services/imaging/localPacsStorageService.js";
import { autoBindUnassignedStudies } from "../patientFioBindingEngine.js";
import {
	ensureClinicalImagingAccess,
	getImagingOrganizationId,
	inferMimeTypeFromStoragePath,
	sendImagingStudyNotFound,
	type StudiesMutationContext,
	type StudiesQueryContext,
	type StudiesReadContext,
} from "../imagingHelpers.js";
import { parseDicomHeader, readFilePrefixAsync } from "../dicomParsing.js";
import { isDemoOperationAllowed } from "../../demo/demoRoutes.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import { recordStudySanpinDose, removeStudySanpinDoseInTx } from "../../../services/dicom/ingest/metadataParser.js";
import { resolveUnmatchedImagingTaskInTx } from "../../../services/tasks/actionTaskMaterializer.js";
import { attachResponseStreamAbortGuard } from "../../../lib/outboundCircuitBreaker.js";
import { safeLogError } from "../../../observability/logger.js";

const studyIdParamSchema = z.object({
	id: z.string().uuid("Некорректный идентификатор снимка (ожидается UUID)."),
});

export async function bindPatientHandler({ principal, tx, organizationId: orgId, request, reply }: StudiesMutationContext) {
	if (!ensureClinicalImagingAccess(principal, request, reply, "привязке снимка к пациенту")) {
		return;
	}
	const paramParsed = studyIdParamSchema.safeParse(request.params);
	if (!paramParsed.success) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}
	const { id } = paramParsed.data;

	const bindBodySchema = z
		.object({
			patientId: z.string().uuid("Некорректный UUID пациента."),
		})
		.strict();
	const parsed = bindBodySchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({ error: "ValidationError", message: "Необходимо передать валидный ID пациента в поле patientId.", details: parsed.error.issues });
	}

	try {
		const [previousStudy] = await tx
			.select({
				id: imagingStudies.id,
				patientId: imagingStudies.patientId,
				dicomStudyUid: imagingStudies.dicomStudyUid,
				studyInstanceUid: imagingStudies.studyInstanceUid,
			})
			.from(imagingStudies)
			.where(and(eq(imagingStudies.organizationId, orgId), eq(imagingStudies.id, id)))
			.for("update")
			.limit(1);

		const study = await bindPatientToStudyInDb(orgId, id, parsed.data.patientId, tx);
		if (!study) return sendImagingStudyNotFound(reply);

		const effectivePatientId = study.patientId ?? parsed.data.patientId;
		if (previousStudy?.patientId && previousStudy.patientId !== effectivePatientId) {
			const previousPatientIds = new Set<string>([previousStudy.patientId]);
			const canonicalPrev = await resolveCanonicalPatientInTx(tx, orgId, previousStudy.patientId);
			if (canonicalPrev && canonicalPrev.id !== effectivePatientId) {
				previousPatientIds.add(canonicalPrev.id);
			}
			const doseTokens = [
				previousStudy.dicomStudyUid,
				previousStudy.studyInstanceUid,
				`study-${id}`,
			];
			const sortedPrevPatientIds = [...previousPatientIds].sort();
			for (const prevPatientId of sortedPrevPatientIds) {
				await removeStudySanpinDoseInTx(tx, orgId, prevPatientId, doseTokens);
			}
		}
		await mirrorBoundStudyToXrayScansInTx(
			tx,
			orgId,
			study,
			effectivePatientId,
			inferMimeTypeFromStoragePath(study.storagePath),
		);

		await recordStudySanpinDose(orgId, effectivePatientId, study, null, tx);

		await resolveUnmatchedImagingTaskInTx(tx, orgId, id, "bound");

		return reply.code(200).send(imagingStudySchema.parse(study));
	} catch (err: unknown) {
		request.log.warn({ err: safeLogError(err), studyId: id, organizationId: orgId }, "Failed to bind imaging study to patient");
		return reply.code(400).send({
			error: "BindingFailed",
			message: "Не удалось привязать снимок к пациенту. Проверьте выбранную карту и повторите попытку.",
		});
	}
}

export async function bindToothHandler({ principal, tx, organizationId: orgId, request, reply }: StudiesMutationContext) {
	if (!ensureClinicalImagingAccess(principal, request, reply, "привязке зуба к снимку")) {
		return;
	}
	const paramParsed = studyIdParamSchema.safeParse(request.params);
	if (!paramParsed.success) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}
	const { id } = paramParsed.data;

	const bindToothBodySchema = z.object({ toothCode: z.string().trim().max(16).nullable().optional() }).strict();
	const parsed = bindToothBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный номер зуба.", details: parsed.error.issues });
	}

	const formatted = parsed.data.toothCode?.trim() || null;
	if (formatted) {
		const num = Number(formatted);
		if (Number.isNaN(num) || !isValidToothFdi(num)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: `Некорректный номер зуба по стандарту FDI (ISO 3950): "${formatted}". Допустимы постоянные 11–48 и молочные 51–85.`,
			});
		}
	}

	const updated = await updateImagingStudyInDb(
		orgId,
		id,
		{ toothCode: formatted, region: formatted ? `Зуб ${formatted}` : null },
		tx,
	);
	if (!updated) return sendImagingStudyNotFound(reply);

	await tx
		.update(xrayScans)
		.set({ toothCode: formatted, updatedAt: new Date() })
		.where(and(eq(xrayScans.id, id), eq(xrayScans.organizationId, orgId)));

	return reply.code(200).send(imagingStudySchema.parse(updated));
}

function isDirectFastifyArgs(
	ctxOrReq: StudiesMutationContext | FastifyRequest,
	maybeReply: FastifyReply | undefined,
): ctxOrReq is FastifyRequest {
	return maybeReply !== undefined && !("organizationId" in ctxOrReq);
}

export async function bindVisitHandler(
	ctxOrReq: StudiesMutationContext | FastifyRequest,
	maybeReply?: FastifyReply,
) {
	let orgId: string;
	let runWithTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	let request: FastifyRequest;
	let reply: FastifyReply;
	let principal: StudiesMutationContext["principal"] = null;
	if (isDirectFastifyArgs(ctxOrReq, maybeReply) && maybeReply) {
		request = ctxOrReq;
		reply = maybeReply;
		const resolvedOrgId = getImagingOrganizationId(request, reply);
		if (!resolvedOrgId) return;
		orgId = resolvedOrgId;
		runWithTx = (fn) => withTenantWriteCtx(orgId, fn);
	} else if (!("organizationId" in ctxOrReq)) {
		return;
	} else {
		orgId = ctxOrReq.organizationId;
		const activeTx = ctxOrReq.tx;
		runWithTx = (fn) => fn(activeTx);
		request = ctxOrReq.request;
		reply = ctxOrReq.reply;
		principal = ctxOrReq.principal;
	}
	if (!ensureClinicalImagingAccess(principal, request, reply, "привязке снимка к приёму")) {
		return;
	}
	const paramParsed = studyIdParamSchema.safeParse(request.params);
	if (!paramParsed.success) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}
	const { id } = paramParsed.data;

	const bindVisitBodySchema = z
		.object({
			visitId: z.string().uuid().nullable().optional(),
			toothCode: z.string().trim().max(16).nullable().optional(),
		})
		.strict();
	const parsed = bindVisitBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры привязки к приёму.",
			details: parsed.error.issues,
		});
	}

	const { visitId, toothCode } = parsed.data;
	let formattedTooth: string | null = null;
	if (toothCode) {
		const num = Number(toothCode.trim());
		if (Number.isNaN(num) || !isValidToothFdi(num)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: `Некорректный номер зуба по стандарту FDI (ISO 3950): "${toothCode}". Допустимы постоянные 11–48 и молочные 51–85.`,
			});
		}
		formattedTooth = String(num);
	}

	try {
		const updated = await runWithTx(async (tx) => {
			if (visitId !== undefined && visitId !== null) {
				const [existingStudy] = await tx
					.select({ id: imagingStudies.id, patientId: imagingStudies.patientId })
					.from(imagingStudies)
					.where(and(eq(imagingStudies.id, id), eq(imagingStudies.organizationId, orgId)))
					.limit(1);
				if (!existingStudy) {
					return { kind: "study_not_found" as const };
				}
				const [visit] = await tx
					.select({ id: visits.id, patientId: visits.patientId })
					.from(visits)
					.where(and(eq(visits.id, visitId), eq(visits.organizationId, orgId)))
					.limit(1);
				if (!visit) {
					return { kind: "visit_not_found" as const };
				}
				if (existingStudy.patientId && visit.patientId !== existingStudy.patientId) {
					return { kind: "visit_patient_mismatch" as const };
				}
			}

			const updatePayload: {
				visitId?: string | null | undefined;
				toothCode?: string | null | undefined;
				region?: string | null | undefined;
			} = {};

			if (visitId !== undefined) {
				updatePayload.visitId = visitId;
			}
			if (formattedTooth !== null) {
				updatePayload.toothCode = formattedTooth;
				updatePayload.region = `Зуб ${formattedTooth}`;
			}

			const study = await updateImagingStudyInDb(orgId, id, updatePayload, tx);
			if (study) {
				const xrayUpdates: Partial<typeof xrayScans.$inferInsert> = {};
				if (visitId !== undefined) xrayUpdates.visitId = visitId;
				if (formattedTooth !== null) xrayUpdates.toothCode = formattedTooth;

				if (Object.keys(xrayUpdates).length > 0) {
					await tx
						.update(xrayScans)
						.set({ ...xrayUpdates, updatedAt: new Date() })
						.where(and(eq(xrayScans.id, id), eq(xrayScans.organizationId, orgId)));
				}
			}
			return { kind: "ok" as const, study };
		});

		if (updated.kind === "study_not_found" || (updated.kind === "ok" && !updated.study)) {
			return sendImagingStudyNotFound(reply);
		}
		if (updated.kind === "visit_not_found") {
			return reply.code(404).send({
				error: "VisitNotFound",
				message: "Приём не найден в организации клиники.",
			});
		}
		if (updated.kind === "visit_patient_mismatch") {
			return reply.code(409).send({
				error: "VisitPatientMismatch",
				message: "Нельзя привязать снимок к приёму другого пациента.",
			});
		}
		return reply.code(200).send(imagingStudySchema.parse(updated.study));
	} catch (err: unknown) {
		request.log.warn({ err: safeLogError(err), studyId: id, organizationId: orgId }, "Failed to bind imaging study to visit");
		return reply.code(400).send({
			error: "BindingFailed",
			message: "Не удалось привязать снимок к приёму. Проверьте данные приёма и повторите попытку.",
		});
	}
}

export async function unbindPatientHandler({ principal, tx, organizationId: orgId, request, reply }: StudiesMutationContext) {
	if (!ensureClinicalImagingAccess(principal, request, reply, "отвязке снимка от пациента")) {
		return;
	}
	const paramParsed = studyIdParamSchema.safeParse(request.params);
	if (!paramParsed.success) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}
	const { id } = paramParsed.data;

	try {
		const updated = await unbindPatientFromStudyInDb(orgId, id, tx);
		if (!updated) return sendImagingStudyNotFound(reply);
		await tx
			.delete(xrayScans)
			.where(and(eq(xrayScans.id, id), eq(xrayScans.organizationId, orgId)));
		return reply.code(200).send(imagingStudySchema.parse(updated));
	} catch (err: unknown) {
		request.log.warn({ err: safeLogError(err), studyId: id, organizationId: orgId }, "Failed to unbind imaging study from patient");
		return reply.code(400).send({
			error: "UnbindingFailed",
			message: "Не удалось отвязать снимок от пациента. Повторите попытку.",
		});
	}
}

export async function autoBindHandler({ principal, organizationId: orgId, request, reply }: StudiesMutationContext) {
	if (!ensureClinicalImagingAccess(principal, request, reply, "автоматической привязке снимков")) {
		return;
	}
	const summary = await autoBindUnassignedStudies(orgId);
	return reply.code(200).send(summary);
}

const cbctTunerQuerySchema = z.object({
	demo: z.string().optional(),
	id: z.string().optional(),
}).strict();

export async function cbctTunerPatientsHandler({ principal, organizationId: orgId, request, reply }: StudiesQueryContext) {
	const staffRole = principal?.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.imaging.read",
			role: staffRole,
			message: `Отказ в доступе к списку КТ-исследований: ${evalAccess.reason}`,
		});
	}

	const parsedQuery = cbctTunerQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры запроса тюнера КЛКТ.",
			details: parsedQuery.error.issues,
		});
	}
	const query = parsedQuery.data;
	const isDemo = (query.demo === "true" || process.env.DENTE_DEMO_MODE === "true") && isDemoOperationAllowed(request);
	if (isDemo) {
		return reply.send({
			ok: true,
			patients: [{ id: "sample", name: "Демо Пациент", badge: "CBCT", type: "series", description: "Демонстрационный снимок КТ", available: true }],
		});
	}

	try {
		const studies = await getImagingStudiesWithFilters(orgId, { limit: 50 });
		const ctStudies = studies.filter(
			(s) => s.kind === "cbct" || s.kind === "opg" || s.modality === "CT" || s.modality === "CBCT" || s.modality === "PAN",
		);

		const patientList = ctStudies.map((s) => ({
			id: s.id,
			name: s.patientFullName || s.dicomPatientName || "Пациент без имени",
			badge: s.kind === "cbct" ? "CBCT" : s.kind === "opg" ? "OPG" : "X-RAY",
			type: s.kind === "cbct" ? "series" : "single",
			description: s.title || (s.toothCode ? `Зуб #${s.toothCode}` : "3D КЛКТ / Панорама"),
			available: Boolean(s.storagePath),
		}));

		return reply.send({
			ok: true,
			patients: patientList,
		});
	} catch (err) {
		request.log.warn({ err }, "Failed to list CBCT tuner patients");
		return reply.code(500).send({
			ok: false,
			error: "CbctPatientsQueryFailed",
			message: "Не удалось загрузить список КТ-исследований. Повторите попытку.",
		});
	}
}

export async function cbctTunerVolumeHandler({ principal, organizationId: orgId, runReadTx, request, reply }: StudiesReadContext) {
	const staffRole = principal?.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.imaging.read",
			role: staffRole,
			message: `Отказ в доступе к объёму КЛКТ: ${evalAccess.reason}`,
		});
	}

	const parsedQuery = cbctTunerQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры запроса объема КЛКТ.",
			details: parsedQuery.error.issues,
		});
	}
	const query = parsedQuery.data;
	const isDemo = (query.demo === "true" || process.env.DENTE_DEMO_MODE === "true") && isDemoOperationAllowed(request);
	if (isDemo) {
		const emptyCube = Buffer.alloc(512 * 512 * 2);
		return reply
			.header("Content-Type", "application/octet-stream")
			.header("x-dente-demo-showcase", "true")
			.header("x-cbct-dim-x", "512").header("x-cbct-dim-y", "512").header("x-cbct-dim-z", "1")
			.header("x-cbct-sp-x", "0.25").header("x-cbct-sp-y", "0.25").header("x-cbct-sp-z", "0.25")
			.header("x-cbct-min-hu", "-1000").header("x-cbct-max-hu", "3000")
			.send(emptyCube);
	}

	const requestedStudyId = query.id;
	if (!requestedStudyId) {
		return reply.code(400).send({ error: "BadRequest", message: "Параметр id обязателен для получения КТ-объема." });
	}
	if (!isValidUuid(requestedStudyId)) {
		return reply.code(404).send({ error: "NotFound", message: "КТ-исследование не найдено." });
	}

	let study;
	try {
		study = await runReadTx((tx) => getImagingStudyById(orgId, requestedStudyId, tx));
	} catch (err) {
		request.log.warn({ err, requestedStudyId }, "Failed to read CBCT volume study metadata");
		return reply.code(404).send({ error: "NotFound", message: "КТ-исследование не найдено." });
	}
	if (!study || !study.storagePath) {
		return reply.code(404).send({ error: "NotFound", message: "КТ-исследование не найдено." });
	}

	try {
		const filePath = LocalPacsStorageService.validateAndResolveLocalFilePath(orgId, study.storagePath);
		const verified = await assertPacsPathNoSymlinkEscapeInAllowedRoots(orgId, filePath);
		if (!verified.lstat.isFile()) {
			return reply.code(404).send({ error: "NotFound", message: "Файл КТ-исследования не найден на диске." });
		}

		let dimX = 512;
		let dimY = 512;
		let dimZ = study.sliceCount && study.sliceCount > 0 ? study.sliceCount : 1;
		if (study.dimensions) {
			const parts = study.dimensions.toLowerCase().split(/[x×]/).map((p) => Number.parseInt(p.trim(), 10)).filter((n) => !Number.isNaN(n) && n > 0);
			const [d0, d1, d2] = parts;
			if (d0 !== undefined && d1 !== undefined) {
				dimX = d0;
				dimY = d1;
				if (d2 !== undefined) dimZ = d2;
			}
		}

		let spX = 0.25;
		let spY = 0.25;
		let spZ = 0.25;
		if (study.voxelSpacing) {
			const spParts = study.voxelSpacing.toLowerCase().replace(/mm/g, "").split(/[x×]/).map((p) => Number.parseFloat(p.trim())).filter((n) => !Number.isNaN(n) && n > 0);
			const [s0, s1, s2] = spParts;
			if (s0 !== undefined) {
				spX = s0;
				spY = s1 ?? s0;
				spZ = s2 ?? s1 ?? s0;
			}
		}

		if (!study.dimensions) {
			try {
				const prefix = await readFilePrefixAsync(filePath, 65536);
				const meta = parseDicomHeader(prefix);
				if (meta.imageColumns && meta.imageRows) {
					dimX = meta.imageColumns;
					dimY = meta.imageRows;
				}
			} catch (err: unknown) {
				request.log.warn(
					{ err: safeLogError(err), studyId: requestedStudyId },
					"Failed to inspect DICOM dimensions header; falling back to default 512x512",
				);
			}
		}

		reply.header("Content-Type", "application/octet-stream");
		reply.header("X-Content-Type-Options", "nosniff");
		reply.header("x-cbct-dim-x", String(dimX)).header("x-cbct-dim-y", String(dimY)).header("x-cbct-dim-z", String(dimZ));
		reply.header("x-cbct-sp-x", String(spX)).header("x-cbct-sp-y", String(spY)).header("x-cbct-sp-z", String(spZ));
		reply.header("x-cbct-min-hu", "-1000").header("x-cbct-max-hu", "3000");
		const stream = createReadStream(filePath);
		attachResponseStreamAbortGuard(reply.raw, stream);
		return reply.send(stream);
	} catch (err) {
		if (err instanceof PathTraversalError || err instanceof TenantIsolationError) {
			return reply.code(403).send({ error: "Forbidden", message: "Доступ к файлу КТ заблокирован." });
		}
		return reply.code(404).send({ error: "NotFound", message: "Файл КТ-исследования не найден на диске." });
	}
}
