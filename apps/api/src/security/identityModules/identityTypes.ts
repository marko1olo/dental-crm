import type { StaffRole as CanonicalStaffRole } from "@dental/shared";
import type { FastifyRequest } from "fastify";

export const CLINIC_TOKEN_HEADER = "x-dente-clinic-token";
export const STAFF_TOKEN_HEADER = "x-dente-staff-token";
export const ORGANIZATION_HEADER = "x-organization-id";

/**
 * Роль в HTTP-контексте аутентификации API.
 * Включает канонический SSOT `StaffRole` из `@dental/shared` плюс открытый `string`
 * для обратной совместимости с неразобранными строками в заголовках/токенах/БД.
 * (Проверка прав всегда остаётся fail-closed через `resolveRoleStrict` / `normalizeStaffRoleStrict`.)
 */
export type StaffRole = CanonicalStaffRole | (string & {});

export interface RequestIdentity {
	organizationId: string | null;
	userId: string | null;
	role: StaffRole | null;
	fullName: string | null;
	sessionId: string | null;
	/** true, если организация получена из проверенного токена, а не из dev-заголовка. */
	verified: boolean;
	clinicalRole?: string | null;
	canSignMedicalRecords?: boolean;
	isMedicalWorker?: boolean | undefined;
	specialties?: string[] | null;
}

export const EMPTY_IDENTITY: RequestIdentity = {
	organizationId: null,
	userId: null,
	role: null,
	fullName: null,
	sessionId: null,
	verified: false,
};

/** Контекст активной сессии рабочего кабинета клиники */
export interface ClinicSession {
	organizationId: string;
	clinicName: string;
	createdAt?: number;
	expiresAt?: number;
}

/** Контекст авторизованного сотрудника клиники */
export interface StaffMemberContext {
	userId: string;
	fullName: string;
	role: StaffRole;
	organizationId: string;
	sessionId: string | null;
}

/** Роли, которым разрешены административные действия (обратная совместимость). */
export const ADMIN_ROLES = ["owner", "admin", "administrator"] as const;

/** Роли владельца и администратора клиники (мастер-пароль, системная миграция, закрытие отчётных периодов). */
export const OWNER_ADMIN_ROLES = ["owner", "admin"] as const;

/** Административные роли оперативного контроля смен, чатов и блокировок расписания. */
export const CLINIC_ADMIN_ROLES = ["owner", "admin", "senior_admin", "administrator"] as const;

/** Метка отказа: попытка мутации данных под непроверенным заголовком */
export const UNVERIFIED_MUTATION_REJECTION = "unverified-organization-cannot-mutate";
/** Метка отказа: токен кабинета и токен сотрудника относятся к разным клиникам */
export const CROSS_TENANT_TOKEN_MISMATCH_REJECTION = "cross-tenant-token-mismatch";
export const CROSS_TENANT_TOKEN_MISMATCH_MESSAGE =
	"Сессия сотрудника относится к другой клинике. Войдите в рабочий кабинет заново.";
export type IdentityRejection =
	| typeof UNVERIFIED_MUTATION_REJECTION
	| typeof CROSS_TENANT_TOKEN_MISMATCH_REJECTION;

declare module "fastify" {
	interface FastifyRequest {
		__denteIdentityRejection?: IdentityRejection | undefined;
	}
}

export interface DenteIdentityRequest extends FastifyRequest {
	__denteIdentityRejection?: IdentityRejection | undefined;
}
