import React, { useEffect, useState } from "react";
import { ArrowRightLeft, Send, ShieldAlert } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteMoney,
	DenteSegmented,
	DenteSelect,
	DenteTextarea,
	ResponsiveModalSurface,
	type DenteSelectOption,
} from "../../components/ui";
import { useAppStore } from "../../store/appStore";
import {
	formatCallOutcomeRu,
	formatChannelRu,
	formatDateTimeRu,
	formatPhoneRu,
	type CallIntelligenceItemDto,
	type NpsFeedbackItemDto,
} from "./revenueAutopilotContracts";

export interface NpsResolveModalProps {
	readonly item: NpsFeedbackItemDto | null;
	readonly isSubmitting: boolean;
	readonly onClose: () => void;
	readonly onSubmit: (params: {
		readonly npsId: string;
		readonly resolutionNote: string;
		readonly acknowledgeOnly: boolean;
	}) => void;
}

export const NpsResolveModal: React.FC<NpsResolveModalProps> = ({
	item,
	isSubmitting,
	onClose,
	onSubmit,
}) => {
	const [note, setNote] = useState("");
	const [acknowledgeOnly, setAcknowledgeOnly] = useState(false);

	const resetDraft = () => {
		setNote("");
		setAcknowledgeOnly(false);
	};

	const handleClose = () => {
		resetDraft();
		onClose();
	};

	useEffect(() => {
		if (!item) {
			resetDraft();
			return;
		}
		setNote(item.resolutionNote ?? "");
		setAcknowledgeOnly(false);
	}, [item?.id]);

	const handleConfirm = () => {
		if (!item) return;
		const cleanNote = note.trim() || "Связались с пациентом, вопрос урегулирован.";
		onSubmit({
			npsId: item.id,
			resolutionNote: cleanNote,
			acknowledgeOnly,
		});
	};

	return (
		<ResponsiveModalSurface
			open={Boolean(item)}
			onClose={handleClose}
			title={item ? `Разбор оценки ${item.rating}★` : "Разбор оценки"}
			subtitle="Оценка остаётся внутри клиники до решения вопроса с пациентом"
			size="md"
			cancelLabel="Отмена"
			primaryAction={{
				label: acknowledgeOnly ? "Взять в работу" : "Закрыть обращение",
				loading: isSubmitting,
				onClick: handleConfirm,
			}}
			testId="nps-resolve-modal"
		>
			{item ? (
				<div className="space-y-4">
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
						<div className="flex items-center justify-between gap-2">
							<DenteBadge tone="danger" icon={<ShieldAlert className="w-3 h-3" />}>
								Оценка {item.rating}★ · {formatChannelRu(item.channel)}
							</DenteBadge>
							<span className="text-xs text-[var(--ink-muted)]">
								{formatDateTimeRu(item.createdAt)}
							</span>
						</div>
						<p className="m-0 text-sm text-[var(--ink)]">
							{item.comment || "Пациент поставил низкую оценку без текстового комментария."}
						</p>
						{item.escalationSlaDueAt && !item.resolvedAt ? (
							<p className="m-0 text-xs text-[var(--warn-fg)]">
								Контрольный срок ответа: до {formatDateTimeRu(item.escalationSlaDueAt)}
							</p>
						) : null}
					</div>

					<label className="block space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Итог разговора или принятые меры
						</span>
						<DenteTextarea
							rows={3}
							value={note}
							onChange={(e) => setNote(e.target.value)}
							placeholder="Например: перезвонили, пригласили на бесплатную коррекцию..."
							data-testid="nps-resolution-note-input"
						/>
					</label>

					<DenteCheckbox
						checked={acknowledgeOnly}
						onCheckedChange={setAcknowledgeOnly}
						label="Пока только отметить принятие в работу (оставить тикет открытым)"
					/>
				</div>
			) : null}
		</ResponsiveModalSurface>
	);
};

export interface CallRescueModalProps {
	readonly item: CallIntelligenceItemDto | null;
	readonly isSubmitting: boolean;
	readonly onClose: () => void;
	readonly onSend: (params: {
		readonly analysisId: string;
		readonly channel: "auto" | "whatsapp" | "telegram" | "sms";
		readonly messageText: string;
	}) => void;
	readonly onDismiss: (analysisId: string) => void;
}

export const CallRescueModal: React.FC<CallRescueModalProps> = ({
	item,
	isSubmitting,
	onClose,
	onSend,
	onDismiss,
}) => {
	const [channel, setChannel] = useState<"auto" | "whatsapp" | "telegram" | "sms">("auto");
	const [messageText, setMessageText] = useState("");

	const resetDraft = () => {
		setMessageText("");
		setChannel("auto");
	};

	const handleClose = () => {
		resetDraft();
		onClose();
	};

	useEffect(() => {
		if (!item) {
			resetDraft();
			return;
		}
		setMessageText(
			item.rescueDraftText?.trim() ||
				"Здравствуйте! Вы звонили в нашу клинику. Подсказать ближайшие свободные окна для записи к врачу?",
		);
		setChannel("auto");
	}, [item?.id]);

	return (
		<ResponsiveModalSurface
			open={Boolean(item)}
			onClose={handleClose}
			title="Отправить свободные окна пациенту"
			subtitle="Сообщение уйдёт без медицинских диагнозов и лишних деталей"
			size="md"
			cancelLabel="Отмена"
			primaryAction={{
				label: "Отправить пациенту",
				loading: isSubmitting,
				onClick: () => {
					if (!item) return;
					onSend({
						analysisId: item.id,
						channel,
						messageText: messageText.trim(),
					});
				},
			}}
			testId="call-rescue-modal"
		>
			{item ? (
				<div className="space-y-4">
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1">
						<div className="flex items-center justify-between gap-2 flex-wrap">
							<span className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
								{formatPhoneRu(item.phoneE164)}
							</span>
							<DenteMoney
								kopecks={item.estimatedLostKopecks}
								size="sm"
								align="right"
							/>
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{formatCallOutcomeRu(item.outcome)}
							{item.requestedServiceLabel ? ` · ${item.requestedServiceLabel}` : ""}
						</div>
						{item.lossReasonSummary ? (
							<p className="m-0 text-xs text-[var(--ink)] pt-1">
								{item.lossReasonSummary}
							</p>
						) : null}
					</div>

					<div className="space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Канал отправки
						</span>
						<DenteSegmented<"auto" | "whatsapp" | "telegram" | "sms">
							size="sm"
							fullWidth
							ariaLabel="Канал отправки приглашения"
							value={channel}
							onChange={setChannel}
							options={[
								{ value: "auto", label: "Автовыбор" },
								{ value: "whatsapp", label: "WhatsApp" },
								{ value: "telegram", label: "Telegram" },
								{ value: "sms", label: "SMS" },
							]}
						/>
					</div>

					<label className="block space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Текст сообщения
						</span>
						<DenteTextarea
							rows={4}
							value={messageText}
							onChange={(e) => setMessageText(e.target.value)}
							data-testid="call-rescue-message-input"
						/>
					</label>

					<div className="flex justify-start">
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							disabled={isSubmitting}
							onClick={() => onDismiss(item.id)}
							leftIcon={<Send className="w-3.5 h-3.5" aria-hidden="true" />}
						>
							Закрыть без отправки
						</DenteButton>
					</div>
				</div>
			) : null}
		</ResponsiveModalSurface>
	);
};

export interface CreateHandoffModalProps {
	readonly open: boolean;
	readonly isSubmitting: boolean;
	readonly onClose: () => void;
	readonly onSubmit: (params: {
		readonly patientId: string;
		readonly fromDoctorId: string;
		readonly toDoctorId?: string | undefined;
		readonly targetSpecialty: string;
		readonly urgency: "urgent" | "routine" | "planned";
		readonly reason: string;
	}) => Promise<void>;
}

const HANDOFF_SPECIALTY_OPTIONS: DenteSelectOption[] = [
	{ value: "Хирургия", label: "Хирургия" },
	{ value: "Ортопедия", label: "Ортопедия" },
	{ value: "Ортодонтия", label: "Ортодонтия" },
	{ value: "Имплантология", label: "Имплантология" },
	{ value: "Эндодонтия", label: "Эндодонтия" },
	{ value: "Пародонтология", label: "Пародонтология" },
	{ value: "Гигиена", label: "Гигиена" },
];

const EMPTY_PATIENTS: readonly { readonly id: string; readonly fullName?: string | null | undefined; readonly phone?: string | null | undefined }[] = [];
const EMPTY_DOCTORS: readonly { readonly id: string; readonly fullName?: string | null | undefined }[] = [];

export const CreateHandoffModal: React.FC<CreateHandoffModalProps> = ({
	open,
	isSubmitting,
	onClose,
	onSubmit,
}) => {
	const patients = useAppStore((s) => s.dashboard?.patients) ?? EMPTY_PATIENTS;
	const rawStaff = useAppStore((s) => s.dashboard?.clinicSettings?.staff);
	const doctors = rawStaff
		? rawStaff.filter(
				(m) => m.role === "doctor" || m.role === "owner" || m.specialties.length > 0,
			)
		: EMPTY_DOCTORS;

	const [patientId, setPatientId] = useState("");
	const [fromDoctorId, setFromDoctorId] = useState("");
	const [toDoctorId, setToDoctorId] = useState("");
	const [targetSpecialty, setTargetSpecialty] = useState("Ортопедия");
	const [urgency, setUrgency] = useState<"urgent" | "routine" | "planned">("routine");
	const [reason, setReason] = useState("");
	const [validationError, setValidationError] = useState<string | null>(null);

	const resetDraft = () => {
		setPatientId("");
		setFromDoctorId("");
		setToDoctorId("");
		setTargetSpecialty("Ортопедия");
		setUrgency("routine");
		setReason("");
		setValidationError(null);
	};

	const handleClose = () => {
		resetDraft();
		onClose();
	};

	useEffect(() => {
		if (!open) {
			resetDraft();
		}
	}, [open]);

	const patientOptions: DenteSelectOption[] = patients.map((p) => ({
		value: p.id,
		label: p.fullName?.trim() || p.phone?.trim() || "—",
		...(p.phone ? { description: p.phone } : {}),
	}));

	const doctorOptions: DenteSelectOption[] = doctors.map((d) => ({
		value: d.id,
		label: d.fullName?.trim() || "—",
	}));

	const handleConfirm = async () => {
		setValidationError(null);
		const resolvedPatient = patientId || patients[0]?.id || "";
		const resolvedFromDoctor = fromDoctorId || doctors[0]?.id || "";
		if (!resolvedPatient) {
			setValidationError("Выберите пациента для передачи.");
			return;
		}
		if (!resolvedFromDoctor) {
			setValidationError("Укажите передающего врача.");
			return;
		}
		if (reason.trim().length < 3) {
			setValidationError("Опишите цель передачи — минимум 3 символа.");
			return;
		}
		try {
			await onSubmit({
				patientId: resolvedPatient,
				fromDoctorId: resolvedFromDoctor,
				...(toDoctorId ? { toDoctorId } : {}),
				targetSpecialty,
				urgency,
				reason: reason.trim(),
			});
			handleClose();
		} catch (err: unknown) {
			setValidationError(
				err instanceof Error ? err.message : "Не удалось сохранить передачу пациента.",
			);
		}
	};

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleClose}
			title="Передача пациента другому врачу"
			subtitle="Администратор увидит задачу и запишет пациента в нужный срок"
			size="md"
			cancelLabel="Отмена"
			primaryAction={{
				label: "Создать передачу",
				loading: isSubmitting,
				onClick: () => void handleConfirm(),
			}}
			testId="create-clinical-handoff-modal"
		>
			<div className="space-y-4">
				{validationError ? (
					<div className="p-2.5 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
						{validationError}
					</div>
				) : null}

				{patientOptions.length > 0 ? (
					<DenteSelect
						label="Пациент"
						options={patientOptions}
						value={patientId || patients[0]?.id || ""}
						onChange={setPatientId}
						placeholder="Выберите пациента"
						testId="handoff-patient-select"
					/>
				) : (
					<DenteInput
						label="Идентификатор пациента"
						value={patientId}
						onChange={(e) => setPatientId(e.target.value)}
						placeholder="Укажите идентификатор карты"
						data-testid="handoff-patient-input"
					/>
				)}

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					{doctorOptions.length > 0 ? (
						<DenteSelect
							label="От врача"
							options={doctorOptions}
							value={fromDoctorId || doctors[0]?.id || ""}
							onChange={setFromDoctorId}
							testId="handoff-from-doctor-select"
						/>
					) : (
						<DenteInput
							label="От врача"
							value={fromDoctorId}
							onChange={(e) => setFromDoctorId(e.target.value)}
							placeholder="Идентификатор врача"
						/>
					)}

					<DenteSelect
						label="Специализация"
						options={HANDOFF_SPECIALTY_OPTIONS}
						value={targetSpecialty}
						onChange={setTargetSpecialty}
						testId="handoff-specialty-select"
					/>
				</div>

				{doctorOptions.length > 1 ? (
					<DenteSelect
						label="Кому передать (необязательно)"
						options={[{ value: "", label: "Любому врачу по профилю" }, ...doctorOptions]}
						value={toDoctorId}
						onChange={setToDoctorId}
						testId="handoff-to-doctor-select"
					/>
				) : null}

				<div className="space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
						<ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
						Срочность записи
					</span>
					<DenteSegmented<"urgent" | "routine" | "planned">
						size="sm"
						fullWidth
						ariaLabel="Срочность передачи пациента"
						value={urgency}
						onChange={setUrgency}
						options={[
							{ value: "urgent", label: "Срочно" },
							{ value: "routine", label: "Обычно" },
							{ value: "planned", label: "Планово" },
						]}
					/>
				</div>

				<label className="block space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)]">
						Причина передачи и этап лечения
					</span>
					<DenteTextarea
						rows={3}
						value={reason}
						onChange={(e) => setReason(e.target.value)}
						placeholder="Например: санация завершена, пациент готов к установке коронки на 36 зуб"
						data-testid="handoff-reason-input"
					/>
				</label>
			</div>
		</ResponsiveModalSurface>
	);
};
