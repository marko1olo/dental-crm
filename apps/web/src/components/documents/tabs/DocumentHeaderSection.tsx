import React, { useState } from "react";
import { formatInitials } from "@dental/shared";
import { Award, FileCheck, FileText, Layers, MoreHorizontal, PenTool, Printer, Stethoscope, UserRound } from "lucide-react";
import { formatShortDate } from "../../../AppHelpers";
import { DenteButton, DentePopover } from "../../ui/index.js";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore.js";
import type { DocumentHeaderSectionProps } from "./header/documentHeaderTypes";
import { handlePrintBlankContract } from "./header/printBlankHelper";
import { SCENARIO_ITEMS } from "../roleScenarios/scenarioData";

export type { DocumentHeaderSectionProps };

export const DocumentHeaderSection: React.FC<DocumentHeaderSectionProps> = React.memo(
	function DocumentHeaderSection(props) {
		const {
			modeSwitcher,
			activePatient, clinicProfileDraft,
			activeUsableDocuments,
			latestDocumentOpenGuidanceId, handleOpenLatestDocument, handleDirectPrintPrimaryIntake,
			setIsPrimaryIntakeOpen, setIsSurgicalPackageOpen, setIsClinicalVisitOpen,
			setIsTaxAccountingOpen, setIsSanpinRegistryOpen, setIsSickLeaveElnOpen,
			setIsAutoclaveLogOpen, setIsDiplomaModalOpen,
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
			<div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-[var(--line)] flex-nowrap min-w-0 max-w-full">
				<div className="flex items-center gap-2 min-w-0 flex-1">
					{modeSwitcher ? (
						<>
							<h2 className="sr-only">Документы и реестр</h2>
							<div className="shrink-0 min-w-0">{modeSwitcher}</div>
						</>
					) : (
						<h2 className="text-base font-semibold text-[var(--ink)] m-0 shrink-0">
							Документы и реестр
						</h2>
					)}
					<div
						className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-2)] shrink-0"
						title={activePatient ? activePatient.fullName : "Все пациенты клиники"}
					>
						<UserRound className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
						<span className="font-medium text-[var(--ink)] whitespace-nowrap">
							{activePatient ? (
								<>
									<span className="hidden 2xl:inline">{activePatient.fullName}</span>
									<span className="2xl:hidden">{formatInitials(activePatient.fullName)}</span>
								</>
							) : (
								"Все пациенты"
							)}
						</span>
						{activePatient?.birthDate && (
							<span className="hidden 2xl:inline text-[var(--ink-muted)] shrink-0">
								· {formatShortDate(activePatient.birthDate)}
							</span>
						)}
					</div>
				</div>

				<div className="flex items-center gap-1.5 shrink-0 flex-nowrap justify-end">
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						data-tour="print-contract-btn"
						onClick={handleDirectPrintPrimaryIntake}
						data-testid="btn-quick-print-primary-intake-package"
						title="Распечатать пакет первичного приёма"
						leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
					>
						Пакет приёма
					</DenteButton>
					<div className="hidden min-[1380px]:flex items-center gap-1.5 shrink-0">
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
							title="Оформить больничный лист"
							onClick={() => setIsSickLeaveElnOpen?.(true)}
							leftIcon={<Stethoscope className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
						>
							Больничный
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="btn-open-latest-document"
							title="Открыть последний документ"
							aria-describedby={!activeUsableDocuments?.[0] ? latestDocumentOpenGuidanceId : undefined}
							onClick={handleOpenLatestDocument}
						>
							Последний бланк
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="btn-open-egisz-certificates"
							title="Открыть журнал отправки справок, выписок и справок для налогового вычета"
							onClick={() =>
								useModalOrchestratorStore
									.getState()
									.openStudio({ kind: "egisz_certificates", section: "queue" })
							}
							leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
						>
							Справки и выписки
						</DenteButton>
					</div>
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
							<div className="flex flex-col gap-1 min-[1380px]:hidden">
								{setIsA4PrintPreviewOpen && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										fullWidth
										className="justify-start"
										onClick={() => {
											setIsIntakeMoreOpen(false);
											setIsA4PrintPreviewOpen(true);
										}}
										data-testid="header-more-a4-btn"
										leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
									>
										Бланки А4
									</DenteButton>
								)}
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									onClick={() => {
										setIsIntakeMoreOpen(false);
										setIsSickLeaveElnOpen?.(true);
									}}
									data-testid="header-more-eln-btn"
									leftIcon={<Stethoscope className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
								>
									Больничный
								</DenteButton>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									onClick={() => {
										setIsIntakeMoreOpen(false);
										handleOpenLatestDocument();
									}}
									data-testid="header-more-latest-btn"
									leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
								>
									Последний бланк
								</DenteButton>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									onClick={() => {
										setIsIntakeMoreOpen(false);
										useModalOrchestratorStore
											.getState()
											.openStudio({ kind: "egisz_certificates", section: "queue" });
									}}
									data-testid="header-more-egisz-certificates-btn"
									leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
								>
									Справки и выписки
								</DenteButton>
								{setIsAutoclaveLogOpen && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										fullWidth
										className="justify-start"
										onClick={() => {
											setIsIntakeMoreOpen(false);
											setIsAutoclaveLogOpen(true);
										}}
										data-testid="header-more-autoclave-btn"
										leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
									>
										Автоклав
									</DenteButton>
								)}
								{setIsDiplomaModalOpen && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										fullWidth
										className="justify-start"
										onClick={() => {
											setIsIntakeMoreOpen(false);
											setIsDiplomaModalOpen(true);
										}}
										data-testid="header-more-diploma-btn"
										leftIcon={<Award className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
									>
										Грамота
									</DenteButton>
								)}
								<div className="my-1 border-t border-[var(--line)]" />
							</div>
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
