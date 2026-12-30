import React from "react";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { DenteButton, DenteCheckbox } from "../../../ui/index.js";

export interface DocumentIssueChecklistSectionProps {
	identityChecked: boolean;
	onIdentityCheckedChange: (v: boolean) => void;
	documentOpened: boolean;
	onDocumentOpenedChange: (v: boolean) => void;
	recipientSigned: boolean;
	onRecipientSignedChange: (v: boolean) => void;
	clinicSigned: boolean;
	onClinicSignedChange: (v: boolean) => void;
	attestationReady: boolean;
	missingSteps: string[];
	missingGuidanceId: string;
}

export const DocumentIssueChecklistSection: React.FC<DocumentIssueChecklistSectionProps> = React.memo(
	function DocumentIssueChecklistSection({
		identityChecked, onIdentityCheckedChange,
		documentOpened, onDocumentOpenedChange,
		recipientSigned, onRecipientSignedChange,
		clinicSigned, onClinicSignedChange,
		attestationReady, missingSteps, missingGuidanceId,
	}) {
		const allChecked = identityChecked && documentOpened && recipientSigned && clinicSigned;

		const toggleAll = () => {
			const next = !allChecked;
			onIdentityCheckedChange(next);
			onDocumentOpenedChange(next);
			onRecipientSignedChange(next);
			onClinicSignedChange(next);
		};

		return (
			<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2">
				<div className="flex items-center justify-between pb-1.5 border-b border-[var(--line)]">
					<div className="flex items-center gap-1.5">
						<ShieldCheck className="w-4 h-4 text-[var(--teal-text)]" />
						<span className="text-xs font-bold text-[var(--ink)]">Аттестация выдачи (по умолчанию подтверждено)</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={toggleAll}
					>
						{allChecked ? "Снять отметки" : "Выбрать все пункты"}
					</DenteButton>
				</div>
				<div className="document-issue-checkboxes flex flex-col gap-1.5">
					<DenteCheckbox
						checked={identityChecked}
						onCheckedChange={onIdentityCheckedChange}
						label="Личность получателя проверена"
					/>
					<DenteCheckbox
						checked={documentOpened}
						onCheckedChange={onDocumentOpenedChange}
						label="HTML/PDF открыт и проверен"
					/>
					<DenteCheckbox
						checked={recipientSigned}
						onCheckedChange={onRecipientSignedChange}
						label="Получатель подписал выдачу"
					/>
					<DenteCheckbox
						checked={clinicSigned}
						onCheckedChange={onClinicSignedChange}
						label="Представитель клиники подписал"
					/>
				</div>
				{allChecked ? (
					<div className="flex items-center gap-1.5 text-[11px] text-[var(--teal-text)] font-medium pt-1 border-t border-[var(--line)]">
						<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
						<span>Все 4 пункта аттестованы автоматически</span>
					</div>
				) : null}
				{!attestationReady && missingSteps?.length ? (
					<div id={missingGuidanceId} role="status" aria-live="polite" className="p-2 px-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-1 text-[11px] text-[var(--muted)]">
						<span className="font-semibold text-[var(--ink)]">Примечание:</span>
						<div className="flex flex-col gap-0.5 pl-2">
							{missingSteps.map((s) => <span key={s}>· {s}</span>)}
						</div>
					</div>
				) : null}
			</div>
		);
	},
);
