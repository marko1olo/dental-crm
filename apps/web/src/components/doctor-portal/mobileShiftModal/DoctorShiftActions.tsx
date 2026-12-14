import React from "react";
import {
	ArrowLeft,
	CheckCircle2,
	KeyRound,
	Moon,
	Shield,
	ShieldCheck,
	Zap,
} from "lucide-react";
import type { EmrBatchSigningSession } from "@dental/shared";
import {
	DenteButton,
	DenteCard,
	DenteInput,
	DenteStatusBanner,
} from "../../ui";
import type { DoctorShiftActionsProps } from "./types";

export const DoctorShiftActions: React.FC<DoctorShiftActionsProps> = ({
	signedEmrCount,
	onCloseShift,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2.5 w-full">
			<div className="flex items-center justify-between sm:justify-start gap-3 text-xs text-[var(--ink-muted)] max-md:w-full">
				<span className="inline-flex items-center gap-1.5">
					<Shield className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span>Смена врача активна</span>
				</span>
				<span className="font-semibold text-[var(--ink)]">
					Карты: {signedEmrCount} подписано
				</span>
			</div>
			<DenteButton
				variant="secondary"
				size="md"
				clinicalAutonomy
				onClick={onCloseShift}
				data-testid="doctor-pwa-close-shift-btn"
				aria-label="Закрыть смену врача"
				className="max-md:w-full"
				leftIcon={<Moon className="w-4 h-4" />}
			>
				Закрыть смену
			</DenteButton>
		</div>
	);
};

export interface DoctorShiftSmsConfirmViewProps {
	readonly signingSession: EmrBatchSigningSession;
	readonly enteredSmsCode: string;
	readonly onChangeSmsCode: (code: string) => void;
	readonly smsCountdown: number;
	readonly isSubmittingCode: boolean;
	readonly onCloseSmsDrawer: () => void;
	readonly onConfirmSmsSigning: () => void;
	readonly onSessionPepSigning: (targetIds: readonly string[]) => void;
}

export const DoctorShiftSmsConfirmView: React.FC<DoctorShiftSmsConfirmViewProps> = ({
	signingSession,
	enteredSmsCode,
	onChangeSmsCode,
	smsCountdown,
	isSubmittingCode,
	onCloseSmsDrawer,
	onConfirmSmsSigning,
	onSessionPepSigning,
}) => {
	return (
		<div
			className="p-4 sm:p-6 max-w-md mx-auto space-y-4"
			data-testid="doctor-sms-signing-drawer"
		>
			<div className="flex items-center justify-between gap-2">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onCloseSmsDrawer}
					leftIcon={<ArrowLeft className="w-4 h-4" />}
				>
					Назад к смене
				</DenteButton>
			</div>

			<DenteCard
				title={
					<span className="inline-flex items-center gap-2">
						<KeyRound className="w-4 h-4 text-[var(--primary-text)]" />
						<span>Подтверждение по СМС</span>
					</span>
				}
				subtitle={`Код отправлен на номер ${signingSession.maskedPhone} для заверения ${signingSession.appointmentIds.length} медицинских карт`}
			>
				<div className="space-y-4">
					<DenteInput
						type="text"
						inputMode="numeric"
						maxLength={6}
						label="Код подтверждения из СМС"
						placeholder="••••••"
						value={enteredSmsCode}
						onChange={(e) =>
							onChangeSmsCode(e.target.value.replace(/\D/g, "").slice(0, 6))
						}
						hint={`Действует ещё ${Math.floor(smsCountdown / 60)}:${(smsCountdown % 60).toString().padStart(2, "0")}`}
						className="text-center font-mono text-lg tracking-[0.35em]"
						data-testid="sms-code-input"
						autoFocus
					/>

					<DenteStatusBanner
						tone="info"
						message="Простая электронная подпись врача"
					/>

					<div className="space-y-2 pt-1">
						<DenteButton
							variant="primary"
							size="md"
							fullWidth
							clinicalAutonomy
							loading={isSubmittingCode}
							onClick={onConfirmSmsSigning}
							data-testid="confirm-sms-code-btn"
							leftIcon={<CheckCircle2 className="w-4 h-4" />}
						>
							{isSubmittingCode
								? "Подписываем карты..."
								: `Заверить ${signingSession.appointmentIds.length} карт`}
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="md"
							fullWidth
							onClick={() => onSessionPepSigning(signingSession.appointmentIds)}
							data-testid="sms-delay-fallback-pep-btn"
							title="Подписать сессионной электронной подписью без ожидания СМС"
							leftIcon={<Zap className="w-4 h-4" />}
						>
							Подписать без ожидания СМС
						</DenteButton>
					</div>

					<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
						<ShieldCheck className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />
						<span>Заверение фиксируется в истории приёма</span>
					</div>
				</div>
			</DenteCard>
		</div>
	);
};
