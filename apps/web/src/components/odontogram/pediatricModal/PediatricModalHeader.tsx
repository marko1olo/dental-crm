import React from "react";
import { DenteSegmented } from "../../ui";
import type { ModalTab } from "./types";

export interface PediatricModalHeaderProps {
	activeTab: ModalTab;
	onTabChange: (tab: ModalTab) => void;
}

/**
 * Навигационные табы детского модального окна прикуса. Заголовок, подзаголовок
 * и единственный [X] рендерит ResponsiveModalSurface — здесь только таб-бар.
 */
export const PediatricModalHeader: React.FC<PediatricModalHeaderProps> = ({
	activeTab,
	onTabChange,
}) => {
	return (
		<div className="w-full overflow-x-auto no-scrollbar">
			<DenteSegmented<ModalTab>
				size="sm"
				value={activeTab}
				onChange={onTabChange}
				ariaLabel="Разделы детского прикуса"
				options={[
					{
						value: "timeline",
						label: "Сроки смены (6–12 лет)",
						shortLabel: "Сроки смены",
					},
					{
						value: "cariogram",
						label: "Cariogram (Риск кариеса)",
						shortLabel: "Cariogram",
					},
					{
						value: "resorption",
						label: "Резорбция корней (0–100%)",
						shortLabel: "Резорбция",
					},
					{
						value: "frankl",
						label: "Шкала Frankl",
					},
				]}
			/>
		</div>
	);
};
