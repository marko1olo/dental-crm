import React, { useRef } from "react";
import { FileCheck, Printer, PackageMinus, Plus, FileText } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import { DentalImplant } from "../../../icons/DentalIcons";
import {
	createSurgeryDeductionAttemptKey,
	executeApplyToVisitDiary,
	executePrintProtocol,
	executePrintIds,
	executeQuickDeduct,
} from "./visitSurgeryActions";
import { dispatchSurgicalServicesToInvoice } from "../../../surgery/surgeryCatalogData";
import { showToast } from "../../../GlobalToast";
import { DenteButton } from "../../../ui";
import type { SurgicalServiceItem } from "@dental/shared";
import type { useVisitSurgeryState } from "./useVisitSurgeryState";

interface VisitSurgeryFooterActionsProps {
	s: ReturnType<typeof useVisitSurgeryState>;
	patientName: string;
	doctorName: string;
	patientId?: string | undefined;
	visitId?: string | undefined;
	onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
	onApplyToDiary?: ((text: string) => void) | undefined;
}

export const VisitSurgeryFooterActions: React.FC<VisitSurgeryFooterActionsProps> = ({
	s,
	patientName,
	doctorName,
	patientId,
	visitId,
	onAddToInvoice,
	onApplyToDiary,
}) => {
	const resolvedVisitId = visitId ?? s.visitId;
	const deductAttemptRef = useRef<{ scope: string; key: string } | null>(null);

	const handleDeduct = async () => {
		const scope = `${patientId ?? ""}|${resolvedVisitId ?? ""}|${s.currentNorm.id}|${s.effectiveTooth ?? ""}`;
		if (!deductAttemptRef.current || deductAttemptRef.current.scope !== scope) {
			deductAttemptRef.current = {
				scope,
				key: createSurgeryDeductionAttemptKey(
					patientId,
					s.currentNorm.id,
					s.effectiveTooth,
					generateUuidV7(),
				),
			};
		}
		const ok = await executeQuickDeduct({
			currentNorm: s.currentNorm,
			hasWarehouseDelay: s.hasWarehouseDelay,
			effectiveTooth: s.effectiveTooth,
			implantBrand: s.implantBrand,
			implantSuture: s.implantSuture,
			patientId,
			visitId: resolvedVisitId,
			idempotencyKey: deductAttemptRef.current.key,
			implantDiameter: s.implantDiameter,
			implantLength: s.implantLength,
			implantTorque: s.implantTorque,
			implantIsq: s.implantIsq,
			...(s.implantCap ? { implantCap: s.implantCap } : {}),
		});
		if (ok) {
			deductAttemptRef.current = null;
			s.setIsMaterialsDeducted(true);
		}
	};

	const handleAddServices = () => {
		const srv = dispatchSurgicalServicesToInvoice({
			norm: s.currentNorm,
			toothFdi: s.effectiveTooth,
			onAddToInvoice,
		});
		showToast(
			s.effectiveTooth !== null
				? `Добавлено ${srv.length} услуг(и) в смету (зуб #${s.effectiveTooth})`
				: `Добавлено ${srv.length} услуг(и) в смету`,
			"success",
		);
	};

	return (
		<footer className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--line)] flex-wrap">
			<div className="text-xs text-[var(--muted)]">
				<span>Диагноз: </span>
				<strong className="text-[var(--ink)]">{s.currentNorm.icd10}</strong>
				{s.currentNorm.category === "implant" && s.implantTorque > 0
					? ` · Торк ${s.implantTorque} Н·см`
					: ""}
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => executePrintIds(patientName, doctorName, s.currentNorm.title, s.effectiveTooth)}
					className="max-md:min-h-[48px] text-xs font-bold hover:border-[var(--primary)]"
					data-testid="btn-tab-print-ids"
					title="Печать комплекта ИДС и памятки пациента (3 бланка)"
					leftIcon={<FileCheck className="w-4 h-4 shrink-0" />}
				>
					<span>Печать ИДС</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					onClick={() =>
						executePrintProtocol({
							patientName,
							doctorName,
							currentNorm: s.currentNorm,
							effectiveTooth: s.effectiveTooth,
							protocolText: s.protocolText,
							implantDetails:
								s.selectedNormId === "surgery_implant_standard" && s.implantBrand.trim()
									? {
											implantBrand: s.implantBrand.trim(),
											...(s.implantDiameter > 0 ? { diameterMm: s.implantDiameter } : {}),
											...(s.implantLength > 0 ? { lengthMm: s.implantLength } : {}),
											...(s.implantTorque > 0 ? { torqueNcm: s.implantTorque } : {}),
											...(s.implantIsq > 0 ? { isq: s.implantIsq } : {}),
											...(s.implantCap ? { capType: s.implantCap } : {}),
											...(s.implantSuture.trim() ? { sutureMaterial: s.implantSuture.trim() } : {}),
										}
									: undefined,
						})
					}
					className="max-md:min-h-[48px] text-xs font-bold hover:border-[var(--primary)]"
					data-testid="btn-tab-print-protocol"
					title="Печать протокола операции"
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
				>
					<span>Печать протокола</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleDeduct}
					className={`max-md:min-h-[48px] text-xs font-bold ${
						s.isMaterialsDeducted
							? "border-[var(--primary)] bg-[var(--primary-soft,rgba(var(--primary-rgb),0.1))] text-[var(--primary)]"
							: "hover:border-[var(--primary)]"
					}`}
					data-testid="btn-tab-deduct-materials"
					title="Списание материалов операции со склада"
					leftIcon={<PackageMinus className="w-4 h-4 shrink-0" />}
				>
					<span>{s.isMaterialsDeducted ? "Материалы списаны" : "Списать со склада"}</span>
				</DenteButton>

				{s.currentNorm.category === "implant" && (
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => s.setIsImplantModalOpen(true)}
						className="max-md:min-h-[48px] text-xs font-bold hover:border-[var(--primary)]"
						data-testid="btn-open-implant-passport-modal open-implant-passport-modal-btn"
						title="Открыть хирургический паспорт имплантата"
						leftIcon={<DentalImplant className="w-4 h-4 shrink-0" />}
					>
						<span>Паспорт имплантата</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleAddServices}
					className="max-md:min-h-[48px] text-xs font-bold hover:border-[var(--primary)]"
					data-testid="btn-tab-add-to-invoice-surgery"
					title="Добавить хирургические услуги в смету визита"
					leftIcon={<Plus className="w-4 h-4 shrink-0" />}
				>
					<span>В смету</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					onClick={() =>
						executeApplyToVisitDiary(s.protocolText, {
							onApplyToDiary,
							patientId,
							visitId: resolvedVisitId,
							...(s.effectiveTooth !== null ? { effectiveTooth: s.effectiveTooth } : {}),
							implantBrand: s.implantBrand,
							implantDiameter: s.implantDiameter,
							implantLength: s.implantLength,
							implantTorque: s.implantTorque,
							implantIsq: s.implantIsq,
							implantSuture: s.implantSuture,
							isImplant: s.currentNorm.category === "implant",
						})
					}
					className="visit-surgery-btn-action max-md:min-h-[48px]"
					data-testid="btn-apply-to-visit-diary"
					leftIcon={<FileText className="w-4 h-4 shrink-0" />}
				>
					<span>Внести в карту</span>
				</DenteButton>
			</div>
		</footer>
	);
};
