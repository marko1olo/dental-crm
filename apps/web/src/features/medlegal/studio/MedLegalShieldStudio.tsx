import React, { useEffect, useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { DenteSegmented } from "../../../components/ui";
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
}

export const MedLegalShieldStudio: React.FC<MedLegalShieldStudioProps> = ({
	userRole,
	clinicMode,
	patients: propPatients,
	initialPatientId,
	initialTab = "risks",
	onOpenPatientCard,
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
			className="space-y-3 sm:space-y-4 min-w-0 max-md:pb-28"
			data-testid="medlegal-shield-studio"
			aria-label="Юридический щит и проверки"
		>
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="flex items-start gap-2.5 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-surface)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
						<ShieldCheck className="w-5 h-5" />
					</div>
					<div className="min-w-0">
						<h2 className="m-0 text-base sm:text-lg font-semibold text-[var(--ink)]">
							Юридический щит и проверки
						</h2>
						<p className="m-0 text-xs text-[var(--ink-muted)] hidden sm:block">
							Контроль полноты медкарт, архив проверок, гарантии, налоговые справки и защита данных
						</p>
					</div>
				</div>
			</div>

			<DenteSegmented<MedLegalStudioTabId>
				value={activeTab}
				onChange={setActiveTab}
				fullWidth
				className="[&>button]:max-sm:px-2 [&>button]:max-sm:text-[12px]"
				options={[
					{ value: "risks", label: "Риски смены", shortLabel: "Риски" },
					{ value: "claims_vault", label: "Сейф и копии", shortLabel: "Сейф" },
					{ value: "warranties", label: "Гарантии", shortLabel: "Гарантия" },
					{ value: "tax_gateways", label: "Налоги и очереди", shortLabel: "Налоги" },
					{ value: "compliance_vkk", label: "Защита данных", shortLabel: "Данные" },
				]}
			/>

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
