import React from "react";
import { Smile } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSelect } from "../../ui/DenteSelect";

export interface SplitCatalogToothQuickBarProps {
	readonly selectedTooth: number | null;
	readonly onSelectTooth: (tooth: number | null) => void;
}

const COMMON_TEETH = [
	11, 12, 16, 21, 22, 26,
	36, 31, 41, 46,
];

export const SplitCatalogToothQuickBar: React.FC<SplitCatalogToothQuickBarProps> = ({
	selectedTooth,
	onSelectTooth,
}) => {
	return (
		<div className="split-catalog-tooth-bar" data-testid="split-catalog-tooth-bar">
			<div className="split-catalog-tooth-label">
				<Smile size={13} className="split-catalog-tooth-icon" />
				<span>Целевой зуб:</span>
			</div>
			<div className="split-catalog-tooth-chips">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onSelectTooth(null)}
					className={`split-tooth-chip sm:!h-7 ${selectedTooth === null ? "active !bg-[var(--primary-soft)] !text-[var(--primary-text)] !border-[var(--primary)]" : ""}`}
					data-testid="tooth-chip-none"
					title="Без привязки к конкретному зубу (общая манипуляция)"
				>
					Общее
				</DenteButton>
				{COMMON_TEETH.map((tooth) => (
					<DenteButton
						key={tooth}
						variant="secondary"
						size="sm"
						onClick={() => onSelectTooth(selectedTooth === tooth ? null : tooth)}
						className={`split-tooth-chip sm:!h-7 ${selectedTooth === tooth ? "active !bg-[var(--primary-soft)] !text-[var(--primary-text)] !border-[var(--primary)]" : ""}`}
						data-testid={`tooth-chip-${tooth}`}
					>
						{tooth}
					</DenteButton>
				))}
				<DenteSelect
					testId="tooth-select-dropdown"
					ariaLabel="Выбрать любой зуб FDI"
					placeholder="Другой зуб..."
					searchable
					value={selectedTooth ? String(selectedTooth) : ""}
					options={[
						...[11, 12, 13, 14, 15, 16, 17, 18],
						...[21, 22, 23, 24, 25, 26, 27, 28],
						...[31, 32, 33, 34, 35, 36, 37, 38],
						...[41, 42, 43, 44, 45, 46, 47, 48],
					].map((t) => ({ value: String(t), label: `Зуб ${t}` }))}
					onChange={(val) => onSelectTooth(val ? Number(val) : null)}
					className="split-tooth-select min-w-[140px]"
				/>
			</div>
		</div>
	);
};
