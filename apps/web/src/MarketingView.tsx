/**
 * MarketingView.tsx — Comprehensive Dental Marketing & Patient Acquisition Hub.
 * Governed by Mandates 8b, 8c, 8d, 8e, 8n (Strict <= 120 lines UI facade).
 */

import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Tag, Plus } from "lucide-react";
import { useIsMobile } from "./hooks/useIsMobile";
import { useAppStore } from "./store/appStore";
import { DenteButton } from "./components/ui/DenteButton";
import { MarketingPromosList } from "./components/marketing/MarketingPromosList";
import { MarketingCampaignDetail } from "./components/marketing/MarketingCampaignDetail";
import { MarketingNewPromoModal } from "./components/marketing/MarketingNewPromoModal";
import { useMarketingPromos } from "./components/marketing/useMarketingPromos";
import { PatientRecallsHubModal } from "./components/recalls/PatientRecallsHubModal";
import { MarketingRomiTable } from "./components/marketing/MarketingRomiTable";
import { MarketingDashboardView } from "./pages/MarketingDashboardView";
import { MarketingViewHeader, type MarketingTab } from "./components/marketing/MarketingViewHeader";
import "./styles/modules/marketing.css";

export type { MarketingTab };
export { MarketingDashboardView };

export interface MarketingViewProps {
	readonly clinicName?: string;
	readonly clinicPhone?: string;
	readonly initialTab?: MarketingTab;
}

export function buildMarketingTabHash(tab: MarketingTab): string {
	return tab === "promos" ? "#marketing" : `#marketing?subTab=${encodeURIComponent(tab)}`;
}

function resolveMarketingTabFromLocation(fallback: MarketingTab): MarketingTab {
	if (typeof window === "undefined") return fallback;
	const rawHash = window.location.hash || "";
	const qIndex = rawHash.indexOf("?");
	const hashParams = new URLSearchParams(qIndex >= 0 ? rawHash.slice(qIndex + 1) : "");
	const searchParams = new URLSearchParams(window.location.search || "");
	const subTab = (hashParams.get("subTab") || searchParams.get("subTab") || "").trim().toLowerCase();
	if (subTab === "promos" || subTab === "recalls" || subTab === "romi" || subTab === "analytics") {
		return subTab;
	}
	if (subTab === "sources" || subTab === "segments") {
		return "analytics";
	}
	return fallback;
}

export function MarketingView({
	clinicName,
	clinicPhone: _clinicPhone,
	initialTab = "promos",
}: MarketingViewProps) {
	const isMobile = useIsMobile(768);
	const storeClinicName = useAppStore((s) => s.clinicProfileDraft?.clinicName);
	const resolvedClinicName = (clinicName || storeClinicName || "Клиника").trim() || "Клиника";
	const [activeTab, setActiveTab] = useState<MarketingTab>(() =>
		resolveMarketingTabFromLocation(initialTab),
	);
	const [focusedChannelKey, setFocusedChannelKey] = useState<string | null>(null);
	const [mobileShowDetail, setMobileShowDetail] = useState(false);

	const handleSelectTab = useCallback((tab: MarketingTab) => {
		setActiveTab(tab);
		setMobileShowDetail(false);
		if (tab !== "analytics") setFocusedChannelKey(null);
		if (typeof window !== "undefined" && window.history?.replaceState) {
			const nextHash = buildMarketingTabHash(tab);
			window.history.replaceState(
				null,
				"",
				`${window.location.pathname}${window.location.search}${nextHash}`,
			);
		}
	}, []);

	useEffect(() => {
		setActiveTab(resolveMarketingTabFromLocation(initialTab));
	}, [initialTab]);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onNav = () => {
			setActiveTab(resolveMarketingTabFromLocation(initialTab));
		};
		window.addEventListener("hashchange", onNav);
		window.addEventListener("popstate", onNav);
		return () => {
			window.removeEventListener("hashchange", onNav);
			window.removeEventListener("popstate", onNav);
		};
	}, [initialTab]);
	const {
		promos, selectedPromo, setSelectedPromoId, isNewModalOpen, setIsNewModalOpen,
		handleTogglePromoStatus, handleSaveNewPromo,
	} = useMarketingPromos();

	return (
		<section
			className="marketing-zone px-3 pt-1 pb-24 sm:p-4 bg-[var(--paper)] text-[var(--ink)] overflow-x-clip max-w-full"
			id="marketing" aria-label="Маркетинг/Возврат пациентов" data-testid="marketing-view"
		>
			<MarketingViewHeader
				activeTab={activeTab}
				onSelectTab={handleSelectTab}
				onOpenNewPromoModal={() => setIsNewModalOpen(true)}
			/>

			{activeTab === "analytics" && (
				<MarketingDashboardView
					clinicName={resolvedClinicName}
					onNavigateToRecalls={() => handleSelectTab("recalls")}
					embedded={true}
					initialChannelKey={focusedChannelKey}
					onClearFocusedChannel={() => setFocusedChannelKey(null)}
				/>
			)}

			{activeTab === "promos" && (
				<div className="marketing-two-col" data-testid="marketing-two-col-dashboard">
					{(!isMobile || !mobileShowDetail || !selectedPromo) && (
						<MarketingPromosList
							promos={promos}
							selectedPromoId={selectedPromo?.id ?? null}
							onSelectPromo={(id) => {
								setSelectedPromoId(id);
								if (isMobile) setMobileShowDetail(true);
							}}
							onOpenNewPromoModal={() => setIsNewModalOpen(true)}
						/>
					)}
					{(!isMobile || (mobileShowDetail && Boolean(selectedPromo))) && (
						selectedPromo ? (
							<div className="flex flex-col gap-2 min-w-0">
								{isMobile && (
									<div className="flex items-center">
										<DenteButton
											variant="secondary"
											size="sm"
											onClick={() => setMobileShowDetail(false)}
											leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
											data-testid="btn-marketing-back-to-promos"
										>
											Все акции
										</DenteButton>
									</div>
								)}
								<MarketingCampaignDetail promo={selectedPromo} clinicName={resolvedClinicName} onTogglePromoStatus={handleTogglePromoStatus} />
							</div>
						) : (
							<div className="marketing-empty-workspace flex flex-col items-center justify-center p-8 text-center" data-testid="marketing-empty-workspace">
								<Tag size={40} className="text-[var(--ink-muted)] mb-3 opacity-60" aria-hidden="true" />
								<p className="text-[var(--ink)] font-medium mb-1" data-testid="marketing-empty-state-text">
									Акции клиники пока не созданы. Нажмите «Новая акция» для запуска рекламной кампании
								</p>
								<DenteButton
									variant="secondary"
									size="md"
									className="mt-3"
									onClick={() => setIsNewModalOpen(true)}
									data-testid="btn-empty-new-promo"
									leftIcon={<Plus className="w-4 h-4 shrink-0" />}
								>
									Новая акция
								</DenteButton>
							</div>
						)
					)}
				</div>
			)}

			{activeTab === "recalls" && (
				<div className="marketing-recalls-container" data-testid="marketing-recalls-container">
					<PatientRecallsHubModal
						isOpen={true}
						embedded={true}
						clinicName={resolvedClinicName}
					/>
				</div>
			)}

			{activeTab === "romi" && (
				<div className="marketing-romi-container" data-testid="marketing-romi-container">
					<MarketingRomiTable
						onOpenChannelFunnel={(channelKey) => {
							setFocusedChannelKey(channelKey);
							handleSelectTab("analytics");
						}}
					/>
				</div>
			)}

			<MarketingNewPromoModal isOpen={isNewModalOpen} onClose={() => setIsNewModalOpen(false)} onSave={handleSaveNewPromo} />
		</section>
	);
}
export default MarketingView;
