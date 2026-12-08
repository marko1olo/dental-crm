import React, { useState } from "react";
import { DenteButton, type DenteButtonSize, type DenteButtonVariant } from "./DenteButton";
import { DentePopover } from "./DentePopover";
import "./uiPrimitives.css";

export interface DenteInlineConfirmProps {
	readonly triggerLabel: string;
	readonly confirmLabel?: string | undefined;
	readonly cancelLabel?: string | undefined;
	readonly question?: string | undefined;
	readonly onConfirm: () => void;
	readonly mode?: "inline" | "popover" | undefined;
	readonly variant?: Extract<DenteButtonVariant, "secondary" | "ghost" | "destructive" | "destructive-ghost"> | undefined;
	readonly size?: DenteButtonSize | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly loading?: boolean | undefined;
	readonly disabled?: boolean | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

/**
 * Non-modal two-step confirmation control enforcing Max Modal Depth = 1.
 * Avoids nested confirmation dialogs inside drawers or studios.
 */
export const DenteInlineConfirm: React.FC<DenteInlineConfirmProps> = ({
	triggerLabel,
	confirmLabel = "Подтвердить",
	cancelLabel = "Отмена",
	question = "Выполнить действие?",
	onConfirm,
	mode = "inline",
	variant = "destructive-ghost",
	size = "sm",
	icon,
	loading = false,
	disabled = false,
	testId,
	className = "",
}) => {
	const [armed, setArmed] = useState(false);

	if (mode === "popover") {
		return (
			<DentePopover
				open={armed}
				onOpenChange={setArmed}
				align="end"
				widthPx={264}
				ariaLabel={question}
				className={className}
				trigger={
					<DenteButton
						variant={variant}
						size={size}
						leftIcon={icon}
						disabled={disabled}
						loading={loading}
						data-testid={testId}
					>
						{triggerLabel}
					</DenteButton>
				}
			>
				{(close) => (
					<div className="space-y-2.5">
						<p className="m-0 text-xs font-medium leading-4 text-[var(--ink)]">
							{question}
						</p>
						<div className="flex items-center justify-end gap-2">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => close()}
							>
								{cancelLabel}
							</DenteButton>
							<DenteButton
								variant="destructive"
								size="sm"
								loading={loading}
								onClick={() => {
									close();
									onConfirm();
								}}
							>
								{confirmLabel}
							</DenteButton>
						</div>
					</div>
				)}
			</DentePopover>
		);
	}

	if (!armed) {
		return (
			<DenteButton
				variant={variant}
				size={size}
				leftIcon={icon}
				disabled={disabled}
				loading={loading}
				data-testid={testId}
				className={className}
				onClick={() => setArmed(true)}
			>
				{triggerLabel}
			</DenteButton>
		);
	}

	return (
		<div
			data-testid={testId ? `${testId}-confirm-bar` : undefined}
			className={`inline-flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] ${className}`.trim()}
		>
			<span className="text-xs font-medium text-[var(--ink-2)] px-1">
				{question}
			</span>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => setArmed(false)}
			>
				{cancelLabel}
			</DenteButton>
			<DenteButton
				variant="destructive"
				size="sm"
				loading={loading}
				onClick={() => {
					setArmed(false);
					onConfirm();
				}}
			>
				{confirmLabel}
			</DenteButton>
		</div>
	);
};
