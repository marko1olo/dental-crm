/**
 * Billing1CExportModal.tsx — Master Facade for 1C:Enterprise 8.3 / CommerceML 2.09 Export Modal
 * Decomposed into atomic components <= 120 lines (Mandate 8b).
 */
import React from "react";
import { DenteButton, DenteDateInput, ResponsiveModalSurface } from "../ui";
import { type Billing1CExportModalProps } from "./one-c/types";
import { useOneCExportModalState } from "./one-c/useOneCExportModalState";
import { OneCExportHeader } from "./one-c/OneCExportHeader";
import { OneCRequisitesStrip } from "./one-c/OneCRequisitesStrip";
import { OneCExportItemsTable } from "./one-c/OneCExportItemsTable";
import { OneCExportXmlPreview } from "./one-c/OneCExportXmlPreview";
import { OneCExportRequisitesTab } from "./one-c/OneCExportRequisitesTab";
import { OneCExportFooter } from "./one-c/OneCExportFooter";

export type { Billing1CExportModalProps };

export function Billing1CExportModal(props: Billing1CExportModalProps): React.ReactElement | null {
	const patientName = (props.patientName ?? "").trim();
	const patientId = (props.patientId ?? "").trim();
	const clinicName = props.clinicName?.trim() || "";
	const clinicInn = props.clinicInn || "";
	const clinicKpp = props.clinicKpp?.trim() || "";
	const contractNumber = props.contractNumber || "";
	const doctorName = (props.doctorName ?? "").trim();

	const state = useOneCExportModalState({
		isOpen: props.isOpen,
		items: props.items,
		patientId,
		patientName,
		patientPhone: props.patientPhone || "",
		patientAddress: props.patientAddress || "",
		clinicId: props.clinicId,
		clinicName,
		clinicInn,
		clinicKpp,
		clinicAddress: props.clinicAddress,
		clinicPhone: props.clinicPhone,
		contractNumber,
		contractDate: props.contractDate,
		initialActNumber: props.actNumber,
		initialDoctorName: doctorName,
		initialTotalRub: props.totalRub,
	});

	if (!props.isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={props.isOpen}
			onClose={props.onClose}
			title="Выгрузка в 1С"
			size="xl"
			initialFocus="surface"
			testId="billing-1c-export-modal"
			footer={
				<OneCExportFooter
					handleCopyAccountantSummary={state.handleCopyAccountantSummary}
					handleCopyXml={state.handleCopyXml}
					handleDownloadXml={state.handleDownloadXml}
					onClose={props.onClose}
				/>
			}
		>
			<div className="space-y-3 sm:space-y-4">
				<OneCExportHeader
					patientName={patientName}
					calculatedTotalKopecks={state.calculatedTotalKopecks}
					activeSubTab={state.activeSubTab}
					setActiveSubTab={state.setActiveSubTab}
					itemsCount={state.effectiveItems.length}
				/>

				<div className="space-y-3 sm:space-y-4">
					{props.items.length === 0 && (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-2 text-xs">
							<div className="flex flex-wrap items-center gap-2">
								<span className="font-medium text-[var(--ink)]">Период выгрузки:</span>
								<DenteDateInput
									value={state.startDateIso}
									onChange={state.setStartDateIso}
									aria-label="Дата начала периода 1С"
									containerClassName="w-44"
								/>
								<span className="text-[var(--ink-muted)]">—</span>
								<DenteDateInput
									value={state.endDateIso}
									onChange={state.setEndDateIso}
									aria-label="Дата окончания периода 1С"
									containerClassName="w-44"
								/>
							</div>
							<div className="flex items-center gap-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void state.loadServerCommerceMl(state.startDateIso, state.endDateIso)}
									data-testid="btn-load-server-1c-commerceml"
								>
									{state.serverExportLoading ? "Загрузка" : "Обновить данные"}
								</DenteButton>
							</div>
							{state.serverExportError && (
								<div
									role="alert"
									data-testid="server-1c-export-error"
									className="w-full flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]"
								>
									<span>{state.serverExportError}</span>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="shrink-0"
										onClick={() => void state.loadServerCommerceMl(state.startDateIso, state.endDateIso)}
										aria-busy={state.serverExportLoading}
										data-testid="btn-retry-server-1c-commerceml"
									>
										{state.serverExportLoading ? "Загрузка" : "Повторить"}
									</DenteButton>
								</div>
							)}
						</div>
					)}

					<OneCRequisitesStrip
						isEditingRequisites={state.isEditingRequisites}
						setIsEditingRequisites={state.setIsEditingRequisites}
						docType={state.docType}
						setDocType={state.setDocType}
						actNumber={state.actNumber}
						setActNumber={state.setActNumber}
						docDate={state.docDate}
						setDocDate={state.setDocDate}
						customDoctorName={state.customDoctorName}
						setCustomDoctorName={state.setCustomDoctorName}
						todayIso={state.todayIso}
					/>

					{state.activeSubTab === "items" && (
						<OneCExportItemsTable
							items={state.effectiveItems}
							calculatedTotalKopecks={state.calculatedTotalKopecks}
						/>
					)}

					{state.activeSubTab === "xml" && (
						<OneCExportXmlPreview
							generatedXml={state.generatedXml}
							isXmlCopied={state.isXmlCopied}
							handleCopyXml={state.handleCopyXml}
							serverSha256={state.serverSha256}
						/>
					)}

					{state.activeSubTab === "requisites" && (
						<OneCExportRequisitesTab
							clinicName={clinicName}
							clinicInn={clinicInn}
							clinicKpp={clinicKpp}
							patientName={patientName}
							patientPhone={props.patientPhone || ""}
							patientInn={props.patientInn || ""}
							selectedContract={state.selectedContract}
							setSelectedContract={state.setSelectedContract}
							selectedContractDate={state.selectedContractDate}
							setSelectedContractDate={state.setSelectedContractDate}
						/>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
}
