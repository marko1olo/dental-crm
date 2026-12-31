import {
	LAB_ORDER_CLINIC_TRANSITIONS,
	type LabOrderStatus,
} from "../../../db/labQuery.js";

export function isPermittedLabStatusTransition(
	currentStatus: LabOrderStatus,
	targetStatus: LabOrderStatus,
	options?: { expressMode?: boolean | undefined },
): boolean {
	if (currentStatus === targetStatus) return true;
	if (currentStatus === "draft" && targetStatus === "completed") {
		return options?.expressMode === true;
	}
	const allowed = LAB_ORDER_CLINIC_TRANSITIONS[currentStatus];
	if (allowed && allowed.includes(targetStatus)) return true;

	// Закрытые/отменённые наряды не могут переходить назад или в отмену (строгий FSM):
	// из completed разрешены только гарантийные переходы из LAB_ORDER_CLINIC_TRANSITIONS.completed.
	if (currentStatus === "completed" || currentStatus === "cancelled") {
		return false;
	}

	const isPermittedShortcut =
		(currentStatus === "in_progress" &&
			["received", "ready", "ready_in_clinic", "fitting", "fitted", "refitting", "completed", "shipped", "sent", "cancelled", "rejected_remake"].includes(targetStatus)) ||
		(currentStatus === "received" &&
			["ready", "ready_in_clinic", "fitting", "fitted", "completed", "refitting", "in_progress", "sent", "cancelled", "rejected_remake"].includes(targetStatus)) ||
		(currentStatus === "ready" &&
			["ready_in_clinic", "received", "fitting", "fitted", "completed", "refitting", "cancelled", "rejected_remake"].includes(targetStatus)) ||
		(currentStatus === "ready_in_clinic" &&
			["ready", "received", "fitting", "fitted", "completed", "refitting", "cancelled", "rejected_remake"].includes(targetStatus)) ||
		(currentStatus === "fitting" &&
			["fitted", "ready_in_clinic", "ready", "received", "refitting", "completed", "cancelled", "rejected_remake"].includes(targetStatus)) ||
		(currentStatus === "refitting" &&
			["in_progress", "shipped", "received", "ready", "ready_in_clinic", "fitting", "fitted", "completed", "sent", "cancelled"].includes(targetStatus)) ||
		(currentStatus === "sent" &&
			["in_progress", "shipped", "received", "ready", "ready_in_clinic", "fitting", "refitting", "completed", "cancelled"].includes(targetStatus)) ||
		(currentStatus === "draft" &&
			["sent", "in_progress", "fitting", "received", "ready", "ready_in_clinic", "refitting", "cancelled"].includes(targetStatus)) ||
		(currentStatus === "fitted" &&
			["completed", "refitting", "cancelled", "rejected_remake"].includes(targetStatus)) ||
		(currentStatus === "rejected_remake" &&
			["draft", "sent", "in_progress", "cancelled"].includes(targetStatus)) ||
		targetStatus === "cancelled";

	return Boolean(isPermittedShortcut);
}
