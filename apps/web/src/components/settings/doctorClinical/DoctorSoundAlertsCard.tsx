import { Volume2, VolumeX } from "lucide-react";
import React from "react";
import { DenteButton, DenteSwitch } from "../../ui";

interface DoctorSoundAlertsCardProps {
	soundNotificationsMuted?: boolean | undefined;
	onToggleSoundMuted?: ((muted: boolean) => void) | undefined;
	onTestOnlineBookingSound?: (() => void) | undefined;
	onTestSlotEndSound?: (() => void) | undefined;
}

export function DoctorSoundAlertsCard({
	soundNotificationsMuted,
	onToggleSoundMuted,
	onTestOnlineBookingSound,
	onTestSlotEndSound,
}: DoctorSoundAlertsCardProps) {
	const isSoundEnabled = !soundNotificationsMuted;
	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5" data-testid="doctor-sound-alerts-card">
			<div className="flex items-center justify-between gap-3">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-7 h-7 rounded-lg bg-[var(--paper-card)] border border-[var(--line-subtle)] flex items-center justify-center shrink-0 text-[var(--primary-text)]">
						{soundNotificationsMuted ? (
							<VolumeX size={15} className="text-[var(--muted)]" />
						) : (
							<Volume2 size={15} className="text-[var(--primary-text)]" />
						)}
					</div>
					<div className="min-w-0">
						<span className="text-xs font-bold text-[var(--ink)] block">
							Звуковые оповещения врача
						</span>
						<span className="text-[11px] text-[var(--muted)]">
							{soundNotificationsMuted
								? "Звуки выключены"
								: "Звуковые оповещения включены"}
						</span>
					</div>
				</div>
				<DenteSwitch
					checked={isSoundEnabled}
					onCheckedChange={(checked) => onToggleSoundMuted?.(!checked)}
					size="sm"
					ariaLabel="Переключить звуковые оповещения"
					testId="doctor-sound-alerts-switch"
				/>
			</div>

			<div className="flex gap-2 flex-wrap pt-1">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onTestOnlineBookingSound}
					disabled={soundNotificationsMuted}
					leftIcon={<Volume2 size={13} />}
				>
					<span>Проверить звук записи</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onTestSlotEndSound}
					disabled={soundNotificationsMuted}
					leftIcon={<Volume2 size={13} />}
				>
					<span>Проверить звук конца приёма</span>
				</DenteButton>
			</div>
		</div>
	);
}
