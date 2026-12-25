import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { appointments, organizations, visitDiaries, visits } from "../../db/schema.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
	type Permission,
} from "../../security/permissions.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";

/**
 * Mirrors UI Shield Studio visibility (`apps/web/src/features/medlegal/medlegalSchemas.ts`),
 * keeping non-solo doctors, assistants, nurses, curators, lab techs, call center, and marketers
 * isolated from back-office legal/tax/regulatory consoles (Mandate 8n).
 */
const MEDLEGAL_BACKOFFICE_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);

/**
 * Roles allowed to administer back-office PDN compliance (152-FZ LNA, incidents, destruction acts)
 * and EGISZ MO signing / SLA queues (without granting generic doctor/nurse/curator access).
 */
const MEDLEGAL_COMPLIANCE_READ_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);

const MEDLEGAL_COMPLIANCE_WRITE_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"senior_admin",
	"system_admin",
]);

/**
 * Clinical quality audits (VKK Order 785n): leadership & head doctor (+ solo_doctor).
 * Non-solo doctors, assistants, nurses, reception, accountant, and sysadmin cannot author VKK audits.
 */
const MEDLEGAL_QUALITY_REVIEW_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"system_admin",
]);

/**
 * Roles that can view EGISZ SLA monitor in Shield Studio (`tax_gateways` -> `protocols`).
 * Excludes non-solo doctor, assistant, senior_nurse, curator, lab_technician, marketer, call_center.
 */
const MEDLEGAL_EGISZ_SLA_READ_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);

/**
 * Roles that can perform organization-level MO batch signing / DSS signing on EGISZ outbox.
 */
const MEDLEGAL_EGISZ_MO_SIGN_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"system_admin",
]);

/**
 * Roles allowed to prepare/correct/export FNS KND 1151156 tax deductions (finance contour).
 */
const MEDLEGAL_TAX_READ_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);

const MEDLEGAL_TAX_WRITE_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
]);

/**
 * Roles allowed to run DMS registry legal preflight (`compliance_vkk` -> `dms`).
 */
const MEDLEGAL_DMS_PREFLIGHT_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
]);

/**
 * Roles allowed to route MDLP drug labeling batch disposals (`tax_gateways` -> `labeling`).
 */
const MEDLEGAL_MDLP_WRITE_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"senior_nurse",
	"senior_admin",
]);

/**
 * Roles allowed to access the back-office Judicial Vault, EMK copy tracker,
 * and VKK/reclamation management panels (excl. non-solo doctors, nurses, assistants, curators).
 */
const MEDLEGAL_RECLAMATION_MGMT_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
]);

const MEDLEGAL_RECLAMATION_READ_ROLES: ReadonlySet<string> = new Set([
	...MEDLEGAL_RECLAMATION_MGMT_ROLES,
	"system_admin",
]);

/**
 * Clinical VKK commission protocol decisions (Order 502n): medical leadership only.
 * Non-medical managers, reception, accountants, sysadmin, and bare non-medical admin are excluded.
 */
const MEDLEGAL_VKK_DECISION_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
]);

const MEDLEGAL_DIGEST_READ_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);

const MEDLEGAL_JUDICIAL_VAULT_READ_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);

const MEDLEGAL_JUDICIAL_VAULT_BUILD_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
]);

const MEDLEGAL_WARRANTY_READ_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
	"doctor",
]);

const MEDLEGAL_WARRANTY_WRITE_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"doctor",
]);

/**
 * Chairside single-visit clinical evidence and 63-FZ PEP/signing packet creation.
 * Excludes call center, marketer, assistant, nurse, curator, lab tech, accountant, system_admin.
 */
const MEDLEGAL_SIGNING_AND_EVIDENCE_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"doctor",
]);

/**
 * Clinic-wide EGISZ settings (integration status & blank export policy toggles).
 * Non-solo doctors, assistants, curators, reception, accountant, marketers are excluded.
 */
const MEDLEGAL_EGISZ_CLINIC_SETTINGS_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"system_admin",
]);

function normalizeRole(rawRole: string | null | undefined): string {
	return (rawRole ?? "").trim().toLowerCase();
}

function isSoloClinicMode(clinicMode: string | null | undefined): boolean {
	return clinicMode === "solo_doctor" || clinicMode === "one_chair";
}

function canUseRoleMatrixPermission(
	principal: VerifiedPrincipal,
	permission: Permission,
	overrides: Record<string, Record<string, string | boolean>> | null,
): boolean {
	return roleHasPermissionWithOverrides(principal.role, permission, overrides, {
		clinicalRole: principal.clinicalRole,
		canSignMedicalRecords: principal.canSignMedicalRecords,
		isMedicalWorker: principal.isMedicalWorker,
	});
}

async function readOrganizationClinicMode(
	organizationId: string,
	request: FastifyRequest,
): Promise<string | null> {
	try {
		return await withTenantReadCtx(organizationId, async (tx) => {
			const [org] = await tx
				.select({ clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			return org?.clinicMode ?? null;
		});
	} catch (err: unknown) {
		request.log?.warn?.(
			{ err, organizationId },
			"[medlegalRbac] Failed to read clinicMode while checking solo_doctor access",
		);
		return null;
	}
}

const MEDLEGAL_READ_ONLY_SYSADMIN: ReadonlySet<string> = new Set(["system_admin"]);
const MEDLEGAL_EGISZ_SETTINGS_WRITE_NO_BASE_PERM: ReadonlySet<string> = new Set(["head_doctor"]);
const MEDLEGAL_EGISZ_SLA_NO_BASE_PERM: ReadonlySet<string> = new Set([
	"admin",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"system_admin",
]);
const MEDLEGAL_PDN_WRITE_NO_BASE_PERM: ReadonlySet<string> = new Set([
	"head_doctor",
	"manager",
	"senior_admin",
]);
const MEDLEGAL_VKK_AUDIT_WRITE_NO_BASE_PERM: ReadonlySet<string> = new Set([
	"head_doctor",
	"manager",
]);
const MEDLEGAL_DMS_PREFLIGHT_NO_BASE_PERM: ReadonlySet<string> = new Set(["head_doctor"]);
const MEDLEGAL_DIGEST_NO_BASE_PERM: ReadonlySet<string> = new Set([
	"accountant",
	"system_admin",
]);

export interface MedLegalAccessPolicy {
	readonly domainLabel: string;
	readonly allowedRoles: ReadonlySet<string>;
	readonly requiredPermission: Permission;
	readonly allowAnyRolePermission?: readonly Permission[] | undefined;
	readonly allowSoloDoctor?: boolean | undefined;
	readonly allowClinicTokenWithoutStaff?: boolean | undefined;
	/**
	 * Explicit Shield Studio roles allowed without holding the underlying base ROLE_PERMISSIONS key
	 * (e.g., system_admin read-only views, accountant SLA monitor). NEVER include `admin` for
	 * clinical.write/egisz.submit so `hasAdminClinicalWriteAuthority` stays enforced.
	 */
	readonly allowWithoutBasePermissionRoles?: ReadonlySet<string> | undefined;
}

function buildPolicyCheck(policy: MedLegalAccessPolicy) {
	return {
		customCheck: async (
			principal: VerifiedPrincipal,
			request: FastifyRequest,
			reply: FastifyReply,
		): Promise<boolean> => {
			if (principal.authMode === "admin_secret") {
				return true;
			}
			if (principal.authMode === "clinic_token") {
				if (policy.allowClinicTokenWithoutStaff !== false) {
					return true;
				}
				reply.code(401).send({
					error: "StaffAuthRequired",
					message:
						"Требуется личная авторизация сотрудника для выполнения этого действия.",
				});
				return false;
			}

			const role = normalizeRole(principal.role);
			if (!role) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission: policy.requiredPermission,
					role: principal.role,
					message: permissionRefusalMessage(
						principal.role,
						policy.requiredPermission,
					),
				});
				return false;
			}

			if (role === "owner") {
				return true;
			}

			const [overrides, clinicMode] = await Promise.all([
				fetchRoleMatrixOverrides(principal.organizationId),
				policy.allowSoloDoctor && (role === "doctor" || role === "clinician")
					? readOrganizationClinicMode(principal.organizationId, request)
					: Promise.resolve(null),
			]);

			if (
				policy.allowSoloDoctor &&
				(role === "doctor" || role === "clinician") &&
				isSoloClinicMode(clinicMode)
			) {
				return true;
			}

			if (!policy.allowedRoles.has(role)) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission: policy.requiredPermission,
					role: principal.role,
					message: `Недостаточно прав для действия в разделе «${policy.domainLabel}». Обратитесь к руководителю или владельцу клиники.`,
				});
				return false;
			}

			const permsToCheck = policy.allowAnyRolePermission ?? [
				policy.requiredPermission,
			];
			const matrixAllows = permsToCheck.some((perm) =>
				canUseRoleMatrixPermission(principal, perm, overrides),
			);

			if (matrixAllows) {
				return true;
			}

			const canBypassBasePermission = Boolean(
				policy.allowWithoutBasePermissionRoles?.has(role),
			);
			if (canBypassBasePermission) {
				const roleRule =
					overrides?.[role] ??
					(role === "receptionist" ? overrides?.administrator : undefined);
				const explicitlyRevoked = permsToCheck.some((perm) => {
					const val = roleRule?.[perm];
					return val === false || val === "none";
				});
				if (!explicitlyRevoked) {
					return true;
				}
			}

			reply.code(403).send({
				error: "PermissionDenied",
				permission: policy.requiredPermission,
				role: principal.role,
				message: permissionRefusalMessage(
					principal.role,
					policy.requiredPermission,
				),
			});
			return false;
		},
	};
}

export const MEDLEGAL_PERMISSIONS = {
	// L4: Tax Deductions (FNS KND 1151156 / 1184043)
	taxRead: buildPolicyCheck({
		domainLabel: "Налоговые справки",
		allowedRoles: MEDLEGAL_TAX_READ_ROLES,
		requiredPermission: "finance.read",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_READ_ONLY_SYSADMIN,
	}),
	taxWrite: buildPolicyCheck({
		domainLabel: "Подготовка и выгрузка налоговых справок",
		allowedRoles: MEDLEGAL_TAX_WRITE_ROLES,
		requiredPermission: "finance.write",
		allowSoloDoctor: true,
	}),

	// L5: EGISZ SLA Monitor, MO Batch Sign, CryptoPro DSS & MDLP
	egiszSlaRead: buildPolicyCheck({
		domainLabel: "Монитор передачи протоколов",
		allowedRoles: MEDLEGAL_EGISZ_SLA_READ_ROLES,
		requiredPermission: "egisz.submit",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_EGISZ_SLA_NO_BASE_PERM,
	}),
	egiszMoSign: buildPolicyCheck({
		domainLabel: "Пакетное подписание протоколов клиники",
		allowedRoles: MEDLEGAL_EGISZ_MO_SIGN_ROLES,
		requiredPermission: "egisz.submit",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_READ_ONLY_SYSADMIN,
	}),
	egiszDssSign: buildPolicyCheck({
		domainLabel: "Облачное подписание протоколов клиники",
		allowedRoles: MEDLEGAL_EGISZ_MO_SIGN_ROLES,
		requiredPermission: "egisz.submit",
		allowSoloDoctor: true,
		allowClinicTokenWithoutStaff: false,
		allowWithoutBasePermissionRoles: MEDLEGAL_READ_ONLY_SYSADMIN,
	}),
	mdlpWrite: buildPolicyCheck({
		domainLabel: "Маркировка лекарственных препаратов",
		allowedRoles: MEDLEGAL_MDLP_WRITE_ROLES,
		requiredPermission: "inventory.write",
		allowSoloDoctor: true,
	}),

	// L6: PDN Compliance (152-FZ / 420-FZ / RKN 179), VKK Quality Audits (785n), DMS Preflight
	pdnRead: buildPolicyCheck({
		domainLabel: "Защита персональных данных",
		allowedRoles: MEDLEGAL_COMPLIANCE_READ_ROLES,
		requiredPermission: "settings.read",
		allowSoloDoctor: true,
	}),
	pdnWrite: buildPolicyCheck({
		domainLabel: "Управление документами защиты данных",
		allowedRoles: MEDLEGAL_COMPLIANCE_WRITE_ROLES,
		requiredPermission: "settings.write",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_PDN_WRITE_NO_BASE_PERM,
	}),
	vkkAuditRead: buildPolicyCheck({
		domainLabel: "Контроль качества медицинской помощи",
		allowedRoles: MEDLEGAL_BACKOFFICE_ROLES,
		requiredPermission: "settings.read",
		allowSoloDoctor: true,
	}),
	vkkAuditWrite: buildPolicyCheck({
		domainLabel: "Формирование квартального аудита качества",
		allowedRoles: MEDLEGAL_QUALITY_REVIEW_ROLES,
		requiredPermission: "settings.write",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_VKK_AUDIT_WRITE_NO_BASE_PERM,
	}),
	dmsPreflightWrite: buildPolicyCheck({
		domainLabel: "Юридическая проверка реестров ДМС",
		allowedRoles: MEDLEGAL_DMS_PREFLIGHT_ROLES,
		requiredPermission: "finance.write",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_DMS_PREFLIGHT_NO_BASE_PERM,
	}),

	// L2: Daily evidence digest (Shield Studio Risks tab)
	dailyDigestRead: buildPolicyCheck({
		domainLabel: "Ежедневный контроль полноты документации",
		allowedRoles: MEDLEGAL_DIGEST_READ_ROLES,
		requiredPermission: "clinical.read",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_DIGEST_NO_BASE_PERM,
	}),

	// L3: Judicial Vault, EMK Copy Requests, Reclamations & VKK decisions
	judicialVaultRead: buildPolicyCheck({
		domainLabel: "Судебный сейф и архив проверок",
		allowedRoles: MEDLEGAL_JUDICIAL_VAULT_READ_ROLES,
		requiredPermission: "patients.read",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_READ_ONLY_SYSADMIN,
	}),
	judicialVaultBuild: buildPolicyCheck({
		domainLabel: "Сборка доказательного архива проверки",
		allowedRoles: MEDLEGAL_JUDICIAL_VAULT_BUILD_ROLES,
		requiredPermission: "patients.read",
		allowSoloDoctor: true,
	}),
	emkCopyRead: buildPolicyCheck({
		domainLabel: "Запросы копий медицинской документации",
		allowedRoles: MEDLEGAL_RECLAMATION_READ_ROLES,
		requiredPermission: "patients.read",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_READ_ONLY_SYSADMIN,
	}),
	emkCopyWrite: buildPolicyCheck({
		domainLabel: "Регистрация и выдача копий медицинской документации",
		allowedRoles: MEDLEGAL_RECLAMATION_MGMT_ROLES,
		requiredPermission: "patients.write",
		allowSoloDoctor: true,
	}),
	reclamationAdminAction: buildPolicyCheck({
		domainLabel: "Работа с претензиями пациентов",
		allowedRoles: MEDLEGAL_RECLAMATION_MGMT_ROLES,
		requiredPermission: "patients.write",
		allowSoloDoctor: true,
	}),
	vkkProtocolIssue: buildPolicyCheck({
		domainLabel: "Протокол врачебной комиссии",
		allowedRoles: MEDLEGAL_VKK_DECISION_ROLES,
		requiredPermission: "clinical.write",
		allowSoloDoctor: true,
	}),
	warrantyRead: buildPolicyCheck({
		domainLabel: "Гарантийные паспорта и обращения",
		allowedRoles: MEDLEGAL_WARRANTY_READ_ROLES,
		requiredPermission: "patients.read",
		allowAnyRolePermission: ["clinical.read", "patients.read"],
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_READ_ONLY_SYSADMIN,
	}),
	warrantyWrite: buildPolicyCheck({
		domainLabel: "Управление гарантийными обращениями",
		allowedRoles: MEDLEGAL_WARRANTY_WRITE_ROLES,
		requiredPermission: "patients.write",
		allowAnyRolePermission: ["clinical.write", "patients.write"],
		allowSoloDoctor: true,
	}),
	visitEvidenceRead: buildPolicyCheck({
		domainLabel: "Полнота документации приёма",
		allowedRoles: MEDLEGAL_SIGNING_AND_EVIDENCE_ROLES,
		requiredPermission: "clinical.read",
		allowAnyRolePermission: ["clinical.read", "patients.read"],
		allowSoloDoctor: true,
	}),
	signingWrite: buildPolicyCheck({
		domainLabel: "Оформление и подписание пакета документов",
		allowedRoles: MEDLEGAL_SIGNING_AND_EVIDENCE_ROLES,
		requiredPermission: "patients.write",
		allowAnyRolePermission: ["clinical.write", "patients.write"],
		allowSoloDoctor: true,
	}),
	egiszSettingsRead: buildPolicyCheck({
		domainLabel: "Настройки интеграции ЕГИСЗ",
		allowedRoles: MEDLEGAL_EGISZ_CLINIC_SETTINGS_ROLES,
		requiredPermission: "settings.read",
		allowSoloDoctor: true,
	}),
	egiszSettingsWrite: buildPolicyCheck({
		domainLabel: "Управление правилами выгрузки бланков ЕГИСЗ",
		allowedRoles: MEDLEGAL_EGISZ_CLINIC_SETTINGS_ROLES,
		requiredPermission: "settings.write",
		allowSoloDoctor: true,
		allowWithoutBasePermissionRoles: MEDLEGAL_EGISZ_SETTINGS_WRITE_NO_BASE_PERM,
	}),
} as const;

/**
 * Enforces attending-doctor ownership for non-solo doctors on single-visit clinical
 * evidence, signing packets, and CDA export (prevents horizontal BOLA across doctors).
 * Unassigned visits (no doctor on appointment or diary yet) remain accessible.
 * Cross-tenant/missing visits return `{ kind: "not_found" }` so callers reply 404.
 */
export async function checkDoctorVisitOwnershipInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		principal: VerifiedPrincipal | null | undefined;
		visitId: string;
		preloadedAppointmentId?: string | null | undefined;
		preloadedDiary?: {
			doctorId?: string | null | undefined;
			authorId?: string | null | undefined;
			lockedByUserId?: string | null | undefined;
		} | null | undefined;
	},
): Promise<{ kind: "allowed" } | { kind: "not_found" } | { kind: "forbidden" }> {
	const principal = params.principal;
	if (!principal || principal.authMode !== "staff_token") {
		return { kind: "allowed" };
	}
	const role = normalizeRole(principal.role);
	if (role !== "doctor" && role !== "clinician") {
		return { kind: "allowed" };
	}

	const [org] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.limit(1);
	if (isSoloClinicMode(org?.clinicMode)) {
		return { kind: "allowed" };
	}

	let appointmentId = params.preloadedAppointmentId;
	if (appointmentId === undefined) {
		const [visitRow] = await tx
			.select({ appointmentId: visits.appointmentId })
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, params.organizationId),
					eq(visits.id, params.visitId),
				),
			)
			.limit(1);
		if (!visitRow) {
			return { kind: "not_found" };
		}
		appointmentId = visitRow.appointmentId;
	}

	const ownerIds = new Set<string>();
	if (appointmentId) {
		const [appt] = await tx
			.select({ doctorUserId: appointments.doctorUserId })
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, params.organizationId),
					eq(appointments.id, appointmentId),
				),
			)
			.limit(1);
		if (appt?.doctorUserId) {
			ownerIds.add(appt.doctorUserId);
		}
	}

	const diary =
		params.preloadedDiary !== undefined
			? params.preloadedDiary
			: (
					await tx
						.select({
							doctorId: visitDiaries.doctorId,
							authorId: visitDiaries.authorId,
							lockedByUserId: visitDiaries.lockedByUserId,
						})
						.from(visitDiaries)
						.where(
							and(
								eq(visitDiaries.organizationId, params.organizationId),
								eq(visitDiaries.visitId, params.visitId),
							),
						)
						.limit(1)
				)[0] ?? null;

	if (diary?.doctorId) ownerIds.add(diary.doctorId);
	if (diary?.authorId) ownerIds.add(diary.authorId);
	if (diary?.lockedByUserId) ownerIds.add(diary.lockedByUserId);

	if (ownerIds.size === 0) {
		return { kind: "allowed" };
	}
	if (principal.userId && ownerIds.has(principal.userId)) {
		return { kind: "allowed" };
	}
	return { kind: "forbidden" };
}
