import React from "react";
import { CreditCard, FileText, History, Image as ImageIcon, MessageSquare } from "lucide-react";
import type { Dashboard } from "@dental/shared";
import { money } from "../../AppHelpers";
import { countLabel } from "../../lib/russianPlural";
import { DenteButton } from "../ui";

export interface PatientCockpitFeatureGridProps {
	readonly activeUsableDocuments: readonly unknown[];
	readonly dashboard?: Dashboard | null | undefined;
	readonly activeCommunicationTasks: readonly unknown[];
	readonly activeImagingStudies: readonly unknown[];
}

interface TileItem {
	id: string;
	hash: string;
	label: string;
	title: string;
	meta: string;
	icon: React.ReactElement;
}

export const PatientCockpitFeatureGrid: React.FC<PatientCockpitFeatureGridProps> = ({
	activeUsableDocuments,
	dashboard,
	activeCommunicationTasks,
	activeImagingStudies,
}) => {
	const handleNavigate = (hash: string) => {
		window.location.hash = hash;
	};

	const tiles: TileItem[] = [
		{
			id: "visit",
			hash: "visit",
			label: "Открыть ЭМК и историю",
			title: "ЭМК / История",
			meta: "Приёмы и зубная карта",
			icon: <History aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "documents",
			hash: "documents",
			label: "Открыть документы",
			title: "Документы",
			meta: (activeUsableDocuments?.length ?? 0) > 0
				? `${countLabel(activeUsableDocuments?.length ?? 0, "документ", "документа", "документов")} по визиту`
				: "по визиту документов нет",
			icon: <FileText aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "finance",
			hash: "finance",
			label: "Открыть оплаты",
			title: "Оплаты",
			meta: `${money(dashboard?.billingSummary?.totalPaidRub)} · долг ${money(dashboard?.billingSummary?.totalDueRub)}`,
			icon: <CreditCard aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "communications",
			hash: "communications",
			label: "Открыть связь и задачи",
			title: "Связь",
			meta: (activeCommunicationTasks?.length ?? 0) > 0
				? countLabel(activeCommunicationTasks?.length ?? 0, "задача", "задачи", "задач")
				: "задач нет",
			icon: <MessageSquare aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "imaging",
			hash: "imaging",
			label: "Открыть снимки пациента",
			title: "Снимки",
			meta: (activeImagingStudies?.length ?? 0) > 0
				? countLabel(activeImagingStudies?.length ?? 0, "снимок", "снимка", "снимков")
				: "снимков нет",
			icon: <ImageIcon aria-hidden="true" size={24} className="shrink-0" />,
		},
	];

	return (
		<div className="patient-feature-grid" data-testid="patient-feature-grid">
			{tiles.map((tile) => (
				<DenteButton
					key={tile.id}
					type="button"
					variant="secondary"
					aria-label={tile.label}
					className="clickable-card !h-auto !min-h-[44px] !p-3 min-w-0 !justify-start !text-left [&_span]:!whitespace-normal"
					onClick={() => handleNavigate(tile.hash)}
				>
					{tile.icon}
					<div className="min-w-0 whitespace-normal">
						<h3 className="break-words leading-tight">{tile.title}</h3>
						<p className="tile-meta break-words leading-tight">{tile.meta}</p>
					</div>
				</DenteButton>
			))}
		</div>
	);
};
