import React from "react";
import { CreditCard, FileText, History, Image as ImageIcon, MessageSquare } from "lucide-react";
import { type ClinicMode, type Dashboard, type StaffRole, rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../i18n";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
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
	const { t, formatMoney } = useClinicLocale();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveRole = userRole ?? selectedWorkspaceRole;
	const effectiveClinicMode =
		resolveClinicMode(clinicMode ?? dashboard?.clinicSettings?.profile?.mode) ?? storeClinicMode;
	const allowedViewSet = new Set<AppView>(
		getFilteredAppViews(effectiveRole, { clinicMode: effectiveClinicMode }),
	);
	const fmtOptionalRub = (value: number | null | undefined) =>
		typeof value === "number" && Number.isFinite(value)
			? formatMoney(rublesToKopecks(value))
			: "—";

	const handleNavigate = (hash: string) => {
		navigateClinicHash({ view: hash as AppView, preserveParams: true });
	};

	const tiles: TileItem[] = [
		{
			id: "visit",
			hash: "visit",
			label: t("nav.patientTileVisitAria"),
			title: t("nav.patientTileVisitTitle"),
			meta: t("nav.patientTileVisitMeta"),
			icon: <History aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "documents",
			hash: "documents",
			label: t("nav.patientTileDocsAria"),
			title: t("nav.patientTileDocsTitle"),
			meta: (activeUsableDocuments?.length ?? 0) > 0
				? t("nav.patientTileDocsMeta", { count: activeUsableDocuments?.length ?? 0 })
				: t("nav.patientTileDocsEmpty"),
			icon: <FileText aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "finance",
			hash: "finance",
			label: t("nav.patientTileFinanceAria"),
			title: t("nav.patientTileFinanceTitle"),
			meta:
				(dashboard?.billingSummary?.totalPaidRub ?? 0) === 0 &&
				(dashboard?.billingSummary?.totalDueRub ?? 0) === 0
					? t("nav.patientTileFinanceNoPayments")
					: (dashboard?.billingSummary?.totalDueRub ?? 0) === 0
						? t("nav.patientTileFinanceBalanceOnly", { due: fmtOptionalRub(0) })
						: t("nav.patientTileFinanceMeta", {
								paid: fmtOptionalRub(dashboard?.billingSummary?.totalPaidRub),
								due: fmtOptionalRub(dashboard?.billingSummary?.totalDueRub),
							}),
			icon: <CreditCard aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "communications",
			hash: "communications",
			label: t("nav.patientTileCommsAria"),
			title: t("nav.patientTileCommsTitle"),
			meta: (activeCommunicationTasks?.length ?? 0) > 0
				? t("nav.patientTileCommsMeta", { count: activeCommunicationTasks?.length ?? 0 })
				: t("nav.patientTileCommsEmpty"),
			icon: <MessageSquare aria-hidden="true" size={24} className="shrink-0" />,
		},
		{
			id: "imaging",
			hash: "imaging",
			label: t("nav.patientTileImagingAria"),
			title: t("nav.patientTileImagingTitle"),
			meta: (activeImagingStudies?.length ?? 0) > 0
				? t("nav.patientTileImagingMeta", { count: activeImagingStudies?.length ?? 0 })
				: t("nav.patientTileImagingEmpty"),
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
					className="clickable-card !h-auto !min-h-[44px] !p-3 min-w-0 !justify-start !text-start [&_span]:!whitespace-normal"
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
