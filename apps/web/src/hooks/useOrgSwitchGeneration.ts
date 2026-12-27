import { useCallback, useEffect, useRef, useState } from "react";
import { safeLocalStorageGetItem } from "../lib/safeLocalStorage";
import { useAppStore } from "../store/appStore";

export const ORG_IDENTITY_STORAGE_KEYS: ReadonlySet<string> = new Set([
	"dente_organization_id",
	"dente_active_organization_id",
	"dental-crm:organization-id",
]);

function readStoredOrgId(): string | null {
	for (const key of ORG_IDENTITY_STORAGE_KEYS) {
		const val = safeLocalStorageGetItem(key)?.trim();
		if (val) return val;
	}
	return null;
}

/**
 * Pure generation transition helper for targeted workspace remounts on org switch.
 * Increments strictly on real org-to-org switch (`prev && next && prev !== next`),
 * avoiding unnecessary remounts/flicker on cold-start `null -> orgId`.
 */
export function computeNextOrgSwitchGeneration(
	prevNonEmptyOrgId: string | null | undefined,
	nextOrgId: string | null | undefined,
	currentGeneration: number,
): { readonly generation: number; readonly nextNonEmptyOrgId: string | null } {
	const prev = typeof prevNonEmptyOrgId === "string" ? prevNonEmptyOrgId.trim() : "";
	const next = typeof nextOrgId === "string" ? nextOrgId.trim() : "";
	if (prev && next && prev !== next) {
		return {
			generation: currentGeneration + 1,
			nextNonEmptyOrgId: next,
		};
	}
	if (next) {
		return {
			generation: currentGeneration,
			nextNonEmptyOrgId: next,
		};
	}
	return {
		generation: currentGeneration,
		nextNonEmptyOrgId: prev || null,
	};
}

/**
 * Returns a numeric generation counter that increments ONLY when the active organization
 * changes from one non-empty orgId to a different non-empty orgId (same-tab store/prop
 * update or cross-tab `storage` event). Cold-start `null -> orgId` stays at `0`.
 */
export function useOrgSwitchGeneration(explicitOrgId?: string | null): number {
	const storeOrgId = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? null,
	);
	const resolvedOrgId = explicitOrgId?.trim() || storeOrgId?.trim() || null;

	const [generation, setGeneration] = useState(0);
	const generationRef = useRef(0);
	const lastNonEmptyOrgRef = useRef<string | null>(resolvedOrgId ?? readStoredOrgId());

	const applyOrgCandidate = useCallback((candidate: string | null | undefined) => {
		const next = computeNextOrgSwitchGeneration(
			lastNonEmptyOrgRef.current,
			candidate,
			generationRef.current,
		);
		lastNonEmptyOrgRef.current = next.nextNonEmptyOrgId;
		if (next.generation !== generationRef.current) {
			generationRef.current = next.generation;
			setGeneration(next.generation);
		}
	}, []);

	useEffect(() => {
		if (resolvedOrgId) {
			applyOrgCandidate(resolvedOrgId);
		}
	}, [applyOrgCandidate, resolvedOrgId]);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onStorage = (event: StorageEvent) => {
			if (!event.key || !ORG_IDENTITY_STORAGE_KEYS.has(event.key)) return;
			applyOrgCandidate(event.newValue);
		};
		window.addEventListener("storage", onStorage);
		return () => {
			window.removeEventListener("storage", onStorage);
		};
	}, [applyOrgCandidate]);

	return generation;
}
