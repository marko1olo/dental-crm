import { z } from "zod";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageGetItem,
} from "../../lib/safeLocalStorage";
import { clientLogger } from "../../services/logging/clientLogger";
import type {
	DesktopBranchLeaseRefreshResult,
	DesktopBranchLeaseSettleResult,
	DesktopBranchLeaseStatus,
	DesktopNativeApi,
	DesktopWarmStandbyPromoteResult,
	DesktopWarmStandbyStatus,
	DesktopWarmStandbySyncResult,
	DesktopWorkstationIdentity,
	DesktopWorkstationLocalConfigPatch,
	WorkstationNodeRole,
} from "../desktop/types";

const workstationNodeRoleSchema = z.enum([
	"solo_local",
	"server_host",
	"client_workstation",
	"warm_standby",
	"cloud_saas",
	"branch_cache",
	"kiosk",
	"lounge_display",
	"second_monitor",
]);

const lowSpecOverrideSchema = z.enum(["auto", "force_low_spec", "force_full"]);

const desktopWorkstationIdentitySchema = z
	.object({
		deviceFingerprint: z.string(),
		workstationId: z.string().nullable(),
		hostname: z.string(),
		osPlatform: z.string().optional(),
		platform: z.enum(["electron_win", "electron_mac", "electron_linux"]),
		arch: z.string().optional(),
		displayName: z.string(),
		nodeRole: workstationNodeRoleSchema.nullable(),
		topologyConfigured: z.boolean().optional(),
		needsTopologySetup: z.boolean().optional(),
		lowSpecOverride: lowSpecOverrideSchema,
		clinicId: z.string().nullable().optional(),
		clinicHexId: z.string().nullable().optional(),
		chairId: z.string().nullable().optional(),
		clinicServerUrl: z.string().nullable().optional(),
		fencingEpoch: z.number().optional(),
		peripherals: z.record(z.unknown()).optional(),
		localBridges: z.record(z.unknown()).optional(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

const desktopWarmStandbyStatusSchema = z
	.object({
		version: z.number().optional(),
		roleStatus: z.enum([
			"standby_idle",
			"syncing",
			"paused_low_disk",
			"paused_for_priority_workload",
			"error",
			"promoted_main_host",
			"fenced_split_brain",
		]),
		primaryServerUrl: z.string().nullable(),
		fencingEpoch: z.number(),
		lastSeqId: z.number(),
		lastSnapshotPath: z.string().nullable(),
		lastSnapshotSha256: z.string().nullable(),
		lastSnapshotBytes: z.number(),
		lastSnapshotAtIso: z.string().nullable(),
		lastMediaVaultSyncAtIso: z.string().nullable(),
		mediaChunksSynced: z.number(),
		primaryReachable: z.boolean(),
		consecutivePrimaryFailures: z.number(),
		primaryUnreachableSinceIso: z.string().nullable(),
		promotedAtIso: z.string().nullable(),
		promoteReason: z.string().nullable(),
		lastError: z.string().nullable(),
		updatedAtIso: z.string(),
		standbyDir: z.string().optional(),
		statePath: z.string().optional(),
		running: z.boolean(),
		isSyncing: z.boolean(),
		throttleBytesPerSec: z.number().optional(),
		intervalMs: z.number().optional(),
		canPromote: z.boolean(),
	})
	.passthrough();

const desktopWarmStandbySyncResultSchema = z
	.object({
		ok: z.boolean(),
		skipped: z.boolean().optional(),
		paused: z.boolean().optional(),
		reason: z.string().optional(),
		error: z.string().optional(),
		snapshotBytes: z.number().optional(),
		snapshotSha256: z.string().optional(),
		mediaChunksSynced: z.number().optional(),
		lastSeqId: z.number().optional(),
		status: desktopWarmStandbyStatusSchema,
	})
	.passthrough();

const desktopWarmStandbyPromoteResultSchema = z
	.object({
		ok: z.boolean(),
		code: z.string().optional(),
		error: z.string().optional(),
		fencingEpoch: z.number().optional(),
		previousEpoch: z.number().optional(),
		snapshotPath: z.string().nullable().optional(),
		snapshotSha256: z.string().optional(),
		status: desktopWarmStandbyStatusSchema.optional(),
	})
	.passthrough();

const desktopBranchLeaseEscrowReserveSchema = z
	.object({
		walletSourceType: z.string(),
		walletId: z.string(),
		sourceLegalInn: z.string(),
		reservedKopecks: z.number(),
		spentOfflineKopecks: z.number(),
		availableKopecks: z.number(),
	})
	.passthrough();

const desktopBranchLeaseStatusSchema = z
	.object({
		status: z.enum(["no_lease", "active", "expired", "overdraft_reconciliation"]),
		wanOnline: z.boolean(),
		running: z.boolean(),
		leaseId: z.string().nullable(),
		leaseEpoch: z.number(),
		clinicId: z.string().nullable(),
		deviceId: z.string().nullable(),
		legalInn: z.string().nullable(),
		expiresAtIso: z.string().nullable(),
		remainingMs: z.number(),
		signatureEd25519Present: z.boolean(),
		escrowReserves: z.array(desktopBranchLeaseEscrowReserveSchema),
		pendingSettlementsCount: z.number(),
		lastRefreshAtIso: z.string().nullable(),
		lastSettleAtIso: z.string().nullable(),
		lastError: z.string().nullable(),
		statePath: z.string().optional(),
	})
	.passthrough();

const desktopBranchLeaseRefreshResultSchema = z
	.object({
		ok: z.boolean(),
		reason: z.string().optional(),
		statusCode: z.number().optional(),
		error: z.string().optional(),
		status: desktopBranchLeaseStatusSchema,
	})
	.passthrough();

const desktopBranchLeaseSettleResultSchema = z
	.object({
		ok: z.boolean(),
		reason: z.string().optional(),
		code: z.string().optional(),
		statusCode: z.number().optional(),
		error: z.string().optional(),
		settledCount: z.number().optional(),
		remainingPendingCount: z.number().optional(),
		status: desktopBranchLeaseStatusSchema,
	})
	.passthrough();

const saveWorkstationResultSchema = z
	.object({
		ok: z.boolean(),
		config: desktopWorkstationIdentitySchema.optional(),
		error: z.string().optional(),
	})
	.passthrough();

const ADMIN_INFRA_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"admin",
	"director",
	"system_admin",
	"head_doctor",
	"senior_admin",
	"administrator",
]);

const BRANCH_LEASE_MANAGER_ROLES: ReadonlySet<string> = new Set([
	...ADMIN_INFRA_ROLES,
	"manager",
	"accountant",
]);

export interface WorkstationInfraVisibilityInput {
	readonly role?: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly isSoloDoctor?: boolean | undefined;
}

/**
 * Mandate 8n + H-60: Non-admin clinical roles (e.g. multi-chair `doctor`, `assistant`)
 * MUST NOT see systemic workstation / Warm Standby / Branch Cache infra panels (0px).
 * Solo doctors own their single-PC workstation passport, while multi-branch lease panels
 * remain hidden (0px) in `solo_doctor` mode.
 */
export function extractCachedStaffRole(user: unknown): string | undefined {
	if (user && typeof user === "object" && "role" in user && typeof user.role === "string") {
		return user.role;
	}
	return undefined;
}

export function canAccessWorkstationPassportInfra(ctx: WorkstationInfraVisibilityInput): boolean {
	const isSolo = ctx.isSoloDoctor === true || ctx.clinicMode === "solo_doctor";
	if (isSolo) return true;
	const normalizedRole = (ctx.role ?? "").trim().toLowerCase();
	if (!normalizedRole) return true;
	return ADMIN_INFRA_ROLES.has(normalizedRole);
}

export function canAccessBranchLeaseAndStandbyInfra(ctx: WorkstationInfraVisibilityInput): boolean {
	const isSolo = ctx.isSoloDoctor === true || ctx.clinicMode === "solo_doctor";
	if (isSolo) return false;
	const normalizedRole = (ctx.role ?? "").trim().toLowerCase();
	if (!normalizedRole) return true;
	return BRANCH_LEASE_MANAGER_ROLES.has(normalizedRole);
}

export function getDesktopNativeBridge(): DesktopNativeApi | null {
	if (typeof window === "undefined") return null;
	return window.denteDesktopNative ?? null;
}

export function hasDesktopStandbyBridge(): boolean {
	const bridge = getDesktopNativeBridge();
	return Boolean(bridge && typeof bridge.warmStandbyGetStatus === "function");
}

export function hasDesktopBranchLeaseBridge(): boolean {
	const bridge = getDesktopNativeBridge();
	return Boolean(bridge && typeof bridge.branchLeaseGetStatus === "function");
}

export function resolveDesktopAuthTokenForDaemon(): string {
	if (typeof window === "undefined") return "";
	const staff = safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY);
	if (staff && staff.trim()) return staff.trim();
	const clinic = safeLocalStorageGetItem(DENTE_CLINIC_TOKEN_KEY);
	return clinic ? clinic.trim() : "";
}

export function resolveDesktopServerUrlForDaemon(): string {
	if (typeof window === "undefined") return "";
	const lanUrl = safeLocalStorageGetItem("dente_lan_server_url");
	if (lanUrl && lanUrl.trim()) return lanUrl.trim();
	const activeApi = safeLocalStorageGetItem("dente_active_api_base_url");
	if (activeApi && activeApi.trim()) {
		return activeApi.trim().replace(/\/api\/?$/, "");
	}
	return window.location.origin;
}

export function getWorkstationTopologyRoleLabel(role: WorkstationNodeRole | null | undefined): string {
	switch (role) {
		case "solo_local":
			return "Автономно на этом ПК";
		case "server_host":
			return "Главный сервер клиники";
		case "client_workstation":
			return "Рабочее место врача / регистратуры";
		case "warm_standby":
			return "Резервный компьютер клиники";
		case "cloud_saas":
			return "Облако клиники";
		case "branch_cache":
			return "Облако клиники + локальный резерв";
		case "kiosk":
			return "Стойка регистрации";
		case "lounge_display":
			return "Экран зоны ожидания";
		case "second_monitor":
			return "Второй экран пациента";
		default:
			return "Не выбран";
	}
}

export async function fetchDesktopWorkstationIdentity(): Promise<DesktopWorkstationIdentity | null> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.getWorkstationIdentity !== "function") return null;
	const raw: unknown = await bridge.getWorkstationIdentity();
	const parsed = desktopWorkstationIdentitySchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid workstation identity payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Не удалось прочитать параметры рабочего места.");
	}
	return parsed.data;
}

export async function saveDesktopWorkstationLocalConfig(
	patch: DesktopWorkstationLocalConfigPatch,
): Promise<DesktopWorkstationIdentity | null> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.saveWorkstationLocalConfig !== "function") return null;
	const raw: unknown = await bridge.saveWorkstationLocalConfig(patch);
	const parsed = saveWorkstationResultSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid saveWorkstationLocalConfig payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Не удалось сохранить параметры рабочего места.");
	}
	if (!parsed.data.ok) {
		throw new Error(parsed.data.error || "Ошибка сохранения настроек рабочего места.");
	}
	return parsed.data.config ?? null;
}

export async function fetchDesktopWarmStandbyStatus(): Promise<DesktopWarmStandbyStatus | null> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.warmStandbyGetStatus !== "function") return null;
	const raw: unknown = await bridge.warmStandbyGetStatus();
	const parsed = desktopWarmStandbyStatusSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid warmStandbyGetStatus payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Некорректный ответ состояния резервного компьютера.");
	}
	return parsed.data;
}

export async function syncDesktopWarmStandbyNow(params?: {
	readonly primaryServerUrl?: string | undefined;
	readonly authToken?: string | undefined;
}): Promise<DesktopWarmStandbySyncResult> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.warmStandbySyncNow !== "function") {
		throw new Error("Локальная служба резервного копирования доступна только в настольном приложении.");
	}
	const primaryServerUrl = params?.primaryServerUrl ?? resolveDesktopServerUrlForDaemon();
	const authToken = params?.authToken ?? resolveDesktopAuthTokenForDaemon();
	const raw: unknown = await bridge.warmStandbySyncNow({
		...(primaryServerUrl ? { primaryServerUrl } : {}),
		...(authToken ? { authToken } : {}),
	});
	const parsed = desktopWarmStandbySyncResultSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid warmStandbySyncNow payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Некорректный ответ синхронизации резервной копии.");
	}
	return parsed.data;
}

export async function promoteDesktopWarmStandbyToMainHost(params?: {
	readonly reason?: string | undefined;
	readonly forceEmergency?: boolean | undefined;
}): Promise<DesktopWarmStandbyPromoteResult> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.warmStandbyPromoteToMainHost !== "function") {
		throw new Error("Локальное переключение роли сервера доступно только в настольном приложении.");
	}
	const raw: unknown = await bridge.warmStandbyPromoteToMainHost({
		reason: params?.reason ?? "Аварийный перевод на резервный компьютер из интерфейса администратора",
		forceEmergency: params?.forceEmergency ?? true,
	});
	const parsed = desktopWarmStandbyPromoteResultSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid warmStandbyPromoteToMainHost payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Некорректный ответ переключения резервного компьютера.");
	}
	if (!parsed.data.ok) {
		throw new Error(
			parsed.data.error || "Не удалось переключить этот компьютер в режим главного сервера.",
		);
	}
	return parsed.data;
}

export async function fetchDesktopBranchLeaseStatus(): Promise<DesktopBranchLeaseStatus | null> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.branchLeaseGetStatus !== "function") return null;
	const raw: unknown = await bridge.branchLeaseGetStatus();
	const parsed = desktopBranchLeaseStatusSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid branchLeaseGetStatus payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Некорректный ответ состояния автономного резерва филиала.");
	}
	return parsed.data;
}

export async function refreshDesktopBranchLease(params?: {
	readonly cloudApiBaseUrl?: string | undefined;
	readonly clinicId?: string | undefined;
	readonly deviceId?: string | undefined;
	readonly legalInn?: string | undefined;
	readonly authToken?: string | undefined;
}): Promise<DesktopBranchLeaseRefreshResult> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.branchLeaseRefresh !== "function") {
		throw new Error("Локальный резерв филиала доступен только в настольном приложении.");
	}
	const cloudApiBaseUrl = params?.cloudApiBaseUrl ?? resolveDesktopServerUrlForDaemon();
	const authToken = params?.authToken ?? resolveDesktopAuthTokenForDaemon();
	const raw: unknown = await bridge.branchLeaseRefresh({
		...(cloudApiBaseUrl ? { cloudApiBaseUrl } : {}),
		...(params?.clinicId ? { clinicId: params.clinicId } : {}),
		...(params?.deviceId ? { deviceId: params.deviceId } : {}),
		...(params?.legalInn ? { legalInn: params.legalInn } : {}),
		...(authToken ? { authToken } : {}),
	});
	const parsed = desktopBranchLeaseRefreshResultSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid branchLeaseRefresh payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Некорректный ответ обновления локальной квоты филиала.");
	}
	return parsed.data;
}

export async function settleDesktopBranchLease(params?: {
	readonly cloudApiBaseUrl?: string | undefined;
	readonly authToken?: string | undefined;
}): Promise<DesktopBranchLeaseSettleResult> {
	const bridge = getDesktopNativeBridge();
	if (!bridge || typeof bridge.branchLeaseSettle !== "function") {
		throw new Error("Сверка локального резерва доступна только в настольном приложении.");
	}
	const cloudApiBaseUrl = params?.cloudApiBaseUrl ?? resolveDesktopServerUrlForDaemon();
	const authToken = params?.authToken ?? resolveDesktopAuthTokenForDaemon();
	const raw: unknown = await bridge.branchLeaseSettle({
		...(cloudApiBaseUrl ? { cloudApiBaseUrl } : {}),
		...(authToken ? { authToken } : {}),
	});
	const parsed = desktopBranchLeaseSettleResultSchema.safeParse(raw);
	if (!parsed.success) {
		clientLogger.warn("[workstationStandbyAndLeaseClient] Invalid branchLeaseSettle payload", {
			issues: parsed.error.issues.map((i) => i.message),
		});
		throw new Error("Некорректный ответ отправки отложенных операций.");
	}
	return parsed.data;
}
