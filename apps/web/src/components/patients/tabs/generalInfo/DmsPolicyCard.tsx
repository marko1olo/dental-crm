import React, { useEffect, useState } from "react";
import { Shield } from "lucide-react";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { fetchInsuranceContractsApi } from "../../../../services/patientsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { DenteButton, DenteInput } from "../../../ui";
import { POPULAR_DMS_COMPANIES } from "./constants";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";
import { useModalOrchestratorStore } from "../../../../store/modalOrchestratorStore";

interface DmsPolicyCardProps {
	patient?: PatientGeneralInfo | null | undefined;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
	disabled?: boolean | undefined;
	onOpenDmsLetters?: (() => void) | undefined;
}

export const DmsPolicyCard: React.FC<DmsPolicyCardProps> = ({
	patient, onUpdatePatient, disabled = false, onOpenDmsLetters,
}) => {
	const [contracts, setContracts] = useState<Array<{ id: string; companyName: string; insurerKey?: string | undefined }>>([]);

	useEffect(() => {
		let isMounted = true;
		void (async () => {
			try {
				const list = await fetchInsuranceContractsApi();
				if (!isMounted) return;
				setContracts([...list]);
			} catch (err) {
				clientLogger.warn("[DmsPolicyCard] Не удалось загрузить список договоров ДМС", err, {
					module: "DmsPolicyCard",
				});
			}
		})();
		return () => {
			isMounted = false;
		};
	}, []);

	const handleSelectCompany = (compName: string, contractId?: string) => {
		onUpdatePatient?.("dmsInsuranceCompany", compName);
		const matching = contractId
			? contracts.find((c) => c.id === contractId)
			: contracts.find(
					(c) =>
						c.companyName.toLowerCase().includes(compName.toLowerCase()) ||
						(c.insurerKey && compName.toLowerCase().includes(c.insurerKey.toLowerCase())),
				);
		if (matching) {
			onUpdatePatient?.("insuranceContractId", matching.id);
		} else if (contractId) {
			onUpdatePatient?.("insuranceContractId", contractId);
		}
	};

	const availableCompanyChips = contracts.length > 0
		? contracts.slice(0, 6).map((c) => ({ id: c.id, name: c.companyName }))
		: POPULAR_DMS_COMPANIES.slice(0, 6).map((name) => ({ id: undefined, name }));

	return (
		<div className="rounded-xl p-3 sm:p-3.5 bg-[var(--paper-soft)] border border-[var(--primary)]/25 flex flex-col gap-3 shadow-2xs">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2">
					<div className="w-6 h-6 rounded-md bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Shield className="w-3.5 h-3.5" />
					</div>
					<span className="text-xs sm:text-sm font-bold text-[var(--ink)]">Страховой полис ДМС</span>
					{patient?.dmsInsuranceCompany && (
						<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--primary)]/20">
							{patient.dmsInsuranceCompany}
						</span>
					)}
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						if (onOpenDmsLetters) onOpenDmsLetters();
						else useModalOrchestratorStore.getState().openStudio({ kind: "dms" });
					}}
					className="h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-2.5 text-xs font-bold hover:opacity-90 gap-1.5 shadow-2xs text-[var(--primary-text)] border-[var(--primary)]"
					title="Открыть гарантийные письма и согласованные услуги по ДМС" data-testid="btn-open-dms-letters-tab"
					leftIcon={<Shield className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
				>
					<span>Гарантийные письма</span>
				</DenteButton>
			</div>

			<div className="flex flex-col gap-1.5">
				<label className="text-[11px] font-bold text-[var(--muted)]">Страховая компания ДМС</label>
				<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
					<DenteInput
						type="text"
						containerClassName="flex-1"
						className="text-xs"
						value={patient?.dmsInsuranceCompany ?? ""}
						onChange={(e) => handleSelectCompany(e.target.value)}
						placeholder="СОГАЗ, Ингосстрах, АльфаСтрахование..." disabled={disabled} data-testid="input-dms-company"
					/>
					<div className="flex items-center gap-1.5 flex-wrap">
						{availableCompanyChips.map((chip) => {
							const isSelected = chip.id
								? patient?.insuranceContractId === chip.id || patient?.dmsInsuranceCompany === chip.name
								: patient?.dmsInsuranceCompany === chip.name;
							return (
								<DenteButton
									key={chip.id || chip.name}
									type="button"
									variant={isSelected ? "primary" : "secondary"}
									size="sm"
									onClick={() => handleSelectCompany(chip.name, chip.id)}
									className="h-auto! min-h-[44px] md:h-7! md:min-h-[28px] text-xs px-2.5 font-semibold"
								>
									{chip.name}
								</DenteButton>
							);
						})}
					</div>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
				<DenteInput
					label="Номер полиса ДМС"
					type="text"
					className="text-xs font-mono"
					value={patient?.dmsPolicyNumber ?? ""}
					onChange={(e) => onUpdatePatient?.("dmsPolicyNumber", e.target.value)}
					placeholder="ДМС-2026/00123"
					disabled={disabled}
					data-testid="input-dms-policy"
				/>
				<DenteInput
					label="Номер гарантийного письма"
					type="text"
					className="text-xs font-mono"
					value={patient?.dmsGuaranteeLetterNumber ?? ""}
					onChange={(e) => onUpdatePatient?.("dmsGuaranteeLetterNumber", e.target.value)}
					placeholder="ГП-8841/26"
					disabled={disabled}
					data-testid="input-dms-letter-number"
				/>
				<DenteInput
					label="Лимит покрытия (₽)"
					type="number"
					className="text-xs font-mono"
					value={patient?.dmsCoverageLimitKopecks != null ? kopecksToRubles(patient.dmsCoverageLimitKopecks) : ""}
					onChange={(e) => {
						// Канон 8bm: хранятся только целые копейки; рубли — экран ввода.
						const val = e.target.value ? parseFloat(e.target.value) : undefined;
						onUpdatePatient?.("dmsCoverageLimitKopecks", val !== undefined ? rublesToKopecks(val) : undefined);
					}}
					placeholder="50000"
					disabled={disabled}
					data-testid="input-dms-coverage-limit"
				/>
				<DenteInput
					label="Программа ДМС"
					type="text"
					className="text-xs"
					value={patient?.dmsProgramName ?? ""}
					onChange={(e) => onUpdatePatient?.("dmsProgramName", e.target.value)}
					placeholder="Стоматология Стандарт"
					disabled={disabled}
					data-testid="input-dms-program"
				/>
			</div>
		</div>
	);
};
