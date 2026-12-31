import { CreditCard, Wallet } from "lucide-react";
import React, { useState } from "react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { DenteButton } from "../ui";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import { FamilyWalletModal } from "./family/FamilyWalletModal";
import type { PatientFamilyAndInsuranceWidgetProps } from "./familyWidget/familyWidgetTypes";
import { FamilyWalletSection } from "./familyWidget/FamilyWalletSection";
import { InsurancePolicySection } from "./familyWidget/InsurancePolicySection";
import { useFamilyGroupData } from "./familyWidget/useFamilyGroupData";

export type { FamilyGroupData, PatientFamilyAndInsuranceWidgetProps } from "./familyWidget/familyWidgetTypes";

export function PatientFamilyAndInsuranceWidget({
	patient,
	patientBalance,
	insurancePolicyNumber,
	onUpdateInsurancePolicy,
}: PatientFamilyAndInsuranceWidgetProps) {
	const { familyData, isLoadingFamily, loadFamily } = useFamilyGroupData(patient?.id);
	const [isFamilyWalletModalOpen, setIsFamilyWalletModalOpen] = useState(false);

	const handleOpenFinance = () => {
		useAppStore.getState().setCurrentView("finance");
		showToast(`Касса и баланс: ${patient.fullName}`, "info");
	};

	return (
		<div
			className="patient-family-insurance-widget flex flex-col p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] text-xs text-[var(--ink)] shadow-2xs"
			data-testid="patient-family-and-insurance-widget"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-subtle)] pb-2.5">
				<div className="flex items-center gap-2 min-w-0">
					<CreditCard className="w-4 h-4 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
					<span className="font-semibold text-sm text-[var(--ink)] break-words">
						Финансы и семейный счёт
					</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleOpenFinance}
					leftIcon={<Wallet className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
					data-testid="patient-card-finance-btn"
					title="Перейти к счетам и кассе"
					className="shrink-0"
				>
					<span>Касса и оплата</span>
					{patientBalance !== null && patientBalance !== undefined && Number.isFinite(patientBalance) && patientBalance !== 0 && (
						<span
							data-testid="patient-quick-balance-btn"
							className={`dente-money font-sans tabular-nums font-bold px-1.5 py-0.2 rounded ${
								patientBalance > 0
									? "bg-[var(--ok-bg)] text-[var(--ok-fg)]"
									: "bg-[var(--bad-bg)] text-[var(--bad-fg)]"
							}`}
						>
							{patientBalance > 0
								? `+${formatKopecksHumanRu(rublesToKopecks(patientBalance))}`
								: `−${formatKopecksHumanRu(rublesToKopecks(Math.abs(patientBalance)))}`}
						</span>
					)}
				</DenteButton>
			</div>

			<div className="divide-y divide-[var(--line-subtle)]">
				<FamilyWalletSection
					familyData={familyData}
					isLoadingFamily={isLoadingFamily}
					onOpenModal={() => setIsFamilyWalletModalOpen(true)}
				/>
				<InsurancePolicySection
					initialPolicy={insurancePolicyNumber}
					onUpdatePolicy={onUpdateInsurancePolicy}
				/>
			</div>

			<FamilyWalletModal
				isOpen={isFamilyWalletModalOpen}
				onClose={() => setIsFamilyWalletModalOpen(false)}
				patientId={patient?.id}
				patientName={patient?.fullName}
				inline={true}
				familyData={
					familyData
						? {
								id: familyData.id,
								name: familyData.name,
								balance: familyData.balance ?? familyData.sharedBalanceRub ?? 0,
								headPatientId: familyData.headPatientId,
								members: familyData.members?.map((m) => ({
									id: m.id || m.patientId || "",
									fullName: m.fullName?.trim() || m.patientName?.trim() || "—",
									phone: m.phone,
									personalBalanceRub: m.individualBalanceRub,
									roleRu: m.role,
								})),
							}
						: undefined
				}
				onFamilyDataChanged={loadFamily}
			/>
		</div>
	);
}
