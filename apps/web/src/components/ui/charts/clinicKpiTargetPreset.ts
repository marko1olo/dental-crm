import { useEffect, useMemo, useState } from "react";
import { QueryClient } from "@tanstack/react-query";
import {
	classifyClinicKpiStatus,
	CLINIC_KPI_DEFAULT_NORM_RANGE,
	formatClinicKpiCorridorLabel,
	parseKpiNormRangeCandidate,
	resolveClinicKpiTargetCorridor,
	type ClinicKpiCorridorTuple,
	type ClinicKpiNormCorridor,
	type ClinicKpiSettingsOverrides,
	type ClinicKpiStatus,
	type ClinicKpiTargetPresetKey,
} from "@dental/shared/settings";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useSafeClinicQueryClient,
} from "../../../lib/query/index.js";

export type {
	ClinicKpiCorridorTuple,
	ClinicKpiNormCorridor,
	ClinicKpiSettingsOverrides,
	ClinicKpiStatus,
	ClinicKpiTargetPresetKey,
};
export {
	classifyClinicKpiStatus,
	CLINIC_KPI_DEFAULT_NORM_RANGE,
	formatClinicKpiCorridorLabel,
	resolveClinicKpiTargetCorridor,
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Safely reads cached resolved clinic settings from React Query cache (`clinicQueryKeys.settings`)
 * without triggering extra network fetches or violating RLS/auth boundaries.
 */
export function readClinicKpiOverridesFromQueryClient(
	queryClient: QueryClient,
): Record<string, unknown> | undefined {
	const orgId = resolveActiveClinicQueryOrgId();
	const exactData = queryClient.getQueryData(
		clinicQueryKeys.settings.resolved(orgId),
	);
	if (isPlainRecord(exactData)) {
		return exactData;
	}
	const matchingQueries = queryClient.getQueryCache().findAll({
		queryKey: ["clinic", orgId, "settings", "resolved"],
	});
	for (const query of matchingQueries) {
		const data = query.state.data;
		if (isPlainRecord(data)) {
			return data;
		}
	}
	return undefined;
}

export interface ResolveChartTargetZoneOptions {
	readonly targetPreset?: ClinicKpiTargetPresetKey | undefined;
	readonly targetRange?: readonly [number, number] | undefined;
	readonly normRange?: readonly [number, number] | undefined;
	readonly targetRangeLabel?: string | undefined;
	readonly kpiOverrides?: ClinicKpiSettingsOverrides | undefined;
}

export interface ResolvedChartTargetZone {
	readonly range: readonly [number, number] | undefined;
	readonly label: string | undefined;
	readonly shortLabel: string | undefined;
	readonly corridor: ClinicKpiNormCorridor | undefined;
}

export function resolveChartTargetZone(
	options: ResolveChartTargetZoneOptions,
): ResolvedChartTargetZone {
	const explicitRaw = options.targetRange ?? options.normRange;
	const explicitRange = explicitRaw
		? parseKpiNormRangeCandidate(explicitRaw) ?? explicitRaw
		: undefined;

	const corridor = options.targetPreset
		? resolveClinicKpiTargetCorridor(options.targetPreset, options.kpiOverrides)
		: undefined;

	const effectiveRange = explicitRange ?? corridor?.range;
	if (!effectiveRange) {
		return {
			range: undefined,
			label: options.targetRangeLabel,
			shortLabel: undefined,
			corridor: undefined,
		};
	}

	const label =
		options.targetRangeLabel ??
		(explicitRange
			? formatClinicKpiCorridorLabel([explicitRange[0], explicitRange[1]])
			: corridor?.labelRu);

	const shortLabel = corridor
		? corridor.shortLabelRu
		: `Норма ${effectiveRange[0]}–${effectiveRange[1]}%`;

	return {
		range: effectiveRange,
		label,
		shortLabel,
		corridor,
	};
}

/**
 * Reactive hook resolving a unified KPI target norm corridor (`65–85%` by default)
 * from explicit props, overrides, or cached clinic SettingsV2 data.
 */
export function useClinicKpiTargetCorridor(
	options: ResolveChartTargetZoneOptions,
): ResolvedChartTargetZone {
	const queryClient = useSafeClinicQueryClient();
	const [cacheRevision, setCacheRevision] = useState(0);

	useEffect(() => {
		if (options.kpiOverrides !== undefined) return;
		const cache = queryClient.getQueryCache();
		const unsubscribe = cache.subscribe((event) => {
			const queryKey = event?.query?.queryKey;
			if (
				Array.isArray(queryKey) &&
				queryKey[0] === "clinic" &&
				queryKey[2] === "settings" &&
				queryKey[3] === "resolved"
			) {
				setCacheRevision((prev) => prev + 1);
			}
		});
		return () => {
			unsubscribe();
		};
	}, [queryClient, options.kpiOverrides]);

	const effectiveOverrides = useMemo<ClinicKpiSettingsOverrides>(() => {
		if (options.kpiOverrides !== undefined) {
			return options.kpiOverrides;
		}
		void cacheRevision;
		return readClinicKpiOverridesFromQueryClient(queryClient);
	}, [options.kpiOverrides, queryClient, cacheRevision]);

	return useMemo(
		() =>
			resolveChartTargetZone({
				targetPreset: options.targetPreset,
				targetRange: options.targetRange,
				normRange: options.normRange,
				targetRangeLabel: options.targetRangeLabel,
				kpiOverrides: effectiveOverrides,
			}),
		[
			options.targetPreset,
			options.targetRange,
			options.normRange,
			options.targetRangeLabel,
			effectiveOverrides,
		],
	);
}
