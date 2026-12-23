/**
 * MarketingDashboardModals.tsx
 *
 * Lazy-loaded and popup modal dialogs for MarketingDashboardView.
 * Strict <= 120 lines. UTF-8 without BOM.
 */

import React, { lazy, Suspense } from "react";
import { generateUuidV7 } from "@dental/shared";
import { OverlayLoadingFallback } from "../../app/orchestratorModules/OverlayLoadingFallback";
import { showToast } from "../../components/GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import { createMarketingPromoApi } from "../../services/marketingApi";
import { MarketingNewPromoModal } from "../../components/marketing/MarketingNewPromoModal";
import type { FunnelLead } from "../../components/leads/leadsFunnelEngine";

const LeadsFunnelAnalyticsModal = lazy(() =>
	import("../../components/leads/LeadsFunnelAnalyticsModal").then((module) => ({
		default: module.LeadsFunnelAnalyticsModal,
	})),
);

const PatientRecallsHubModal = lazy(() =>
	import("../../components/recalls/PatientRecallsHubModal").then((module) => ({
		default: module.PatientRecallsHubModal,
	})),
);

interface MarketingDashboardModalsProps {
	leads: readonly FunnelLead[];
	isFullAnalyticsOpen: boolean;
	onCloseFullAnalytics: () => void;
	isLeakDetectorOpen: boolean;
	onCloseLeakDetector: () => void;
	isNewPromoModalOpen: boolean;
	onCloseNewPromoModal: () => void;
}

export function MarketingDashboardModals({
	leads,
	isFullAnalyticsOpen,
	onCloseFullAnalytics,
	isLeakDetectorOpen,
	onCloseLeakDetector,
	isNewPromoModalOpen,
	onCloseNewPromoModal,
}: MarketingDashboardModalsProps) {
	return (
		<>
			{isFullAnalyticsOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие аналитики воронки…" />}>
					<LeadsFunnelAnalyticsModal
						isOpen={isFullAnalyticsOpen}
						onClose={onCloseFullAnalytics}
						leads={leads}
					/>
				</Suspense>
			)}

			{isLeakDetectorOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие профосмотров…" />}>
					<PatientRecallsHubModal
						isOpen={isLeakDetectorOpen}
						onClose={onCloseLeakDetector}
					/>
				</Suspense>
			)}

			<MarketingNewPromoModal
				isOpen={isNewPromoModalOpen}
				onClose={onCloseNewPromoModal}
				onSave={async (newPromo) => {
					try {
						await createMarketingPromoApi(newPromo, { idempotencyKey: generateUuidV7() });
						showToast(`Акция «${newPromo.title}» сохранена`, "success");
					} catch (err) {
						clientLogger.error("[Marketing] Failed to persist promo", err, {
							module: "MarketingDashboardModals",
						});
						showToast(
							err instanceof Error ? err.message : "Не удалось сохранить акцию",
							"error",
						);
					}
				}}
			/>
		</>
	);
}
