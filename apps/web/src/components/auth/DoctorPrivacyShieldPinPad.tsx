import React from "react";
import { Delete } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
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
	return (
		<div className="grid grid-cols-3 gap-2.5 w-full max-w-[230px] mb-4">
			{PIN_KEYS.flat().map((key) => {
				if (key === "C") {
					return (
						<DenteButton
							key="clear"
							variant="ghost"
							size="lg"
							onClick={onClear}
							disabled={loading || pin.length === 0}
							className="w-14 h-14 rounded-full border border-white/10 bg-white/5 text-white/70 hover:text-white text-sm font-semibold mx-auto"
							title="Очистить PIN-код (Esc)"
							aria-label="Очистить ввод"
						>
							C
						</DenteButton>
					);
				}

				if (key === "BACKSPACE") {
					return (
						<DenteButton
							key="backspace"
							variant="ghost"
							size="lg"
							onClick={onBackspace}
							disabled={loading || pin.length === 0}
							className="w-14 h-14 rounded-full border border-white/10 bg-white/5 text-white/75 hover:text-white mx-auto"
							title="Стереть последнюю цифру (Backspace)"
							aria-label="Стереть последнюю цифру"
						>
							<Delete size={18} />
						</DenteButton>
					);
				}

				return (
					<DenteButton
						key={key}
						variant="ghost"
						size="lg"
						onClick={() => onKeyPress(key)}
						disabled={loading || pin.length >= 4}
						className="w-14 h-14 rounded-full border border-white/10 bg-white/10 text-white text-xl font-semibold mx-auto"
						aria-label={`Цифра ${key}`}
					>
						{key}
					</DenteButton>
				);
			})}
		</div>
	);
};
