import React, { memo } from "react";
import { Activity, ShieldCheck, Sparkles, User, Users } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import type { FamilyMember } from "./types";

export interface CabinetHeaderProps {
	readonly bonusBalance: number;
	readonly familyMembers: readonly FamilyMember[];
	readonly activeFamilyMemberId: string;
	readonly onSelectFamilyMember: (id: string) => void;
	readonly onOpenFinance: () => void;
}

export const CabinetHeader: React.FC<CabinetHeaderProps> = memo(({
	bonusBalance,
	familyMembers,
	activeFamilyMemberId,
	onSelectFamilyMember,
	onOpenFinance,
}) => {
	return (
		<>
			{/* Шапка Кабинета (Pocket Clinic Top Bar) */}
			<header className="tg-app-header">
				<div className="tg-app-brand">
					<div className="tg-app-logo">
						<Activity size={20} />
					</div>
					<div>
						<div className="tg-app-title">DENTE Pocket Clinic</div>
						<div className="tg-app-subtitle">
							<ShieldCheck size={12} className="text-[var(--primary-text)]" />
							<span>Кабинет пациента</span>
						</div>
					</div>
				</div>

				{/* Бонусный чип с переходом во вкладку финансов */}
				<DenteButton
					variant="secondary"
					size="sm"
					className="tg-bonus-chip"
					onClick={onOpenFinance}
					title="Ваш бонусный баланс DENTE"
					leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" />}
				>
					{bonusBalance.toLocaleString("ru-RU")} ₽
				</DenteButton>
			</header>

			{/* Семейный стрип переключения профилей */}
			<div className="tg-family-strip" role="tablist" aria-label="Выбор профиля пациента">
				<Users size={14} className="text-[var(--ink-muted)] ml-1 shrink-0" aria-hidden="true" />
				{familyMembers.map((m) => (
					<DenteButton
						key={m.id}
						variant="secondary"
						size="sm"
						role="tab"
						aria-selected={activeFamilyMemberId === m.id}
						className={`tg-family-pill ${activeFamilyMemberId === m.id ? "active" : ""}`}
						onClick={() => onSelectFamilyMember(m.id)}
						leftIcon={<User className="w-3.5 h-3.5 shrink-0" />}
					>
						{m.name}
					</DenteButton>
				))}
			</div>
		</>
	);
});

CabinetHeader.displayName = "CabinetHeader";
