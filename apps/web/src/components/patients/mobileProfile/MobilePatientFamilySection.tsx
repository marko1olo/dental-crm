import type { Patient } from "@dental/shared";
import { User, Users, Settings } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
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
}: MobilePatientFamilySectionProps) {
	const [familyData, setFamilyData] = useState<FamilyGroupData | null>(null);
	const [isWalletModalOpen, setIsWalletModalOpen] = useState(false);

	const fetchFamily = useCallback(async () => {
		if (!patient?.id) {
			setFamilyData(null);
			return;
		}
		try {
			const res = await fetch(`/api/finance/family/patient/${patient.id}`, {
				headers: denteClinicalReadHeaders(),
			});
			if (res.ok) {
				let raw: unknown = null;
				try {
					raw = await res.json();
				} catch (parseErr) {
					clientLogger.warn("[MobilePatientFamilySection] Failed to parse family JSON", parseErr);
				}
				const data = unwrapApiEnvelope(raw);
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

	const familyBalanceNum = Number(familyData?.balance ?? 0);
	const balanceColor = familyBalanceNum > 0 ? "text-emerald-700 dark:text-emerald-400" : familyBalanceNum < 0 ? "text-rose-700 dark:text-rose-400" : "text-[var(--ink)]";

	return (
		<section className="mobile-family-box" data-testid="mobile-family-box">
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsWalletModalOpen(true)}
						className="px-1 text-left group justify-start gap-1.5"
						title="Открыть семейный кошелек"
						data-testid="btn-open-mobile-family-wallet"
						leftIcon={<Users size={16} className="text-[var(--primary)] shrink-0" />}
					>
						<span className="text-xs font-bold text-[var(--ink)] group-hover:text-[var(--primary)] transition-colors">
							{familyData?.name || "Семейный счёт"}
						</span>
					</DenteButton>
				</div>

				<div className="flex items-center gap-2">
					<div className="text-right">
						<span className="text-[11px] text-[var(--muted)] block">Баланс семьи:</span>
						<span className={`text-sm font-black font-mono ${balanceColor}`} data-testid="mobile-family-balance-sum">
							{familyData?.balance !== undefined && familyData?.balance !== null
								? money(Number(familyData.balance))
								: balanceRub !== 0
									? `${money(balanceRub)} (личный)`
									: "0 ₽"}
						</span>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsWalletModalOpen(true)}
						className="w-8 h-8 min-h-0 p-0 text-[var(--muted)] hover:text-[var(--ink)]"
						title="Настройка семейного кошелька"
						aria-label="Настройка семейного кошелька"
						data-testid="btn-mobile-family-settings"
					>
						<Settings size={13} />
					</DenteButton>
				</div>
			</div>

			{familyData?.members && familyData.members.length > 0 ? (
				<div className="flex flex-col gap-1.5 pt-1">
					<span className="text-xs font-semibold text-[var(--muted)]">
						Члены семьи (тап для переключения карты):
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
									className={`mobile-family-member-chip ${isCurrent ? "active" : ""}`}
									data-testid={`mobile-family-member-${memberId}`}
									title={`Переключиться на карточку: ${memberName}`}
									leftIcon={<User size={13} className={isCurrent ? "text-teal-600" : "text-[var(--muted)]"} />}
								>
									<span className="font-bold">{memberName}</span>
									<span className="text-[10px] px-1.5 py-0.2 rounded bg-[var(--paper)] text-[var(--muted)] border border-[var(--line)]">
										{isHead ? "Родитель / Глава" : "Ребёнок / Член"}
									</span>
								</DenteButton>
							);
						})}
					</div>
				</div>
			) : (
				<div className="text-xs text-[var(--muted)] flex items-center justify-between gap-2 pt-1 border-t border-[var(--line-subtle,#e2e8f0)]">
					<span>Пациент не состоит в семейной группе</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsWalletModalOpen(true)}
						className="text-xs font-semibold px-2.5 bg-[var(--paper-soft)] hover:text-[var(--primary)]"
						data-testid="btn-mobile-create-family"
					>
						Создать семью
					</DenteButton>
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
