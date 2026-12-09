/**
 * apps/api/src/routes/outpatient.ts
 * Фасад амбулаторной карты, одонтограммы, каталогов 043/у и экспертного аудита.
 * Декомпозирован по Mandate 8b (Layer 5 Facade, <= 80 строк).
 */

import type { FastifyInstance } from "fastify";
import {
	definePublicRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { unguardedBypassAllowed } from "../security/bypass.js";
import { evaluateClinicalAccess } from "../security/medicalSecrecyWarden.js";
import {
	getTeethCatalogHandler,
	getToothDefectsHandler,
	getToothDefectsTreeHandler,
} from "./outpatient/outpatientCatalogsHandlers.js";
import { checkLockStatusHandler } from "./outpatient/outpatientLockStatusHandler.js";
import { getMkbCategoriesTreeHandler } from "./outpatient/outpatientMkbHandlers.js";
import { handleGetOutpatientTemplates } from "./outpatient/outpatientTemplatesHandlers.js";
import { getVerifyQueueHandler } from "./outpatient/outpatientVerifyQueueHandler.js";
import { updateVerificationStatusHandler } from "./outpatient/outpatientVerifyStatusHandler.js";

const OUTPATIENT_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const OUTPATIENT_READ_AUTH = {
	...OUTPATIENT_AUTH,
	allowUnverifiedHeaderRead: true,
} as const;

export async function registerOutpatientRoutes(app: FastifyInstance): Promise<void> {
	// 1. Каталоги зубной системы (55 сущностей) и дефектов (91 дефект)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/catalogs/teeth",
		reason: "Static global dental teeth reference dictionary without tenant or patient data",
		handler: async ({ request, reply }) => getTeethCatalogHandler(request, reply),
	});
	definePublicRoute(app, {
		method: "GET",
		path: "/api/catalogs/tooth-defects",
		reason: "Static global tooth defects reference dictionary without tenant or patient data",
		handler: async ({ request, reply }) => getToothDefectsHandler(request, reply),
	});
	definePublicRoute(app, {
		method: "GET",
		path: "/api/catalogs/tooth-defects/tree",
		reason: "Static global tooth defects tree dictionary without tenant or patient data",
		handler: async ({ request, reply }) => getToothDefectsTreeHandler(request, reply),
	});
	definePublicRoute(app, {
		method: "GET",
		path: "/api/catalogs/mkb/categories/tree",
		reason: "Static global MKB-10 categories tree dictionary without tenant or patient data",
		handler: async ({ request, reply }) => getMkbCategoriesTreeHandler(request, reply),
	});

	// 2. Шаблоны амбулаторной карты (Медицинская карта приёма)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/outpatient/templates",
		reason: "Global clinical outpatient templates dictionary without tenant or patient data",
		handler: async ({ request, reply }) => handleGetOutpatientTemplates(request, reply),
	});
	definePublicRoute(app, {
		method: "GET",
		path: "/api/clinical/outpatient-templates",
		reason: "Global clinical outpatient templates dictionary without tenant or patient data",
		handler: async ({ request, reply }) => handleGetOutpatientTemplates(request, reply),
	});

	// 3. Клинический аудит качества и экспертиза ЭМК главным врачом (Мандат 8e)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/outpatient/verify",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: OUTPATIENT_READ_AUTH,
		handler: async (ctx) => getVerifyQueueHandler(ctx),
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/outpatient/verify/:id/status",
		permission: {
			customCheck: (principal, _request, reply) => {
				const rawRole = principal.role ?? null;
				const normalizedRole = rawRole?.trim().toLowerCase() ?? null;
				const evalAccess = evaluateClinicalAccess(rawRole);
				const isCmoOrLead =
					normalizedRole === "owner" ||
					normalizedRole === "admin" ||
					normalizedRole === "chief_doctor" ||
					normalizedRole === "chiefdoctor" ||
					normalizedRole === "head_doctor";
				const allowUnguarded =
					rawRole === null && unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS");
				if (!evalAccess.hasClinicalAccess && !isCmoOrLead && !allowUnguarded) {
					reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.outpatient.verify",
						role: rawRole,
						message: "Верификация качества медицинских карт доступна только главному врачу или клиническому руководству.",
					});
					return false;
				}
				return true;
			},
		},
		authOptions: OUTPATIENT_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async (ctx) => updateVerificationStatusHandler(ctx),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/outpatient/verify/visit/:visitId/lock-status",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: OUTPATIENT_READ_AUTH,
		handler: async (ctx) => checkLockStatusHandler(ctx),
	});
}

export default registerOutpatientRoutes;
