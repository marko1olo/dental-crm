import React from "react";
import { Clock, Plus, Wind } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

interface BactericidalFleetHeaderProps {
	equipmentCount: number;
	submitting: boolean;
	onOpenAddEquipModal: () => void;
	onOpenLogModal: () => void;
}

export function BactericidalFleetHeader({
	equipmentCount,
	submitting,
	onOpenAddEquipModal,
	onOpenLogModal,
}: BactericidalFleetHeaderProps) {
	return (
		<div className="flex justify-between items-center mt-2 flex-wrap gap-2">
			<h3 className="m-0 text-base font-semibold text-[var(--ink)] flex items-center gap-2">
				<Wind className="w-4 h-4 text-[var(--primary)]" />
				<span>Обеззараживание воздуха (УФ-рециркуляторы) ({equipmentCount} шт.)</span>
			</h3>
			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenAddEquipModal}
					leftIcon={<Plus className="w-4 h-4" />}
				>
					Добавить аппарат в реестр
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenLogModal}
					loading={submitting}
					leftIcon={<Clock className="w-4 h-4" />}
					data-testid="bactericidal-manual-session-btn"
				>
					Внести сеанс облучения
				</DenteButton>
			</div>
		</div>
	);
}
