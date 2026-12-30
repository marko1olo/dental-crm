import React, { useMemo } from "react";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import "../../surgery/surgery.css";
import { SURGICAL_OPERATION_NORMS, COMMON_SURGERY_TEETH } from "../../surgery/surgeryCatalogData";
import { ImplantPassportCard } from "../../implants/ImplantPassportCard";
import { generateWarrantyPassportRecord, type SurgicalServiceItem } from "@dental/shared";
import type { FastImplantPassportData } from "@dental/shared";
import { FileText, Plus } from "lucide-react";
import { useVisitSurgeryState } from "./modules/useVisitSurgeryState";
import { VisitSurgeryHeader } from "./modules/VisitSurgeryHeader";
import { VisitSurgeryToothSelector } from "./modules/VisitSurgeryToothSelector";
import { VisitSurgeryNormsGrid } from "./modules/VisitSurgeryNormsGrid";
import { VisitSurgeryCategoryCockpit } from "./modules/VisitSurgeryCategoryCockpit";
import { VisitSurgeryProtocolEditor } from "./modules/VisitSurgeryProtocolEditor";
import { VisitSurgeryFooterActions } from "./modules/VisitSurgeryFooterActions";
import { showToast } from "../../GlobalToast";
import { DenteButton, ResponsiveModalSurface } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export type SurgicalInvoiceDraftItem = Omit<SurgicalServiceItem, "priceRub"> & {
	readonly priceRub?: number | undefined;
};

export interface VisitSurgeryProtocolTabProps {
	patientId?: string | undefined;
	visitId?: string | undefined;
	patientName?: string | undefined;
	doctorId?: string | undefined;
	doctorName?: string | undefined;
	activeTooth?: number | null | undefined;
	onSelectActiveTooth?: ((tooth: number | null) => void) | undefined;
	onApplyToDiary?: ((text: string) => void) | undefined;
	readonly onAddToInvoice?: ((services: readonly SurgicalInvoiceDraftItem[]) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
	className?: string | undefined;
}

export const VisitSurgeryProtocolTab: React.FC<VisitSurgeryProtocolTabProps> = ({
	patientId, visitId, patientName = "", doctorId, doctorName = "",
	activeTooth, onSelectActiveTooth, onApplyToDiary, onAddToInvoice, materialStack, className = "",
}) => {
	const s = useVisitSurgeryState({
		activeTooth: activeTooth ?? null,
		patientId,
		visitId,
		patientName,
		doctorName,
		onSelectActiveTooth,
		onApplyToDiary,
		onAddToInvoice,
		materialStack,
	});

	const passportData: FastImplantPassportData = useMemo(() => {
		return generateWarrantyPassportRecord({
			toothFdi: s.effectiveTooth,
			brand: s.implantBrand,
			model: "",
			diameterMm: s.implantDiameter,
			lengthMm: s.implantLength,
			torqueNcm: s.implantTorque,
			...(s.implantIsq > 0 ? { isqDay0: s.implantIsq } : {}),
			...(s.implantCap ? { capType: s.implantCap } : {}),
			boneDensity: "",
			patientName,
			patientId,
			doctorName,
			doctorId,
			isWarehouseOverdraft: s.isMaterialsDeducted,
		});
	}, [
		s.effectiveTooth,
		s.implantBrand,
		s.implantDiameter,
		s.implantLength,
		s.implantTorque,
		s.implantIsq,
		s.implantCap,
		s.isMaterialsDeducted,
		patientName,
		patientId,
		doctorName,
		doctorId,
	]);

	return (
		<section
			className={`visit-surgery-container scroll-mt-20 max-w-full overflow-x-clip max-md:pb-[calc(6rem+env(safe-area-inset-bottom,0px))] ${s.isSterileGloveMode ? "sterile-glove-active" : ""} ${className}`.trim()}
			data-testid="visit-surgery-protocol-tab"
			aria-label="Хирургический протокол и кокпит имплантолога"
		>
			<VisitSurgeryHeader
				effectiveTooth={s.effectiveTooth} isSterileGloveMode={s.isSterileGloveMode}
				onToggleSterileMode={() => s.setIsSterileGloveMode(!s.isSterileGloveMode)}
				onOpenImplantModal={() => s.setIsImplantModalOpen(true)}
			/>
			<VisitSurgeryToothSelector effectiveTooth={s.effectiveTooth} commonTeeth={COMMON_SURGERY_TEETH} onSelectTooth={s.handleToothSelect} />
			<VisitSurgeryNormsGrid norms={SURGICAL_OPERATION_NORMS} selectedNormId={s.selectedNormId} onSelectNorm={s.handleNormClick} />
			<VisitSurgeryCategoryCockpit s={s} patientName={patientName} doctorName={doctorName} onAddToInvoice={onAddToInvoice} />
			<VisitSurgeryProtocolEditor
				protocolText={s.protocolText} onChangeText={s.setProtocolText}
				onCopy={() => {
					void copyToClinicClipboard(s.protocolText).then((ok) => {
						if (!ok) {
							showToast("Не удалось скопировать протокол операции в буфер обмена", "error", 3500);
							return;
						}
						showToast("Протокол операции скопирован", "success");
					});
				}}
			/>
			<VisitSurgeryFooterActions
				s={s}
				patientName={patientName}
				doctorName={doctorName}
				patientId={patientId}
				visitId={visitId}
				onAddToInvoice={onAddToInvoice}
				onApplyToDiary={onApplyToDiary}
			/>
			<ResponsiveModalSurface
				open={s.isImplantModalOpen}
				onClose={() => s.setIsImplantModalOpen(false)}
				size="lg"
				testId="visit-implant-passport-dialog"
				title="Паспорт имплантата"
				headerActions={
					<span className="text-xs px-2 py-0.5 rounded-md font-medium bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]">
						А5
					</span>
				}
				footer={
					<div className="w-full flex items-center justify-end gap-2 flex-wrap">
						<div className="flex items-center gap-2 w-full sm:w-auto justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => {
									const hasOpPrice =
										typeof passportData.operationPriceRub === "number" &&
										Number.isFinite(passportData.operationPriceRub) &&
										passportData.operationPriceRub >= 0;
									const toothSuffix = passportData.toothFdi !== null ? ` (Зуб #${passportData.toothFdi})` : "";
									const toothShort = passportData.toothFdi !== null ? ` #${passportData.toothFdi}` : "";
									const serviceTitle = `Операция установки дентального имплантата ${passportData.brand} Ø${passportData.diameterMm}x${passportData.lengthMm}мм${toothSuffix}`;
									onAddToInvoice?.([
										{
											code: "A16.07.054",
											name: serviceTitle,
											nameRu: serviceTitle,
											...(hasOpPrice ? { priceRub: passportData.operationPriceRub } : {}),
											quantity: 1,
										},
									]);
									showToast(
										hasOpPrice
											? `Услуга имплантации${toothShort} добавлена в смету`
											: `Услуга имплантации${toothShort} добавлена в смету — цену укажите вручную`,
										hasOpPrice ? "success" : "info",
									);
								}}
								className="border-[var(--teal-border)] text-[var(--primary-text)] hover:bg-[var(--primary)] hover:text-[var(--primary-fg)] max-md:min-h-[44px]"
								data-testid="btn-passport-add-to-invoice"
								leftIcon={<Plus className="w-4 h-4 shrink-0" />}
							>
								<span>В смету</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="primary"
								onClick={() => {
									const text = `Операция дентальной имплантации в области зуба FDI #${passportData.toothFdi}. Установлен имплантат ${passportData.brand} Ø${passportData.diameterMm}x${passportData.lengthMm}мм. Торк ${passportData.torqueNcm} Н·см.`;
									s.setProtocolText((prev) => (prev ? `${prev}\n\n${text}` : text));
									onApplyToDiary?.(text);
									s.setIsImplantModalOpen(false);
									showToast("Паспорт внесён в дневник приёма", "success");
								}}
								className="max-md:min-h-[44px]"
								data-testid="btn-passport-apply-diary"
								leftIcon={<FileText className="w-4 h-4 shrink-0" />}
							>
								<span>Внести в карту</span>
							</DenteButton>
						</div>
					</div>
				}
			>
				<ImplantPassportCard data={passportData} hideHeaderTitle />
			</ResponsiveModalSurface>
		</section>
	);
};

export default VisitSurgeryProtocolTab;
