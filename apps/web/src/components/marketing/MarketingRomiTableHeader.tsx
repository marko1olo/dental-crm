/**
 * MarketingRomiTableHeader.tsx — Header & Action Bar for Owner ROMI Table.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8am (Single Primary CTA), Mandate 8e (Never Disabled).
 */

import React from "react";
import { BarChart3, Sparkles, TrendingUp, RotateCcw, Plus } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInlineConfirm } from "../ui/DenteInlineConfirm";

export interface MarketingRomiTableHeaderProps {
	readonly onSyncWithCrm: () => void;
	readonly onOpenRoiModal?: (() => void) | undefined;
	readonly onResetDefaults: () => void;
	readonly isAddingChannel: boolean;
	readonly onToggleAddChannel: () => void;
}

export function MarketingRomiTableHeader({
	onSyncWithCrm,
	onOpenRoiModal,
	onResetDefaults,
	isAddingChannel,
	onToggleAddChannel,
}: MarketingRomiTableHeaderProps) {
	return (
		<div className="marketing-romi-header">
			<div className="marketing-romi-title-row">
				<BarChart3 className="text-[var(--primary-text)]" aria-hidden="true" />
				<h3 className="marketing-romi-title">
					Окупаемость рекламы и каналов
				</h3>
			</div>

			<div className="marketing-romi-header-actions flex-wrap">
				<DenteButton
					variant="secondary"
					size="sm"
					className="romi-action-btn secondary"
					onClick={onSyncWithCrm}
					title="Синхронизировать показатели с живой базой CRM"
					data-testid="romi-sync-crm-btn"
					leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />}
				>
					<span className="hidden sm:inline">Обновить из записей</span>
					<span className="sm:hidden">Из записей</span>
				</DenteButton>
				{onOpenRoiModal ? (
					<DenteButton
						variant="secondary"
						size="sm"
						className="romi-action-btn secondary"
						onClick={onOpenRoiModal}
						title="Открыть подробный сквозной аудит и воронку"
						data-testid="romi-open-roi-modal-btn"
						leftIcon={<TrendingUp className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />}
					>
						Аудит
					</DenteButton>
				) : null}
				<DenteInlineConfirm
					triggerLabel="Сброс"
					confirmLabel="Сбросить каналы"
					cancelLabel="Отмена"
					question="Сбросить сохранённые рекламные каналы и расходы?"
					mode="popover"
					variant="secondary"
					size="sm"
					icon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
					testId="romi-reset-channels-btn"
					className="romi-action-btn secondary"
					onConfirm={onResetDefaults}
				/>
				<DenteButton
					variant="primary"
					size="sm"
					className="romi-action-btn primary"
					onClick={onToggleAddChannel}
					leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
				>
					{isAddingChannel ? "Скрыть" : "Добавить канал"}
				</DenteButton>
			</div>
		</div>
	);
}
