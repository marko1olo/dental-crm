/**
 * CbctLeftDockActionsGroup.tsx — Действия дуги, импорта DICOM и сброса (Мандат 8b).
 */

import React from "react";
import { FolderOpen, RotateCcw } from "lucide-react";
import { DentalPanoramicArch } from "../../icons/DentalIcons";
import { DockTooltip, getToolBtnClass } from "../CbctColormapFlyout";
import { DenteButton } from "../../ui";

export interface CbctLeftDockActionsGroupProps {
	readonly showDentalArch?: boolean | undefined;
	readonly onToggleDentalArch?: (() => void) | undefined;
	readonly onOpenDicomFolder?: (() => void) | undefined;
	readonly onResetView?: (() => void) | undefined;
}

export const CbctLeftDockActionsGroup: React.FC<CbctLeftDockActionsGroupProps> = ({
	showDentalArch,
	onToggleDentalArch,
	onOpenDicomFolder,
	onResetView,
}) => {
	return (
		<div className="flex flex-col gap-1 items-center">
			{onToggleDentalArch && (
				<DockTooltip text="Зубная дуга (Панорама)">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline
						onClick={onToggleDentalArch}
						className={getToolBtnClass(Boolean(showDentalArch))}
						title="Зубная дуга"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<DentalPanoramicArch className="w-3.5 h-3.5 shrink-0" />
							<span className="text-[9px] leading-none font-medium">Дуга</span>
						</span>
					</DenteButton>
				</DockTooltip>
			)}

			{onOpenDicomFolder && (
				<DockTooltip text="Открыть папку DICOM">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline
						onClick={onOpenDicomFolder}
						className={getToolBtnClass(false)}
						title="Импорт снимков"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<FolderOpen className="w-3.5 h-3.5 shrink-0" />
							<span className="text-[9px] leading-none font-medium">DICOM</span>
						</span>
					</DenteButton>
				</DockTooltip>
			)}

			{onResetView && (
				<DockTooltip text="Сбросить масштаб и положение">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline
						onClick={onResetView}
						className={getToolBtnClass(false)}
						title="Сброс вида"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<RotateCcw className="w-3.5 h-3.5 shrink-0" />
							<span className="text-[9px] leading-none font-medium">Сброс</span>
						</span>
					</DenteButton>
				</DockTooltip>
			)}
		</div>
	);
};
