import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx } from "../../../db/rls.js";
import { requireOrganizationId } from "../../../security/identity.js";
import {
	enforceClinicalDicomAccess,
	normalizeUid,
	organizationExists,
	resolveInstanceFilePath,
	streamDicomFileResponse,
	UUID_SHAPE,
} from "../../dicomwebHelpers.js";
import { safeLogError } from "../../../observability/logger.js";

export async function handleWadoRetrieveInstance(
	request: FastifyRequest<{ Params: { studyUid: string; seriesUid: string; instanceUid: string } }>,
	reply: FastifyReply,
) {
	const organizationId = requireOrganizationId(request, reply);
	if (!organizationId) return reply;

	if (!enforceClinicalDicomAccess(request, reply, "КТ / DICOM снимку")) return reply;

	const rawStudyUid = request.params.studyUid?.trim();
	const rawSeriesUid = request.params.seriesUid?.trim();
	const rawInstanceUid = request.params.instanceUid?.trim();

	if (!rawStudyUid || !rawSeriesUid || !rawInstanceUid) {
		return reply.code(400).send({ error: "DicomInstanceUidMissing", message: "В адресе должны быть указаны UID исследования, серии и объекта." });
	}

	const studyUid = normalizeUid(rawStudyUid);
	const seriesUid = normalizeUid(rawSeriesUid);
	const instanceUid = normalizeUid(rawInstanceUid);

	if (!UUID_SHAPE.test(organizationId)) {
		return reply.code(403).send({ error: "OrganizationUnknown", message: "Снимок не выдан: организация из токена не существует." });
	}

	const resolution = await withTenantReadCtx(organizationId, async (tx) => {
		let organizationKnown: boolean;
		try {
			organizationKnown = await organizationExists(organizationId, tx);
		} catch (lookupError: unknown) {
			request.log.warn(
				{ err: safeLogError(lookupError), organizationId },
				"Organization lookup failed while resolving WADO DICOM instance",
			);
			return { organizationCheckFailed: true as const, lookupError, organizationKnown: false, filePath: null };
		}
		if (!organizationKnown || !studyUid || !seriesUid || !instanceUid) {
			return { organizationCheckFailed: false as const, lookupError: null, organizationKnown, filePath: null };
		}
		return {
			organizationCheckFailed: false as const, lookupError: null, organizationKnown,
			filePath: await resolveInstanceFilePath(organizationId, studyUid, seriesUid, instanceUid, tx),
		};
	});

	if (resolution.organizationCheckFailed) {
		return reply.code(503).send({ error: "OrganizationCheckUnavailable", message: "Снимок не выдан: не удалось проверить организацию запроса." });
	}
	if (!resolution.organizationKnown) {
		return reply.code(403).send({ error: "OrganizationUnknown", message: "Снимок не выдан: организация из токена не существует." });
	}

	const filePath = resolution.filePath;
	if (!filePath) {
		return reply.code(404).send({
			error: "DicomInstanceNotFound", message: "Снимок с таким UID в этой клинике не найден.",
			studyUid: studyUid ?? rawStudyUid, seriesUid: seriesUid ?? rawSeriesUid, instanceUid: instanceUid ?? rawInstanceUid,
		});
	}

	return streamDicomFileResponse(request, reply, filePath, "application/dicom");
}
