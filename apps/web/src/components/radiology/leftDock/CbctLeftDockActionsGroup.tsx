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
						onClick={onToggleDentalArch}
						className={`px-0 ${getToolBtnClass(Boolean(showDentalArch))}`}
						title="Зубная дуга"
					>
						<DentalPanoramicArch className="w-4 h-4" />
					</DenteButton>
				</DockTooltip>
			)}

			{onOpenDicomFolder && (
				<DockTooltip text="Открыть папку DICOM">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onOpenDicomFolder}
						className={`px-0 ${getToolBtnClass(false)}`}
						title="Импорт снимков"
					>
						<FolderOpen className="w-4 h-4" />
					</DenteButton>
				</DockTooltip>
			)}

			{onResetView && (
				<DockTooltip text="Сбросить масштаб и положение">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onResetView}
						className={`px-0 ${getToolBtnClass(false)}`}
						title="Сброс вида"
					>
						<RotateCcw className="w-4 h-4" />
					</DenteButton>
				</DockTooltip>
			)}
		</div>
	);
};
