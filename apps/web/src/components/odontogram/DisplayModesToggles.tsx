import type { OdontogramViewMode } from "@dental/shared";
import { Activity, Box, Eye, EyeOff, Waves } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui";
import {
	useOdontogram3dDisplayStore,
	type OdontogramRenderMode,
} from "./gate0/hybrid3d";

export interface DisplayModesTogglesProps {
	readonly showWisdomTeeth: boolean;
	readonly setShowWisdomTeeth: React.Dispatch<React.SetStateAction<boolean>>;
	readonly activeMode: OdontogramViewMode;
	readonly showPulpAndCanals: boolean;
	readonly setShowPulpAndCanals: React.Dispatch<React.SetStateAction<boolean>>;
	readonly renderMode?: OdontogramRenderMode | undefined;
	readonly onToggleRenderMode?: (() => void) | undefined;
	readonly showGingivalMargin?: boolean | undefined;
	readonly onToggleGingivalMargin?: (() => void) | undefined;
}

export const DisplayModesToggles: React.FC<DisplayModesTogglesProps> = ({
	showWisdomTeeth,
	setShowWisdomTeeth,
	activeMode,
	showPulpAndCanals,
	setShowPulpAndCanals,
	renderMode: renderModeProp,
	onToggleRenderMode,
	showGingivalMargin: showGingivalMarginProp,
	onToggleGingivalMargin,
}) => {
	const storeRenderMode = useOdontogram3dDisplayStore((s) => s.renderMode);
	const toggleStoreRenderMode = useOdontogram3dDisplayStore((s) => s.toggleRenderMode);
	const storeShowGingivalMargin = useOdontogram3dDisplayStore((s) => s.showGingivalMargin);
	const toggleStoreGingivalMargin = useOdontogram3dDisplayStore((s) => s.toggleGingivalMargin);

	const effectiveRenderMode = renderModeProp ?? storeRenderMode;
	const effectiveShowGingival = showGingivalMarginProp ?? storeShowGingivalMargin;
	const handleRenderModeToggle = onToggleRenderMode ?? toggleStoreRenderMode;
	const handleGingivalToggle = onToggleGingivalMargin ?? toggleStoreGingivalMargin;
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
						<Eye className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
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
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleRenderModeToggle}
						className={`!h-auto min-h-[36px] max-md:min-h-[44px] !w-full !justify-between !text-left !whitespace-normal !px-2.5 !py-1.5 ${
							effectiveRenderMode === "raster3d"
								? "!bg-[var(--teal-surface)] !border-[var(--primary)]/40"
								: ""
						}`}
						title="Переключить отображение зубов между объёмным 3D и векторной схемой"
						data-testid="btn-odontogram-render-mode"
					>
						<span className="flex items-center gap-2.5 min-w-0">
							<Box
								className={`w-4 h-4 shrink-0 ${effectiveRenderMode === "raster3d" ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
							/>
							<div className="flex flex-col text-left min-w-0">
								<span className="font-bold text-xs leading-tight text-[var(--ink)]">
									Объёмный 3D-вид зубов
								</span>
								<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
									Объёмная анатомия или векторная схема
								</span>
							</div>
						</span>
						<span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] shrink-0 ml-2 border border-[var(--line)]">
							{effectiveRenderMode === "raster3d" ? "3D" : "Вектор"}
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleGingivalToggle}
						className={`!h-auto min-h-[36px] max-md:min-h-[44px] !w-full !justify-between !text-left !whitespace-normal !px-2.5 !py-1.5 ${
							effectiveShowGingival
								? "!bg-[var(--teal-surface)] !border-[var(--primary)]/40"
								: ""
						}`}
						title="Показать или скрыть динамическую линию десневого края с учётом рецессии"
						data-testid="btn-odontogram-gingival-margin"
					>
						<span className="flex items-center gap-2.5 min-w-0">
							<Waves
								className={`w-4 h-4 shrink-0 ${effectiveShowGingival ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
							/>
							<div className="flex flex-col text-left min-w-0">
								<span className="font-bold text-xs leading-tight text-[var(--ink)]">
									Десневая линия
								</span>
								<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
									Контур десны с реакцией на рецессию и импланты
								</span>
							</div>
						</span>
						<span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] shrink-0 ml-2 border border-[var(--line)]">
							{effectiveShowGingival ? "ВКЛ" : "ВЫКЛ"}
						</span>
					</DenteButton>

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
								className={`w-4 h-4 shrink-0 ${showPulpAndCanals ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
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
				</>
			)}
		</>
	);
};
