/**
 * initiateOutboundCall.ts
 *
 * 1-Click Outbound Call Bridge (Mandates 8e: Doctor Autonomy & 8n: Solo Doctor).
 * Connects directly to clinic PBX via Fastify API (/api/telephony/outbound-call),
 * activates softphone HUD, registers communication event and falls back gracefully.
 */

import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { formatPhoneDisplay, normalizePhoneDigits, useTelephonyStore } from "../../store/telephonyStore";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import { readDenteClinicToken, readDenteStaffToken } from "../../lib/safeLocalStorage";

export interface OutboundCallRequest {
	phone: string;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
}

export async function initiateOutboundCall(req: OutboundCallRequest): Promise<boolean> {
	const rawPhone = (req.phone || "").trim();
	if (!rawPhone) {
		showToast("Номер телефона не указан", "warning");
		return false;
	}

	const digits = normalizePhoneDigits(rawPhone);
	if (digits.length < 3) {
		showToast("Некорректный номер телефона для вызова", "warning");
		return false;
	}

	const isSipExtension = digits.length === 3;
	const targetPhone = isSipExtension
		? digits
		: digits.startsWith("7")
			? `+${digits}`
			: digits.startsWith("8")
				? `+7${digits.slice(1)}`
				: `+7${digits}`;

	const store = useTelephonyStore.getState();
	const callId = `outbound-${Date.now()}`;
	const patientName = req.patientName || (isSipExtension ? `Внутренний абонент ${digits}` : "Пациент");

	// 1. Immediately activate softphone header capsule / drawer with active outgoing call in ringing state
	store.startOutboundCall({
		id: callId,
		callId,
		phone: targetPhone,
		patientId: req.patientId || null,
		patientName,
		provider: "sip",
		direction: "outbound",
		timestamp: new Date().toISOString(),
		status: "ringing",
		callStartedAt: Date.now(),
	});

	// Open drawer / HUD
	store.openCallDrawer();

	showToast(
		isSipExtension
			? `Вызов внутреннего номера ${digits}...`
			: `Звонок на номер ${formatPhoneDisplay(targetPhone)}...`,
		"info",
	);

	// 2. Dispatch call request to backend API
	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": crypto.randomUUID(),
		};
		const clinicToken = readDenteClinicToken();
		const staffToken = readDenteStaffToken();
		if (clinicToken) headers["x-dente-clinic-token"] = clinicToken;
		if (staffToken) headers["x-dente-staff-token"] = staffToken;

		const res = await fetch("/api/telephony/outbound-call", {
			method: "POST",
			headers,
			body: JSON.stringify({
				phone: targetPhone,
				patientId: req.patientId || undefined,
				patientName,
			}),
		});

		if (!res.ok) {
			clientLogger.warn("[initiateOutboundCall] Outbound call rejected", { status: res.status });
			store.endCall();
			showToast("АТС не настроена в клинике", "warning");
			return false;
		}

		let data: unknown = null;
		try {
			data = unwrapApiEnvelope(await res.json());
		} catch (parseErr) {
			clientLogger.warn("[initiateOutboundCall] Failed to parse outbound call JSON:", parseErr);
		}
		if (
			isPlainRecord(data) &&
			(Boolean(data.error) || data.status === "failed" || data.status === "error")
		) {
			store.endCall();
			showToast("АТС не настроена в клинике", "warning");
			return false;
		}

		// Call remains in dialing/ringing state until remote party answers
		showToast(
			isSipExtension
				? `Вызов направлен на внутренний номер ${digits}. Ожидание ответа...`
				: `Вызов направлен на ${formatPhoneDisplay(targetPhone)}. Ожидание ответа абонента...`,
			"info",
		);
		return true;
	} catch (err) {
		clientLogger.warn("[initiateOutboundCall] Outbound call failed:", err);
		store.endCall();
		showToast("АТС не настроена в клинике", "warning");
		return false;
	}
}
