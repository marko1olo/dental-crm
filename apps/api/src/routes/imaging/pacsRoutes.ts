/**
 * DENTE CRM — PACS & DICOM Fastify Routes Facade
 * Mandate 8b: строго <= 120 строк.
 */

import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	handleImagingImportPreview,
	handleDicomWebCheck,
	handleDicomServerPing,
	handleViewerLaunchManifest,
	handleFolderScanPreview,
} from "./pacsModules/pacsPreviewScanRoutes.js";
import {
	handleLaunchExternalViewer,
	KNOWN_VIEWER_CANDIDATES,
} from "./pacsModules/pacsExternalViewerLaunch.js";
import {
	handleImagingImportCommit,
	commitImagingImport,
} from "./pacsModules/pacsCommitImport.js";

export { commitImagingImport, KNOWN_VIEWER_CANDIDATES };

export async function registerPacsRoutes(app: FastifyInstance) {
	const pacsAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	};
	const pacsReadPermission = {
		anyOf: ["clinical.read", "settings.read", "workstation.read"],
	} as const;
	const pacsWritePermission = {
		anyOf: ["clinical.write", "settings.write", "workstation.write"],
	} as const;

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/imports/preview",
		permission: pacsReadPermission,
		authOptions: pacsAuthOptions,
		handler: ({ organizationId, request, reply }) => handleImagingImportPreview(organizationId, request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicomweb/check",
		permission: pacsReadPermission,
		authOptions: pacsAuthOptions,
		handler: ({ request, reply }) => handleDicomWebCheck(request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/dicom-server/ping",
		permission: pacsReadPermission,
		authOptions: pacsAuthOptions,
		handler: ({ request, reply }) => handleDicomServerPing(request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/viewer-launch-manifest",
		permission: pacsReadPermission,
		authOptions: pacsAuthOptions,
		handler: ({ request, reply }) => handleViewerLaunchManifest(request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/launch-external-viewer",
		permission: pacsWritePermission,
		authOptions: pacsAuthOptions,
		handler: ({ organizationId, request, reply }) => handleLaunchExternalViewer(request, reply, organizationId),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/imports/commit",
		permission: pacsWritePermission,
		authOptions: pacsAuthOptions,
		handler: ({ organizationId, runWriteTx, request, reply }) => handleImagingImportCommit(organizationId, runWriteTx, request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/folders/scan-preview",
		permission: pacsReadPermission,
		authOptions: pacsAuthOptions,
		handler: ({ organizationId, request, reply }) => handleFolderScanPreview(organizationId, request, reply),
	});
}
