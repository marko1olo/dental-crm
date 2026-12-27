import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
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
	const { t, formatMoney } = useClinicLocale();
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
					{t("nav.shiftEncashFullBtn")}
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={is5k ? activeCls : ""}
					onClick={() => onKeepFloat(5000)}
					data-testid="btn-encashment-float-5k"
				>
					{t("nav.shiftEncashFloatBtn", { amount: formatMoney(rublesToKopecks(5000)) })}
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={is10k ? activeCls : ""}
					onClick={() => onKeepFloat(10000)}
					data-testid="btn-encashment-float-10k"
				>
					{t("nav.shiftEncashFloatBtn", { amount: formatMoney(rublesToKopecks(10000)) })}
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={isCustomMode ? activeCls : ""}
					onClick={onToggleCustomMode}
					data-testid="btn-encashment-custom"
				>
					{isCustomMode ? t("nav.shiftEncashHideInputBtn") : t("nav.shiftEncashCustomBtn")}
				</DenteButton>
			</div>

		{isCustomMode && (
			<div style={{ display: "flex", alignItems: "center", gap: "8px", maxWidth: "280px" }}>
				<StrictNumericDraftInput
					id="custom-encashment-input"
					label={t("nav.shiftEncashInputLabel")}
					mode="rubles"
					value={encashmentAmount}
					onValidChange={(nextVal) => onChangeAmount(Math.min(cashRub, nextVal))}
					placeholder="5 000"
					containerClassName="w-[140px] shrink-0 [&>label]:sr-only"
				/>
				<span style={{ fontSize: "11.5px", color: "var(--muted)" }}>
					{t("nav.shiftEncashAvailableSuffix", { amount: formatMoney(rublesToKopecks(cashRub)) })}
				</span>
			</div>
		)}
	</>
	);
};
