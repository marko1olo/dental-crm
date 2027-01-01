import {
	formatMinorMoney,
	getCurrencySpec,
	majorToMinorUnits,
	minorToMajorNumber,
	type WorldCurrencyCode,
} from "@dental/shared/money";
import { patientAdministrativeProfileSchema, type Patient } from "@dental/shared/patients";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import type { MergedPatientResult } from "./types";
import type { PatientClinicalSafetyProfile } from "../safetyMath";

export interface PatientWithMergeContext extends Patient {
	readonly allergies?: string | null;
	readonly balance?: number | null;
	readonly clinicalSafetyProfile?: Partial<PatientClinicalSafetyProfile> | null;
}

function readAllergyText(patient: Patient): string {
	if (!("allergies" in patient) || patient.allergies === null || patient.allergies === undefined) {
		return "";
	}
	if (typeof patient.allergies === "string") return patient.allergies;
	if (Array.isArray(patient.allergies)) {
		return patient.allergies.filter((item): item is string => typeof item === "string").join("; ");
	}
	return "";
}

function readClinicalSafetyObject(patient: Patient): Record<string, unknown> {
	const direct = "clinicalSafetyProfile" in patient ? Reflect.get(patient, "clinicalSafetyProfile") : null;
	if (isPlainRecord(direct)) return direct;
	const admin = patient.administrativeProfile?.clinicalSafetyProfile;
	return isPlainRecord(admin) ? admin : {};
}

function readBalanceFallback(patient: Patient): number {
	if (typeof patient.balanceRub === "number") return patient.balanceRub;
	const raw = "balance" in patient ? Reflect.get(patient, "balance") : undefined;
	return typeof raw === "number" || typeof raw === "string" ? Number(raw) : 0;
}

function unionAllergies(primary: Patient, duplicate: Patient): string {
	const a = readAllergyText(primary);
	const b = readAllergyText(duplicate);
	const split = (str: string) => str.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
	return Array.from(new Set([...split(a), ...split(b)])).join("; ");
}

function unionSafetyProfile(primary: Patient, duplicate: Patient): {
	unitedProfile: Record<string, unknown>;
	safetyFlags: string[];
} {
	const a = readClinicalSafetyObject(primary);
	const b = readClinicalSafetyObject(duplicate);
	const p: Record<string, unknown> = {
		...a,
		hasLidocaineAllergy: Boolean(a.hasLidocaineAllergy || b.hasLidocaineAllergy),
		hasArticaineAllergy: Boolean(a.hasArticaineAllergy || b.hasArticaineAllergy),
		hasMepivacaineAllergy: Boolean(a.hasMepivacaineAllergy || b.hasMepivacaineAllergy),
		hasSulfiteAllergy: Boolean(a.hasSulfiteAllergy || b.hasSulfiteAllergy),
		hasAnestheticAllergy: Boolean(a.hasAnestheticAllergy || b.hasAnestheticAllergy),
		hasIodineAllergy: Boolean(a.hasIodineAllergy || b.hasIodineAllergy),
		hasAnaphylaxisHistory: Boolean(a.hasAnaphylaxisHistory || b.hasAnaphylaxisHistory),
		hasPacemakerExs: Boolean(a.hasPacemakerExs || b.hasPacemakerExs),
		hasCardiovascularDisease: Boolean(a.hasCardiovascularDisease || b.hasCardiovascularDisease),
		hasHypertension: Boolean(a.hasHypertension || b.hasHypertension),
		takesAnticoagulants: Boolean(a.takesAnticoagulants || b.takesAnticoagulants),
		takesBisphosphonates: Boolean(a.takesBisphosphonates || b.takesBisphosphonates),
		hasDiabetesMellitus: Boolean(a.hasDiabetesMellitus || b.hasDiabetesMellitus),
		hasBronchialAsthma: Boolean(a.hasBronchialAsthma || b.hasBronchialAsthma),
		hasEpilepsy: Boolean(a.hasEpilepsy || b.hasEpilepsy),
		hasHepatitis: Boolean(a.hasHepatitis || b.hasHepatitis),
		hasHiv: Boolean(a.hasHiv || b.hasHiv),
		hasPenicillinAllergy: Boolean(a.hasPenicillinAllergy || b.hasPenicillinAllergy),
		hasLatexAllergy: Boolean(a.hasLatexAllergy || b.hasLatexAllergy),
		hasNsaidAllergy: Boolean(a.hasNsaidAllergy || b.hasNsaidAllergy),
	};
	const flags: string[] = [];
	if (p.hasLidocaineAllergy) flags.push("Аллергия на лидокаин");
	if (p.hasArticaineAllergy) flags.push("Аллергия на артикаин");
	if (p.hasMepivacaineAllergy) flags.push("Аллергия на мепивакаин");
	if (p.hasPacemakerExs) flags.push("Кардиостимулятор (ЭКС)");
	if (p.takesAnticoagulants) flags.push("Антикоагулянтная терапия");
	if (p.takesBisphosphonates) flags.push("Бисфосфонаты (риск остеонекроза)");
	if (p.hasBronchialAsthma) flags.push("Бронхиальная астма");
	if (p.hasDiabetesMellitus) flags.push("Сахарный диабет");
	if (p.hasHypertension) flags.push("Гипертония");
	return { unitedProfile: p, safetyFlags: flags };
}

export function mergePatientRecordsNonDestructive(
	primary: Patient,
	duplicate: Patient,
	reason: string = "Объединение дубликата карты",
	options?: { readonly currencyCode?: WorldCurrencyCode | undefined; readonly locale?: string | undefined },
): MergedPatientResult {
	if (primary.id === duplicate.id) throw new Error("Невозможно объединить карточку саму с собой");
	const currencyCode: WorldCurrencyCode = options?.currencyCode ?? "RUB";
	const spec = getCurrencySpec(currencyCode);
	const locale = options?.locale?.trim() || spec.defaultLocale;
	const primBalRub = readBalanceFallback(primary);
	const dupBalRub = readBalanceFallback(duplicate);
	const primBalMinor = majorToMinorUnits(
		Number.isFinite(primBalRub) ? Number(primBalRub.toFixed(spec.minorUnitDigits)) : 0,
		currencyCode,
	);
	const dupBalMinor = majorToMinorUnits(
		Number.isFinite(dupBalRub) ? Number(dupBalRub.toFixed(spec.minorUnitDigits)) : 0,
		currencyCode,
	);
	const combinedBalanceMinor = primBalMinor + dupBalMinor;
	const combinedBalanceRub = minorToMajorNumber(combinedBalanceMinor, currencyCode);

	const unitedAllergies = unionAllergies(primary, duplicate);
	const { unitedProfile, safetyFlags } = unionSafetyProfile(primary, duplicate);

	const mergedAdminRaw: Record<string, unknown> = {
		...(isPlainRecord(primary.administrativeProfile) ? primary.administrativeProfile : {}),
	};
	if (isPlainRecord(duplicate.administrativeProfile)) {
		for (const [k, v] of Object.entries(duplicate.administrativeProfile)) {
			const current = mergedAdminRaw[k];
			if ((current === null || current === undefined || current === "") && v) {
				mergedAdminRaw[k] = v;
			}
		}
	}
	mergedAdminRaw.clinicalSafetyProfile = unitedProfile;
	const parsedAdmin = patientAdministrativeProfileSchema.safeParse(mergedAdminRaw);
	const unitedAdmin: Patient["administrativeProfile"] = parsedAdmin.success
		? parsedAdmin.data
		: primary.administrativeProfile;

	const auditNote = `[Аудит объединения карт: ${new Date().toISOString()}] Карточка объединена с дубликатом «${duplicate.fullName}» (ID: ${duplicate.id}). Причина: ${reason}.`;
	const combinedNotes = [primary.notes?.trim() || "", duplicate.notes?.trim() ? `Заметки из дубликата: ${duplicate.notes.trim()}` : "", auditNote]
		.filter(Boolean).join("\n\n");

	const primaryPatient: Patient & { allergies?: string; clinicalSafetyProfile?: Record<string, unknown> } = {
		...primary,
		phone: primary.phone || duplicate.phone,
		birthDate: primary.birthDate || duplicate.birthDate,
		email: primary.email || duplicate.email,
		balanceRub: combinedBalanceRub,
		familyGroupId: primary.familyGroupId || duplicate.familyGroupId,
		notes: combinedNotes,
		administrativeProfile: unitedAdmin,
		allergies: unitedAllergies,
		clinicalSafetyProfile: unitedProfile,
	};

	const archivedDuplicatePatient: Patient = {
		...duplicate,
		status: "archived",
		mergedIntoPatientId: primary.id,
		notes: `[Объединение] Карточка объединена в основную карту «${primary.fullName}» (ID: ${primary.id}).`,
	};

	const formattedBalance = formatMinorMoney(combinedBalanceMinor, { currencyCode, locale });
	const summary = `Слияние завершено: баланс объединён (${formattedBalance}). Аллергии и соматические риски объединены (${safetyFlags.length} факторов). Карта «${duplicate.fullName}» переведена в архив как merged_into.`;

	return {
		primaryPatient,
		archivedDuplicatePatient,
		combinedBalanceRub,
		unitedAllergies,
		unitedSafetyFlags: safetyFlags,
		summary,
	};
}
