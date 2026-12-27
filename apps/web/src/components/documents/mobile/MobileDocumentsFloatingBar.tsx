import React from "react";
import type { DocumentKind } from "@dental/shared";
import { FilePlus, Printer } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

interface MobileDocumentsFloatingBarProps {
	onDirectPrintPrimaryIntake?: (() => void) | undefined;
	onOpenPrimaryIntakeModal?: (() => void) | undefined;
	onOpenCreateDocumentModal?: ((kind: DocumentKind) => void) | undefined;
	triggerTactile: () => void;
}

export function MobileDocumentsFloatingBar({
	onDirectPrintPrimaryIntake,
	onOpenPrimaryIntakeModal,
	onOpenCreateDocumentModal,
	triggerTactile,
}: MobileDocumentsFloatingBarProps) {
	return (
		<div
			className="px-3 py-2 bg-[var(--paper)] border-t border-[var(--line)] flex items-center gap-2 shrink-0"
			data-testid="mobile-documents-floating-bar"
		>
			<DenteButton
				type="button"
				variant="primary"
				size="md"
				onClick={() => {
					triggerTactile();
					if (onDirectPrintPrimaryIntake) {
						onDirectPrintPrimaryIntake();
					} else if (onOpenPrimaryIntakeModal) {
						onOpenPrimaryIntakeModal();
					}
				}}
				className="flex-1 shadow-md"
				data-testid="btn-mobile-primary-intake"
				leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
			>
				Пакет приёма
			</DenteButton>

			{onOpenCreateDocumentModal && (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => {
						triggerTactile();
						onOpenCreateDocumentModal("paid_medical_services_contract");
					}}
					data-testid="btn-mobile-create-doc"
					title="Создать новый бланк"
					leftIcon={<FilePlus className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
				>
					+ Бланк
				</DenteButton>
			)}
		</div>
	);
}
