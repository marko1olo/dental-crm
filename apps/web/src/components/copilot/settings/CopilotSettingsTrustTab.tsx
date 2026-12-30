/**
 * @file CopilotSettingsTrustTab.tsx
 * @description Trust Level & Autonomy settings tab: 3 trust tiers (confirm_all, balanced, autonomous)
 * and fine-grained agent tool auto-approve permissions (Mandate 8b <= 200 lines, Mandate 8e).
 */

import React, { useState } from "react";
import { ChevronDown, Lock, ShieldAlert, ShieldCheck, Zap } from "lucide-react";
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
		badge: "Всегда спрашивать",
		description: "Подтверждение каждого изменения в карте пациента (зубная формула, расписание, списание, файлы).",
		icon: Lock,
	},
	{
		id: "balanced",
		title: "Сбалансированный",
		badge: "Рекомендуемый",
		description: "Быстрая подготовка дневников приёма, смет и разметки формулы; подтверждение только при удалении или важных изменениях.",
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
	const [showPermissions, setShowPermissions] = useState(false);
	const normalizedActive = normalizeTrustLevel(trustLevel);

	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-trust-tab">
			<section className="space-y-2">
				<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
					<ShieldAlert size={14} className="text-[var(--primary-text)]" />
					<span>Уровень самостоятельности ассистента</span>
				</span>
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
									isSelected ? "bg-[var(--primary)] text-[var(--primary-fg)]" : "bg-[var(--paper-soft)] text-[var(--muted)]"
								}`}>
									<Icon size={14} />
								</div>
								<div className="flex-1 min-w-0">
									<div className="flex items-center justify-between gap-2">
										<span className="font-bold text-[var(--ink)]">{lvl.title}</span>
										<span className={`text-xs px-1.5 py-0.5 rounded font-semibold ${
											isSelected ? "bg-[var(--teal-soft)] text-[var(--primary-text)]" : "bg-[var(--paper-soft)] text-[var(--muted)]"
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

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					aria-expanded={showPermissions}
					onClick={() => setShowPermissions((prev) => !prev)}
					className="justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--ink)] hover:text-[var(--primary-text)] max-md:min-h-[44px] [&>span.truncate]:flex-1 [&>span.truncate]:text-left"
					rightIcon={
						<ChevronDown
							size={15}
							className={`text-[var(--muted)] transition-transform shrink-0 ${showPermissions ? "rotate-180" : ""}`}
						/>
					}
				>
					Точная настройка разрешений
				</DenteButton>
				<div className={showPermissions ? "px-3 pb-3 pt-1 border-t border-[var(--line)]" : "hidden"}>
					<CopilotSettingsGranularPermissions
						granularPermissions={granularPermissions}
						setGranularPermissions={setGranularPermissions}
					/>
				</div>
			</div>
		</div>
	);
}
