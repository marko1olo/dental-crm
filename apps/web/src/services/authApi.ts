/**
 * authApi.ts — Канонический HTTP-клиент авторизации, приглашений, PIN-разблокировки и атмосферы входа (W12B-2 SSOT).
 *
 * Инварианты:
 * - При наличии сессии используется `staffToken || clinicToken` (`denteClinicalReadHeaders` / `denteClinicalMutationHeaders`).
 * - Мутации несут RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, `parseJsonEnvelope` / `isPlainRecord` / `readApiErrorMessage`, без молчаливых заглушек.
 */

import { generateUuidV7, staffRoleSchema, type StaffRole } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import { DENTE_CLINIC_TOKEN_KEY, safeLocalStorageGetItem } from "../lib/safeLocalStorage";
import { clientLogger } from "./logging/clientLogger";

export interface AuthStaffMemberDto {
	readonly id: string;
	readonly fullName: string;
	readonly role: StaffRole;
	readonly email?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly active?: boolean | undefined;
	readonly organizationId?: string | undefined;
}

export interface StaffSwitchResultDto {
	readonly staffToken?: string | undefined;
	readonly user?: AuthStaffMemberDto | undefined;
	readonly message?: string | undefined;
}

export interface AcceptInviteInput {
	readonly token: string;
	readonly fullName: string;
	readonly password: string;
	readonly pinCode: string;
}

export interface AcceptInviteResult {
	readonly clinicToken: string;
	readonly staffToken: string;
	readonly user: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly role?: string | undefined;
		readonly organizationId: string;
		readonly [key: string]: unknown;
	};
}

export interface ClinicLoginResult {
	readonly clinicToken: string;
	readonly clinicProfile: {
		readonly id?: string | undefined;
		readonly organizationId?: string | undefined;
		readonly name?: string | undefined;
		readonly email?: string | undefined;
		readonly [key: string]: unknown;
	};
}

export interface StaffLoginResult {
	readonly clinicToken: string;
	readonly staffToken: string;
	readonly organizationId?: string | undefined;
	readonly mustChangePassword?: boolean | undefined;
	readonly user: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly role?: string | undefined;
		readonly organizationId?: string | undefined;
		readonly mustChangePassword?: boolean | undefined;
		readonly [key: string]: unknown;
	};
}

export interface RegisterClinicInput {
	readonly clinicName: string;
	readonly ownerName: string;
	readonly email: string;
	readonly phone?: string | undefined;
	readonly password: string;
	readonly practiceType: string;
	readonly timezone?: string | undefined;
	readonly withDemoData: boolean;
}

export interface RegisterClinicResult {
	readonly clinicToken: string;
	readonly staffToken: string;
	readonly userId?: string | undefined;
	readonly organizationId: string;
}

export interface StaffPinUnlockResult {
	readonly status: number;
	readonly ok: boolean;
	readonly staffToken: string;
	readonly message: string;
	readonly user: Record<string, unknown> | null;
}

export function isAuthStaffMember(value: unknown): value is AuthStaffMemberDto {
	if (!isPlainRecord(value)) return false;
	if (typeof value.id !== "string" || value.id.length === 0) return false;
	if (typeof value.fullName !== "string") return false;
	return staffRoleSchema.safeParse(value.role).success;
}

function parseStaffListPayload(value: unknown): AuthStaffMemberDto[] | null {
	const unwrapped = unwrapApiEnvelope(value);
	const listCandidate = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.staff)
			? unwrapped.staff
			: null;
	if (!listCandidate) return null;
	return listCandidate.filter(isAuthStaffMember);
}

function isStaffSwitchResponse(value: unknown): value is StaffSwitchResultDto {
	if (!isPlainRecord(value)) return false;
	const validToken = value.staffToken === undefined || typeof value.staffToken === "string";
	const validUser = value.user === undefined || isAuthStaffMember(value.user);
	return validToken && validUser;
}

function buildJsonMutationHeaders(extra: Record<string, string> = {}): Record<string, string> {
	return {
		"Content-Type": "application/json",
		Accept: "application/json",
		"Idempotency-Key": generateUuidV7(),
		...extra,
	};
}

async function readStrictJsonObject(res: Response, fallbackMsg: string): Promise<Record<string, unknown>> {
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, fallbackMsg);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped)) return unwrapped;
	if (isPlainRecord(raw)) return raw;
	throw new HttpResponseError(`${fallbackMsg}: некорректный формат ответа`, res.status);
}

export async function acceptInviteApi(input: AcceptInviteInput): Promise<AcceptInviteResult> {
	const res = await fetch(resolveApiUrl("/api/auth/invites/accept"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify(input),
	});
	const data = await readStrictJsonObject(res, "Ошибка принятия приглашения");
	const clinicToken = typeof data.clinicToken === "string" ? data.clinicToken : "";
	const staffToken = typeof data.staffToken === "string" ? data.staffToken : "";
	const user = isPlainRecord(data.user) ? data.user : null;
	const organizationId = user && typeof user.organizationId === "string" ? user.organizationId : "";
	if (!staffToken || !clinicToken || !user || !organizationId) {
		throw new HttpResponseError("Сервер вернул неполные данные приглашения", res.status);
	}
	return {
		clinicToken,
		staffToken,
		user: { ...user, organizationId },
	};
}

export async function clinicLoginApi(email: string, password: string): Promise<ClinicLoginResult> {
	const res = await fetch(resolveApiUrl("/api/auth/clinic/login"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify({ email: email.trim(), password }),
	});
	const data = await readStrictJsonObject(res, "Ошибка входа клиники");
	const clinicToken = typeof data.clinicToken === "string" ? data.clinicToken : "";
	const clinicProfile = isPlainRecord(data.clinicProfile) ? data.clinicProfile : {};
	if (!clinicToken) {
		throw new HttpResponseError("Сервер не выдал токен клиники", res.status);
	}
	return { clinicToken, clinicProfile };
}

export async function staffLoginApi(
	email: string,
	password: string,
): Promise<
	| { readonly ok: true; readonly data: StaffLoginResult }
	| { readonly ok: false; readonly status: number; readonly message: string }
> {
	const res = await fetch(resolveApiUrl("/api/auth/login"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify({ email: email.trim(), password }),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Неверный логин или пароль");
		return { ok: false, status: res.status, message };
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const data = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!data) {
		throw new HttpResponseError("Некорректный ответ сервера при входе сотрудника", res.status);
	}
	const clinicToken = typeof data.clinicToken === "string" ? data.clinicToken : "";
	const staffToken = typeof data.staffToken === "string" ? data.staffToken : "";
	const user = isPlainRecord(data.user) ? data.user : {};
	if (!staffToken) {
		throw new HttpResponseError("Сервер не выдал персональный токен сотрудника", res.status);
	}
	const mustChangePassword =
		data.mustChangePassword === true || user.mustChangePassword === true;
	return {
		ok: true,
		data: {
			clinicToken,
			staffToken,
			...(typeof data.organizationId === "string" ? { organizationId: data.organizationId } : {}),
			...(mustChangePassword ? { mustChangePassword: true } : {}),
			user: {
				...user,
				...(mustChangePassword ? { mustChangePassword: true } : {}),
			},
		},
	};
}

export async function registerClinicApi(
	input: RegisterClinicInput,
): Promise<
	| { readonly ok: true; readonly data: RegisterClinicResult }
	| { readonly ok: false; readonly status: number; readonly message: string }
> {
	const res = await fetch(resolveApiUrl("/api/auth/register"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось зарегистрировать клинику");
		return { ok: false, status: res.status, message };
	}
	const data = await readStrictJsonObject(res, "Ошибка регистрации кабинета");
	const clinicToken = typeof data.clinicToken === "string" ? data.clinicToken : "";
	const staffToken = typeof data.staffToken === "string" ? data.staffToken : "";
	const organizationId = typeof data.organizationId === "string" ? data.organizationId : "";
	const userId = typeof data.userId === "string" ? data.userId : undefined;
	if (!staffToken || !clinicToken || !organizationId) {
		throw new HttpResponseError("Сервер вернул неполные данные регистрации", res.status);
	}
	return {
		ok: true,
		data: { clinicToken, staffToken, organizationId, ...(userId ? { userId } : {}) },
	};
}

export async function unlockStaffByPinApi(params: {
	readonly userId?: string | number | undefined;
	readonly pinCode: string;
}): Promise<StaffPinUnlockResult> {
	const clinicToken = safeLocalStorageGetItem(DENTE_CLINIC_TOKEN_KEY) || "";
	const headers = denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		Accept: "application/json",
		"Idempotency-Key": generateUuidV7(),
		...(clinicToken ? { "x-dente-clinic-token": clinicToken } : {}),
	});
	const res = await fetch(resolveApiUrl("/api/auth/staff/unlock"), {
		method: "POST",
		headers,
		body: JSON.stringify({
			...(params.userId !== undefined && params.userId !== "" ? { userId: params.userId } : {}),
			pinCode: params.pinCode,
		}),
	});
	const rawBody = await res.text();
	let parsed: Record<string, unknown> | null = null;
	if (rawBody) {
		try {
			const rawJson: unknown = JSON.parse(rawBody);
			const unwrapped = unwrapApiEnvelope(rawJson);
			parsed = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(rawJson) ? rawJson : null;
		} catch (err: unknown) {
			clientLogger.error("[authApi] unlockStaffByPin non-JSON response", err, { status: res.status });
		}
	}
	const staffToken = parsed && typeof parsed.staffToken === "string" ? parsed.staffToken.trim() : "";
	const message = parsed && typeof parsed.message === "string" ? parsed.message.trim() : "";
	const user = parsed && isPlainRecord(parsed.user) ? parsed.user : null;
	return {
		ok: res.ok,
		status: res.status,
		staffToken,
		message,
		user,
	};
}

export async function fetchStaffDirectoryApi(): Promise<AuthStaffMemberDto[]> {
	const res = await fetch(resolveApiUrl("/api/auth/staff-directory"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось обновить список сотрудников");
		throw new HttpResponseError(msg, res.status);
	}
	const parsedList = await parseJsonEnvelope(
		res,
		(payload): payload is AuthStaffMemberDto[] => parseStaffListPayload(payload) !== null,
		"Не удалось разобрать список сотрудников",
	);
	return parseStaffListPayload(parsedList) ?? [];
}

export async function switchStaffRoleApi(params: {
	readonly targetRole: StaffRole;
	readonly targetUserId: string;
	readonly pinCode?: string | undefined;
}): Promise<StaffSwitchResultDto> {
	const res = await fetch(resolveApiUrl("/api/auth/staff/switch-role"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			targetRole: params.targetRole,
			targetUserId: params.targetUserId,
			...(params.pinCode ? { pinCode: params.pinCode } : {}),
		}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Неверный PIN-код или ошибка авторизации");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		isStaffSwitchResponse,
		"Некорректный ответ при смене сотрудника",
	);
}

export async function seedDemoTourApi(params: {
	readonly clinicToken: string;
	readonly staffToken: string;
}): Promise<{ readonly ok: boolean; readonly status: number }> {
	const primaryToken = params.staffToken || params.clinicToken;
	const res = await fetch(resolveApiUrl("/api/demo/seed"), {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
			Authorization: `Bearer ${primaryToken}`,
			"x-dente-staff-token": params.staffToken,
			"x-dente-clinic-token": params.clinicToken,
		},
		body: JSON.stringify({ forceReset: false }),
	});
	return { ok: res.ok, status: res.status };
}

export async function fetchAtmosphereJsonApi(url: string): Promise<{
	readonly res: Response;
	readonly payload: unknown;
}> {
	const res = await fetch(url, { headers: { Accept: "application/json" } });
	if (!res.ok) {
		throw new HttpResponseError(`HTTP ${res.status}`, res.status);
	}
	const clone = res.clone();
	const rawJson: unknown = await res.json();
	const payload = unwrapApiEnvelope(rawJson);
	return { res: clone, payload };
}

export async function fetchAtmosphereAssetResponseApi(url: string): Promise<Response> {
	return fetch(url);
}

const authStatusUserSchema = z.object({
	id: z.string(),
	fullName: z.string(),
	role: z.string(),
	mustChangePassword: z.boolean().optional(),
});

const authStatusResponseSchema = z.object({
	clinicUnlocked: z.boolean(),
	staffUnlocked: z.boolean(),
	organizationId: z.string().nullable(),
	activeUser: authStatusUserSchema.nullable(),
});

export type AuthStatusResult = z.infer<typeof authStatusResponseSchema>;

const authSessionEntrySchema = z.object({
	id: z.string(),
	sessionKey: z.string(),
	keyId: z.string().nullable().optional(),
	deviceLabel: z.string().nullable().optional(),
	ipAddress: z.string().nullable().optional(),
	userAgent: z.string().nullable().optional(),
	expiresAt: z.string(),
	revokedAt: z.string().nullable().optional(),
	revokedReason: z.string().nullable().optional(),
	lastSeenAt: z.string(),
	createdAt: z.string(),
	isCurrent: z.boolean().optional(),
});

export type AuthSessionEntryDto = z.infer<typeof authSessionEntrySchema>;

const authSessionsListResponseSchema = z.object({
	ok: z.boolean(),
	sessions: z.array(authSessionEntrySchema),
});

const revokeAllSessionsResponseSchema = z.object({
	ok: z.boolean(),
	revokedCount: z.number(),
	wsDisconnected: z.number(),
});

export type RevokeAllSessionsResult = z.infer<typeof revokeAllSessionsResponseSchema>;

const logoutSessionResponseSchema = z.object({
	ok: z.boolean(),
	revoked: z.boolean(),
	revokedCount: z.number().optional(),
	wsDisconnected: z.number().optional(),
});

export type LogoutSessionResult = z.infer<typeof logoutSessionResponseSchema>;

const authActionMessageResponseSchema = z.object({
	ok: z.boolean(),
	message: z.string(),
});

export type AuthActionMessageResult = z.infer<typeof authActionMessageResponseSchema>;

const staffTelemetrySessionSchema = z.object({
	sessionId: z.string(),
	id: z.string().optional(),
	deviceLabel: z.string().nullable().optional(),
	ipAddress: z.string().nullable(),
	userAgent: z.string().nullable(),
	status: z.string(),
	connectedAt: z.string().nullable(),
	lastActivityAt: z.string().nullable(),
	isCurrent: z.boolean().optional(),
});

const staffSessionsTelemetryResponseSchema = z.object({
	staffId: z.string(),
	fullName: z.string(),
	hasActiveSession: z.boolean(),
	sessions: z.array(staffTelemetrySessionSchema),
});

export type StaffTelemetrySessionDto = z.infer<typeof staffTelemetrySessionSchema>;
export type StaffSessionsTelemetryResult = z.infer<typeof staffSessionsTelemetryResponseSchema>;

export async function fetchAuthStatusApi(): Promise<AuthStatusResult> {
	const res = await fetch(resolveApiUrl("/api/auth/status"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	return parseJsonEnvelope(
		res,
		authStatusResponseSchema,
		"Не удалось проверить статус входа",
	);
}

export async function fetchMyAuthSessionsApi(): Promise<AuthSessionEntryDto[]> {
	const res = await fetch(resolveApiUrl("/api/auth/sessions"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	const parsed = await parseJsonEnvelope(
		res,
		authSessionsListResponseSchema,
		"Не удалось загрузить список активных сессий",
	);
	return parsed.sessions;
}

export async function revokeAllAuthSessionsApi(params?: {
	readonly includeCurrent?: boolean | undefined;
}): Promise<RevokeAllSessionsResult> {
	const bodyPayload =
		params?.includeCurrent !== undefined
			? { includeCurrent: params.includeCurrent }
			: {};
	const res = await fetch(resolveApiUrl("/api/auth/sessions/revoke-all"), {
		method: "POST",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify(bodyPayload),
	});
	return parseJsonEnvelope(
		res,
		revokeAllSessionsResponseSchema,
		"Не удалось завершить другие сессии",
	);
}

export async function logoutAuthSessionApi(): Promise<LogoutSessionResult> {
	const res = await fetch(resolveApiUrl("/api/auth/logout"), {
		method: "POST",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify({}),
	});
	return parseJsonEnvelope(
		res,
		logoutSessionResponseSchema,
		"Не удалось завершить текущую сессию",
	);
}

export async function setClinicPasswordApi(params: {
	readonly newPassword: string;
	readonly organizationId?: string | undefined;
}): Promise<AuthActionMessageResult> {
	const res = await fetch(resolveApiUrl("/api/auth/clinic/set-password"), {
		method: "POST",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify({
			newPassword: params.newPassword,
			...(params.organizationId ? { organizationId: params.organizationId } : {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось обновить пароль клиники",
	);
}

export async function setStaffPinByAdminApi(params: {
	readonly userId: string;
	readonly newPin: string;
}): Promise<AuthActionMessageResult> {
	const res = await fetch(resolveApiUrl("/api/auth/staff/set-pin"), {
		method: "POST",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify({
			userId: params.userId,
			newPin: params.newPin,
		}),
	});
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось обновить PIN-код сотрудника",
	);
}

export async function fetchStaffSessionsTelemetryApi(
	staffId: string,
): Promise<StaffSessionsTelemetryResult> {
	const res = await fetch(
		resolveApiUrl(`/api/staff/${encodeURIComponent(staffId)}/sessions`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		},
	);
	return parseJsonEnvelope(
		res,
		staffSessionsTelemetryResponseSchema,
		"Не удалось загрузить сессии сотрудника",
	);
}

const revokeSingleSessionResponseSchema = z.object({
	ok: z.boolean(),
	revokedCount: z.number(),
	wsDisconnected: z.number(),
	alreadyRevoked: z.boolean().optional(),
});

export type RevokeSingleSessionResult = z.infer<typeof revokeSingleSessionResponseSchema>;

export async function revokeSingleAuthSessionApi(
	sessionId: string,
): Promise<RevokeSingleSessionResult> {
	const res = await fetch(
		resolveApiUrl(`/api/auth/sessions/${encodeURIComponent(sessionId)}`),
		{
			method: "DELETE",
			headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		},
	);
	return parseJsonEnvelope(
		res,
		revokeSingleSessionResponseSchema,
		"Не удалось завершить выбранную сессию",
	);
}

export async function updateMyPinApi(params: {
	readonly newPin: string;
	readonly oldPin?: string | undefined;
	readonly currentPassword?: string | undefined;
}): Promise<AuthActionMessageResult> {
	const res = await fetch(resolveApiUrl("/api/auth/user/update-pin"), {
		method: "POST",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify({
			newPin: params.newPin,
			...(params.oldPin ? { oldPin: params.oldPin } : {}),
			...(params.currentPassword ? { currentPassword: params.currentPassword } : {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось обновить PIN-код",
	);
}

export async function unlockStaffPinLockoutApi(
	staffId: string,
): Promise<AuthActionMessageResult> {
	const res = await fetch(
		resolveApiUrl(`/api/auth/staff/${encodeURIComponent(staffId)}/unlock-pin`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
			body: JSON.stringify({}),
		},
	);
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось снять блокировку PIN-кода",
	);
}

export interface SetupInitClinicInput {
	readonly clinicName: string;
	readonly email: string;
	readonly password: string;
	readonly ownerName?: string | undefined;
	readonly ownerPin?: string | undefined;
}

const setupInitResponseSchema = z
	.object({
		ok: z.literal(true),
		clinicToken: z.string().min(1),
		organizationId: z.string().min(1),
		ownerUserId: z.string().nullable().optional(),
		generatedOwnerPin: z.string().nullable().optional(),
	})
	.passthrough();

export type SetupInitClinicResult = z.infer<typeof setupInitResponseSchema>;

export async function setupInitClinicApi(
	input: SetupInitClinicInput,
	options?: { readonly signal?: AbortSignal | undefined; readonly idempotencyKey?: string | undefined },
): Promise<SetupInitClinicResult> {
	const headers = buildJsonMutationHeaders();
	headers["Idempotency-Key"] = options?.idempotencyKey?.trim() || generateUuidV7();
	delete headers["x-dente-admin-secret"];
	const res = await fetch(resolveApiUrl("/api/auth/setup/init"), {
		method: "POST",
		headers,
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось выполнить первичную настройку клиники");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonEnvelope(
		res,
		setupInitResponseSchema,
		"Некорректный ответ первичной настройки клиники",
	);
}

// ─── Wave 08W-B: Security Policy, Recovery Links, BIP-39 & Local Reset ────────

const clinicSecurityPolicySchema = z.object({
	autoLockMinutes: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30)]),
	sessionTtlHours: z.union([z.literal(12), z.literal(168), z.literal(720)]),
	maxConcurrentDevices: z.number().int().min(1).max(5),
});

const clinicSecurityPolicyResponseSchema = z.object({
	ok: z.boolean(),
	policy: clinicSecurityPolicySchema,
	clinicMode: z.string(),
	hasOwnerRecoveryKey: z.boolean(),
	ownerRecoveryKeyGeneratedAt: z.string().nullable(),
	isOwner: z.boolean(),
});

export type ClinicSecurityPolicyDto = z.infer<typeof clinicSecurityPolicySchema>;
export type ClinicSecurityPolicyResponseDto = z.infer<typeof clinicSecurityPolicyResponseSchema>;

export async function fetchClinicSecurityPolicyApi(): Promise<ClinicSecurityPolicyResponseDto> {
	const res = await fetch(resolveApiUrl("/api/settings/security-policy"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	return parseJsonEnvelope(
		res,
		clinicSecurityPolicyResponseSchema,
		"Не удалось загрузить настройки безопасности клиники",
	);
}

export async function updateClinicSecurityPolicyApi(
	patch: Partial<ClinicSecurityPolicyDto>,
): Promise<ClinicSecurityPolicyResponseDto> {
	const res = await fetch(resolveApiUrl("/api/settings/security-policy"), {
		method: "PATCH",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify(patch),
	});
	return parseJsonEnvelope(
		res,
		clinicSecurityPolicyResponseSchema,
		"Не удалось сохранить настройки безопасности клиники",
	);
}

const revokeAllClinicSessionsResponseSchema = z.object({
	ok: z.boolean(),
	revokedCount: z.number(),
	affectedUsersCount: z.number(),
	message: z.string(),
});

export type RevokeAllClinicSessionsResult = z.infer<
	typeof revokeAllClinicSessionsResponseSchema
>;

export async function revokeAllClinicSessionsApi(params?: {
	readonly keepCurrent?: boolean | undefined;
}): Promise<RevokeAllClinicSessionsResult> {
	const res = await fetch(
		resolveApiUrl("/api/settings/security-policy/revoke-all-sessions"),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
			body: JSON.stringify(
				params?.keepCurrent !== undefined
					? { keepCurrent: params.keepCurrent }
					: {},
			),
		},
	);
	return parseJsonEnvelope(
		res,
		revokeAllClinicSessionsResponseSchema,
		"Не удалось завершить сессии сотрудников клиники",
	);
}

const ownerRecoveryKeyGenerateResponseSchema = z.object({
	ok: z.boolean(),
	words: z.array(z.string()).length(12),
	mnemonic: z.string().min(1),
	generatedAt: z.string(),
	clinicName: z.string(),
});

export type OwnerRecoveryKeyGenerateResult = z.infer<
	typeof ownerRecoveryKeyGenerateResponseSchema
>;

export async function generateOwnerRecoveryKeyApi(): Promise<OwnerRecoveryKeyGenerateResult> {
	const res = await fetch(resolveApiUrl("/api/auth/owner/recovery-key/generate"), {
		method: "POST",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify({}),
	});
	return parseJsonEnvelope(
		res,
		ownerRecoveryKeyGenerateResponseSchema,
		"Не удалось выпустить лист восстановления владельца",
	);
}

const staffRecoveryLinkResponseSchema = z.object({
	ok: z.boolean(),
	recoveryToken: z.string().min(1),
	recoveryPath: z.string().min(1),
	expiresAt: z.string(),
	expiresInMinutes: z.number(),
	targetStaffName: z.string(),
});

export type StaffRecoveryLinkResult = z.infer<typeof staffRecoveryLinkResponseSchema>;

export async function issueStaffRecoveryLinkApi(
	staffId: string,
): Promise<StaffRecoveryLinkResult> {
	const res = await fetch(
		resolveApiUrl(`/api/auth/staff/${encodeURIComponent(staffId)}/recovery-link`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
			body: JSON.stringify({}),
		},
	);
	return parseJsonEnvelope(
		res,
		staffRecoveryLinkResponseSchema,
		"Не удалось выдать одноразовую ссылку сброса пароля",
	);
}

export async function requestPasswordRecoveryApi(params: {
	readonly identifier: string;
	readonly channel?: "auto" | "email" | "telegram" | "admin_request" | undefined;
}): Promise<AuthActionMessageResult> {
	const res = await fetch(resolveApiUrl("/api/auth/recovery/request"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify({
			identifier: params.identifier.trim(),
			...(params.channel ? { channel: params.channel } : {}),
		}),
	});
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось отправить запрос на восстановление пароля",
	);
}

export async function confirmPasswordRecoveryApi(params: {
	readonly token: string;
	readonly newPassword: string;
}): Promise<AuthActionMessageResult> {
	const res = await fetch(resolveApiUrl("/api/auth/recovery/confirm"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify({
			token: params.token.trim(),
			newPassword: params.newPassword,
		}),
	});
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось установить новый пароль по коду восстановления",
	);
}

const ownerRecoveryKeyResetResponseSchema = z.object({
	ok: z.boolean(),
	requiresKeyReissue: z.boolean().optional(),
	message: z.string(),
});

export type OwnerRecoveryKeyResetResult = z.infer<
	typeof ownerRecoveryKeyResetResponseSchema
>;

export async function resetOwnerPasswordByRecoveryKeyApi(params: {
	readonly identifier: string;
	readonly recoveryPhrase: string;
	readonly newPassword: string;
}): Promise<OwnerRecoveryKeyResetResult> {
	const res = await fetch(resolveApiUrl("/api/auth/owner/recovery-key/reset"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify({
			identifier: params.identifier.trim(),
			recoveryPhrase: params.recoveryPhrase.trim(),
			newPassword: params.newPassword,
		}),
	});
	return parseJsonEnvelope(
		res,
		ownerRecoveryKeyResetResponseSchema,
		"Не удалось восстановить пароль владельца по 12 словам",
	);
}

export async function updateMyPasswordApi(params: {
	readonly oldPassword: string;
	readonly newPassword: string;
}): Promise<AuthActionMessageResult> {
	const res = await fetch(resolveApiUrl("/api/auth/user/update-password"), {
		method: "POST",
		headers: denteClinicalMutationHeaders(buildJsonMutationHeaders()),
		body: JSON.stringify({
			oldPassword: params.oldPassword,
			newPassword: params.newPassword,
		}),
	});
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось обновить пароль",
	);
}

export async function localPhysicalOwnerResetApi(params: {
	readonly identifier: string;
	readonly newPassword: string;
	readonly hwAgentChallenge: string;
	readonly hwAgentSignature: string;
}): Promise<AuthActionMessageResult> {
	const res = await fetch(resolveApiUrl("/api/auth/owner/local-physical-reset"), {
		method: "POST",
		headers: buildJsonMutationHeaders(),
		body: JSON.stringify({
			identifier: params.identifier.trim(),
			newPassword: params.newPassword,
			hwAgentChallenge: params.hwAgentChallenge.trim(),
			hwAgentSignature: params.hwAgentSignature.trim(),
		}),
	});
	return parseJsonEnvelope(
		res,
		authActionMessageResponseSchema,
		"Не удалось выполнить локальный сброс пароля владельца",
	);
}
