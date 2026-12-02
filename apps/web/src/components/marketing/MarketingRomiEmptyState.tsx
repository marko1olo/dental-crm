/**
 * DENTE Dental CRM — Marketing ROMI Empty State.
 */

import React from "react";
import { BarChart3, Plus, RotateCcw, Sparkles } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteEmptyState } from "../ui/DenteEmptyState";

export interface MarketingRomiEmptyStateProps {
	readonly onAddChannel: () => void;
	readonly onSyncWithCrm: () => void;
	readonly onResetDefaults: () => void;
}

export function MarketingRomiEmptyState({
	onAddChannel,
	onSyncWithCrm,
	onResetDefaults,
}: MarketingRomiEmptyStateProps) {
	return (
		<DenteEmptyState
			icon={<BarChart3 className="w-10 h-10 text-[var(--primary)]" strokeWidth={1.5} />}
			title="Нет данных о расходах по рекламным каналам"
			description="Добавьте используемые каналы привлечения пациентов клиники вручную, синхронизируйте показатели с визитами CRM или загрузите типовой справочник каналов с нулевым балансом."
			actionLabel="Добавить первый канал"
			onAction={onAddChannel}
			actionIcon={<Plus className="w-4 h-4" />}
			className="romi-empty-container"
		>
			<div className="flex flex-wrap items-center justify-center gap-2 mt-2" data-testid="romi-empty-state">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onSyncWithCrm}
					leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary)]" />}
				>
					Загрузить из CRM
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onResetDefaults}
					title="Загрузить стандартный справочник каналов с нулевым балансом"
					leftIcon={<RotateCcw className="w-4 h-4" />}
				>
					Загрузить типовой шаблон
				</DenteButton>
			</div>
		</DenteEmptyState>
	);
}
