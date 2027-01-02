/**
 * DENTE CRM — useHardwareSettings hook (Wave S5-A).
 *
 * Reactive state and operations for Hardware Studio:
 * - Workstation passport resolution (Electron `workstation.json` or browser localStorage)
 * - Scoped PostgreSQL 18 device sync (`workstationId` isolation, closing GAP-05)
 * - Honest server sync status & error reporting with retry toast (0 silent catches)
 * - Workstation `.low-spec-mode` (`auto | force_low_spec | force_full`) & `nodeRole` controls
 * - 0 disabled buttons per Mandate 8e
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
	generateUuidV7,
	type SelfHealAction,
	type TriggerSelfHealResponse,
} from "@dental/shared";
import {
	HARDWARE_PRESETS,
	createDefaultDeviceConfig,
	getHardwarePresetById,
	loadHardwareConfigs,
	saveHardwareConfigs,
	testHardwareConnection,
	dispatchSimulatedScanForDevice,
	type HardwareDeviceCategory,
	type HardwareDeviceConfig,
	type HardwareDeviceStatus,
	type HardwareProtocolType,
} from "../services/hardware/hardwarePresets.js";
import {
	denteClinicalReadHeaders,
	denteClinicalMutationHeaders,
	hasRealClinicAuthSession,
	isDemoRuntimeContext,
} from "../lib/denteRequestHeaders";
import {
	deleteHardwareDeviceApi,
	probeHardwareTcpDeviceApi,
	updateHardwareDeviceApi,
} from "../services/settingsApi";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { useAppStore } from "../store/appStore";
import {
	isPlainRecord,
	readApiErrorMessage,
} from "../lib/apiResponseHandler";
import { emitClinicEvent } from "../lib/clinicEventBus";
import {
	applyHardwareProfileToRoot,
	applyLowSpecToRoot,
	evaluateHardwareProfile,
	setLowSpecOverride,
} from "../lib/hardwareCapabilities/index.js";
import {
	readDenteClinicToken,
	readDenteStaffToken,
	safeLocalStorageGetJson,
	safeLocalStorageSetJson,
} from "../lib/safeLocalStorage";
import { getDesktopNativeApi } from "../native/desktop/platformDetection";
import type {
	LowSpecOverrideMode,
	WorkstationNodeRole,
} from "../native/desktop/types";
import { clientLogger } from "../services/logging/clientLogger";

export type HardwareNodeRole = Exclude<WorkstationNodeRole, "second_monitor">;
export type HardwareSyncStatus = "idle" | "syncing" | "synced" | "error";

export interface WorkstationFirewallStatus {
	readonly isOpen?: boolean | undefined;
	readonly profile?: string | undefined;
	readonly message?: string | undefined;
}

export interface WorkstationPassportState {
	workstationId: string | null;
	deviceFingerprint: string;
	displayName: string;
	platform:
		| "electron_win"
		| "electron_mac"
		| "electron_linux"
		| "web_desktop"
		| "android_apk"
		| "ios_web";
	nodeRole: HardwareNodeRole;
	lowSpecOverride: LowSpecOverrideMode;
	lanIp?: string | null | undefined;
	lanHttpsPort?: number | undefined;
	localAgentPort?: number | undefined;
	secondMonitorDisplayId?: string | null | undefined;
	firewallStatus?: WorkstationFirewallStatus | null | undefined;
	lastSelfHealAt?: string | null | undefined;
}

const WORKSTATION_LOCAL_STORAGE_KEY = "dente:workstation-passport:v1";

const VALID_CATEGORIES = new Set<HardwareDeviceCategory>([
	"radiography_2d",
	"radiography_3d",
	"intraoral_scanner",
	"document_scanner",
	"clinical_photo",
]);

const VALID_PROTOCOLS = new Set<HardwareProtocolType>([
	"hot_folder",
	"slida",
	"vdds",
	"cli_launch",
	"twain",
	"smb_scan",
]);

const VALID_STATUSES = new Set<HardwareDeviceStatus>([
	"ready",
	"not_found",
	"untested",
	"testing",
]);

function parseNodeRoleStrict(raw: unknown): HardwareNodeRole {
	if (
		raw === "server_host" ||
		raw === "client_workstation" ||
		raw === "kiosk" ||
		raw === "lounge_display"
	) {
		return raw;
	}
	return "client_workstation";
}

function parseLowSpecModeStrict(raw: unknown): LowSpecOverrideMode {
	if (raw === "auto" || raw === "force_low_spec" || raw === "force_full") {
		return raw;
	}
	return "auto";
}

function parseDeviceCategory(raw: unknown): HardwareDeviceCategory {
	if (typeof raw === "string") {
		for (const cat of VALID_CATEGORIES) {
			if (cat === raw) return cat;
		}
	}
	return "radiography_2d";
}

function parseDeviceProtocol(raw: unknown): HardwareProtocolType {
	if (typeof raw === "string") {
		for (const proto of VALID_PROTOCOLS) {
			if (proto === raw) return proto;
		}
	}
	return "hot_folder";
}

function parseDeviceStatus(raw: unknown): HardwareDeviceStatus {
	if (typeof raw === "string") {
		for (const status of VALID_STATUSES) {
			if (status === raw) return status;
		}
	}
	return "untested";
}

function normalizeHardwareDeviceFromServer(raw: unknown): HardwareDeviceConfig | null {
	if (!isPlainRecord(raw)) return null;
	const id = typeof raw.id === "string" && raw.id.trim() ? raw.id : null;
	const presetId = typeof raw.presetId === "string" ? raw.presetId : "custom";
	const name = typeof raw.name === "string" ? raw.name : "Устройство";
	const vendor = typeof raw.vendor === "string" ? raw.vendor : "Универсальный";
	if (!id) return null;

	const supportedExtensions = Array.isArray(raw.supportedExtensions)
		? raw.supportedExtensions.filter((item): item is string => typeof item === "string")
		: [".dcm"];

	return {
		id,
		presetId,
		name,
		vendor,
		category: parseDeviceCategory(raw.category),
		executablePath: typeof raw.executablePath === "string" ? raw.executablePath : "",
		hotFolderPath: typeof raw.hotFolderPath === "string" ? raw.hotFolderPath : "",
		protocol: parseDeviceProtocol(raw.protocol),
		protocolTemplate: typeof raw.protocolTemplate === "string" ? raw.protocolTemplate : "",
		supportedExtensions,
		isActive: raw.isActive !== false,
		autoAttachToVisit: raw.autoAttachToVisit !== false,
		status: parseDeviceStatus(raw.status),
		statusMessage:
			typeof raw.statusMessage === "string"
				? raw.statusMessage
				: "Нажмите для проверки связи",
		lastCheckedAt: typeof raw.lastCheckedAt === "string" ? raw.lastCheckedAt : null,
		latencyMs: typeof raw.latencyMs === "number" ? raw.latencyMs : null,
	};
}

export function buildHardwareDeviceSyncPayload(
	dev: HardwareDeviceConfig,
	workstationId: string | null,
) {
	return {
		workstationId,
		presetId: dev.presetId,
		name: dev.name,
		vendor: dev.vendor,
		category: dev.category,
		executablePath: dev.executablePath,
		hotFolderPath: dev.hotFolderPath,
		protocol: dev.protocol,
		protocolTemplate: dev.protocolTemplate,
		supportedExtensions: [...dev.supportedExtensions],
		isActive: dev.isActive,
		autoAttachToVisit: dev.autoAttachToVisit,
		status: dev.status,
		statusMessage: dev.statusMessage,
		latencyMs: dev.latencyMs,
		lastCheckedAt: dev.lastCheckedAt,
	};
}

function detectWebPlatform(): WorkstationPassportState["platform"] {
	if (typeof navigator !== "undefined") {
		const ua = navigator.userAgent || "";
		if (/Android/i.test(ua)) return "android_apk";
		if (/iPhone|iPad|iPod/i.test(ua)) return "ios_web";
	}
	return "web_desktop";
}

function hasActiveClinicSession(): boolean {
	return Boolean(
		readDenteStaffToken() || readDenteClinicToken() || isDemoRuntimeContext(),
	);
}

export function applyLowSpecOverrideToDom(mode: LowSpecOverrideMode): void {
	if (mode === "auto") {
		setLowSpecOverride(null);
		const fresh = evaluateHardwareProfile({ forceFresh: true });
		applyHardwareProfileToRoot(fresh);
		return;
	}
	const isLowSpec = mode === "force_low_spec";
	setLowSpecOverride(isLowSpec);
	applyLowSpecToRoot(isLowSpec);
}

function readBrowserPassportFallback(): WorkstationPassportState {
	const cached = safeLocalStorageGetJson<unknown>(WORKSTATION_LOCAL_STORAGE_KEY, null);
	if (isPlainRecord(cached) && typeof cached.deviceFingerprint === "string" && cached.deviceFingerprint.trim().length >= 4) {
		return {
			workstationId: typeof cached.workstationId === "string" ? cached.workstationId : null,
			deviceFingerprint: cached.deviceFingerprint.trim(),
			displayName:
				typeof cached.displayName === "string" && cached.displayName.trim()
					? cached.displayName.trim()
					: "Браузерное рабочее место",
			platform: detectWebPlatform(),
			nodeRole: parseNodeRoleStrict(cached.nodeRole),
			lowSpecOverride: parseLowSpecModeStrict(cached.lowSpecOverride),
		};
	}

	const created: WorkstationPassportState = {
		workstationId: null,
		deviceFingerprint: `web-${generateUuidV7()}`,
		displayName: "Браузерное рабочее место",
		platform: detectWebPlatform(),
		nodeRole: "client_workstation",
		lowSpecOverride: "auto",
	};
	safeLocalStorageSetJson(WORKSTATION_LOCAL_STORAGE_KEY, created, true);
	return created;
}

export async function resolveLocalWorkstationPassport(): Promise<WorkstationPassportState> {
	const nativeApi = getDesktopNativeApi();
	if (nativeApi?.getWorkstationIdentity) {
		try {
			const identity = await nativeApi.getWorkstationIdentity();
			const passport: WorkstationPassportState = {
				workstationId: identity.workstationId ?? null,
				deviceFingerprint: identity.deviceFingerprint,
				displayName: identity.displayName || identity.hostname || "Рабочее место",
				platform: identity.platform,
				nodeRole: parseNodeRoleStrict(identity.nodeRole),
				lowSpecOverride: parseLowSpecModeStrict(identity.lowSpecOverride),
			};
			safeLocalStorageSetJson(WORKSTATION_LOCAL_STORAGE_KEY, passport, true);
			return passport;
		} catch (err: unknown) {
			clientLogger.warn(
				"[useHardwareSettings] Failed to read Electron workstation identity; using local fallback",
				err,
				{ module: "useHardwareSettings" },
			);
		}
	}
	return readBrowserPassportFallback();
}

export async function persistWorkstationPassportLocally(
	passport: WorkstationPassportState,
): Promise<void> {
	safeLocalStorageSetJson(WORKSTATION_LOCAL_STORAGE_KEY, passport, true);
	const nativeApi = getDesktopNativeApi();
	if (nativeApi?.saveWorkstationLocalConfig) {
		const saveRes = await nativeApi.saveWorkstationLocalConfig({
			workstationId: passport.workstationId,
			displayName: passport.displayName,
			nodeRole: passport.nodeRole,
			lowSpecOverride: passport.lowSpecOverride,
		});
		if (!saveRes.ok) {
			throw new Error(saveRes.error || "Не удалось сохранить конфигурацию workstation.json");
		}
	}
}

function parseFirewallStatus(raw: unknown): WorkstationFirewallStatus | null {
	if (!isPlainRecord(raw)) return null;
	const isOpen =
		typeof raw.isOpen === "boolean"
			? raw.isOpen
			: typeof raw.privateNetworkAllowed === "boolean"
				? raw.privateNetworkAllowed
				: typeof raw.status === "string"
					? raw.status === "ok" || raw.status === "open" || raw.status === "private_ok"
					: undefined;
	const profile = typeof raw.profile === "string" ? raw.profile : undefined;
	const message = typeof raw.message === "string" ? raw.message : undefined;
	if (isOpen === undefined && !profile && !message) return null;
	return {
		...(isOpen !== undefined ? { isOpen } : {}),
		...(profile !== undefined ? { profile } : {}),
		...(message !== undefined ? { message } : {}),
	};
}

export async function upsertWorkstationHeartbeatOnServer(
	passport: WorkstationPassportState,
	fetchImpl: typeof fetch = fetch,
	options?: { readonly includeProtectedFields?: boolean | undefined },
): Promise<WorkstationPassportState> {
	const includeProtectedFields = options?.includeProtectedFields ?? Boolean(readDenteStaffToken());
	const res = await fetchImpl("/api/settings/v2/workstations/heartbeat", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			deviceFingerprint: passport.deviceFingerprint,
			displayName: passport.displayName,
			platform: passport.platform,
			...(includeProtectedFields
				? {
						nodeRole: passport.nodeRole,
						lowSpecOverride: passport.lowSpecOverride,
					}
				: {}),
		}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(
			res,
			"Не удалось зарегистрировать паспорт рабочего места на сервере",
		);
		throw new Error(message);
	}

	const raw: unknown = await res.json();
	const ws = isPlainRecord(raw) && isPlainRecord(raw.workstation) ? raw.workstation : null;
	if (!ws || typeof ws.id !== "string") {
		throw new Error("Сервер вернул некорректный паспорт рабочего места");
	}

	return {
		...passport,
		workstationId: ws.id,
		displayName:
			typeof ws.displayName === "string" && ws.displayName.trim()
				? ws.displayName.trim()
				: passport.displayName,
		nodeRole: parseNodeRoleStrict(ws.nodeRole),
		lowSpecOverride: parseLowSpecModeStrict(ws.lowSpecOverride),
		lanIp: typeof ws.lanIp === "string" ? ws.lanIp : (passport.lanIp ?? null),
		lanHttpsPort:
			typeof ws.lanHttpsPort === "number" && Number.isFinite(ws.lanHttpsPort)
				? ws.lanHttpsPort
				: (passport.lanHttpsPort ?? 4443),
		localAgentPort:
			typeof ws.localAgentPort === "number" && Number.isFinite(ws.localAgentPort)
				? ws.localAgentPort
				: (passport.localAgentPort ?? 4190),
		secondMonitorDisplayId:
			typeof ws.secondMonitorDisplayId === "string"
				? ws.secondMonitorDisplayId
				: (passport.secondMonitorDisplayId ?? null),
		firewallStatus: parseFirewallStatus(ws.firewallStatusJson) ?? passport.firewallStatus ?? null,
		lastSelfHealAt:
			typeof ws.lastSelfHealAt === "string"
				? ws.lastSelfHealAt
				: (passport.lastSelfHealAt ?? null),
	};
}

function isSelfHealAction(value: unknown): value is SelfHealAction {
	return (
		value === "rebind_usb_com" ||
		value === "restart_print_spooler" ||
		value === "rotate_kkt_shift" ||
		value === "repair_lan_firewall" ||
		value === "restart_dicom_scp"
	);
}

function isSelfHealOutcomeStatus(
	value: unknown,
): value is "repaired" | "healthy" | "manual_required" | "failed" {
	return (
		value === "repaired" ||
		value === "healthy" ||
		value === "manual_required" ||
		value === "failed"
	);
}

export async function triggerWorkstationSelfHeal(
	actions: readonly SelfHealAction[],
	workstationId: string | null,
	fetchImpl: typeof fetch = fetch,
): Promise<TriggerSelfHealResponse> {
	const res = await fetchImpl("/api/hardware/self-heal", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			actions: [...actions],
			...(workstationId ? { workstationId } : {}),
		}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(
			res,
			"Не удалось выполнить самовосстановление рабочего места",
		);
		throw new Error(message);
	}
	const raw: unknown = await res.json();
	if (!isPlainRecord(raw) || !Array.isArray(raw.outcomes)) {
		throw new Error("Некорректный ответ сервера при самовосстановлении оборудования");
	}
	const outcomes: TriggerSelfHealResponse["outcomes"][number][] = [];
	for (const item of raw.outcomes) {
		if (!isPlainRecord(item) || !isSelfHealAction(item.action) || !isSelfHealOutcomeStatus(item.status)) {
			continue;
		}
		outcomes.push({
			action: item.action,
			status: item.status,
			message: typeof item.message === "string" ? item.message : "",
		});
	}
	return {
		workstationId: typeof raw.workstationId === "string" ? raw.workstationId : null,
		executedAt: typeof raw.executedAt === "string" ? raw.executedAt : new Date().toISOString(),
		outcomes,
	};
}

export async function fetchConfiguredHardwareDevices(
	workstationId: string | null,
	fetchImpl: typeof fetch = fetch,
): Promise<HardwareDeviceConfig[]> {
	const params = new URLSearchParams({ scope: "configured" });
	if (workstationId) {
		params.set("workstationId", workstationId);
	}
	const res = await fetchImpl(`/api/hardware/devices?${params.toString()}`, {
		headers: denteClinicalReadHeaders(),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(
			res,
			"Не удалось загрузить список оборудования рабочего места",
		);
		throw new Error(message);
	}
	const raw: unknown = await res.json();
	if (!isPlainRecord(raw) || raw.success !== true || !Array.isArray(raw.devices)) {
		throw new Error("Некорректный формат ответа /api/hardware/devices");
	}
	const normalized: HardwareDeviceConfig[] = [];
	for (const item of raw.devices) {
		const parsed = normalizeHardwareDeviceFromServer(item);
		if (parsed) {
			normalized.push(parsed);
		}
	}
	return normalized;
}

export async function syncWorkstationHardwareDevices(
	nextDevices: readonly HardwareDeviceConfig[],
	workstationId: string | null,
	fetchImpl: typeof fetch = fetch,
): Promise<HardwareDeviceConfig[]> {
	const res = await fetchImpl("/api/hardware/devices/sync", {
		method: "POST",
		headers: {
			...denteClinicalMutationHeaders({
				"Idempotency-Key": generateUuidV7(),
			}),
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			workstationId,
			devices: nextDevices.map((dev) => buildHardwareDeviceSyncPayload(dev, workstationId)),
		}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(
			res,
			"Не удалось сохранить оборудование рабочего места на сервер",
		);
		throw new Error(message);
	}
	const raw: unknown = await res.json();
	if (!isPlainRecord(raw) || raw.success !== true || !Array.isArray(raw.devices)) {
		throw new Error("Сервер вернул некорректный ответ при сохранении оборудования");
	}
	const synced: HardwareDeviceConfig[] = [];
	for (const item of raw.devices) {
		const parsed = normalizeHardwareDeviceFromServer(item);
		if (parsed) {
			synced.push(parsed);
		}
	}
	return synced;
}

function extractHardwareUpdateEventDetail(event: Event): HardwareDeviceConfig[] | null {
	if (!("detail" in event)) return null;
	const detail: unknown = Reflect.get(event, "detail");
	if (!Array.isArray(detail)) return null;
	const parsed: HardwareDeviceConfig[] = [];
	for (const item of detail) {
		const normalized = normalizeHardwareDeviceFromServer(item);
		if (normalized) parsed.push(normalized);
	}
	return parsed.length === detail.length ? parsed : null;
}

export function useHardwareSettings() {
	const activeOrgId = useAppStore(
		(s) =>
			s.activeClinicId ||
			s.dashboard?.clinicSettings?.profile?.organizationId ||
			"",
	);
	const activeOrgIdRef = useRef(activeOrgId);
	activeOrgIdRef.current = activeOrgId;
	const prevOrgIdRef = useRef(activeOrgId);
	const [devices, setDevices] = useState<HardwareDeviceConfig[]>(() => loadHardwareConfigs(activeOrgId));
	const [filterCategory, setFilterCategory] = useState<HardwareDeviceCategory | "all">("all");
	const [testingDeviceIds, setTestingDeviceIds] = useState<Set<string>>(new Set());
	const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
	const [workstation, setWorkstation] = useState<WorkstationPassportState>(() =>
		readBrowserPassportFallback(),
	);
	const [syncStatus, setSyncStatus] = useState<HardwareSyncStatus>("idle");
	const [syncError, setSyncError] = useState<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isSelfHealing, setIsSelfHealing] = useState<boolean>(false);
	const [selfHealResult, setSelfHealResult] = useState<TriggerSelfHealResponse | null>(null);
	const [selfHealError, setSelfHealError] = useState<string | null>(null);

	const workstationRef = useRef<WorkstationPassportState>(workstation);
	workstationRef.current = workstation;
	const pendingDevicesRef = useRef<HardwareDeviceConfig[]>(devices);
	const syncSeqRef = useRef<number>(0);

	useEffect(() => {
		if (prevOrgIdRef.current === activeOrgId) return;
		prevOrgIdRef.current = activeOrgId;
		setDevices(loadHardwareConfigs(activeOrgId));
	}, [activeOrgId]);

	// Synchronize with storage updates from other tabs / windows
	useEffect(() => {
		const handleStorageUpdate = (event: Event) => {
			const detail = extractHardwareUpdateEventDetail(event);
			if (detail) {
				setDevices(detail);
			} else {
				setDevices(loadHardwareConfigs(activeOrgIdRef.current));
			}
		};

		window.addEventListener("dental-crm:hardware-configs-updated", handleStorageUpdate);
		return () => {
			window.removeEventListener("dental-crm:hardware-configs-updated", handleStorageUpdate);
		};
	}, []);

	// Resolve local workstation passport & synchronize scoped devices with PostgreSQL 18 on mount
	useEffect(() => {
		let isMounted = true;
		void (async () => {
			const localPassport = await resolveLocalWorkstationPassport();
			if (!isMounted) return;
			setWorkstation(localPassport);
			workstationRef.current = localPassport;
			if (localPassport.lowSpecOverride !== "auto") {
				applyLowSpecOverrideToDom(localPassport.lowSpecOverride);
			}

			if (!hasActiveClinicSession()) {
				return;
			}

			let activePassport = localPassport;
			if (hasRealClinicAuthSession()) {
				try {
					const serverPassport = await upsertWorkstationHeartbeatOnServer(localPassport);
					if (!isMounted) return;
					activePassport = serverPassport;
					setWorkstation(serverPassport);
					workstationRef.current = serverPassport;
					await persistWorkstationPassportLocally(serverPassport);
					if (serverPassport.lowSpecOverride !== localPassport.lowSpecOverride) {
						applyLowSpecOverrideToDom(serverPassport.lowSpecOverride);
					}
				} catch (heartbeatErr: unknown) {
					if (!isMounted) return;
					const msg =
						heartbeatErr instanceof Error
							? heartbeatErr.message
							: "Не удалось зарегистрировать паспорт рабочего места";
					clientLogger.warn("[useHardwareSettings] Workstation heartbeat failed", heartbeatErr, {
						module: "useHardwareSettings",
					});
					setLoadError(msg);
				}
			}

			try {
				const serverDevices = await fetchConfiguredHardwareDevices(activePassport.workstationId);
				if (!isMounted) return;
				setLoadError(null);
				if (serverDevices.length > 0) {
					setDevices(serverDevices);
					saveHardwareConfigs(serverDevices, activeOrgIdRef.current);
				}
			} catch (loadErr: unknown) {
				if (!isMounted) return;
				const msg =
					loadErr instanceof Error
						? loadErr.message
						: "Не удалось загрузить конфигурацию оборудования с сервера";
				clientLogger.warn("[useHardwareSettings] Scoped hardware fetch failed", loadErr, {
					module: "useHardwareSettings",
					workstationId: activePassport.workstationId,
				});
				setLoadError(msg);
			}
		})();

		return () => {
			isMounted = false;
		};
	}, []);

	const executeServerSync = useCallback(async (nextDevices: HardwareDeviceConfig[]): Promise<boolean> => {
		pendingDevicesRef.current = nextDevices;
		const seq = ++syncSeqRef.current;
		setSyncStatus("syncing");
		setSyncError(null);

		try {
			await syncWorkstationHardwareDevices(
				nextDevices,
				workstationRef.current.workstationId,
			);
			if (seq === syncSeqRef.current) {
				setSyncStatus("synced");
				setSyncError(null);
			}
			return true;
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить конфигурацию оборудования на сервер";
			clientLogger.warn("[useHardwareSettings] Hardware settings sync failed", err, {
				module: "useHardwareSettings",
				workstationId: workstationRef.current.workstationId,
			});
			if (seq === syncSeqRef.current) {
				setSyncStatus("error");
				setSyncError(msg);
				emitClinicEvent("toast:show", {
					type: "error",
					text: msg,
					action: {
						label: "Повторить",
						onAction: () => {
							void executeServerSync(pendingDevicesRef.current);
						},
					},
				});
			}
			return false;
		}
	}, []);

	const syncDevicesToServer = useCallback(
		(nextDevices: HardwareDeviceConfig[]) => {
			void executeServerSync(nextDevices);
		},
		[executeServerSync],
	);

	const retrySync = useCallback(async (): Promise<boolean> => {
		return await executeServerSync(pendingDevicesRef.current);
	}, [executeServerSync]);

	const setLowSpecMode = useCallback(async (mode: LowSpecOverrideMode): Promise<void> => {
		const validatedMode = parseLowSpecModeStrict(mode);
		applyLowSpecOverrideToDom(validatedMode);
		const updatedPassport: WorkstationPassportState = {
			...workstationRef.current,
			lowSpecOverride: validatedMode,
		};
		setWorkstation(updatedPassport);
		workstationRef.current = updatedPassport;

		try {
			await persistWorkstationPassportLocally(updatedPassport);
			const hasStaffSession = Boolean(readDenteStaffToken());
			if (hasRealClinicAuthSession() && hasStaffSession) {
				const synced = await upsertWorkstationHeartbeatOnServer(
					updatedPassport,
					fetch,
					{ includeProtectedFields: true },
				);
				setWorkstation(synced);
				workstationRef.current = synced;
				await persistWorkstationPassportLocally(synced);
				setSyncStatus("synced");
				setSyncError(null);
			} else if (hasRealClinicAuthSession()) {
				setSyncStatus("idle");
				setSyncError(null);
				emitClinicEvent("toast:show", {
					type: "info",
					text: "Сохранено на этом устройстве. Войдите по личному PIN сотрудника, чтобы применить режим для клиники.",
				});
			} else {
				setSyncStatus("synced");
				setSyncError(null);
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить режим производительности рабочего места";
			clientLogger.warn("[useHardwareSettings] Failed to persist low-spec mode", err, {
				module: "useHardwareSettings",
			});
			setSyncStatus("error");
			setSyncError(msg);
			emitClinicEvent("toast:show", {
				type: "error",
				text: msg,
			});
		}
	}, []);

	const setNodeRole = useCallback(async (role: HardwareNodeRole): Promise<void> => {
		const validatedRole = parseNodeRoleStrict(role);
		const updatedPassport: WorkstationPassportState = {
			...workstationRef.current,
			nodeRole: validatedRole,
		};
		setWorkstation(updatedPassport);
		workstationRef.current = updatedPassport;

		try {
			await persistWorkstationPassportLocally(updatedPassport);
			const hasStaffSession = Boolean(readDenteStaffToken());
			if (hasRealClinicAuthSession() && hasStaffSession) {
				const synced = await upsertWorkstationHeartbeatOnServer(
					updatedPassport,
					fetch,
					{ includeProtectedFields: true },
				);
				setWorkstation(synced);
				workstationRef.current = synced;
				await persistWorkstationPassportLocally(synced);
				setSyncStatus("synced");
				setSyncError(null);
			} else if (hasRealClinicAuthSession()) {
				setSyncStatus("idle");
				setSyncError(null);
				emitClinicEvent("toast:show", {
					type: "info",
					text: "Сохранено на этом устройстве. Войдите по личному PIN сотрудника, чтобы применить роль рабочего места для клиники.",
				});
			} else {
				setSyncStatus("synced");
				setSyncError(null);
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить роль рабочего места";
			clientLogger.warn("[useHardwareSettings] Failed to persist workstation node role", err, {
				module: "useHardwareSettings",
			});
			setSyncStatus("error");
			setSyncError(msg);
			emitClinicEvent("toast:show", {
				type: "error",
				text: msg,
			});
		}
	}, []);

	// Add new device from preset
	const addDeviceFromPreset = useCallback(
		(presetId: string): HardwareDeviceConfig => {
			const preset = getHardwarePresetById(presetId) ?? HARDWARE_PRESETS[0];
			if (!preset) {
				throw new Error(`Hardware preset not found: ${presetId}`);
			}
			const newConfig = createDefaultDeviceConfig(preset, devices.length + 1);
			const updated = [newConfig, ...devices];
			setDevices(updated);
			saveHardwareConfigs(updated, activeOrgIdRef.current);
			syncDevicesToServer(updated);
			setActiveDeviceId(newConfig.id);
			return newConfig;
		},
		[devices, syncDevicesToServer],
	);

	// Update existing device
	const updateDevice = useCallback(
		(id: string, patch: Partial<HardwareDeviceConfig>) => {
			setDevices((prev) => {
				let updatedTarget: HardwareDeviceConfig | null = null;
				const updated = prev.map((dev) => {
					if (dev.id !== id) return dev;
					updatedTarget = { ...dev, ...patch };
					return updatedTarget;
				});
				saveHardwareConfigs(updated, activeOrgIdRef.current);
				if (updatedTarget && hasActiveClinicSession()) {
					const payload = buildHardwareDeviceSyncPayload(
						updatedTarget,
						workstationRef.current.workstationId,
					);
					void updateHardwareDeviceApi(id, payload).catch((err: unknown) => {
						if (err instanceof HttpResponseError && err.status === 404) {
							syncDevicesToServer(updated);
							return;
						}
						clientLogger.warn("[useHardwareSettings] Single device update failed, retrying full sync", err, {
							module: "useHardwareSettings",
							deviceId: id,
						});
						syncDevicesToServer(updated);
					});
				} else {
					syncDevicesToServer(updated);
				}
				return updated;
			});
		},
		[syncDevicesToServer],
	);

	// Remove device
	const removeDevice = useCallback(
		(id: string) => {
			setDevices((prev) => {
				const updated = prev.filter((dev) => dev.id !== id);
				saveHardwareConfigs(updated, activeOrgIdRef.current);
				if (hasActiveClinicSession()) {
					void deleteHardwareDeviceApi(id).catch((err: unknown) => {
						if (err instanceof HttpResponseError && err.status === 404) {
							return;
						}
						clientLogger.warn("[useHardwareSettings] Single device delete failed", err, {
							module: "useHardwareSettings",
							deviceId: id,
						});
						syncDevicesToServer(updated);
					});
				} else {
					syncDevicesToServer(updated);
				}
				return updated;
			});
			if (activeDeviceId === id) {
				setActiveDeviceId(null);
			}
		},
		[activeDeviceId, syncDevicesToServer],
	);

	const probeTcpDevice = useCallback(
		async (
			id: string,
			ip: string,
			port?: number,
		): Promise<{ readonly ok: boolean; readonly message: string }> => {
			const trimmedIp = ip.trim();
			if (!trimmedIp) {
				return { ok: false, message: "Укажите IP-адрес или имя хоста устройства." };
			}
			setTestingDeviceIds((prev) => new Set(prev).add(id));
			try {
				const probe = await probeHardwareTcpDeviceApi({
					ip: trimmedIp,
					...(port !== undefined && Number.isFinite(port) && port > 0 ? { port } : {}),
					timeoutMs: 3000,
				});
				const statusMsg = `Сетевое устройство ${probe.ip}:${probe.port} отвечает`;
				updateDevice(id, {
					status: "ready",
					statusMessage: statusMsg,
					lastCheckedAt: new Date().toISOString(),
				});
				emitClinicEvent("toast:show", { type: "success", text: statusMsg });
				return { ok: true, message: statusMsg };
			} catch (err: unknown) {
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: `Устройство ${trimmedIp}${port ? `:${port}` : ""} не отвечает по сети`;
				clientLogger.warn("[useHardwareSettings] TCP probe failed", err, {
					module: "useHardwareSettings",
					deviceId: id,
					ip: trimmedIp,
					port,
				});
				updateDevice(id, {
					status: "not_found",
					statusMessage: msg,
					lastCheckedAt: new Date().toISOString(),
				});
				emitClinicEvent("toast:show", { type: "error", text: msg });
				return { ok: false, message: msg };
			} finally {
				setTestingDeviceIds((prev) => {
					const next = new Set(prev);
					next.delete(id);
					return next;
				});
			}
		},
		[updateDevice],
	);

	// Reset device paths to preset defaults in 1 click
	const resetDeviceToDefaults = useCallback(
		(id: string) => {
			setDevices((prev) => {
				const target = prev.find((dev) => dev.id === id);
				if (!target) return prev;
				const preset = getHardwarePresetById(target.presetId);
				if (!preset) return prev;

				const updated = prev.map((dev) =>
					dev.id === id
						? {
								...dev,
								executablePath: preset.defaultExecutablePath,
								hotFolderPath: preset.defaultHotFolderPath,
								protocol: preset.protocol,
								protocolTemplate: preset.protocolTemplate,
								supportedExtensions: [...preset.supportedExtensions],
								status: "untested" as const,
								statusMessage: "Нажмите для проверки связи",
							}
						: dev,
				);
				saveHardwareConfigs(updated, activeOrgIdRef.current);
				syncDevicesToServer(updated);
				return updated;
			});
		},
		[syncDevicesToServer],
	);

	// Test connection for a single device
	const testDeviceConnection = useCallback(
		async (id: string) => {
			const target = devices.find((d) => d.id === id);
			if (!target) return;

			setTestingDeviceIds((prev) => new Set(prev).add(id));
			updateDevice(id, { status: "testing", statusMessage: "Проверка связи с аппаратом..." });

			try {
				const result = await testHardwareConnection(target);
				updateDevice(id, {
					status: result.status,
					statusMessage: result.statusMessage,
					latencyMs: result.latencyMs,
					lastCheckedAt: new Date().toISOString(),
				});
			} catch (err: unknown) {
				updateDevice(id, {
					status: "not_found",
					statusMessage: `Ошибка связи: ${err instanceof Error ? err.message : String(err)}`,
					lastCheckedAt: new Date().toISOString(),
				});
			} finally {
				setTestingDeviceIds((prev) => {
					const next = new Set(prev);
					next.delete(id);
					return next;
				});
			}
		},
		[devices, updateDevice],
	);

	// Test all configured devices
	const testAllDevices = useCallback(async () => {
		await Promise.all(devices.map((dev) => testDeviceConnection(dev.id)));
	}, [devices, testDeviceConnection]);

	// Send simulated scan
	const triggerTestScan = useCallback(
		(id: string) => {
			const target = devices.find((d) => d.id === id);
			if (!target) return null;
			return dispatchSimulatedScanForDevice(target);
		},
		[devices],
	);

	const runSelfHeal = useCallback(
		async (actions: readonly SelfHealAction[]): Promise<TriggerSelfHealResponse | null> => {
			if (actions.length === 0) return null;
			setIsSelfHealing(true);
			setSelfHealError(null);
			try {
				const result = await triggerWorkstationSelfHeal(
					actions,
					workstationRef.current.workstationId,
				);
				setSelfHealResult(result);
				const updatedPassport: WorkstationPassportState = {
					...workstationRef.current,
					lastSelfHealAt: result.executedAt,
				};
				setWorkstation(updatedPassport);
				workstationRef.current = updatedPassport;
				return result;
			} catch (err: unknown) {
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось выполнить самовосстановление оборудования";
				clientLogger.warn("[useHardwareSettings] Self-heal execution failed", err, {
					module: "useHardwareSettings",
					workstationId: workstationRef.current.workstationId,
				});
				setSelfHealError(msg);
				emitClinicEvent("toast:show", {
					type: "error",
					text: msg,
					action: {
						label: "Повторить",
						onAction: () => {
							void runSelfHeal(actions);
						},
					},
				});
				return null;
			} finally {
				setIsSelfHealing(false);
			}
		},
		[],
	);

	// Filtered devices list
	const filteredDevices = devices.filter((dev) => {
		if (filterCategory === "all") return true;
		return dev.category === filterCategory;
	});

	// Counters
	const stats = {
		total: devices.length,
		ready: devices.filter((d) => d.status === "ready").length,
		notFound: devices.filter((d) => d.status === "not_found").length,
		untested: devices.filter((d) => d.status === "untested" || d.status === "testing").length,
	};

	return {
		devices,
		filteredDevices,
		filterCategory,
		setFilterCategory,
		activeDeviceId,
		setActiveDeviceId,
		testingDeviceIds,
		stats,
		presets: HARDWARE_PRESETS,
		workstation,
		workstationId: workstation.workstationId,
		nodeRole: workstation.nodeRole,
		setNodeRole,
		lowSpecMode: workstation.lowSpecOverride,
		setLowSpecMode,
		syncStatus,
		syncError,
		loadError,
		retrySync,
		isSelfHealing,
		selfHealResult,
		selfHealError,
		runSelfHeal,
		addDeviceFromPreset,
		updateDevice,
		removeDevice,
		resetDeviceToDefaults,
		testDeviceConnection,
		probeTcpDevice,
		testAllDevices,
		triggerTestScan,
	};
}
