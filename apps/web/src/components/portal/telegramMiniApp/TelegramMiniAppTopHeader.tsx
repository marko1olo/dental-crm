/**
 * DENTE POCKET CLINIC — Telegram Mini App Top Header & Family Strip
 */

import React from "react";
import { Activity, ShieldCheck, Sparkles, User, Users } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface FamilyMember {
	id: string;
	name: string;
	relation: string;
	age?: number;
}

export interface TelegramMiniAppTopHeaderProps {
	patientName: string;
	bonusPoints: number;
	familyMembers: readonly FamilyMember[];
	activeFamilyMemberId: string;
	onSelectFamilyMember: (id: string) => void;
}

export const TelegramMiniAppTopHeader: React.FC<TelegramMiniAppTopHeaderProps> = ({
	patientName,
	bonusPoints,
	familyMembers,
	activeFamilyMemberId,
	onSelectFamilyMember,
}) => (
	<>
		<header className="tg-app-header">
			<div className="tg-app-brand">
				<div className="tg-app-logo">
					<Activity size={20} />
				</div>
				<div>
					<div className="tg-app-title">DENTE Pocket Clinic</div>
					<div className="tg-app-subtitle">
						<ShieldCheck size={12} className="text-[var(--primary-text)]" />
						<span>Здравствуйте{patientName ? `, ${patientName}` : ""}!</span>
					</div>
				</div>
			</div>

			<div className="tg-bonus-chip" title="Ваш бонусный баланс DENTE">
				<Sparkles size={13} />
				<span>{bonusPoints.toLocaleString("ru-RU")} ₽</span>
			</div>
		</header>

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
