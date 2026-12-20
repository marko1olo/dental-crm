import { generateUuidV7 } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { LEAD_STATUS_VALUES, type Lead, type LeadStatus, useLeadsStore } from "../../../store/leadsStore";
import { formatPhoneDisplay } from "../../../store/telephonyHelpers";
import { useTelephonyStore } from "../../../store/telephonyStore";
import type { IncomingCallPayload } from "../../../store/telephonyTypes";
import type { CallAttribution } from "./attributionConstants";
import { resolveCallAdvertisingAttribution } from "./resolveCallAdvertisingAttribution";

function isLeadStatus(val: unknown): val is LeadStatus {
	return typeof val === "string" && LEAD_STATUS_VALUES.some((s) => s === val);
}

function parseCreatedLeadRecord(raw: unknown): Lead | null {
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped)) return null;
	if (typeof unwrapped.id !== "string" || typeof unwrapped.name !== "string") return null;
	return {
		id: unwrapped.id,
		name: unwrapped.name,
		status: isLeadStatus(unwrapped.status) ? unwrapped.status : "new",
		...(typeof unwrapped.phone === "string" ? { phone: unwrapped.phone } : {}),
		...(typeof unwrapped.source === "string" ? { source: unwrapped.source } : {}),
		...(typeof unwrapped.notes === "string" ? { notes: unwrapped.notes } : {}),
	};
}

export async function captureLeadFromIncomingCall(
	call: IncomingCallPayload,
	options?: {
		customName?: string | undefined;
		customNotes?: string | undefined;
		assignedDoctorId?: string | undefined;
		clinicVirtualTrunkMap?: Record<string, string> | undefined;
	},
): Promise<{
	success: boolean;
	lead?: unknown;
	attribution: CallAttribution;
	message: string;
}> {
	const attribution = resolveCallAdvertisingAttribution(call, options?.clinicVirtualTrunkMap);

	const formattedPhone = formatPhoneDisplay(call.phone);
	const targetName =
		options?.customName?.trim() ||
		(call.patientName && call.patientName !== "Неизвестный номер"
			? call.patientName
			: `Звонок ${formattedPhone}`);

	const targetNotes = [attribution.notesPayload, options?.customNotes?.trim()]
		.filter(Boolean)
		.join("\n\n");

	const payload = {
		name: targetName,
		patientName: targetName,
		phone: call.phone,
		source: attribution.channelKey,
		status: "new" as const,
		notes: targetNotes,
		assignedDoctorId: options?.assignedDoctorId || null,
	};

	try {
		const res = await fetch("/api/leads", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(payload),
		});

		if (!res.ok) {
			let errMsg = "Ошибка при сохранении лида";
			try {
				const body: unknown = await res.json();
				errMsg = extractErrorMessageFromPayload(body, errMsg, res.status);
			} catch (parseErr: unknown) {
				clientLogger.warn("[captureLeadFromIncomingCall] Failed to parse error JSON", parseErr);
			}
			clientLogger.warn("[captureLeadFromIncomingCall] Lead capture rejected", { status: res.status });
			return { success: false, attribution, message: errMsg };
		}

		const createdRaw: unknown = unwrapApiEnvelope(await res.json());
		const createdLead = parseCreatedLeadRecord(createdRaw);
		const createdLeadId = createdLead?.id ?? (isPlainRecord(createdRaw) && typeof createdRaw.id === "string" ? createdRaw.id : undefined);

		const active = useTelephonyStore.getState().activeCall;
		if (active && (active.phone === call.phone || active.callId === call.callId)) {
			useTelephonyStore.getState().triggerIncomingCall({
				...active,
				...(createdLeadId ? { leadId: createdLeadId } : {}),
				isLeadCaptured: true,
				advertisingChannel: attribution.channelKey,
			});
		}

		try {
			const leadsState = useLeadsStore.getState();
			if (createdLead && leadsState.leads && !leadsState.leads.some((l) => l.id === createdLead.id)) {
				useLeadsStore.setState({ leads: [createdLead, ...leadsState.leads] });
			}
		} catch (storeErr: unknown) {
			clientLogger.warn("[captureLeadFromIncomingCall] Failed to sync lead to store", storeErr);
		}

		return {
			success: true,
			lead: createdLead ?? createdRaw,
			attribution,
			message: `Лид успешно создан: ${targetName} (${attribution.channelLabel})`,
		};
	} catch (err: unknown) {
		clientLogger.warn("[captureLeadFromIncomingCall] Network failure while capturing lead", err);
		const msg =
			err instanceof Error && err.message
				? err.message
				: "Нет связи с сервером при создании лида";
		return { success: false, attribution, message: msg };
	}
}
