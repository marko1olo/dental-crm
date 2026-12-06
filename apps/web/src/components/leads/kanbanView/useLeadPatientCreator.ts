/**
 * DENTE Dental CRM — Leads Patient Creation Hook
 * Mandate 8b (<= 120 lines)
 */

import { useState } from "react";
import type { Lead } from "../../../store/leadsStore";
import { logger } from "../../../utils/logger";
import { readOptionalStringProp } from "../../../utils/typeGuards";
import { showToast } from "../../GlobalToast";

export interface LeadPatientCreationResult {
	success?: boolean | undefined;
	alreadyExisted?: boolean | undefined;
	patient?: unknown;
	patientId?: string | undefined;
	message?: string | undefined;
}

export function useLeadPatientCreator(
	createPatientFromLead: (
		leadId: string,
	) => Promise<LeadPatientCreationResult>,
	fetchLeads: () => Promise<void> | void,
	handleOpenPatientCard: (id: string) => void,
) {
	const [creatingPatientLeadId, setCreatingPatientLeadId] = useState<
		string | null
	>(null);

	const handleCreatePatientFromLead = async (lead: Lead) => {
		if (lead.existingPatient) {
			try {
				handleOpenPatientCard(lead.existingPatient.id);
				showToast(
					`Открыта амбулаторная карта: ${lead.existingPatient.fullName}`,
					"info",
				);
			} catch (err: unknown) {
				logger.warn("[useLeadPatientCreator] Failed to open existing patient card:", err);
			}
			return;
		}
		if (creatingPatientLeadId) return;
		setCreatingPatientLeadId(lead.id);
		try {
			const res = await createPatientFromLead(lead.id);
			const createdPatientId = readOptionalStringProp(res.patient, "id");
			const targetPatientId = res.patientId || createdPatientId;
			if (res.alreadyExisted) {
				showToast(
					res.message || "Пациент с таким номером уже есть в базе клиники",
					"info",
				);
			} else {
				showToast(
					res.message || `Создана амбулаторная карта: ${lead.name}`,
					"success",
				);
			}
			if (targetPatientId) {
				try {
					handleOpenPatientCard(targetPatientId);
				} catch (err: unknown) {
					logger.warn("[useLeadPatientCreator] Failed to navigate to created patient card:", err);
				}
			}
			await fetchLeads();
		} catch (err: unknown) {
			const text =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось создать карту пациента.";
			showToast(text, "error");
		} finally {
			setCreatingPatientLeadId(null);
		}
	};

	return { creatingPatientLeadId, handleCreatePatientFromLead };
}
