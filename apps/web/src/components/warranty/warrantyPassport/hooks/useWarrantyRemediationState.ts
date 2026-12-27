import { useCallback, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { createWarrantyRemediationOrder, type WarrantyItem, type WarrantyRemediationOrder } from "../../warrantyEngine.js";
import { getWarrantyDefectTemplate, type WarrantyDefectType, type WarrantyRemediationMaterialItem } from "../../warrantyPresets.js";
import { denteClinicalMutationHeaders } from "../../../../lib/denteRequestHeaders";
import { resolveActiveOfflineOrgScope, UNSCOPED_OFFLINE_ORG_SCOPE } from "../../../../lib/orgScope";
import { isPlainRecord, readApiErrorMessage } from "../../../../lib/apiResponseHandler";
import { createWarrantyClaim } from "../../../../features/medlegal/medlegalApi";
import { createPatientReclamationApi } from "../../../../services/patientsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import type { WarrantyPatientMeta } from "../types";

export interface UseWarrantyRemediationParams {
	certificateId: string;
	persistedCertificateId?: string | null | undefined;
	organizationId?: string | null | undefined;
	patient?: WarrantyPatientMeta | null | undefined;
	doctorId?: string | null | undefined;
	doctorName?: string | null | undefined;
	doctorSpecialty?: string | null | undefined;
	clinicName?: string | null | undefined;
	items: WarrantyItem[];
	onRemediationCreated?: ((order: WarrantyRemediationOrder) => void) | undefined;
	onClaimPersisted?: (() => void) | undefined;
}

export function useWarrantyRemediationState({
	certificateId, persistedCertificateId, organizationId, patient, doctorId, doctorName, doctorSpecialty, clinicName, items, onRemediationCreated, onClaimPersisted,
}: UseWarrantyRemediationParams) {
	const [remediations, setRemediations] = useState<WarrantyRemediationOrder[]>([]);
	const [selectedRemediationTooth, setSelectedRemediationTooth] = useState(items[0]?.toothNumber ?? "");
	const [selectedDefectType, setSelectedDefectType] = useState<WarrantyDefectType>("filling_loss");
	const [customRemediationFinding, setCustomRemediationFinding] = useState("");
	const [customRemediationAction, setCustomRemediationAction] = useState("");
	const [remediationMaterials, setRemediationMaterials] = useState<WarrantyRemediationMaterialItem[]>([]);
	const [remediationNotes, setRemediationNotes] = useState("");
	const [remediationSuccessNotice, setRemediationSuccessNotice] = useState<string | null>(null);

	const handleSelectDefectType = (dtype: WarrantyDefectType) => {
		setSelectedDefectType(dtype);
		const tmpl = getWarrantyDefectTemplate(dtype);
		setCustomRemediationFinding(tmpl.clinicalDescription);
		setCustomRemediationAction(tmpl.recommendedAction);
		setRemediationMaterials([...tmpl.defaultMaterials]);
		setRemediationSuccessNotice(null);
	};

	const handleCreateRemediation = async () => {
		const tooth = selectedRemediationTooth || (items[0]?.toothNumber ?? "—");
		const matchedItem = items.find((it) => it.toothNumber === tooth);
		const order = createWarrantyRemediationOrder({
			certificateId, toothNumber: tooth, originalWorkTitle: matchedItem?.clinicalWorkTitle || "Ранее выполненная работа",
			defectType: selectedDefectType, doctorName: doctorName || "Лечащий врач-стоматолог", doctorSpecialty: doctorSpecialty || "Врач-стоматолог",
			patientFullName: patient?.fullName || "Пациент стоматологической клиники", patientCardNumber: patient?.cardNumber || "МК-2026",
			clinicName: clinicName || "Стоматологическая клиника", customFinding: customRemediationFinding,
			customAction: customRemediationAction, materials: remediationMaterials, notes: remediationNotes,
		});

		setRemediations((prev) => [order, ...prev]);
		const isLab = ["ceramic_chip", "crown_decementation", "denture_fracture", "screw_loosening"].includes(selectedDefectType) ||
			matchedItem?.category === "ceramic_crown_veneer" || matchedItem?.category === "removable_prosthesis";
		const ztlNote = isLab ? ` • [ЗТЛ: рекламация. Наряд: ${matchedItem?.labOrderNumber || "б/н"}]` : "";

		// Мандат 8v: Реальное фоновое списание расходных материалов со склада по гарантийному акту (/api/inventory/:orgId/deduct)
		let stockDeductedOnServer = remediationMaterials.length === 0;
		if (remediationMaterials && remediationMaterials.length > 0) {
			try {
				const scopedOrgId = resolveActiveOfflineOrgScope(organizationId);
				const resolvedOrgId = scopedOrgId !== UNSCOPED_OFFLINE_ORG_SCOPE ? scopedOrgId : null;
				const deductUrl = resolvedOrgId
					? `/api/inventory/${encodeURIComponent(resolvedOrgId)}/deduct`
					: "/api/inventory/deduct";
				const deductRes = await fetch(deductUrl, {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						...(resolvedOrgId ? { organizationId: resolvedOrgId } : {}),
						reason: `Списание по гарантийному акту ${order.orderNumber} (Зуб ${tooth}): ${order.defectTitle}`,
						operationTitle: `Гарантийное устранение ${order.orderNumber}`,
						allowOverdraft: true,
						items: remediationMaterials.map((m) => ({
							itemName: m.name,
							quantity: m.quantity || 1,
							allowOverdraft: true,
						})),
					}),
				});
				if (deductRes.ok) {
					stockDeductedOnServer = true;
				} else {
					let errText = "";
					try {
						errText = await deductRes.text();
					} catch (readErr: unknown) {
						clientLogger.warn("[useWarrantyRemediationState] Не удалось прочитать текст ошибки списания", readErr, {
							module: "Warranty",
						});
					}
					clientLogger.warn("[useWarrantyRemediationState] Ошибка списания расходников по гарантии", {
						status: deductRes.status,
						errText,
					}, { module: "Warranty" });
				}
			} catch (whErr) {
				clientLogger.warn("[useWarrantyRemediationState] Non-blocking warehouse deduct error", whErr, {
					module: "Warranty",
				});
			}
		}

		setRemediationSuccessNotice(
			`Акт ${order.orderNumber} (0 ₽) успешно сформирован!${isLab ? " Рекламация в ЗТЛ создана." : ""} ${
				stockDeductedOnServer ? "Материалы списаны со склада." : "Списание со склада ожидает синхронизации."
			}`,
		);

		if (patient?.id) {
			try {
				let effectiveDoctorId =
					doctorId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(doctorId)
						? doctorId
						: undefined;

				if (!effectiveDoctorId && typeof window !== "undefined") {
					const activeUserRaw = localStorage.getItem("dente_cached_active_staff_user");
					if (activeUserRaw) {
						try {
							const parsedUser: unknown = JSON.parse(activeUserRaw);
							const userIdCandidate = isPlainRecord(parsedUser) ? parsedUser.id : null;
							if (typeof userIdCandidate === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userIdCandidate)) {
								effectiveDoctorId = userIdCandidate;
							}
						} catch (parseErr: unknown) {
							clientLogger.warn("[useWarrantyRemediationState] Не удалось прочитать профиль активного сотрудника", parseErr, {
								module: "Warranty",
							});
						}
					}
				}

				const numericTooth = Number.parseInt(tooth.replace(/\D/g, ""), 10);
				const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
				const validWarrantyUuid =
					persistedCertificateId && uuidRegex.test(persistedCertificateId)
						? persistedCertificateId
						: null;
				const baseDetails = `Гарантийный случай: ${order.defectTitle} (Зуб ${tooth}). ${customRemediationFinding || ""}${ztlNote}`;
				const complicationDetails =
					certificateId && !baseDetails.includes(certificateId)
						? `${baseDetails} [Паспорт: ${certificateId}]`
						: baseDetails;

				let reclamationSaved = false;
				try {
					await createPatientReclamationApi(
						patient.id,
						{
							complicationDetails,
							proposedAction: `Гарантийная переделка (0 ₽): ${customRemediationAction || ""}`,
							...(effectiveDoctorId ? { doctorId: effectiveDoctorId } : {}),
							toothNumber: Number.isFinite(numericTooth) ? numericTooth : undefined,
							warrantyCertificateId: validWarrantyUuid,
							...(certificateId ? { certificateNumber: certificateId } : {}),
							defectType: selectedDefectType,
						},
						{ idempotencyKey: generateUuidV7() },
					);
					reclamationSaved = true;
				} catch (reclErr: unknown) {
					const errMsg = reclErr instanceof Error ? reclErr.message : "Ошибка сохранения рекламации";
					clientLogger.warn("[useWarrantyRemediationState] Ошибка фиксации рекламации", { errMsg }, { module: "Warranty" });
					showToast(`Внимание: рекламация не зафиксирована на сервере (${errMsg})`, "error");
				}
				if (reclamationSaved) {
					if (uuidRegex.test(patient.id)) {
						try {
							await createWarrantyClaim({
								certificateId: validWarrantyUuid,
								patientId: patient.id,
								originalDoctorId: effectiveDoctorId ?? null,
								toothNumberFdi: Number.isFinite(numericTooth) && numericTooth >= 11 && numericTooth <= 85 ? numericTooth : null,
								defectDescription: `${order.defectTitle}. ${customRemediationFinding || "Гарантийное обращение"}`.slice(0, 4000),
								responsibility: "undetermined",
								reason: remediationNotes || order.remediationAction,
							});
							onClaimPersisted?.();
						} catch (claimErr) {
							clientLogger.warn("[useWarrantyRemediationState] Ошибка записи гарантийного случая", claimErr, {
								module: "Warranty",
							});
						}
					}
					showToast(
						stockDeductedOnServer
							? `Акт ${order.orderNumber} (0 ₽) оформлен. Расходники списаны по гарантии.`
							: `Акт ${order.orderNumber} (0 ₽) оформлен.`,
						"success",
					);
				}
			} catch (err: unknown) {
				const errMsg = err instanceof Error ? err.message : "Не удалось связаться с сервером";
				clientLogger.error("[useWarrantyRemediationState] Failed to persist warranty reclamation to backend", err, {
					module: "Warranty",
				});
				showToast(`Сбой сохранения рекламации: ${errMsg}`, "error");
			}
		} else {
			showToast(`Акт ${order.orderNumber} (0 ₽) сформирован локально.`, "info");
		}
		if (onRemediationCreated) onRemediationCreated(order);
	};

	const handleOpenRemediation = useCallback((targetTooth?: string) => {
		if (targetTooth) setSelectedRemediationTooth(targetTooth);
		else if (items[0]) setSelectedRemediationTooth(items[0].toothNumber);
	}, [items]);

	return {
		remediations, setRemediations, selectedRemediationTooth, setSelectedRemediationTooth,
		selectedDefectType, setSelectedDefectType, customRemediationFinding, setCustomRemediationFinding,
		customRemediationAction, setCustomRemediationAction, remediationMaterials, setRemediationMaterials,
		remediationNotes, setRemediationNotes, remediationSuccessNotice, setRemediationSuccessNotice,
		handleSelectDefectType, handleCreateRemediation, handleOpenRemediation,
	};
}
