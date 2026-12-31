import type { FastifyInstance, FastifyRequest } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
import { handleDicomwebStow } from "./stowHandler.js";

type StowRequest = FastifyRequest<{
	Params?: { studyUid?: string };
	Querystring?: {
		patientId?: string;
		patient_id?: string;
		visitId?: string;
		visit_id?: string;
		doctorId?: string;
		doctor_id?: string;
	};
}>;

function isStowRequest(req: FastifyRequest): req is StowRequest {
	return (
		(req.params === undefined || (typeof req.params === "object" && req.params !== null)) &&
		(req.query === undefined || (typeof req.query === "object" && req.query !== null))
	);
}

const STOW_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
	permissionDeniedPermission: "clinical.dicom.store",
} as const;

export function registerDicomwebStowRoutes(app: FastifyInstance) {
	const parsersToAdd: string[] = [];
	for (const ct of [
		"application/dicom",
		"application/octet-stream",
		"multipart/related",
		"multipart/form-data",
	]) {
		if (!app.hasContentTypeParser(ct)) {
			parsersToAdd.push(ct);
		}
	}
	if (parsersToAdd.length > 0) {
		app.addContentTypeParser(parsersToAdd, (_req, payload, done) => {
			done(null, payload);
		});
	}

	const envBodyLimit = Number(process.env.DICOM_BODY_LIMIT_BYTES);
	const bodyLimit =
		Number.isFinite(envBodyLimit) && envBodyLimit > 0
			? Math.floor(envBodyLimit)
			: 2 * 1024 * 1024 * 1024;

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/dicomweb/studies",
		permission: "clinical.write",
		authOptions: STOW_AUTH_OPTIONS,
		bodyLimit,
		handler: async ({ request, reply }) => {
			if (!isStowRequest(request)) {
				return reply.code(400).send({ error: "InvalidStowRequest" });
			}
			return handleDicomwebStow(request, reply);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/dicomweb/studies/:studyUid",
		permission: "clinical.write",
		authOptions: STOW_AUTH_OPTIONS,
		bodyLimit,
		handler: async ({ request, reply }) => {
			if (!isStowRequest(request)) {
				return reply.code(400).send({ error: "InvalidStowRequest" });
			}
			return handleDicomwebStow(request, reply);
		},
	});
}
