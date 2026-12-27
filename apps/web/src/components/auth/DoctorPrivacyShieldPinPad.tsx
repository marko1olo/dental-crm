import React from "react";
import { Delete } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { useTranslation } from "../../i18n";
import { PIN_KEYS } from "./doctorPrivacyShieldHelpers";

export interface DoctorPrivacyShieldPinPadProps {
	readonly pin: string;
	readonly loading: boolean;
	readonly onKeyPress: (key: string) => void;
	readonly onClear: () => void;
	readonly onBackspace: () => void;
}

export const DoctorPrivacyShieldPinPad: React.FC<DoctorPrivacyShieldPinPadProps> = ({
	pin,
	loading,
	onKeyPress,
	onClear,
	onBackspace,
}) => {
	const { t } = useTranslation("auth");
	return (
		<div dir="ltr" className="grid grid-cols-3 gap-2.5 w-full max-w-[230px] mb-4">
			{PIN_KEYS.flat().map((key) => {
				if (key === "C") {
					return (
						<DenteButton
							key="clear"
							variant="secondary"
							size="lg"
							onClick={() => {
								if (!loading && pin.length > 0) onClear();
							}}
							aria-disabled={loading || pin.length === 0 ? "true" : undefined}
							className="w-14 h-14 max-md:w-14 max-md:h-14 rounded-full border border-[var(--line-strong,var(--line))] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] text-sm font-semibold mx-auto"
							title={t("auth.privacyClearPinTitle")}
							aria-label={t("auth.privacyClearPinAria")}
						>
							C
						</DenteButton>
					);
				}

				if (key === "BACKSPACE") {
					return (
						<DenteButton
							key="backspace"
							variant="secondary"
							size="lg"
							onClick={() => {
								if (!loading && pin.length > 0) onBackspace();
							}}
							aria-disabled={loading || pin.length === 0 ? "true" : undefined}
							className="w-14 h-14 max-md:w-14 max-md:h-14 rounded-full border border-[var(--line-strong,var(--line))] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] mx-auto"
							title={t("auth.privacyBackspaceTitle")}
							aria-label={t("auth.privacyBackspaceAria")}
							leftIcon={<Delete className="w-4 h-4 shrink-0 text-current" />}
						/>
					);
				}

				return (
					<DenteButton
						key={key}
						variant="secondary"
						size="lg"
						onClick={() => onKeyPress(key)}
						disabled={loading || pin.length >= 4}
						className="w-14 h-14 rounded-full border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xl font-semibold mx-auto"
						aria-label={t("auth.privacyDigitAria", { digit: key })}
					>
						{key}
					</DenteButton>
				);
			})}
		</div>
	);
};
