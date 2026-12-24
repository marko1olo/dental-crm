import { Activity, Stethoscope } from "lucide-react";
import React from "react";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui";

export interface ClinicalExamButtonsProps {
	readonly onTogglePerio?: (() => void) | undefined;
	readonly isPerioOpen?: boolean | undefined;
	readonly selectedTeeth?: number[] | undefined;
	readonly isPediatricEffective: boolean;
	readonly setContextDrawerTooth: (tooth: number) => void;
	readonly onCloseMenu: () => void;
}

export const ClinicalExamButtons: React.FC<ClinicalExamButtonsProps> = ({
	onTogglePerio,
	isPerioOpen,
	selectedTeeth,
	setContextDrawerTooth,
	onCloseMenu,
}) => {
	const itemCls =
		"!h-auto min-h-[44px] sm:min-h-[38px] !w-full !justify-start !text-left !whitespace-normal !px-2.5 !py-1.5";

	const handleOpenToothCard = () => {
		const firstSelected = selectedTeeth?.[0];
		if (firstSelected === undefined) {
			showToast("Выберите зуб на зубной формуле, чтобы открыть его карточку", "info", 3000);
			onCloseMenu();
			return;
		}
		setContextDrawerTooth(firstSelected);
		onCloseMenu();
	};

	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => {
					onTogglePerio?.();
					onCloseMenu();
				}}
				className={`${itemCls} ${isPerioOpen ? "!bg-[var(--teal-surface)] !border-[var(--primary)]/50" : ""}`}
				title="Пародонтологическая карта"
				data-testid="btn-open-perio-chart"
				leftIcon={<Activity className="w-4 h-4 text-[var(--primary)] shrink-0" />}
			>
				<div className="flex flex-col min-w-0">
					<span className="font-bold text-xs leading-tight text-[var(--ink)]">
						Пародонтограмма
					</span>
					<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
						6 точек зондирования, OHI-S и CPITN
					</span>
				</div>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleOpenToothCard}
				className={itemCls}
				title="Открыть подробную карточку зуба"
				data-testid="more-menu-tooth-card"
				leftIcon={<Stethoscope
					className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0"
				/>}
			>
				<div className="flex flex-col min-w-0">
					<span className="font-bold text-xs leading-tight text-[var(--ink)]">
						Детальная карточка зуба
					</span>
					<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
						Поверхности (MODVL), каналы и протокол
					</span>
				</div>
			</DenteButton>
		</>
	);
};
