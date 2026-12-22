import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
	type Permission,
} from "../../../security/permissions.js";
import type { VerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { ensureClinicalImagingAccess } from "../imagingHelpers.js";
import {
	autoBindHandler,
	bindPatientHandler,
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
import { registerColdMediaRoutes } from "./coldMediaRoutes.js";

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
	const makeStudiesClinicalPermission = (
		perms: readonly Permission[],
		areaLabel: string,
	) => ({
		customCheck: async (
			principal: VerifiedPrincipal,
			request: FastifyRequest,
			reply: FastifyReply,
		) => {
			if (principal.authMode === "admin_secret") return true;
			if (
				principal.authMode === "clinic_token" &&
				!principal.userId &&
				!principal.role
			) {
				// Bare clinic token falls through to clinical handler check (403 on clinical routes).
				return true;
			}
			const overrides = await fetchRoleMatrixOverrides(principal.organizationId);
			const allowed = perms.some((perm) =>
				roleHasPermissionWithOverrides(principal.role, perm, overrides),
			);
			if (!allowed) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission:
						perms[0] === "clinical.read"
							? "clinical.imaging.read"
							: "clinical.imaging.write",
					role: principal.role,
					message: "Недостаточно прав для доступа к снимкам и исследованиям.",
				});
				return false;
			}
			return ensureClinicalImagingAccess(principal, request, reply, areaLabel);
		},
	});
	const studiesReadPermission = makeStudiesClinicalPermission(
		["clinical.read", "workstation.read"],
		"снимкам и исследованиям",
	);
	const studiesWritePermission = makeStudiesClinicalPermission(
		["clinical.write", "workstation.write"],
		"изменению снимков и исследований",
	);
	const STUDIES_BODY_LIMIT = 34 * 1024 * 1024;

	// List & Search (canonical /api/imaging/studies)
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudiesHandler });

	// Get Study By Id
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies/:id", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getStudyByIdHandler });

	// Viewer Session
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies/:id/viewer-session", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getViewerSessionHandler });
	defineTenantMutation(app, { method: "PUT", path: "/api/imaging/studies/:id/viewer-session", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "exempt_idempotent_put_or_delete", bodyLimit: STUDIES_BODY_LIMIT, handler: putViewerSessionHandler });

	// Measurements (canonical GET + PUT)
	defineTenantQuery(app, { method: "GET", path: "/api/imaging/studies/:id/measurements", permission: studiesReadPermission, authOptions: studiesReadAuthOptions, handler: getMeasurementsHandler });
	defineTenantMutation(app, { method: "PUT", path: "/api/imaging/studies/:id/measurements", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "exempt_idempotent_put_or_delete", bodyLimit: STUDIES_BODY_LIMIT, handler: saveMeasurementsHandler });

	// CRUD (create & delete touch PACS disk storage -> stay in defineStreamRoute; update is pure PG18 metadata)
	defineStreamRoute(app, { method: "POST", path: "/api/imaging/studies", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: createStudyHandler });
	defineTenantMutation(app, { method: "PATCH", path: "/api/imaging/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: updateStudyHandler });
	defineStreamRoute(app, { method: "DELETE", path: "/api/imaging/studies/:id", permission: studiesWritePermission, authOptions: studiesAuthOptions, bodyLimit: STUDIES_BODY_LIMIT, handler: deleteStudyHandler });

	// Files (binary file stream -> stay in defineStreamRoute)
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/preview.svg", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: previewSvgHandler });
	defineStreamRoute(app, { method: "GET", path: "/api/imaging/studies/:id/file", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: fileStreamHandler });

	// Binding & Management (canonical POST endpoints; 0-caller POST /:id/bind-tooth removed -> use PATCH /api/imaging/studies/:id)
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/bind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindPatientHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/bind-visit", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: bindVisitHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/:id/unbind-patient", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: unbindPatientHandler });
	defineTenantMutation(app, { method: "POST", path: "/api/imaging/studies/auto-bind-scan", permission: studiesWritePermission, authOptions: studiesAuthOptions, idempotency: "optional_header", bodyLimit: STUDIES_BODY_LIMIT, handler: autoBindHandler });

	// CBCT Tuner (patients list is pure PG18 read; volume-binary streams file from disk -> stays in defineStreamRoute)
	defineTenantQuery(app, { method: "GET", path: "/api/cbct-tuner/patients", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: cbctTunerPatientsHandler });
	defineStreamRoute(app, { method: "GET", path: "/api/cbct-tuner/volume-binary", permission: studiesReadPermission, authOptions: studiesAuthOptions, handler: cbctTunerVolumeHandler });

	// Cold Media Offload & Tier-1 Scout Fallback (H-65)
	await registerColdMediaRoutes(app);
}
