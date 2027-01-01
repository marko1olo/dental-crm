import { RefreshCw } from "lucide-react";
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
		<div className="space-y-1.5 min-w-0">
			<div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
				<label
					htmlFor="doctor-snils-input"
					className="text-xs font-semibold text-[var(--ink)]"
				>
					СНИЛС врача
				</label>
				<span className="text-[11px] text-[var(--muted)]">
					Необязательно — нужен только для выгрузки в реестр
				</span>
			</div>

			<div className="flex items-center gap-2 min-w-0">
				<DenteInput
					id="doctor-snils-input"
					type="text"
					value={snils}
					onChange={(e) => setSnils(e.target.value)}
					placeholder="000-000-000 00"
					containerClassName="flex-1 min-w-0"
				/>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onValidate}
					className="shrink-0 max-md:min-h-[44px] max-md:h-11"
					data-testid="doctor-snils-validate-btn"
					leftIcon={isValidating ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--ink-muted)]" /> : undefined}
				>
					<span>{isValidating ? "Проверяем" : "Проверить"}</span>
				</DenteButton>
			</div>
		</div>
	);
};
