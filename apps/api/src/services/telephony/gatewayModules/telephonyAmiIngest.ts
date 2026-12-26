import { and, eq, ilike, or, sql } from "drizzle-orm";
import { parseStrictFiniteNumber } from "@dental/shared";
import { onTenantTxCommit, type TenantDb, withSavepoint, withTenantWriteCtx } from "../../../db/rls.js";
import { communicationEvents, crmLeads } from "../../../db/schema.js";
import {
	buildTelephonyLeadAdvisoryLockKey,
	findActivePatientByPhoneInTx,
} from "../telephonyPatientLookup.js";
import { normalizePhoneNumber } from "../telephonySecurity.js";
import { wsBroker } from "../../websocketBroker.js";
import type { AsteriskAmiEventPayload } from "./telephonyGatewayConfig.js";

function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function processAsteriskAmiEvent(
	organizationId: string,
	payload: AsteriskAmiEventPayload,
	externalTx?: TenantDb,
): Promise<{
	success: boolean;
	event: "ringing" | "answered" | "ended";
	patientId: string | null;
	patientName: string;
}> {
	const rawEvent = (payload.event || "Newchannel").toLowerCase();
	let event: "ringing" | "answered" | "ended" = "ringing";

	if (
		rawEvent.includes("ring") ||
		rawEvent.includes("newchannel") ||
		rawEvent.includes("dial")
	) {
		event = "ringing";
	} else if (rawEvent.includes("answer") || rawEvent.includes("bridge")) {
		event = "answered";
	} else if (rawEvent.includes("hangup") || rawEvent.includes("cdr")) {
		event = "ended";
	}

	const callerPhoneRaw = payload.callerIdNum || payload.callerIdName || "";
	const normalizedPhone = normalizePhoneNumber(callerPhoneRaw);
	const cleanDigits = normalizedPhone.cleanDigits;
	const national10 = normalizedPhone.national10;
	const e164 = normalizedPhone.isValid
		? normalizedPhone.e164
		: cleanDigits
			? `+${cleanDigits}`
			: "";
	const escapedNational10 = escapeLikePattern(national10);

	const runIngest = async (tx: TenantDb) => {
			const foundPatient = normalizedPhone.isValid
				? await findActivePatientByPhoneInTx(tx, {
						organizationId,
						normalized: normalizedPhone,
					})
				: null;
			const resolvedName = foundPatient?.fullName || `Звонок Asterisk ${e164}`;

			if (event === "ringing") {
				if (!foundPatient && national10.length >= 7) {
					await withSavepoint(tx, async (spTx) => {
						const lockKey = buildTelephonyLeadAdvisoryLockKey(
							organizationId,
							national10,
						);
						await spTx.execute(
							sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`,
						);
						const existingLead = await spTx
							.select({ id: crmLeads.id })
							.from(crmLeads)
							.where(
								and(
									eq(crmLeads.organizationId, organizationId),
									or(
										eq(crmLeads.phone, e164),
										ilike(crmLeads.phone, `%${escapedNational10}%`),
										sql`regexp_replace(coalesce(${crmLeads.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${escapedNational10}%`}`,
									),
								),
							)
							.limit(1);

						if (existingLead.length === 0) {
							await spTx.insert(crmLeads).values({
								organizationId,
								phone: e164,
								name: `Входящий звонок ${e164}`,
								source: "telephony_asterisk",
								status: "new",
							});
						}
					});
				}

				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "TELEPHONY_INCOMING_CALL",
						payload: {
							phone: e164,
							patientId: foundPatient?.id || null,
							patientName: resolvedName,
							callId: payload.uniqueid || payload.channel || null,
							provider: "asterisk",
							timestamp: new Date().toISOString(),
						},
					});
				});
			} else if (event === "ended") {
				const callId = payload.uniqueid || payload.channel || null;
				const parsedBillsec =
					typeof payload.billsec === "number"
						? payload.billsec
						: parseStrictFiniteNumber(payload.billsec);
				const duration = parsedBillsec !== null && Number.isFinite(parsedBillsec) ? Math.trunc(parsedBillsec) : 0;
				const durationSeconds = duration > 0 ? duration : null;
				const recordingUrl = payload.recordingUrl || null;

				let existingId: string | null = null;
				if (callId) {
					const escapedCallId = escapeLikePattern(callId);
					const existing = await tx
						.select({ id: communicationEvents.id })
						.from(communicationEvents)
						.where(
							and(
								eq(communicationEvents.organizationId, organizationId),
								or(
									eq(communicationEvents.providerCallId, callId),
									ilike(communicationEvents.message, `%ID: ${escapedCallId}%`),
									ilike(
										communicationEvents.message,
										`%call_id: ${escapedCallId}%`,
									),
								),
							),
						)
						.limit(1);
					if (existing.length > 0 && existing[0]) {
						existingId = existing[0].id;
					}
				}

				if (existingId) {
					await tx
						.update(communicationEvents)
						.set({
							status: "completed",
							...(durationSeconds !== null ? { durationSeconds } : {}),
							...(recordingUrl ? { recordingUrl } : {}),
							...(foundPatient?.id ? { patientId: foundPatient.id } : {}),
						})
						.where(
							and(
								eq(communicationEvents.id, existingId),
								eq(communicationEvents.organizationId, organizationId),
							),
						);
				} else if (callId) {
					await tx
						.insert(communicationEvents)
						.values({
							organizationId,
							providerCallId: callId,
							providerName: "asterisk",
							patientId: foundPatient?.id || null,
							callerPhone: e164,
							channel: "phone",
							direction: "inbound",
							status: "completed",
							message: `Локальный звонок Asterisk завершён${!foundPatient ? " (первичный абонент)" : ""}`,
							durationSeconds,
							recordingUrl,
						})
						.onConflictDoUpdate({
							target: [
								communicationEvents.organizationId,
								communicationEvents.providerCallId,
							],
							set: {
								status: "completed",
								...(durationSeconds !== null ? { durationSeconds } : {}),
								...(recordingUrl ? { recordingUrl } : {}),
								...(foundPatient?.id ? { patientId: foundPatient.id } : {}),
							},
						});
				} else {
					await tx.insert(communicationEvents).values({
						organizationId,
						providerCallId: null,
						providerName: "asterisk",
						patientId: foundPatient?.id || null,
						callerPhone: e164,
						channel: "phone",
						direction: "inbound",
						status: "completed",
						message: `Локальный звонок Asterisk завершён${!foundPatient ? " (первичный абонент)" : ""}`,
						durationSeconds,
						recordingUrl,
					});
				}
			}

			return { patient: foundPatient, patientName: resolvedName };
		};
	const { patient, patientName } = externalTx
		? await runIngest(externalTx)
		: await withTenantWriteCtx(organizationId, runIngest);

	return {
		success: true,
		event,
		patientId: patient?.id || null,
		patientName,
	};
}
