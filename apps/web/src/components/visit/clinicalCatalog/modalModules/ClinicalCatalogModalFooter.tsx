import { ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";
import { formatClinicalProtocolsLabel } from "../clinicalProtocolsCatalog";

export interface ClinicalCatalogModalFooterProps {
	onClose: () => void;
	embedded?: boolean | undefined;
	totalProtocolsCount?: number | undefined;
}

export function ClinicalCatalogModalFooter({
	onClose,
	embedded = false,
	totalProtocolsCount = 0,
}: ClinicalCatalogModalFooterProps) {
	const standardsLabel =
		totalProtocolsCount > 0
			? `Федеральные клинические стандарты · ${formatClinicalProtocolsLabel(totalProtocolsCount)} лечения`
			: "Федеральные клинические стандарты лечения";
	return (
		<div className="px-4 py-2.5 border-t border-[var(--glass-border)] bg-[var(--paper-soft)] flex items-center justify-between text-xs text-[var(--ink-muted)] shrink-0">
			<div className="flex items-center gap-2">
				<ShieldCheck size={14} className="text-[var(--success)] shrink-0" />
				<span>{standardsLabel}</span>
			</div>

			{embedded ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onClose}
					className="font-bold border-[var(--glass-border)] hover:bg-[var(--paper-strong)]"
				>
					Закрыть
				</DenteButton>
			) : null}
		</div>
	);
}
