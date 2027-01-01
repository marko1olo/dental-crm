import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { getRequestIdentity } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
} from "../../security/permissionsModules/index.js";
import {
	createLabOrderHandler,
	deleteLabOrderHandler,
	getLabOrdersHandler,
	putLabOrderHandler,
} from "./ordersCrudModules/labOrderHandlers.js";
import {
	handleGetExpressPresets,
} from "./ordersCrudModules/labPresetsHandlers.js";

/**
 * Canonical facade for Dental Lab Orders CRUD routes.
 * Decomposed under /decomposer architecture into modular sub-layers in ./ordersCrudModules/.
 */
export const LAB_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

export const LAB_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

export function evaluateLabClinicalAccess(
	request: FastifyRequest,
	rawRole?: string | null,
) {
	const identity = getRequestIdentity(request);
	const reqUser = request.user;
	const staffRole = rawRole ?? identity.role ?? reqUser?.role ?? null;
	const reqUserClinicalRole =
		typeof reqUser?.clinicalRole === "string" ? reqUser.clinicalRole : null;
	const reqUserCanSign =
		typeof reqUser?.canSignMedicalRecords === "boolean"
			? reqUser.canSignMedicalRecords
			: undefined;
	const reqUserSpecialties = Array.isArray(reqUser?.specialties)
		? reqUser.specialties.filter((item): item is string => typeof item === "string")
		: null;
	const reqUserIsMedicalWorker =
		typeof reqUser?.isMedicalWorker === "boolean"
			? reqUser.isMedicalWorker
			: undefined;
	return {
		staffRole,
		evalAccess: evaluateClinicalAccess(staffRole, {
			clinicalRole: identity.clinicalRole ?? reqUserClinicalRole,
			canSignMedicalRecords: identity.canSignMedicalRecords ?? reqUserCanSign,
			specialties: identity.specialties ?? reqUserSpecialties,
			isMedicalWorker: identity.isMedicalWorker ?? reqUserIsMedicalWorker,
		}),
	};
}

export const LAB_LOGISTICS_PIPELINE_STAGES: ReadonlySet<string> = new Set([
	"impression_scan",
	"clinic_delivery",
	"ready_fixation",
]);

export const LAB_LOGISTICS_EVENT_MILESTONES: ReadonlySet<string> = new Set([
	"impression_scan",
	"impression_sent",
	"scan_sent",
	"sent_to_lab",
	"shipped",
	"shipped_to_clinic",
	"clinic_delivery",
	"delivered_to_clinic",
	"received",
	"ready_in_clinic",
	"ready_fixation",
]);

function readBodyStringField(body: unknown, field: string): string | null {
	if (typeof body !== "object" || body === null || !(field in body)) return null;
	const value = Reflect.get(body, field);
	return typeof value === "string" ? value.trim().toLowerCase() : null;
}

export function labClinicalPermission(
	permissionLabel:
		| "clinical.lab_order.read"
		| "clinical.lab_order.write"
		| "clinical.lab_order.passport.read"
		| "clinical.lab_order.logistics_stage"
		| "clinical.lab_order.logistics_event",
) {
	const responsePermission =
		permissionLabel === "clinical.lab_order.logistics_stage" ||
		permissionLabel === "clinical.lab_order.logistics_event"
			? "clinical.lab_order.write"
			: permissionLabel;
	return {
		customCheck: async (
			principal: VerifiedPrincipal,
			request: FastifyRequest,
			reply: FastifyReply,
		): Promise<boolean> => {
			if (principal.authMode === "clinic_token") {
				reply.code(401).send({
					error: "StaffAuthRequired",
					message: "Требуется личная авторизация сотрудника (x-dente-staff-token).",
				});
				return false;
			}
			const identity = getRequestIdentity(request);
			const clinicalContext = {
				clinicalRole: principal.clinicalRole ?? identity.clinicalRole,
				canSignMedicalRecords:
					principal.canSignMedicalRecords ?? identity.canSignMedicalRecords,
				specialties: identity.specialties,
				isMedicalWorker: principal.isMedicalWorker ?? identity.isMedicalWorker,
			};
			const evalAccess = evaluateClinicalAccess(principal.role, clinicalContext);
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission: responsePermission,
					role: principal.role,
					message: `Отказ в доступе к ЗТЛ: ${evalAccess.reason}`,
				});
				return false;
			}
			// Операции записи требуют clinical.write (с учётом оверрайдов клиники и клинического контекста admin_clinical),
			// чтобы read-only роли (assistant, nurse, зубной техник и др.) и неклинический admin не могли править/удалять наряды ЗТЛ.
			// Исключение: логистическая приёмка/отправка коробки ЗТЛ доступна ассистенту и старшей медсестре (inventory.write).
			if (
				permissionLabel === "clinical.lab_order.write" ||
				permissionLabel === "clinical.lab_order.logistics_stage" ||
				permissionLabel === "clinical.lab_order.logistics_event"
			) {
				const overrides = await fetchRoleMatrixOverrides(principal.organizationId);
				const hasClinicalWrite = roleHasPermissionWithOverrides(
					principal.role,
					"clinical.write",
					overrides,
					clinicalContext,
				);
				if (hasClinicalWrite) {
					return true;
				}

				if (
					permissionLabel === "clinical.lab_order.logistics_stage" ||
					permissionLabel === "clinical.lab_order.logistics_event"
				) {
					const hasInventoryWrite = roleHasPermissionWithOverrides(
						principal.role,
						"inventory.write",
						overrides,
						clinicalContext,
					);
					if (hasInventoryWrite) {
						const requestedKey =
							permissionLabel === "clinical.lab_order.logistics_stage"
								? readBodyStringField(request.body, "stage")
								: readBodyStringField(request.body, "milestone");
						const allowedSet =
							permissionLabel === "clinical.lab_order.logistics_stage"
								? LAB_LOGISTICS_PIPELINE_STAGES
								: LAB_LOGISTICS_EVENT_MILESTONES;
						if (requestedKey !== null && allowedSet.has(requestedKey)) {
							return true;
						}
					}
				}

				reply.code(403).send({
					error: "PermissionDenied",
					permission: responsePermission,
					role: principal.role,
					message: permissionRefusalMessage(principal.role, "clinical.write"),
				});
				return false;
			}
			return true;
		},
	} as const;
}

const LAB_READ_PERMISSION = labClinicalPermission("clinical.lab_order.read");
const LAB_WRITE_PERMISSION = labClinicalPermission("clinical.lab_order.write");

export async function registerOrdersCrudRoutes(app: FastifyInstance) {
	// GET: All lab orders with optional patient filtering
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/lab/orders",
		permission: LAB_READ_PERMISSION,
		authOptions: LAB_READ_AUTH,
		handler: async ({ tx, organizationId, request, reply, afterRead }) =>
			getLabOrdersHandler(request, reply, { organizationId, tx, afterRead }),
	});

	// POST: Create lab order
	const createSchema = {
		headers: {
			type: "object",
			description: "Создание наряда ЗТЛ с изоляцией организации (organizationId) и заголовком Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab/orders",
		permission: LAB_WRITE_PERMISSION,
		authOptions: LAB_WRITE_AUTH,
		idempotency: "optional_header",
		schema: createSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			createLabOrderHandler(request, reply, { organizationId, tx }),
	});

	// GET: Express Presets
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/dental-lab/presets",
		permission: LAB_READ_PERMISSION,
		authOptions: LAB_READ_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleGetExpressPresets(request, reply, organizationId),
	});

	// PUT: Update lab order & status transitions
	const updateSchema = {
		headers: {
			type: "object",
			description: "Обновление наряда ЗТЛ с проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/lab/orders/:id",
		permission: LAB_WRITE_PERMISSION,
		authOptions: LAB_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: updateSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			putLabOrderHandler(request, reply, { organizationId, tx }),
	});

	// DELETE: Remove draft or cancelled order
	const deleteSchema = {
		headers: {
			type: "object",
			description: "Удаление черновика наряда ЗТЛ с каскадной очисткой в db.transaction, проверкой organizationId и Idempotency-Key",
		},
	} as const;
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/lab/orders/:id",
		permission: LAB_WRITE_PERMISSION,
		authOptions: LAB_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: deleteSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			deleteLabOrderHandler(request, reply, { organizationId, tx }),
	});
}

// Re-exports from decomposed modules
export * from "./ordersCrudModules/labOrderValidationSchemas.js";
export * from "./ordersCrudModules/labOrderCostCalculator.js";
export * from "./ordersCrudModules/labOrderDbOperations.js";
export * from "./ordersCrudModules/labOrderHandlers.js";
export * from "./ordersCrudModules/labPresetsHandlers.js";
