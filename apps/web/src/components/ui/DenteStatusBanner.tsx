import React from "react";
import { AlertTriangle, Info, WifiOff } from "lucide-react";
import { DenteButton } from "./DenteButton";
import "./uiPrimitives.css";

export type DenteStatusBannerTone = "allergy" | "offline" | "warning" | "info";

export interface DenteStatusBannerProps {
	readonly visible?: boolean | undefined;
	readonly tone: DenteStatusBannerTone;
	/** When null, undefined, or blank, renders null (0px visual noise for 99% normal cases). */
	readonly message: string | null | undefined;
	readonly detail?: string | undefined;
	readonly actionLabel?: string | undefined;
	readonly onAction?: (() => void) | undefined;
	readonly className?: string | undefined;
}

const TONE_STYLES: Readonly<Record<DenteStatusBannerTone, string>> = {
	allergy:
		"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/25",
	warning:
		"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/25",
	offline:
		"bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)]",
	info:
		"bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/25",
};

function renderToneIcon(tone: DenteStatusBannerTone): React.ReactNode {
	if (tone === "offline") {
		return <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.75} />;
	}
	if (tone === "info") {
		return <Info className="w-4 h-4 shrink-0" strokeWidth={1.75} />;
	}
	return <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />;
}

/**
 * Passive non-blocking clinical/network status line (Mandates 8y & 8ba).
 * Returns null (0px height) when there is nothing to warn about.
 */
export const DenteStatusBanner: React.FC<DenteStatusBannerProps> = ({
	visible = true,
	tone,
	message,
	detail,
	actionLabel,
	onAction,
	className = "",
}) => {
	const trimmed = typeof message === "string" ? message.trim() : "";
	if (!visible || trimmed.length === 0) {
		return null;
	}

	return (
		<div
			role="status"
			className={[
				"box-border flex flex-col items-stretch sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 px-3 py-2.5 rounded-lg border text-[13px] leading-[18px] min-w-0",
				TONE_STYLES[tone],
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div className="flex items-start gap-2 min-w-0 flex-1">
				<span aria-hidden="true" className="inline-flex shrink-0 text-current mt-0.5">
					{renderToneIcon(tone)}
				</span>
				<span className="font-medium break-words min-w-0">
					{trimmed}
					{detail ? (
						<span className="text-xs font-normal opacity-85">
							{" · "}
							{detail}
						</span>
					) : null}
				</span>
			</div>
			{actionLabel && onAction ? (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onAction}
					className="w-full sm:w-auto shrink-0 max-sm:min-h-[44px]"
				>
					{actionLabel}
				</DenteButton>
			) : null}
		</div>
	);
};
