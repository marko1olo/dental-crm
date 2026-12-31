/**
 * @file StatusBlockTelephony.tsx
 * @description Telephony status and call management block (Mandate 8b <= 120 lines).
 */

import React from "react";
import { Headphones, PhoneCall, Volume2, VolumeX } from "lucide-react";
import { navigateClinicHash } from "../../../router/hashRouteBus.js";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";
import type { StatusBlockTelephonyProps } from "./headerStatusTypes.js";

export function StatusBlockTelephony({ status, onClose }: StatusBlockTelephonyProps) {
	const { t } = useTranslation("nav");
	const { agentState, setAgentState, activeLineId, switchLine, isMuted, toggleMute, isTelephonyConnected } = status;
	const agentStates = [
		{ id: "online" as const, label: t("common.online"), color: "text-[var(--ok-fg)] bg-[var(--ok-bg)] border-[var(--ok-fg)]/30", dot: "bg-[var(--ok-fg)]" },
		{ id: "dnd" as const, label: t("nav.ccAgentBusy"), color: "text-[var(--bad-fg)] bg-[var(--bad-bg)] border-[var(--bad-fg)]/30", dot: "bg-[var(--bad-fg)]" },
		{ id: "pause" as const, label: t("nav.ccAgentPause"), color: "text-[var(--warn-fg)] bg-[var(--warn-bg)] border-[var(--warn-fg)]/30", dot: "bg-[var(--warn-fg)]" },
	];

	return (
		<div className="dnt-cc-section">
			<div className="dnt-cc-section-header">
				<span className="dnt-cc-section-title">
					<Headphones size={13} className="text-[var(--teal-text)] shrink-0" />
					<span>{t("nav.ccTelephonySection")}</span>
				</span>
				<span className="text-[10px] font-mono text-[var(--muted)] shrink-0">
					{t("nav.ccPbxLineBadge", { line: activeLineId })}
					{isTelephonyConnected === false ? ` · ${t("common.offline")}` : ""}
				</span>
			</div>

			{/* Agent state selector */}
			<div className="grid grid-cols-3 gap-1.5 mb-1.5">
				{agentStates.map((st) => (
					<DenteButton
						key={st.id}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setAgentState(st.id)}
						className={`font-bold ${
							agentState === st.id
								? `${st.color} shadow-xs`
								: "bg-[var(--paper-strong)] text-[var(--muted)]"
						}`}
						leftIcon={<span className={`w-2 h-2 rounded-full ${st.dot}`} />}
					>
						{st.label}
					</DenteButton>
				))}
			</div>

			{/* Telephony Controls */}
			<div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
				<div className="flex items-center gap-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => switchLine(activeLineId === 1 ? 2 : 1)}
						className="dnt-cc-btn dnt-cc-btn--secondary font-mono"
						title={t("nav.ccLineSwitchTitle")}
					>
						{t("nav.ccLineLabel", { line: activeLineId })}
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={toggleMute}
						className="dnt-cc-btn dnt-cc-btn--secondary w-8 px-0 max-md:w-11"
						title={isMuted ? t("nav.ccRingUnmute") : t("nav.ccRingMute")}
						aria-label={isMuted ? t("nav.ccRingUnmute") : t("nav.ccRingMute")}
						leftIcon={isMuted ? <VolumeX className="w-4 h-4 text-[var(--bad-fg)]" aria-hidden="true" /> : <Volume2 className="w-4 h-4" aria-hidden="true" />}
					/>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						onClose();
						navigateClinicHash("#telephony");
					}}
					className="dnt-cc-btn dnt-cc-btn--secondary"
					title={t("nav.ccCallsTitle")}
					leftIcon={<PhoneCall className="w-3.5 h-3.5 text-[var(--ok-fg)] shrink-0" aria-hidden="true" />}
				>
					{t("nav.ccCallsBtn")}
				</DenteButton>
			</div>
		</div>
	);
}
