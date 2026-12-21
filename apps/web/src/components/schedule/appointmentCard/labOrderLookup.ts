import type { LabSlaAlertDto, MinimalLabOrderForSchedule } from "@dental/shared";

export interface ScheduleLabOrderRecord extends MinimalLabOrderForSchedule {
	readonly appointmentId?: string | null | undefined;
	readonly [key: string]: unknown;
}

export interface LabOrderLookupMaps {
	readonly byAppointmentId: Map<string, ScheduleLabOrderRecord>;
	readonly byId: Map<string, ScheduleLabOrderRecord>;
	readonly byPatientId: Map<string, ScheduleLabOrderRecord>;
}

const EMPTY_LAB_ORDER_MAPS: LabOrderLookupMaps = {
	byAppointmentId: new Map(),
	byId: new Map(),
	byPatientId: new Map(),
};

function isLabOrderRecord(value: unknown): value is ScheduleLabOrderRecord {
	return typeof value === "object" && value !== null;
}

function readOptionalId(obj: ScheduleLabOrderRecord, key: "appointmentId" | "id" | "patientId"): string | null {
	const val = Reflect.get(obj, key);
	if (typeof val === "string" && val.length > 0) return val;
	if (typeof val === "number" && Number.isFinite(val)) return String(val);
	return null;
}

/**
 * Builds O(1) lookup maps for dental lab orders in a single pass.
 * Eliminates O(N * M) `labOrders.find(...)` scans inside virtualized/grid card loops.
 */
export function buildLabOrderLookupMaps(
	labOrders: readonly unknown[] | null | undefined,
): LabOrderLookupMaps {
	if (!Array.isArray(labOrders) || labOrders.length === 0) {
		return EMPTY_LAB_ORDER_MAPS;
	}

	const byAppointmentId = new Map<string, ScheduleLabOrderRecord>();
	const byId = new Map<string, ScheduleLabOrderRecord>();
	const byPatientId = new Map<string, ScheduleLabOrderRecord>();

	for (const rawOrder of labOrders) {
		if (!isLabOrderRecord(rawOrder)) continue;
		const apptId = readOptionalId(rawOrder, "appointmentId");
		if (apptId && !byAppointmentId.has(apptId)) {
			byAppointmentId.set(apptId, rawOrder);
		}
		const orderId = readOptionalId(rawOrder, "id");
		if (orderId && !byId.has(orderId)) {
			byId.set(orderId, rawOrder);
		}
		const patientId = readOptionalId(rawOrder, "patientId");
		if (patientId && !byPatientId.has(patientId)) {
			byPatientId.set(patientId, rawOrder);
		}
	}

	return { byAppointmentId, byId, byPatientId };
}

/**
 * Resolves a matching dental lab order in O(1) time.
 */
export function findLabOrderO1(
	maps: LabOrderLookupMaps,
	appointmentId?: string | null | undefined,
	labOrderId?: string | null | undefined,
	patientId?: string | null | undefined,
): ScheduleLabOrderRecord | undefined {
	if (appointmentId) {
		const byAppt = maps.byAppointmentId.get(appointmentId);
		if (byAppt) return byAppt;
	}
	if (labOrderId) {
		const byOrderId = maps.byId.get(labOrderId);
		if (byOrderId) return byOrderId;
	}
	if (patientId) {
		const byPat = maps.byPatientId.get(patientId);
		if (byPat) return byPat;
	}
	return undefined;
}

export interface LabSlaAlertLookupMaps {
	readonly byAppointmentId: Map<string, LabSlaAlertDto>;
	readonly byLabOrderId: Map<string, LabSlaAlertDto>;
}

const EMPTY_LAB_SLA_ALERT_MAPS: LabSlaAlertLookupMaps = {
	byAppointmentId: new Map(),
	byLabOrderId: new Map(),
};

/**
 * Builds O(1) lookup maps for dental lab SLA alerts in a single pass.
 * Keeps the first matching alert per key to match Array.prototype.find semantics.
 */
export function buildLabSlaAlertLookupMaps(
	alerts: readonly LabSlaAlertDto[] | null | undefined,
): LabSlaAlertLookupMaps {
	if (!Array.isArray(alerts) || alerts.length === 0) {
		return EMPTY_LAB_SLA_ALERT_MAPS;
	}

	const byAppointmentId = new Map<string, LabSlaAlertDto>();
	const byLabOrderId = new Map<string, LabSlaAlertDto>();

	for (const alert of alerts) {
		if (alert.appointmentId && !byAppointmentId.has(alert.appointmentId)) {
			byAppointmentId.set(alert.appointmentId, alert);
		}
		if (alert.labOrderId && !byLabOrderId.has(alert.labOrderId)) {
			byLabOrderId.set(alert.labOrderId, alert);
		}
	}

	return { byAppointmentId, byLabOrderId };
}

/**
 * Resolves a matching lab SLA alert for an appointment in O(1) time.
 */
export function findLabSlaAlertO1(
	maps: LabSlaAlertLookupMaps | null | undefined,
	appointmentId?: string | null | undefined,
	labOrderId?: string | null | undefined,
): LabSlaAlertDto | null {
	if (!maps) return null;
	if (appointmentId) {
		const byAppt = maps.byAppointmentId.get(appointmentId);
		if (byAppt) return byAppt;
	}
	if (labOrderId) {
		const byOrderId = maps.byLabOrderId.get(labOrderId);
		if (byOrderId) return byOrderId;
	}
	return null;
}
