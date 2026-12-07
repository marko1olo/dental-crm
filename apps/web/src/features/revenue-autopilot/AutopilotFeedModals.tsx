import React, { useEffect, useState } from "react";
import { Send, ShieldAlert } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteMoney,
	DenteSegmented,
	DenteTextarea,
	ResponsiveModalSurface,
} from "../../components/ui";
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

	useEffect(() => {
		if (!item) {
			setNote("");
			setAcknowledgeOnly(false);
			return;
		}
		setNote(item.resolutionNote ?? "");
		setAcknowledgeOnly(false);
	}, [item]);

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
			onClose={onClose}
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

					<label className="flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer select-none">
						<input
							type="checkbox"
							checked={acknowledgeOnly}
							onChange={(e) => setAcknowledgeOnly(e.target.checked)}
							className="w-4 h-4 accent-[var(--primary)]"
						/>
						<span>Пока только отметить принятие в работу (оставить тикет открытым)</span>
					</label>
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

	useEffect(() => {
		if (!item) {
			setMessageText("");
			setChannel("auto");
			return;
		}
		setMessageText(
			item.rescueDraftText?.trim() ||
				"Здравствуйте! Вы звонили в нашу клинику. Подсказать ближайшие свободные окна для записи к врачу?",
		);
		setChannel("auto");
	}, [item]);

	return (
		<ResponsiveModalSurface
			open={Boolean(item)}
			onClose={onClose}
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
