/**
 * DENTE Dental CRM — Leads Kanban SSOT Form Modal (Tier 2 Lead Details Drawer)
 * Mandate 8s (SSOT Componentization), Mandate 8b (<= 120 lines), Anti-Matryoshka
 */

import React, { useId } from "react";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { DenteDrawer } from "../ui";
import { LeadFormFields } from "./leadForm/LeadFormFields";
import { LeadFormFooterActions } from "./leadForm/LeadFormFooterActions";
import { LeadFormHeader } from "./leadForm/LeadFormHeader";
import type { LeadFormModalProps } from "./leadForm/leadFormTypes";

export type { LeadFormModalProps };

export const LeadFormModal: React.FC<LeadFormModalProps> = ({
	isOpen,
	onClose,
	editingLeadId,
	editForm,
	setEditForm,
	onSubmit,
	isDeleting,
	onDelete,
	creatingPatientLeadId,
	onCreatePatient,
	leads,
	colBg = "var(--paper-soft)",
	borderColor = "var(--line)",
}) => {
	const formId = useId();
	if (!isOpen) return null;

	const isNew = editingLeadId === "new";
	const currentLead =
		!isNew && editingLeadId
			? leads.find((l) => l.id === editingLeadId) || null
			: null;

	const handleOpenPatient = (patientId: string) => {
		try {
			usePatientStore.getState().setSelectedPatientId(patientId);
			useAppStore.getState().setCurrentView("patients");
			navigateClinicHash({
				view: "patients",
				patientId,
				preserveParams: true,
			});
			onClose();
		} catch (err: unknown) {
			logger.warn("[LeadFormModal] Failed to navigate to patient card:", err);
			showToast("Не удалось открыть карту пациента", "error");
		}
	};

	return (
		<DenteDrawer
			open={isOpen}
			onClose={onClose}
			title={isNew ? "Добавить обращение" : "Редактировать обращение"}
			widthPx={480}
			panelClassName="w-[480px] lead-details-drawer"
			testId="lead-details-drawer"
			footer={
				<LeadFormFooterActions
					formId={formId}
					isNew={isNew}
					editingLeadId={editingLeadId}
					currentLead={currentLead}
					isDeleting={isDeleting}
					creatingPatientLeadId={creatingPatientLeadId}
					onOpenPatient={handleOpenPatient}
					onCreatePatient={onCreatePatient}
					onDelete={onDelete}
				/>
			}
		>
			<LeadFormHeader
				currentLead={currentLead}
				borderColor={borderColor}
				onOpenPatient={handleOpenPatient}
			/>
			<form
				id={formId}
				onSubmit={onSubmit}
				className="flex flex-col gap-3.5"
			>
				<LeadFormFields
					editForm={editForm}
					setEditForm={setEditForm}
					borderColor={borderColor}
					colBg={colBg}
				/>
			</form>
		</DenteDrawer>
	);
};
