/**
 * databaseToolsRegistry.ts — Реестр и словарь всех инструментов базы данных CRM для ИИ-ассистента.
 * Мандаты: 8b, 8e (автономия врача), 8n (соло-практика и ролевая изоляция).
 */

import type { AnyDentalToolEntry } from "../types.js";
import { configureClinicSetupTool } from "./configureClinicSetupTool.js";
import { createAppointmentTool } from "./createAppointmentTool.js";
import { navigateCrmUiTool } from "./crmUiNavigationTool.js";
import { getAvailableSlotsTool } from "./getAvailableSlotsTool.js";
import { createInvoiceDraftTool } from "./createInvoiceDraftTool.js";
import { importClinicDataFileTool } from "./importClinicDataFileTool.js";
import { manageBillingCashboxTool } from "./manageBillingCashboxTool.js";
import { manageClinicalSpecialtiesTool } from "./manageClinicalSpecialtiesTool.js";
import { manageClinicSettingsCatalogTool } from "./manageClinicSettingsCatalogTool.js";
import { manageCommunicationsTool } from "./manageCommunicationsTool.js";
import { manageDocumentsConsentsTool } from "./manageDocumentsConsentsTool.js";
import { manageInventoryLabTool } from "./manageInventoryLabTool.js";
import { managePatientTool } from "./managePatientTool.js";
import { manageStaffAnalyticsTool } from "./manageStaffAnalyticsTool.js";
import { manageTreatmentPlansTool } from "./manageTreatmentPlansTool.js";
import {
	createClinicFollowUpTaskTool,
	getClinicOpsSnapshotTool,
	getPatientBillingTool,
} from "./patientBillingAndClinicOpsTools.js";
import { patientEmkTool, getPatientEmrTool } from "./patientEmkTool.js";
import { patientSearchTool } from "./patientSearchTool.js";
import { printDocumentTool } from "./printDocumentTool.js";
import {
	getScheduleOverviewTool,
	updateAppointmentTool,
} from "./scheduleOverviewAndManageTools.js";
import { searchServicesTool } from "./servicePriceListTool.js";
import { treatmentRecordTool } from "./treatmentRecordTool.js";
import { updateToothStatusTool } from "./updateToothStatusTool.js";

/**
 * Полный список инструментов взаимодействия с базой данных CRM (26 инструментов).
 */
export const databaseToolsRegistry: readonly AnyDentalToolEntry[] = [
	getPatientEmrTool,
	patientSearchTool,
	managePatientTool,
	searchServicesTool,
	updateToothStatusTool,
	manageClinicalSpecialtiesTool,
	manageTreatmentPlansTool,
	createAppointmentTool,
	getAvailableSlotsTool,
	getScheduleOverviewTool,
	updateAppointmentTool,
	createInvoiceDraftTool,
	getPatientBillingTool,
	manageBillingCashboxTool,
	getClinicOpsSnapshotTool,
	manageInventoryLabTool,
	createClinicFollowUpTaskTool,
	manageCommunicationsTool,
	manageStaffAnalyticsTool,
	navigateCrmUiTool,
	treatmentRecordTool,
	printDocumentTool,
	manageDocumentsConsentsTool,
	configureClinicSetupTool,
	manageClinicSettingsCatalogTool,
	importClinicDataFileTool,
] as const;

/**
 * Словарь инструментов базы данных для O(1) поиска по имени
 */
function buildDatabaseToolsMap(
	tools: readonly AnyDentalToolEntry[],
): Readonly<Record<string, AnyDentalToolEntry>> {
	const map: Record<string, AnyDentalToolEntry> = {};
	for (const tool of tools) {
		map[tool.name] = tool;
	}
	return Object.freeze(map);
}

export const databaseToolsMap: Readonly<Record<string, AnyDentalToolEntry>> =
	buildDatabaseToolsMap(databaseToolsRegistry);

export {
	getPatientEmrTool,
	patientEmkTool,
	searchServicesTool,
	updateToothStatusTool,
	createAppointmentTool,
	getAvailableSlotsTool,
	getScheduleOverviewTool,
	updateAppointmentTool,
	createInvoiceDraftTool,
	getPatientBillingTool,
	getClinicOpsSnapshotTool,
	createClinicFollowUpTaskTool,
	navigateCrmUiTool,
	patientSearchTool,
	treatmentRecordTool,
	printDocumentTool,
	configureClinicSetupTool,
	importClinicDataFileTool,
	managePatientTool,
	manageTreatmentPlansTool,
	manageBillingCashboxTool,
	manageDocumentsConsentsTool,
	manageInventoryLabTool,
	manageClinicalSpecialtiesTool,
	manageStaffAnalyticsTool,
	manageCommunicationsTool,
	manageClinicSettingsCatalogTool,
};
