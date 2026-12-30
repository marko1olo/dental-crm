import type {
	MessageTemplate,
	MessageTemplateChannel,
} from "@dental/shared";
import { FileText, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
	DenteTextarea,
} from "../../../../components/ui";
import {
	deleteMessageTemplate,
	fetchMessageTemplates,
	saveMessageTemplate,
} from "./integrationsApi";

const CHANNEL_OPTIONS: ReadonlyArray<{ readonly value: MessageTemplateChannel; readonly label: string }> = [
	{ value: "telegram", label: "Telegram" },
	{ value: "whatsapp", label: "WhatsApp" },
	{ value: "sms", label: "SMS" },
];

const SCENARIO_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
	{ value: "appointment_reminder_24h", label: "Напоминание за 24 часа" },
	{ value: "appointment_confirmation", label: "Подтверждение записи" },
	{ value: "post_op_checkup_043", label: "Послеоперационный контроль" },
	{ value: "ztl_ready_alert", label: "Уведомление о готовности работы" },
	{ value: "retention_recall_6m", label: "Приглашение на профосмотр" },
	{ value: "debt_notification", label: "Уведомление об оплате" },
	{ value: "general", label: "Общий шаблон" },
];

function parseChannel(val: string): MessageTemplateChannel {
	if (val === "telegram" || val === "whatsapp" || val === "sms" || val === "max" || val === "email") {
		return val;
	}
	return "telegram";
}

function parseIntent(val: string): string {
	const found = SCENARIO_OPTIONS.find((opt) => opt.value === val);
	return found ? found.value : "appointment_reminder_24h";
}

const TEMPLATE_PLACEHOLDER_LABELS_RU: Readonly<Record<string, string>> = {
	patient_name: "Пациент",
	patient_first_name: "Имя пациента",
	doctor_name: "Врач",
	doctor_role: "Специализация врача",
	appointment_time: "Время приёма",
	appointment_date: "Дата приёма",
	chair_number: "Кабинет",
	clinic_name: "Клиника",
	clinic_address: "Адрес клиники",
	clinic_phone: "Телефон клиники",
	sbp_payment_link: "Ссылка СБП",
	portal_link: "Личный кабинет",
	total_amount_rub: "Сумма",
};

export type TemplatePreviewToken =
	| { readonly kind: "text"; readonly value: string }
	| { readonly kind: "chip"; readonly key: string; readonly value: string };

const OPENING_PUNCT_BEFORE_CHIP_RE = /[«([{"“„]\s+$/;
const CLOSING_PUNCT_AFTER_CHIP_RE = /^\s+[»)\]}"”.,!?;:]/;
const OPENING_PUNCT_END_RE = /[«([{"“„]$/;
const CLOSING_PUNCT_START_RE = /^[»)\]}"”.,!?;:]/;

export function cleanTemplateTextAroundChips(
	text: string,
	hasPrevChip: boolean,
	hasNextChip: boolean,
): string {
	let cleaned = text;
	if (hasPrevChip && CLOSING_PUNCT_AFTER_CHIP_RE.test(cleaned)) {
		cleaned = cleaned.replace(/^\s+/, "");
	}
	if (hasNextChip && OPENING_PUNCT_BEFORE_CHIP_RE.test(cleaned)) {
		cleaned = cleaned.replace(/\s+$/, "");
	}
	return cleaned;
}

export function resolveTemplateChipMarginClasses(
	prev: TemplatePreviewToken | undefined,
	next: TemplatePreviewToken | undefined,
): string {
	const classes: string[] = [];
	if (prev?.kind === "text") {
		const cleanedPrev = cleanTemplateTextAroundChips(prev.value, false, true);
		if (/\s$/.test(cleanedPrev) && !OPENING_PUNCT_END_RE.test(cleanedPrev)) {
			classes.push("ms-1");
		}
	}
	if (next?.kind === "text") {
		const cleanedNext = cleanTemplateTextAroundChips(next.value, true, false);
		if (/^\s/.test(cleanedNext) && !CLOSING_PUNCT_START_RE.test(cleanedNext)) {
			classes.push("me-1");
		}
	}
	return classes.join(" ");
}

export function tokenizeTemplatePlaceholders(template: string): TemplatePreviewToken[] {
	const tokens: TemplatePreviewToken[] = [];
	const re = /\{([a-z0-9_]+)\}/gi;
	let lastIndex = 0;
	for (const match of template.matchAll(re)) {
		const idx = match.index ?? 0;
		if (idx > lastIndex) {
			tokens.push({ kind: "text", value: template.slice(lastIndex, idx) });
		}
		const key = (match[1] ?? "").toLowerCase();
		tokens.push({
			kind: "chip",
			key,
			value: TEMPLATE_PLACEHOLDER_LABELS_RU[key] ?? "Параметр",
		});
		lastIndex = idx + match[0].length;
	}
	if (lastIndex < template.length) {
		tokens.push({ kind: "text", value: template.slice(lastIndex) });
	}
	return tokens;
}

export function renderMessageTemplatePreview(template: string): string {
	return template
		.replace(/\{patient_name\}/g, "Елена Смирнова")
		.replace(/\{patient_first_name\}/g, "Елена")
		.replace(/\{doctor_name\}/g, "Орлова Д.В.")
		.replace(/\{doctor_role\}/g, "стоматолог-терапевт")
		.replace(/в\s+\{appointment_time\}/gi, "завтра в 15:00")
		.replace(/\{appointment_time\}/g, "завтра в 15:00")
		.replace(/\{appointment_date\}/g, "28 декабря")
		.replace(/\{chair_number\}/g, "Кабинет 2")
		.replace(/\{clinic_name\}/g, "Клиника")
		.replace(/\{clinic_address\}/g, "ул. Ленина, 10")
		.replace(/\{clinic_phone\}/g, "+7 (495) 000-00-00")
		.replace(/\{sbp_payment_link\}/g, "https://qr.nspk.ru/example")
		.replace(/\{portal_link\}/g, "https://clinic.example/portal")
		.replace(/\{total_amount_rub\}/g, "4 500 ₽")
		.replace(/\s{2,}/g, " ")
		.trim();
}

export const MessageTemplatesPanel: React.FC = () => {
	const [templates, setTemplates] = useState<readonly MessageTemplate[]>([]);
	const [loading, setLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [title, setTitle] = useState("Напоминание о визите");
	const [channel, setChannel] = useState<MessageTemplateChannel>("telegram");
	const [intent, setIntent] = useState<string>("appointment_reminder_24h");
	const [templateText, setTemplateText] = useState(
		"Здравствуйте, {patient_name}! Ждём вас на приёме у врача {doctor_name} в {appointment_time}.",
	);
	const [isSaving, setIsSaving] = useState(false);

	const loadTemplates = useCallback(async () => {
		setLoading(true);
		setErrorText(null);
		try {
			const list = await fetchMessageTemplates();
			setTemplates(list);
		} catch (err: unknown) {
			setErrorText(
				err instanceof Error ? err.message : "Не удалось загрузить шаблоны сообщений",
			);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadTemplates();
	}, [loadTemplates]);

	const handleSelectTemplate = (tpl: MessageTemplate) => {
		setEditingId(tpl.id);
		setTitle(tpl.title);
		setChannel(tpl.channel);
		setIntent(tpl.intent);
		setTemplateText(tpl.templateText);
	};

	const handleResetNew = () => {
		setEditingId(null);
		setTitle("Новый шаблон уведомления");
		setChannel("telegram");
		setIntent("appointment_reminder_24h");
		setTemplateText(
			"Здравствуйте, {patient_name}! Напоминаем о записи в клинику в {appointment_time}.",
		);
	};

	const handleSave = async () => {
		if (!title.trim() || !templateText.trim()) {
			showToast("Укажите название и текст шаблона", "warning");
			return;
		}
		setIsSaving(true);
		try {
			const saved = await saveMessageTemplate(
				{
					title: title.trim(),
					channel,
					intent,
					templateText: templateText.trim(),
					isActive: true,
				},
				editingId ?? undefined,
			);
			setEditingId(saved.id);
			showToast("Шаблон сообщения сохранён", "success");
			await loadTemplates();
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось сохранить шаблон",
				"error",
			);
		} finally {
			setIsSaving(false);
		}
	};

	const handleDelete = async (id: string) => {
		try {
			await deleteMessageTemplate(id);
			if (editingId === id) handleResetNew();
			showToast("Шаблон удалён", "info");
			await loadTemplates();
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось удалить шаблон",
				"error",
			);
		}
	};

	const renderedPreview = renderMessageTemplatePreview(templateText);
	const previewTokens = tokenizeTemplatePlaceholders(templateText);
	const hasTemplateChips = previewTokens.some((tok) => tok.kind === "chip");

	return (
		<div className="space-y-4" data-testid="message-templates-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<FileText className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<h4 className="text-base font-semibold text-[var(--ink)] m-0">
							Шаблоны сообщений пациентам
						</h4>
					</div>
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleResetNew}
							className="max-sm:min-h-[44px]"
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Новый шаблон</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadTemplates()}
							loading={loading}
							className="max-sm:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Обновить</span>
						</DenteButton>
					</div>
				</div>

				{errorText ? (
					<DenteStatusBanner
						tone="warning"
						message="Ошибка загрузки шаблонов"
						detail={errorText}
						actionLabel="Повторить"
						onAction={() => void loadTemplates()}
					/>
				) : null}

				<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
					<div className="space-y-2">
						{templates.length === 0 ? (
							<DenteEmptyState
								icon={<FileText className="w-8 h-8" />}
								title="Список шаблонов пуст"
								description="Создайте первый шаблон справа, чтобы использовать единые формулировки в рассылках."
							/>
						) : (
							templates.map((tpl) => {
								const isSelected = tpl.id === editingId;
								return (
									<div
										key={tpl.id}
										className={[
											"p-3 rounded-xl border flex items-start justify-between gap-2",
											isSelected
												? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
												: "border-[var(--line)] bg-[var(--paper-soft)]",
										].join(" ")}
									>
										<DenteButton
											type="button"
											variant="ghost"
											multiline={true}
											onClick={() => handleSelectTemplate(tpl)}
											className="h-auto w-full p-0 text-left flex-1 min-w-0 justify-start"
										>
											<span className="flex items-center gap-2">
												<span className="text-sm font-semibold text-[var(--ink)] truncate">
													{tpl.title}
												</span>
												<DenteBadge tone="neutral">{tpl.channel}</DenteBadge>
											</span>
											<span className="block text-xs font-normal text-[var(--ink-muted)] line-clamp-2 mt-1">
												{tpl.templateText}
											</span>
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											aria-label={`Удалить шаблон ${tpl.title}`}
											onClick={() => void handleDelete(tpl.id)}
											className="max-sm:min-h-[44px]"
											leftIcon={<Trash2 className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
										/>
									</div>
								);
							})
						)}
					</div>

					<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3">
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Название шаблона
							</span>
							<DenteInput
								value={title}
								onChange={(e) => setTitle(e.target.value)}
								className="max-sm:min-h-[44px]"
							/>
						</label>

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
							<label className="block space-y-1">
								<span className="text-xs font-medium text-[var(--ink-muted)]">Канал</span>
								<DenteSelect
									ariaLabel="Канал шаблона"
									value={channel}
									onChange={(val) => setChannel(parseChannel(val))}
									options={CHANNEL_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
								/>
							</label>
							<label className="block space-y-1">
								<span className="text-xs font-medium text-[var(--ink-muted)]">Сценарий</span>
								<DenteSelect
									ariaLabel="Сценарий шаблона"
									value={intent}
									onChange={(val) => setIntent(parseIntent(val))}
									options={SCENARIO_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
								/>
							</label>
						</div>

						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Текст сообщения
							</span>
							<DenteTextarea
								rows={3}
								value={templateText}
								onChange={(e) => setTemplateText(e.target.value)}
							/>
						</label>

						<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--ink)] space-y-1.5">
							<div className="font-semibold text-[var(--ink-muted)]">
								Предпросмотр для пациента:
							</div>
							<div>{renderedPreview}</div>
							{hasTemplateChips ? (
								<div className="pt-1.5 border-t border-[var(--line)] text-[var(--ink-muted)] leading-relaxed">
									{previewTokens.map((tok, idx, arr) => {
										const prev = idx > 0 ? arr[idx - 1] : undefined;
										const next = idx + 1 < arr.length ? arr[idx + 1] : undefined;
										if (tok.kind === "chip") {
											const marginClass = resolveTemplateChipMarginClasses(prev, next);
											return (
												<span
													key={`${tok.key}-${idx}`}
													className={`inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-medium ${marginClass}`.trim()}
												>
													{tok.value}
												</span>
											);
										}
										return (
											<React.Fragment key={`txt-${idx}`}>
												{cleanTemplateTextAroundChips(
													tok.value,
													prev?.kind === "chip",
													next?.kind === "chip",
												)}
											</React.Fragment>
										);
									})}
								</div>
							) : null}
						</div>

						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => void handleSave()}
							loading={isSaving}
							className="max-sm:min-h-[44px]"
							leftIcon={<Save className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>{editingId ? "Обновить шаблон" : "Сохранить шаблон"}</span>
						</DenteButton>
					</div>
				</div>
			</DenteCard>
		</div>
	);
};
