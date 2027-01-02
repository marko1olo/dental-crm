/**
 * unifiedAuthPerimeter.ts — Единый контур верификации личности, отзыва сессии,
 * RBAC-проверки прав и идемпотентного выполнения мутаций в транзакции.
 */

import {
	OPEN_API_KEY_PREFIX,
	type OpenApiScope,
} from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../db/client.js";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	configuredClinicalAccessSecret,
	isDemoShowcaseMode,
	unguardedBypassAllowed,
} from "../accessGuard.js";
import {
	isDevelopmentDemoClinicToken,
	isDevelopmentDemoStaffToken,
} from "./bypass.js";
import {
	acquireIdempotencyLockInTx,
	buildIdempotencyMemKey,
	deleteInMemoryIdempotencyRecord,
	deleteInMemoryIdempotencyRecordIfMatch,
	finalizeIdempotencyInTx,
	getInMemoryIdempotencyRecord,
	setInMemoryIdempotencyRecord,
	shouldEvictIdempotencyStatus,
	STALE_LOCK_THRESHOLD_MS,
} from "../plugins/idempotencyModules/idempotencyStorageEngine.js";
import {
	computeRequestIdempotencyPayloadHash,
	extractIdempotencyKey,
	isValidUuid,
} from "../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	handleCachedRecord,
	sendConflict,
	sendReplay,
} from "../plugins/idempotencyModules/idempotencyReplayResponder.js";
import "../plugins/idempotencyPlugin.js";
import { DEMO_SHOWCASE_ORG_ID } from "../services/demo/deepDemoSeeder.js";
import {
	clinicSessionMissingMessage,
	clinicSessionRejectedMessage,
} from "../utils/clinicSessionRefusal.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";
import {
	authenticateOpenApiKey,
	OpenApiAuthError,
} from "../services/openPlatform/apiKeysService.js";
import {
	CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
	CROSS_TENANT_TOKEN_MISMATCH_REJECTION,
	getRequestIdentity,
	getStaffSessionCacheStatsForTest,
	identityRejectionOf,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	UNVERIFIED_MUTATION_REJECTION,
	verifyActiveStaffSession,
} from "./identity.js";
import {
	hasExplicitValidAdminSecret,
	isStateChangingRequest,
} from "./identityModules/tokenSignerAndVerifier.js";
import {
	isAllowedVaultLoopbackPermission,
	rejectIfVaultResolutionFailed,
	resolveInternalBackupVaultLoopback,
	VAULT_LOOPBACK_SCOPE,
} from "./vaultLoopbackAuth.js";
import {
	fetchRoleMatrixOverrides,
	type Permission,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
} from "./permissionsModules/index.js";

export { getStaffSessionCacheStatsForTest, invalidateStaffSessionCache };

export interface VerifiedPrincipal {
	organizationId: string;
	userId: string | null;
	role: string;
	clinicalRole: string | null;
	canSignMedicalRecords: boolean;
	isMedicalWorker?: boolean | undefined;
	fullName: string | null;
	sessionId: string | null;
	authMode:
		| "staff_token"
		| "clinic_token"
		| "demo_showcase"
		| "admin_secret"
		| "api_key"
		| "vault_loopback";
}

export type PermissionRequirement =
	| Permission
	| "public"
	| { readonly anyOf: readonly Permission[] }
	| {
			/** Underlying permission metadata so DemoWriteForbidden and Open API scope checks apply to custom guards. */
			readonly basePermission?:
				| Permission
				| { readonly anyOf: readonly Permission[] }
				| undefined;
			readonly customCheck: (
				principal: VerifiedPrincipal,
				request: FastifyRequest,
				reply: FastifyReply,
			) => Promise<boolean> | boolean;
	  };

/**
 * Допустимые требования прав для tenant-маршрутов (`defineTenantQuery`, `defineTenantMutation`).
 * Исключает `"public"` на уровне TypeScript.
 */
export type TenantPermissionRequirement = Exclude<
	PermissionRequirement,
	"public"
>;

export interface PrincipalAuthOptions {
	requireStaffToken?: boolean | undefined;
	allowClinicTokenWithoutStaff?: boolean | undefined;
	allowAdminSecretBypass?: boolean | undefined;
	allowUnverifiedHeaderRead?: boolean | undefined;
	/**
	 * Разрешить аутентификацию scoped-ключом Open API (`dnt_live_...`) на
	 * этом маршруте (мост для n8n-ноды и внешних коннекторов). Ключ проходит
	 * ТОЛЬКО если его скоупы покрывают требуемое право (см.
	 * OPEN_API_SCOPE_BY_PERMISSION) — роль принципала роли не играет.
	 */
	allowOpenApiKey?: boolean | undefined;
	/**
	 * Разрешает loopback-аутентификацию локальной службы резервного копирования
	 * (`DENTE_VAULT_SERVICE_TOKEN`, скоуп `internal_backup_vault`) без прав `owner`
	 * на остальных маршрутах API.
	 */
	allowInternalBackupVaultLoopback?: boolean | undefined;
	distinguishExpiredClinicToken?: boolean | undefined;
	missingAuthCode?: string | undefined;
	missingAuthMessage?: string | undefined;
	missingOrgStatusCode?: 401 | 403 | undefined;
	missingOrgPayload?: Record<string, unknown> | undefined;
	permissionDeniedCode?: string | undefined;
	permissionDeniedPermission?: string | undefined;
	permissionDeniedMessage?: string | undefined;
}

function readSingleHeader(
	request: FastifyRequest,
	headerName: string,
): string | null {
	const raw = request.headers[headerName.toLowerCase()];
	const val = Array.isArray(raw) ? raw[0] : raw;
	return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function hasProvidedClinicOrBearerToken(request: FastifyRequest): boolean {
	if (readSingleHeader(request, "x-dente-clinic-token")) return true;
	const auth = readSingleHeader(request, "authorization");
	return Boolean(auth && auth.toLowerCase().startsWith("bearer ") && auth.slice(7).trim().length > 0);
}

const DEMO_FORBIDDEN_WRITE_PERMISSIONS: ReadonlySet<string> = new Set([
	"finance.write",
	"payroll.write",
	"settings.write",
	"security.write",
	"integrations.write",
	"system.secrets.write",
	"system.it_admin",
	"egisz.submit",
]);

function hasDemoStaffTokenHeader(request: FastifyRequest): boolean {
	const staff = readSingleHeader(request, "x-dente-staff-token");
	if (isDevelopmentDemoStaffToken(staff)) {
		return true;
	}
	const bearer = readBearerToken(request);
	return isDevelopmentDemoStaffToken(bearer);
}

function hasDemoShowcaseHeaders(request: FastifyRequest): boolean {
	if (!isDemoShowcaseMode()) return false;
	const clinic = readSingleHeader(request, "x-dente-clinic-token");
	if (isDevelopmentDemoClinicToken(clinic)) {
		return true;
	}
	const staff = readSingleHeader(request, "x-dente-staff-token");
	if (isDevelopmentDemoStaffToken(staff)) {
		return true;
	}
	const bearer = readBearerToken(request);
	return (
		isDevelopmentDemoClinicToken(bearer) ||
		isDevelopmentDemoStaffToken(bearer)
	);
}

function isDemoForbiddenWritePermission(
	request: FastifyRequest,
	requirement: PermissionRequirement,
): boolean {
	if (!isStateChangingRequest(request)) return false;
	if (requirement === "public") return false;
	if (typeof requirement === "string") {
		return DEMO_FORBIDDEN_WRITE_PERMISSIONS.has(requirement);
	}
	if ("anyOf" in requirement) {
		return requirement.anyOf.some((perm) =>
			DEMO_FORBIDDEN_WRITE_PERMISSIONS.has(perm),
		);
	}
	if ("customCheck" in requirement && requirement.basePermission !== undefined) {
		return isDemoForbiddenWritePermission(request, requirement.basePermission);
	}
	return false;
}

function hasValidAdminSecret(request: FastifyRequest): boolean {
	const adminSecret = configuredClinicalAccessSecret();
	if (!adminSecret) {
		return unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS");
	}
	const provided =
		readSingleHeader(request, "x-dente-admin-secret") ??
		readSingleHeader(request, "x-admin-secret");
	return timingSafeSecretEqual(provided, adminSecret);
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function checkPermissionRequirement(
	principal: VerifiedPrincipal,
	requirement: PermissionRequirement,
	request: FastifyRequest,
	reply: FastifyReply,
	options?: PrincipalAuthOptions,
): Promise<boolean> {
	if (requirement === "public") return true;

	if (typeof requirement === "object" && "customCheck" in requirement) {
		let customSent = false;
		const origSend = reply.send.bind(reply);
		reply.send = (...args: Parameters<typeof origSend>) => {
			customSent = true;
			origSend(...args);
			return reply;
		};
		let allowed = false;
		try {
			allowed = await requirement.customCheck(principal, request, reply);
		} finally {
			reply.send = origSend;
		}
		if (!allowed && !customSent && !reply.sent) {
			reply.code(403).send({
				error: options?.permissionDeniedCode ?? "PermissionDenied",
				role: principal.role,
				message:
					options?.permissionDeniedMessage ??
					"Недостаточно прав для выполнения этого действия.",
			});
		}
		return allowed;
	}

	if (
		principal.authMode === "admin_secret" ||
		(options?.allowClinicTokenWithoutStaff === true &&
			principal.authMode === "clinic_token")
	) {
		return true;
	}

	const overrides = await fetchRoleMatrixOverrides(principal.organizationId);
	const identity = getRequestIdentity(request);
	const clinicalContext = {
		clinicalRole: principal.clinicalRole,
		canSignMedicalRecords: principal.canSignMedicalRecords,
		isMedicalWorker: principal.isMedicalWorker,
		specialties: identity.specialties ?? null,
	};

	if (typeof requirement === "string") {
		if (roleHasPermissionWithOverrides(principal.role, requirement, overrides, clinicalContext)) {
			return true;
		}
		reply.code(403).send({
			error: options?.permissionDeniedCode ?? "PermissionDenied",
			permission: options?.permissionDeniedPermission ?? requirement,
			role: principal.role,
			message:
				options?.permissionDeniedMessage ??
				permissionRefusalMessage(principal.role, requirement),
		});
		return false;
	}

	const allowedAny = requirement.anyOf.some((perm) =>
		roleHasPermissionWithOverrides(principal.role, perm, overrides, clinicalContext),
	);
	if (allowedAny) return true;

	const primaryPerm = requirement.anyOf[0];
	const deniedPerm = options?.permissionDeniedPermission ?? primaryPerm;
	reply.code(403).send({
		error: options?.permissionDeniedCode ?? "PermissionDenied",
		...(deniedPerm ? { permission: deniedPerm } : {}),
		role: principal.role,
		message:
			options?.permissionDeniedMessage ??
			(primaryPerm
				? permissionRefusalMessage(principal.role, primaryPerm)
				: "Недостаточно прав для выполнения этого действия."),
	});
	return false;
}

/**
 * Мост permission -> скоуп Open API. Ключ `dnt_live_...` не имеет роли и
 * персональной сессии: его допуск на tenant-маршрут определяется исключительно
 * скоупами ключа. Для каждого backend-права объявлена точная пара скоупов
 * (read/write); права без пары (payroll, egisz, system.*) ключам недоступны.
 */
export const OPEN_API_SCOPE_BY_PERMISSION: Record<string, OpenApiScope> = {
	"schedule.read": "schedule:read",
	"schedule.write": "schedule:write",
	"patients.read": "patients:read",
	"clinical.read": "emr:read",
	"finance.read": "finance:read",
	"finance.write": "finance:write",
	"analytics.read": "analytics:read",
	"analytics.pnl": "analytics:read",
	"settings.read": "webhooks:manage",
	"settings.write": "webhooks:manage",
};

function readBearerToken(request: FastifyRequest): string {
	const auth = request.headers.authorization;
	if (typeof auth !== "string") return "";
	const match = auth.match(/^Bearer\s+(.+)$/i);
	return match?.[1]?.trim() ?? "";
}

/**
 * Попытка аутентификации scoped-ключом Open API (`dnt_live_...`).
 * Возвращает null, если заголовок не похож на ключ Open API или опция
 * allowOpenApiKey не включена. Бросает OpenApiAuthError (401/403/429),
 * если это ключ, но он не проходит проверку скоупов/лимитов — вызывающий
 * код обязан превратить ошибку в честный HTTP-ответ.
 */
async function tryAuthenticateOpenApiKey(
	request: FastifyRequest,
	permission: PermissionRequirement,
	options: PrincipalAuthOptions | undefined,
): Promise<VerifiedPrincipal | null> {
	if (options?.allowOpenApiKey !== true) return null;
	const bearer = readBearerToken(request);
	if (!bearer.startsWith(OPEN_API_KEY_PREFIX)) return null;

	const effectivePermission =
		typeof permission === "object" && "customCheck" in permission
			? permission.basePermission
			: permission;
	let requiredScopes: readonly OpenApiScope[];
	if (typeof effectivePermission === "string") {
		const mapped = OPEN_API_SCOPE_BY_PERMISSION[effectivePermission];
		if (!mapped) {
			// Права без скоуп-пары (payroll, egisz, system.*) ключам недоступны.
			throw new OpenApiAuthError(
				403,
				"INSUFFICIENT_SCOPE",
				`Ключам Open API запрещено право ${effectivePermission}.`,
			);
		}
		requiredScopes = [mapped];
	} else if (effectivePermission && "anyOf" in effectivePermission) {
		const mapped = effectivePermission.anyOf
			.map((perm) => OPEN_API_SCOPE_BY_PERMISSION[perm])
			.filter((scope): scope is OpenApiScope => scope !== undefined);
		if (mapped.length === 0) {
			throw new OpenApiAuthError(
				403,
				"INSUFFICIENT_SCOPE",
				"Ключам Open API недоступно это действие.",
			);
		}
		requiredScopes = mapped;
	} else {
		throw new OpenApiAuthError(
			403,
			"INSUFFICIENT_SCOPE",
			"Ключам Open API недоступно это действие.",
		);
	}

	const auth = await authenticateOpenApiKey(bearer, requiredScopes);
	return {
		organizationId: auth.organizationId,
		userId: null,
		role: "api_key",
		clinicalRole: null,
		canSignMedicalRecords: false,
		fullName: auth.name,
		sessionId: null,
		authMode: "api_key",
	};
}

/**
 * Единая точка проверки аутентификации, отзыва сессии и RBAC-прав.
 * Возвращает VerifiedPrincipal или null (при возврате null ответ 401/403 уже отправлен).
 */
export async function requireVerifiedPrincipal(
	request: FastifyRequest,
	reply: FastifyReply,
	permission: PermissionRequirement,
	options?: PrincipalAuthOptions,
): Promise<VerifiedPrincipal | null> {
	let openApiErrorSent = false;
	const apiKeyPrincipal = await tryAuthenticateOpenApiKey(
		request,
		permission,
		options,
	).catch((err: unknown) => {
		if (err instanceof OpenApiAuthError) {
			openApiErrorSent = true;
			if (err.retryAfterSeconds !== undefined) {
				reply.header("Retry-After", String(err.retryAfterSeconds));
			}
			reply.code(err.statusCode);
			reply.send({ error: err.code, message: err.message });
			return null;
		}
		throw err;
	});
	if (openApiErrorSent) return null;
	if (apiKeyPrincipal) return apiKeyPrincipal;

	if (
		options?.allowInternalBackupVaultLoopback === true &&
		isAllowedVaultLoopbackPermission(permission)
	) {
		const vaultRes = await resolveInternalBackupVaultLoopback(request);
		if (vaultRes.matched) {
			if (!vaultRes.ok) {
				await rejectIfVaultResolutionFailed(reply, vaultRes);
				return null;
			}
			return {
				organizationId: vaultRes.organizationId,
				userId: null,
				role: VAULT_LOOPBACK_SCOPE,
				clinicalRole: null,
				canSignMedicalRecords: false,
				fullName: "Desktop Backup Vault",
				sessionId: null,
				authMode: "vault_loopback",
			};
		}
	}

	const identity = getRequestIdentity(request);

	if (identityRejectionOf(request) === CROSS_TENANT_TOKEN_MISMATCH_REJECTION) {
		reply.code(403).send({
			error: "CrossTenantTokenMismatch",
			message: CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
		});
		return null;
	}

	if (hasDemoShowcaseHeaders(request)) {
		if (options?.requireStaffToken === true && !hasDemoStaffTokenHeader(request)) {
			reply.code(401).send({
				error: "StaffAuthRequired",
				message:
					"Требуется личная авторизация сотрудника (x-dente-staff-token).",
			});
			return null;
		}
		if (isDemoForbiddenWritePermission(request, permission)) {
			reply.code(403).send({
				error: "DemoWriteForbidden",
				message:
					"В демонстрационном режиме финансовые, системные и интеграционные изменения отключены.",
			});
			return null;
		}
		const demoPrincipal: VerifiedPrincipal = {
			organizationId: DEMO_SHOWCASE_ORG_ID,
			userId: identity.userId,
			role: identity.role ?? "doctor",
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords: identity.canSignMedicalRecords ?? true,
			...(typeof identity.isMedicalWorker === "boolean"
				? { isMedicalWorker: identity.isMedicalWorker }
				: {}),
			fullName: identity.fullName ?? null,
			sessionId: null,
			authMode: "demo_showcase",
		};
		const permitted = await checkPermissionRequirement(
			demoPrincipal,
			permission,
			request,
			reply,
			options,
		);
		return permitted ? demoPrincipal : null;
	}

	if (!identity.organizationId) {
		if (identityRejectionOf(request) === CROSS_TENANT_TOKEN_MISMATCH_REJECTION) {
			reply.code(403).send({
				error: "CrossTenantTokenMismatch",
				message: CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
			});
			return null;
		}
		const hasClinicToken = hasProvidedClinicOrBearerToken(request);
		if (
			options?.distinguishExpiredClinicToken === true &&
			identityRejectionOf(request) !== UNVERIFIED_MUTATION_REJECTION
		) {
			if (hasClinicToken) {
				reply.code(401).send({
					error: "AuthExpired",
					message: clinicSessionRejectedMessage,
				});
				return null;
			}
			reply.code(401).send({
				error: "AuthRequired",
				message:
					options.missingAuthMessage ??
					clinicSessionMissingMessage(
						"выполнение этого действия доступно только из кабинета",
					),
			});
			return null;
		}
		if (identityRejectionOf(request) === UNVERIFIED_MUTATION_REJECTION) {
			if (options?.distinguishExpiredClinicToken === true && !hasClinicToken) {
				reply.code(401).send({
					error: "AuthRequired",
					message:
						options.missingAuthMessage ??
						clinicSessionMissingMessage(
							"выполнение этого действия доступно только из кабинета",
						),
				});
				return null;
			}
			reply.code(401).send({
				error: "UnverifiedOrganizationCannotMutate",
				message:
					`Заголовок ${ORGANIZATION_HEADER} определяет клинику только для чтения и только в локальной разработке. ` +
					"Для изменения данных нужен подписанный токен рабочего кабинета.",
			});
			return null;
		}
		if (
			identity.userId ||
			identity.verified ||
			(options?.allowAdminSecretBypass === true &&
				options.requireStaffToken !== true &&
				hasExplicitValidAdminSecret(request))
		) {
			reply.code(options?.missingOrgStatusCode ?? 403).send(
				options?.missingOrgPayload ?? {
					error: "OrgRequired",
					message:
						"Не выбрана клиника. Войдите в рабочий кабинет клиники и повторите попытку.",
				},
			);
			return null;
		}
		reply.code(401).send({
			error: options?.missingAuthCode ?? "AuthRequired",
			message:
				options?.missingAuthMessage ??
				"Требуется авторизация рабочего кабинета клиники.",
		});
		return null;
	}

	if (!identity.verified && options?.allowUnverifiedHeaderRead !== true) {
		if (options?.distinguishExpiredClinicToken === true) {
			const hasClinicToken = hasProvidedClinicOrBearerToken(request);
			reply.code(401).send(
				hasClinicToken
					? {
							error: "AuthExpired",
							message: clinicSessionRejectedMessage,
						}
					: {
							error: "AuthRequired",
							message:
								options.missingAuthMessage ??
								clinicSessionMissingMessage(
									"выполнение этого действия доступно только из кабинета",
								),
						},
			);
			return null;
		}
		reply.code(401).send({
			error: "UnverifiedOrganizationCannotMutate",
			message:
				"Заголовок x-organization-id не подтверждён подписанным токеном клиники.",
		});
		return null;
	}

	if (identity.userId) {
		const sessionValid = await verifyActiveStaffSession(
			request,
			reply,
			identity.organizationId,
			identity.userId,
			identity.sessionId ?? null,
		);
		if (!sessionValid) return null;

		const staffPrincipal: VerifiedPrincipal = {
			organizationId: identity.organizationId,
			userId: identity.userId,
			role: identity.role ?? "unknown",
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords: Boolean(identity.canSignMedicalRecords),
			...(typeof identity.isMedicalWorker === "boolean"
				? { isMedicalWorker: identity.isMedicalWorker }
				: {}),
			fullName: identity.fullName ?? null,
			sessionId: identity.sessionId ?? null,
			authMode: "staff_token",
		};
		const permitted = await checkPermissionRequirement(
			staffPrincipal,
			permission,
			request,
			reply,
			options,
		);
		return permitted ? staffPrincipal : null;
	}

	// Нет личного staffToken: проверяем admin secret строго при allowAdminSecretBypass === true и без requireStaffToken
	if (
		options?.allowAdminSecretBypass === true &&
		options.requireStaffToken !== true &&
		(hasExplicitValidAdminSecret(request) ||
			(options.allowClinicTokenWithoutStaff !== false &&
				hasValidAdminSecret(request)))
	) {
		const adminPrincipal: VerifiedPrincipal = {
			organizationId: identity.organizationId,
			userId: null,
			role: identity.role ?? "owner",
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords: Boolean(identity.canSignMedicalRecords),
			...(typeof identity.isMedicalWorker === "boolean"
				? { isMedicalWorker: identity.isMedicalWorker }
				: {}),
			fullName: identity.fullName ?? null,
			sessionId: null,
			authMode: "admin_secret",
		};
		const permitted = await checkPermissionRequirement(
			adminPrincipal,
			permission,
			request,
			reply,
			options,
		);
		return permitted ? adminPrincipal : null;
	}

	if (options?.requireStaffToken === true) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message:
				"Требуется личная авторизация сотрудника (x-dente-staff-token).",
		});
		return null;
	}

	if (!identity.role && options?.allowClinicTokenWithoutStaff !== true) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message: "Требуется авторизация сотрудника клиники.",
		});
		return null;
	}

	const clinicPrincipal: VerifiedPrincipal = {
		organizationId: identity.organizationId,
		userId: null,
		role: identity.role ?? "clinic",
		clinicalRole: identity.clinicalRole ?? null,
		canSignMedicalRecords: Boolean(identity.canSignMedicalRecords),
		...(typeof identity.isMedicalWorker === "boolean"
			? { isMedicalWorker: identity.isMedicalWorker }
			: {}),
		fullName: identity.fullName ?? null,
		sessionId: null,
		authMode: "clinic_token",
	};
	const permitted = await checkPermissionRequirement(
		clinicPrincipal,
		permission,
		request,
		reply,
		options,
	);
	return permitted ? clinicPrincipal : null;
}

export interface BufferedReplyTxExecution<TResult> {
	readonly rawResult: TResult;
	readonly handlerCalledSend: boolean;
	readonly hasCapturedPayload: boolean;
	readonly capturedPayload: unknown;
}

/**
 * Выполняет `fn` внутри открытой транзакции БД с двойной защитой:
 * 1) Буферизует `reply.send(...)`, чтобы HTTP-ответ не ушёл до `COMMIT`/`ROLLBACK`;
 * 2) Временно экранирует `reply.then` (`FastifyReply.prototype.then`), чтобы возврат
 *    `return reply.code(400).send(...)` из `async`-обработчика не вызывал 25-секундный
 *    deadlock через `AsyncFunctionResolve -> eos(reply.raw)` при удерживаемой TX PG18.
 *
 * Всегда возвращает plain-обёртку (никогда `reply` напрямую), чтобы внешние
 * `withTenantReadCtx`/`withTenantWriteCtx` не распаковывали `reply.then` после `finally`.
 */
export async function executeWithBufferedReplyInTx<TResult>(
	reply: FastifyReply,
	fn: () => Promise<TResult>,
): Promise<BufferedReplyTxExecution<TResult>> {
	let handlerCalledSend = false;
	let hasCapturedPayload = false;
	let capturedPayload: unknown = undefined;

	const prevSendDescriptor = Object.getOwnPropertyDescriptor(reply, "send");
	const prevSentDescriptor = Object.getOwnPropertyDescriptor(reply, "sent");
	const prevThenDescriptor = Object.getOwnPropertyDescriptor(reply, "then");
	const protoSentGetter = Object.getOwnPropertyDescriptor(
		Object.getPrototypeOf(reply),
		"sent",
	)?.get;

	Object.defineProperty(reply, "send", {
		value: (...args: unknown[]) => {
			handlerCalledSend = true;
			if (args.length > 0) {
				hasCapturedPayload = true;
				capturedPayload = args[0];
			}
			return reply;
		},
		configurable: true,
		writable: true,
		enumerable: false,
	});
	Object.defineProperty(reply, "sent", {
		get() {
			if (handlerCalledSend) return true;
			return protoSentGetter ? protoSentGetter.call(reply) === true : false;
		},
		configurable: true,
		enumerable: true,
	});
	Object.defineProperty(reply, "then", {
		value: undefined,
		configurable: true,
		writable: true,
		enumerable: false,
	});

	try {
		const rawResult = await fn();
		return {
			rawResult,
			handlerCalledSend,
			hasCapturedPayload,
			capturedPayload,
		};
	} finally {
		if (prevSendDescriptor) {
			Object.defineProperty(reply, "send", prevSendDescriptor);
		} else {
			Reflect.deleteProperty(reply, "send");
		}
		if (prevSentDescriptor) {
			Object.defineProperty(reply, "sent", prevSentDescriptor);
		} else {
			Reflect.deleteProperty(reply, "sent");
		}
		if (prevThenDescriptor) {
			Object.defineProperty(reply, "then", prevThenDescriptor);
		} else {
			Reflect.deleteProperty(reply, "then");
		}
	}
}

/**
 * Отправляет буферизованный результат обработчика строго ПОСЛЕ завершения транзакции БД.
 * Безопасно игнорирует `rawResult === reply`, исключая попытку JSON-сериализации `FastifyReply`.
 */
export function flushBufferedReplyAfterTx<TResult>(
	reply: FastifyReply,
	buffered: BufferedReplyTxExecution<TResult>,
	alreadySent = false,
): void {
	if (alreadySent || reply.sent) {
		return;
	}
	if (buffered.handlerCalledSend) {
		if (buffered.hasCapturedPayload) {
			reply.send(buffered.capturedPayload);
		} else {
			reply.send();
		}
		return;
	}
	if (buffered.rawResult === reply) {
		reply.send();
		return;
	}
	if (buffered.rawResult !== undefined) {
		reply.send(buffered.rawResult);
	}
}

async function runDirectMutationWithoutIdempotency<TResult>(
	organizationId: string,
	reply: FastifyReply,
	execute: (tx: TenantDb, idempotencyKey: string | null) => Promise<TResult>,
): Promise<TResult | undefined> {
	const buffered = await withTenantWriteCtx(organizationId, (tx) =>
		executeWithBufferedReplyInTx(reply, () => execute(tx, null)),
	);
	flushBufferedReplyAfterTx(reply, buffered);
	return buffered.rawResult === reply ? undefined : buffered.rawResult;
}

export interface IdempotentMutationTxParams<TResult> {
	request: FastifyRequest;
	reply: FastifyReply;
	organizationId: string;
	requireHeader: boolean;
	/**
	 * Optional sanitizer applied strictly to the copy stored in PostgreSQL
	 * `idempotency_keys.response_body` and the in-memory `BoundedTtlMap`.
	 * The first HTTP response returned to the caller remains untouched.
	 */
	redactResponseForIdempotency?: ((response: unknown) => unknown) | undefined;
	execute: (tx: TenantDb, idempotencyKey: string | null) => Promise<TResult>;
}

/**
 * Выполняет мутацию внутри ОДНОЙ транзакции `withTenantWriteCtx` со встроенной
 * поддержкой идемпотентности (INSERT ON CONFLICT -> execute(tx) -> UPDATE completed / ROLLBACK).
 * При подключённом `idempotencyPlugin` учитывает его policy (`allowedMethods`, `exemptPaths`,
 * `headerName`, `retryAfterSeconds`) без дополнительных транзакций и хуков БД.
 */
export async function executeIdempotentMutationTx<TResult>(
	params: IdempotentMutationTxParams<TResult>,
): Promise<TResult | undefined> {
	const {
		request,
		reply,
		organizationId,
		requireHeader,
		redactResponseForIdempotency,
		execute,
	} = params;

	const pluginConfig = request.server._denteIdempotencyConfig;
	if (pluginConfig) {
		const methodUpper = request.method.toUpperCase();
		const cleanUrl = request.url.split("?")[0] || request.url;
		const isExempt = pluginConfig.exemptPaths.some((p) =>
			typeof p === "string"
				? cleanUrl === p || cleanUrl.startsWith(p)
				: p.test(cleanUrl),
		);
		if (!pluginConfig.allowedMethods.has(methodUpper) || isExempt) {
			return runDirectMutationWithoutIdempotency(
				organizationId,
				reply,
				execute,
			);
		}
	}

	const effectiveRequireHeader = requireHeader || Boolean(pluginConfig);
	const retryAfter = pluginConfig?.retryAfterSeconds ?? 1;
	const rawKey = extractIdempotencyKey(request, pluginConfig?.headerName);

	if (rawKey && !isValidUuid(rawKey)) {
		reply.code(400).send({
			error: "InvalidIdempotencyKey",
			message:
				"Не удалось проверить ключ защиты от повторного сохранения. Обновите страницу и повторите действие.",
		});
		return undefined;
	}

	if (effectiveRequireHeader && !rawKey) {
		reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message:
				"Не удалось подтвердить уникальность операции. Обновите страницу и повторите действие.",
		});
		return undefined;
	}

	if (!rawKey) {
		return runDirectMutationWithoutIdempotency(organizationId, reply, execute);
	}

	const payloadHash = computeRequestIdempotencyPayloadHash(request);
	const useDatabase =
		process.env.DENTAL_STATE_PERSISTENCE !== "off" &&
		isValidUuid(organizationId);
	const memScope = organizationId;
	const memKey = buildIdempotencyMemKey(memScope, rawKey);

	// Fast-path: BoundedTtlMap check
	const existingMem = getInMemoryIdempotencyRecord(memKey);
	if (existingMem) {
		if (
			existingMem.action === "in_flight" &&
			Date.now() - existingMem.createdAt > STALE_LOCK_THRESHOLD_MS
		) {
			deleteInMemoryIdempotencyRecord(memKey);
		} else {
			// Never evict a valid cached entry on 409 payload collision.
			handleCachedRecord(reply, rawKey, payloadHash, existingMem, retryAfter);
			return undefined;
		}
	}

	const inFlightCreatedAt = Date.now();
	const inFlightMarker = { payloadHash, createdAt: inFlightCreatedAt };
	setInMemoryIdempotencyRecord(memKey, {
		idempotencyKey: rawKey,
		payloadHash,
		responseStatus: 0,
		responseJson: null,
		action: "in_flight",
		createdAt: inFlightCreatedAt,
	});

	type SingleTxOutcome =
		| {
				readonly kind: "conflict";
				readonly reason: "collision" | "in_flight";
		  }
		| {
				readonly kind: "replay";
				readonly statusCode: number;
				readonly responseBody: unknown;
		  }
		| {
				readonly kind: "executed";
				readonly buffered: BufferedReplyTxExecution<TResult>;
				readonly statusCode: number;
				readonly parsedJson: Record<string, unknown> | null;
				readonly evicted: boolean;
		  };

	const runWithBufferedReply = async (tx: TenantDb): Promise<SingleTxOutcome> => {
		if (useDatabase) {
			const lockState = await acquireIdempotencyLockInTx({
				tx,
				organizationId,
				idempotencyKey: rawKey,
				payloadHash,
			});
			if (lockState.kind === "conflict") {
				return { kind: "conflict", reason: lockState.reason };
			}
			if (lockState.kind === "replay") {
				return {
					kind: "replay",
					statusCode: lockState.statusCode,
					responseBody: lockState.responseBody,
				};
			}
		}

		// Буферизуем reply.send и экранируем reply.then внутри транзакции,
		// чтобы HTTP-ответ не ушёл до COMMIT/ROLLBACK и не вызвал 25s deadlock.
		const buffered = await executeWithBufferedReplyInTx(reply, () =>
			execute(tx, rawKey),
		);

		const finalPayload = buffered.handlerCalledSend
			? buffered.hasCapturedPayload
				? buffered.capturedPayload
				: undefined
			: buffered.rawResult === reply
				? undefined
				: buffered.rawResult;
		const statusCode = reply.statusCode || 200;
		const rawParsedJson = isJsonRecord(finalPayload) ? finalPayload : null;
		const cachedPayload =
			redactResponseForIdempotency && finalPayload !== undefined
				? redactResponseForIdempotency(finalPayload)
				: rawParsedJson;
		const parsedJson = isJsonRecord(cachedPayload) ? cachedPayload : null;

		let evicted = shouldEvictIdempotencyStatus(statusCode);
		if (useDatabase) {
			const finalizeRes = await finalizeIdempotencyInTx({
				tx,
				organizationId,
				idempotencyKey: rawKey,
				statusCode,
				parsedJson,
			});
			evicted = finalizeRes.evicted;
		}

		return {
			kind: "executed",
			buffered,
			statusCode,
			parsedJson,
			evicted,
		};
	};

	let outcome: SingleTxOutcome;
	try {
		outcome = await withTenantWriteCtx(organizationId, runWithBufferedReply);
	} catch (err) {
		deleteInMemoryIdempotencyRecordIfMatch(memKey, inFlightMarker);
		throw err;
	}

	if (outcome.kind === "conflict") {
		deleteInMemoryIdempotencyRecordIfMatch(memKey, inFlightMarker);
		sendConflict(reply, rawKey, outcome.reason, retryAfter);
		return undefined;
	}

	if (outcome.kind === "replay") {
		setInMemoryIdempotencyRecord(memKey, {
			idempotencyKey: rawKey,
			payloadHash,
			responseStatus: outcome.statusCode,
			responseJson: isJsonRecord(outcome.responseBody)
				? outcome.responseBody
				: null,
			action: "completed",
			createdAt: Date.now(),
		});
		sendReplay(reply, rawKey, outcome.statusCode, outcome.responseBody);
		return undefined;
	}

	if (outcome.evicted) {
		deleteInMemoryIdempotencyRecord(memKey);
	} else {
		setInMemoryIdempotencyRecord(memKey, {
			idempotencyKey: rawKey,
			payloadHash,
			responseStatus: outcome.statusCode,
			responseJson: outcome.parsedJson,
			action: "completed",
			createdAt: Date.now(),
		});
	}

	reply.header("X-Idempotency-Key", rawKey);
	reply.header("Idempotency-Key", rawKey);

	flushBufferedReplyAfterTx(reply, outcome.buffered);

	return outcome.buffered.rawResult === reply
		? undefined
		: outcome.buffered.rawResult;
}
