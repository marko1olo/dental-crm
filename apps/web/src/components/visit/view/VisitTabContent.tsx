import type { Dashboard } from "@dental/shared";
import { Calculator, Tablet } from "lucide-react";
import { useState } from "react";
import { ClinicalErrorBoundary } from "../../common/ClinicalErrorBoundary";
import { TreatmentPlanStudioModal } from "../../treatment-plans/TreatmentPlanStudioModal";
import { VisitAnamnesisTab } from "../VisitAnamnesisTab";
import { VisitConsentsTab } from "../VisitConsentsTab";
import { VisitDiagnosticsTab } from "../VisitDiagnosticsTab";
import { VisitEmkTab } from "../VisitEmkTab";
import { VisitOdontogramTab } from "../VisitOdontogramTab";
import type {
	VisitOdontogramTabPatient,
	VisitOdontogramTabAppointment,
} from "../odontogramTab/visitOdontogramTabTypes";
import { VisitPlanStageHandoffBanner } from "../VisitPlanStageHandoffBanner";
import type {
	VisitAppointmentEntity,
	VisitDoctorEntity,
	VisitLoadedTreatmentPlan,
	VisitNoteFormExtended,
	VisitPatientEntity,
} from "./types";
import { resolveRealVisitId } from "../../../lib/resolveRealVisitId";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { DenteButton } from "../../ui";

export interface VisitTabContentProps {
	visitSubViewTab: string;
	activeAppointment?: VisitAppointmentEntity | null | undefined;
	activePatient?: VisitPatientEntity | null | undefined;
	activeDoctor?: VisitDoctorEntity | null | undefined;
	visitNoteForm?: VisitNoteFormExtended | null | undefined;
	updateVisitNoteField?: ((field: string, value: unknown) => void) | undefined;
	loadedTreatmentPlan?: VisitLoadedTreatmentPlan | null | undefined;
	dashboard?: Dashboard | null | undefined;
	selectedToothForMenu?: { code: string; label?: string } | null | undefined;
	handlePrintEstimateFast: () => void;
	handlePrintMedicalCardFast?: () => void;
	/** @deprecated Канонический вызов: handlePrintMedicalCardFast («Медицинская карта приёма») */
	handlePrintForm043uFast?: () => void;
	handlePrintInformedConsentFast: () => void;
	setIsInformedConsentModalOpen: (open: boolean) => void;
	setIsWarrantyModalOpen: (open: boolean) => void;
}

export function VisitTabContent({
	visitSubViewTab,
	activeAppointment,
	activePatient,
	activeDoctor,
	visitNoteForm,
	updateVisitNoteField,
	loadedTreatmentPlan,
	dashboard,
	selectedToothForMenu,
	handlePrintEstimateFast,
	handlePrintMedicalCardFast,
	handlePrintForm043uFast,
	handlePrintInformedConsentFast,
	setIsInformedConsentModalOpen,
	setIsWarrantyModalOpen,
}: VisitTabContentProps) {
	const [isPresenterModalOpen, setIsPresenterModalOpen] = useState(false);
	const onPrintMedicalCard = handlePrintMedicalCardFast ?? handlePrintForm043uFast ?? (() => {});

	const odontogramPatient: VisitOdontogramTabPatient | null = activePatient?.id
		? {
				...activePatient,
				id: activePatient.id,
				birthDate: activePatient.birthDate ? String(activePatient.birthDate) : undefined,
			}
		: null;
	const odontogramAppointment: VisitOdontogramTabAppointment | null = activeAppointment
		? {
				...activeAppointment,
			}
		: null;

	const resolvedVisitId = resolveRealVisitId(dashboard, activeAppointment);

	return (
		<ClinicalErrorBoundary
			workspaceName="Клинические вкладки приёма"
			workspaceKey="visit"
			visitId={resolvedVisitId ?? ""}
		>
			<div
				style={{ display: visitSubViewTab === "odontogram" ? "block" : "none" }}
			>
				<VisitOdontogramTab
					activePatient={odontogramPatient}
					activeAppointment={odontogramAppointment}
					dashboard={dashboard}
				/>
			</div>

			<div style={{ display: visitSubViewTab === "emk" ? "block" : "none" }}>
				<VisitEmkTab
					dashboard={dashboard}
					activePatient={activePatient}
					visitNoteForm={visitNoteForm || {}}
					updateVisitNoteField={updateVisitNoteField || (() => {})}
					openVisitId={resolvedVisitId}
				/>
			</div>

			<div
				style={{
					display: visitSubViewTab === "diagnostics" ? "block" : "none",
				}}
			>
				<VisitDiagnosticsTab />
			</div>

			<div style={{ display: visitSubViewTab === "plan" ? "block" : "none" }}>
				<div
					className="p-3 bg-[var(--paper)] rounded-xl border border-[var(--line)] shadow-xs space-y-3"
					data-testid="visit-treatment-plan-tab-content"
				>
					<div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)] flex-wrap">
						<h3 className="text-sm font-bold text-[var(--ink)] m-0">
							Комплексный план лечения пациента
						</h3>
						<div className="flex items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									useAppStore.getState().setCurrentView("pipeline");
									navigateClinicHash({
										view: "pipeline",
										patientId: activePatient?.id,
										preserveParams: true,
									});
									setIsPresenterModalOpen(true);
								}}
								data-testid="btn-open-treatment-presenter-from-visit"
								leftIcon={<Tablet className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Презентация вариантов лечения</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handlePrintEstimateFast}
								data-testid="btn-plan-tab-print-estimate"
								leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Печать сметы</span>
							</DenteButton>
						</div>
					</div>
					<VisitPlanStageHandoffBanner
						loadedTreatmentPlan={loadedTreatmentPlan}
						activeAppointment={activeAppointment}
						activePatient={activePatient}
					/>
				</div>
				{isPresenterModalOpen && (
					<TreatmentPlanStudioModal
						key={activePatient?.id || "draft"}
						isOpen={isPresenterModalOpen}
						onClose={() => setIsPresenterModalOpen(false)}
						patientId={activePatient?.id}
						patientName={activePatient?.fullName || activePatient?.name}
						doctorFullName={activeDoctor?.fullName || activeDoctor?.name}
					/>
				)}
			</div>

			<div
				style={{ display: visitSubViewTab === "anamnesis" ? "block" : "none" }}
			>
				<VisitAnamnesisTab
					onAppendAnamnesis={(text) => {
						if (updateVisitNoteField) {
							const cur = visitNoteForm?.anamnesis || "";
							updateVisitNoteField("anamnesis", cur ? `${cur}\n${text}` : text);
						}
					}}
					onAppendComorbidities={(text) => {
						if (updateVisitNoteField) {
							const cur = visitNoteForm?.anamnesis || "";
							updateVisitNoteField(
								"anamnesis",
								cur
									? `${cur}\nСопутствующие: ${text}`
									: `Сопутствующие: ${text}`,
							);
						}
					}}
				/>
			</div>

			{visitSubViewTab === "consents" && (
				<VisitConsentsTab
					activePatient={activePatient}
					activeDoctor={activeDoctor}
					activeAppointment={activeAppointment}
					visitNoteForm={visitNoteForm}
					dashboard={dashboard}
					selectedToothForMenu={selectedToothForMenu}
					onOpenInformedConsentModal={() => setIsInformedConsentModalOpen(true)}
					onOpenWarrantyModal={() => setIsWarrantyModalOpen(true)}
					onFastPrintMedicalCard={onPrintMedicalCard}
					onFastPrint043u={onPrintMedicalCard}
					onFastPrintInformedConsent={handlePrintInformedConsentFast}
					/* data-testid="btn-visit-fast-print-consent-1051n" data-testid="btn-visit-consents-print-043u" */
				/>
			)}
		</ClinicalErrorBoundary>
	);
}
