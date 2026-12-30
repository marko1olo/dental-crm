import { CheckCircle2, RefreshCw } from "lucide-react";
import type React from "react";
import { DenteButton, DenteInput } from "../../ui";

interface DoctorSnilsInputFormProps {
	readonly snils: string;
	readonly setSnils: (val: string) => void;
	readonly isValidating: boolean;
	readonly onValidate: () => void;
}

export const DoctorSnilsInputForm: React.FC<DoctorSnilsInputFormProps> = ({
	snils,
	setSnils,
	isValidating,
	onValidate,
}) => {
	return (
		<div className="space-y-2">
			<div className="flex items-center justify-between">
				<label
					htmlFor="doctor-snils-input"
					className="text-xs font-semibold text-[var(--ink)]"
				>
					СНИЛС врача (реестр медработников ФРМР)
				</label>
				<span className="text-[11px] text-[var(--muted)]">
					Опционально · сохранение доступно всегда
				</span>
			</div>

			<div className="flex items-center gap-2">
				<DenteInput
					id="doctor-snils-input"
					type="text"
					value={snils}
					onChange={(e) => setSnils(e.target.value)}
					placeholder="000-000-000 00"
					containerClassName="flex-1"
				/>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onValidate}
					className="shrink-0"
					data-testid="doctor-snils-validate-btn"
					leftIcon={isValidating ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--teal-text)]" /> : <CheckCircle2 className="w-3.5 h-3.5 text-[var(--teal-text)]" />}
				>
					<span>{isValidating ? "Проверка..." : "Проверить"}</span>
				</DenteButton>
			</div>
		</div>
	);
};
