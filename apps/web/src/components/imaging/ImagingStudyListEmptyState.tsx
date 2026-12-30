import type React from "react";
import { countLabel } from "../../AppHelpers.js";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { DenteButton, DenteEmptyState } from "../ui";
import { KIND_LABELS } from "./imagingStudyListConstants.js";
import type { ImagingStudy } from "./types.js";

export interface ImagingStudyListEmptyStateProps {
	activePatient?: { fullName?: string; name?: string } | null | undefined;
	activeImagingStudies: ImagingStudy[];
	effectiveToothFilter: string;
	imagingKindFilter: string;
	imagingKindLabels: Record<string, string>;
	onClearToothFilter: () => void;
	onClearKindFilter: () => void;
}

export const ImagingStudyListEmptyState: React.FC<
	ImagingStudyListEmptyStateProps
> = ({
	activePatient,
	activeImagingStudies,
	effectiveToothFilter,
	imagingKindFilter,
	imagingKindLabels,
	onClearToothFilter,
	onClearKindFilter,
}) => {
	if (!activePatient) {
		return (
			<DenteEmptyState
				illustration="imaging"
				compact
				title="Пациент не выбран"
				description="Лента показывает снимки того пациента, который назван в шапке экрана. Выберите пациента в картотеке или откройте приём — снимки подтянутся сами."
			/>
		);
	}

	if (activeImagingStudies?.length > 0 && effectiveToothFilter !== "all") {
		return (
			<DenteEmptyState
				illustration="imaging"
				compact
				title={`Снимков для зуба #${effectiveToothFilter} у пациента нет`}
				description={`В карте пациента есть ${countLabel(activeImagingStudies?.length, "снимок", "снимка", "снимков")} для других зубов.`}
			>
				<div className="flex flex-col gap-1.5 w-full pt-1">
					<DenteButton
						variant="primary"
						size="sm"
						type="button"
						onClick={() => {
							emitClinicEvent("radiology:open-rvg", { toothCode: effectiveToothFilter });
						}}
					>
						Сделать снимок зуба #{effectiveToothFilter}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={onClearToothFilter}
					>
						Показать все зубы
					</DenteButton>
				</div>
			</DenteEmptyState>
		);
	}

	if (activeImagingStudies?.length > 0 && imagingKindFilter !== "all") {
		const kindTitle =
			KIND_LABELS[imagingKindFilter] ??
			imagingKindLabels?.[imagingKindFilter] ??
			imagingKindFilter;
		return (
			<DenteEmptyState
				illustration="imaging"
				compact
				title={`Снимков типа «${kindTitle}» у пациента нет`}
				description={`Их скрыл фильтр типа: у пациента ${countLabel(activeImagingStudies?.length, "снимок", "снимка", "снимков")} других типов.`}
				actionLabel="Показать все снимки"
				onAction={onClearKindFilter}
			/>
		);
	}

	return (
		<DenteEmptyState
			illustration="imaging"
			compact
			title="У выбранного пациента нет рентгеновских снимков"
			description="Загрузите снимки пациента (рентген, КЛКТ, панорамный снимок или фото) через кнопку «Загрузить» или перетащите файл на холст."
		/>
	);
};
