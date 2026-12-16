import React from "react";
import { Check, RefreshCw } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface";
import type { InboxConversation } from "./types";

export interface LinkPatientModalProps {
	isOpen: boolean;
	activeConv: InboxConversation | null;
	newPatientFullName: string;
	newPatientPhone: string;
	isLinkingSubmitting: boolean;
	onClose: () => void;
	onFullNameChange: (name: string) => void;
	onPhoneChange: (phone: string) => void;
	onSubmit: (e: React.FormEvent) => void;
}

export function LinkPatientModal({
	isOpen,
	activeConv,
	newPatientFullName,
	newPatientPhone,
	isLinkingSubmitting,
	onClose,
	onFullNameChange,
	onPhoneChange,
	onSubmit,
}: LinkPatientModalProps) {
	if (!isOpen || !activeConv) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Привязать карту пациента"
			subtitle={`${activeConv.channel.toUpperCase()}: ID ${activeConv.senderId}`}
			size="sm"
			testId="link-patient-modal"
		>
			<form onSubmit={onSubmit} className="flex flex-col gap-3.5">
				<DenteInput
					id="link-patient-name"
					label="ФИО пациента:"
					type="text"
					placeholder="Иванов Иван Иванович"
					value={newPatientFullName}
					onChange={(e) => onFullNameChange(e.target.value)}
					className="font-semibold"
					required
				/>

				<DenteInput
					id="link-patient-phone"
					label="Номер телефона:"
					type="tel"
					placeholder="+7 (999) 000-00-00"
					value={newPatientPhone}
					onChange={(e) => onPhoneChange(e.target.value)}
					className="font-mono"
				/>

				<p className="text-[11px] text-[var(--muted,#64748b)] leading-relaxed">
					После сохранения пациент появится в картотеке клиники, а все последующие сообщения и звонки будут автоматически привязываться к его медицинской карте.
				</p>

				{/* Footer */}
				<div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--line,#e2e8f0)] mt-1">
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						onClick={onClose}
						className="min-h-[44px]"
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						type="submit"
						disabled={isLinkingSubmitting}
						className="min-h-[44px]"
						data-testid="submit-link-patient-btn"
					>
						{isLinkingSubmitting ? (
							<RefreshCw size={15} className="animate-spin" />
						) : (
							<Check size={15} />
						)}
						<span>Быстро создать карту</span>
					</DenteButton>
				</div>
			</form>
		</ResponsiveModalSurface>
	);
}
