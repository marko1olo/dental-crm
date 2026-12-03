/**
 * apps/web/src/components/odontogram/AiAnalysisMenuButtons.tsx
 *
 * Consolidated AI, Imaging & Outpatient Clinical Analysis Menu Actions.
 * Replaces fragmented micro-wrappers per Mandate 8b & Mandate 8ap.
 * Strictly 0% third-party commercial brand names (pure semantic domain language).
 */

import { Printer, Sparkles, Stethoscope } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui";
import { triggerOdontogramPrint } from "./print/triggerOdontogramPrint";

export interface AiAnalysisMenuButtonsProps {
	readonly isSmartOpgOpen?: boolean | undefined;
	readonly setIsSmartOpgOpen?: ((open: boolean) => void) | undefined;
	readonly isOrthoCephOpen?: boolean | undefined;
	readonly setIsOrthoCephOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly onOpenPediatricModal?: (() => void) | undefined;
	readonly onLoadRadiologyAiReport?: (() => void) | undefined;
	readonly radiologyAiLoading?: boolean | undefined;
	readonly onPrintOdontogramA4?: (() => void) | undefined;
	readonly onCloseMenu: () => void;
}

export const AiAnalysisMenuButtons: React.FC<AiAnalysisMenuButtonsProps> = ({
	isSmartOpgOpen,
	setIsSmartOpgOpen,
	isOrthoCephOpen,
	setIsOrthoCephOpen,
	onOpenPediatricModal,
	onLoadRadiologyAiReport,
	radiologyAiLoading,
	onPrintOdontogramA4,
	onCloseMenu,
}) => {
	const itemCls =
		"!h-auto min-h-[44px] sm:min-h-[38px] !w-full !justify-start !text-left !whitespace-normal !px-2.5 !py-1.5";

	return (
		<>
			{setIsSmartOpgOpen && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						setIsSmartOpgOpen(true);
						onCloseMenu();
					}}
					className={`${itemCls} ${isSmartOpgOpen ? "!bg-[var(--teal-surface)] !border-[var(--primary)]/40" : ""}`}
					title="Умный анализ ОПТГ: разметка 32 зубов, детекция патологий"
					data-testid="btn-open-smart-opg"
					leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
				>
					<div className="flex flex-col min-w-0">
						<span className="font-bold text-xs leading-tight text-[var(--ink)]">
							Панорама ОПТГ AI
						</span>
						<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
							ИИ-разметка 32 зубов, детекция патологий
						</span>
					</div>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => {
					setIsOrthoCephOpen((prev) => !prev);
					onCloseMenu();
				}}
				className={`${itemCls} ${isOrthoCephOpen ? "!bg-[var(--teal-surface)] !border-[var(--primary)]/40" : ""}`}
				title="Цефалометрия ТРГ: анализ Штайнера, Твида, Wits"
				data-testid="btn-open-ortho-ceph"
				leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
			>
				<div className="flex flex-col min-w-0">
					<span className="font-bold text-xs leading-tight text-[var(--ink)]">
						Цефалометрия ТРГ
					</span>
					<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
						Углы SNA/SNB/ANB, Wits, Штайнер и Твид
					</span>
				</div>
			</DenteButton>

			{onOpenPediatricModal && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						onOpenPediatricModal();
						onCloseMenu();
					}}
					className={itemCls}
					title="Сменный прикус: сроки прорезывания, стадии резорбции"
					data-testid="btn-more-menu-pediatric"
					leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
				>
					<div className="flex flex-col min-w-0">
						<span className="font-bold text-xs leading-tight text-[var(--ink)]">
							Сменный прикус
						</span>
						<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
							Сроки прорезывания и резорбция корней
						</span>
					</div>
				</DenteButton>
			)}

			{onLoadRadiologyAiReport && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={Boolean(radiologyAiLoading)}
					onClick={() => {
						onLoadRadiologyAiReport();
						onCloseMenu();
					}}
					disabled={radiologyAiLoading}
					className={itemCls}
					title="Загрузить радиологический ИИ-отчёт КЛКТ / ОПТГ"
					data-testid="btn-more-menu-radiology-ai"
					leftIcon={<Stethoscope className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
				>
					<div className="flex flex-col min-w-0">
						<span className="font-bold text-xs leading-tight text-[var(--ink)]">
							{radiologyAiLoading ? "Загрузка отчёта..." : "Радиологический ИИ-отчёт"}
						</span>
						<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
							ИИ-анализ снимков КЛКТ и ОПТГ
						</span>
					</div>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => {
					onCloseMenu();
					triggerOdontogramPrint(onPrintOdontogramA4);
				}}
				className={itemCls}
				title="Распечатать графическую одонтограмму на лист A4"
				data-testid="print-odontogram-a4-btn"
				leftIcon={<Printer className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
			>
				<div className="flex flex-col min-w-0">
					<span className="font-bold text-xs leading-tight text-[var(--ink)]">
						Печать зубной формулы (А4)
					</span>
					<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
						Схема для амбулаторной карты
					</span>
				</div>
			</DenteButton>
		</>
	);
};
