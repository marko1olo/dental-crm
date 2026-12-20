/**
 * BACTERICIDAL SHIFT HELPERS (SanPiN 3.3686-21 / R 3.5.1904-04)
 */

import { generateUuidV7, type BactericidalEquipment } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import { showToast } from "../GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";

export { handlePrintBactericidalJournal } from "./bactericidal/bactericidalPrintHelper";

function getAuthHeaders(): Record<string, string> {
	return denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		"Idempotency-Key": generateUuidV7(),
	});
}

export async function executeShiftAutopilot(
	durationHours: number,
	currentEquips: readonly BactericidalEquipment[],
	fetchAll: () => Promise<void>,
): Promise<void> {
	const durationMinutes = durationHours * 60;
	const date = formatDateIsoInTimeZone(new Date(), DEFAULT_CLINIC_TIMEZONE);
	const headers = getAuthHeaders();

	const res = await fetch("/api/registers/bactericidal/shift-autopilot", {
		method: "POST",
		headers,
		body: JSON.stringify({ durationMinutes, date, operatingMode: "continuous_presence" }),
	});

	if (res.ok) {
		const data = unwrapApiEnvelope(await res.json());
		const count =
			isPlainRecord(data) && Array.isArray(data.results) ? data.results.length : currentEquips.length;
		showToast(`Автоматический учет смены (${durationHours} ч) выполнен для всех ${count} аппаратов!`, "success");
		await fetchAll();
		return;
	}

	clientLogger.warn("bactericidal shift-autopilot returned non-OK status, using per-device fallback", { status: res.status });
	let updatedCount = 0;
	for (const eq of currentEquips) {
		const fRes = await fetch("/api/registers/bactericidal/logs", {
			method: "POST",
			headers,
			body: JSON.stringify({
				equipmentId: eq.id, date, sessionStartTime: "08:00",
				sessionEndTime: `${String(8 + durationHours).padStart(2, "0")}:00`,
				durationMinutes, operatingMode: "continuous_presence",
				notes: `Авто-учет смены (${durationHours} ч) по Р 3.5.1904-04`,
			}),
		});
		if (fRes.ok) {
			updatedCount++;
		} else {
			clientLogger.warn("bactericidal fallback log failed", { equipmentId: eq.id, status: fRes.status });
		}
	}
	if (currentEquips.length > 0 && updatedCount === 0) {
		showToast("Не удалось зафиксировать наработку ламп ни для одного аппарата", "error");
	} else if (updatedCount < currentEquips.length) {
		showToast(`Наработка ламп обновлена частично: ${updatedCount} из ${currentEquips.length} аппаратов`, "warning");
	} else {
		showToast(`Наработка ламп обновлена (+${durationHours} ч) для ${updatedCount} аппаратов`, "success");
	}
	await fetchAll();
}

export async function executePreShift30Min(
	equipmentId: string | undefined,
	currentEquips: readonly BactericidalEquipment[],
	fetchAll: () => Promise<void>,
): Promise<void> {
	const durationMinutes = 30;
	const date = formatDateIsoInTimeZone(new Date(), DEFAULT_CLINIC_TIMEZONE);
	const headers = getAuthHeaders();

	const res = await fetch("/api/registers/bactericidal/shift-autopilot", {
		method: "POST",
		headers,
		body: JSON.stringify({
			equipmentId, durationMinutes, date, operatingMode: "pre_op_preparation",
			notes: "Обеззараживание воздуха перед сменой (30 мин) — санитарный режим",
		}),
	});

	if (res.ok) {
		const data = unwrapApiEnvelope(await res.json());
		const count =
			isPlainRecord(data) && Array.isArray(data.results) ? data.results.length : currentEquips.length;
		showToast(equipmentId ? "Включение УФ-облучателя на 30 мин перед сменой зафиксировано!" : `Включение всех УФ-облучателей на 30 мин перед сменой зафиксировано (${count} аппаратов)!`, "success");
		await fetchAll();
		return;
	}

	clientLogger.warn("bactericidal pre-shift autopilot returned non-OK status, using per-device fallback", { status: res.status });
	const targetEqs = equipmentId ? currentEquips.filter((e) => e.id === equipmentId) : currentEquips;
	let updatedCount = 0;
	for (const eq of targetEqs) {
		const fRes = await fetch("/api/registers/bactericidal/logs", {
			method: "POST",
			headers,
			body: JSON.stringify({
				equipmentId: eq.id, date, sessionStartTime: "07:30", sessionEndTime: "08:00",
				durationMinutes: 30, operatingMode: "pre_op_preparation",
				notes: "Обеззараживание воздуха перед сменой (30 мин) — санитарный режим",
			}),
		});
		if (fRes.ok) {
			updatedCount++;
		} else {
			clientLogger.warn("bactericidal pre-shift fallback log failed", { equipmentId: eq.id, status: fRes.status });
		}
	}
	if (targetEqs.length > 0 && updatedCount === 0) {
		showToast("Не удалось зафиксировать сеанс 30 мин перед сменой", "error");
	} else if (updatedCount < targetEqs.length) {
		showToast(`Сеанс 30 мин зафиксирован частично: ${updatedCount} из ${targetEqs.length} аппаратов`, "warning");
	} else {
		showToast(`Сеанс 30 мин перед сменой зафиксирован для ${updatedCount} аппаратов`, "success");
	}
	await fetchAll();
}
