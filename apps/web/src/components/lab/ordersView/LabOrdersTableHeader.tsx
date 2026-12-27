import React from "react";
import { DenteCheckbox } from "../../ui/index.js";

export interface LabOrdersTableHeaderProps {
	readonly isAllSelected?: boolean;
	readonly isSomeSelected?: boolean;
	readonly onToggleSelectAll?: () => void;
}

export function LabOrdersTableHeader({
	isAllSelected = false,
	isSomeSelected = false,
	onToggleSelectAll,
}: LabOrdersTableHeaderProps = {}): React.JSX.Element {
	return (
		<thead>
			<tr className="h-8 min-h-[32px] max-h-[32px] bg-[var(--paper-soft)] border-b border-[var(--line)] text-[11px] font-semibold text-[var(--muted)] select-none">
				<th className="px-1.5 py-0 whitespace-nowrap w-[28px] text-center" onClick={(e) => e.stopPropagation()}>
					{onToggleSelectAll ? (
						<DenteCheckbox
							checked={isAllSelected}
							indeterminate={isSomeSelected && !isAllSelected}
							onCheckedChange={() => onToggleSelectAll()}
							aria-label="Выбрать все наряды"
							containerClassName="justify-center"
						/>
					) : null}
				</th>
				<th className="px-1.5 py-0 whitespace-nowrap w-[80px]">№ Наряда</th>
				<th className="px-1.5 py-0 whitespace-nowrap w-[98px]">Пациент</th>
				<th className="px-1.5 py-0 whitespace-nowrap text-center w-[56px]">Зуб</th>
				<th className="px-1.5 py-0 whitespace-nowrap w-[122px]" title="Конструкция и материал">Конструкция</th>
				<th className="px-1.5 py-0 whitespace-nowrap w-[42px]">VITA</th>
				<th className="px-1.5 py-0 whitespace-nowrap w-[152px]">Статус ЗТЛ</th>
				<th className="px-1.5 py-0 whitespace-nowrap w-[122px]">Срок</th>
				<th className="px-1.5 py-0 whitespace-nowrap font-mono text-right w-[72px]">Стоимость</th>
				<th className="px-1.5 py-0 whitespace-nowrap text-right w-[214px] min-[1440px]:w-[258px]">Действия</th>
			</tr>
		</thead>
	);
}
