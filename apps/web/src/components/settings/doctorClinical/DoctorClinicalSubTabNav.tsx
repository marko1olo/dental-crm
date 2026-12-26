import { FileText, Pill, ShieldCheck, Sparkles, Syringe } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export type DoctorClinicalSubTabKey =
	| "materials"
	| "anesthesia"
	| "templates_043"
	| "prescriptions_107"
	| "standards";

interface DoctorClinicalSubTabNavProps {
	activeTab: DoctorClinicalSubTabKey;
	onTabChange: (tab: DoctorClinicalSubTabKey) => void;
}

const TABS = [
	{ key: "materials" as const, label: "Материалы", icon: Sparkles },
	{ key: "anesthesia" as const, label: "Анестезия", icon: Syringe, testId: "doctor-clinical-subtab-anesthesia" },
	{ key: "templates_043" as const, label: "Шаблоны карты", icon: FileText },
	{ key: "prescriptions_107" as const, label: "Рецепты", icon: Pill },
	{ key: "standards" as const, label: "Подпись врача", icon: ShieldCheck, testId: "doctor-clinical-subtab-standards" },
] as const;

export function DoctorClinicalSubTabNav({ activeTab, onTabChange }: DoctorClinicalSubTabNavProps) {
	return (
		<div
			className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
			role="tablist"
			aria-label="Разделы настроек врача"
		>
			{TABS.map((tab) => {
				const Icon = tab.icon;
				const isActive = activeTab === tab.key;
				return (
					<DenteButton
						key={tab.key}
						type="button"
						role="tab"
						aria-selected={isActive}
						size="sm"
						variant={isActive ? "secondary" : "ghost"}
						onClick={() => onTabChange(tab.key)}
						className={`shrink-0 max-md:min-h-[44px] ${
							isActive
								? "border-[var(--primary)] bg-[var(--paper)] text-[var(--primary-text)] font-bold shadow-xs"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)] font-medium"
						}`}
						{...("testId" in tab ? { "data-testid": tab.testId } : {})}
						leftIcon={<Icon size={14} />}
					>
						<span>{tab.label}</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
