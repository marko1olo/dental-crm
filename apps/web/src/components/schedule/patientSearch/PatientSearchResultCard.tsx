import React from "react";
import { CalendarPlus, CreditCard, FileText, MessageSquare, Phone, Sparkles, User } from "lucide-react";
import type { QuickPatientSearchResult } from "../patientSearchEngine";
import { RenderHighlightedParts } from "./PatientSearchHighlightedParts";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";

interface Props {
	item: QuickPatientSearchResult;
	isSelected: boolean;
	onSelect: () => void;
	onHover: () => void;
	onOpenCard?: ((id: string) => void) | undefined;
	notify: (msg: string, type: "info" | "warning" | "error" | "success") => void;
}

export function triggerPatientQuickWhatsApp(
	patient: { readonly phone?: string | null | undefined },
	notify: (msg: string, type: "info" | "warning" | "error" | "success") => void,
): void {
	if (patient.phone) {
		openWhatsAppChat(patient.phone, "Здравствуйте! Напоминаем о записи в стоматологию.");
	} else {
		notify("У пациента не указан номер телефона. Заполните телефон в карточке пациента.", "warning");
	}
}

function readOptionalBalance(patient: object): number {
	const balanceRub = Reflect.get(patient, "balanceRub");
	if (typeof balanceRub === "number") return balanceRub;
	const balance = Reflect.get(patient, "balance");
	return typeof balance === "number" ? balance : 0;
}

function readOptionalCardNumber(patient: object): string | undefined {
	const cardNumber = Reflect.get(patient, "cardNumber");
	return typeof cardNumber === "string" && cardNumber ? cardNumber : undefined;
}

export const PatientSearchResultCard: React.FC<Props> = ({
	item, isSelected, onSelect, onHover, onOpenCard, notify,
}) => {
	const { patient } = item;
	const balance = readOptionalBalance(patient);
	const cardNum = readOptionalCardNumber(patient);

	const wrapBadgeOnSelected = (badge: React.ReactElement) =>
		isSelected ? (
			<span className="inline-flex rounded-lg bg-[var(--paper)] shrink-0">{badge}</span>
		) : (
			badge
		);

	return (
		<div
			onClick={onSelect}
			onMouseEnter={onHover}
			className={`patient-search-item p-3 rounded-xl transition-all cursor-pointer flex flex-wrap items-center justify-between gap-3 ${
				isSelected ? "bg-[var(--teal-soft)] border border-[var(--teal)]/30 shadow-xs" : "hover:bg-[var(--paper-soft)]"
			}`}
			style={{ contentVisibility: "auto", containIntrinsicSize: "1px 48px" }}
			data-testid={`patient-search-result-${patient.id}`}
		>
			<div className="space-y-1 min-w-0 flex-1">
				<div className="flex items-center gap-2 flex-wrap">
					<span className="text-sm font-bold text-[var(--ink)] flex items-center gap-1.5 truncate">
						<User className="w-4 h-4 text-[var(--teal-text)] shrink-0" />
						<RenderHighlightedParts parts={item.fullNameHighlights} />
					</span>
					{item.isFuzzy && wrapBadgeOnSelected(
						<span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] shrink-0 inline-flex items-center gap-1" title="Возможно опечатка в запросе" data-testid="fuzzy-match-badge">
							<Sparkles className="w-3 h-3 text-current shrink-0" />
							<span>Возможно, вы имели в виду: {item.suggestedName || patient.fullName}</span>
						</span>,
					)}
					{balance < 0 ? wrapBadgeOnSelected(
						<span className="dente-money px-2 py-0.5 rounded-lg text-xs font-bold font-sans tabular-nums bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] shrink-0" title="Задолженность">
							Долг: {Math.abs(balance).toLocaleString("ru-RU")} ₽
						</span>,
					) : balance > 0 ? wrapBadgeOnSelected(
						<span className="dente-money px-2 py-0.5 rounded-lg text-xs font-bold font-sans tabular-nums bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)] shrink-0" title="Аванс">
							Аванс: {balance.toLocaleString("ru-RU")} ₽
						</span>,
					) : null}
				</div>
				<div className="flex items-center gap-3 text-xs text-[var(--muted)] flex-wrap">
					{patient.phone ? (
						<span className="font-mono flex items-center gap-1">
							<Phone className="w-3 h-3 text-slate-400 shrink-0" />
							<RenderHighlightedParts parts={item.phoneHighlights} />
						</span>
					) : <span className="text-slate-400">Нет телефона</span>}
					{patient.birthDate && <span>{new Date(patient.birthDate).toLocaleDateString("ru-RU")}</span>}
					{(cardNum || item.cardHighlights) && (
						<span className="flex items-center gap-1 font-mono">
							<CreditCard className="w-3 h-3 text-slate-400" />
							{item.cardHighlights ? <RenderHighlightedParts parts={item.cardHighlights} /> : `№${cardNum}`}
						</span>
					)}
				</div>
			</div>
			<div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid={`quick-wa-patient-${patient.id}`}
					onClick={() => triggerPatientQuickWhatsApp(patient, notify)}
					leftIcon={<MessageSquare className="w-4 h-4 text-current shrink-0" />}
					className={`min-h-[44px] min-w-[44px] px-2.5 rounded-xl ${
						patient.phone
							? "border-[var(--ok-border)] bg-[var(--ok-bg)] hover:brightness-95 text-[var(--ok-fg)]"
							: "border-[var(--warn-border)] bg-[var(--warn-bg)] hover:brightness-95 text-[var(--warn-fg)]"
					}`}
					title={patient.phone ? "WhatsApp напоминание" : "Номер телефона не указан (нажмите для подсказки)"}
					aria-label="WhatsApp напоминание"
				/>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid={`quick-open-card-${patient.id}`}
					onClick={() => onOpenCard?.(patient.id)}
					leftIcon={<FileText className="w-4 h-4" />}
					className="min-w-[44px] rounded-xl text-xs font-semibold"
					title="Открыть карту"
					aria-label="Открыть карту"
				>
					<span className="hidden sm:inline">Открыть карту</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					data-testid={`quick-book-patient-${patient.id}`}
					onClick={onSelect}
					leftIcon={<CalendarPlus className="w-4 h-4 shrink-0" />}
					className="min-w-[44px] rounded-xl text-xs font-bold"
					title="Записать на приём"
					aria-label="Записать на приём"
				>
					Записать на приём
				</DenteButton>
			</div>
		</div>
	);
};
