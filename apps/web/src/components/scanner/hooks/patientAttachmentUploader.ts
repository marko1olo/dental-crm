/**
 * patientAttachmentUploader.ts
 *
 * Dedicated helper for uploading patient document attachments to Fastify API.
 */

import { generateUuidV7 } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";

export async function uploadPatientAttachment(
	patientId: string,
	blob: Blob,
	presetTitle: string,
	clinicTimezone?: string | null,
): Promise<void> {
	const ext = blob.type === "application/pdf" ? "pdf" : "jpg";
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const nowIso = getClinicTodayYmd(resolvedTz);
	const fileName = `${presetTitle}_${nowIso}.${ext}`;
	const formData = new FormData();
	formData.append("file", blob, fileName);

	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/attachments`, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Idempotency-Key": generateUuidV7(),
		}),
		body: formData,
	});

	if (!res.ok) {
		throw new Error(`Ошибка загрузки: ${res.status}`);
	}
}
