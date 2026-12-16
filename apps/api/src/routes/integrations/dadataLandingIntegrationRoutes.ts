import type { FastifyInstance } from "fastify";
import { safeLogError } from "../../observability/logger.js";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

const DADATA_ADDRESS_PERMISSION = {
	customCheck: (
		principal: import("../../security/unifiedAuthPerimeter.js").VerifiedPrincipal,
		_request: import("fastify").FastifyRequest,
		reply: import("fastify").FastifyReply,
	) => {
		const staffRole = principal.userId || principal.authMode === "staff_token"
			? principal.role
			: principal.authMode === "demo_showcase"
				? principal.role
				: null;
		if (staffRole) {
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
			});
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.read",
					role: staffRole,
					message:
						"Доступ к адресным данным пациентов ограничен 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
				});
				return false;
			}
		}
		return true;
	},
} as const;

/**
 * Маршруты интеграций DaData и маппинга полей лид-форм / лендингов.
 */
export async function registerDadataLandingIntegrationRoutes(app: FastifyInstance): Promise<void> {
	// COMPETITOR FEATURE #60: интеграции::геокодирование_адресов_через_dadata
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/dadata-addresses",
		permission: DADATA_ADDRESS_PERMISSION,
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			allowUnverifiedHeaderRead: true,
		},
		handler: async ({ organizationId, tx, request, reply }) => {
			try {
				const { getDadataGeocodedAddressesFromDb } = await import(
					"../../db/dadataGeocodedAddressesQuery.js"
				);
				const rows = await getDadataGeocodedAddressesFromDb(organizationId, tx);
				return reply.status(200).send(rows);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при геокодировании адресов через DaData.",
				});
			}
		},
	});

	// COMPETITOR FEATURE #54: маркетинг::маппинг_полей_лендингов_и_лид_форм
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/landing-field-mappings",
		permission: "settings.read",
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ organizationId, tx, request, reply }) => {
			try {
				const { getLandingFieldMappingsFromDb } = await import(
					"../../db/landingFieldMappingsQuery.js"
				);
				const rows = await getLandingFieldMappingsFromDb(organizationId, tx);
				return reply.status(200).send(rows);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при получении маппинга полей лендингов.",
				});
			}
		},
	});

	// COMPETITOR FEATURE #58: пациенты::геокодинг_адресов_через_dadata
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/dadata-geocoded-addresses",
		permission: DADATA_ADDRESS_PERMISSION,
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			allowUnverifiedHeaderRead: true,
		},
		handler: async ({ organizationId, tx, request, reply }) => {
			try {
				const { getDadataGeocodedAddressesFromDb } = await import(
					"../../db/dadataGeocodedAddressesQuery.js"
				);
				const rows = await getDadataGeocodedAddressesFromDb(organizationId, tx);
				return reply.status(200).send(rows);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при геокодировании адресов пациентов.",
				});
			}
		},
	});
}
