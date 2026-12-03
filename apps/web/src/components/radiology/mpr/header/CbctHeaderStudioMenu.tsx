/**
 * CbctHeaderStudioMenu.tsx — Выпадающее меню дополнительных инструментов студии (Мандат 8b).
 */

import React from "react";
import { MoreHorizontal, RotateCcw, Ruler, Spline } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface CbctHeaderStudioMenuProps {
	readonly isStudioMenuOpen: boolean;
	readonly setIsStudioMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly studioMenuRef: React.RefObject<HTMLDivElement | null>;
	readonly handleResetAll: () => void;
	readonly handleAutoDetectArch: () => void;
	readonly showDentalArch: boolean;
	readonly setShowDentalArch: React.Dispatch<React.SetStateAction<boolean>>;
	readonly showEdgeRulers?: boolean | undefined;
	readonly setShowEdgeRulers?: React.Dispatch<React.SetStateAction<boolean>> | undefined;
}

export const CbctHeaderStudioMenu: React.FC<CbctHeaderStudioMenuProps> = ({
	isStudioMenuOpen,
	setIsStudioMenuOpen,
	studioMenuRef,
	handleResetAll,
	handleAutoDetectArch,
	showDentalArch,
	setShowDentalArch,
	showEdgeRulers,
	setShowEdgeRulers,
}) => {
	return (
		<div className="relative" ref={studioMenuRef}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => setIsStudioMenuOpen((prev) => !prev)}
				className="w-8 h-8 px-0 shadow-none"
				title="Дополнительные опции"
			>
				<MoreHorizontal className="w-4 h-4" />
			</DenteButton>

			{isStudioMenuOpen && (
				<div className="absolute right-0 top-10 z-50 w-56 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] p-1.5 shadow-xl text-xs flex flex-col gap-1">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							handleAutoDetectArch();
							setIsStudioMenuOpen(false);
						}}
						className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
						leftIcon={<Spline className="w-4 h-4 text-[var(--primary)]" />}
					>
						<span>Автоопределение зубной дуги</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							setShowDentalArch((prev) => !prev);
							setIsStudioMenuOpen(false);
						}}
						className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
					>
						<span className="w-4 h-4 text-center font-bold text-[var(--primary)]">∩</span>
						<span>{showDentalArch ? "Скрыть зубную дугу" : "Показать зубную дугу"}</span>
					</DenteButton>

					{setShowEdgeRulers && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								setShowEdgeRulers((prev) => !prev);
								setIsStudioMenuOpen(false);
							}}
							className="w-full justify-start gap-2 px-2.5 py-1.5 text-left text-[var(--text)] hover:bg-[var(--paper)]"
							leftIcon={<Ruler className="w-4 h-4 text-[var(--warning,orange)]" />}
						>
							<span>{showEdgeRulers ? "Скрыть шкалы по краям" : "Показать шкалы по краям"}</span>
						</DenteButton>
					)}

					<div className="h-px bg-[var(--line)] my-0.5" />

					<DenteButton
						type="button"
						variant="destructive-ghost"
						size="sm"
						onClick={() => {
							handleResetAll();
							setIsStudioMenuOpen(false);
						}}
						className="w-full justify-start gap-2 px-2.5 py-1.5 text-left"
						leftIcon={<RotateCcw className="w-4 h-4" />}
					>
						<span>Сбросить все настройки</span>
					</DenteButton>
				</div>
			)}
		</div>
	);
};
