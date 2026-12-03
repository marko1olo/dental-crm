import type { StaffProfileExtended, StaffRole } from "@dental/shared";
import { useState } from "react";
import { denteClinicalMutationHeaders } from "../../../../lib/denteRequestHeaders";
import { generateUuidV7 } from "../../../warranty/warrantyIdUtils";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";

export function useStaffProfileForm(
	staffMember: StaffProfileExtended,
	onSaved: (updated: StaffProfileExtended) => void,
	onClose: () => void,
) {
	const [fullName, setFullName] = useState(staffMember.fullName || "");
	const [role, setRole] = useState<StaffRole>(staffMember.role || "doctor");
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
	const [canSignMedicalRecords, setCanSignMedicalRecords] = useState<boolean>(staffMember.canSignMedicalRecords ?? (staffMember.role === "doctor"));
	const [canManageMoney, setCanManageMoney] = useState<boolean>(staffMember.canManageMoney ?? (staffMember.role === "administrator" || staffMember.role === "owner"));
	const [canManageImports, setCanManageImports] = useState<boolean>(staffMember.canManageImports ?? (staffMember.role === "owner"));
	const [isSaving, setIsSaving] = useState(false);

	const handleSave = async () => {
		if (!fullName.trim()) {
			showToast("Укажите ФИО сотрудника", "warning");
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
				baseSalaryRub: Number(baseSalaryRub) || 0,
				commissionPct: Math.min(100, Math.max(0, Number(commissionPct) || 0)),
				materialCostDeductionPct: Math.min(100, Math.max(0, Number(materialCostDeductionPct) || 0)),
				labCostDeductionPct: Math.min(100, Math.max(0, Number(labCostDeductionPct) || 0)),
				canSignMedicalRecords,
				canManageMoney,
				canManageImports,
			};
			const res = await fetch(`/api/staff/${staffMember.id}/profile`, {
				method: "PUT",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify(payload),
			});
			if (!res.ok) {
				let errorJson: { message?: string } = {};
				try {
					errorJson = (await res.json()) as { message?: string };
				} catch (parseErr) {
					clientLogger.warn("[useStaffProfileForm] Failed to parse error JSON:", parseErr);
				}
				showToast(errorJson.message || "Не удалось сохранить профиль", "error");
				return;
			}
			const savedProfile = (await res.json()) as StaffProfileExtended;
			showToast("Карточка сотрудника сохранена", "success");
			onSaved(savedProfile || { ...staffMember, ...payload });
			onClose();
		} catch (err) {
			clientLogger.warn("[useStaffProfileForm] Failed to save staff profile:", err);
			showToast("Ошибка связи с сервером", "error");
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
		canManageImports, setCanManageImports, isSaving, handleSave,
	};
}
