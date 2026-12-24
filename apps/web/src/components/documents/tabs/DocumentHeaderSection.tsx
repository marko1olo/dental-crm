import React, { useState } from "react";
import { FileText, Layers, MoreHorizontal, PenTool, Printer, Stethoscope, UserRound } from "lucide-react";
import { formatShortDate } from "../../../AppHelpers";
import { DenteButton, DentePopover } from "../../ui/index.js";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";
import type { DocumentHeaderSectionProps } from "./header/documentHeaderTypes";
import { handlePrintBlankContract } from "./header/printBlankHelper";
import { SCENARIO_ITEMS } from "../roleScenarios/scenarioData";

export type { DocumentHeaderSectionProps };

export const DocumentHeaderSection: React.FC<DocumentHeaderSectionProps> = React.memo(
	function DocumentHeaderSection(props) {
		const {
			activePatient, clinicProfileDraft,
			patientIssuedDocsCount, patientDraftDocsCount, activeUsableDocuments,
			latestDocumentOpenGuidanceId, handleOpenLatestDocument, handleDirectPrintPrimaryIntake,
			setIsPrimaryIntakeOpen, setIsSurgicalPackageOpen, setIsClinicalVisitOpen,
			setIsTaxAccountingOpen, setIsSanpinRegistryOpen, setIsSickLeaveElnOpen,
			setIsA4PrintPreviewOpen, setIsPatientConsentSignDrawerOpen, onSelectDocumentKind,
		} = props;

		const [isIntakeMoreOpen, setIsIntakeMoreOpen] = useState(false);

		const scenarioProps = {
			onOpenPrimaryIntake: () => setIsPrimaryIntakeOpen(true),
			onPrintPrimaryIntake: handleDirectPrintPrimaryIntake,
			onOpenSurgicalPackage: () => setIsSurgicalPackageOpen(true),
			onOpenClinicalVisit: () => setIsClinicalVisitOpen(true),
			onOpenTaxAccounting: () => setIsTaxAccountingOpen(true),
			onOpenSanpinRegistry: () => setIsSanpinRegistryOpen(true),
			onOpenSickLeaveEln: () => setIsSickLeaveElnOpen?.(true),
			onSelectCompletedAct: () => onSelectDocumentKind?.("completed_works_act"),
			onSelectAttendanceCert: () => onSelectDocumentKind?.("visit_attendance_certificate"),
		};

		return (
			<div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-[var(--line)] flex-wrap">
				<div className="flex items-center gap-2 min-w-0 flex-wrap">
					<h2 className="text-base font-semibold text-[var(--ink)] m-0 shrink-0">
						Документы и реестр
					</h2>
					<div
						className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-2)] min-w-0 max-w-full xl:max-w-[520px]"
						title={activePatient ? activePatient.fullName : "Все пациенты клиники"}
					>
						<UserRound className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
						<span className="font-medium text-[var(--ink)] whitespace-nowrap">
							{activePatient ? activePatient.fullName : "Все пациенты клиники"}
						</span>
						{activePatient?.birthDate && (
							<span className="text-[var(--ink-muted)] shrink-0">
								· {formatShortDate(activePatient.birthDate)}
							</span>
						)}
						<span className="text-[var(--ink-muted)] shrink-0 tabular-nums">
							· Выдано: {patientIssuedDocsCount}
							{patientDraftDocsCount > 0 ? ` · Черновиков: ${patientDraftDocsCount}` : ""}
						</span>
					</div>
				</div>

				<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						data-tour="print-contract-btn"
						onClick={handleDirectPrintPrimaryIntake}
						data-testid="btn-quick-print-primary-intake-package"
						leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
					>
						Печать первичного пакета
					</DenteButton>
					{setIsA4PrintPreviewOpen && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsA4PrintPreviewOpen(true)}
							data-testid="btn-open-pro-a4-modal"
							leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
						>
							Бланки А4
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="open-sick-leave-eln-modal-btn"
						onClick={() => setIsSickLeaveElnOpen?.(true)}
						leftIcon={<Stethoscope className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
					>
						Больничный лист
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="btn-open-latest-document"
						aria-describedby={!activeUsableDocuments?.[0] ? latestDocumentOpenGuidanceId : undefined}
						onClick={handleOpenLatestDocument}
					>
						Открыть последний
					</DenteButton>
					<CopilotContextActionButton
						variant="secondary"
						size="sm"
						label="Подобрать бланки"
						shortLabel="Ассистент"
						iconOnlyOnMobile
						title="Спросить ассистента, какие документы оформить пациенту"
						prompt={
							activePatient?.fullName
								? `Подскажи, какие документы нужно оформить и подписать пациенту ${activePatient.fullName} перед приёмом (выдано: ${patientIssuedDocsCount}, черновиков: ${patientDraftDocsCount}).`
								: `Подскажи, какие документы нужно оформить и подписать пациенту перед приёмом (выдано в реестре: ${patientIssuedDocsCount}, черновиков: ${patientDraftDocsCount}).`
						}
						sourceView="documents"
						focusedEntity={{
							kind: "document",
							id: activePatient?.id ?? null,
							label: activePatient?.fullName ? `Документы: ${activePatient.fullName}` : "Реестр документов",
							summary: `Выдано: ${patientIssuedDocsCount}, черновиков: ${patientDraftDocsCount}`,
						}}
						data-testid="btn-documents-ask-copilot"
					/>
					<DentePopover
						open={isIntakeMoreOpen}
						onOpenChange={setIsIntakeMoreOpen}
						side="bottom"
						align="end"
						widthPx={310}
						trigger={
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								leftIcon={<MoreHorizontal className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
								data-testid="btn-intake-more-actions"
							>
								Ещё
							</DenteButton>
						}
					>
						<div className="flex flex-col gap-1">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								onClick={() => {
									setIsIntakeMoreOpen(false);
									setIsPrimaryIntakeOpen(true);
								}}
								data-testid="scenario-primary-intake-btn"
								leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
							>
								Состав первичного пакета (4 док.)
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								data-tour="print-blank-contract-btn"
								onClick={() => {
									setIsIntakeMoreOpen(false);
									handlePrintBlankContract(activePatient, props.activeDoctor, clinicProfileDraft);
								}}
								data-testid="btn-documents-print-blank-contract"
								leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
							>
								Пустой бланк
							</DenteButton>
							{setIsPatientConsentSignDrawerOpen && (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									onClick={() => {
										setIsIntakeMoreOpen(false);
										setIsPatientConsentSignDrawerOpen(true);
									}}
									data-testid="btn-open-patient-consent-drawer"
									leftIcon={<PenTool className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
								>
									Подпись на планшете
								</DenteButton>
							)}
							<div className="my-1 border-t border-[var(--line)]" />
							<div className="px-2 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
								Быстрые сценарии
							</div>
							{SCENARIO_ITEMS.map((item) => (
								<DenteButton
									key={item.id}
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									data-testid={item.testId}
									onClick={() => {
										setIsIntakeMoreOpen(false);
										item.getOnClick(scenarioProps)();
									}}
								>
									{item.title}
								</DenteButton>
							))}
						</div>
					</DentePopover>
				</div>
			</div>
		);
	},
);

DocumentHeaderSection.displayName = "DocumentHeaderSection";
