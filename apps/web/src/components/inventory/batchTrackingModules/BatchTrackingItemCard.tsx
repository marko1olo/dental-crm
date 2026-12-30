import { ArrowDownToLine, ArrowUpFromLine, Clock, Trash2 } from "lucide-react";
import type React from "react";
import { DenteBadge, DenteButton } from "../../ui/index.js";
import { formatClinicDateRu } from "../clinicDateHelpers.js";
import type { InventoryItem } from "../useInventoryLogic.js";
import type { EnrichedBatch } from "./batchTrackingTypes.js";

export interface BatchTrackingItemCardProps {
	readonly batch: EnrichedBatch;
	readonly clinicTimezone?: string | null | undefined;
	readonly onDeductBatch?: ((item: InventoryItem, qty: number, lotNumber: string) => void | Promise<void>) | undefined;
	readonly onReceiveBatch?: ((item: InventoryItem, qty: number, lotNumber: string, expirationDate: string) => void | Promise<void>) | undefined;
	readonly onWriteOffExpired?: ((item: InventoryItem, lotNumber: string) => void) | undefined;
}

export const BatchTrackingItemCard: React.FC<BatchTrackingItemCardProps> = ({
	batch, clinicTimezone, onDeductBatch, onReceiveBatch, onWriteOffExpired,
}) => {
	const isExpired = batch.fefoStatus === "red";
	const isWarning = batch.fefoStatus === "yellow";
	const hasExpiration = Boolean(batch.expirationDate && batch.expirationDate !== "Не указан");
	const formattedExpiration = hasExpiration ? formatClinicDateRu(batch.expirationDate, clinicTimezone) : "";
	const hasFormattedExpiration = hasExpiration && formattedExpiration !== "—";
	const isUnknownExpiry = batch.fefoStatus === "unknown" || !hasFormattedExpiration;
	const isOverdraft = batch.quantity < 0;
	const displayLot = batch.lotNumber.trim();

	return (
		<div
			className={`p-3 rounded-xl border flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 transition-colors ${
				isExpired
					? "bg-[var(--bad-bg)] border-[var(--bad-fg)]/30"
					: isWarning
						? "bg-[var(--warn-bg)]/50 border-[var(--warn-fg)]/30"
						: "bg-[var(--paper)] border-[var(--line)] hover:border-[var(--teal-border)]"
			}`}
			data-testid={`batch-card-${batch.item.id}`}
		>
			<div className="flex-1 min-w-0">
				<div className="flex items-center gap-2 flex-wrap mb-1">
					<span className="font-bold text-xs text-[var(--ink)] truncate">{batch.item.name}</span>
					<span className="text-xs font-mono px-2 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]">
						{displayLot ? `Серия: ${displayLot}` : "Серия не указана"}
					</span>
					{batch.item.sku && <span className="text-xs text-[var(--ink-muted)]">{batch.item.sku}</span>}
				</div>
				<div className="flex items-center gap-3 text-xs text-[var(--ink-muted)] flex-wrap">
					<span className="flex items-center gap-1 font-medium">
						<Clock
							size={13}
							strokeWidth={1.75}
							className={
								isExpired
									? "text-[var(--bad-fg)]"
									: isWarning
										? "text-[var(--warn-fg)]"
										: isUnknownExpiry
											? "text-[var(--ink-muted)]"
											: "text-[var(--primary-text)]"
							}
						/>
						{hasFormattedExpiration ? <>Годен до <strong>{formattedExpiration}</strong></> : "Срок не указан"}
					</span>
					<DenteBadge tone={isExpired ? "danger" : isWarning ? "warning" : isUnknownExpiry ? "neutral" : "success"}>
						{batch.fefoBadge}
					</DenteBadge>
					{isOverdraft ? (
						<DenteBadge tone="warning">Расход сверх остатка</DenteBadge>
					) : null}
					<span className="font-semibold text-[var(--ink)]">
						Остаток:{" "}
						<span className={isOverdraft ? "text-[var(--warn-fg)]" : ""}>
							{batch.quantity} {batch.item.unit || "шт."}
						</span>
					</span>
				</div>
			</div>
			<div className="flex items-center gap-2 shrink-0">
				{isExpired ? (
					<DenteButton
						variant="destructive"
						size="sm"
						leftIcon={<Trash2 strokeWidth={1.75} />}
						onClick={() => onWriteOffExpired?.(batch.item, batch.lotNumber)}
						data-testid={`btn-writeoff-expired-${batch.item.id}`}
						title="Списать просроченную серию по акту утилизации"
					>
						Акт утилизации
					</DenteButton>
				) : (
					<>
						<DenteButton
							variant="secondary"
							size="sm"
							leftIcon={<ArrowDownToLine strokeWidth={1.75} />}
							onClick={() => onDeductBatch?.(batch.item, 1, batch.lotNumber)}
							data-testid={`btn-deduct-batch-${batch.item.id}`}
							title="Списать 1 ед. из этой серии по регламенту FEFO"
						>
							Списать по FEFO
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							leftIcon={<ArrowUpFromLine strokeWidth={1.75} />}
							onClick={() => onReceiveBatch?.(batch.item, 10, batch.lotNumber, hasExpiration ? batch.expirationDate : "")}
							data-testid={`btn-receive-batch-${batch.item.id}`}
							title="Оприходовать партию (+10 ед.)"
						>
							+10
						</DenteButton>
					</>
				)}
			</div>
		</div>
	);
};
