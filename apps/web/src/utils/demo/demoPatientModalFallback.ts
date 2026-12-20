/**
 * demoPatientModalFallback.ts
 *
 * Демо-слой: сборка fallback-пациента для модалки карты пациента.
 * Прод-код (usePatientCardModalState) вызывает его ТОЛЬКО когда
 * isDemoShowcaseMode() === true — явный инжектируемый флаг,
 * без NODE_ENV-сниффинга (R7 6Г, п.8-9).
 */

import { kopecksToRubles } from "@dental/shared";
import { DEMO_PATIENT_CATALOG } from "./demoPatientCatalog.js";
import { DEMO_SHOWCASE_MODAL_PATIENT } from "../../components/patients/patientCardModalModules/patientCardModalTypes.js";

export interface DemoModalPatientFallback {
	id?: string | null | undefined;
	fullName?: string | null | undefined;
	phone?: string | null | undefined;
	birthDate?: string | null | undefined;
	balanceKopecks?: number | null | undefined;
	patientBalanceRub?: number | string | null | undefined;
	doctorClinicalNotes?: string | null | undefined;
	acquisitionSource?: string | null | undefined;
}

/**
 * Fallback-пациент модалки в демо-режиме: пациент из демо-каталога
 * по id, иначе канонический showcase-пациент модалки.
 */
export function resolveDemoModalPatientFallback(targetId: string | null | undefined): DemoModalPatientFallback {
	const demoMatch = targetId ? DEMO_PATIENT_CATALOG.find((p) => p.id === targetId) : null;
	if (demoMatch) {
		return {
			id: demoMatch.id,
			fullName: demoMatch.fullName,
			phone: demoMatch.phone,
			birthDate: demoMatch.birthDate,
			balanceKopecks: demoMatch.balanceKopecks,
			patientBalanceRub: kopecksToRubles(demoMatch.balanceKopecks),
			doctorClinicalNotes: demoMatch.notes,
		};
	}
	return DEMO_SHOWCASE_MODAL_PATIENT;
}
