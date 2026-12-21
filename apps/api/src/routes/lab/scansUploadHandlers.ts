import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { generateUuidV7, isValidUuid } from "@dental/shared";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import { getApiContainerForRequest } from "../../di/createApiContainer.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { labOrders } from "../../db/schema.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { evaluateLabClinicalAccess } from "./ordersCrudRoutes.js";
import {
	getLabScanDownloadPresignedUrl,
	getLabScanUploadPresignedUrl,
	isS3DirectUploadConfigured,
	validateScanFileMeta,
} from "../../services/labScanDirectUpload.js";

const labScanUploadParamsSchema = z
	.object({
		id: z.string(),
	})
	.passthrough();

const labScanUploadBodySchema = z
	.object({
		fileName: z.string().min(1),
		fileSizeBytes: z.number().optional(),
		expiresInSeconds: z.number().optional(),
	})
	.passthrough();

export async function handleLabScanUploadUrl(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId?: string; runReadTx?: TenantTxRunner },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.write", {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			requireStaffToken: true,
		});
		if (!principal) return reply;
		orgId = principal.organizationId;
	}

	const { staffRole, evalAccess } = evaluateLabClinicalAccess(request);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.write",
			role: staffRole,
			message: `Отказ в загрузке скана ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const rawIdempotencyKey =
		(typeof request.headers?.["idempotency-key"] === "string"
			? request.headers["idempotency-key"]
			: undefined) ??
		(typeof request.headers?.["x-idempotency-key"] === "string"
			? request.headers["x-idempotency-key"]
			: undefined) ??
		(typeof request.headers?.["Idempotency-Key"] === "string"
			? request.headers["Idempotency-Key"]
			: undefined);

	let idempotencyKey = rawIdempotencyKey?.trim();
	if (!idempotencyKey) {
		idempotencyKey = generateUuidV7();
	} else if (!isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
		});
	}
	reply.header("Idempotency-Key", idempotencyKey);

	const parsedParams = labScanUploadParamsSchema.safeParse(request.params);
	const id = parsedParams.success ? parsedParams.data.id : "";
	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор заказа ЗТЛ (ожидается UUID).",
		});
	}
	const parsedBody = labScanUploadBodySchema.safeParse(request.body);
	if (!parsedBody.success) {
		return reply.code(400).send({
			error: "BadRequest",
			message: "Имя файла скана (fileName) обязательно.",
		});
	}
	const body = parsedBody.data;

	const validation = validateScanFileMeta(body.fileName, body.fileSizeBytes);
	if (!validation.isValid) {
		return reply.code(400).send({
			error: "InvalidScanFile",
			message: validation.error,
		});
	}

	const readTx: TenantTxRunner =
		ctx?.runReadTx ?? ((fn) => withTenantReadCtx(orgId, fn));
	const order = await readTx(async (tx) => {
		const [res] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
			.limit(1);
		return res ?? null;
	});

	if (!order) {
		return reply.code(404).send({
			error: "LabOrderNotFound",
			message: "Заказ-наряд ЗТЛ не найден.",
		});
	}

	const container = getApiContainerForRequest(request);
	const presigned = getLabScanUploadPresignedUrl({
		organizationId: orgId,
		labOrderId: id,
		fileName: body.fileName,
		fileSizeBytes: body.fileSizeBytes,
		expiresInSeconds: body.expiresInSeconds,
		...(container
			? {
					secretOptions: {
						allowEphemeralSecret: container.policies.allowEphemeralDirectStorageSecret,
						ephemeralSecretCache: container.state.directStorageEphemeralSecret,
					},
				}
			: {}),
	});

	return reply.send({
		success: true,
		isDirectS3: isS3DirectUploadConfigured(),
		...presigned,
	});
}

export { handleLabScanDownloadUrl } from "./scansDownloadHandler.js";
