import type { StaffProfileExtended, StaffRole } from "@dental/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { parseStrictFiniteNumber, parseStrictRublesInput } from "../../../../utils/strictNumberParsing";
import {
	fetchStaffProfileApi,
	readSettingsErrorMessage,
	settingsMutateUnknown,
} from "../../../../services/settingsApi";
import { deriveDefaultStaffAuthorityFlags } from "../authority/authorityTypes";

export function useStaffProfileForm(
	staffMember: StaffProfileExtended,
	onSaved: (updated: StaffProfileExtended) => void,
	onClose: () => void,
) {
	const [fullName, setFullName] = useState(staffMember.fullName || "");
	const [role, setRole] = useState<StaffRole | "">(staffMember.role ?? "");
	const [phone, setPhone] = useState(staffMember.phone || "");
	const [email, setEmail] = useState(staffMember.email || "");
	const [color, setColor] = useState(staffMember.color || "#3b82f6");
	const [specialties, setSpecialties] = useState<string[]>(staffMember.specialties || ["universal"]);
	const [snils, setSnils] = useState(staffMember.snils || "");
	const [inn, setInn] = useState(staffMember.inn || "");
	const [medicalBookNumber, setMedicalBookNumber] = useState(staffMember.medicalBookNumber || "");
	const [medicalBookCheckupDate, setMedicalBookCheckupDate] = useState(staffMember.medicalBookCheckupDate || "");
	const [minzdravAccreditationDate, setMinzdravAccreditationDate] = useState(staffMember.minzdravAccreditationDate || "");
	const [minzdravAccreditationSpecialty, setMinzdravAccreditationSpecialty] = useState(staffMember.minzdravAccreditationSpecialty || "");
	const [clinicalNotes, setClinicalNotes] = useState(staffMember.clinicalNotes || "");
	const [managementNotes, setManagementNotes] = useState(staffMember.managementNotes || "");
	const [assignedBranches, setAssignedBranches] = useState<string[]>(staffMember.assignedBranches || []);
	const [assignedChairIds, setAssignedChairIds] = useState<string[]>(staffMember.assignedChairIds || []);
	const [priceCategory, setPriceCategory] = useState(staffMember.priceCategory || "standard");
	const [baseSalaryRub, setBaseSalaryRub] = useState<number>(staffMember.baseSalaryRub || 0);
	const [commissionPct, setCommissionPct] = useState<number>(staffMember.commissionPct || 0);
	const [materialCostDeductionPct, setMaterialCostDeductionPct] = useState<number>(staffMember.materialCostDeductionPct || 0);
	const [labCostDeductionPct, setLabCostDeductionPct] = useState<number>(staffMember.labCostDeductionPct || 0);
	const defaultAuthorityFlags = deriveDefaultStaffAuthorityFlags(staffMember.role);
	const [canSignMedicalRecords, setCanSignMedicalRecords] = useState<boolean>(
		staffMember.canSignMedicalRecords ?? defaultAuthorityFlags.canSignMedicalRecords,
	);
	const [canManageMoney, setCanManageMoney] = useState<boolean>(
		staffMember.canManageMoney ?? defaultAuthorityFlags.canManageMoney,
	);
	const [canManageImports, setCanManageImports] = useState<boolean>(
		staffMember.canManageImports ?? defaultAuthorityFlags.canManageImports,
	);
	const [isSaving, setIsSaving] = useState(false);
	const [isHydratingProfile, setIsHydratingProfile] = useState(false);
	const dirtyRef = useRef(false);
	const payrollFieldErrorsRef = useRef<Record<string, boolean>>({});

	const setPayrollFieldError = useCallback((field: string, hasError: boolean) => {
		payrollFieldErrorsRef.current[field] = hasError;
	}, []);

	useEffect(() => {
		const staffId = staffMember.id?.trim();
		if (!staffId) return;
		dirtyRef.current = false;
		const controller = new AbortController();
		setIsHydratingProfile(true);
		void fetchStaffProfileApi(staffId, { signal: controller.signal })
			.then((fresh) => {
				if (controller.signal.aborted || dirtyRef.current) return;
				if (fresh.fullName) setFullName(fresh.fullName);
				if (fresh.phone !== undefined) setPhone(fresh.phone ?? "");
				if (fresh.email !== undefined) setEmail(fresh.email ?? "");
				if (Array.isArray(fresh.specialties) && fresh.specialties.length > 0) {
					setSpecialties(fresh.specialties);
				}
				if (typeof fresh.baseSalaryRub === "number") setBaseSalaryRub(fresh.baseSalaryRub);
				if (typeof fresh.commissionPct === "number") setCommissionPct(fresh.commissionPct);
				if (typeof fresh.canSignMedicalRecords === "boolean") {
					setCanSignMedicalRecords(fresh.canSignMedicalRecords);
				}
				if (typeof fresh.canManageMoney === "boolean") {
					setCanManageMoney(fresh.canManageMoney);
				}
				if ("medicalBookNumber" in fresh && (typeof fresh.medicalBookNumber === "string" || fresh.medicalBookNumber === null)) {
					setMedicalBookNumber(fresh.medicalBookNumber ?? "");
				}
				if ("medicalBookCheckupDate" in fresh && (typeof fresh.medicalBookCheckupDate === "string" || fresh.medicalBookCheckupDate === null)) {
					setMedicalBookCheckupDate(fresh.medicalBookCheckupDate ?? "");
				}
				if ("minzdravAccreditationDate" in fresh && (typeof fresh.minzdravAccreditationDate === "string" || fresh.minzdravAccreditationDate === null)) {
					setMinzdravAccreditationDate(fresh.minzdravAccreditationDate ?? "");
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[useStaffProfileForm] Failed to hydrate staff profile", err, {
					module: "useStaffProfileForm",
					staffId,
				});
			})
			.finally(() => {
				if (!controller.signal.aborted) {
					setIsHydratingProfile(false);
				}
			});
		return () => controller.abort();
	}, [staffMember.id]);

	const handleSave = async () => {
		if (!fullName.trim()) {
			showToast("Укажите ФИО сотрудника", "warning");
			return;
		}
		if (!role) {
			showToast("Выберите должность сотрудника", "warning");
			return;
		}
		if (Object.values(payrollFieldErrorsRef.current).some(Boolean)) {
			showToast("Проверьте числовые поля в блоке ставок ЗП и исправьте ошибки", "warning");
			return;
		}
		const parsedBaseSalary = parseStrictRublesInput(baseSalaryRub);
		if (parsedBaseSalary === null || parsedBaseSalary < 0) {
			showToast("Проверьте окладную часть: введите неотрицательную сумму цифрами", "warning");
			return;
		}
		const parsedCommissionPct = parseStrictFiniteNumber(commissionPct);
		const parsedMatDeductPct = parseStrictFiniteNumber(materialCostDeductionPct);
		const parsedLabDeductPct = parseStrictFiniteNumber(labCostDeductionPct);
		if (
			parsedCommissionPct === null || parsedCommissionPct < 0 || parsedCommissionPct > 100 ||
			parsedMatDeductPct === null || parsedMatDeductPct < 0 || parsedMatDeductPct > 100 ||
			parsedLabDeductPct === null || parsedLabDeductPct < 0 || parsedLabDeductPct > 100
		) {
			showToast("Проверьте ставки и удержания: укажите процент от 0 до 100", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
			const payload: Partial<StaffProfileExtended> = {
				fullName: fullName.trim(),
				role,
				phone: phone.trim() || null,
				email: email.trim() || null,
				color,
				specialties: (specialties?.length ? specialties : ["universal"]) as StaffProfileExtended["specialties"],
				snils: snils.trim() || null,
				inn: inn.trim() || null,
				medicalBookNumber: medicalBookNumber.trim() || null,
				medicalBookCheckupDate: medicalBookCheckupDate.trim() || null,
				minzdravAccreditationDate: minzdravAccreditationDate.trim() || null,
				minzdravAccreditationSpecialty: minzdravAccreditationSpecialty.trim() || null,
				clinicalNotes: clinicalNotes.trim() || null,
				managementNotes: managementNotes.trim() || null,
				assignedBranches: assignedBranches.filter((id) => uuidPattern.test(id)),
				assignedChairIds: assignedChairIds.filter((id) => uuidPattern.test(id)),
				priceCategory,
				baseSalaryRub: parsedBaseSalary,
				commissionPct: parsedCommissionPct,
				materialCostDeductionPct: parsedMatDeductPct,
				labCostDeductionPct: parsedLabDeductPct,
				canSignMedicalRecords,
				canManageMoney,
				canManageImports,
			};
			const savedRaw = await settingsMutateUnknown(
				"PUT",
				`/api/staff/${encodeURIComponent(staffMember.id)}/profile`,
				payload,
				undefined,
				"Не удалось сохранить профиль",
			);
			const nextMember: StaffProfileExtended = {
				...staffMember,
				...payload,
				...(isPlainRecord(savedRaw) ? savedRaw : {}),
			};
			showToast("Карточка сотрудника сохранена", "success");
			onSaved(nextMember);
			onClose();
		} catch (err) {
			clientLogger.warn("[useStaffProfileForm] Failed to save staff profile:", err);
			showToast(readSettingsErrorMessage(err, "Ошибка связи с сервером"), "error");
		} finally {
			setIsSaving(false);
		}
	};

	return {
		fullName, setFullName, role, setRole, phone, setPhone, email, setEmail, color, setColor,
		specialties, setSpecialties, snils, setSnils, inn, setInn,
		medicalBookNumber, setMedicalBookNumber, medicalBookCheckupDate, setMedicalBookCheckupDate,
		minzdravAccreditationDate, setMinzdravAccreditationDate, minzdravAccreditationSpecialty, setMinzdravAccreditationSpecialty,
		clinicalNotes, setClinicalNotes, managementNotes, setManagementNotes,
		assignedBranches, setAssignedBranches, assignedChairIds, setAssignedChairIds,
		priceCategory, setPriceCategory, baseSalaryRub, setBaseSalaryRub, commissionPct, setCommissionPct,
		materialCostDeductionPct, setMaterialCostDeductionPct, labCostDeductionPct, setLabCostDeductionPct,
		canSignMedicalRecords, setCanSignMedicalRecords, canManageMoney, setCanManageMoney,
		canManageImports, setCanManageImports, isSaving, isHydratingProfile, setPayrollFieldError, handleSave,
	};
}
