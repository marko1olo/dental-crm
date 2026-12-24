import { useCallback, useEffect, useRef, useState } from "react";
import { operatorReadableErrorDetail } from "../../../AppHelpers";
import {
	HttpResponseError,
	isPlainRecord,
	parseContentDispositionFilename,
} from "../../../lib/apiResponseHandler";
import { actionFailureToast, requestFailureCause } from "../../../lib/panelStateText";
import { downloadAttachmentBlobApi } from "../../../services/documentsApi";
import {
	fetchPatientAttachmentsRawApi,
	uploadPatientAttachmentRawApi,
} from "../../../services/patientsApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { type AttachmentFile, jsonObjectOrNull, parseFilesPayload } from "./attachmentTypes";

export function usePatientAttachmentsLogic(patientId?: string | null) {
	const [files, setFiles] = useState<AttachmentFile[]>([]);
	const [loading, setLoading] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [downloadingId, setDownloadingId] = useState<string | null>(null);
	const requestSeqRef = useRef(0);
	const abortControllerRef = useRef<AbortController | null>(null);
	const activePatientIdRef = useRef((patientId ?? "").trim());
	activePatientIdRef.current = (patientId ?? "").trim();

	const load = useCallback(async (signalOverride?: AbortSignal) => {
		const seq = ++requestSeqRef.current;
		if (!signalOverride) {
			abortControllerRef.current?.abort();
			abortControllerRef.current = new AbortController();
		}
		const signal = signalOverride ?? abortControllerRef.current?.signal;
		const id = (patientId ?? "").trim();
		if (!id) {
			setFiles([]);
			setError(null);
			setLoading(false);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const res = await fetchPatientAttachmentsRawApi(id, signal ? { signal } : undefined);
			if (seq !== requestSeqRef.current || signal?.aborted) return;
			const raw = res.rawText;
			if (!res.ok) {
				logger.error(`[patient-attachments] GET ${res.status} ${raw.slice(0, 300)}`);
				const json = jsonObjectOrNull(raw);
				const serverMsg = typeof json?.message === "string" ? json.message.trim() : "";
				const detail = operatorReadableErrorDetail(serverMsg || null);
				const msg = detail ?? (res.status === 404 ? "Пациент не найден в этой клинике." : actionFailureToast("Список вложений не загружен", res.status));
				setError(msg);
				setFiles([]);
				return;
			}
			setFiles(parseFilesPayload(raw));
		} catch (e) {
			if (seq !== requestSeqRef.current || signal?.aborted) return;
			if (e instanceof DOMException && e.name === "AbortError") return;
			logger.error("[patient-attachments] list failed", e);
			setError(`Список вложений не загружен: ${requestFailureCause(null)}.`);
			setFiles([]);
		} finally {
			if (seq === requestSeqRef.current && !signal?.aborted) {
				setLoading(false);
			}
		}
	}, [patientId]);

	useEffect(() => {
		setFiles([]);
		setError(null);
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		void load(controller.signal);
		return () => {
			controller.abort();
			requestSeqRef.current += 1;
		};
	}, [load, patientId]);

	const uploadFile = useCallback(async (file: File) => {
		const id = (patientId ?? "").trim();
		if (!id || uploading) return;
		setUploading(true);
		setError(null);
		try {
			const formData = new FormData();
			formData.append("file", file, file.name);
			const res = await uploadPatientAttachmentRawApi(id, formData);
			if (activePatientIdRef.current !== id) return;
			const raw = res.rawText;
			const json = jsonObjectOrNull(raw);
			const serverMsg = typeof json?.message === "string" ? json.message.trim() : "";
			const detail = operatorReadableErrorDetail(serverMsg || null);
			if (!res.ok) {
				const msg = detail ?? (res.status === 400 ? "Файл не передан." : actionFailureToast("Файл не загружен", res.status));
				setError(msg);
				showToast(msg, "error", 12000);
				return;
			}
			const rawFile = json ? Reflect.get(json, "file") : undefined;
			const fileObj = isPlainRecord(rawFile) ? rawFile : undefined;
			if (fileObj && typeof fileObj.id === "string" && typeof fileObj.url === "string") {
				const newId = fileObj.id.trim();
				const newUrl = fileObj.url.trim();
				setFiles((prev) => prev.some((x) => x.id === newId) ? prev : [...prev, { id: newId, url: newUrl, name: String(fileObj.name || file.name), type: String(fileObj.type || file.type) }]);
			} else {
				await load();
			}
			showToast(`Файл «${file.name}» загружен в карточку.`, "success", 8000);
		} catch (err) {
			logger.error("[patient-attachments] upload failed", err);
			const msg = `Файл не загружен: ${requestFailureCause(null)}.`;
			setError(msg);
			showToast(msg, "error", 12000);
		} finally {
			setUploading(false);
		}
	}, [load, patientId, uploading]);

	const onUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) { e.target.value = ""; return; }
		await uploadFile(file);
		e.target.value = "";
	}, [uploadFile]);

	const onDownload = useCallback(async (att: AttachmentFile) => {
		setDownloadingId(att.id);
		let objectUrl: string | null = null;
		try {
			const { blob, contentDisposition } = await downloadAttachmentBlobApi(att.id);
			const filename = parseContentDispositionFilename(
				contentDisposition,
				att.name || "attachment",
			);
			objectUrl = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = objectUrl;
			a.download = filename;
			a.rel = "noopener";
			document.body.appendChild(a);
			a.click();
			a.remove();
			showToast(`Скачивание: ${filename}`, "success", 5000);
		} catch (err: unknown) {
			logger.error("[patient-attachments] download failed", err);
			const msg =
				err instanceof HttpResponseError
					? err.message
					: `Файл не скачан: ${requestFailureCause(null)}.`;
			showToast(msg, "error", 12000);
		} finally {
			if (objectUrl) {
				URL.revokeObjectURL(objectUrl);
			}
			setDownloadingId(null);
		}
	}, []);

	return { files, loading, uploading, error, downloadingId, onUpload, uploadFile, onDownload, reload: load };
}
