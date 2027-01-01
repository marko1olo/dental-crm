import { clientLogger } from "../../../services/logging/clientLogger.js";

/**
 * Мандат 8e: Защита от потери клинических фотоснимков при обрыве связи
 */
export async function savePhotoOfflineDraft(
	blob: Blob,
	diaryId: string,
	visitId: string,
): Promise<void> {
	try {
		const { saveOfflineDraft } = await import(
			"../../../services/offline/index.js"
		);
		const reader = new FileReader();
		reader.onloadend = () => {
			const base64 = typeof reader.result === "string" ? reader.result : "";
			if (base64) {
				void saveOfflineDraft(
					`photo_attachment_${diaryId}_${Date.now()}`,
					"RECORD_DIARY_DRAFT",
					visitId,
					{
						diaryId,
						visitId,
						dataUrl: base64,
						capturedAt: new Date().toISOString(),
					},
				);
			}
		};
		reader.readAsDataURL(blob);
	} catch (err) {
		clientLogger.warn("[savePhotoOfflineDraft] Failed to persist offline photo draft", err);
	}
}
