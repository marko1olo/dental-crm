/**
 * @file calculatorRegistry.ts
 * @description Реестр и карта клинических калькуляторов и протокольных инструментов DENTE AI.
 */
import { chiefComplaintTranslatorTool, translatePatientComplaintSchema, translatePatientComplaintTool } from "./chiefComplaintTranslatorTool.js";
import { clinicalMaterialsTool, compareDentalMaterialsSchema, compareDentalMaterialsTool } from "./clinicalMaterialsTool.js";
import {
	clinicalProtocolTool,
	generateClinicalProtocolEntryTool,
	generateClinicalProtocolSchema,
	generateClinicalProtocolTool,
} from "./clinicalProtocolTool.js";
import { consiliumTool, multidisciplinaryConciliumSchema, multidisciplinaryConciliumTool } from "./consiliumTool.js";

export const clinicalCalculatorTools = [
	generateClinicalProtocolEntryTool,
	generateClinicalProtocolTool,
	multidisciplinaryConciliumTool,
	translatePatientComplaintTool,
	compareDentalMaterialsTool,
] as const;

export const clinicalCalculatorSchemas = {
	generate_clinical_protocol_entry: generateClinicalProtocolSchema,
	generate_clinical_protocol: generateClinicalProtocolSchema,
	multidisciplinary_concilium: multidisciplinaryConciliumSchema,
	translate_patient_complaint: translatePatientComplaintSchema,
	compare_dental_materials: compareDentalMaterialsSchema,
} as const;

export const clinicalCalculatorToolsMap = {
	generate_clinical_protocol_entry: generateClinicalProtocolEntryTool,
	generate_clinical_protocol: generateClinicalProtocolTool,
	multidisciplinary_concilium: multidisciplinaryConciliumTool,
	translate_patient_complaint: translatePatientComplaintTool,
	compare_dental_materials: compareDentalMaterialsTool,
} as const;

export function isClinicalCalculatorTool(name: string): name is keyof typeof clinicalCalculatorToolsMap {
	return Object.prototype.hasOwnProperty.call(clinicalCalculatorToolsMap, name);
}
