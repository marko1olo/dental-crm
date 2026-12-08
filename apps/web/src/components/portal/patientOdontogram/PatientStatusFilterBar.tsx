/**
 * DENTE CRM — Patient Status Filter Bar
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React, { memo } from "react";
import { DenteButton } from "../../ui/DenteButton";
import type { DentalHealthIndexResult, PatientToothStatus } from "../patientCabinet/patientDentalFormulaEngine.js";

export interface PatientStatusFilterBarProps {
	readonly statusFilter: "all" | PatientToothStatus;
	readonly onStatusFilterChange: (status: "all" | PatientToothStatus) => void;
	readonly healthIndex: DentalHealthIndexResult;
}

const dotStyle = (color: string): React.CSSProperties => ({
	width: "8px",
	height: "8px",
	borderRadius: "50%",
	backgroundColor: color,
	flexShrink: 0,
});

export const PatientStatusFilterBar: React.FC<PatientStatusFilterBarProps> = memo(({
	statusFilter,
	onStatusFilterChange,
	healthIndex,
}) => (
	<div className="flex flex-wrap gap-1.5 justify-center p-2 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]">
		<DenteButton
			variant="secondary"
			size="sm"
			onClick={() => onStatusFilterChange("all")}
			data-testid="filter-teeth-all"
			className={statusFilter === "all" ? "!border-[var(--primary)] !bg-[var(--primary-soft)] text-[var(--pc-accent-text,var(--primary))] font-semibold" : ""}
		>
			Все зубы ({healthIndex.totalTeeth})
		</DenteButton>
		<DenteButton
			variant="secondary"
			size="sm"
			onClick={() => onStatusFilterChange("healthy")}
			data-testid="filter-teeth-healthy"
			className={statusFilter === "healthy" ? "border-[var(--success)] text-[var(--success)]" : ""}
		>
			<span style={dotStyle("var(--success)")} />
			<span>Здоровы / Вылечены ({healthIndex.healthyCount})</span>
		</DenteButton>
		<DenteButton
			variant="secondary"
			size="sm"
			onClick={() => onStatusFilterChange("in_treatment")}
			data-testid="filter-teeth-in_treatment"
			className={statusFilter === "in_treatment" ? "border-[var(--warning)] text-[var(--warning)]" : ""}
		>
			<span style={dotStyle("var(--warning)")} />
			<span>В процессе ({healthIndex.inTreatmentCount})</span>
		</DenteButton>
		<DenteButton
			variant="secondary"
			size="sm"
			onClick={() => onStatusFilterChange("needs_treatment")}
			data-testid="filter-teeth-needs_treatment"
			className={statusFilter === "needs_treatment" ? "border-[var(--danger)] text-[var(--danger)]" : ""}
		>
			<span style={dotStyle("var(--danger)")} />
			<span>Требуют внимания ({healthIndex.needsTreatmentCount})</span>
		</DenteButton>
		<DenteButton
			variant="secondary"
			size="sm"
			onClick={() => onStatusFilterChange("missing_or_implant")}
			data-testid="filter-teeth-missing_or_implant"
			className={statusFilter === "missing_or_implant" ? "border-[var(--primary)] text-[var(--primary)]" : ""}
		>
			<span style={dotStyle("var(--ink-muted)")} />
			<span>Имплантат / Замещен ({healthIndex.missingOrImplantCount})</span>
		</DenteButton>
	</div>
));

PatientStatusFilterBar.displayName = "PatientStatusFilterBar";
