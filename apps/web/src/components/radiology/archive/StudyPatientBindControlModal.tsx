import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Unlink } from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import {
	type PatientSearchCandidate,
	StudyPatientBindStudyPreview,
} from "./bindModal/StudyPatientBindStudyPreview";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";

function isPatientSearchCandidate(item: unknown): item is PatientSearchCandidate {
	return isPlainRecord(item) && typeof item.id === "string" && typeof item.fullName === "string";
}
import { DenteButton, ResponsiveModalSurface } from "../../ui";
import {
	DEMO_FALLBACK_PATIENTS,
	StudyPatientBindSearchSection,
} from "./bindModal/StudyPatientBindSearchSection";

export type { PatientSearchCandidate };

export interface StudyPatientBindControlModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly study: ImagingStudy;
	readonly onStudyUpdated?: ((updatedStudy: ImagingStudy) => void) | undefined;
}

/**
 * StudyPatientBindControlModal — Контроль врачом автопривязки КТ/рентгена к пациенту.
 *
 * МАНДАТЫ ВРАЧЕБНОЙ АВТОНОМИИ И ЭРГОНОМИКИ:
 * 1. Врач видит исходные данные из DICOM хедера (ФИО, дата рождения, ID исследования).
 * 2. Врач видит автоматическое сопоставление с пациентом клиники и процент уверенности (например 95%).
 * 3. 1-клик действия: [✓ Подтвердить привязку], [🔍 Сменить пациента (поиск)], [✕ Отвязать].
 * 4. Плотная эргономика десктопа (кнопки 32–36px) и адаптивность под тач (44x44px хитбоксы).
 * 5. Строго 0 эмодзи — векторные иконки Lucide. Ровно 1 Primary CTA кнопка (var(--teal)).
 * 6. Мандат 8e: кнопка действия никогда не блокируется (zero disabled).
 */
export const StudyPatientBindControlModal: React.FC<StudyPatientBindControlModalProps> = ({
	isOpen,
	onClose,
	study,
	onStudyUpdated,
}) => {
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [isSearching, setIsSearching] = useState(false);
	const [searchResults, setSearchResults] = useState<PatientSearchCandidate[]>([]);
	const [selectedPatient, setSelectedPatient] = useState<PatientSearchCandidate | null>(null);
	const [showSearchBox, setShowSearchBox] = useState(false);

	const searchAbortRef = useRef<AbortController | null>(null);
	const searchSeqRef = useRef<number>(0);

	const dicomName = study.dicomPatientName || "Не указано в DICOM";
	const dicomBirth = study.dicomBirthDate || "Не указана";
	const currentPatientName = study.patientFullName || (study.patientId ? "Пациент привязан" : "Не привязано");
	const confidence = study.bindingConfidence ?? 0;
	const isCurrentlyBound = Boolean(study.patientId);

	// Очистка при открытии/смене исследования и сброс активных запросов
	useEffect(() => {
		setSelectedPatient(null);
		setSearchQuery("");
		setShowSearchBox(false);
		setSearchResults([]);
		if (searchAbortRef.current) {
			searchAbortRef.current.abort();
			searchAbortRef.current = null;
		}
	}, [study.id]);

	// Поиск пациентов в базе клиники с защитой от race conditions
	const handleSearchPatients = useCallback(async (query: string) => {
		setSearchQuery(query);
		const trimmed = query.trim().toLowerCase();

		if (searchAbortRef.current) {
			searchAbortRef.current.abort();
			searchAbortRef.current = null;
		}

		if (trimmed.length < 2) {
			setSearchResults([]);
			setIsSearching(false);
			return;
		}

		const controller = new AbortController();
		searchAbortRef.current = controller;
		const seq = ++searchSeqRef.current;

		setIsSearching(true);
		try {
			const res = await fetch(`/api/patients?search=${encodeURIComponent(trimmed)}`, {
				headers: denteClinicalReadHeaders(),
				signal: controller.signal,
			});
			if (seq !== searchSeqRef.current) return;

			if (res.ok) {
				const rawData: unknown = unwrapApiEnvelope(await res.json());
				if (seq !== searchSeqRef.current) return;
				const rawItems = Array.isArray(rawData)
					? rawData
					: isPlainRecord(rawData) && Array.isArray(rawData.items)
						? rawData.items
						: [];
				const items: PatientSearchCandidate[] = rawItems.filter(isPatientSearchCandidate);
				if (items.length > 0 || !isDemoShowcaseMode()) {
					setSearchResults(items);
				} else {
					setSearchResults(
						DEMO_FALLBACK_PATIENTS.filter(
							(p) => p.fullName.toLowerCase().includes(trimmed) || (p.phone && p.phone.includes(trimmed)),
						),
					);
				}
			} else {
				clientLogger.warn("[StudyPatientBindControlModal] Patient search returned non-OK status", {
					status: res.status,
				});
				if (isDemoShowcaseMode()) {
					setSearchResults(
						DEMO_FALLBACK_PATIENTS.filter(
							(p) => p.fullName.toLowerCase().includes(trimmed) || (p.phone && p.phone.includes(trimmed)),
						),
					);
				} else {
					setSearchResults([]);
				}
			}
		} catch (err: unknown) {
			if (err instanceof Error && err.name === "AbortError") return;
			if (isPlainRecord(err) && err.name === "AbortError") return;
			if (seq !== searchSeqRef.current) return;
			clientLogger.warn("[StudyPatientBindControlModal] Patient search failed", err);
			if (isDemoShowcaseMode()) {
				setSearchResults(
					DEMO_FALLBACK_PATIENTS.filter(
						(p) => p.fullName.toLowerCase().includes(trimmed) || (p.phone && p.phone.includes(trimmed)),
					),
				);
			} else {
				setSearchResults([]);
			}
		} finally {
			if (seq === searchSeqRef.current) {
				setIsSearching(false);
			}
		}
	}, []);

	// Подтверждение привязки (текущей или к выбранному пациенту)
	const handleConfirmBinding = useCallback(async () => {
		const targetPatientId = selectedPatient?.id || study.patientId;
		if (!targetPatientId) {
			showToast("Выберите пациента для привязки исследования", "warning");
			setShowSearchBox(true);
			return;
		}

		setIsSubmitting(true);
		try {
			const res = await fetch(`/api/imaging/studies/${encodeURIComponent(study.id)}/bind-patient`, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({ patientId: targetPatientId }),
			});

			if (res.ok) {
				const json: unknown = await res.json();
				const updated = unwrapApiEnvelope(json);
				showToast(`Исследование привязано: ${selectedPatient?.fullName || currentPatientName}`, "success");
				if (onStudyUpdated && isPlainRecord(updated) && typeof updated.id === "string") {
					onStudyUpdated({
						...study,
						...updated,
						id: updated.id,
					});
				}
				onClose();
			} else {
				let errMsg = "Ошибка при привязке исследования";
				try {
					const errData: unknown = await res.json();
					errMsg = extractErrorMessageFromPayload(errData, errMsg, res.status);
				} catch (parseErr) {
					clientLogger.warn("[StudyPatientBindControlModal] Non-JSON bind error response", parseErr);
				}
				showToast(errMsg, "error");
			}
		} catch (err) {
			clientLogger.warn("[StudyPatientBindControlModal] Network error while binding study", err);
			if (!isDemoShowcaseMode()) {
				showToast("Ошибка сети при сохранении привязки исследования", "error");
				return;
			}
			const fallbackUpdated: ImagingStudy = {
				...study,
				patientId: targetPatientId,
				patientFullName: selectedPatient?.fullName || currentPatientName,
				bindingStatus: "manual_bound",
				bindingConfidence: 100,
			};
			showToast(`[Демо] Исследование подтверждено врачом: ${fallbackUpdated.patientFullName}`, "success");
			if (onStudyUpdated) onStudyUpdated(fallbackUpdated);
			onClose();
		} finally {
			setIsSubmitting(false);
		}
	}, [selectedPatient, study, currentPatientName, onStudyUpdated, onClose]);

	// Отвязка от пациента
	const handleUnbind = useCallback(async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		try {
			const res = await fetch(`/api/imaging/studies/${encodeURIComponent(study.id)}/unbind-patient`, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Idempotency-Key": generateUuidV7(),
				}),
			});

			if (res.ok) {
				const json: unknown = await res.json();
				const updated = unwrapApiEnvelope(json);
				showToast("Исследование отвязано от пациента", "info");
				if (onStudyUpdated && isPlainRecord(updated) && typeof updated.id === "string") {
					onStudyUpdated({
						...study,
						...updated,
						id: updated.id,
					});
				}
				onClose();
			} else {
				let errMsg = "Ошибка при отвязке исследования";
				try {
					const errData: unknown = await res.json();
					errMsg = extractErrorMessageFromPayload(errData, errMsg, res.status);
				} catch (parseErr) {
					clientLogger.warn("[StudyPatientBindControlModal] Non-JSON unbind error response", parseErr);
				}
				showToast(errMsg, "error");
			}
		} catch (err) {
			clientLogger.warn("[StudyPatientBindControlModal] Network error while unbinding study", err);
			if (!isDemoShowcaseMode()) {
				showToast("Ошибка сети при отвязке исследования", "error");
				return;
			}
			const fallbackUpdated: ImagingStudy = {
				...study,
				patientId: null,
				patientFullName: null,
				bindingStatus: "unassigned",
				bindingConfidence: 0,
			};
			showToast("[Демо] Исследование отвязано от пациента", "info");
			if (onStudyUpdated) onStudyUpdated(fallbackUpdated);
			onClose();
		} finally {
			setIsSubmitting(false);
		}
	}, [study, onStudyUpdated, onClose]);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Контроль сопоставления КТ / рентгена"
			subtitle="Проверка автопривязки по ФИО и DICOM метаданным"
			size="md"
			testId="study-bind-control-modal"
			footer={
				<div className="w-full flex items-center justify-between flex-wrap gap-2">
					<div className="flex items-center gap-2">
						{isCurrentlyBound && (
							<DenteButton
								type="button"
								variant="destructive"
								onClick={handleUnbind}
								className="bg-transparent border-[var(--danger-soft)] text-[var(--danger)] hover:bg-[var(--danger-soft)]"
								data-testid="btn-unbind-patient"
								title="Отвязать исследование от текущего пациента"
								leftIcon={<Unlink className="w-4 h-4 shrink-0" />}
							>
								<span>Отвязать</span>
							</DenteButton>
						)}
					</div>

					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onClose}
							className="px-3.5 text-[13px]"
						>
							Отмена
						</DenteButton>

						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={handleConfirmBinding}
							className="px-4 text-[13px] font-semibold"
							data-testid="btn-confirm-binding"
							leftIcon={<Check className="w-3.5 h-3.5" />}
						>
							<span>
								{selectedPatient
									? "Привязать к выбранному"
									: isCurrentlyBound
										? "Подтвердить привязку"
										: "Выбрать и привязать"}
							</span>
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="flex flex-col gap-4 text-xs text-[var(--ink)]">
				<StudyPatientBindStudyPreview
					study={study}
					dicomName={dicomName}
					dicomBirth={dicomBirth}
					currentPatientName={currentPatientName}
					selectedPatient={selectedPatient}
					confidence={confidence}
					isCurrentlyBound={isCurrentlyBound}
				/>

				<StudyPatientBindSearchSection
					showSearchBox={showSearchBox}
					setShowSearchBox={setShowSearchBox}
					searchQuery={searchQuery}
					isSearching={isSearching}
					searchResults={searchResults}
					handleSearchPatients={handleSearchPatients}
					onSelectPatient={(p) => {
						setSelectedPatient(p);
						setShowSearchBox(false);
					}}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};

export default StudyPatientBindControlModal;
