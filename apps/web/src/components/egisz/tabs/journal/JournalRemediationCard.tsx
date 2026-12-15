/**
 * JournalRemediationCard.tsx — Remediation guide for statutory validation errors
 */

import React from "react";
import { AlertCircle } from "lucide-react";
import type { RemdDocumentRecord, RemdDocumentStatus } from "../../egiszJournalData";

export interface JournalRemediationCardProps {
	readonly selectedRecord: RemdDocumentRecord | undefined;
	readonly journalFilter: RemdDocumentStatus | "all";
}

export const JournalRemediationCard: React.FC<JournalRemediationCardProps> = ({
	selectedRecord,
	journalFilter,
}) => {
	const shouldShow =
		selectedRecord?.validationError ||
		journalFilter === "error" ||
		selectedRecord?.status === "error" ||
		selectedRecord?.status === "rejected_by_egisz";

	if (!shouldShow) return null;

	return (
		<div className="p-4 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-fg)]/30 space-y-1.5">
			<div className="flex items-center gap-2 font-semibold text-[var(--bad-fg)] text-sm">
				<AlertCircle className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />
				<span>Ошибка валидации РЭМД: требуется проверка реквизитов</span>
			</div>
			<div className="text-xs text-[var(--ink)]">
				{selectedRecord?.validationError?.errorMessage || "СНИЛС врача не найден в Федеральном регистре медицинских работников (ФРМР)."}
			</div>
			<div className="text-xs font-semibold text-[var(--ink)] pt-0.5">
				Инструкция по устранению ошибки:
			</div>
			<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
				{selectedRecord?.validationError?.actionableHint || "Проверьте правильность ввода СНИЛС врача в справочнике сотрудников клиники. Врач должен быть зарегистрирован в подсистеме ФРМР ЕГИСЗ Минздрава РФ с подтвержденной специальностью."}
			</p>
		</div>
	);
};
