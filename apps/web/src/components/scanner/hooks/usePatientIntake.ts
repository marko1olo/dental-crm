/**
 * usePatientIntake.ts
 *
 * Patient search, electronic card creation, and document attachment upload hook.
 */

import { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import type { ExtractedOmsData, ExtractedPassportData, ExtractedSnilsData } from "../documentScannerEngine";
import { DEMO_COCKPIT_PATIENTS, type NewPatientIntakeDraft, type ScannerAttachmentSummary, type ScannerPatientSummary } from "../scannerTypes";
import { uploadPatientAttachment } from "./patientAttachmentUploader";

export function usePatientIntake(
	capturedBlob: Blob | null, presetTitle: string,
	extractedPassport: ExtractedPassportData | null, extractedOms: ExtractedOmsData | null, extractedSnils: ExtractedSnilsData | null,
) {
	const [intakeMode, setIntakeMode] = useState<"existing" | "new">("existing");
	const [searchQuery, setSearchQuery] = useState("");
	const [searchResults, setSearchResults] = useState<ScannerPatientSummary[]>([]);
	const [isSearching, setIsSearching] = useState(false);
	const [selectedPatient, setSelectedPatient] = useState<ScannerPatientSummary | null>(null);
	const [recentAttachments, setRecentAttachments] = useState<ScannerAttachmentSummary[]>([]);
	const [isLoadingAttachments, setIsLoadingAttachments] = useState(false);
	const [isUploading, setIsUploading] = useState(false);
	const [newPatientForm, setNewPatientForm] = useState<NewPatientIntakeDraft>({
		fullName: "", phone: "", birthDate: "", passportSeries: "", passportNumber: "",
		passportIssuerCode: "", snils: "", omsPolicy: "",
	});

	const loadPatientAttachments = useCallback(async (patientId: string) => {
		if (!patientId) return;
		setIsLoadingAttachments(true);
		try {
			const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/attachments`, { headers: denteClinicalReadHeaders() });
			if (res.ok) {
				const data: unknown = unwrapApiEnvelope(await res.json());
				const list = Array.isArray(data)
					? data
					: isPlainRecord(data) && Array.isArray(data.files)
						? data.files
						: null;
				if (list) setRecentAttachments(list.slice(0, 5));
			} else {
				clientLogger.warn("[usePatientIntake] Ошибка загрузки вложений пациента:", res.status);
				showToast("Не удалось загрузить вложения пациента", "error");
			}
		} catch (err) {
			clientLogger.warn("[usePatientIntake] Не удалось загрузить вложения пациента:", err);
			showToast("Не удалось загрузить вложения пациента", "error");
		} finally { setIsLoadingAttachments(false); }
	}, []);
	useEffect(() => {
		const query = searchQuery.trim();
		if (!query) { setSearchResults(isDemoShowcaseMode() ? DEMO_COCKPIT_PATIENTS : []); return; }
		let isCancelled = false;
		setIsSearching(true);
		const timer = setTimeout(async () => {
			try {
				const res = await fetch(`/api/patients?search=${encodeURIComponent(query)}&limit=10`, { headers: denteClinicalReadHeaders() });
				if (res.ok && !isCancelled) {
					const data: unknown = unwrapApiEnvelope(await res.json());
					const rows = Array.isArray(data)
						? data
						: isPlainRecord(data) && Array.isArray(data.items)
							? data.items
							: null;
					if (rows) {
						setSearchResults(
							rows.filter(isPlainRecord).map((p) => ({
								id: String(p.id ?? ""),
								fullName: String(p.fullName ?? p.name ?? "Пациент"),
								phone: String(p.phone ?? ""),
								birthDate: p.birthDate ? String(p.birthDate).slice(0, 10) : undefined,
								cardNumber: typeof p.cardNumber === "string" ? p.cardNumber : undefined,
							})),
						);
						return;
					}
				} else if (!res.ok && !isCancelled) {
					clientLogger.warn("[usePatientIntake] Поиск пациентов вернул ошибку", { status: res.status });
				}
				if (isDemoShowcaseMode() && !isCancelled) setSearchResults(DEMO_COCKPIT_PATIENTS.filter((p) => p.fullName.toLowerCase().includes(query.toLowerCase())));
			} catch (err) {
				clientLogger.warn("[usePatientIntake] Ошибка поиска пациентов:", err);
				if (isDemoShowcaseMode() && !isCancelled) setSearchResults(DEMO_COCKPIT_PATIENTS);
			} finally { if (!isCancelled) setIsSearching(false); }
		}, 200);
		return () => { isCancelled = true; clearTimeout(timer); };
	}, [searchQuery]);
	const handleSelectPatient = useCallback((patient: ScannerPatientSummary) => {
		setSelectedPatient(patient);
		setSearchQuery("");
		void loadPatientAttachments(patient.id);
	}, [loadPatientAttachments]);
	const applyOcrToNewPatientForm = useCallback(() => {
		setNewPatientForm((prev) => ({
			...prev,
			passportSeries: extractedPassport?.series || prev.passportSeries, passportNumber: extractedPassport?.number || prev.passportNumber,
			passportIssuerCode: extractedPassport?.issuerCode || prev.passportIssuerCode, birthDate: extractedPassport?.birthDate || prev.birthDate,
			snils: extractedSnils?.formatted || extractedSnils?.raw || prev.snils, omsPolicy: extractedOms?.policyNumber || prev.omsPolicy,
		}));
		showToast("Распознанные реквизиты перенесены в форму регистрации пациента.", "success");
	}, [extractedOms, extractedPassport, extractedSnils]);
	const handleSaveAttachmentToPatient = useCallback(async () => {
		if (isUploading || !capturedBlob || !selectedPatient) return;
		setIsUploading(true);
		try {
			await uploadPatientAttachment(selectedPatient.id, capturedBlob, presetTitle);
			showToast(`Документ прикреплен к медкарте пациента ${selectedPatient.fullName}.`, "success", 6000);
			void loadPatientAttachments(selectedPatient.id);
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось сохранить скан", "error");
		} finally { setIsUploading(false); }
	}, [capturedBlob, isUploading, loadPatientAttachments, presetTitle, selectedPatient]);
	const handleCreatePatientAndAttach = useCallback(async () => {
		if (isUploading) return;
		const fullName = newPatientForm.fullName.trim();
		if (!fullName) { showToast("Введите ФИО нового пациента для заведения медкарты", "info"); return; }
		setIsUploading(true);
		try {
			const createRes = await fetch("/api/patients", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({ fullName, phone: newPatientForm.phone.trim() || undefined, birthDate: newPatientForm.birthDate.trim() || undefined }),
			});
			if (!createRes.ok) {
				if (!isDemoShowcaseMode()) {
					let errMessage = `Ошибка создания карты пациента (${createRes.status})`;
					try {
						const rawErr: unknown = await createRes.json();
						errMessage = extractErrorMessageFromPayload(rawErr, errMessage, createRes.status);
					} catch (parseErr) {
						clientLogger.warn("[usePatientIntake] Failed to parse error JSON:", parseErr);
					}
					clientLogger.warn("[usePatientIntake] Create patient rejected", { status: createRes.status });
					throw new Error(errMessage);
				}
				clientLogger.warn("[usePatientIntake] Demo mode fallback after create patient failure", { status: createRes.status });
			}
			const rawCreated: unknown = createRes.ok ? unwrapApiEnvelope(await createRes.json()) : null;
			const createdId =
				isPlainRecord(rawCreated) && typeof rawCreated.id === "string" && rawCreated.id.trim()
					? rawCreated.id.trim()
					: isDemoShowcaseMode()
						? `pat-demo-${Date.now()}`
						: null;
			if (!createdId) {
				throw new Error("Сервер не вернул идентификатор созданной карты пациента");
			}
			if (capturedBlob) await uploadPatientAttachment(createdId, capturedBlob, presetTitle);
			showToast(
				capturedBlob
					? `Карта пациента «${fullName}» создана, скан прикреплен.`
					: `Карта пациента «${fullName}» создана.`,
				"success",
				7000,
			);
			setSelectedPatient({ id: createdId, fullName });
			setIntakeMode("existing");
			void loadPatientAttachments(createdId);
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось создать карту пациента", "error");
		} finally { setIsUploading(false); }
	}, [capturedBlob, isUploading, loadPatientAttachments, newPatientForm, presetTitle]);

	return {
		intakeMode, setIntakeMode, searchQuery, setSearchQuery, searchResults, isSearching, selectedPatient, setSelectedPatient,
		handleSelectPatient, recentAttachments, isLoadingAttachments, newPatientForm, setNewPatientForm, applyOcrToNewPatientForm,
		handleSaveAttachmentToPatient, handleCreatePatientAndAttach, isUploading,
	};
}
