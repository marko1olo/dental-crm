import { useCallback, useContext, useSyncExternalStore } from "react";
import { QueryClientContext, type QueryClient } from "@tanstack/react-query";
import {
	DEFAULT_CLINIC_TIMEZONE,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { clientLogger } from "../services/logging/clientLogger.js";
import { useAppStore } from "../store/appStore.js";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "./query/clinicQueryKeys.js";
import { denteQueryClient } from "./queryClient.js";

const MAX_WARNED_INVALID_ZONES = 64;
const warnedInvalidTimeZones = new Set<string>();

export interface EffectiveClinicTimezoneInput {
	readonly explicitTimezone?: string | null | undefined;
	readonly activeBranchTimezone?: string | null | undefined;
	readonly dashboardProfileTimezone?: string | null | undefined;
	readonly draftProfileTimezone?: string | null | undefined;
}

export interface EffectiveClinicTimezoneStoreOptions {
	readonly explicitTimezone?: string | null | undefined;
	readonly activeBranchTimezone?: string | null | undefined;
	readonly queryClient?: QueryClient | undefined;
}

function recordInvalidTimeZoneWarning(source: string, candidate: string): void {
	const cacheKey = `${source}:${candidate}`;
	if (warnedInvalidTimeZones.has(cacheKey)) {
		return;
	}
	if (warnedInvalidTimeZones.size >= MAX_WARNED_INVALID_ZONES) {
		const oldestKey = warnedInvalidTimeZones.values().next().value;
		if (oldestKey !== undefined) {
			warnedInvalidTimeZones.delete(oldestKey);
		}
	}
	warnedInvalidTimeZones.add(cacheKey);
	clientLogger.warn(
		"Invalid IANA timezone ignored; falling back to next source",
		{ source, candidate },
		{ module: "effectiveClinicTimezone" },
	);
}

function validateCandidateTimeZone(
	raw: string | null | undefined,
	source: string,
): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return null;
	}
	try {
		if (isValidIanaTimeZone(trimmed)) {
			return trimmed;
		}
	} catch (err: unknown) {
		clientLogger.warn(
			"Timezone validation threw; ignoring candidate",
			{ source, candidate: trimmed, error: err instanceof Error ? err.message : String(err) },
			{ module: "effectiveClinicTimezone" },
		);
		return null;
	}
	recordInvalidTimeZoneWarning(source, trimmed);
	return null;
}

function extractBranchTimezoneFromList(
	branches: unknown,
	activeClinicId: string,
): string | null {
	if (!Array.isArray(branches)) {
		return null;
	}
	for (const item of branches) {
		if (
			typeof item === "object" &&
			item !== null &&
			"id" in item &&
			item.id === activeClinicId &&
			"timezone" in item &&
			typeof item.timezone === "string"
		) {
			return item.timezone;
		}
	}
	return null;
}

/**
 * Reads the cached timezone for the currently selected branch (`activeClinicId !== "all"`)
 * strictly inside the active organization query scope.
 */
export function readActiveBranchTimezoneFromQueryClient(
	queryClient: QueryClient,
	activeClinicId: string | null | undefined,
	dashboardOrganizationId?: string | null | undefined,
): string | null {
	const trimmedBranchId = typeof activeClinicId === "string" ? activeClinicId.trim() : "";
	if (!trimmedBranchId || trimmedBranchId === "all") {
		return null;
	}
	const orgId = resolveActiveClinicQueryOrgId(dashboardOrganizationId);
	const cachedBranches: unknown = queryClient.getQueryData(
		clinicQueryKeys.network.branches(orgId),
	);
	return extractBranchTimezoneFromList(cachedBranches, trimmedBranchId);
}

/**
 * Pure resolver enforcing strict priority and IANA validation across all timezone sources.
 * Guarantees a valid IANA identifier (falls back to `DEFAULT_CLINIC_TIMEZONE`).
 */
export function resolveEffectiveClinicTimezone(
	input: EffectiveClinicTimezoneInput,
): string {
	return (
		validateCandidateTimeZone(input.explicitTimezone, "explicit") ??
		validateCandidateTimeZone(input.activeBranchTimezone, "activeBranch") ??
		validateCandidateTimeZone(input.dashboardProfileTimezone, "dashboardProfile") ??
		validateCandidateTimeZone(input.draftProfileTimezone, "clinicProfileDraft") ??
		DEFAULT_CLINIC_TIMEZONE
	);
}

/**
 * Imperative non-hook helper for event handlers, CSV/print exporters, error boundaries,
 * and shared analytics/inventory date utilities.
 */
export function getEffectiveClinicTimezoneFromStore(
	options?: EffectiveClinicTimezoneStoreOptions,
): string {
	const storeState = useAppStore.getState();
	const dashboardProfile = storeState.dashboard?.clinicSettings?.profile;
	const dashboardProfileTimezone = dashboardProfile?.timezone ?? null;
	const draftProfileTimezone = storeState.clinicProfileDraft?.timezone ?? null;
	const activeBranchTimezone =
		options?.activeBranchTimezone !== undefined
			? options.activeBranchTimezone
			: readActiveBranchTimezoneFromQueryClient(
					options?.queryClient ?? denteQueryClient,
					storeState.activeClinicId,
					dashboardProfile?.organizationId,
				);

	return resolveEffectiveClinicTimezone({
		explicitTimezone: options?.explicitTimezone,
		activeBranchTimezone,
		dashboardProfileTimezone,
		draftProfileTimezone,
	});
}

export function subscribeEffectiveClinicTimezone(
	queryClient: QueryClient,
	explicitTimezone: string | null | undefined,
	onStoreChange: () => void,
): () => void {
	const readCurrent = () =>
		getEffectiveClinicTimezoneFromStore({
			explicitTimezone,
			queryClient,
		});
	let lastTimezone = readCurrent();
	const notifyIfChanged = () => {
		const nextTimezone = readCurrent();
		if (nextTimezone === lastTimezone) return;
		lastTimezone = nextTimezone;
		onStoreChange();
	};
	const unsubApp = useAppStore.subscribe(notifyIfChanged);
	const unsubQuery = queryClient.getQueryCache().subscribe((event) => {
		// Ignore render-phase observer events (added/observerAdded/observerOptionsUpdated/observerResultsUpdated)
		// so sibling useQuery mounts never trigger React 19 setState-during-render warnings.
		if (event?.type !== "updated" && event?.type !== "removed") {
			return;
		}
		if (
			event.type === "updated" &&
			event.action?.type !== "success" &&
			event.action?.type !== "setState"
		) {
			return;
		}
		const qk = event.query?.queryKey;
		if (
			Array.isArray(qk) &&
			qk[0] === "clinic" &&
			qk[2] === "network" &&
			qk[3] === "branches"
		) {
			notifyIfChanged();
		}
	});
	return () => {
		unsubApp();
		unsubQuery();
	};
}

/**
 * Reactive React hook that subscribes to `activeClinicId`, live dashboard timezone,
 * Day-1 draft fallback timezone, and branch list updates in the active QueryClient.
 */
export function useEffectiveClinicTimezone(
	explicitTimezone?: string | null | undefined,
): string {
	const contextClient = useContext(QueryClientContext);
	const queryClient = contextClient ?? denteQueryClient;

	const getSnapshot = useCallback(
		() =>
			getEffectiveClinicTimezoneFromStore({
				explicitTimezone,
				queryClient,
			}),
		[explicitTimezone, queryClient],
	);

	const subscribe = useCallback(
		(onStoreChange: () => void) =>
			subscribeEffectiveClinicTimezone(queryClient, explicitTimezone, onStoreChange),
		[queryClient, explicitTimezone],
	);

	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
