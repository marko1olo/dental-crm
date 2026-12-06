import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";

export type AttachmentFile = {
	id: string;
	url: string;
	name: string;
	type: string;
};

export function jsonObjectOrNull(raw: string): Record<string, unknown> | null {
	const t = raw.trim();
	if (!t) return null;
	try {
		const p: unknown = JSON.parse(t);
		return isPlainRecord(p) ? p : null;
	} catch (err) {
		clientLogger.warn("[attachmentTypes] Failed to parse JSON payload:", err);
		return null;
	}
}

export function parseFilesPayload(raw: string): AttachmentFile[] {
	const json = jsonObjectOrNull(raw);
	const files = json?.files;
	if (!Array.isArray(files)) return [];
	const out: AttachmentFile[] = [];
	for (const row of files) {
		if (!isPlainRecord(row)) continue;
		const id = typeof row.id === "string" ? row.id.trim() : "";
		const url = typeof row.url === "string" ? row.url.trim() : "";
		const name = typeof row.name === "string" ? row.name.trim() : "";
		const type = typeof row.type === "string" ? row.type.trim() : "";
		if (!id || !url) continue;
		out.push({
			id,
			url,
			name: name || id,
			type: type || "application/octet-stream",
		});
	}
	return out;
}
