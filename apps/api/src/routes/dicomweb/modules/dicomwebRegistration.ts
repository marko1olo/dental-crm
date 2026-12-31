import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
import { clinicalAdminSecret } from "../../../security/authSecret.js";
import { unguardedBypassAllowed } from "../../../security/bypass.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import type { VerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { registerDicomwebStowRoutes } from "../../dicomwebStow.js";
import { UUID_SHAPE } from "../../dicomwebHelpers.js";
import { handleQidoInstances } from "./qidoInstancesRoute.js";
import { handleQidoSeries } from "./qidoSeriesRoute.js";
import { handleQidoStudies } from "./qidoStudiesRoute.js";
import { handleWadoRetrieveFrames } from "./wadoFramesRoute.js";
import { handleWadoRetrieveInstance } from "./wadoInstanceRoute.js";
import { handleWadoSeriesMetadata } from "./wadoMetadataRoute.js";

type QidoStudiesQuery = {
	StudyInstanceUID?: string;
	PatientID?: string;
	PatientName?: string;
	limit?: string | number;
	offset?: string | number;
};

type StudyParams = { studyUid: string };
type SeriesParams = { studyUid: string; seriesUid: string };
type InstanceParams = { studyUid: string; seriesUid: string; instanceUid: string };
type FrameParams = {
	studyUid: string;
	seriesUid: string;
	instanceUid: string;
	frame: string;
};

const DICOM_READ_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

function createDicomReadCheck(protectedArea: string) {
	return (
		principal: VerifiedPrincipal,
		request: FastifyRequest,
		reply: FastifyReply,
	): boolean => {
		if (!UUID_SHAPE.test(principal.organizationId)) {
			// Let route handler respond with 403 OrganizationUnknown without extra DB lookups
			return true;
		}
		if (principal.authMode === "clinic_token") {
			const identity = getRequestIdentity(request);
			if (!identity.role) {
				const adminSecret = clinicalAdminSecret();
				if (!adminSecret) {
					if (unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_READS")) {
						return true;
					}
					reply.code(503).send({
						error: "ClinicalReadSecretMissing",
						message:
							"Просмотр снимков временно недоступен: требуется личный вход сотрудника с клинической ролью. Войдите в кабинет врача и повторите попытку.",
						protectedArea,
					});
					return false;
				}
				reply.code(403).send({
					error: "ClinicalReadSecretRequired",
					message:
						"Для просмотра снимков нужен личный вход сотрудника с клинической ролью. Войдите под учётной записью врача или главного врача.",
					protectedArea,
				});
				return false;
			}
		}
		const evalAccess = evaluateClinicalAccess(principal.role, {
			clinicalRole: principal.clinicalRole ?? null,
			canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
			isMedicalWorker: principal.isMedicalWorker,
		});
		if (!evalAccess.hasClinicalAccess) {
			reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.dicom.read",
				role: principal.role,
				message:
					"Доступ к снимкам и КЛКТ открыт только клиническому персоналу.",
			});
			return false;
		}
		return true;
	};
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isQidoStudiesRequest(
	req: FastifyRequest,
): req is FastifyRequest<{ Querystring: QidoStudiesQuery }> {
	return req.query === undefined || isObjectRecord(req.query);
}

function isStudyParamsRequest(
	req: FastifyRequest,
): req is FastifyRequest<{ Params: StudyParams }> {
	return isObjectRecord(req.params) && typeof req.params.studyUid === "string";
}

function isSeriesParamsRequest(
	req: FastifyRequest,
): req is FastifyRequest<{ Params: SeriesParams }> {
	return (
		isObjectRecord(req.params) &&
		typeof req.params.studyUid === "string" &&
		typeof req.params.seriesUid === "string"
	);
}

function isInstanceParamsRequest(
	req: FastifyRequest,
): req is FastifyRequest<{ Params: InstanceParams }> {
	return (
		isObjectRecord(req.params) &&
		typeof req.params.studyUid === "string" &&
		typeof req.params.seriesUid === "string" &&
		typeof req.params.instanceUid === "string"
	);
}

function isFrameParamsRequest(
	req: FastifyRequest,
): req is FastifyRequest<{ Params: FrameParams }> {
	return (
		isObjectRecord(req.params) &&
		typeof req.params.studyUid === "string" &&
		typeof req.params.seriesUid === "string" &&
		typeof req.params.instanceUid === "string" &&
		typeof req.params.frame === "string"
	);
}

export async function registerDicomwebRoutes(app: FastifyInstance) {
	// STOW-RS (DICOM PS3.18 Section 10 Store Over the Web)
	registerDicomwebStowRoutes(app);

	// QIDO-RS (Search)
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dicomweb/studies",
		permission: { customCheck: createDicomReadCheck("dicom qido studies") },
		authOptions: DICOM_READ_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
			if (!isQidoStudiesRequest(request)) {
				return reply.code(400).send({ error: "InvalidQuery" });
			}
			return handleQidoStudies(request, reply);
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dicomweb/studies/:studyUid/series",
		permission: { customCheck: createDicomReadCheck("dicom qido series") },
		authOptions: DICOM_READ_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
			if (!isStudyParamsRequest(request)) {
				return reply.code(400).send({ error: "InvalidStudyUid" });
			}
			return handleQidoSeries(request, reply);
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dicomweb/studies/:studyUid/series/:seriesUid/instances",
		permission: { customCheck: createDicomReadCheck("dicom qido instances") },
		authOptions: DICOM_READ_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
			if (!isSeriesParamsRequest(request)) {
				return reply.code(400).send({ error: "InvalidSeriesUid" });
			}
			return handleQidoInstances(request, reply);
		},
	});

	// WADO-RS (Retrieve)
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dicomweb/studies/:studyUid/series/:seriesUid/metadata",
		permission: { customCheck: createDicomReadCheck("dicom series metadata") },
		authOptions: DICOM_READ_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
			if (!isSeriesParamsRequest(request)) {
				return reply.code(400).send({ error: "InvalidSeriesUid" });
			}
			return handleWadoSeriesMetadata(request, reply);
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dicomweb/studies/:studyUid/series/:seriesUid/instances/:instanceUid",
		permission: { customCheck: createDicomReadCheck("dicom instance read") },
		authOptions: DICOM_READ_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
			if (!isInstanceParamsRequest(request)) {
				return reply.code(400).send({ error: "DicomInstanceUidMissing" });
			}
			return handleWadoRetrieveInstance(request, reply);
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dicomweb/studies/:studyUid/series/:seriesUid/instances/:instanceUid/frames/:frame",
		permission: { customCheck: createDicomReadCheck("dicom frame read") },
		authOptions: DICOM_READ_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
			if (!isFrameParamsRequest(request)) {
				return reply.code(400).send({ error: "InvalidFrameNumber" });
			}
			return handleWadoRetrieveFrames(request, reply);
		},
	});
}
