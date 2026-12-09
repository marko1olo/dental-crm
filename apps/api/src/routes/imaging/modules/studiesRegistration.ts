import type { FastifyInstance } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import {
	autoBindHandler,
	bindPatientHandler,
	bindToothHandler,
	bindVisitHandler,
	cbctTunerPatientsHandler,
	cbctTunerVolumeHandler,
	unbindPatientHandler,
} from "./studiesBindingHandler.js";
import { createStudyHandler, deleteStudyHandler, updateStudyHandler } from "./studiesCrudHandler.js";
import { fileStreamHandler, previewSvgHandler } from "./studiesFileStreamHandler.js";
import { getMeasurementsHandler, saveMeasurementsHandler } from "./studiesMeasurementsHandler.js";
import { getStudiesHandler, getStudyByIdHandler } from "./studiesQueryHandler.js";
import { getViewerSessionHandler, putViewerSessionHandler } from "./studiesViewerSessionHandler.js";

export async function registerStudiesRoutes(app: FastifyInstance) {
	const studiesReadAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
		permissionDeniedPermission: "clinical.imaging.read",
	};
	const studiesAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	};
	const studiesReadPermission = {
		anyOf: ["clinical.read", "workstation.read"],
	} as const;
	const studiesWritePermission = {
		anyOf: ["clinical.write", "workstation.write"],
	} as const;
	const STUDIES_BODY_LIMIT = 34 * 1024 * 1024;

	// List & Search
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudiesHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/radiology/studies", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudiesHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/radiology/slices", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudiesHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/patients/:patientId/studies", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudiesHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/patients/:patientId/imaging/studies", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudiesHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/patients/:patientId/radiology/studies", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudiesHandler });

	// Get Study By Id
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies/:id", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudyByIdHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/radiology/studies/:id", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudyByIdHandler });

	// Viewer Session
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies/:id/viewer-session", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getViewerSessionHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/radiology/studies/:id/viewer-session", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getViewerSessionHandler });
	defineTenantMutation(app, { method: "PUT", path: "/api/imaging/studies/:id/viewer-session", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "exempt_idempotent_put_or_delete", bodyLimit: STUDIES_BODY_LIMIT, handler: putViewerSessionHandler });
	defineTenantMutation(app, { method: "PUT", path: "/api/radiology/studies/:id/viewer-session", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "exempt_idempotent_put_or_delete", bodyLimit: STUDIES_BODY_LIMIT, handler: putViewerSessionHandler });

	// Measurements
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies/:id/measurements", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getMeasurementsHandler });
	defineTenantQuery(app, { method: "GET", path: "/api/radiology/studies/:id/measurements", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getMeasurementsHandler });
	defineTenantMutation(app, { method: "PUT", path: "/api/imaging/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "exempt_idempotent_put_or_delete", bodyLimit: STUDIES_BODY_LIMIT, handler: saveMeasurementsHandler });
	defineTenantMutation(app, { method: "PUT", path: "/api/radiology/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "exempt_idempotent_put_or_delete", bodyLimit: STUDIES_BODY_LIMIT, handler: saveMeasurementsHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: saveMeasurementsHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/radiology/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: saveMeasurementsHandler });

	// CRUD (create & delete touch PACS disk storage -> stay in defineStreamRoute; update is pure PG18 metadata)
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: createStudyHandler });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: createStudyHandler });
	defineStreamRoute(app, { method: "POST", path: "/api/patients/:patientId/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: createStudyHandler });
	defineStreamRoute(app, { method: "POST", path: "/api/patients/:patientId/radiology/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: createStudyHandler });
	defineTenantMutation(app, { method: "PATCH", path: "/api/imaging/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: updateStudyHandler });
	defineTenantMutation(app, { method: "PATCH", path: "/api/radiology/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: updateStudyHandler });
	defineStreamRoute(app, { method: "DELETE", path: "/api/imaging/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: deleteStudyHandler });
	defineStreamRoute(app, { method: "DELETE", path: "/api/radiology/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: deleteStudyHandler });

	// Files (binary file stream -> stay in defineStreamRoute)
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/preview.svg", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: previewSvgHandler });
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/file", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: fileStreamHandler });

	// Binding & Management
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/bind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindPatientHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/radiology/studies/:id/bind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindPatientHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindToothHandler });
	defineTenantMutation(app, { method: "PATCH", path: "/api/imaging/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindToothHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/radiology/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindToothHandler });
	defineTenantMutation(app, { method: "PATCH", path: "/api/radiology/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindToothHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindVisitHandler });
	defineTenantMutation(app, { method: "PATCH", path: "/api/imaging/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindVisitHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/radiology/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindVisitHandler });
	defineTenantMutation(app, { method: "PATCH", path: "/api/radiology/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindVisitHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/unbind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: unbindPatientHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/radiology/studies/:id/unbind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: unbindPatientHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/auto-bind-scan", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: autoBindHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/radiology/studies/auto-bind-scan", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: autoBindHandler });

	// CBCT Tuner (patients list is pure PG18 read; volume-binary streams file from disk -> stays in defineStreamRoute)
	defineTenantQuery(app, { method: "GET", path: "/api/cbct-tuner/patients", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: cbctTunerPatientsHandler });
	defineStreamRoute(app, { method: "GET", path: "/api/cbct-tuner/volume-binary", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: cbctTunerVolumeHandler });
}
