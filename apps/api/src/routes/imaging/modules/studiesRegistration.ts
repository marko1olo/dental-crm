import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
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
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudiesHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/radiology/studies", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudiesHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/radiology/slices", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudiesHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/patients/:patientId/studies", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudiesHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/patients/:patientId/imaging/studies", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudiesHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/patients/:patientId/radiology/studies", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudiesHandler(request, reply) });

	// Get Study By Id
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudyByIdHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/radiology/studies/:id", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getStudyByIdHandler(request, reply) });

	// Viewer Session
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/viewer-session", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getViewerSessionHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/radiology/studies/:id/viewer-session", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getViewerSessionHandler(request, reply) });
	defineStreamRoute(app, { method: "PUT", path: "/api/imaging/studies/:id/viewer-session", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => putViewerSessionHandler(request, reply) });
	defineStreamRoute(app, { method: "PUT", path: "/api/radiology/studies/:id/viewer-session", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => putViewerSessionHandler(request, reply) });

	// Measurements
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/measurements", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getMeasurementsHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/radiology/studies/:id/measurements", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => getMeasurementsHandler(request, reply) });
	defineStreamRoute(app, { method: "PUT", path: "/api/imaging/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => saveMeasurementsHandler(request, reply) });
	defineStreamRoute(app, { method: "PUT", path: "/api/radiology/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => saveMeasurementsHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => saveMeasurementsHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => saveMeasurementsHandler(request, reply) });

	// CRUD
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => createStudyHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => createStudyHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/patients/:patientId/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => createStudyHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/patients/:patientId/radiology/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => createStudyHandler(request, reply) });
	defineStreamRoute(app, { method: "PATCH", path: "/api/imaging/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => updateStudyHandler(request, reply) });
	defineStreamRoute(app, { method: "PATCH", path: "/api/radiology/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => updateStudyHandler(request, reply) });
	defineStreamRoute(app, { method: "DELETE", path: "/api/imaging/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => deleteStudyHandler(request, reply) });
	defineStreamRoute(app, { method: "DELETE", path: "/api/radiology/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => deleteStudyHandler(request, reply) });

	// Files
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/preview.svg", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => previewSvgHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/file", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => fileStreamHandler(request, reply) });

	// Binding & Management
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies/:id/bind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindPatientHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies/:id/bind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindPatientHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindToothHandler(request, reply) });
	defineStreamRoute(app, { method: "PATCH", path: "/api/imaging/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindToothHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindToothHandler(request, reply) });
	defineStreamRoute(app, { method: "PATCH", path: "/api/radiology/studies/:id/bind-tooth", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindToothHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindVisitHandler(request, reply) });
	defineStreamRoute(app, { method: "PATCH", path: "/api/imaging/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindVisitHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindVisitHandler(request, reply) });
	defineStreamRoute(app, { method: "PATCH", path: "/api/radiology/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => bindVisitHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies/:id/unbind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => unbindPatientHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies/:id/unbind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => unbindPatientHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies/auto-bind-scan", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => autoBindHandler(request, reply) });
	defineStreamRoute(app, { method: "POST", path: "/api/radiology/studies/auto-bind-scan", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: ({ request, reply }) => autoBindHandler(request, reply) });

	// CBCT Tuner
	defineStreamRoute(app, { method: "GET", path: "/api/cbct-tuner/patients", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => cbctTunerPatientsHandler(request, reply) });
	defineStreamRoute(app, { method: "GET", path: "/api/cbct-tuner/volume-binary", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: ({ request, reply }) => cbctTunerVolumeHandler(request, reply) });
}
