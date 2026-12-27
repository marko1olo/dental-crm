import React from "react";
import { Activity, CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";
import type { ChairOperationalStatus } from "./shiftControlBarTypes";

export interface ChairStatusQuickToggleProps {
	readonly currentStatus?: ChairOperationalStatus | undefined;
	readonly onChangeStatus?: ((status: ChairOperationalStatus) => void) | undefined;
	readonly className?: string | undefined;
}

interface StatusItem {
	readonly id: ChairOperationalStatus;
	readonly labelKey: "nav.shiftChairFree" | "nav.shiftChairInTreatment" | "nav.shiftChairDisinfection" | "nav.shiftChairQuartz";
	readonly icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
	readonly activeColor: string;
	readonly activeBg: string;
}

const CHAIR_STATUS_OPTIONS: readonly StatusItem[] = [
	{
		id: "free",
		labelKey: "nav.shiftChairFree",
		icon: CheckCircle2,
		activeColor: "var(--ok-fg, #15803d)",
		activeBg: "var(--ok-bg, rgba(21, 128, 61, 0.1))",
	},
	{
		id: "in_treatment",
		labelKey: "nav.shiftChairInTreatment",
		icon: Activity,
		activeColor: "var(--teal, #0d9488)",
		activeBg: "var(--teal-soft, rgba(13, 148, 136, 0.1))",
	},
	{
		id: "disinfection",
		labelKey: "nav.shiftChairDisinfection",
		icon: Sparkles,
		activeColor: "var(--warn-fg, #c2410c)",
		activeBg: "var(--warn-bg, rgba(234, 88, 12, 0.1))",
	},
	{
		id: "quartz",
		labelKey: "nav.shiftChairQuartz",
		icon: ShieldCheck,
		activeColor: "var(--accent, #6366f1)",
		activeBg: "rgba(99, 102, 241, 0.1)",
	},
];

export const ChairStatusQuickToggle: React.FC<ChairStatusQuickToggleProps> = React.memo(
	({ currentStatus = "free", onChangeStatus, className = "" }) => {
		const { t } = useTranslation("nav");
		return (
			<div
				className={`chair-status-quick-toggle ${className}`.trim()}
				role="radiogroup"
				aria-label={t("nav.shiftChairStatusAria")}
				style={{
					display: "inline-flex",
					alignItems: "center",
					background: "var(--paper-soft)",
					border: "1px solid var(--line)",
					borderRadius: "8px",
					padding: "2px",
					gap: "2px",
					flexShrink: 0,
				}}
				data-testid="chair-status-quick-toggle"
			>
				{CHAIR_STATUS_OPTIONS.map((item) => {
					const isSelected = currentStatus === item.id;
					const Icon = item.icon;
					const label = t(item.labelKey);

					return (
						<DenteButton
							key={item.id}
							type="button"
							variant={isSelected ? "secondary" : "ghost"}
							size="sm"
							role="radio"
							aria-checked={isSelected}
							onClick={() => onChangeStatus?.(item.id)}
							title={t("nav.shiftChairStatusTitle", { status: label })}
							data-testid={`chair-status-btn-${item.id}`}
							style={{
								color: isSelected ? item.activeColor : undefined,
							}}
							leftIcon={<Icon size={12} style={{ flexShrink: 0, color: isSelected ? item.activeColor : "inherit" }} />}
						>
							<span>{label}</span>
						</DenteButton>
					);
				})}
			</div>
		);
	},
);

ChairStatusQuickToggle.displayName = "ChairStatusQuickToggle";
