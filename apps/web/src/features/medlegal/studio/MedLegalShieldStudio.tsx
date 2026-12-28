import React, { useEffect, useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { DenteSegmented, DenteSelect } from "../../../components/ui";
import { useAppStore } from "../../../store/appStore";
import { canAccessMedLegalShield } from "../medlegalSchemas";
import {
	MedLegalClaimsAndVaultTab,
	type StudioPatientOption,
} from "./MedLegalClaimsAndVaultTab";
import { MedLegalComplianceAndVkkTab } from "./MedLegalComplianceAndVkkTab";
import { MedLegalRisksTab } from "./MedLegalRisksTab";
import { MedLegalTaxAndGatewaysTab } from "./MedLegalTaxAndGatewaysTab";
import { MedLegalWarrantiesTab } from "./MedLegalWarrantiesTab";

export type MedLegalStudioTabId =
	| "risks"
	| "claims_vault"
	| "warranties"
	| "tax_gateways"
	| "compliance_vkk";

export interface MedLegalShieldStudioProps {
	readonly userRole?: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly patients?: readonly StudioPatientOption[] | undefined;
	readonly initialPatientId?: string | undefined;
	readonly initialTab?: MedLegalStudioTabId | undefined;
	readonly onOpenPatientCard?: ((patientId: string) => void) | undefined;
	readonly hideHeader?: boolean | undefined;
}

const MEDLEGAL_STUDIO_TABS: readonly {
	readonly value: MedLegalStudioTabId;
	readonly label: string;
	readonly shortLabel?: string | undefined;
}[] = [
	{ value: "risks", label: "Риски смены", shortLabel: "Риски" },
	{ value: "claims_vault", label: "Сейф и копии", shortLabel: "Сейф" },
	{ value: "warranties", label: "Гарантии" },
	{ value: "tax_gateways", label: "Налоги и очереди", shortLabel: "Налоги" },
	{ value: "compliance_vkk", label: "Защита данных", shortLabel: "Данные" },
];

export const MedLegalShieldStudio: React.FC<MedLegalShieldStudioProps> = ({
	userRole,
	clinicMode,
	patients: propPatients,
	initialPatientId,
	initialTab = "risks",
	onOpenPatientCard,
	hideHeader = false,
}) => {
	const [activeTab, setActiveTab] = useState<MedLegalStudioTabId>(initialTab);
	const storePatients = useAppStore((s) => s.dashboard?.patients);

	useEffect(() => {
		setActiveTab(initialTab);
	}, [initialTab]);

	const patients = useMemo<readonly StudioPatientOption[]>(() => {
		if (propPatients && propPatients.length > 0) return propPatients;
		if (!Array.isArray(storePatients)) return [];
		return storePatients.map((p) => ({ id: p.id, fullName: p.fullName }));
	}, [propPatients, storePatients]);

	if (!canAccessMedLegalShield(userRole, clinicMode)) {
		return null;
	}

	return (
		<section
			className="space-y-2 sm:space-y-2.5 min-w-0 max-md:pb-28"
			data-testid="medlegal-shield-studio"
			aria-label="Юридический щит и проверки"
		>
			{hideHeader ? (
				<h2 className="sr-only">Юридический щит и проверки</h2>
			) : (
				<div className="flex items-center gap-2 min-w-0">
					<div className="w-7 h-7 rounded-lg bg-[var(--teal-surface)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
						<ShieldCheck className="w-4 h-4" />
					</div>
					<h2 className="m-0 text-sm sm:text-base font-semibold text-[var(--ink)] truncate">
						Юридический щит и проверки
					</h2>
				</div>
			)}

			<div className="hidden md:block">
				<DenteSegmented<MedLegalStudioTabId>
					value={activeTab}
					onChange={setActiveTab}
					fullWidth
					options={MEDLEGAL_STUDIO_TABS}
				/>
			</div>
			<div className="md:hidden">
				<DenteSelect
					testId="medlegal-mobile-tab-select"
					ariaLabel="Раздел юридического щита"
					value={activeTab}
					onChange={(next) => {
						const matched = MEDLEGAL_STUDIO_TABS.find((t) => t.value === next);
						if (matched) setActiveTab(matched.value);
					}}
					options={MEDLEGAL_STUDIO_TABS.map((t) => ({
						value: t.value,
						label: t.label,
					}))}
				/>
			</div>

			{activeTab === "risks" ? (
				<MedLegalRisksTab
					patients={patients}
					onOpenPatientCard={onOpenPatientCard}
				/>
			) : null}
			{activeTab === "claims_vault" ? (
				<MedLegalClaimsAndVaultTab
					patients={patients}
					initialPatientId={initialPatientId}
				/>
			) : null}
			{activeTab === "warranties" ? (
				<MedLegalWarrantiesTab
					patients={patients}
					initialPatientId={initialPatientId}
				/>
			) : null}
			{activeTab === "tax_gateways" ? (
				<MedLegalTaxAndGatewaysTab
					patients={patients}
					initialPatientId={initialPatientId}
				/>
			) : null}
			{activeTab === "compliance_vkk" ? <MedLegalComplianceAndVkkTab /> : null}
		</section>
	);
};
