/**
 * DENTE POCKET CLINIC — Telegram WebApp Mini App (Coordinator Facade <= 120 lines)
 * (DOMAIN: TELEGRAM MINI APPS & PATIENT RETENTION HUB)
 */

import React, { memo } from "react";
import "./telegramMiniApp.css";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { ClinicBrandingProvider } from "../../../providers/ClinicBrandingProvider";
import { TelegramInteractiveToothPicker } from "./TelegramInteractiveToothPicker";
import { TelegramMiniAppBooking } from "./TelegramMiniAppBooking";
import { TelegramPatientPortalCabinet, type TelegramCabinetTab } from "./TelegramPatientPortalCabinet";
import { TelegramMiniAppTopHeader } from "./TelegramMiniAppTopHeader";
import { TelegramMiniAppBottomNav } from "./TelegramMiniAppBottomNav";
import { TelegramEmrTab } from "./TelegramEmrTab";
import type { FamilyMember } from "./TelegramMiniAppTopHeader";
import type { ToothComplaint } from "./TelegramInteractiveToothPicker";
import { useTelegramMiniAppState } from "./useTelegramMiniAppState";
import { buildTelegramReferralLink } from "./telegramBotLink";
import { showToast } from "../../GlobalToast";

export type TelegramTab = "teeth" | "odontogram" | "booking" | "emr" | "cabinet" | "appointments" | "imaging" | "tax" | "finance";

export interface TelegramMiniAppViewProps {
	readonly organizationId?: string | null | undefined;
	readonly initialTab?: TelegramTab;
	readonly patientId?: string | null | undefined;
	readonly bonusPoints?: number | undefined;
	readonly initialComplaints?: ToothComplaint[] | undefined;
	readonly initialPatientName?: string | undefined;
	readonly initialFamilyMembers?: readonly FamilyMember[] | undefined;
	readonly telegramBotUsername?: string | null | undefined;
	readonly referralGiftAmount?: number | undefined;
	readonly referralRewardBonus?: number | undefined;
}

function toTelegramCabinetTab(tab: TelegramTab): TelegramCabinetTab | null {
	if (tab === "cabinet") return "appointments";
	if (tab === "teeth" || tab === "appointments" || tab === "imaging" || tab === "tax" || tab === "finance") {
		return tab;
	}
	return null;
}

export const TelegramMiniAppView: React.FC<TelegramMiniAppViewProps> = memo(({
	organizationId: propOrgId,
	initialTab,
	patientId: propPatientId,
	bonusPoints: propBonusPoints,
	initialComplaints,
	initialPatientName,
	initialFamilyMembers,
	telegramBotUsername: propBotUsername,
	referralGiftAmount,
	referralRewardBonus,
}) => {
	const clinicLocale = useClinicLocale();
	const state = useTelegramMiniAppState(initialTab, {
		organizationId: propOrgId,
		initialComplaints,
		initialPatientName,
		initialFamilyMembers,
		initialBonusPoints: propBonusPoints,
		telegramBotUsername: propBotUsername,
	});

	const cabinetTab = toTelegramCabinetTab(state.activeTab);
	if (cabinetTab) {
		return (
			<ClinicBrandingProvider organizationId={propOrgId} mode="public" scopeToContainer>
				<TelegramPatientPortalCabinet
					organizationId={propOrgId}
					patientId={propPatientId}
					telegramBotUsername={state.telegramBotUsername}
					initialTab={cabinetTab}
					initialTaxSheetOpen={state.isTaxSheetRequested}
					onBack={() => state.goBack()}
				/>
			</ClinicBrandingProvider>
		);
	}

	return (
		<ClinicBrandingProvider organizationId={propOrgId} mode="public" scopeToContainer>
		<div className="tg-app-container">
			<TelegramMiniAppTopHeader
				patientName={state.patientName}
				bonusPoints={propBonusPoints ?? state.bonusPoints ?? 0}
				familyMembers={state.familyMembers}
				activeFamilyMemberId={state.activeFamilyMemberId}
				onSelectFamilyMember={(id) => { state.setActiveFamilyMemberId(id); state.triggerHaptic("light"); }}
			/>

			{state.activeTab === "odontogram" && (
				<main className="tg-tab-content">
					<TelegramInteractiveToothPicker
						selectedComplaints={state.toothComplaints}
						onSaveComplaint={(c) => state.setToothComplaints((prev) => [...prev.filter((x) => x.toothNumber !== c.toothNumber), c])}
						onRemoveComplaint={(t) => state.setToothComplaints((prev) => prev.filter((x) => x.toothNumber !== t))}
						onProceedToBooking={() => state.setActiveTab("booking")}
					/>
				</main>
			)}

			{state.activeTab === "booking" && (
				<main className="tg-tab-content">
					<TelegramMiniAppBooking
						organizationId={propOrgId}
						patientId={propPatientId}
						attachedComplaints={state.toothComplaints}
						onBackToTeeth={() => state.setActiveTab("odontogram")}
					/>
				</main>
			)}

			{state.activeTab === "emr" && (
				<TelegramEmrTab
					npsScore={state.npsScore}
					npsSubmitted={state.npsSubmitted}
					onRateNps={(s) => { state.setNpsScore(s); state.setNpsSubmitted(true); state.triggerHaptic("light"); }}
					onBookAppointment={() => state.setActiveTab("booking")}
					referralGiftAmount={referralGiftAmount}
					referralRewardBonus={referralRewardBonus}
					onShareReferral={
						state.telegramBotUsername
							? () => {
									state.triggerHaptic("medium");
									const hasGift =
										typeof referralGiftAmount === "number" && referralGiftAmount > 0;
									const giftLabel = hasGift
										? formatMajorDisplayMoney(referralGiftAmount, {
												currencyCode: clinicLocale.currencyCode,
												locale: clinicLocale.staffUiLocale,
												...(clinicLocale.currencyCode === "RUB"
													? { trimWholeFraction: true }
													: {}),
											}).replace(/\u00a0/g, " ")
										: null;
									const referral = buildTelegramReferralLink({
										botUsername: state.telegramBotUsername,
										patientId: propPatientId,
										shareText: giftLabel
											? `Дарю ${giftLabel} в клинике «${state.clinicName}»`
											: `Приглашаю в клинику «${state.clinicName}»`,
									});
									if (!referral) {
										showToast("Telegram-бот клиники не настроен", "info");
										return;
									}
									if (window.Telegram?.WebApp?.openTelegramLink) {
										window.Telegram.WebApp.openTelegramLink(referral.shareUrl);
									} else {
										window.open(referral.shareUrl, "_blank");
									}
								}
							: undefined
					}
				/>
			)}

			<TelegramMiniAppBottomNav
				activeTab={state.activeTab}
				complaintsCount={state.toothComplaints.length}
				onSelectTab={(tab) => { state.setActiveTab(tab); state.triggerHaptic("light"); }}
			/>
		</div>
		</ClinicBrandingProvider>
	);
});

TelegramMiniAppView.displayName = "TelegramMiniAppView";
