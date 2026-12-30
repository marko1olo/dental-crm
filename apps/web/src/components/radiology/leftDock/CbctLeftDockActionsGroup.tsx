/**
 * CbctLeftDockActionsGroup.tsx — Действия дуги, импорта DICOM, настроек и сброса.
 */

import React from "react";
import { FolderOpen, RotateCcw, Settings, Spline } from "lucide-react";
import { DockTooltip, getToolBtnClass } from "../CbctColormapFlyout";
import { DenteButton } from "../../ui";

export interface CbctLeftDockActionsGroupProps {
	readonly showDentalArch?: boolean | undefined;
	readonly onToggleDentalArch?: (() => void) | undefined;
	readonly onOpenDicomFolder?: (() => void) | undefined;
	readonly onOpenSettings?: (() => void) | undefined;
	readonly onResetView?: (() => void) | undefined;
}

export const CbctLeftDockActionsGroup: React.FC<CbctLeftDockActionsGroupProps> = ({
	showDentalArch,
	onToggleDentalArch,
	onOpenDicomFolder,
	onOpenSettings,
	onResetView,
}) => {
	return (
		<div className="flex flex-col gap-0.5 items-center">
			{onToggleDentalArch && (
				<DockTooltip text="Показать или скрыть зубную дугу">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline
						onClick={onToggleDentalArch}
						className={getToolBtnClass(false)}
						title="Зубная дуга"
						data-testid="cbct-tool-arch"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<Spline className={`w-3.5 h-3.5 shrink-0 ${showDentalArch ? "text-[var(--palette-teal-300)]" : ""}`} />
							<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Дуга</span>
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
						title="Открыть DICOM"
						data-testid="cbct-tool-dicom"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<FolderOpen className="w-3.5 h-3.5 shrink-0" />
							<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Файлы</span>
						</span>
					</DenteButton>
				</DockTooltip>
			)}

			{onOpenSettings && (
				<DockTooltip text="Настройки КТ и профилей">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline
						onClick={onOpenSettings}
						className={getToolBtnClass(false)}
						title="Настройки КТ"
						data-testid="cbct-tool-settings"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<Settings className="w-3.5 h-3.5 shrink-0" />
							<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Опции</span>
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
						data-testid="cbct-tool-reset"
					>
						<span className="flex flex-col items-center justify-center gap-0.5 leading-none text-center">
							<RotateCcw className="w-3.5 h-3.5 shrink-0" />
							<span className="text-[10.5px] leading-none font-medium whitespace-nowrap">Сброс</span>
						</span>
					</DenteButton>
				</DockTooltip>
			)}
		</div>
	);
};
