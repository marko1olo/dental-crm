import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { getLabOrderByToken } from "../../db/labQuery.js";
import { getApiContainerForRequest } from "../../di/createApiContainer.js";
import {
	getLabScanDownloadPresignedUrl,
	isS3DirectUploadConfigured,
} from "../../services/labScanDirectUpload.js";

const portalScanParamsSchema = z
	.object({
		token: z.string(),
	})
	.passthrough();

const portalScanQuerySchema = z
	.object({
		storageKey: z.string().refine((v) => v.trim().length > 0),
		expiresInSeconds: z.string().optional(),
	})
	.passthrough();

export async function handlePortalLabScanDownloadUrl(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const parsedParams = portalScanParamsSchema.safeParse(request.params);
	const token = parsedParams.success ? parsedParams.data.token : "";
	if (!token) {
		return reply.code(400).send({
			error: "TokenRequired",
			message: "Токен наряда обязателен.",
		});
	}

	const order = await getLabOrderByToken(token);
	if (!order) {
		return reply.code(404).send({
			error: "LabOrderNotFound",
			message: "Заказ-наряд ЗТЛ не найден или ссылка недействительна.",
		});
	}

	const parsedQuery = portalScanQuerySchema.safeParse(request.query);
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "BadRequest",
			message: "Параметр storageKey обязателен.",
		});
	}
	const storageKey = parsedQuery.data.storageKey;

	const orgClean = order.organizationId.replace(/[^a-zA-Z0-9_-]/g, "");
	const orderClean = order.id.replace(/[^a-zA-Z0-9_-]/g, "");
	const expectedPrefix = `org_${orgClean}/lab_orders/${orderClean}/`;
	if (!storageKey.startsWith(expectedPrefix)) {
		return reply.code(403).send({
			error: "AccessDenied",
			message: "Доступ к файлам скана чужого наряда или клиники запрещен.",
		});
	}

	const expiresInSeconds =
		typeof parsedQuery.data.expiresInSeconds === "string"
			? Number.parseInt(parsedQuery.data.expiresInSeconds, 10)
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

	return reply.send({
		success: true,
		isDirectS3: isS3DirectUploadConfigured(),
		...presigned,
	});
}
