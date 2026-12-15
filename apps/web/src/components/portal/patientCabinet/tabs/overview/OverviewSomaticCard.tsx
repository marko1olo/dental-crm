import React from "react";
import { AlertTriangle, Heart, Smartphone } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientPersonalCabinetData } from "../../patientCabinetEngine";

export interface OverviewSomaticCardProps {
	readonly data: PatientPersonalCabinetData;
	readonly onOpenSelfCheckin: () => void;
}

export const OverviewSomaticCard: React.FC<OverviewSomaticCardProps> = ({
	data,
	onOpenSelfCheckin,
}) => {
	const hasAlerts = data.somaticAlerts && data.somaticAlerts.length > 0;

	return (
		<div className="pc-card" data-testid="pc-somatic-card">
			<div className="pc-card-header !flex-nowrap">
				<div className="pc-card-title min-w-0">
					<Heart size={18} className="pc-icon-primary shrink-0" />
					<span className="hidden sm:inline">Анкета соматического здоровья и факторов риска</span>
					<span className="sm:hidden">Анкета здоровья</span>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					className="shrink-0 max-md:min-h-[44px]"
					leftIcon={<Smartphone className="w-3.5 h-3.5 shrink-0" />}
					onClick={onOpenSelfCheckin}
					data-testid="open-self-checkin-btn"
				>
					<span className="hidden sm:inline">Мобильный самочекин</span>
					<span className="sm:hidden">Самочекин</span>
				</DenteButton>
			</div>

			{hasAlerts ? (
				<div className="pc-somatic-alerts-list flex flex-col gap-1 sm:gap-1.5">
					{data.somaticAlerts.map((alert) => (
						<div
							key={alert.id}
							className={`pc-somatic-alert-item ${alert.severity} rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs space-y-0.5`}
						>
							<strong className="pc-somatic-alert-title flex items-center gap-1.5 text-[var(--pc-text-main)]">
								<AlertTriangle size={14} className="text-[var(--pc-warning-fg)] shrink-0" />
								<span>{alert.title}</span>
							</strong>
							<p className="pc-somatic-alert-msg hidden sm:block m-0 text-[var(--pc-text-muted)]">{alert.message}</p>
							<div className="pc-somatic-action hidden sm:block text-[var(--pc-text-muted)]">
								<strong className="text-[var(--pc-text-main)]">Рекомендация врача:</strong> {alert.recommendedAction}
							</div>
						</div>
					))}
				</div>
			) : (
				<p className="pc-somatic-clean-note">
					Анкета здоровья заполнена. Выраженных противопоказаний к анестетикам и амбулаторным вмешательствам не выявлено.
				</p>
			)}
		</div>
	);
};
