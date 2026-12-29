/**
 * useEffectiveMaterialStack.ts — Единый лёгкий React-хук и чистые селекторы
 * рабочего стека материалов клиники (`clinical.materials.clinic_material_stack`).
 *
 * Архитектура:
 * - Переиспользует `fetchResolvedSettingsMapApi` из `settingsApi.ts` и
 *   `resolveEffectiveMaterialStack` из `@dental/shared/settings` (0 дублей fetch, 0 localStorage-костылей).
 * - Кэшируется под `clinicQueryKeys.settings.resolved(orgId, { branchId?, section: "material_stack" })`,
 *   поэтому `queryClient.invalidateQueries({ queryKey: clinicQueryKeys.settings.all(orgId) })`
 *   мгновенно обновляет все открытые клинические панели (Zero-Refresh Sync).
 * - При пустых/отсутствующих/офлайн настройках возвращает полностью пустой стек (`hasAnyValue: false`)
 *   без коммерческих брендов по умолчанию.
 */

import { useMemo } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	clinicMaterialStackSchema,
	resolveEffectiveMaterialStack,
	type ClinicMaterialStack,
	type DoctorStyleMaterialInput,
	type EffectiveClinicMaterialStack,
} from "@dental/shared/settings";
import { isPlainRecord } from "../lib/apiResponseHandler";
import { hasAuthenticatedSession } from "../lib/denteRequestHeaders";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useSafeClinicQueryClient,
} from "../lib/query/index.js";
import { clientLogger } from "../services/logging/clientLogger";
import { fetchResolvedSettingsMapApi } from "../services/settingsApi";

export const MATERIAL_STACK_QUERY_SECTION = "material_stack";

export const EMPTY_EFFECTIVE_MATERIAL_STACK: EffectiveClinicMaterialStack =
	resolveEffectiveMaterialStack({});

export interface ParsedMaterialStackResolvedEntry {
	readonly branchStack: ClinicMaterialStack | null;
	readonly orgStack: ClinicMaterialStack | null;
	readonly wasCorrupt: boolean;
}

/**
 * Разбирает запись `resolved[CLINIC_MATERIAL_STACK_SETTING_KEY]` из `/api/settings/v2/resolved`.
 * При повреждённой схеме или пустом `default`-значении возвращает `null` для обоих скоупов.
 */
export function parseClinicMaterialStackEntry(
	rawEntry: unknown,
): ParsedMaterialStackResolvedEntry {
	if (!isPlainRecord(rawEntry)) {
		return { branchStack: null, orgStack: null, wasCorrupt: false };
	}
	const rawScope = rawEntry.effectiveScope;
	if (rawScope !== "branch" && rawScope !== "org") {
		return { branchStack: null, orgStack: null, wasCorrupt: false };
	}
	const rawValue = rawEntry.value;
	if (rawValue === null || rawValue === undefined) {
		return { branchStack: null, orgStack: null, wasCorrupt: false };
	}
	const parsed = clinicMaterialStackSchema.safeParse(rawValue);
	if (!parsed.success) {
		return { branchStack: null, orgStack: null, wasCorrupt: true };
	}
	if (rawScope === "branch") {
		return { branchStack: parsed.data, orgStack: null, wasCorrupt: false };
	}
	return { branchStack: null, orgStack: parsed.data, wasCorrupt: false };
}

/**
 * Чистый резолвер эффективного стека материалов из карты `/api/settings/v2/resolved`.
 */
export function resolveEffectiveMaterialStackFromMap(
	resolvedMap: Readonly<Record<string, unknown>> | undefined,
	doctorStyle?: DoctorStyleMaterialInput | null | undefined,
): EffectiveClinicMaterialStack {
	const rawEntry = resolvedMap?.[CLINIC_MATERIAL_STACK_SETTING_KEY];
	const parsed = parseClinicMaterialStackEntry(rawEntry);
	return resolveEffectiveMaterialStack({
		doctorStyle: doctorStyle ?? null,
		branchStack: parsed.branchStack,
		orgStack: parsed.orgStack,
	});
}

/**
 * Ищет уже загруженный `CLINIC_MATERIAL_STACK_SETTING_KEY` в кэше React Query
 * (включая общий запрос `useSettingsV2`) без дополнительных сетевых вызовов.
 */
export function readCachedMaterialStackMap(
	queryClient: QueryClient,
	orgId: string,
	branchId?: string | null | undefined,
): Record<string, unknown> | undefined {
	const exactKey = clinicQueryKeys.settings.resolved(orgId, {
		...(branchId ? { branchId } : {}),
		section: MATERIAL_STACK_QUERY_SECTION,
	});
	const exactData = queryClient.getQueryData(exactKey);
	if (isPlainRecord(exactData)) {
		return exactData;
	}

	const candidates = queryClient.getQueryCache().findAll({
		queryKey: ["clinic", orgId, "settings", "resolved"],
	});
	for (const query of candidates) {
		const meta = query.queryKey[4];
		if (isPlainRecord(meta)) {
			const metaBranchId =
				typeof meta.branchId === "string" && meta.branchId.trim()
					? meta.branchId.trim()
					: null;
			const targetBranchId =
				typeof branchId === "string" && branchId.trim() ? branchId.trim() : null;
			if (metaBranchId !== targetBranchId) {
				continue;
			}
		} else if (branchId) {
			continue;
		}

		const data = query.state.data;
		if (!isPlainRecord(data)) continue;
		if (CLINIC_MATERIAL_STACK_SETTING_KEY in data) {
			return data;
		}
		if (
			isPlainRecord(data.resolved) &&
			CLINIC_MATERIAL_STACK_SETTING_KEY in data.resolved
		) {
			return data.resolved;
		}
	}
	return undefined;
}

/**
 * Возвращает предпочитаемую систему имплантатов из эффективного стека клиники
 * (`optimum` → `economy` → `premium` → `""`).
 */
export function getPreferredImplantBrandFromStack(
	stack: EffectiveClinicMaterialStack | null | undefined,
): string {
	if (!stack) return "";
	return (
		stack.implants.optimum ??
		stack.implants.economy ??
		stack.implants.premium ??
		""
	);
}

/**
 * Запрашивает только канонический ключ рабочего стека через `settingsApi.ts`.
 */
export async function fetchClinicMaterialStackResolvedEntry(params: {
	readonly branchId?: string | null | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<Record<string, unknown>> {
	const resolvedMap = await fetchResolvedSettingsMapApi(
		[CLINIC_MATERIAL_STACK_SETTING_KEY],
		params.branchId ?? undefined,
		undefined,
		params.signal ? { signal: params.signal } : undefined,
	);
	const parsed = parseClinicMaterialStackEntry(
		resolvedMap[CLINIC_MATERIAL_STACK_SETTING_KEY],
	);
	if (parsed.wasCorrupt) {
		clientLogger.warn(
			"[useEffectiveMaterialStack] Malformed clinic material stack payload ignored",
			{ settingKey: CLINIC_MATERIAL_STACK_SETTING_KEY },
			{ module: "useEffectiveMaterialStack" },
		);
	}
	return resolvedMap;
}

export interface UseEffectiveMaterialStackOptions {
	readonly organizationId?: string | null | undefined;
	readonly branchId?: string | null | undefined;
	readonly doctorStyle?: DoctorStyleMaterialInput | null | undefined;
	readonly enabled?: boolean | undefined;
	readonly initialResolvedMap?: Readonly<Record<string, unknown>> | undefined;
	readonly overrideStack?: EffectiveClinicMaterialStack | undefined;
}

export interface UseEffectiveMaterialStackResult {
	readonly stack: EffectiveClinicMaterialStack;
	readonly hasAnyValue: boolean;
	readonly isLoading: boolean;
	readonly error: unknown;
	readonly refetch: () => Promise<unknown>;
}

/**
 * Реактивный хук чтения рабочего стека материалов клиники из `clinic_settings_v2`
 * через единый кэш React Query (`clinicQueryKeys.settings`).
 */
export function useEffectiveMaterialStack(
	options: UseEffectiveMaterialStackOptions = {},
): UseEffectiveMaterialStackResult {
	const queryClient = useSafeClinicQueryClient();
	const orgId = resolveActiveClinicQueryOrgId(options.organizationId);
	const normalizedBranchId =
		typeof options.branchId === "string" && options.branchId.trim()
			? options.branchId.trim()
			: null;

	const queryKey = useMemo(
		() =>
			clinicQueryKeys.settings.resolved(orgId, {
				...(normalizedBranchId ? { branchId: normalizedBranchId } : {}),
				section: MATERIAL_STACK_QUERY_SECTION,
			}),
		[orgId, normalizedBranchId],
	);

	const isQueryEnabled =
		options.overrideStack === undefined &&
		options.initialResolvedMap === undefined &&
		(options.enabled ?? true) &&
		hasAuthenticatedSession() &&
		typeof fetch === "function";

	const query = useQuery<Record<string, unknown>>(
		{
			queryKey,
			queryFn: ({ signal }) =>
				fetchClinicMaterialStackResolvedEntry({
					branchId: normalizedBranchId,
					signal,
				}),
			enabled: isQueryEnabled,
			staleTime: 30_000,
			retry: false,
		},
		queryClient,
	);

	const cachedFallback = useMemo(() => {
		if (options.overrideStack !== undefined || options.initialResolvedMap !== undefined) {
			return undefined;
		}
		if (query.data !== undefined) {
			return undefined;
		}
		return readCachedMaterialStackMap(queryClient, orgId, normalizedBranchId);
	}, [options.overrideStack, options.initialResolvedMap, query.data, queryClient, orgId, normalizedBranchId]);

	const stack = useMemo<EffectiveClinicMaterialStack>(() => {
		if (options.overrideStack !== undefined) {
			return options.overrideStack;
		}
		const sourceMap = options.initialResolvedMap ?? query.data ?? cachedFallback;
		return resolveEffectiveMaterialStackFromMap(sourceMap, options.doctorStyle);
	}, [options.overrideStack, options.initialResolvedMap, query.data, cachedFallback, options.doctorStyle]);

	return {
		stack,
		hasAnyValue: stack.hasAnyValue,
		isLoading: options.overrideStack === undefined && query.isLoading,
		error: options.overrideStack === undefined ? query.error : null,
		refetch: () => query.refetch(),
	};
}
