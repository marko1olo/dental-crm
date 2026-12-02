/**
 * @file CopilotSettingsTrustTab.tsx
 * @description Trust Level & Autonomy settings tab: 3 trust tiers (confirm_all, balanced, autonomous)
 * and fine-grained agent tool auto-approve permissions (Mandate 8b <= 200 lines, Mandate 8e).
 */

import React from "react";
import { Lock, ShieldAlert, ShieldCheck, Zap } from "lucide-react";
import type { AiTrustLevel, GranularAgentPermissions } from "../../../store/copilotStore";
import { CopilotSettingsGranularPermissions } from "./CopilotSettingsGranularPermissions";
import { DenteButton } from "../../ui/index.js";

export const TRUST_LEVELS: Array<{
	id: AiTrustLevel;
	title: string;
	badge: string;
	description: string;
	icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
	{
		id: "confirm_all",
		title: "Максимальный контроль",
		badge: "100% подтверждений",
		description: "Двухфазное подтверждение каждого вызова инструмента и мутации БД (зубная формула, расписание, списание, файлы). Подтверждать каждый шаг без самодеятельности.",
		icon: Lock,
	},
	{
		id: "balanced",
		title: "Сбалансированный (Копайлот)",
		badge: "Рекомендуемый",
		description: "Авто-запись дневников приёма и смет, свободное чтение снимков и разметка формулы; подтверждение только деструктивных мутаций и удаления.",
		icon: ShieldCheck,
	},
	{
		id: "autonomous",
		title: "Высокая автономия",
		badge: "Автономно",
		description: "Применение готовых планов и клинических протоколов без лишних преград с возможностью быстрой отмены (Undo).",
		icon: Zap,
	},
];

export interface CopilotSettingsTrustTabProps {
	trustLevel: AiTrustLevel;
	setTrustLevel: (lvl: AiTrustLevel) => void;
	granularPermissions: GranularAgentPermissions;
	setGranularPermissions: (perms: GranularAgentPermissions) => void;
}

export function normalizeTrustLevel(level: AiTrustLevel | string): AiTrustLevel {
	if (level === "confirm_all" || level === "cautious") return "confirm_all";
	if (level === "autonomous") return "autonomous";
	return "balanced";
}

export function CopilotSettingsTrustTab({
	trustLevel,
	setTrustLevel,
	granularPermissions,
	setGranularPermissions,
}: CopilotSettingsTrustTabProps) {
	const normalizedActive = normalizeTrustLevel(trustLevel);

	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-trust-tab">
			<section className="space-y-2">
				<label className="font-bold text-[var(--ink)] flex items-center gap-1.5">
					<ShieldAlert size={14} className="text-[var(--teal,#0d9488)]" />
					<span>Уровень доверия к действиям ИИ</span>
				</label>
				<div className="grid grid-cols-1 gap-2">
					{TRUST_LEVELS.map((lvl) => {
						const isSelected = normalizedActive === lvl.id;
						const Icon = lvl.icon;
						return (
							<DenteButton
								key={lvl.id}
								variant="ghost"
								onClick={() => setTrustLevel(lvl.id)}
								className={`w-full h-auto p-2.5 rounded-xl border text-left flex items-start justify-start gap-3 font-normal transition-all ${
									isSelected
										? "border-[var(--primary)] bg-[var(--primary-soft)] shadow-sm"
										: "border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)]"
								}`}
								data-testid={`copilot-trust-level-${lvl.id}`}
							>
								<div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
									isSelected ? "bg-[var(--primary)] text-white" : "bg-[var(--paper-soft)] text-[var(--muted)]"
								}`}>
									<Icon size={14} />
								</div>
								<div className="flex-1 min-w-0">
									<div className="flex items-center justify-between gap-2">
										<span className="font-bold text-[var(--ink)]">{lvl.title}</span>
										<span className={`text-xs px-1.5 py-0.5 rounded font-semibold ${
											isSelected ? "bg-[var(--primary)]/20 text-[var(--primary)]" : "bg-[var(--paper-soft)] text-[var(--muted)]"
										}`}>
											{lvl.badge}
										</span>
									</div>
									<p className="mt-0.5 text-xs text-[var(--muted)] leading-relaxed whitespace-normal">{lvl.description}</p>
								</div>
							</DenteButton>
						);
					})}
				</div>
			</section>

			<CopilotSettingsGranularPermissions
				granularPermissions={granularPermissions}
				setGranularPermissions={setGranularPermissions}
			/>
		</div>
	);
}
