import React from "react";
import { money } from "../../../AppHelpers";
import { StrictNumericDraftInput } from "../../settings/StrictNumericDraftInput";
import { DenteButton } from "../../ui";

export interface DoctorShiftEncashmentPresetsProps {
	readonly cashRub: number;
	readonly encashmentAmount: number;
	readonly isCustomMode: boolean;
	readonly onFullEncashment: () => void;
	readonly onKeepFloat: (amt: number) => void;
	readonly onToggleCustomMode: () => void;
	readonly onChangeAmount: (amt: number) => void;
}

export const DoctorShiftEncashmentPresets: React.FC<DoctorShiftEncashmentPresetsProps> = ({
	cashRub,
	encashmentAmount,
	isCustomMode,
	onFullEncashment,
	onKeepFloat,
	onToggleCustomMode,
	onChangeAmount,
}) => {
	const isFull = !isCustomMode && encashmentAmount === cashRub;
	const is5k = !isCustomMode && cashRub >= 5000 && encashmentAmount === Math.max(0, cashRub - 5000);
	const is10k = !isCustomMode && cashRub >= 10000 && encashmentAmount === Math.max(0, cashRub - 10000);

	const activeCls =
		"!bg-[var(--teal-surface,rgba(13,148,136,0.12))] !border-[var(--primary)] !text-[var(--primary-text,var(--primary))] !font-semibold";

	return (
		<>
			<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={isFull ? activeCls : ""}
					onClick={onFullEncashment}
					data-testid="btn-encashment-100"
				>
					100% наличности
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={is5k ? activeCls : ""}
					onClick={() => onKeepFloat(5000)}
					data-testid="btn-encashment-float-5k"
				>
					Размен 5 000 ₽
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={is10k ? activeCls : ""}
					onClick={() => onKeepFloat(10000)}
					data-testid="btn-encashment-float-10k"
				>
					Размен 10 000 ₽
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={isCustomMode ? activeCls : ""}
					onClick={onToggleCustomMode}
					data-testid="btn-encashment-custom"
				>
					{isCustomMode ? "Скрыть ввод" : "Другая сумма"}
				</DenteButton>
			</div>

		{isCustomMode && (
			<div style={{ display: "flex", alignItems: "center", gap: "8px", maxWidth: "280px" }}>
				<StrictNumericDraftInput
					id="custom-encashment-input"
					label="Сумма инкассации в рублях"
					mode="rubles"
					value={encashmentAmount}
					onValidChange={(nextVal) => onChangeAmount(Math.min(cashRub, nextVal))}
					placeholder="5 000"
					containerClassName="w-[140px] shrink-0 [&>label]:sr-only"
				/>
				<span style={{ fontSize: "11.5px", color: "var(--muted)" }}>
					из {money(cashRub)} доступных
				</span>
			</div>
		)}
	</>
	);
};
