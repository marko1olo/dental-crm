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
			className="fixed bottom-[calc(56px+env(safe-area-inset-bottom,0px))] left-0 right-0 z-40 pl-3 pr-[70px] py-2 bg-[var(--paper)]/90 backdrop-blur-md border-t border-[var(--line)] flex items-center gap-2 shadow-lg"
			data-testid="mobile-documents-floating-bar"
		>
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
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
					size="lg"
					onClick={() => {
						triggerTactile();
						onOpenCreateDocumentModal("paid_medical_services_contract");
					}}
					data-testid="btn-mobile-create-doc"
					title="Создать новый бланк"
					leftIcon={<FilePlus className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />}
				>
					+ Бланк
				</DenteButton>
			)}
		</div>
	);
}
