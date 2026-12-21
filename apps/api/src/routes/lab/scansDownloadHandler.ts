import { isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import { getApiContainerForRequest } from "../../di/createApiContainer.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { labOrders } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	getLabScanDownloadPresignedUrl,
	isS3DirectUploadConfigured,
} from "../../services/labScanDirectUpload.js";

const labScanDownloadParamsSchema = z
	.object({
		id: z.string(),
	})
	.passthrough();

const labScanDownloadQuerySchema = z
	.object({
		storageKey: z.string().refine((v) => v.trim().length > 0),
		expiresInSeconds: z.string().optional(),
	})
	.passthrough();

export async function handleLabScanDownloadUrl(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId?: string; runReadTx?: TenantTxRunner },
) {
	const parsedParams = labScanDownloadParamsSchema.safeParse(request.params);
	const id = parsedParams.success ? parsedParams.data.id : "";
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.read", {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		});
		if (!principal) return;
		orgId = principal.organizationId;
	}

	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор заказа ЗТЛ (ожидается UUID).",
		});
	}

	const parsedQuery = labScanDownloadQuerySchema.safeParse(request.query);
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "BadRequest",
			message: "Параметр storageKey обязателен.",
		});
	}
	const storageKey = parsedQuery.data.storageKey;

	const readTx: TenantTxRunner =
		ctx?.runReadTx ?? ((fn) => withTenantReadCtx(orgId, fn));
	const order = await readTx(async (tx) => {
		const [found] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
			.limit(1);
		return found ?? null;
	});

	if (!order) {
		return reply.code(404).send({
			error: "LabOrderNotFound",
			message: "Заказ-наряд ЗТЛ не найден.",
		});
	}

	const orgClean = orgId.replace(/[^a-zA-Z0-9_-]/g, "");
	const orderClean = id.replace(/[^a-zA-Z0-9_-]/g, "");
	const expectedPrefix = `org_${orgClean}/lab_orders/${orderClean}/`;
	const lowerKey = storageKey.toLowerCase();
	const hasTraversal =
		storageKey.includes("\\") ||
		storageKey.includes("\0") ||
		storageKey.includes("..") ||
		lowerKey.includes("%2e") ||
		lowerKey.includes("%2f") ||
		lowerKey.includes("%5c");
	const relativeFileSegment = storageKey.startsWith(expectedPrefix)
		? storageKey.slice(expectedPrefix.length)
		: "";
	if (
		hasTraversal ||
		!storageKey.startsWith(expectedPrefix) ||
		!relativeFileSegment ||
		relativeFileSegment.includes("/")
	) {
		return reply.code(403).send({
			error: "AccessDenied",
			message: "Доступ к файлам скана другого наряда или клиники запрещен.",
		});
	}

	const rawExpires = parsedQuery.data.expiresInSeconds;
	const expiresInSeconds =
		typeof rawExpires === "string"
			? Number.parseInt(rawExpires, 10)
			: undefined;
	const container = getApiContainerForRequest(request);
	const presigned = getLabScanDownloadPresignedUrl({
		storageKey,
		expiresInSeconds: Number.isNaN(expiresInSeconds) ? undefined : expiresInSeconds,
		...(container
			? {
					secretOptions: {
						allowEphemeralSecret: container.policies.allowEphemeralDirectStorageSecret,
						ephemeralSecretCache: container.state.directStorageEphemeralSecret,
					},
				}
			: {}),
	});

	await auditMedicalAccessFromRequest(request, {
		organizationId: orgId,
		action: "VIEW_LAB_SCAN_DOWNLOAD_URL",
		diagnosis: "Получение ссылки на скачивание 3D-скана наряда ЗТЛ",
		metadata: { labOrderId: id },
	});

	return reply.send({
		success: true,
		isDirectS3: isS3DirectUploadConfigured(),
		...presigned,
	});
}
