/**
 * PatientReclamationsHistoryTab.tsx — Журнал рекламаций, осложнений и гарантийных случаев пациента (Мандат 8aq, 8e, 8am).
 * Сквозное монтирование бэкенда /api/patients/:patientId/reclamations в карточку пациента.
 */

import React, { useCallback, useEffect, useState } from "react";
import { generateUuidV7, resolveClinicTimeZone } from "@dental/shared";
import { AlertCircle, AlertTriangle, CheckCircle2, FileText, Plus, RefreshCw, RotateCcw, ShieldAlert, ShieldCheck, Trash2, Wrench, X } from "lucide-react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import {
	createPatientReclamationApi,
	deletePatientReclamationApi,
	fetchPatientReclamationsApi,
	updatePatientReclamationStatusApi,
} from "../../../services/patientsApi";
import { showToast } from "../../GlobalToast";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { ReclamationMedLegalActions } from "../../../features/medlegal/patient/ReclamationMedLegalActions";
import { DenteButton, DenteInput, DenteSelect, DenteTextarea } from "../../ui";
import { PatientCardTicketsSection } from "./PatientCardTicketsSection";

export interface PatientReclamationRecord {
	readonly id: string;
	readonly patientId: string;
	readonly doctorId: string | null;
	readonly toothNumber?: number | null | undefined;
	readonly warrantyCertificateId?: string | null | undefined;
	readonly defectType?: string | null | undefined;
	readonly complicationDetails: string;
	readonly proposedAction: string | null;
	readonly status: "under_review" | "resolved" | string;
	readonly receivedAt?: string | null | undefined;
	readonly zozppDeadlineAt?: string | null | undefined;
	readonly vkkScheduledAt?: string | null | undefined;
	readonly formalResponseSentAt?: string | null | undefined;
	readonly formalResponseDecision?: string | null | undefined;
	readonly resolvedAt: string | null;
	readonly createdAt: string;
}

function parseReclamationRecord(raw: unknown): PatientReclamationRecord | null {
	if (!isPlainRecord(raw)) return null;
	if (typeof raw.id !== "string" || typeof raw.patientId !== "string" || typeof raw.complicationDetails !== "string") {
		return null;
	}
	return {
		id: raw.id,
		patientId: raw.patientId,
		doctorId: typeof raw.doctorId === "string" ? raw.doctorId : null,
		toothNumber: typeof raw.toothNumber === "number" ? raw.toothNumber : null,
		warrantyCertificateId: typeof raw.warrantyCertificateId === "string" ? raw.warrantyCertificateId : null,
		defectType: typeof raw.defectType === "string" ? raw.defectType : null,
		complicationDetails: raw.complicationDetails,
		proposedAction: typeof raw.proposedAction === "string" ? raw.proposedAction : null,
		status: typeof raw.status === "string" ? raw.status : "under_review",
		receivedAt: typeof raw.receivedAt === "string" ? raw.receivedAt : null,
		zozppDeadlineAt: typeof raw.zozppDeadlineAt === "string" ? raw.zozppDeadlineAt : null,
		vkkScheduledAt: typeof raw.vkkScheduledAt === "string" ? raw.vkkScheduledAt : null,
		formalResponseSentAt: typeof raw.formalResponseSentAt === "string" ? raw.formalResponseSentAt : null,
		formalResponseDecision: typeof raw.formalResponseDecision === "string" ? raw.formalResponseDecision : null,
		resolvedAt: typeof raw.resolvedAt === "string" ? raw.resolvedAt : null,
		createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
	};
}

export const RECLAMATION_DEFECT_TYPES = [
	"Скол пломбы / реставрации",
	"Выпадение пломбы",
	"Расцементировка коронки / моста",
	"Скол керамической облицовки",
	"Перелом протеза / конструкции",
	"Осложнение эндодонтии (периодонтит)",
	"Претензия по эстетике / цвету",
	"Другое клиническое осложнение",
] as const;

export function formatReclamationDate(
	iso: string | null | undefined,
	clinicTimezone?: string | null | undefined,
): string {
	if (!iso) return "Дата не указана";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "Дата не указана";
	return new Intl.DateTimeFormat("ru-RU", {
		timeZone: resolveClinicTimeZone(clinicTimezone),
		day: "2-digit",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}).format(parsed);
}

export interface PatientReclamationsHistoryTabProps {
	readonly patientId?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onOpenWarrantyPassport?: (() => void) | undefined;
	readonly ctaVariant?: "primary" | "secondary" | undefined;
}

export const PatientReclamationsHistoryTab: React.FC<PatientReclamationsHistoryTabProps> = React.memo(
	function PatientReclamationsHistoryTab({
		patientId,
		patientName = "",
		doctorId,
		doctorName,
		clinicTimezone: propClinicTimezone,
		onOpenWarrantyPassport,
		ctaVariant = "primary",
	}) {
		const storeClinicTimezone = useAppStore(
			(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
		);
		const resolvedClinicTimezone = resolveClinicTimeZone(propClinicTimezone ?? storeClinicTimezone);
		const [reclamations, setReclamations] = useState<PatientReclamationRecord[]>([]);
		const [isLoading, setIsLoading] = useState<boolean>(false);
		const [loadError, setLoadError] = useState<string | null>(null);

		const [isCreateFormOpen, setIsCreateFormOpen] = useState<boolean>(false);
		const [complicationDetails, setComplicationDetails] = useState<string>("");
		const [proposedAction, setProposedAction] = useState<string>("Гарантийная переделка (0 ₽)");
		const [toothNumber, setToothNumber] = useState<string>("");
		const [defectType, setDefectType] = useState<string>("Скол пломбы / реставрации");
		const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
		const [busyReclamationId, setBusyReclamationId] = useState<string | null>(null);
		const [confirmDeleteReclamationId, setConfirmDeleteReclamationId] = useState<string | null>(null);

		const fetchReclamations = useCallback(async () => {
			if (!patientId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId)) {
				setReclamations([]);
				return;
			}
			setIsLoading(true);
			setLoadError(null);
			try {
				const listRaw = await fetchPatientReclamationsApi(patientId);
				const parsedList = listRaw
					.map(parseReclamationRecord)
					.filter((item): item is PatientReclamationRecord => item !== null);
				setReclamations(parsedList);
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : "Не удалось загрузить рекламации пациента";
				setLoadError(message);
			} finally {
				setIsLoading(false);
			}
		}, [patientId]);

		useEffect(() => {
			void fetchReclamations();
		}, [fetchReclamations]);

		const handleCreateReclamation = async (e: React.FormEvent) => {
			e.preventDefault();
			if (!patientId) {
				showToast("Не выбран пациент для создания рекламации", "error", 4000);
				return;
			}
			const trimmedDetails = complicationDetails.trim();
			if (!trimmedDetails) {
				showToast("Опишите суть клинического осложнения или жалобы пациента", "error", 4000);
				return;
			}

			// Проверяем валидность doctorId: из пропсов, SSOT профиля активного сотрудника или оставляем undefined (Fastify использует reqId.userId)
			let sessionDoctorId: string | null = null;
			if (typeof window !== "undefined") {
				try {
					const rawUser = localStorage.getItem("dente_cached_active_staff_user");
					if (rawUser) {
						const parsedUser: unknown = JSON.parse(rawUser);
						if (isPlainRecord(parsedUser) && typeof parsedUser.id === "string") {
							sessionDoctorId = parsedUser.id;
						}
					}
				} catch (err: unknown) {
					clientLogger.warn("[PatientReclamationsHistoryTab] Не удалось прочитать профиль активного сотрудника", err, {
						module: "PatientReclamations",
					});
				}
			}
			const effectiveDoctorId = (doctorId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(doctorId))
				? doctorId
				: (sessionDoctorId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionDoctorId))
					? sessionDoctorId
					: undefined;

			const parsedTooth = toothNumber.trim() ? Number.parseInt(toothNumber.replace(/\D/g, ""), 10) : null;
			const validTooth = parsedTooth && Number.isFinite(parsedTooth) && parsedTooth >= 11 && parsedTooth <= 85
				? parsedTooth
				: null;

			const idempotencyKey = generateUuidV7();

			setIsSubmitting(true);
			try {
				const createdPayload = await createPatientReclamationApi(
					patientId,
					{
						complicationDetails: trimmedDetails,
						proposedAction: proposedAction.trim() || null,
						toothNumber: validTooth,
						defectType: defectType.trim() || null,
						...(effectiveDoctorId ? { doctorId: effectiveDoctorId } : {}),
					},
					{ idempotencyKey },
				);
				const created = parseReclamationRecord(createdPayload);
				if (!created) {
					throw new Error("Сервер вернул некорректные данные созданной рекламации");
				}
				setReclamations((prev) => [created, ...prev]);
				setComplicationDetails("");
				setToothNumber("");
				setDefectType("Скол пломбы / реставрации");
				setProposedAction("Гарантийная переделка (0 ₽)");
				setIsCreateFormOpen(false);
				showToast("Рекламация зафиксирована в медицинской карте", "success", 4000);
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : "Ошибка при сохранении рекламации";
				showToast(message, "error", 5000);
			} finally {
				setIsSubmitting(false);
			}
		};

		const handleToggleReclamationStatus = async (rec: PatientReclamationRecord) => {
			if (!patientId || busyReclamationId) return;
			const nextStatus = rec.status === "resolved" ? "under_review" : "resolved";
			setBusyReclamationId(rec.id);
			try {
				await updatePatientReclamationStatusApi(patientId, rec.id, nextStatus);
				setReclamations((prev) =>
					prev.map((item) =>
						item.id === rec.id
							? {
									...item,
									status: nextStatus,
									resolvedAt: nextStatus === "resolved" ? new Date().toISOString() : null,
								}
							: item,
					),
				);
				showToast(
					nextStatus === "resolved"
						? "Обращение отмечено как урегулированное."
						: "Обращение возвращено на рассмотрение.",
					"success",
				);
			} catch (err: unknown) {
				showToast(
					err instanceof Error ? err.message : "Не удалось обновить статус обращения.",
					"error",
				);
			} finally {
				setBusyReclamationId(null);
			}
		};

		const handleDeleteReclamation = async (reclamationId: string) => {
			if (!patientId || busyReclamationId) return;
			setBusyReclamationId(reclamationId);
			try {
				await deletePatientReclamationApi(patientId, reclamationId);
				setReclamations((prev) => prev.filter((item) => item.id !== reclamationId));
				setConfirmDeleteReclamationId(null);
				showToast("Обращение удалено из журнала.", "success");
			} catch (err: unknown) {
				showToast(
					err instanceof Error ? err.message : "Не удалось удалить обращение.",
					"error",
				);
			} finally {
				setBusyReclamationId(null);
			}
		};

		const handleOpenWarranty = () => {
			if (onOpenWarrantyPassport) {
				onOpenWarrantyPassport();
			} else if (typeof window !== "undefined") {
				emitClinicEvent("visit:open-warranty-passport", { patientId, ...(patientName?.trim() ? { patientName: patientName.trim() } : {}) });
			}
		};

		const underReviewCount = reclamations.filter((r) => r.status === "under_review").length;
		const resolvedCount = reclamations.filter((r) => r.status === "resolved").length;

		return (
			<div
				className="flex flex-col gap-4 p-3.5 sm:p-5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs text-[var(--ink)]"
				data-testid="patient-reclamations-history-tab"
			>
				{/* Шапка раздела рекламаций */}
				<div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap pb-3 border-b border-[var(--line)]">
					<div className="flex items-center gap-3 min-w-0">
						<div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/20">
							<ShieldAlert className="w-5 h-5" />
						</div>
						<div className="min-w-0">
							<div className="flex items-center gap-2 flex-wrap">
								<h3 className="text-sm sm:text-base font-bold text-[var(--ink)] m-0 leading-tight">
									Рекламации, осложнения и гарантия клиники
								</h3>
								{reclamations.length > 0 && (
									<span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)]">
										Всего: {reclamations.length}
									</span>
								)}
							</div>
							<p className="text-xs text-[var(--muted)] m-0 mt-0.5">
								Клинический журнал обращений по качеству и гарантийных случаев
							</p>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2 max-w-full min-w-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleOpenWarranty}
							className="max-sm:min-h-[44px] hover:border-[var(--teal-border)] shadow-2xs"
							title="Открыть студию Гарантийного паспорта и актов переделки"
							leftIcon={<ShieldCheck className="w-3.5 h-3.5 text-[var(--teal-text)] shrink-0" />}
						>
							<span>Гарантийный паспорт</span>
						</DenteButton>

						{!isCreateFormOpen && (
							<DenteButton
								type="button"
								variant={ctaVariant}
								size="sm"
								onClick={() => setIsCreateFormOpen(true)}
								className="max-sm:min-h-[44px]"
								title="Зафиксировать новое клиническое осложнение или жалобу пациента"
								leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Зафиксировать претензию</span>
							</DenteButton>
						)}

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void fetchReclamations()}
							disabled={isLoading}
							className="w-8 px-0 max-sm:w-11 max-sm:h-11 text-[var(--ink-muted)] hover:text-[var(--ink)]"
							title="Обновить список рекламаций"
							aria-label="Обновить"
							leftIcon={<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoading ? "animate-spin text-[var(--teal-text)]" : ""}`} />}
						/>
					</div>
				</div>

				{/* Панель со сводкой статусов */}
				{reclamations.length > 0 && (
					<div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
						<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-0.5">
							<span className="text-[11px] font-semibold text-[var(--muted)]">На рассмотрении</span>
							<div className="flex items-center gap-1.5">
								<AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
								<span className="text-sm font-black text-[var(--ink)]">{underReviewCount}</span>
							</div>
						</div>
						<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-0.5">
							<span className="text-[11px] font-semibold text-[var(--muted)]">Урегулировано (0 ₽)</span>
							<div className="flex items-center gap-1.5">
								<CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
								<span className="text-sm font-black text-[var(--ink)]">{resolvedCount}</span>
							</div>
						</div>
						<div className="col-span-2 sm:col-span-1 p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-0.5">
							<span className="text-[11px] font-semibold text-[var(--muted)]">Лечащий врач</span>
							<span className="text-xs font-bold text-[var(--ink)] truncate" title={doctorName?.trim() || "—"}>
								{doctorName?.trim() || "—"}
							</span>
						</div>
					</div>
				)}

				{/* Форма быстрой фиксации рекламации */}
				{isCreateFormOpen && (
					<form
						onSubmit={(e) => void handleCreateReclamation(e)}
						className="p-3.5 sm:p-4 rounded-xl bg-[var(--paper-soft)] border border-amber-500/40 shadow-xs flex flex-col gap-3 animate-in fade-in duration-150"
					>
						<div className="flex items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
								<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] m-0">
									Новая запись в реестр рекламаций и осложнений
								</h4>
							</div>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setIsCreateFormOpen(false)}
								className="w-7 h-7 px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
								aria-label="Закрыть форму"
								leftIcon={<X className="w-4 h-4 shrink-0" />}
							/>
						</div>

						<DenteTextarea
							id="reclamation-details-field"
							label="Суть клинического осложнения или претензии пациента: *"
							value={complicationDetails}
							onChange={(e) => setComplicationDetails(e.target.value)}
							placeholder="Например: Выпадение пломбы на зубе 1.6 через 4 месяца после лечения. Скол керамики на коронке 2.4."
							rows={3}
							required
							className="text-xs sm:text-sm min-h-[70px]"
						/>

						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
							<div className="sm:col-span-2 flex flex-col gap-1.5">
								<DenteSelect
									id="reclamation-defect-type-field"
									label="Тип клинического дефекта:"
									value={defectType}
									onChange={setDefectType}
									options={RECLAMATION_DEFECT_TYPES.map((type) => ({
										value: type,
										label: type,
									}))}
								/>
							</div>

							<div className="flex flex-col gap-1.5">
								<DenteInput
									id="reclamation-tooth-field"
									label="Зуб (FDI 11–48):"
									type="text"
									value={toothNumber}
									onChange={(e) => setToothNumber(e.target.value)}
									placeholder="Напр. 16 или 24"
									maxLength={2}
									className="text-xs sm:text-sm font-mono"
								/>
							</div>
						</div>

						<DenteInput
							id="reclamation-action-field"
							label="Предложенное клиническое действие или гарантийное решение:"
							type="text"
							value={proposedAction}
							onChange={(e) => setProposedAction(e.target.value)}
							placeholder="Например: Гарантийная переделка (0 ₽), повторная фиксация пломбы"
							className="text-xs sm:text-sm"
						/>

						<div className="flex items-center justify-end gap-2 pt-1">
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={() => setIsCreateFormOpen(false)}
							>
								Отмена
							</DenteButton>
							<DenteButton
								type="submit"
								variant="primary"
								size="md"
								disabled={isSubmitting}
								className="shadow-xs"
							>
								{isSubmitting ? (
									<>
										<RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
										<span>Сохранение...</span>
									</>
								) : (
									<>
										<CheckCircle2 className="w-4 h-4 shrink-0" />
										<span>Зафиксировать в карту</span>
									</>
								)}
							</DenteButton>
						</div>
					</form>
				)}

				{/* Ошибка загрузки с кнопкой повтора */}
				{loadError && (
					<div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-950 dark:text-rose-100 flex items-center justify-between gap-3">
						<div className="flex items-center gap-2 min-w-0">
							<AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
							<span className="text-xs font-medium">{loadError}</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void fetchReclamations()}
							className="border-rose-500/40 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
						>
							Повторить
						</DenteButton>
					</div>
				)}

				{/* Индикатор загрузки */}
				{isLoading && reclamations.length === 0 && (
					<div className="py-8 flex flex-col items-center justify-center gap-2 text-[var(--muted)]">
						<RefreshCw size={24} className="animate-spin text-[var(--teal-text)]" />
						<span className="text-xs">Загрузка истории рекламаций пациента...</span>
					</div>
				)}

				{/* Пустой стейт: претензий нет */}
				{!isLoading && !loadError && reclamations.length === 0 && (
					<div className="py-8 px-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-center flex flex-col items-center gap-2.5">
						<div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/20">
							<ShieldCheck size={24} />
						</div>
						<h4 className="text-sm font-bold text-[var(--ink)] m-0">
							Претензий и рекламаций по качеству не зафиксировано
						</h4>
						<p className="text-xs text-[var(--muted)] max-w-md m-0 leading-relaxed">
							Все выполненные клинические работы находятся на штатной гарантии клиники. {patientName?.trim() ? `По карте пациента ${patientName.trim()} претензий по качеству лечения не зафиксировано.` : "Претензий по качеству лечения не зафиксировано."}
						</p>
					</div>
				)}

				{/* Список рекламаций */}
				{reclamations.length > 0 && (
					<div className="flex flex-col gap-2.5">
						{reclamations.map((rec) => {
							const isResolved = rec.status === "resolved";
							const formattedDate = formatReclamationDate(rec.createdAt, resolvedClinicTimezone);

							return (
								<div
									key={rec.id}
									className={`p-3.5 rounded-xl border transition-all ${
										isResolved
											? "bg-[var(--paper)] border-[var(--line)] opacity-90"
											: "bg-amber-500/5 dark:bg-amber-950/10 border-amber-500/30 shadow-2xs"
									}`}
								>
									<div className="flex items-start justify-between gap-2.5 flex-wrap sm:flex-nowrap">
										<div className="flex items-start gap-2.5 min-w-0 flex-1">
											{isResolved ? (
												<CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
											) : (
												<AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
											)}
											<div className="min-w-0 flex-1">
												<div className="flex items-center gap-2 flex-wrap">
													<span className="text-xs font-bold text-[var(--ink)]">
														{formattedDate}
													</span>
													{rec.toothNumber && (
														<span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[var(--teal-surface)] text-[var(--teal-text)] border border-[var(--teal-border)]">
															Зуб {rec.toothNumber}
														</span>
													)}
													{rec.defectType && (
														<span className="text-[10.5px] font-medium px-2 py-0.2 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)]">
															{rec.defectType}
														</span>
													)}
													<span
														className={`text-[10.5px] font-bold px-2 py-0.2 rounded-full border ${
															isResolved
																? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
																: "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/40"
														}`}
													>
														{isResolved ? "Урегулировано" : "На рассмотрении"}
													</span>
												</div>

												<p className="text-xs sm:text-sm text-[var(--ink)] mt-1.5 m-0 font-medium leading-relaxed">
													{rec.complicationDetails}
												</p>

												{rec.proposedAction && (
													<div className="mt-2 text-xs flex items-center gap-1.5 text-[var(--muted)] bg-[var(--paper-soft)] px-2.5 py-1.5 rounded-lg border border-[var(--line)]">
														<FileText size={13} className="shrink-0 text-[var(--teal-text)]" />
														<span>
															<strong>Решение:</strong> {rec.proposedAction}
														</span>
													</div>
												)}
											</div>
										</div>

										<div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto flex-wrap">
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												disabled={busyReclamationId === rec.id}
												onClick={() => void handleToggleReclamationStatus(rec)}
												data-testid={`btn-toggle-reclamation-status-${rec.id}`}
												className="h-7 px-2.5 text-[11px]"
												leftIcon={
													isResolved ? (
														<RotateCcw className="w-3 h-3 shrink-0" />
													) : (
														<CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-600" />
													)
												}
											>
												<span>{isResolved ? "На рассмотрение" : "Урегулировано"}</span>
											</DenteButton>

											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={handleOpenWarranty}
												className="h-7 px-2.5 text-[11px] hover:border-[var(--teal-border)]"
												title="Открыть акт гарантийной переделки 0 ₽"
												leftIcon={<Wrench className="w-3 h-3 shrink-0 text-[var(--teal-text)]" />}
											>
												<span>Акт (0 ₽)</span>
											</DenteButton>

											{confirmDeleteReclamationId === rec.id ? (
												<>
													<DenteButton
														type="button"
														variant="destructive"
														size="sm"
														disabled={busyReclamationId === rec.id}
														onClick={() => void handleDeleteReclamation(rec.id)}
														data-testid={`btn-confirm-delete-reclamation-${rec.id}`}
														className="h-7 px-2.5 text-[11px]"
													>
														Удалить обращение
													</DenteButton>
													<DenteButton
														type="button"
														variant="secondary"
														size="sm"
														onClick={() => setConfirmDeleteReclamationId(null)}
														className="h-7 px-2 text-[11px]"
													>
														Отмена
													</DenteButton>
												</>
											) : (
												<DenteButton
													type="button"
													variant="destructive-ghost"
													size="sm"
													disabled={busyReclamationId === rec.id}
													onClick={() => setConfirmDeleteReclamationId(rec.id)}
													data-testid={`btn-delete-reclamation-${rec.id}`}
													className="w-7 h-7 px-0"
													title="Удалить ошибочную запись обращения"
													aria-label="Удалить обращение"
													leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
												/>
											)}
										</div>
									</div>
									<ReclamationMedLegalActions
										reclamationId={rec.id}
										patientName={patientName?.trim() || undefined}
										receivedAt={rec.receivedAt}
										zozppDeadlineAt={rec.zozppDeadlineAt}
										vkkScheduledAt={rec.vkkScheduledAt}
										formalResponseSentAt={rec.formalResponseSentAt}
										formalResponseDecision={rec.formalResponseDecision}
										createdAt={rec.createdAt}
										onMutated={fetchReclamations}
									/>
								</div>
							);
						})}
					</div>
				)}
				{/* Задачи и поручения по карте пациента */}
				<PatientCardTicketsSection patientId={patientId} />
			</div>
		);
	},
);

PatientReclamationsHistoryTab.displayName = "PatientReclamationsHistoryTab";
