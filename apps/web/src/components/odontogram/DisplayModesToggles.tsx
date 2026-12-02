import type { OdontogramViewMode } from "@dental/shared";
import { Activity, Eye, EyeOff } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui";

export interface DisplayModesTogglesProps {
	readonly showWisdomTeeth: boolean;
	readonly setShowWisdomTeeth: React.Dispatch<React.SetStateAction<boolean>>;
	readonly activeMode: OdontogramViewMode;
	readonly showPulpAndCanals: boolean;
	readonly setShowPulpAndCanals: React.Dispatch<React.SetStateAction<boolean>>;
}

export const DisplayModesToggles: React.FC<DisplayModesTogglesProps> = ({
	showWisdomTeeth,
	setShowWisdomTeeth,
	activeMode,
	showPulpAndCanals,
	setShowPulpAndCanals,
}) => {
	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setShowWisdomTeeth((prev) => !prev)}
				className={`!h-auto min-h-[36px] max-md:min-h-[44px] !w-full !justify-between !text-left !whitespace-normal !px-2.5 !py-1.5 ${
					showWisdomTeeth
						? "!bg-[var(--teal-surface)] !border-[var(--primary)]/40"
						: ""
				}`}
				title="Скрыть или показать третьи моляры (18, 28, 38, 48) на схеме"
				data-testid="btn-odontogram-wisdom-visibility"
			>
				<span className="flex items-center gap-2.5 min-w-0">
					{showWisdomTeeth ? (
						<Eye className="w-4 h-4 shrink-0 text-[var(--primary)]" />
					) : (
						<EyeOff className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />
					)}
					<div className="flex flex-col text-left min-w-0">
						<span className="font-bold text-xs leading-tight text-[var(--ink)]">
							Показ зубов мудрости (8-ки)
						</span>
						<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
							Отображение 18, 28, 38, 48 на схеме
						</span>
					</div>
				</span>
				<span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] shrink-0 ml-2 border border-[var(--line)]">
					{showWisdomTeeth ? "ВКЛ" : "ВЫКЛ"}
				</span>
			</DenteButton>

			{activeMode === "anatomical_svg" && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setShowPulpAndCanals((prev) => !prev)}
					className={`!h-auto min-h-[36px] max-md:min-h-[44px] !w-full !justify-between !text-left !whitespace-normal !px-2.5 !py-1.5 ${
						showPulpAndCanals
							? "!bg-[var(--teal-surface)] !border-[var(--primary)]/40"
							: ""
					}`}
					title="Рентген-прозрачность эмали для просмотра корневых каналов и пульпы"
					data-testid="btn-odontogram-pulp-canals"
				>
					<span className="flex items-center gap-2.5 min-w-0">
						<Activity
							className={`w-4 h-4 shrink-0 ${showPulpAndCanals ? "text-[var(--primary)]" : "text-[var(--ink-muted)]"}`}
						/>
						<div className="flex flex-col text-left min-w-0">
							<span className="font-bold text-xs leading-tight text-[var(--ink)]">
								Каналы и пульпа
							</span>
							<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
								Рентген-прозрачность эмали для эндодонтии
							</span>
						</div>
					</span>
					<span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] shrink-0 ml-2 border border-[var(--line)]">
						{showPulpAndCanals ? "ВКЛ" : "ВЫКЛ"}
					</span>
				</DenteButton>
			)}
		</>
	);
};
