/**
 * databaseToolsRegistry.ts — Реестр и словарь всех инструментов базы данных CRM для ИИ-ассистента.
 * Мандаты: 8b (<= 120 строк), 8e (автономия врача), 8n (соло-практика).
 */

import type { AnyDentalToolEntry } from "../types.js";
import { configureClinicSetupTool } from "./configureClinicSetupTool.js";
import { createAppointmentTool } from "./createAppointmentTool.js";
import { getAvailableSlotsTool } from "./getAvailableSlotsTool.js";
import { createInvoiceDraftTool } from "./createInvoiceDraftTool.js";
import { importClinicDataFileTool } from "./importClinicDataFileTool.js";
import { patientEmkTool, getPatientEmrTool } from "./patientEmkTool.js";
import { patientSearchTool } from "./patientSearchTool.js";
import { printDocumentTool } from "./printDocumentTool.js";
import { searchServicesTool } from "./servicePriceListTool.js";
import { treatmentRecordTool } from "./treatmentRecordTool.js";
import { updateToothStatusTool } from "./updateToothStatusTool.js";

/**
 * Полный список инструментов взаимодействия с базой данных CRM
 */
export const databaseToolsRegistry: readonly AnyDentalToolEntry[] = [
	getPatientEmrTool,
	searchServicesTool,
	updateToothStatusTool,
	createAppointmentTool,
	getAvailableSlotsTool,
	createInvoiceDraftTool,
	patientSearchTool,
	treatmentRecordTool,
	printDocumentTool,
	configureClinicSetupTool,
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
	createInvoiceDraftTool,
	patientSearchTool,
	treatmentRecordTool,
	printDocumentTool,
	configureClinicSetupTool,
	importClinicDataFileTool,
};
