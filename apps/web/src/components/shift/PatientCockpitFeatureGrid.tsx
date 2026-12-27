import React from "react";
import { CreditCard, FileText, History, Image as ImageIcon, MessageSquare } from "lucide-react";
import type { ClinicMode, Dashboard, StaffRole } from "@dental/shared";
import { money } from "../../AppHelpers";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
import { countLabel } from "../../lib/russianPlural";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { getFilteredAppViews, type AppView } from "../../utils/routeUtils";
import { DenteButton } from "../ui";

export interface PatientCockpitFeatureGridProps {
	readonly activeUsableDocuments: readonly unknown[];
	readonly dashboard?: Dashboard | null | undefined;
	readonly activeCommunicationTasks: readonly unknown[];
	readonly activeImagingStudies: readonly unknown[];
	readonly userRole?: StaffRole | undefined;
	readonly clinicMode?: ClinicMode | string | null | undefined;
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
	userRole,
	clinicMode,
}) => {
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveRole = userRole ?? selectedWorkspaceRole;
	const effectiveClinicMode =
		resolveClinicMode(clinicMode ?? dashboard?.clinicSettings?.profile?.mode) ?? storeClinicMode;
	const allowedViewSet = new Set<AppView>(
		getFilteredAppViews(effectiveRole, { clinicMode: effectiveClinicMode }),
	);

	const handleNavigate = (hash: string) => {
		navigateClinicHash({ view: hash as AppView, preserveParams: true });
	};

	const tiles: TileItem[] = [
		{
			id: "visit",
			hash: "visit",
			label: "Открыть медкарту и историю",
			title: "Медкарта / История",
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
			meta: `По клинике: ${money(dashboard?.billingSummary?.totalPaidRub)} · долг ${money(dashboard?.billingSummary?.totalDueRub)}`,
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
	].filter((tile) => allowedViewSet.has(tile.hash as AppView));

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
