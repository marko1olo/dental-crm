import { requestFailureMessage } from "../../../AppHelpers";
import { showToast } from "../../../components/GlobalToast";
import type { useAuthLogic } from "../../../hooks/domains/useAuthLogic";
import { actionFailureToast } from "../../../lib/panelStateText";
import {
	downloadIssuedDocumentTaxXmlApi,
	readHttpErrorStatus,
	triggerBrowserBlobDownload,
} from "../../../services/documentsApi";

export interface UseTaxDeductionCertificateProps {
	auth: ReturnType<typeof useAuthLogic>;
	setError: (err: string | null) => void;
}

export interface DownloadTaxDocumentXmlOptions {
	readonly encoding?: "windows-1251" | "utf-8" | undefined;
	readonly signal?: AbortSignal | undefined;
}

export function useTaxDeductionCertificate({
	auth,
	setError,
}: UseTaxDeductionCertificateProps) {
	async function downloadTaxDocumentXml(
		documentId: string,
		options?: DownloadTaxDocumentXmlOptions,
	): Promise<{
		readonly ok: boolean;
		readonly isWindows1251Conflict?: boolean | undefined;
		readonly message?: string | undefined;
	}> {
		try {
			const result = await downloadIssuedDocumentTaxXmlApi(documentId, {
				headers: auth.denteClinicalReadHeaders(),
				...(options?.encoding ? { encoding: options.encoding } : {}),
				...(options?.signal ? { signal: options.signal } : {}),
			});
			if (!result.ok) {
				setError(result.message);
				if (result.isWindows1251Conflict) {
					showToast(
						"В данных справки есть символы вне кодировки Windows-1251 — выгрузите файл в UTF-8.",
						"info",
					);
				} else {
					showToast(
						actionFailureToast(
							"Файл справки для налоговой не выгружен",
							result.status,
						),
						"error",
					);
				}
				return {
					ok: false,
					isWindows1251Conflict: result.isWindows1251Conflict,
					message: result.message,
				};
			}

			triggerBrowserBlobDownload(result.blob, result.fileName);
			setError(null);
			return { ok: true };
		} catch (error: unknown) {
			showToast(
				actionFailureToast(
					"Файл справки для налоговой не выгружен",
					readHttpErrorStatus(error),
				),
				"error",
			);
			const message = requestFailureMessage(
				"Файл справки для налоговой не выгружен",
				error,
			);
			setError(message);
			return { ok: false, message };
		}
	}

	return {
		downloadTaxDocumentXml,
	};
}
