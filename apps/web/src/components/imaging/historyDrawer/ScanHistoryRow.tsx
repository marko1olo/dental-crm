/**
 * ScanHistoryRow.tsx — Строка отдельного снимка в истории пациента (Мандат 8b <= 120 строк).
 */

import React from "react";
import { Loader2, ScanLine, Trash2, ZoomIn } from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { countLabel } from "../../../lib/russianPlural";
import { DenteButton } from "../../ui/DenteButton";
import type { XrayHistoryItem } from "./types";

interface Props {
	scan: XrayHistoryItem;
	onLoadHistoryScan: (scan: XrayHistoryItem) => void;
	onDeleteScan: (scan: XrayHistoryItem) => void;
	deletingScanId: string | null;
	clinicTimezone?: string | null | undefined;
}

export const ScanHistoryRow: React.FC<Props> = ({
	scan,
	onLoadHistoryScan,
	onDeleteScan,
	deletingScanId,
	clinicTimezone,
}) => {
	const isDeleting = deletingScanId === scan.id;
	const resolvedTz = useEffectiveClinicTimezone(clinicTimezone);
	const parsedCapturedAt = scan.capturedAt ? new Date(scan.capturedAt) : null;
	const capturedDateLabel =
		parsedCapturedAt && !Number.isNaN(parsedCapturedAt.getTime())
			? formatInClinicTz(parsedCapturedAt, resolvedTz, "DD.MM.YYYY")
			: "—";
	const teethCount = scan?.aiToothStates ? Object.keys(scan.aiToothStates).length : 0;
	const trimmedFilename = scan.originalFilename?.trim() || "";
	const trimmedSummary = scan.aiSummary?.trim() || "";

	return (
		<div data-testid={`xray-scan-history-row-${scan.id}`} style={{ display: "flex", alignItems: "stretch", gap: "6px" }}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onLoadHistoryScan(scan)}
				data-testid={`xray-scan-open-${scan.id}`}
				className="flex-1 h-auto !justify-start px-3 py-2.5 min-w-0 text-left font-normal"
			>
				<div
					style={{
						width: "36px", height: "36px", borderRadius: "6px", background: "var(--paper)",
						display: "flex", alignItems: "center", justifyContent: "center",
						border: "1px solid var(--line)", flexShrink: 0,
					}}
				>
					<ScanLine size={16} style={{ color: "var(--teal-text)" }} />
				</div>
				<div style={{ flex: 1, minWidth: 0 }}>
					<div className="truncate min-w-0" style={{ fontWeight: 600, fontSize: "0.85rem", color: "var(--ink)" }} title={trimmedFilename || "Снимок"}>
						{trimmedFilename || "Снимок"}
					</div>
					<div className="flex items-center min-w-0" style={{ fontSize: "0.78rem", color: "var(--muted)", marginTop: "2px" }}>
						<span className="shrink-0">{capturedDateLabel} · {countLabel(teethCount, "зуб", "зуба", "зубов")}</span>
						{trimmedSummary && <span className="truncate min-w-0" title={trimmedSummary}> · {trimmedSummary}</span>}
					</div>
				</div>
				<ZoomIn size={14} style={{ color: "var(--muted)", flexShrink: 0 }} />
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				data-testid={`xray-scan-delete-${scan.id}`}
				aria-label={trimmedFilename ? `Удалить снимок ${trimmedFilename}` : "Удалить снимок"}
				title="Удалить из архива"
				disabled={isDeleting}
				onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDeleteScan(scan); }}
				className="shrink-0"
				leftIcon={isDeleting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" className="text-[var(--danger)]" />}
			/>
		</div>
	);
};
