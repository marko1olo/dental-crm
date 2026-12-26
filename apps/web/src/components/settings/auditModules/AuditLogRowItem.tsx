import React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
	formatAuditAmountDisplay,
	formatAuditPercent,
	formatAuditReasonForUi,
} from "./auditDisplayFormatters";
import { ACTION_LABELS, humanizeAuditRole, type StaffAuditRow } from "./AuditLogFilterBar";
import { AuditLogRowDiffDetail } from "./AuditLogRowDiffDetail";
import { DenteButton } from "../../ui";

export interface AuditLogRowItemProps {
	row: StaffAuditRow;
	isExpanded: boolean;
	onToggleExpand: (rowId: string) => void;
	formatDateTimeRu: (iso: string) => string;
}

export const AuditLogRowItem: React.FC<AuditLogRowItemProps> = ({
	row,
	isExpanded,
	onToggleExpand,
	formatDateTimeRu,
}) => {
	const actionMeta = ACTION_LABELS[row.actionType] ?? {
		label: row.actionType,
		badgeClass: "text-[var(--ink)] bg-[var(--paper-soft)]",
		bgClass: "bg-[var(--paper-soft)]",
		textClass: "text-[var(--ink)]",
	};

	const formattedAmount = formatAuditAmountDisplay(row.amountKopecks, row.actionType);
	const cleanReason = formatAuditReasonForUi(row.reason);

	return (
		<article className="px-3 py-2.5 flex flex-col gap-1.5 border-b border-[var(--line)] min-w-0">
			<div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${actionMeta.bgClass}`}>
						<span className={actionMeta.textClass}>{actionMeta.label}</span>
					</span>
					<span className="text-xs font-semibold text-[var(--ink)]">
						{row.actorName}
					</span>
					<span className="text-[11px] text-[var(--ink-muted)]">
						{humanizeAuditRole(row.actorRole)}
					</span>
					{row.ipAddress && (
						<span className="text-[11px] text-[var(--ink-muted)] font-mono">
							IP: {row.ipAddress}
						</span>
					)}
					{formattedAmount && (
						<span className="dente-money text-xs font-semibold">
							<span
								className={
									formattedAmount.isNegativeTone
										? "text-[var(--bad-fg)]"
										: "text-[var(--primary-text)]"
								}
							>
								{formattedAmount.text}
							</span>
						</span>
					)}
					{row.discountPercent != null && (
						<span className="text-[11px] font-semibold">
							<span className="text-[var(--primary-text)]">
								Скидка {formatAuditPercent(row.discountPercent)}
							</span>
						</span>
					)}
				</div>

				<div className="flex items-center gap-2 shrink-0">
					<span className="text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
						{formatDateTimeRu(row.timestamp)}
					</span>
					{(row.oldState || row.newState || cleanReason) && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onToggleExpand(row.id)}
							className="w-8 h-8 max-md:w-11 max-md:h-11 shrink-0 text-[var(--ink-muted)]"
							aria-label={isExpanded ? "Свернуть детали" : "Развернуть детали"}
							aria-expanded={isExpanded}
							leftIcon={
								isExpanded ? (
									<ChevronDown className="w-4 h-4 shrink-0" />
								) : (
									<ChevronRight className="w-4 h-4 shrink-0" />
								)
							}
						/>
					)}
				</div>
			</div>

			{cleanReason && (
				<div className="text-xs text-[var(--ink)]">{cleanReason}</div>
			)}

			{isExpanded && <AuditLogRowDiffDetail row={row} />}
		</article>
	);
};
