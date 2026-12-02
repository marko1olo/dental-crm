import React from "react";
import { Printer } from "lucide-react";
import type { BactericidalEquipment } from "@dental/shared";
import { DenteButton, DenteSelect } from "../../ui/index.js";

export interface BactericidalTableToolbarProps {
	readonly equipments: readonly BactericidalEquipment[];
	readonly selectedEquipId: string;
	readonly setSelectedEquipId: (id: string) => void;
	readonly onPrintJournal: () => void;
}

export function BactericidalTableToolbar({
	equipments,
	selectedEquipId,
	setSelectedEquipId,
	onPrintJournal,
}: BactericidalTableToolbarProps) {
	return (
		<div className="sanpin-table-toolbar flex items-center justify-between gap-2 px-3 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex-wrap">
			<div className="flex items-center gap-2 shrink-0">
				<span className="text-xs font-semibold text-[var(--ink-muted)]">Фильтр:</span>
				<DenteSelect
					value={selectedEquipId}
					onChange={setSelectedEquipId}
					className="min-w-[220px]"
					options={[
						{ value: "all", label: "Все облучатели клиники" },
						...equipments.map((e) => ({
							value: e.id,
							label: `${e.roomName} (${e.deviceBrand})`,
						})),
					]}
				/>
			</div>
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				onClick={onPrintJournal}
				leftIcon={<Printer className="w-4 h-4" />}
				title="Выгрузка официального журнала регистрации и контроля работы бактерицидной установки со штампами"
				data-testid="bactericidal-print-official-btn"
			>
				Печать журнала
			</DenteButton>
		</div>
	);
}
