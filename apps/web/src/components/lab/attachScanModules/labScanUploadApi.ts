import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { clientLogger } from "../../../services/logging/clientLogger";

export async function uploadScanFile(
	orderId: string,
	file: File,
	detectedType: "stl" | "ply" | "photo",
): Promise<string> {
	// 1. Запрос Presigned URL из бэкенда Fastify
	const res = await fetch(`/api/lab/orders/${orderId}/scans/upload-url`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify({ fileName: file.name, fileSizeBytes: file.size }),
	});
	if (!res.ok) {
		let errMessage = `Ошибка получения URL загрузки скана (HTTP ${res.status})`;
		try {
			const rawErr: unknown = await res.json();
			const msg = readOptionalStringProp(unwrapApiEnvelope(rawErr), "message") ?? readOptionalStringProp(rawErr, "message");
			if (msg) errMessage = msg;
		} catch (parseErr) {
			clientLogger.warn("[labScanUploadApi] Failed to parse upload-url error JSON", parseErr);
		}
		throw new Error(errMessage);
	}
	const rawPresigned: unknown = await res.json();
	const unwrappedPresigned = unwrapApiEnvelope(rawPresigned);
	const presignedRec = isPlainRecord(unwrappedPresigned)
		? unwrappedPresigned
		: isPlainRecord(rawPresigned)
			? rawPresigned
			: null;
	const uploadUrl = presignedRec ? readOptionalStringProp(presignedRec, "uploadUrl") : undefined;
	if (!uploadUrl) {
		throw new Error("Сервер не вернул URL загрузки скана");
	}
	const downloadUrl = (presignedRec ? readOptionalStringProp(presignedRec, "downloadUrl") : undefined) || uploadUrl;
	let headers: Record<string, string> | undefined;
	if (presignedRec && isPlainRecord(presignedRec.headersToInclude)) {
		const parsedHeaders: Record<string, string> = {};
		for (const [k, v] of Object.entries(presignedRec.headersToInclude)) {
			if (typeof v === "string") parsedHeaders[k] = v;
		}
		headers = parsedHeaders;
	}
	if (!headers) {
		headers = {
			"Content-Type":
				file.type ||
				(detectedType === "ply"
					? "model/ply"
					: detectedType === "stl"
						? "model/stl"
						: "application/octet-stream"),
		};
	}

	// 2. Честная прямая бинарная загрузка PUT
	const uploadRes = await fetch(uploadUrl, {
		method: "PUT",
		headers,
		body: file,
	});
	if (!uploadRes.ok) {
		let errText = "";
		try {
			errText = await uploadRes.text();
		} catch (readErr) {
			clientLogger.warn("[labScanUploadApi] Failed to read PUT upload error body", readErr);
		}
		throw new Error(
			`Ошибка загрузки файла на сервер (${uploadRes.status}): ${errText || uploadRes.statusText}`,
		);
	}

	return downloadUrl;
}
