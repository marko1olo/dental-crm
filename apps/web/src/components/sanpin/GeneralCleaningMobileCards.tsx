import type { GeneralCleaningLog } from "@dental/shared";
import { CheckCircle2, Sparkles, UserCheck } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton, DenteCard, DenteEmptyState } from "../ui/index.js";

export interface GeneralCleaningMobileCardsProps {
	readonly logs: readonly GeneralCleaningLog[];
	readonly loading: boolean;
	readonly onVerify: (id: string) => void;
}

export function GeneralCleaningMobileCards({
	logs,
	loading,
	onVerify,
}: GeneralCleaningMobileCardsProps) {
	return (
		<div className="md:hidden flex flex-col gap-3 p-1.5" data-testid="cleaning-mobile-cards-container">
			{loading ? (
				<DenteCard padding="md" className="text-center text-sm text-[var(--ink-muted)]">
					Загрузка журнала генеральных уборок...
				</DenteCard>
			) : logs.length === 0 ? (
				<DenteEmptyState
					icon={<Sparkles className="w-10 h-10" />}
					title="Записи генеральных уборок не найдены"
					description="Добавьте запись или сформируйте график генеральных уборок на месяц."
				/>
			) : (
				logs.map((log) => (
					<DenteCard
						key={log.id}
						padding="sm"
						className="sanpin-mobile-card touch-manipulation"
						data-testid={`cleaning-log-card-${log.id}`}
					>
						<div className="sanpin-mobile-card-header">
							<div className="flex items-baseline gap-2">
								<span className="text-sm font-semibold text-[var(--ink)] tracking-tight">
									{log.scheduledDate}
								</span>
								<DenteBadge tone="neutral">
									{log.cleaningType === "general" ? "Генеральная" : "Текущая"}
								</DenteBadge>
							</div>
							{log.status === "verified_by_inspector" ? (
								<DenteBadge tone="success" icon={<CheckCircle2 className="w-3 h-3" />}>
									Проверено
								</DenteBadge>
							) : (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onVerify(log.id)}
									leftIcon={<UserCheck className="w-3.5 h-3.5" />}
									data-testid={`cleaning-verify-btn-${log.id}`}
								>
									Заверить
								</DenteButton>
							)}
						</div>

						<div className="sanpin-mobile-card-body">
							<div className="font-semibold text-sm text-[var(--ink)]">
								{log.roomName} <span className="text-xs text-[var(--ink-muted)] font-normal">({log.treatedAreaM2} м²)</span>
							</div>

							<div className="mt-1.5 text-xs text-[var(--ink)]">
								<span className="text-[var(--ink-muted)]">Дезсредство: </span>
								<strong>{log.disinfectantName}</strong> ({log.solutionConcentrationPercent}%, {log.exposureTimeMinutes} мин)
							</div>

							<div className="flex items-center justify-between mt-2 pt-2 border-t border-[var(--line)] text-xs">
								<div>
									<span className="text-[var(--ink-muted)]">УФ: </span>
									<strong className="text-[var(--primary)]">{log.uvIrradiationMinutes} мин</strong>
									<span className="text-[var(--ink-muted)] ml-2">Проветривание: </span>
									<strong>{log.ventilationMinutes} мин</strong>
								</div>
								<div className="text-[var(--ink-muted)]">
									Факт: {new Date(log.actualDateTime).toLocaleDateString("ru-RU")}
								</div>
							</div>

							<div className="text-xs text-[var(--ink-muted)] mt-1.5">
								Исполнитель: <span className="text-[var(--ink)] font-medium">{log.operatorName || "Санитарка / Медсестра"}</span>
							</div>
						</div>
					</DenteCard>
				))
			)}
		</div>
	);
}
