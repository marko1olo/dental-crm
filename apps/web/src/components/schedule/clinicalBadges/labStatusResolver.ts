import type {
	Appointment,
	AppointmentLabStatusInfo,
	MinimalLabOrderForSchedule,
} from "@dental/shared";
import { evaluateAppointmentLabStatus } from "@dental/shared";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";

function isAppointmentLabStatusInfo(value: unknown): value is AppointmentLabStatusInfo {
	return (
		isPlainRecord(value) &&
		typeof value.state === "string" &&
		typeof value.badgeClass === "string" &&
		typeof value.labelRu === "string" &&
		typeof value.shortLabelRu === "string"
	);
}

function readLabOrderRecord(value: unknown): MinimalLabOrderForSchedule | null {
	if (!isPlainRecord(value)) return null;
	const orderNumberRaw = value.orderNumber;
	const orderNumber =
		typeof orderNumberRaw === "string" || typeof orderNumberRaw === "number"
			? orderNumberRaw
			: undefined;
	const toothFdiRaw = value.toothFdi;
	const toothFdi =
		typeof toothFdiRaw === "string"
			? toothFdiRaw
			: typeof toothFdiRaw === "number"
				? String(toothFdiRaw)
				: undefined;
	const dueRaw = value.dueDate;
	const dueDate = typeof dueRaw === "string" || dueRaw instanceof Date ? dueRaw : undefined;
	const receivedRaw = value.receivedDate;
	const receivedDate =
		typeof receivedRaw === "string" || receivedRaw instanceof Date ? receivedRaw : undefined;
	return {
		id: readOptionalStringProp(value, "id"),
		orderNumber,
		patientId: readOptionalStringProp(value, "patientId"),
		toothFdi,
		workType: readOptionalStringProp(value, "workType"),
		workTypeRu: readOptionalStringProp(value, "workTypeRu"),
		material: readOptionalStringProp(value, "material"),
		colorVita: readOptionalStringProp(value, "colorVita"),
		dueDate,
		status: readOptionalStringProp(value, "status"),
		stage: readOptionalStringProp(value, "stage"),
		receivedDate,
	};
}

/**
 * Resolves lab order status info:
 * - «Поступил в клинику» (ready_in_clinic: зеленый/emerald)
 * - «Просрочен» (overdue: красный/rose с числом дней задержки)
 * - «В лаборатории» (in_lab: желтый/amber)
 */
export function resolveAppointmentLabStatus(
	appointment?: Appointment | null,
	explicitLabOrder?: AppointmentLabStatusInfo | Record<string, unknown> | null | undefined,
	referenceDate: Date | string = new Date(),
	clinicTimezone?: string | undefined,
): AppointmentLabStatusInfo | null {
	if (!appointment && !explicitLabOrder) return null;

	if (isAppointmentLabStatusInfo(explicitLabOrder)) {
		return explicitLabOrder;
	}

	const labOrderId = readOptionalStringProp(appointment, "labOrderId");
	const labWorkTitle = readOptionalStringProp(appointment, "labWorkTitle");
	const labDueDate = readOptionalStringProp(appointment, "labDueDate");
	const labStatus = readOptionalStringProp(appointment, "labStatus");

	const explicitOrder = readLabOrderRecord(explicitLabOrder);
	const nestedOrder = readLabOrderRecord(appointment?.labOrder);
	const rawTooth =
		readOptionalStringProp(appointment, "toothNumber") ||
		readOptionalStringProp(appointment, "tooth") ||
		(appointment?.toothNumber !== undefined && appointment?.toothNumber !== null
			? String(appointment.toothNumber)
			: undefined);

	const candidate: MinimalLabOrderForSchedule | null =
		explicitOrder ||
		nestedOrder ||
		(labOrderId || labWorkTitle || labDueDate || labStatus
			? {
					id: labOrderId,
					orderNumber: readOptionalStringProp(appointment, "labOrderNumber"),
					patientId: appointment?.patientId,
					toothFdi: rawTooth,
					workType: labWorkTitle || readOptionalStringProp(appointment, "labWorkType"),
					material: readOptionalStringProp(appointment, "labMaterial"),
					colorVita:
						readOptionalStringProp(appointment, "colorVita") ||
						readOptionalStringProp(appointment, "vitaShade"),
					dueDate: labDueDate || readOptionalStringProp(appointment, "expectedLabDeliveryDate"),
					status: labStatus,
					stage: readOptionalStringProp(appointment, "labStage"),
					receivedDate: readOptionalStringProp(appointment, "labReceivedDate"),
				}
			: null);

	if (candidate) {
		return evaluateAppointmentLabStatus(candidate, referenceDate, clinicTimezone);
	}

	return null;
}
