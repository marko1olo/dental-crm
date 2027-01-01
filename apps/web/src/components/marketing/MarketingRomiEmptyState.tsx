/**
 * DENTE Dental CRM — Marketing ROMI Empty State.
 */

import React from "react";
import { Plus, RotateCcw, Sparkles } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteEmptyState } from "../ui/DenteEmptyState";
import { DenteInlineConfirm } from "../ui/DenteInlineConfirm";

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
			illustration="finance"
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
					leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary-text)]" />}
				>
					Загрузить из CRM
				</DenteButton>
				<DenteInlineConfirm
					triggerLabel="Загрузить типовой шаблон"
					confirmLabel="Загрузить шаблон"
					cancelLabel="Отмена"
					question="Заменить список каналов типовым шаблоном?"
					mode="popover"
					variant="secondary"
					size="md"
					icon={<RotateCcw className="w-4 h-4" />}
					testId="romi-empty-reset-btn"
					onConfirm={onResetDefaults}
				/>
			</div>
		</DenteEmptyState>
	);
}
