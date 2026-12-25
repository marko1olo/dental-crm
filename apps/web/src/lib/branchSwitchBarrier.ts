/**
 * branchSwitchBarrier.ts — Атомарный барьер изоляции контекста при переключении филиала (08X Zone #3).
 *
 * Гарантирует при переключении «Филиал А → Филиал Б»:
 * 1. Защиту от потери несохранённого черновика (isDirty в ЭМК, карте пациента или расписании).
 * 2. Немедленную отмену in-flight React Query запросов (`cancelQueries`) и очистку
 *    филиальных кэшей (`removeQueries` + `invalidateQueries`), чтобы медленный ответ
 *    Филиала А не перетёр экран Филиала Б.
 * 3. Атомарный сброс филиальных Zustand-срезов (фильтры кресел/врачей расписания,
 *    остатки склада, открытые модалки/шторки, кэш дашборда в localStorage).
 * 4. Монотонный счётчик эпохи `getActiveBranchSwitchEpoch()` для защиты от сетевых гонок.
 */

import type { QueryClient } from "@tanstack/react-query";
import { emitClinicEvent } from "./clinicEventBus.js";
import { hasDirtyVisitDraft } from "./chairsideSessionBarrier.js";
import { broadcastBranchSwitched } from "../services/storage/crossTabSync.js";
import { denteQueryClient } from "./queryClient.js";
import { safeLocalStorageRemoveItem } from "./safeLocalStorage.js";
import { DENTE_CACHED_DASHBOARD_KEY } from "../services/offline/storage/constants.js";
import { useAppStore } from "../store/appStore.js";
import { useInventoryStore } from "../store/inventoryStore.js";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore.js";
import { useOfflineStore } from "../store/offlineStore.js";
import { usePatientStore } from "../store/patientStore.js";
import { useScheduleStore } from "../store/scheduleStore.js";
import { useActivePatientWorkspaceStore } from "../store/useActivePatientWorkspaceStore.js";
import { useClinicShellStore } from "../store/useClinicShellStore.js";
import { useClinicalDialogsStore } from "../store/useClinicalDialogsStore.js";
import { useScheduleSurfaceStore } from "../store/useScheduleSurfaceStore.js";
import { useVisitStore } from "../store/visit/visitStoreCore.js";

const BRANCH_SCOPED_CANONICAL_DOMAINS: ReadonlySet<string> = new Set([
	"bootstrap",
	"dashboard",
	"schedule",
	"billing",
	"invoices",
	"inventory",
	"catalog",
	"settings",
	"tasks",
	"analytics",
]);

const BRANCH_SCOPED_LEGACY_ROOTS: ReadonlySet<string> = new Set([
	"appointments",
	"schedule",
	"dashboard",
	"billing",
	"invoices",
	"cashbox",
	"inventory",
	"warehouse",
	"catalog",
	"services",
	"pricelist",
	"settings",
	"clinicSettings",
	"tasks",
	"clinicalTasks",
	"analytics",
]);

let activeBranchSwitchEpoch = 0;
let barrierIsolationInFlight = false;

export function normalizeBranchId(branchId: string | null | undefined): string | null {
	if (typeof branchId !== "string") return null;
	const trimmed = branchId.trim();
	if (!trimmed || trimmed === "all") return null;
	return trimmed;
}

export function getActiveBranchSwitchEpoch(): number {
	return activeBranchSwitchEpoch;
}

export function isBranchSwitchBarrierActive(): boolean {
	return barrierIsolationInFlight;
}

/**
 * Проверяет наличие несохранённых изменений (isDirty) в ЭМК, карте пациента,
 * расписании или профиле клиники перед переключением филиала.
 */
export function hasDirtyBranchContextDraft(): boolean {
	if (hasDirtyVisitDraft()) {
		return true;
	}
	const scheduleState = useScheduleStore.getState();
	if (
		scheduleState.staffScheduleDirtyIds.size > 0 ||
		scheduleState.chairScheduleDirtyIds.size > 0 ||
		scheduleState.appointmentScheduleDirtyIds.size > 0
	) {
		return true;
	}
	const appState = useAppStore.getState();
	if (appState.clinicProfileDirty) {
		return true;
	}
	return false;
}

/**
 * Проверяет наличие неотправленных офлайн-мутаций в очереди текущего филиала.
 */
export function hasPendingBranchOfflineMutations(): boolean {
	const offlineState = useOfflineStore.getState();
	if (offlineState.pendingMutationCount > 0) {
		return true;
	}
	return offlineState.pendingMutations.some(
		(m) => m.status === "pending" || m.status === "syncing" || m.status === "failed",
	);
}

/**
 * Возвращает понятную причину, почему переключение филиала требует подтверждения
 * (несохранённый черновик и/или неотправленные офлайн-изменения).
 */
export function getBranchSwitchPendingReason(): string | null {
	const hasDraft = hasDirtyBranchContextDraft();
	const hasOffline = hasPendingBranchOfflineMutations();
	if (hasDraft && hasOffline) {
		return "Есть несохранённые изменения и неотправленные офлайн-операции. Сохраните их или подтвердите переключение филиала.";
	}
	if (hasDraft) {
		return "Есть несохранённые изменения в карте приёма или расписании. Сохраните их или подтвердите переключение филиала.";
	}
	if (hasOffline) {
		return "В очереди остались неотправленные офлайн-операции текущего филиала. Дождитесь синхронизации или подтвердите переключение.";
	}
	return null;
}

function isBranchScopedQueryKey(queryKey: readonly unknown[]): boolean {
	if (queryKey.length === 0) return false;
	const root = queryKey[0];
	if (root === "clinic") {
		const scope = queryKey[1];
		const domain = queryKey[2];
		if (scope === "static") return false;
		if (typeof domain !== "string") return false;
		if (domain === "network") {
			// Сохраняем сам список филиалов сети, чтобы селектор в шапке не мигал
			return queryKey[3] !== "branches";
		}
		return BRANCH_SCOPED_CANONICAL_DOMAINS.has(domain);
	}
	return typeof root === "string" && BRANCH_SCOPED_LEGACY_ROOTS.has(root);
}

export interface IsolateBranchScopedStateOptions {
	readonly queryClient?: QueryClient | undefined;
	readonly resetDirtyDrafts?: boolean | undefined;
	readonly prevBranchId?: string | null | undefined;
	readonly nextBranchId?: string | null | undefined;
}

export interface IsolateBranchScopedStateResult {
	readonly epoch: number;
	readonly clearedQueryCount: number;
}

/**
 * Атомарно отменяет и очищает филиальные React Query кэши и Zustand-срезы.
 * Вызывается как из switchActiveBranchWithIsolation, так и из domainStoresBridge
 * при внешней смене activeClinicId/activeBranchId.
 */
export function isolateBranchScopedClientState(
	options: IsolateBranchScopedStateOptions = {},
): IsolateBranchScopedStateResult {
	activeBranchSwitchEpoch += 1;
	const epoch = activeBranchSwitchEpoch;
	const queryClient = options.queryClient ?? denteQueryClient;
	const resetDirtyDrafts = options.resetDirtyDrafts === true;

	const matchedBefore = queryClient.getQueryCache().findAll({
		predicate: (query) => isBranchScopedQueryKey(query.queryKey),
	});
	const clearedQueryCount = matchedBefore.length;

	// 1. Отмена активных сетевых запросов Филиала А + немедленная очистка их кэша (anti-race)
	void queryClient.cancelQueries({
		predicate: (query) => isBranchScopedQueryKey(query.queryKey),
	});
	queryClient.removeQueries({
		predicate: (query) => isBranchScopedQueryKey(query.queryKey),
	});

	// 2. Очистка кэшированного снапшота дашборда, чтобы исключить гидратацию прошлого филиала
	safeLocalStorageRemoveItem(DENTE_CACHED_DASHBOARD_KEY);

	// 3. Сброс филиальных фильтров расписания (кресла/врачи Филиала А не валидны в Филиале Б)
	useScheduleStore.setState({
		scheduleChairFilterId: null,
		scheduleDefaultChairId: null,
		scheduleDoctorFilterId: null,
		scheduleAssistantFilterId: null,
		scheduleDefaultDoctorUserId: null,
		scheduleDefaultAssistantUserId: null,
		pendingStageBooking: null,
		appointmentScheduleErrors: {},
		...(resetDirtyDrafts
			? {
					staffScheduleDrafts: {},
					staffScheduleDirtyIds: new Set<string>(),
					chairScheduleDrafts: {},
					chairScheduleDirtyIds: new Set<string>(),
					appointmentScheduleDrafts: {},
					appointmentScheduleDirtyIds: new Set<string>(),
				}
			: {}),
	});
	useScheduleSurfaceStore.getState().resetFilters();

	// 4. Сброс складских остатков прошлого филиала
	useInventoryStore.setState({
		items: [],
		transactions: [],
		error: null,
		isLoading: false,
		lastFetchedOrgId: null,
	});

	// 5. Закрытие модалок и шторок, открытых в контексте прошлого филиала
	useModalOrchestratorStore.getState().closeAll();
	useClinicalDialogsStore.getState().closeAllDialogs();

	// 6. Сброс черновиков при явном подтверждении переключения
	if (resetDirtyDrafts) {
		useVisitStore.getState().resetPatientVisitSession();
		usePatientStore.getState().resetDraft();
		useActivePatientWorkspaceStore.getState().clearForSessionBarrier();
	}

	// 7. Сброс активного редактирования записи и синхронизация филиала в offlineStore
	useAppStore.setState({
		editingAppointmentId: null,
		newAppointmentError: null,
		...(resetDirtyDrafts ? { clinicProfileDirty: false } : {}),
	});
	useOfflineStore.getState().setActiveBranchId(normalizeBranchId(options.nextBranchId));

	// 8. Уведомляем подписчиков кассы и расписания о необходимости обновить данные нового филиала
	emitClinicEvent("cashbox:refresh", {
		branchId: options.nextBranchId ?? "all",
		epoch,
	});
	emitClinicEvent("schedule:refresh", {
		branchId: options.nextBranchId ?? "all",
		epoch,
	});

	return {
		epoch,
		clearedQueryCount,
	};
}

export interface SwitchActiveBranchParams {
	readonly nextBranchId: string | null;
	readonly branchName?: string | undefined;
	readonly force?: boolean | undefined;
	readonly queryClient?: QueryClient | undefined;
	readonly suppressBroadcast?: boolean | undefined;
}

export interface SwitchActiveBranchResult {
	readonly switched: boolean;
	readonly blockedByDirtyDraft: boolean;
	readonly prevBranchId: string | null;
	readonly nextBranchId: string | null;
	readonly epoch: number;
	readonly clearedQueryCount: number;
	readonly warningMessage?: string | undefined;
}

/**
 * Единая точка переключения активного филиала с защитой черновиков (isDirty)
 * и полной изоляцией React Query + Zustand-сторов.
 */
export function switchActiveBranchWithIsolation(
	params: SwitchActiveBranchParams,
): SwitchActiveBranchResult {
	const prevBranchId = normalizeBranchId(
		useClinicShellStore.getState().activeBranchId ?? useAppStore.getState().activeClinicId,
	);
	const nextBranchId = normalizeBranchId(params.nextBranchId);

	if (prevBranchId === nextBranchId) {
		return {
			switched: false,
			blockedByDirtyDraft: false,
			prevBranchId,
			nextBranchId,
			epoch: activeBranchSwitchEpoch,
			clearedQueryCount: 0,
		};
	}

	const pendingReason = !params.force ? getBranchSwitchPendingReason() : null;
	if (pendingReason) {
		return {
			switched: false,
			blockedByDirtyDraft: true,
			prevBranchId,
			nextBranchId,
			epoch: activeBranchSwitchEpoch,
			clearedQueryCount: 0,
			warningMessage: pendingReason,
		};
	}

	barrierIsolationInFlight = true;
	let isolation: IsolateBranchScopedStateResult;
	try {
		isolation = isolateBranchScopedClientState({
			queryClient: params.queryClient,
			resetDirtyDrafts: params.force === true,
			prevBranchId,
			nextBranchId,
		});
		useClinicShellStore.getState().setActiveBranchId(nextBranchId);
		useAppStore.getState().setActiveClinicId(nextBranchId);
	} finally {
		barrierIsolationInFlight = false;
	}

	emitClinicEvent("branch:changed", {
		branchId: nextBranchId ?? "all",
		prevBranchId: prevBranchId ?? "all",
		branchName: params.branchName ?? (nextBranchId ? "Филиал" : "Все филиалы (HQ)"),
		epoch: isolation.epoch,
	});
	if (!params.suppressBroadcast) {
		broadcastBranchSwitched({
			branchId: nextBranchId,
			prevBranchId,
			updatedAt: new Date().toISOString(),
		});
	}

	return {
		switched: true,
		blockedByDirtyDraft: false,
		prevBranchId,
		nextBranchId,
		epoch: isolation.epoch,
		clearedQueryCount: isolation.clearedQueryCount,
	};
}

/**
 * Хук для domainStoresBridge: если филиал сменили напрямую через store
 * (например, из внешнего модуля), всё равно гарантируем полную изоляцию кэша и сторов.
 */
export function handleExternalBranchIdChange(
	prevBranchId: string | null,
	nextBranchId: string | null,
	queryClient?: QueryClient,
): void {
	if (barrierIsolationInFlight) return;
	const normPrev = normalizeBranchId(prevBranchId);
	const normNext = normalizeBranchId(nextBranchId);
	if (normPrev === normNext) return;

	barrierIsolationInFlight = true;
	try {
		isolateBranchScopedClientState({
			queryClient,
			resetDirtyDrafts: false,
			prevBranchId: normPrev,
			nextBranchId: normNext,
		});
	} finally {
		barrierIsolationInFlight = false;
	}
}
