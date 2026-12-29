import React from "react";
import {
	type DocumentKind,
	type GeneratedDocument,
	MAX_SAFE_RUB_ABS,
	formatDateRu,
	formatKopecksHumanRu,
	rublesToKopecks,
} from "@dental/shared";
import { ChevronRight } from "lucide-react";
import { readOptionalStringProp } from "../../../utils/typeGuards";
import { MobileDocumentItemIcon } from "./MobileDocumentItemIcon";
import { MobileDocumentItemStatus } from "./MobileDocumentItemStatus";

interface MobileDocumentItemCardProps {
	doc: GeneratedDocument;
	documentLabels?: Record<DocumentKind, string> | undefined;
	money?: ((val: number | null | undefined) => string) | undefined;
	formatShortDate?: ((date: string | null | undefined) => string) | undefined;
	clinicTimezone?: string | null | undefined;
	onOpenPreview: (doc: GeneratedDocument) => void;
}

export function MobileDocumentItemCard({
	doc,
	documentLabels,
	money,
	formatShortDate,
	clinicTimezone,
	onOpenPreview,
}: MobileDocumentItemCardProps) {
	const docLabel = documentLabels?.[doc.kind] ?? doc.title ?? "Документ";

	const formatRub = (val: number | null | undefined) => {
		if (typeof money === "function") return money(val);
		if (val == null || !Number.isFinite(val) || Math.abs(val) > MAX_SAFE_RUB_ABS) {
			return "0 ₽";
		}
		return formatKopecksHumanRu(rublesToKopecks(val));
	};

	const formatDate = (val: string | null | undefined) => {
		if (typeof formatShortDate === "function") return formatShortDate(val);
		if (!val) return "—";
		return formatDateRu(val, clinicTimezone);
	};

	return (
		<div
			onClick={() => onOpenPreview(doc)}
			role="button"
			tabIndex={0}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onOpenPreview(doc);
				}
			}}
			className="flex items-center justify-between px-4 py-3 min-h-[60px] active:bg-[var(--paper-soft)] cursor-pointer transition-colors"
			data-testid={`mobile-doc-item-${doc.id}`}
			aria-label={`Открыть документ: ${docLabel}`}
		>
			<div className="flex items-start gap-2.5 min-w-0 flex-1 pr-1.5">
				<div className="mt-0.5 shrink-0">
					<MobileDocumentItemIcon kind={doc.kind} />
				</div>
				<div className="min-w-0 flex-1">
					<div className="text-[13px] font-semibold text-[var(--ink)] leading-snug break-normal tracking-tight">
						{docLabel}
					</div>
					<div className="text-[12px] text-[var(--muted)] flex items-center gap-1.5 flex-wrap mt-0.5">
						<span>
							{formatDate(
								doc.issuedAt || readOptionalStringProp(doc, "createdAt"),
							)}
						</span>
						{doc.totalAmountRub != null && doc.totalAmountRub > 0 && (
							<>
								<span>·</span>
								<span className="font-bold text-[var(--ink)] font-mono">{formatRub(doc.totalAmountRub)}</span>
							</>
						)}
						{doc.taxYear && (
							<>
								<span>·</span>
								<span>ФНС {doc.taxYear}</span>
							</>
						)}
					</div>
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0 ml-1">
				<MobileDocumentItemStatus doc={doc} />
				<ChevronRight size={16} className="text-[var(--muted)] shrink-0" aria-hidden="true" />
			</div>
		</div>
	);
}
