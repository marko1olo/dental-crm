import { useState, useEffect } from "react";
import { showToast } from "../../GlobalToast";
import { rublesToKopecks } from "@dental/shared";
import {
	issueLabWarrantyPassportApi,
	updateLabPipelineStageApi,
} from "../../../services/labOrdersApi";
import { checkDentalLabFinancialGate, createDoctorClinicalOverride } from "../dentalLabFinancialGateEngine";
import {
	type LabOrderStageKey,
	LAB_ORDER_STAGES,
	calculateLabFinancialSplit,
	type DentalLabOrderData,
} from "../labMath";

const LAB_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapStageKeyToPipelineStage(stage: LabOrderStageKey): string {
	switch (stage) {
		case "sent":
		case "sent_to_lab":
		case "impression_scan":
			return "impression_scan";
		case "in_progress":
		case "cad_modeling":
			return "cad_modeling";
		case "fitting":
		case "framework_fitting":
			return "framework_fitting";
		case "ceramic_layering":
			return "ceramic_glazing";
		case "ready":
			return "otk_control";
		case "ready_in_clinic":
			return "clinic_delivery";
		case "completed":
		default:
			return "ready_fixation";
	}
}

export interface UseLabTrackingStateProps {
	order: DentalLabOrderData | null;
	patientDepositRub?: number | undefined;
	stageTotalRub?: number | undefined;
	stagePaidRub?: number | undefined;
	chiefDoctorName?: string | undefined;
	onStageUpdate?: ((orderId: string, stage: LabOrderStageKey, note?: string | undefined) => Promise<void> | void) | undefined;
	onFittingDateUpdate?: ((orderId: string, dates: { frameworkTrialDate?: string | undefined; ceramicTrialDate?: string | undefined; deliveryDate?: string | undefined }) => Promise<void> | void) | undefined;
	onOpenWarrantyPassport?: ((order: DentalLabOrderData) => void) | undefined;
}

export function useLabTrackingState({
	order, patientDepositRub, stageTotalRub, stagePaidRub, onStageUpdate, onFittingDateUpdate, onOpenWarrantyPassport,
}: UseLabTrackingStateProps) {
	const [activeStage, setActiveStage] = useState<LabOrderStageKey>("sent");
	const [stageNote, setStageNote] = useState<string>("");
	const [isUpdating, setIsUpdating] = useState<boolean>(false);
	const [isIssuingPassport, setIsIssuingPassport] = useState<boolean>(false);
	const [issuedCertificateNumber, setIssuedCertificateNumber] = useState<string | null>(null);
	const [gateOverride, setGateOverride] = useState<{ authorized: boolean; doctorName: string; timestampIso: string; reason: string } | null>(null);
	const [isInstallmentModalOpen, setIsInstallmentModalOpen] = useState<boolean>(false);
	const [frameworkTrialDate, setFrameworkTrialDate] = useState<string>("");
	const [ceramicTrialDate, setCeramicTrialDate] = useState<string>("");
	const [deliveryDate, setDeliveryDate] = useState<string>("");

	useEffect(() => {
		if (!order) return;
		setActiveStage(order.currentStage || "sent");
		setFrameworkTrialDate(order.frameworkTrialDate ? order.frameworkTrialDate.slice(0, 10) : "");
		setCeramicTrialDate(order.ceramicTrialDate ? order.ceramicTrialDate.slice(0, 10) : "");
		setDeliveryDate(order.deliveryDate ? order.deliveryDate.slice(0, 10) : order.dueDate ? order.dueDate.slice(0, 10) : "");
	}, [order]);

	const financialSplit = calculateLabFinancialSplit(order?.priceRub || 0, order?.doctorSharePct ?? 50);
	const financialGateResult = checkDentalLabFinancialGate({
		stageTotalKopecks: rublesToKopecks(stageTotalRub ?? (order?.priceRub || 0)),
		paidKopecks: rublesToKopecks(stagePaidRub ?? 0), availableDepositKopecks: rublesToKopecks(patientDepositRub ?? 0),
		labOrderPriceKopecks: rublesToKopecks(order?.priceRub || 0), minAdvancePercent: 50,
		doctorOverride: gateOverride ?? undefined, chiefDoctorOverride: gateOverride ?? undefined,
	});

	const currentStageIndex = LAB_ORDER_STAGES.findIndex((s) => s.id === activeStage);
	const nextStage = currentStageIndex < LAB_ORDER_STAGES.length - 1 ? LAB_ORDER_STAGES[currentStageIndex + 1] : null;

	const handleAdvanceStage = async (targetStage?: LabOrderStageKey) => {
		const stageToSet = targetStage || nextStage?.id;
		if (!stageToSet || !order?.id) {
			if (!nextStage && !targetStage) showToast("Заказ ЗТЛ уже на завершающем этапе.", "info");
			return;
		}
		if ((stageToSet === "in_progress" || stageToSet === "sent" || stageToSet === "sent_to_lab") && !financialGateResult.isGatePassed && !gateOverride) {
			setGateOverride(createDoctorClinicalOverride(order.doctorName || "Лечащий врач", "Перевод этапа ЗТЛ — автономия врача"));
		}
		setIsUpdating(true);
		try {
			const trimmedNote = stageNote.trim() || undefined;
			if (LAB_UUID_REGEX.test(order.id)) {
				await updateLabPipelineStageApi(order.id, {
					stage: mapStageKeyToPipelineStage(stageToSet),
					...(trimmedNote ? { notes: trimmedNote } : {}),
				});
			}
			if (onStageUpdate) await onStageUpdate(order.id, stageToSet, trimmedNote);
			setActiveStage(stageToSet); setStageNote("");
			showToast(`Этап наряда ЗТЛ: ${LAB_ORDER_STAGES.find((s) => s.id === stageToSet)?.name}`, "success");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Ошибка обновления этапа ЗТЛ", "error");
		} finally { setIsUpdating(false); }
	};

	const handleIssueWarrantyPassport = async () => {
		if (!order?.id) return;
		if (!LAB_UUID_REGEX.test(order.id)) {
			onOpenWarrantyPassport?.(order);
			return;
		}
		setIsIssuingPassport(true);
		try {
			const res = await issueLabWarrantyPassportApi(order.id);
			setIssuedCertificateNumber(res.certificateNumber);
			showToast(`Гарантийный паспорт №${res.certificateNumber} оформлен`, "success");
			onOpenWarrantyPassport?.(order);
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось оформить гарантийный паспорт",
				"error",
			);
		} finally {
			setIsIssuingPassport(false);
		}
	};

	const handleSaveFittingDates = async () => {
		if (!order?.id) return;
		setIsUpdating(true);
		try {
			if (onFittingDateUpdate) {
				await onFittingDateUpdate(order.id, {
					...(frameworkTrialDate ? { frameworkTrialDate } : {}),
					...(ceramicTrialDate ? { ceramicTrialDate } : {}),
					...(deliveryDate ? { deliveryDate } : {}),
				});
				showToast("Даты клинических примерок сохранены", "success");
			} else {
				showToast("Сохранение дат примерок не настроено в данном контексте", "error");
			}
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Ошибка сохранения дат", "error");
		} finally { setIsUpdating(false); }
	};

	return {
		activeStage, currentStageIndex, stageNote, setStageNote, isUpdating,
		isIssuingPassport, issuedCertificateNumber, handleIssueWarrantyPassport,
		gateOverride, setGateOverride, isInstallmentModalOpen, setIsInstallmentModalOpen,
		frameworkTrialDate, setFrameworkTrialDate, ceramicTrialDate, setCeramicTrialDate,
		deliveryDate, setDeliveryDate, financialSplit, financialGateResult,
		handleAdvanceStage, handleSaveFittingDates,
	};
}
