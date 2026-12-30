import { useOptionalClinicBranding } from "../providers/ClinicBrandingProvider.js";
import { useAppStore } from "../store/appStore.js";
import { useDocumentBrandingStore } from "../store/documentBrandingStore.js";

export interface EffectiveClinicNameInput {
	readonly explicitClinicName?: string | null | undefined;
	readonly brandingClinicName?: string | null | undefined;
	readonly dashboardProfileClinicName?: string | null | undefined;
	readonly dashboardClinicName?: string | null | undefined;
	readonly draftClinicName?: string | null | undefined;
	readonly draftLegalName?: string | null | undefined;
	readonly documentStoreClinicName?: string | null | undefined;
	readonly documentStoreLegalName?: string | null | undefined;
}

/**
 * Resolves the real clinic display name across explicit props, branding provider,
 * live dashboard/profile stores, and persisted document branding store.
 * Returns "" when no clinic name is configured (never fabricates phantom names).
 */
export function resolveEffectiveClinicName(input: EffectiveClinicNameInput): string {
	const candidates = [
		input.explicitClinicName,
		input.brandingClinicName,
		input.dashboardProfileClinicName,
		input.dashboardClinicName,
		input.draftClinicName,
		input.draftLegalName,
		input.documentStoreClinicName,
		input.documentStoreLegalName,
	];
	for (const candidate of candidates) {
		if (typeof candidate === "string") {
			const trimmed = candidate.trim();
			if (trimmed.length > 0) return trimmed;
		}
	}
	return "";
}

/**
 * Reactive SSOT hook reading the active clinic name without extra API calls.
 */
export function useEffectiveClinicName(explicitClinicName?: string | null | undefined): string {
	const brandingCtx = useOptionalClinicBranding();
	const dashboardProfileClinicName = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.clinicName,
	);
	const dashboardClinicName = useAppStore((s) => s.dashboard?.clinicName);
	const draftClinicName = useAppStore((s) => s.clinicProfileDraft?.clinicName);
	const draftLegalName = useAppStore((s) => s.clinicProfileDraft?.legalName);
	const documentStoreClinicName = useDocumentBrandingStore((s) => s.clinicName);
	const documentStoreLegalName = useDocumentBrandingStore((s) => s.clinicLegalName);

	return resolveEffectiveClinicName({
		explicitClinicName,
		brandingClinicName: brandingCtx?.branding.clinicName,
		dashboardProfileClinicName,
		dashboardClinicName,
		draftClinicName,
		draftLegalName,
		documentStoreClinicName,
		documentStoreLegalName,
	});
}
