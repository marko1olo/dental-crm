import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { actionFailureToast } from "../../lib/panelStateText";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { mergeReasonAndTeethForPayload } from "./appointmentCard/nameFormatters";
import type { UseQuickBookingSubmitParams } from "./QuickBookingDrawerTypes";

interface BuildPayloadOptions {
  params: UseQuickBookingSubmitParams;
  activePatientId: string | null;
  startsAtIso: string;
  endsAtIso: string;
  isEmergency: boolean;
  overbookOverride?: boolean | undefined;
}

export function buildQuickBookingPayload(opts: BuildPayloadOptions) {
  const { params, activePatientId, startsAtIso, endsAtIso, isEmergency, overbookOverride } = opts;
  const {
    doctorUserId, dutyDoctorId, doctors, chairId, chairs, assistantUserId,
    isSoloClinic, reason, teethInput, comment, status, initialSlot,
  } = params;

  /*
   * Честный payload: без выбранных врача/кресла уходит null, а не выдуманный
   * алиас «doctor-default»/«chair-1». Сервер (prepareCreateAppointmentRawBody)
   * резолвит null в реального врача и реальное кресло этой клиники из БД —
   * врать идентификаторами на клиенте незачем, источник правды один: база.
   */
  const effDoctor = doctorUserId || dutyDoctorId || doctors[0]?.id || null;
  const effChair = chairId || chairs[0]?.id || null;
  const merged = mergeReasonAndTeethForPayload(reason, teethInput);
  const effectiveReason = merged.effectiveReason || (isEmergency ? "Срочно! Острая боль" : null);

  const stageServices = initialSlot?.services || initialSlot?.items || initialSlot?.procedures || [];
  const planId = initialSlot?.treatmentPlanId || initialSlot?.planId || null;
  const rawStageId = initialSlot?.stageId;
  const stageId =
    typeof rawStageId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawStageId)
      ? rawStageId
      : null;
  const stageLabel = stageId || (initialSlot?.stageNumber ? String(initialSlot.stageNumber) : null);
  let effectiveComment = comment.trim();
  if (planId && !effectiveComment.includes("План лечения")) {
    const marker = `[План лечения: ${planId}${initialSlot?.stageTitle ? ` | ${initialSlot.stageTitle}` : ""}]${stageLabel ? ` [Этап: ${stageLabel}]` : ""}`;
    effectiveComment = effectiveComment ? `${marker}\n${effectiveComment}` : marker;
  }

  const allowOverbookingFlag = Boolean(isEmergency || overbookOverride);
  const clientMutationId = generateUuidV7();
  return {
    patientId: activePatientId || null,
    doctorUserId: effDoctor,
    assistantUserId: isSoloClinic ? null : assistantUserId || null,
    chairId: effChair,
    startsAt: startsAtIso,
    endsAt: endsAtIso,
    status,
    reason: effectiveReason,
    toothNumber: merged.toothNumber,
    comment: effectiveComment,
    isCito: isEmergency,
    cito: isEmergency,
    allowOverbooking: allowOverbookingFlag,
    allowEmergencyOverride: allowOverbookingFlag,
    idempotencyKey: clientMutationId,
    clientMutationId,
    treatmentPlanId: planId,
    stageId,
    invoice_items: stageServices,
    invoiceItems: stageServices,
    completedServices: stageServices,
    ...(params.leaseToken ? { leaseToken: params.leaseToken } : {}),
  };
}

export interface QuickBookingSlotConflictInfo {
  message: string;
  suggestedSlots?: string[] | undefined;
}

interface BookingErrorResponseBody {
  message?: string;
  error?: string;
  code?: string;
  reason?: string;
  suggestedSlots?: string[];
}

export async function handleBookingError(
  res: Response,
  isEditing: boolean,
  setSlotConflict: ((c: QuickBookingSlotConflictInfo | null) => void) | undefined,
  setSubmitError: (e: string | null) => void,
) {
  let errData: BookingErrorResponseBody | null = null;
  try {
    const rawErr: unknown = await res.json();
    if (isPlainRecord(rawErr)) {
      errData = {
        ...(typeof rawErr.message === "string" ? { message: rawErr.message } : {}),
        ...(typeof rawErr.error === "string" ? { error: rawErr.error } : {}),
        ...(typeof rawErr.code === "string" ? { code: rawErr.code } : {}),
        ...(typeof rawErr.reason === "string" ? { reason: rawErr.reason } : {}),
        ...(Array.isArray(rawErr.suggestedSlots)
          ? { suggestedSlots: rawErr.suggestedSlots.filter((s): s is string => typeof s === "string") }
          : {}),
      };
    }
  } catch (parseErr) {
    clientLogger.warn("[quickBookingSubmitPayload] Failed to parse booking error JSON", parseErr);
  }

  const conflictMessage = errData?.message || errData?.error;
  if (
    res.status === 409 ||
    errData?.code === "AppointmentCreateRejected" ||
    errData?.reason === "resource_overlap" ||
    errData?.code === "resource_overlap" ||
    errData?.code === "overlap"
  ) {
    const userFacingMsg = conflictMessage || "Слот уже занят другим приёмом. Выберите другое время или кресло.";
    if (typeof setSlotConflict === "function") {
      setSlotConflict({
        message: userFacingMsg,
        suggestedSlots: Array.isArray(errData?.suggestedSlots) ? errData.suggestedSlots : [],
      });
    }
    setSubmitError(userFacingMsg);
    showToast(userFacingMsg, "warning", 6000);
    return;
  }

  const defaultMsg = isEditing ? "Ошибка обновления записи на сервере" : "Ошибка создания записи на сервере";
  showToast(actionFailureToast(conflictMessage || defaultMsg, res.status), "warning");
  setSubmitError(conflictMessage || `Ошибка при ${isEditing ? "обновлении" : "создании"} записи (${res.status})`);
}
