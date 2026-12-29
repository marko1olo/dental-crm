import React from "react";
import { DenteButton, DenteInput } from "../../ui/index.js";
import type { ProcedureRuleModalState } from "../MaterialBomsRuleModal.js";
import { parseStrictPositiveQuantity } from "./useMaterialBomsMutations.js";

const QUICK_CHIPS: readonly { readonly label: string; readonly val: string }[] = [
	{ label: "0.1 г/мл", val: "0.1" },
	{ label: "0.35 г (пломба)", val: "0.35" },
	{ label: "0.5 мл", val: "0.5" },
	{ label: "1 шт/карп.", val: "1" },
	{ label: "2 шт", val: "2" },
	{ label: "15 мл (ирригация)", val: "15" },
	{ label: "25 г (полировка)", val: "25" },
];

export interface MaterialBomsQuantityGroupProps {
	readonly modalState: ProcedureRuleModalState;
	readonly onChangeModalState: (next: ProcedureRuleModalState) => void;
}

export const MaterialBomsQuantityGroup: React.FC<MaterialBomsQuantityGroupProps> = ({
	modalState,
	onChangeModalState,
}) => {
	const quantityError =
		modalState.quantityToDeduct.trim().length > 0 &&
		parseStrictPositiveQuantity(modalState.quantityToDeduct) === null
			? "Укажите положительное число, например 0,35 или 1,5"
			: undefined;

	return (
		<div className="material-boms-form-group space-y-2">
			<label
				htmlFor="material-bom-quantity-input"
				className="material-boms-form-label"
			>
				Норма расхода на 1 услугу (в граммах, мл или штуках) *
			</label>
			<DenteInput
				id="material-bom-quantity-input"
				type="text"
				inputMode="decimal"
				autoComplete="off"
				value={modalState.quantityToDeduct}
				error={quantityError}
				onChange={(e) =>
					onChangeModalState({
						...modalState,
						quantityToDeduct: e.target.value,
					})
				}
				placeholder="Например: 0,35"
				className="font-mono"
				required
			/>

			<div className="material-boms-chips-row flex flex-wrap gap-1.5">
				{QUICK_CHIPS.map((chip) => (
					<DenteButton
						key={chip.label}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() =>
							onChangeModalState({
								...modalState,
								quantityToDeduct: chip.val,
							})
						}
					>
						+{chip.label}
					</DenteButton>
				))}
			</div>
		</div>
	);
};
