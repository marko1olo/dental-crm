/**
 * unifiedAuthPerimeter.ts — Единый контур верификации личности, отзыва сессии,
 * RBAC-проверки прав и идемпотентного выполнения мутаций в транзакции.
 */

import { computePayloadHash } from "@dental/shared";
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
	finalizeIdempotencyInTx,
	getInMemoryIdempotencyRecord,
	setInMemoryIdempotencyRecord,
	shouldEvictIdempotencyStatus,
	STALE_LOCK_THRESHOLD_MS,
} from "../plugins/idempotencyModules/idempotencyStorageEngine.js";
import {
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
	getRequestIdentity,
	getStaffSessionCacheStatsForTest,
	identityRejectionOf,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	UNVERIFIED_MUTATION_REJECTION,
	verifyActiveStaffSession,
} from "./identity.js";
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
	authMode: "staff_token" | "clinic_token" | "demo_showcase" | "admin_secret";
}

export type PermissionRequirement =
	| Permission
	| "public"
	| { readonly anyOf: readonly Permission[] }
	| {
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

function hasDemoShowcaseHeaders(request: FastifyRequest): boolean {
	if (!isDemoShowcaseMode()) return false;
	const clinic = readSingleHeader(request, "x-dente-clinic-token");
	if (isDevelopmentDemoClinicToken(clinic)) {
		return true;
	}
	const staff = readSingleHeader(request, "x-dente-staff-token");
	return isDevelopmentDemoStaffToken(staff);
}

function hasExplicitValidAdminSecret(request: FastifyRequest): boolean {
	const adminSecret = configuredClinicalAccessSecret();
	if (!adminSecret) return false;
	const provided =
		readSingleHeader(request, "x-dente-admin-secret") ??
		readSingleHeader(request, "x-admin-secret");
	return timingSafeSecretEqual(provided, adminSecret);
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

	if (typeof requirement === "string") {
		if (roleHasPermissionWithOverrides(principal.role, requirement, overrides)) {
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
		roleHasPermissionWithOverrides(principal.role, perm, overrides),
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
 * Единая точка проверки аутентификации, отзыва сессии и RBAC-прав.
 * Возвращает VerifiedPrincipal или null (при возврате null ответ 401/403 уже отправлен).
 */
export async function requireVerifiedPrincipal(
	request: FastifyRequest,
	reply: FastifyReply,
	permission: PermissionRequirement,
	options?: PrincipalAuthOptions,
): Promise<VerifiedPrincipal | null> {
	const identity = getRequestIdentity(request);

	if (hasDemoShowcaseHeaders(request)) {
		const demoPrincipal: VerifiedPrincipal = {
			organizationId: identity.organizationId ?? DEMO_SHOWCASE_ORG_ID,
			userId: identity.userId,
			role: identity.role ?? "doctor",
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords: identity.canSignMedicalRecords ?? true,
			...(typeof identity.isMedicalWorker === "boolean"
				? { isMedicalWorker: identity.isMedicalWorker }
				: {}),
			fullName: identity.fullName ?? null,
			sessionId: identity.sessionId ?? null,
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

	// Нет личного staffToken: проверяем admin secret или clinicToken
	if (
		options?.allowAdminSecretBypass === true &&
		(hasExplicitValidAdminSecret(request) ||
			(options.requireStaffToken !== true &&
				options.allowClinicTokenWithoutStaff !== false &&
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
	const { request, reply, organizationId, requireHeader, execute } = params;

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
				"Заголовок Idempotency-Key должен содержать валидный UUID (рекомендуется UUIDv7).",
		});
		return undefined;
	}

	if (effectiveRequireHeader && !rawKey) {
		reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message:
				"Idempotency-Key header (UUIDv7) is required for mutating requests",
		});
		return undefined;
	}

	if (!rawKey) {
		return runDirectMutationWithoutIdempotency(organizationId, reply, execute);
	}

	const payloadHash = computePayloadHash(request.body ?? {});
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
			handleCachedRecord(reply, rawKey, payloadHash, existingMem, retryAfter, () =>
				deleteInMemoryIdempotencyRecord(memKey),
			);
			return undefined;
		}
	}

	setInMemoryIdempotencyRecord(memKey, {
		idempotencyKey: rawKey,
		payloadHash,
		responseStatus: 0,
		responseJson: null,
		action: "in_flight",
		createdAt: Date.now(),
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
		const parsedJson = isJsonRecord(finalPayload) ? finalPayload : null;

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
		deleteInMemoryIdempotencyRecord(memKey);
		throw err;
	}

	if (outcome.kind === "conflict") {
		deleteInMemoryIdempotencyRecord(memKey);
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
