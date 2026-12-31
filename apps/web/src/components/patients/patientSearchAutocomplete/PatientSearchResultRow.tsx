import type { Patient } from "@dental/shared";
import { AlertOctagon, Calendar, CreditCard, Phone, Sparkles, User } from "lucide-react";
import React from "react";
import { parseStrictRublesInput } from "../../../utils/strictNumberParsing";
import type { PatientSearchResultItem } from "../patientSearchFuzzy";
import type { SomaticBadgeInfo } from "./types";
import { HighlightText } from "./HighlightText";

interface PatientSearchResultRowProps {
	readonly item: PatientSearchResultItem;
	readonly isSelected: boolean;
	readonly somaticBadge: SomaticBadgeInfo | null;
	readonly onSelect: (patient: Patient) => void;
	readonly onMouseEnter: () => void;
}

function getPatientCardNumber(patient: Patient): string | undefined {
	if ("cardNumber" in patient && typeof patient.cardNumber === "string") {
		return patient.cardNumber;
	}
	return undefined;
}

function getPatientBalance(patient: Patient): number {
	if (typeof patient.balanceRub === "number" && Number.isFinite(patient.balanceRub)) {
		return patient.balanceRub;
	}
	if ("balance" in patient) {
		const raw = patient.balance;
		if (typeof raw === "number" || typeof raw === "string") {
			return parseStrictRublesInput(raw) ?? 0;
		}
	}
	return 0;
}

export function PatientSearchResultRow({
	item, isSelected, somaticBadge, onSelect, onMouseEnter,
}: PatientSearchResultRowProps) {
	const p = item.patient;
	const balance = getPatientBalance(p);
	const cardNumber = getPatientCardNumber(p);
	const wrapBadgeOnSelected = (badge: React.ReactElement) =>
		isSelected ? (
			<span className="inline-flex rounded bg-[var(--paper)] shrink-0">{badge}</span>
		) : (
			badge
		);

	return (
		<div
			data-testid={`patient-search-autocomplete-item-${p.id}`}
			onClick={() => onSelect(p)}
			onMouseEnter={onMouseEnter}
			className={`p-2 max-md:min-h-[44px] rounded-lg flex items-center justify-between gap-2.5 cursor-pointer transition-colors ${
				isSelected ? "bg-[var(--teal-soft)] text-[var(--ink)]" : "hover:bg-[var(--paper-soft)]"
			}`}
		>
			<div className="flex items-center gap-2 min-w-0 flex-1">
				<div className="w-6 h-6 rounded-md bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center shrink-0">
					<User size={13} />
				</div>
				<div className="min-w-0 flex-1 flex flex-col gap-0.5">
					<div className="flex items-center gap-1.5 flex-wrap min-w-0">
						<span className="font-bold text-xs truncate">
							<HighlightText parts={item.fullNameHighlights} />
						</span>
						{item.isFuzzy && wrapBadgeOnSelected(
							<span
								className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] inline-flex items-center gap-0.5 shrink-0"
								title={`Нечёткое совпадение: ${item.suggestedName || p.fullName}`}
								data-testid="patient-search-fuzzy-badge"
							>
								<Sparkles size={9} className="text-current shrink-0" />
								<span>Опечатка?</span>
							</span>,
						)}
						{somaticBadge && wrapBadgeOnSelected(
							<span
								className={`px-1.5 py-0.2 rounded text-[10px] font-extrabold inline-flex items-center gap-0.5 shrink-0 ${
									somaticBadge.isCritical
										? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"
										: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"
								}`}
								title={`Клинический стоп-фактор: ${somaticBadge.label}`}
							>
								<AlertOctagon size={10} className="text-current shrink-0" />
								<span className="truncate max-w-[110px]">{somaticBadge.label}</span>
							</span>,
						)}
					</div>

					<div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
						{p.phone && (
							<span className="inline-flex items-center gap-1 font-mono font-medium">
								<Phone size={10} className="shrink-0 text-[var(--teal-text)]" />
								<span><HighlightText parts={item.phoneHighlights} /></span>
							</span>
						)}
						{p.birthDate && (
							<span className="inline-flex items-center gap-1 shrink-0">
								<Calendar size={10} className="shrink-0" />
								<span>{p.birthDate}</span>
							</span>
						)}
						{(cardNumber || item.cardHighlights) && (
							<span className="inline-flex items-center gap-1 shrink-0 font-mono text-[10px]">
								<CreditCard size={10} className="shrink-0 text-[var(--muted)]" />
								<span>
									{item.cardHighlights ? (
										<HighlightText parts={item.cardHighlights} />
									) : (
										`№${cardNumber}`
									)}
								</span>
							</span>
						)}
					</div>
				</div>
			</div>

			{balance !== 0 && wrapBadgeOnSelected(
				<span
					className={`dente-money px-1.5 py-0.5 rounded text-[10px] font-sans tabular-nums font-bold shrink-0 border ${
						balance > 0
							? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"
							: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"
					}`}
					title={balance > 0 ? "Аванс" : "Долг"}
				>
					{balance > 0 ? `Аванс +${balance.toLocaleString("ru-RU")} ₽` : `Долг ${Math.abs(balance).toLocaleString("ru-RU")} ₽`}
				</span>,
			)}
		</div>
	);
}
