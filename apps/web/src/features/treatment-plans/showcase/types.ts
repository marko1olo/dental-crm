import type { ClinicBrandingConfig } from "../../../providers/ClinicBrandingProvider";

export type ShowcaseTierKey = "economy" | "optimum" | "premium";

export interface PhotoToothPin {
	readonly id: string;
	readonly toothNumber: string;
	readonly xPercent: number;
	readonly yPercent: number;
	readonly stageId?: string | undefined;
	readonly label?: string | undefined;
}

export interface PatientShowcasePhoto {
	readonly id: string;
	readonly slotId: string;
	readonly label: string;
	readonly stage: "before" | "after" | "dsd";
	readonly imageUrl: string;
	readonly toothNumbers: readonly string[];
	readonly pins?: readonly PhotoToothPin[] | undefined;
}

export interface PatientShowcaseTimelineVisit {
	readonly visitNumber: number;
	readonly stageId: string;
	readonly title: string;
	readonly durationLabel: string;
	readonly estimatedMinutes: number;
	readonly toothNumbers: readonly string[];
	readonly proceduresCount: number;
	readonly itemsSummary: readonly string[];
	readonly totalKopecks: number;
}

export interface PatientShowcaseTier {
	readonly id: ShowcaseTierKey;
	readonly title: string;
	readonly badgeText?: string | undefined;
	readonly description: string;
	readonly isRecommended?: boolean | undefined;
	readonly netTotalKopecks: number;
	readonly discountKopecks: number;
	readonly monthly12mKopecks: number;
	readonly taxDeduction13Kopecks: number;
	readonly planId?: string | undefined;
}

export interface PatientShowcaseItem {
	readonly id: string;
	readonly title: string;
	readonly toothNumber?: number | string | null | undefined;
	readonly phase?: number | undefined;
	readonly stageId?: string | undefined;
	readonly quantity: number;
	readonly priceKopecks: number;
	readonly discountKopecks: number;
	readonly totalKopecks: number;
	readonly tierId?: ShowcaseTierKey | undefined;
}

export interface PatientShowcaseGuarantee {
	readonly title: string;
	readonly periodLabel: string;
	readonly description: string;
}

export interface PatientShowcasePayload {
	readonly title?: string | undefined;
	readonly patientFirstName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly validUntil?: string | null | undefined;
	readonly priceFrozenUntil?: string | null | undefined;
	readonly beforeAfterPhotos: readonly PatientShowcasePhoto[];
	readonly timelineVisits: readonly PatientShowcaseTimelineVisit[];
	readonly timelineSummaryText: string;
	readonly tiers: readonly PatientShowcaseTier[];
	readonly selectedTierId: ShowcaseTierKey;
	readonly items: readonly PatientShowcaseItem[];
	readonly guarantees: readonly PatientShowcaseGuarantee[];
	readonly branding?: Partial<ClinicBrandingConfig> | null | undefined;
	readonly isAccepted?: boolean | undefined;
}
