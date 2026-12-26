/**
 * initiateOutboundCall.ts
 *
 * 1-Click Outbound Call Bridge (Mandates 8e: Doctor Autonomy & 8n: Solo Doctor).
 * Connects directly to clinic PBX via Fastify API (/api/telephony/outbound-call),
 * activates softphone HUD, registers communication event and falls back gracefully.
 */

import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import {
	dispatchRfVpbxClickToCallApi,
	isRfVpbxProviderCode,
	type RfVpbxProviderCode,
} from "../../services/communicationsApi";
import { useAppStore } from "../../store/appStore";
import { formatPhoneDisplay, normalizePhoneDigits, useTelephonyStore } from "../../store/telephonyStore";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";

export interface OutboundCallRequest {
	phone: string;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	provider?: RfVpbxProviderCode | null | undefined;
}

function resolveConfiguredRfVpbxProvider(
	explicit?: RfVpbxProviderCode | null | undefined,
): RfVpbxProviderCode | null {
	if (isRfVpbxProviderCode(explicit)) return explicit;
	const clinicSettings = useAppStore.getState().dashboard?.clinicSettings;
	const featureFlags =
		clinicSettings && "featureFlags" in clinicSettings && isPlainRecord(clinicSettings.featureFlags)
			? clinicSettings.featureFlags
			: null;
	const fromFlags =
		featureFlags?.["integrations.telephony.provider"] ?? featureFlags?.telephonyProvider;
	if (isRfVpbxProviderCode(fromFlags)) return fromFlags;
	return null;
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
	const patientName = req.patientName?.trim() || (isSipExtension ? `Внутренний абонент ${digits}` : formatPhoneDisplay(targetPhone));

	const configuredRfVpbxProvider = isSipExtension
		? null
		: resolveConfiguredRfVpbxProvider(req.provider);

	// 1. Immediately activate softphone header capsule / drawer with active outgoing call in ringing state
	store.startOutboundCall({
		id: callId,
		callId,
		phone: targetPhone,
		patientId: req.patientId || null,
		patientName,
		provider: configuredRfVpbxProvider ?? "sip",
		direction: "outbound",
		timestamp: new Date().toISOString(),
		status: "ringing",
		callStartedAt: Date.now(),
	});

	// Open drawer / HUD
	store.openCallDrawer();

	showToast(
		isSipExtension
			? `Вызов внутреннего номера ${digits}`
			: `Звонок на номер ${formatPhoneDisplay(targetPhone)}`,
		"info",
	);

	// 2. Dispatch call request to backend API
	try {
		if (configuredRfVpbxProvider) {
			const vpbxRes = await dispatchRfVpbxClickToCallApi(configuredRfVpbxProvider, {
				phone: targetPhone,
				patientId: req.patientId || null,
				patientName,
			});
			if (!vpbxRes.ok || vpbxRes.dispatched === false) {
				store.endCall();
				showToast(vpbxRes.message || "Облачная ВАТС не смогла начать вызов", "warning");
				return false;
			}
			showToast(
				`Вызов через ВАТС направлен на ${formatPhoneDisplay(targetPhone)}`,
				"info",
			);
			return true;
		}

		const headers = denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		});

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
