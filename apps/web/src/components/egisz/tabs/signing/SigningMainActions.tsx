/**
 * SigningMainActions.tsx — Primary UKEP buttons (Sign both, doctor, MO, send, defer)
 */

import React from "react";
import { Building2, Clock, Key, Send } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface SigningMainActionsProps {
	readonly isSigning: boolean;
	readonly isSending: boolean;
	readonly onSignBoth: () => void;
	readonly onSignDocument: () => void;
	readonly onSignMoDocument: () => void;
	readonly onSendToRegistry: () => void;
	readonly onQueueDeferred: () => void;
}

export const SigningMainActions: React.FC<SigningMainActionsProps> = ({
	isSigning,
	isSending,
	onSignBoth,
	onSignDocument,
	onSignMoDocument,
	onSendToRegistry,
	onQueueDeferred,
}) => {
	return (
		<div className="flex flex-wrap items-center gap-2">
			<DenteButton
				variant="secondary"
				size="md"
				multiline
				loading={isSigning}
				onClick={onSignBoth}
				data-testid="egisz-sign-both-one-click-btn"
				leftIcon={<Key className="w-4 h-4" strokeWidth={1.75} />}
			>
				{isSigning ? "Выполняется подписание..." : "Подписать пакет (врач и клиника)"}
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="md"
				loading={isSigning}
				onClick={onSignDocument}
				data-testid="egisz-sign-doctor-btn"
				leftIcon={<Key className="w-4 h-4" strokeWidth={1.75} />}
			>
				Подписать УКЭП врача
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="md"
				loading={isSigning}
				onClick={onSignMoDocument}
				data-testid="egisz-sign-mo-btn"
				leftIcon={<Building2 className="w-4 h-4" strokeWidth={1.75} />}
			>
				Подписать УКЭП организации
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="md"
				loading={isSending}
				onClick={onSendToRegistry}
				data-testid="egisz-send-remd-btn"
				leftIcon={<Send className="w-4 h-4" strokeWidth={1.75} />}
			>
				Отправить в РЭМД ЕГИСЗ
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="md"
				multiline
				onClick={onQueueDeferred}
				leftIcon={<Clock className="w-4 h-4" strokeWidth={1.75} />}
			>
				<span className="hidden sm:inline">Отложить отправку (не блокировать приём)</span>
				<span className="sm:hidden">Отложить отправку</span>
			</DenteButton>
		</div>
	);
};
