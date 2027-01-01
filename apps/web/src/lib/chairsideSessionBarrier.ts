/**
 * chairsideSessionBarrier.ts — Атомарный барьер изоляции сессии на общем ПК кабинета (FE-01 / P0-1).
 *
 * Гарантирует при смене врача по PIN (ChairsideQuickSwitchModal) и при выходе (logout):
 * 1. Парковку/сброс isDirty черновика ЭМК уходящего врача под изолированным ключом
 *    `draft:<orgId>:<prevStaffId>:<visitId>` ДО смены токена, чтобы новый оператор
 *    никогда не увидел и не подписал чужой черновик своим именем.
 * 2. Полную очистку React Query кэша (`cancelQueries()` + `clear()`) — 0 утечек P&L,
 *    зарплат, DLP и списков предыдущей роли.
 * 3. Сброс приватных Zustand-слайсов (`visit`, `patient`, `settings`, `leads`, `modalOrchestrator`, `app`).
 * 4. Проверку текущего маршрута через `canRoleAccessRoute` и немедленный редирект на
 *    разрешённый экран (`#schedule` или fallback роли) при понижении привилегий.
 */

import type { ClinicMode, StaffRole } from "@dental/shared";
import type { QueryClient } from "@tanstack/react-query";
import { clientLogger } from "../services/logging/clientLogger.js";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../services/offline/storage/constants.js";
import { resetOfflineDbConnection } from "../services/offline/storage/idbDatabase.js";
import { clearInMemoryOfflineStorage } from "../services/offline/storage/idbMemory.js";
import { clearConflictAuditTrailAsync } from "../services/sync/conflictResolver.js";
import { syncEngine } from "../services/sync/syncEngine.js";
import { clearOfflineClinicCaches, cacheActiveStaffUser, getCachedActiveStaffUser } from "../services/offline/storage/idbClinicDashboard.js";
import { purgePatientClinicalCacheFromIdb } from "../services/offline/storage/idbClinicalCache.js";
import { purgeOfflineMutations } from "../services/offline/storage/syncQueue/idbMutationCrud.js";
import { lanMeshReplicationService } from "../services/offline/lanMeshReplicationService.js";
import { globalVoiceOfflineQueue } from "../services/voice/offlineQueue/voiceOfflineQueueCore.js";
import { globalOfflineDictationSpool } from "../services/voice/offlineDictationSpool.js";
import {
	loadOfflineDraft,
	saveOfflineDraft,
} from "../services/offline/storage/idbDraftOps.js";
import { useOfflineStore } from "../store/offlineStore.js";
import { clearClinicScopedLocalStorage } from "./safeLocalStorage.js";
import { clearCbctAttachmentMemoryStore } from "../components/radiology/mpr/exports/cbctAttachmentMemoryStore.js";
import { clearPendingLabShadePreset } from "../components/lab/labStorageKeys.js";
import { useAppStore } from "../store/appStore.js";
import { useLeadsStore } from "../store/leadsStore.js";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore.js";
import { usePatientStore } from "../store/patientStore.js";
import { useSettingsStore } from "../store/settings/index.js";
import { initialStaffPinSlice } from "../store/settings/staffPinSlice.js";
import { initialTelegramSettingsSlice } from "../store/settings/telegramSettingsSlice.js";
import { useActivePatientWorkspaceStore } from "../store/useActivePatientWorkspaceStore.js";
import { useClinicShellStore } from "../store/useClinicShellStore.js";
import { useClinicalDialogsStore } from "../store/useClinicalDialogsStore.js";
import { useRealtimeSyncAndToastStore } from "../store/useRealtimeSyncAndToastStore.js";
import { useScheduleSurfaceStore } from "../store/useScheduleSurfaceStore.js";
import { useVisitStore } from "../store/visit/visitStoreCore.js";
import {
	type AppView,
	type FilteredAppViewsOptions,
	getFallbackAppView,
	getFilteredAppViews,
	resolveSettingsRouteFromHash,
	viewFromHash,
} from "../utils/routeUtils.js";
import { clearCachedAuthTokens, setCachedAuthTokens } from "./apiAuthFetch.js";
import { emitClinicEvent } from "./clinicEventBus.js";
import { purgePwaCachesOnLogout } from "./omniPlatform/pwaServiceWorkerManager.js";
import { clearApiCache } from "./apiCache/index.js";
import { clearCatalogEtagCache } from "./query/index.js";
import { clearClinicalTemplatesCache } from "../services/storage/statutoryCatalogCache.js";
import { clearClinicQueryCache, denteQueryClient } from "./queryClient.js";
import { clearMobileOfflineDrafts } from "../native/mobile/offlineStorageBridge.js";
import { purgeAllCbctOpfsCaches } from "../components/radiology/dicomLoader/StreamingTwoTierVolumeStore.js";
import { navigateClinicHash } from "../router/hashRouteBus.js";

export const CHAIRSIDE_DRAFT_FLUSH_TIMEOUT_MS = 2500;
export const STAFF_SESSION_SWITCHED_DOM_EVENT = "dente:staff-session-switched";

const IT_ADMIN_ALLOWED_ROLES: ReadonlySet<StaffRole> = new Set<StaffRole>([
	"owner",
	"admin",
	"head_doctor",
]);

export interface ChairsideOperatorIdentity {
	readonly id: string;
	readonly fullName: string;
	readonly role: StaffRole;
	readonly email?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly active?: boolean | undefined;
}

export interface ParkedVisitDraftPayload {
	readonly ownerStaffId: string;
	readonly organizationId: string;
	readonly visitId: string;
	readonly patientId: string | null;
	readonly parkedAtIso: string;
	readonly visitNoteForm: ReturnType<typeof useVisitStore.getState>["visitNoteForm"];
	readonly transcript: string;
	readonly sessionTranscript: string;
	readonly visitToothStateByCode: ReturnType<typeof useVisitStore.getState>["visitToothStateByCode"];
	readonly completedServices: ReturnType<typeof useVisitStore.getState>["completedServices"];
	readonly draft: ReturnType<typeof useVisitStore.getState>["draft"];
	readonly patientCoreDirty: boolean;
	readonly patientAdministrativeProfileDirty: boolean;
}

export interface ParkDirtyDraftParams {
	readonly organizationId: string;
	readonly prevStaffId: string;
	readonly visitId?: string | null | undefined;
	readonly flushDraftToServer?: ((payload: ParkedVisitDraftPayload) => Promise<void>) | undefined;
	readonly flushTimeoutMs?: number | undefined;
}

export interface ParkDirtyDraftResult {
	readonly hadDirtyDraft: boolean;
	readonly draftKey: string | null;
	readonly flushedToServer: boolean;
	readonly parkedLocally: boolean;
}

export interface ResetRoleScopedClientStateOptions {
	readonly nextRole: StaffRole;
	readonly clinicMode?: ClinicMode | null | undefined;
	readonly queryClient?: QueryClient | undefined;
	readonly currentHash?: string | undefined;
	readonly navigate?: ((hashTarget: string, targetView: AppView) => void) | undefined;
	readonly resetSelectedPatient?: boolean | undefined;
	readonly purgeOfflineOutbox?: boolean | undefined;
	readonly activeOrganizationId?: string | null | undefined;
}

export interface ResetRoleScopedClientStateResult {
	readonly clearedQueryCache: boolean;
	readonly redirected: boolean;
	readonly resolvedView: AppView;
	readonly resolvedHash: string;
}

export interface SwitchChairsideOperatorParams {
	readonly nextStaffToken?: string | undefined;
	readonly nextUser: ChairsideOperatorIdentity;
	readonly prevUser?: { readonly id: string; readonly role?: StaffRole | undefined } | null | undefined;
	readonly organizationId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly clinicMode?: ClinicMode | null | undefined;
	readonly queryClient?: QueryClient | undefined;
	readonly currentHash?: string | undefined;
	readonly navigate?: ((hashTarget: string, targetView: AppView) => void) | undefined;
	readonly flushDraftToServer?: ((payload: ParkedVisitDraftPayload) => Promise<void>) | undefined;
	readonly flushTimeoutMs?: number | undefined;
}

export interface SwitchChairsideOperatorResult {
	readonly prevUserId: string | null;
	readonly nextUserId: string;
	readonly nextRole: StaffRole;
	readonly draftParkResult: ParkDirtyDraftResult;
	readonly barrierResult: ResetRoleScopedClientStateResult;
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Формирует изолированный ключ черновика с жёсткой привязкой к организации, врачу и визиту.
 */
export function buildChairsideDraftKey(
	organizationId: string,
	staffId: string,
	visitId: string,
): string {
	const cleanOrg = organizationId.trim() || UNSCOPED_OFFLINE_ORG_SCOPE;
	const cleanStaff = staffId.trim() || "unknown_staff";
	const cleanVisit = visitId.trim() || "active_visit";
	return `draft:${cleanOrg}:${cleanStaff}:${cleanVisit}`;
}

/**
 * Проверяет, имеет ли роль право находиться на указанном маршруте/хэше (включая саб-роуты настроек).
 */
export function canRoleAccessRoute(
	role: StaffRole,
	routeOrHash: string,
	options?: FilteredAppViewsOptions,
): boolean {
	const trimmed = routeOrHash.trim();
	if (!trimmed) {
		return true;
	}
	const targetView = viewFromHash(trimmed);
	const allowedViews = getFilteredAppViews(role, options);
	if (!allowedViews.includes(targetView)) {
		return false;
	}

	if (targetView === "settings") {
		const normalizedLower = trimmed.toLowerCase();
		if (
			normalizedLower.includes("it-admin") ||
			normalizedLower.includes("it_admin") ||
			resolveSettingsRouteFromHash(trimmed).section === "it_admin"
		) {
			return IT_ADMIN_ALLOWED_ROLES.has(role);
		}
	}

	return true;
}

/**
 * Определяет, содержит ли текущая сессия врача несохранённый (isDirty) клинический черновик ЭМК.
 */
export function hasDirtyVisitDraft(): boolean {
	if (useActivePatientWorkspaceStore.getState().hasUnsavedClinicalDraft()) {
		return true;
	}
	const visitState = useVisitStore.getState();
	const patientState = usePatientStore.getState();

	if (patientState.patientCoreDirty || patientState.patientAdministrativeProfileDirty) {
		return true;
	}
	if (visitState.draft !== null) {
		return true;
	}
	if (isNonEmptyString(visitState.transcript) || isNonEmptyString(visitState.sessionTranscript)) {
		return true;
	}
	if (Object.keys(visitState.visitToothStateByCode).length > 0) {
		return true;
	}
	if (visitState.completedServices.length > 0) {
		return true;
	}

	const form = visitState.visitNoteForm;
	return Boolean(
		isNonEmptyString(form.complaint) ||
			isNonEmptyString(form.anamnesis) ||
			isNonEmptyString(form.objectiveStatus) ||
			isNonEmptyString(form.diagnosis) ||
			isNonEmptyString(form.treatmentPlan) ||
			isNonEmptyString(form.treatment) ||
			isNonEmptyString(form.recommendations),
	);
}

async function runWithTimeout(task: Promise<void>, timeoutMs: number): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | null = null;
	try {
		const timeoutPromise = new Promise<"timeout">((resolve) => {
			timer = setTimeout(() => resolve("timeout"), Math.max(50, timeoutMs));
			if (
				typeof timer === "object" &&
				timer !== null &&
				"unref" in timer &&
				typeof timer.unref === "function"
			) {
				timer.unref();
			}
		});
		const outcome = await Promise.race([
			task.then(() => "completed" as const),
			timeoutPromise,
		]);
		return outcome === "completed";
	} finally {
		if (timer !== null) {
			clearTimeout(timer);
		}
	}
}

/**
 * Сохраняет грязный черновик ЭМК уходящего врача (под его токеном на сервер и/или локально под его staffId).
 * Выполняется СТРОГО ДО подмены auth-токена!
 */
export async function parkDirtyVisitDraftForStaff(
	params: ParkDirtyDraftParams,
): Promise<ParkDirtyDraftResult> {
	if (!hasDirtyVisitDraft()) {
		return {
			hadDirtyDraft: false,
			draftKey: null,
			flushedToServer: false,
			parkedLocally: false,
		};
	}

	const visitState = useVisitStore.getState();
	const patientState = usePatientStore.getState();
	const appState = useAppStore.getState();

	const resolvedVisitId =
		params.visitId?.trim() ||
		appState.dashboard?.activeVisit?.id ||
		patientState.selectedPatientId ||
		"active_visit";

	const draftKey = buildChairsideDraftKey(
		params.organizationId,
		params.prevStaffId,
		resolvedVisitId,
	);

	const payload: ParkedVisitDraftPayload = {
		ownerStaffId: params.prevStaffId,
		organizationId: params.organizationId,
		visitId: resolvedVisitId,
		patientId: patientState.selectedPatientId,
		parkedAtIso: new Date().toISOString(),
		visitNoteForm: { ...visitState.visitNoteForm },
		transcript: visitState.transcript,
		sessionTranscript: visitState.sessionTranscript,
		visitToothStateByCode: { ...visitState.visitToothStateByCode },
		completedServices: [...visitState.completedServices],
		draft: visitState.draft,
		patientCoreDirty: patientState.patientCoreDirty,
		patientAdministrativeProfileDirty: patientState.patientAdministrativeProfileDirty,
	};

	let flushedToServer = false;
	if (params.flushDraftToServer) {
		try {
			flushedToServer = await runWithTimeout(
				params.flushDraftToServer(payload),
				params.flushTimeoutMs ?? CHAIRSIDE_DRAFT_FLUSH_TIMEOUT_MS,
			);
		} catch (err: unknown) {
			clientLogger.warn(
				"[ChairsideSessionBarrier] Не удалось отправить черновик на сервер до смены врача — паркуем локально",
				{ draftKey, error: err instanceof Error ? err.message : String(err) },
				{ module: "Auth" },
			);
		}
	}

	let parkedLocally = false;
	try {
		await saveOfflineDraft(
			draftKey,
			"RECORD_DIARY_DRAFT",
			resolvedVisitId,
			payload,
			params.organizationId,
			{ immediate: true },
		);
		parkedLocally = true;
	} catch (err: unknown) {
		clientLogger.warn(
			"[ChairsideSessionBarrier] Сбой локальной парковки черновика врача",
			{ draftKey, error: err instanceof Error ? err.message : String(err) },
			{ module: "Auth" },
		);
	}

	return {
		hadDirtyDraft: true,
		draftKey,
		flushedToServer,
		parkedLocally,
	};
}

function isParkedVisitDraftPayload(value: unknown): value is ParkedVisitDraftPayload {
	if (!isPlainObject(value)) return false;
	return (
		typeof value.ownerStaffId === "string" &&
		typeof value.organizationId === "string" &&
		typeof value.visitId === "string" &&
		typeof value.parkedAtIso === "string"
	);
}

/**
 * Загружает припаркованный черновик СТРОГО для его владельца (`ownerStaffId === staffId`).
 * Другой сотрудник никогда не получит доступ к чужому черновику.
 */
export async function loadParkedVisitDraftForStaff(
	organizationId: string,
	staffId: string,
	visitId: string,
): Promise<ParkedVisitDraftPayload | null> {
	const draftKey = buildChairsideDraftKey(organizationId, staffId, visitId);
	const stored = await loadOfflineDraft<unknown>(draftKey);
	if (!stored || !isParkedVisitDraftPayload(stored.data)) {
		return null;
	}
	if (
		stored.data.ownerStaffId !== staffId ||
		stored.data.organizationId !== organizationId
	) {
		return null;
	}
	return stored.data;
}

function resolveCurrentRouteCandidate(explicitHash?: string): string {
	if (explicitHash !== undefined && explicitHash.trim().length > 0) {
		return explicitHash.trim();
	}
	if (typeof window !== "undefined" && window.location?.hash) {
		return window.location.hash;
	}
	const storeView = useAppStore.getState().currentView;
	return `#${storeView}`;
}

function pickSafeLandingView(role: StaffRole, clinicMode?: ClinicMode | null): AppView {
	const allowed = getFilteredAppViews(role, { clinicMode });
	if (allowed.includes("schedule")) {
		return "schedule";
	}
	return getFallbackAppView(role, { clinicMode });
}

/**
 * Атомарно зачищает React Query кэш, приватные Zustand-слайсы и при необходимости
 * перенаправляет нового сотрудника с запрещённого маршрута на разрешённый экран (`#schedule`).
 */
export async function resetRoleScopedClientState(
	options: ResetRoleScopedClientStateOptions,
): Promise<ResetRoleScopedClientStateResult> {
	const queryClient = options.queryClient ?? denteQueryClient;
	const resolvedClinicMode = options.clinicMode ?? useSettingsStore.getState().clinicMode;

	// 1. Отмена активных запросов и полная очистка кэша предыдущей роли (P&L, зарплаты, DLP)
	await queryClient.cancelQueries();
	queryClient.clear();
	clearApiCache();
	clearCatalogEtagCache();
	void clearClinicalTemplatesCache();
	clearClinicScopedLocalStorage(undefined, {
		purgeOfflineOutbox: options.purgeOfflineOutbox,
		activeOrganizationId: options.activeOrganizationId,
	});
	clearCbctAttachmentMemoryStore();
	clearPendingLabShadePreset();

	// 2. Сброс всех приватных Zustand-слайсов и активного черновика ЭМК
	useVisitStore.getState().resetPatientVisitSession();
	usePatientStore.getState().resetDraft();
	const canReadPatients = canRoleAccessRoute(options.nextRole, "#patients", {
		clinicMode: resolvedClinicMode,
	});
	if (options.resetSelectedPatient !== false || !canReadPatients) {
		usePatientStore.getState().resetPatientSession();
	}

	useSettingsStore.setState({
		...initialStaffPinSlice,
		...initialTelegramSettingsSlice,
	});

	useLeadsStore.setState({
		leads: [],
		isLoading: false,
		error: null,
	});

	useModalOrchestratorStore.getState().closeAll();
	useClinicalDialogsStore.getState().closeAllDialogs();
	useActivePatientWorkspaceStore.getState().clearForSessionBarrier();
	useScheduleSurfaceStore.getState().resetFilters();
	useRealtimeSyncAndToastStore.getState().resetSyncAndToasts();

	useAppStore.getState().clearStudioBackStack();
	useAppStore.setState({
		dashboard: null,
		activeTooth: null,
		query: "",
		editingAppointmentId: null,
		newAppointmentError: null,
		isOmnibarOpen: false,
		selectedWorkspaceRole: options.nextRole,
	});
	useClinicShellStore.getState().resetForSessionSwitch(options.nextRole);

	// 3. Проверка текущего маршрута и автоматический редирект на #schedule при смене роли
	const currentRoute = resolveCurrentRouteCandidate(options.currentHash);
	const currentView = viewFromHash(currentRoute);
	const allowedOnCurrentRoute = canRoleAccessRoute(options.nextRole, currentRoute, {
		clinicMode: resolvedClinicMode,
	});

	if (!allowedOnCurrentRoute) {
		const targetView = pickSafeLandingView(options.nextRole, resolvedClinicMode);
		const targetHash = `#${targetView}`;
		useAppStore.getState().setCurrentView(targetView);
		useClinicShellStore.getState().setCurrentView(targetView);

		if (options.navigate) {
			options.navigate(targetHash, targetView);
		} else {
			navigateClinicHash({ view: targetView });
		}

		return {
			clearedQueryCache: true,
			redirected: true,
			resolvedView: targetView,
			resolvedHash: targetHash,
		};
	}

	return {
		clearedQueryCache: true,
		redirected: false,
		resolvedView: currentView,
		resolvedHash: currentRoute.startsWith("#") ? currentRoute : `#${currentView}`,
	};
}

function extractPrevUserIdFromCache(): string | null {
	const cached = getCachedActiveStaffUser();
	if (isPlainObject(cached) && typeof cached.id === "string" && cached.id.trim().length > 0) {
		return cached.id.trim();
	}
	return null;
}

function resolveOrganizationIdForBarrier(explicitOrgId?: string | null): string {
	if (explicitOrgId && explicitOrgId.trim().length > 0) {
		return explicitOrgId.trim();
	}
	const appState = useAppStore.getState();
	const fromDashboard = appState.dashboard?.clinicSettings?.profile?.organizationId;
	if (typeof fromDashboard === "string" && fromDashboard.trim().length > 0) {
		return fromDashboard.trim();
	}
	if (typeof appState.activeClinicId === "string" && appState.activeClinicId.trim().length > 0) {
		return appState.activeClinicId.trim();
	}
	return UNSCOPED_OFFLINE_ORG_SCOPE;
}

/**
 * Единый атомарный пайплайн переключения оператора у кресла (`ChairsideQuickSwitchModal`).
 */
export async function switchChairsideOperator(
	params: SwitchChairsideOperatorParams,
): Promise<SwitchChairsideOperatorResult> {
	const prevUserId = params.prevUser?.id ?? extractPrevUserIdFromCache();
	const organizationId = resolveOrganizationIdForBarrier(params.organizationId);

	// 1. ДО подмены токена: паркуем/сохраняем грязный черновик под prevUserId
	const draftParkResult = prevUserId
		? await parkDirtyVisitDraftForStaff({
				organizationId,
				prevStaffId: prevUserId,
				visitId: params.visitId,
				flushDraftToServer: params.flushDraftToServer,
				flushTimeoutMs: params.flushTimeoutMs,
			})
		: {
				hadDirtyDraft: false,
				draftKey: null,
				flushedToServer: false,
				parkedLocally: false,
			};

	// 2. Смена токена и кэша активного сотрудника
	if (params.nextStaffToken) {
		setCachedAuthTokens({ staffToken: params.nextStaffToken });
	}
	cacheActiveStaffUser(params.nextUser);

	// 2b. Очистка OPFS-кэша КЛКТ, чужих офлайн-мутаций и голосовой очереди при смене врача/организации (152-ФЗ)
	await purgeAllCbctOpfsCaches();
	const keepOrgId = organizationId === UNSCOPED_OFFLINE_ORG_SCOPE ? null : organizationId;
	lanMeshReplicationService.resetForOrganizationChange(keepOrgId);
	globalVoiceOfflineQueue.setActiveOrganizationId(keepOrgId);
	await purgeOfflineMutations({
		keepOrganizationId: keepOrgId,
	});
	await globalVoiceOfflineQueue.purgeForeignOrganizations(keepOrgId);
	await globalOfflineDictationSpool.shredAll();
	useOfflineStore.setState({
		pendingMutations: [],
		pendingMutationCount: 0,
		activeOrganizationId: keepOrgId,
	});

	// 3. Барьер изоляции памяти, кэша, сторов и маршрута
	const barrierResult = await resetRoleScopedClientState({
		nextRole: params.nextUser.role,
		clinicMode: params.clinicMode,
		queryClient: params.queryClient,
		currentHash: params.currentHash,
		navigate: params.navigate,
		activeOrganizationId: organizationId === UNSCOPED_OFFLINE_ORG_SCOPE ? null : organizationId,
	});

	// 4. Уведомление подписчиков о смене сессии оператора
	emitClinicEvent("staff:switched", params.nextUser);
	if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
		window.dispatchEvent(
			new CustomEvent(STAFF_SESSION_SWITCHED_DOM_EVENT, {
				detail: {
					prevUserId,
					nextUserId: params.nextUser.id,
					nextRole: params.nextUser.role,
				},
			}),
		);
	}

	return {
		prevUserId,
		nextUserId: params.nextUser.id,
		nextRole: params.nextUser.role,
		draftParkResult,
		barrierResult,
	};
}

/**
 * Безопасный барьер при полном выходе сотрудника/клиники (logout flow).
 */
export async function executeStaffLogoutBarrier(options?: {
	readonly organizationId?: string | null | undefined;
	readonly prevStaffId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly queryClient?: QueryClient | undefined;
	readonly preserveClinicToken?: boolean | undefined;
	readonly skipRouteRedirect?: boolean | undefined;
}): Promise<void> {
	const prevStaffId = options?.prevStaffId ?? extractPrevUserIdFromCache();
	const organizationId = resolveOrganizationIdForBarrier(options?.organizationId);

	if (prevStaffId) {
		await parkDirtyVisitDraftForStaff({
			organizationId,
			prevStaffId,
			visitId: options?.visitId,
		});
	}

	if (options?.preserveClinicToken) {
		setCachedAuthTokens({ staffToken: null });
	} else {
		clearCachedAuthTokens();
		clearOfflineClinicCaches();
	}
	syncEngine.resetCursors(organizationId);
	if (options?.preserveClinicToken) {
		const keepOrgId = organizationId === UNSCOPED_OFFLINE_ORG_SCOPE ? null : organizationId;
		lanMeshReplicationService.resetForOrganizationChange(keepOrgId);
		globalVoiceOfflineQueue.setActiveOrganizationId(keepOrgId);
		await purgeOfflineMutations({ keepOrganizationId: keepOrgId });
		await globalVoiceOfflineQueue.purgeForeignOrganizations(keepOrgId);
		await globalOfflineDictationSpool.shredAll();
	} else {
		clearInMemoryOfflineStorage();
		lanMeshReplicationService.resetForOrganizationChange(null);
		globalVoiceOfflineQueue.setActiveOrganizationId(null);
		await purgeOfflineMutations();
		await globalVoiceOfflineQueue.clearAll();
		await globalOfflineDictationSpool.shredAll();
		useOfflineStore.setState({
			pendingMutations: [],
			pendingMutationCount: 0,
			activeOrganizationId: null,
		});
		await clearConflictAuditTrailAsync();
		try {
			await purgePatientClinicalCacheFromIdb();
		} catch (err: unknown) {
			clientLogger.warn(
				"[ChairsideSessionBarrier] Failed to purge PHI cache from IDB on logout:",
				err,
				{ module: "Auth" },
			);
		}
	}
	await clearClinicQueryCache(undefined, options?.queryClient ?? denteQueryClient);
	if (!options?.preserveClinicToken) {
		resetOfflineDbConnection();
		await purgePwaCachesOnLogout();
		await clearMobileOfflineDrafts();
	}
	await purgeAllCbctOpfsCaches();
	await resetRoleScopedClientState({
		nextRole: "assistant",
		queryClient: options?.queryClient,
		resetSelectedPatient: true,
		purgeOfflineOutbox: !options?.preserveClinicToken,
		activeOrganizationId: options?.preserveClinicToken
			? (organizationId === UNSCOPED_OFFLINE_ORG_SCOPE ? null : organizationId)
			: null,
		...(options?.skipRouteRedirect ? { navigate: () => {} } : {}),
	});
}
