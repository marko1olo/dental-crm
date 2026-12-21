/**
 * DENTE Dental CRM — Lead Card Header Component
 * Mandate 8b (<= 120 lines)
 */

import { Edit2 } from "lucide-react";
import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";

interface LeadCardHeaderProps {
	lead: Lead;
	onEdit: (lead: Lead) => void;
}

export const LeadCardHeader: React.FC<LeadCardHeaderProps> = ({
	lead,
	onEdit,
}) => {
	return (
		<div
			style={{
				display: "flex",
				justifyContent: "space-between",
				alignItems: "flex-start",
				marginBottom: "4px",
				gap: 6,
			}}
		>
			<strong
				style={{
					fontSize: 15,
					color: "var(--ink)",
					display: "flex",
					alignItems: "center",
					gap: 6,
					minWidth: 0,
					wordBreak: "break-word",
					overflowWrap: "anywhere",
					flex: 1,
				}}
			>
				{lead.name}
			</strong>
			<div
				style={{ display: "flex", alignItems: "center", gap: 3, flexShrink: 0 }}
			>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						onEdit(lead);
					}}
					className="!w-7 !h-7 !min-h-0 !min-w-0 !px-0 text-[var(--muted)]"
					title="Редактировать обращение"
					aria-label="Редактировать обращение"
					leftIcon={<Edit2 className="w-3.5 h-3.5 shrink-0 text-current opacity-75" />}
				/>
			</div>
		</div>
	);
};
