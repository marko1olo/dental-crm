import type { Patient } from "@dental/shared";
import { FileCheck, Settings, User, Users, Wallet } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { fetchPatientFamilyGroupRawApi } from "../../../services/patientsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton } from "../../ui";
import { FamilyWalletModal } from "../family/FamilyWalletModal";
import type { FamilyGroupData } from "../familyWidget/familyWidgetTypes";

export interface MobilePatientFamilySectionProps {
	readonly patient: Patient;
	readonly balanceRub: number;
	readonly money: (amountRub: number) => string;
	readonly onSelectPatient: (patientId: string) => void;
	readonly onOpenCardTab?: (() => void) | undefined;
	readonly onOpenFamilyTaxCertificate?: (() => void) | undefined;
}

function parseFamilyGroupData(val: unknown): FamilyGroupData | null {
	if (!isPlainRecord(val) || typeof val.id !== "string" || typeof val.name !== "string") {
		return null;
	}
	const membersRaw = Array.isArray(val.members) ? val.members : [];
	const members: FamilyGroupData["members"] = [];
	for (const m of membersRaw) {
		if (!isPlainRecord(m)) continue;
		members.push({
			...(typeof m.id === "string" ? { id: m.id } : {}),
			...(typeof m.patientId === "string" ? { patientId: m.patientId } : {}),
			...(typeof m.fullName === "string" ? { fullName: m.fullName } : {}),
			...(typeof m.patientName === "string" ? { patientName: m.patientName } : {}),
			...(typeof m.phone === "string" || m.phone === null ? { phone: m.phone } : {}),
			...(typeof m.role === "string" ? { role: m.role } : {}),
			...(typeof m.individualBalanceRub === "number" ? { individualBalanceRub: m.individualBalanceRub } : {}),
		});
	}
	return {
		id: val.id,
		name: val.name,
		...(typeof val.balance === "number" || typeof val.balance === "string" ? { balance: val.balance } : {}),
		...(typeof val.sharedBalanceRub === "number" ? { sharedBalanceRub: val.sharedBalanceRub } : {}),
		...(typeof val.headPatientId === "string" || val.headPatientId === null ? { headPatientId: val.headPatientId } : {}),
		members,
	};
}

export function MobilePatientFamilySection({
	patient,
	balanceRub,
	money,
	onSelectPatient,
	onOpenCardTab: _onOpenCardTab,
	onOpenFamilyTaxCertificate,
}: MobilePatientFamilySectionProps) {
	const [familyData, setFamilyData] = useState<FamilyGroupData | null>(null);
	const [isWalletModalOpen, setIsWalletModalOpen] = useState(false);

	const fetchFamily = useCallback(async () => {
		if (!patient?.id) {
			setFamilyData(null);
			return;
		}
		try {
			const res = await fetchPatientFamilyGroupRawApi(patient.id);
			if (!res.notFound) {
				const data = unwrapApiEnvelope(res.payload);
				setFamilyData(parseFamilyGroupData(data));
			} else {
				setFamilyData(null);
			}
		} catch (err) {
			clientLogger.warn("[MobilePatientFamilySection] Failed to fetch family group", err);
			setFamilyData(null);
		}
	}, [patient?.id]);

	useEffect(() => {
		fetchFamily();
	}, [fetchFamily]);

	const hasFamilyBalance = familyData?.balance !== undefined && familyData?.balance !== null;
	const displayBalanceNum = hasFamilyBalance ? Number(familyData.balance) : balanceRub;
	const balanceColor =
		displayBalanceNum > 0
			? "text-[var(--success-ink)]"
			: displayBalanceNum < 0
				? "text-[var(--danger-ink)]"
				: "text-[var(--ink)]";
	const formattedDisplayBalance =
		displayBalanceNum === 0
			? "0 ₽"
			: displayBalanceNum > 0
				? `+${money(displayBalanceNum)}`
				: money(displayBalanceNum);

	return (
		<section className="mobile-family-box" data-testid="mobile-family-box">
			<div className="flex items-center justify-between gap-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsWalletModalOpen(true)}
					className="max-md:px-1.5 max-md:text-xs gap-1.5 text-left justify-start shrink-0"
					title="Открыть семейный счёт"
					data-testid="btn-open-mobile-family-wallet"
					leftIcon={<Users size={15} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
				>
					{familyData?.name || "Семейный счёт"}
				</DenteButton>

				<div className="flex items-center gap-1.5 ml-auto shrink-0">
					{hasFamilyBalance ? (
						<div className="text-right leading-tight">
							<span className="text-xs text-[var(--muted)] block">Баланс семьи</span>
							<span
								className={`dente-money text-sm font-bold font-sans tabular-nums ${balanceColor}`}
								data-testid="mobile-family-balance-sum"
							>
								{formattedDisplayBalance}
							</span>
						</div>
					) : (
						<span className="text-xs font-medium text-[var(--muted)] whitespace-nowrap" data-testid="mobile-family-balance-sum">
							Личный счёт
						</span>
					)}

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsWalletModalOpen(true)}
						className="text-[var(--muted)] hover:text-[var(--ink)] shrink-0"
						title="Настроить семейный счёт"
						aria-label="Настроить семейный счёт"
						data-testid="btn-mobile-family-settings"
						leftIcon={<Settings className="w-4 h-4 shrink-0" aria-hidden="true" />}
					/>
				</div>
			</div>

			{familyData?.members && familyData.members.length > 0 ? (
				<div className="flex flex-col gap-1.5 pt-1">
					<span className="text-xs font-semibold text-[var(--muted)]">
						Члены семьи — нажмите, чтобы открыть карту:
					</span>
					<div className="mobile-family-members-scroller" role="tablist" data-testid="mobile-family-members-list">
						{familyData.members.map((m) => {
							const memberId = m.id || m.patientId || "";
							const isCurrent = memberId === patient.id;
							const isHead = memberId === familyData.headPatientId;
							const memberName = m.fullName || m.patientName || "Член семьи";
							return (
								<DenteButton
									key={memberId || memberName}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onSelectPatient(memberId)}
									className={`mobile-family-member-chip max-md:text-xs ${isCurrent ? "active" : ""}`}
									data-testid={`mobile-family-member-${memberId}`}
									title={`Переключиться на карточку: ${memberName}`}
									leftIcon={<User size={13} className={isCurrent ? "text-[var(--teal-text)]" : "text-[var(--muted)]"} aria-hidden="true" />}
								>
									<span className="font-bold">{memberName}</span>
									<span className="text-xs px-1.5 rounded bg-[var(--paper)] text-[var(--muted)] border border-[var(--line)]">
										{isHead ? "Глава" : "Член семьи"}
									</span>
								</DenteButton>
							);
						})}
					</div>
					{onOpenFamilyTaxCertificate ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenFamilyTaxCertificate}
							data-testid="btn-family-tax-certificate"
							className="w-full max-md:px-3 max-md:text-xs justify-center gap-1.5"
							leftIcon={<FileCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
						>
							Справка на вычет
						</DenteButton>
					) : null}
				</div>
			) : (
				<div className="flex flex-col gap-1.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsWalletModalOpen(true)}
						className="w-full max-md:px-3 max-md:text-xs justify-center gap-1.5"
						data-testid="btn-mobile-create-family"
						leftIcon={<Wallet className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
					>
						Открыть семейный счёт
					</DenteButton>
					{onOpenFamilyTaxCertificate ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenFamilyTaxCertificate}
							data-testid="btn-family-tax-certificate"
							className="w-full max-md:px-3 max-md:text-xs justify-center gap-1.5"
							leftIcon={<FileCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
						>
							Справка на вычет
						</DenteButton>
					) : null}
				</div>
			)}

			<FamilyWalletModal
				isOpen={isWalletModalOpen}
				onClose={() => setIsWalletModalOpen(false)}
				patientId={patient.id}
				patientName={patient.fullName}
				onFamilyDataChanged={fetchFamily}
			/>
		</section>
	);
}
