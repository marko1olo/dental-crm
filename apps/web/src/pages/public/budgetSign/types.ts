import { percentageOfKopecks, rublesToKopecks, splitKopecks } from "@dental/shared";
import type {
	PatientShowcaseGuarantee,
	PatientShowcaseItem,
	PatientShowcasePayload,
	PatientShowcasePhoto,
	PatientShowcaseTier,
	PatientShowcaseTimelineVisit,
	ShowcaseTierKey,
} from "../../../features/treatment-plans/showcase/types";
import type { ClinicBrandingConfig } from "../../../providers/ClinicBrandingProvider";

const NDFL_ANNUAL_CAP_KOPECKS = rublesToKopecks(150000);

export interface PublicBudgetItem {
	readonly id: string;
	readonly title: string;
	readonly toothNumber: number | null;
	readonly quantity: number;
	readonly phase: number;
	readonly priceKopecks: number;
	readonly discountKopecks: number;
	readonly totalKopecks: number;
}

export interface PublicBudgetTierSummary {
	readonly tierId: ShowcaseTierKey;
	readonly planId?: string | undefined;
	readonly title: string;
	readonly badgeText?: string | undefined;
	readonly description: string;
	readonly isRecommended?: boolean | undefined;
	readonly netTotalKopecks: number;
	readonly discountKopecks: number;
	readonly monthly12mKopecks: number;
	readonly taxDeduction13Kopecks: number;
}

export interface PublicBudgetPayload {
	readonly token: string;
	readonly planId?: string | null | undefined;
	readonly status: string;
	readonly clinicName: string;
	readonly clinicPhone: string | null;
	readonly clinicAddress: string | null;
	readonly branding?: Partial<ClinicBrandingConfig> | null | undefined;
	readonly requiresVerification: boolean;
	readonly isVerified: boolean;
	readonly maskedPhone: string | null;
	readonly authMethod: "phone_last4" | "verbal_pin" | "none";
	readonly failedAttempts: number;
	readonly isLocked: boolean;
	readonly lockedUntil: string | null;
	readonly doctorName?: string | undefined;
	readonly patientFirstName?: string | undefined;
	readonly items: readonly PublicBudgetItem[];
	readonly beforeAfterPhotos: readonly PatientShowcasePhoto[];
	readonly timelineVisits: readonly PatientShowcaseTimelineVisit[];
	readonly timelineSummaryText: string;
	readonly guarantees: readonly PatientShowcaseGuarantee[];
	readonly priceFrozenUntil?: string | null | undefined;
	readonly totalPriceKopecks: number;
	readonly discountKopecks: number;
	readonly netTotalKopecks: number;
	readonly tiersSummary: readonly PublicBudgetTierSummary[];
	readonly selectedTierId: ShowcaseTierKey;
	readonly currency: string;
	readonly signedAt: string | null;
	readonly signerName: string | null;
	readonly documentHash: string | null;
	readonly validUntil: string | null;
}

export function buildShowcasePayloadFromPublicBudget(
	budget: PublicBudgetPayload,
	selectedTierId: ShowcaseTierKey,
): PatientShowcasePayload {
	const tiers: PatientShowcaseTier[] =
		budget.tiersSummary.length > 0
			? budget.tiersSummary.map((t) => ({
					id: t.tierId,
					title: t.title,
					badgeText: t.badgeText,
					description: t.description,
					isRecommended: t.isRecommended,
					netTotalKopecks: t.netTotalKopecks,
					discountKopecks: t.discountKopecks,
					monthly12mKopecks: t.monthly12mKopecks,
					taxDeduction13Kopecks: t.taxDeduction13Kopecks,
					planId: t.planId,
				}))
			: [
					{
						id: "optimum",
						title: "Оптимум",
						badgeText: "Рекомендуем",
						description: "Рекомендуемый комплексный план лечения",
						isRecommended: true,
						netTotalKopecks: budget.netTotalKopecks,
						discountKopecks: budget.discountKopecks,
						monthly12mKopecks: splitKopecks(budget.netTotalKopecks, 12)[0] ?? 0,
						taxDeduction13Kopecks: percentageOfKopecks(
							Math.min(budget.netTotalKopecks, NDFL_ANNUAL_CAP_KOPECKS),
							1300,
						),
					},
				];

	const items: PatientShowcaseItem[] = budget.items.map((it) => ({
		id: it.id,
		title: it.title,
		toothNumber: it.toothNumber,
		phase: it.phase,
		quantity: it.quantity,
		priceKopecks: it.priceKopecks,
		discountKopecks: it.discountKopecks,
		totalKopecks: it.totalKopecks,
	}));

	return {
		title: "План лечения",
		patientFirstName: budget.patientFirstName,
		doctorName: budget.doctorName,
		validUntil: budget.validUntil,
		priceFrozenUntil: budget.priceFrozenUntil ?? budget.validUntil,
		beforeAfterPhotos: budget.beforeAfterPhotos,
		timelineVisits: budget.timelineVisits,
		timelineSummaryText: budget.timelineSummaryText,
		tiers,
		selectedTierId,
		items,
		guarantees: budget.guarantees,
		branding: budget.branding ?? { clinicName: budget.clinicName },
		isAccepted: budget.status === "accepted",
	};
}
