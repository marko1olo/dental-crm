import React from "react";
import { DenteCheckbox } from "../../ui/index.js";

export interface DentalLabCharacterizationCheckboxesProps {
	readonly mamelons?: boolean | undefined;
	readonly onMamelonsChange?: ((m: boolean) => void) | undefined;
	readonly calcifications?: boolean | undefined;
	readonly onCalcificationsChange?: ((c: boolean) => void) | undefined;
	readonly opalescence?: boolean | undefined;
	readonly onOpalescenceChange?: ((o: boolean) => void) | undefined;
}

export function DentalLabCharacterizationCheckboxes({
	mamelons,
	onMamelonsChange,
	calcifications,
	onCalcificationsChange,
	opalescence,
	onOpalescenceChange,
}: DentalLabCharacterizationCheckboxesProps): React.JSX.Element {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-xs">
			<div className="min-h-[44px] flex items-center px-2 rounded-lg border border-[var(--line,#cbd5e1)] bg-[var(--paper-soft,#f8fafc)]">
				<DenteCheckbox
					checked={Boolean(mamelons)}
					onCheckedChange={(checked) => onMamelonsChange?.(checked)}
					label="Мамелоны края"
					data-testid="mamelons-checkbox"
				/>
			</div>
			<div className="min-h-[44px] flex items-center px-2 rounded-lg border border-[var(--line,#cbd5e1)] bg-[var(--paper-soft,#f8fafc)]">
				<DenteCheckbox
					checked={Boolean(calcifications)}
					onCheckedChange={(checked) => onCalcificationsChange?.(checked)}
					label="Кальцификаты"
					data-testid="calcifications-checkbox"
				/>
			</div>
			{onOpalescenceChange && (
				<div className="min-h-[44px] flex items-center px-2 rounded-lg border border-[var(--line,#cbd5e1)] bg-[var(--paper-soft,#f8fafc)]">
					<DenteCheckbox
						checked={Boolean(opalescence)}
						onCheckedChange={(checked) => onOpalescenceChange(checked)}
						label="Опалесценция"
						data-testid="opalescence-checkbox"
					/>
				</div>
			)}
		</div>
	);
}
