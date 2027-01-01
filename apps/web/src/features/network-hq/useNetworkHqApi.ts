/**
 * useNetworkHqApi.ts — Типизированные React Query хуки и мутации для мультифилиальной сети HQ.
 * Использует useClinicQuery / useClinicMutation, UUIDv7 Idempotency-Key и гранулярную инвалидацию без loadDashboard().
 */

import { useMemo } from "react";
import { showToast } from "../../components/GlobalToast.js";
import { switchActiveBranchWithIsolation } from "../../lib/branchSwitchBarrier.js";
import { resolveEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone.js";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../../lib/orgScope.js";
import { useAppStore } from "../../store/appStore.js";
import { useClinicCapabilities } from "../../hooks/useClinicCapabilities.js";
import { hasAuthenticatedSession } from "../../lib/denteRequestHeaders.js";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../lib/query/clinicQueryKeys.js";
import { useClinicQuery } from "../../lib/query/useClinicQuery.js";
import { useClinicMutation } from "../../lib/query/useClinicMutation.js";
import { denteQueryClient } from "../../lib/queryClient.js";
import {
	advanceTransferResponseSchema,
	crossOrgEmrConsentItemSchema,
	crossOrgEmrConsentsResponseSchema,
	franchiseLinkItemSchema,
	franchiseLinksResponseSchema,
	networkAvailableSlotsResponseSchema,
	networkBranchesResponseSchema,
	networkClearingListResponseSchema,
	networkConsolidatedPnlResponseSchema,
	networkPricelistOverridesResponseSchema,
	networkStockTransferListResponseSchema,
	networkStockTransferSchema,
	upsertBranchPriceOverridesResponseSchema,
	warrantyRemakeClearingResponseSchema,
	type NetworkBranchItem,
} from "./networkHqSchemas.js";

export const NETWORK_EXECUTIVE_ROLE_SET = new Set<string>([
	"owner",
	"manager",
	"director",
	"chief_doctor",
	"head_doctor",
	"accountant",
]);

function buildSearchParams(
	entries: ReadonlyArray<readonly [string, string | number | boolean | null | undefined]>,
): string {
	const search = new URLSearchParams();
	for (const [key, value] of entries) {
		if (value !== undefined && value !== null && String(value).trim() !== "") {
			search.set(key, String(value));
		}
	}
	const qs = search.toString();
	return qs ? `?${qs}` : "";
}

export function useNetworkBranchesQuery(enabled = true) {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.branches(orgId),
		endpoint: "/api/branches",
		responseSchema: networkBranchesResponseSchema,
		enabled: enabled && hasAuthenticatedSession(),
		staleTime: 60_000,
		errorTitle: "Не удалось загрузить список филиалов",
	});
}

export interface ActiveBranchContextResult {
	readonly orgId: string;
	readonly branches: readonly NetworkBranchItem[];
	readonly activeClinicId: string | null;
	readonly activeBranch: NetworkBranchItem | null;
	readonly effectiveTimezone: string | null;
	readonly isSoloDoctor: boolean;
	readonly isMultiBranch: boolean;
	readonly isSingleOrSolo: boolean;
	readonly canViewExecutiveHq: boolean;
	readonly isBranchesLoading: boolean;
	readonly branchesError: Error | null;
	readonly selectActiveClinic: (
		clinicId: string | null,
		options?: { readonly preserveLocationStudio?: boolean | undefined },
	) => void;
}

export function resolveActiveBranchTimeZone(params: {
	readonly explicitTimezone?: string | null | undefined;
	readonly activeBranchTimezone?: string | null | undefined;
	readonly dashboardProfileTimezone?: string | null | undefined;
	readonly draftProfileTimezone?: string | null | undefined;
}): string | null {
	return resolveEffectiveClinicTimezone(params);
}

export function useActiveBranchContext(): ActiveBranchContextResult {
	const profileMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const dashboardProfileTimezone = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);
	const draftProfileTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? null,
	);
	const selectedRole = useAppStore((s) => s.selectedWorkspaceRole);
	const activeClinicId = useAppStore((s) => s.activeClinicId);
	const { isSoloDoctor } = useClinicCapabilities(profileMode);

	const orgId = resolveActiveClinicQueryOrgId();
	const branchesQuery = useNetworkBranchesQuery(!isSoloDoctor);

	const branches: readonly NetworkBranchItem[] = useMemo(() => {
		if (isSoloDoctor) return [];
		return branchesQuery.data ?? [];
	}, [branchesQuery.data, isSoloDoctor]);

	const isMultiBranch = !isSoloDoctor && branches.length > 1;
	const isSingleOrSolo = !isMultiBranch;
	const canViewExecutiveHq = NETWORK_EXECUTIVE_ROLE_SET.has(selectedRole);

	const activeBranch = useMemo(() => {
		if (!activeClinicId || activeClinicId === "all") return null;
		return branches.find((b) => b.id === activeClinicId) ?? null;
	}, [activeClinicId, branches]);

	const effectiveTimezone = resolveActiveBranchTimeZone({
		activeBranchTimezone: activeBranch?.timezone,
		dashboardProfileTimezone,
		draftProfileTimezone,
	});

	const selectActiveClinic = (
		nextClinicId: string | null,
		options?: { readonly preserveLocationStudio?: boolean | undefined },
	) => {
		const normalized =
			nextClinicId && nextClinicId !== "all" ? nextClinicId : null;
		const targetBranch = normalized
			? branches.find((b) => b.id === normalized)
			: undefined;
		const branchName = targetBranch?.name ?? "Все филиалы (HQ)";
		const dashboardOrgId =
			useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId ?? null;
		const fallbackOrgId =
			dashboardOrgId && dashboardOrgId.trim() !== ""
				? dashboardOrgId.trim()
				: orgId && orgId !== UNSCOPED_OFFLINE_ORG_SCOPE
					? orgId
					: null;
		const result = switchActiveBranchWithIsolation({
			nextBranchId: normalized,
			branchName,
			queryClient: denteQueryClient,
			prevOrganizationId: activeBranch?.organizationId ?? fallbackOrgId,
			nextOrganizationId: targetBranch?.organizationId ?? fallbackOrgId,
			preserveLocationStudio: options?.preserveLocationStudio,
		});
		if (result.blockedByDirtyDraft && result.warningMessage) {
			showToast(result.warningMessage, "warning", 5000);
		}
	};

	return {
		orgId,
		branches,
		activeClinicId,
		activeBranch,
		effectiveTimezone,
		isSoloDoctor,
		isMultiBranch,
		isSingleOrSolo,
		canViewExecutiveHq,
		isBranchesLoading: branchesQuery.isLoading,
		branchesError: branchesQuery.error,
		selectActiveClinic,
	};
}

export function useNetworkConsolidatedPnlQuery(params: {
	readonly from?: string | undefined;
	readonly to?: string | undefined;
	readonly clinicId?: string | null | undefined;
	readonly enabled?: boolean | undefined;
}) {
	const orgId = resolveActiveClinicQueryOrgId();
	const queryString = buildSearchParams([
		["from", params.from],
		["to", params.to],
		["clinicIds", params.clinicId && params.clinicId !== "all" ? params.clinicId : undefined],
	]);
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.pnlConsolidated(orgId, {
			clinicId: params.clinicId ?? null,
			from: params.from,
			to: params.to,
		}),
		endpoint: `/api/network/branches/pnl-consolidated${queryString}`,
		responseSchema: networkConsolidatedPnlResponseSchema,
		enabled: params.enabled ?? true,
		staleTime: 30_000,
		errorTitle: "Не удалось загрузить сводный финансовый отчёт сети",
	});
}

export function useNetworkPricelistOverridesQuery(
	clinicId: string | null,
	enabled = true,
) {
	const orgId = resolveActiveClinicQueryOrgId();
	const resolvedClinicId = clinicId ?? "";
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.pricelistOverrides(orgId, resolvedClinicId),
		endpoint: `/api/network/pricelist/overrides/${encodeURIComponent(resolvedClinicId)}?limit=500`,
		responseSchema: networkPricelistOverridesResponseSchema,
		enabled: Boolean(enabled && resolvedClinicId),
		staleTime: 20_000,
		errorTitle: "Не удалось загрузить цены филиала",
	});
}

export interface UpsertBranchOverridesInput {
	readonly clinicId: string;
	readonly items: ReadonlyArray<{
		readonly serviceId: string;
		readonly priceKopecks: number | null;
		readonly salaryPriceKopecks?: number | null | undefined;
		readonly isActive?: boolean | undefined;
	}>;
}

export function useUpsertBranchPriceOverridesMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: UpsertBranchOverridesInput) =>
			`/api/network/pricelist/overrides/${encodeURIComponent(input.clinicId)}`,
		method: "PUT",
		responseSchema: upsertBranchPriceOverridesResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: (input) => ({ items: input.items }),
		invalidates: (_output, input) => [
			clinicQueryKeys.network.pricelistOverrides(orgId, input.clinicId),
			clinicQueryKeys.catalogs.services(orgId),
		],
		errorTitle: "Не удалось сохранить цены филиала",
	});
}

export function useNetworkClearingEntriesQuery(params: {
	readonly clinicId?: string | null | undefined;
	readonly patientId?: string | undefined;
	readonly enabled?: boolean | undefined;
}) {
	const orgId = resolveActiveClinicQueryOrgId();
	const queryString = buildSearchParams([
		["clinicId", params.clinicId && params.clinicId !== "all" ? params.clinicId : undefined],
		["patientId", params.patientId],
		["limit", 100],
	]);
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.clearing(orgId, {
			clinicId: params.clinicId ?? null,
			patientId: params.patientId,
		}),
		endpoint: `/api/network/clearing/entries${queryString}`,
		responseSchema: networkClearingListResponseSchema,
		enabled: params.enabled ?? true,
		staleTime: 15_000,
		errorTitle: "Не удалось загрузить журнал межфилиального клиринга",
	});
}

export interface AdvanceTransferInput {
	readonly fromClinicId: string;
	readonly toClinicId: string;
	readonly patientId: string;
	readonly amountKopecks: number;
	readonly notes?: string | undefined;
}

export function useAdvanceTransferMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation<
		AdvanceTransferInput,
		typeof advanceTransferResponseSchema._output
	>({
		endpoint: "/api/network/clearing/advance-transfer",
		method: "POST",
		responseSchema: advanceTransferResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		invalidates: (_out, input) => [
			clinicQueryKeys.network.clearing(orgId, {}),
			clinicQueryKeys.network.pnlConsolidated(orgId, {}),
			clinicQueryKeys.billing.patientLedger(orgId, input.patientId),
		],
		errorTitle: "Не удалось выполнить перенос аванса между филиалами",
	});
}

export interface WarrantyRemakeClearingInput {
	readonly fromClinicId: string;
	readonly toClinicId: string;
	readonly patientId?: string | null | undefined;
	readonly labRevisionId: string;
	readonly responsibleDoctorUserId?: string | null | undefined;
	readonly amountKopecks: number;
	readonly notes?: string | null | undefined;
}

export function useWarrantyRemakeClearingMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation<
		WarrantyRemakeClearingInput,
		typeof warrantyRemakeClearingResponseSchema._output
	>({
		endpoint: "/api/network/clearing/warranty-remake-recharge",
		method: "POST",
		responseSchema: warrantyRemakeClearingResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		invalidates: () => [
			clinicQueryKeys.network.clearing(orgId, {}),
			clinicQueryKeys.network.pnlConsolidated(orgId, {}),
		],
		errorTitle: "Не удалось провести компенсацию гарантийной переделки",
	});
}

export function useNetworkStockTransfersQuery(params: {
	readonly clinicId?: string | null | undefined;
	readonly status?: string | undefined;
	readonly enabled?: boolean | undefined;
}) {
	const orgId = resolveActiveClinicQueryOrgId();
	const queryString = buildSearchParams([
		["clinicId", params.clinicId && params.clinicId !== "all" ? params.clinicId : undefined],
		["status", params.status && params.status !== "all" ? params.status : undefined],
		["limit", 50],
	]);
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.stockTransfers(orgId, {
			clinicId: params.clinicId ?? null,
			status: params.status,
		}),
		endpoint: `/api/network/stock-transfers${queryString}`,
		responseSchema: networkStockTransferListResponseSchema,
		enabled: params.enabled ?? true,
		staleTime: 15_000,
		errorTitle: "Не удалось загрузить межфилиальные перемещения",
	});
}

export function useNetworkStockTransferDetailQuery(
	transferId: string | null,
	enabled = true,
) {
	const orgId = resolveActiveClinicQueryOrgId();
	const resolvedId = transferId ?? "";
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.stockTransferDetail(orgId, resolvedId),
		endpoint: `/api/network/stock-transfers/${encodeURIComponent(resolvedId)}`,
		responseSchema: networkStockTransferSchema,
		enabled: Boolean(enabled && resolvedId),
		staleTime: 10_000,
		errorTitle: "Не удалось загрузить карточку перемещения",
	});
}

export interface CreateStockTransferInput {
	readonly fromClinicId: string;
	readonly toClinicId: string;
	readonly items: ReadonlyArray<{
		readonly inventoryItemId: string;
		readonly qtyDispatched: number;
	}>;
	readonly notes?: string | undefined;
}

export function useCreateStockTransferMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: "/api/network/stock-transfers",
		method: "POST",
		responseSchema: networkStockTransferSchema,
		offlinePolicy: "online_only_with_retry_toast",
		invalidates: () => [clinicQueryKeys.network.all(orgId)],
		errorTitle: "Не удалось создать накладную перемещения",
	});
}

export function useDispatchStockTransferMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: { readonly id: string; readonly notes?: string | undefined }) =>
			`/api/network/stock-transfers/${encodeURIComponent(input.id)}/dispatch`,
		method: "POST",
		responseSchema: networkStockTransferSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: (input) => (input.notes ? { notes: input.notes } : {}),
		invalidates: () => [clinicQueryKeys.network.all(orgId)],
		errorTitle: "Не удалось отгрузить партию со склада",
	});
}

export interface ReceiveStockTransferInput {
	readonly id: string;
	readonly items: ReadonlyArray<{
		readonly itemId: string;
		readonly qtyReceived: number;
		readonly discrepancyReason?: string | undefined;
	}>;
	readonly createClearingCharge?: boolean | undefined;
	readonly notes?: string | undefined;
}

export function useReceiveStockTransferMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: ReceiveStockTransferInput) =>
			`/api/network/stock-transfers/${encodeURIComponent(input.id)}/receive`,
		method: "POST",
		responseSchema: networkStockTransferSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: (input) => ({
			items: input.items,
			...(input.createClearingCharge !== undefined
				? { createClearingCharge: input.createClearingCharge }
				: {}),
			...(input.notes ? { notes: input.notes } : {}),
		}),
		invalidates: () => [clinicQueryKeys.network.all(orgId)],
		errorTitle: "Не удалось подтвердить приёмку партии",
	});
}

export function useNetworkAvailableSlotsQuery(params: {
	readonly specialty?: string | undefined;
	readonly clinicIds?: readonly string[] | undefined;
	readonly from: string;
	readonly to: string;
	readonly durationMinutes?: number | undefined;
	readonly enabled?: boolean | undefined;
}) {
	const orgId = resolveActiveClinicQueryOrgId();
	const clinicIdsCsv =
		params.clinicIds && params.clinicIds.length > 0
			? params.clinicIds.join(",")
			: undefined;
	const queryString = buildSearchParams([
		["specialty", params.specialty],
		["clinicIds", clinicIdsCsv],
		["from", params.from],
		["to", params.to],
		["durationMinutes", params.durationMinutes ?? 30],
		["limit", 40],
	]);
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.availableSlots(orgId, {
			specialty: params.specialty,
			clinicIds: clinicIdsCsv,
			from: params.from,
			to: params.to,
		}),
		endpoint: `/api/network/schedule/available-slots${queryString}`,
		responseSchema: networkAvailableSlotsResponseSchema,
		enabled: Boolean(params.enabled && params.from && params.to),
		staleTime: 10_000,
		errorTitle: "Не удалось подобрать свободные окна по сети",
	});
}

export function useFranchiseLinksQuery(enabled = true) {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.franchiseLinks(orgId),
		endpoint: "/api/network/franchise/links",
		responseSchema: franchiseLinksResponseSchema,
		enabled,
		staleTime: 60_000,
		errorTitle: "Не удалось загрузить связи франшизной сети",
	});
}

export interface UpsertFranchiseLinkInput {
	readonly franchiseeOrganizationId: string;
	readonly royaltyRateBps: number;
	readonly allowCrossOrgEmrWithConsent: boolean;
	readonly status: "active" | "suspended" | "terminated";
}

export function useUpsertFranchiseLinkMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation<
		UpsertFranchiseLinkInput,
		typeof franchiseLinkItemSchema._output
	>({
		endpoint: "/api/network/franchise/links",
		method: "PUT",
		responseSchema: franchiseLinkItemSchema,
		offlinePolicy: "online_only_with_retry_toast",
		invalidates: () => [clinicQueryKeys.network.franchiseLinks(orgId)],
		errorTitle: "Не удалось обновить параметры франшизы",
	});
}

export function useCrossOrgEmrConsentsQuery(
	patientId?: string,
	enabled = true,
) {
	const orgId = resolveActiveClinicQueryOrgId();
	const queryString = buildSearchParams([["patientId", patientId]]);
	return useClinicQuery({
		queryKey: clinicQueryKeys.network.emrConsents(orgId, patientId),
		endpoint: `/api/network/franchise/emr-consents${queryString}`,
		responseSchema: crossOrgEmrConsentsResponseSchema,
		enabled,
		staleTime: 20_000,
		errorTitle: "Не удалось загрузить согласия на обмен медкартой",
	});
}

export interface CreateCrossOrgEmrConsentInput {
	readonly targetOrganizationId: string;
	readonly patientId: string;
	readonly scope?: string | undefined;
	readonly expiresAt?: string | undefined;
}

export function useCreateCrossOrgEmrConsentMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation<
		CreateCrossOrgEmrConsentInput,
		typeof crossOrgEmrConsentItemSchema._output
	>({
		endpoint: "/api/network/franchise/emr-consents",
		method: "POST",
		responseSchema: crossOrgEmrConsentItemSchema,
		offlinePolicy: "online_only_with_retry_toast",
		invalidates: (_out, input) => [
			clinicQueryKeys.network.emrConsents(orgId, input.patientId),
			clinicQueryKeys.network.emrConsents(orgId, undefined),
		],
		errorTitle: "Не удалось оформить согласие на обмен медкартой",
	});
}

export function useRevokeCrossOrgEmrConsentMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: { readonly id: string; readonly patientId?: string | undefined }) =>
			`/api/network/franchise/emr-consents/${encodeURIComponent(input.id)}/revoke`,
		method: "POST",
		responseSchema: crossOrgEmrConsentItemSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: () => ({}),
		invalidates: (_out, input) => [
			clinicQueryKeys.network.emrConsents(orgId, input.patientId),
			clinicQueryKeys.network.emrConsents(orgId, undefined),
		],
		errorTitle: "Не удалось отозвать согласие",
	});
}
