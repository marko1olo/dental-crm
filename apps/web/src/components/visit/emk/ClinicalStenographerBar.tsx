/**
 * @file apps/web/src/components/visit/emk/ClinicalStenographerBar.tsx
 * @description Compact clinical stenographer chips & sterile chairside voice toolbar.
 * 1-row Apple HIG (macOS & iOS) / Dente design tokens, 0 horizontal clipping,
 * 1-click insertion + keyboard shortcut guide + live sterile hands-free dictation.
 */

import React, { useState } from "react";
import {
	Check,
	Loader2,
	Mic,
	MicOff,
	Sparkles,
	X,
	Zap,
} from "lucide-react";
import type { ClinicalSnippet, ClinicalFormFieldTarget } from "@dental/shared";
import { DenteButton } from "../../ui";

export interface ClinicalStenographerBarProps {
	readonly snippets: readonly ClinicalSnippet[];
	readonly onSelectSnippet: (snippet: ClinicalSnippet) => void;
	readonly className?: string;
	readonly activeKey?: string | null;
	// Sterile Voice Dictation Props (Mandates 8e, 8n)
	readonly isListening?: boolean;
	readonly isProcessing?: boolean;
	readonly interimSpeechText?: string;
	readonly onToggleVoice?: () => void;
	readonly onApplyInterim?: () => void;
	readonly onCancelVoice?: () => void;
	readonly enableVoice?: boolean;
	readonly targetField?: ClinicalFormFieldTarget;
}

export function ClinicalStenographerBar({
	snippets,
	onSelectSnippet,
	className = "",
	activeKey,
	isListening = false,
	isProcessing = false,
	interimSpeechText = "",
	onToggleVoice,
	onApplyInterim,
	onCancelVoice,
	enableVoice = true,
	targetField = "all",
}: ClinicalStenographerBarProps) {
	const [showMobileVoiceSheet, setShowMobileVoiceSheet] = useState(false);

	// ACTIVE RECORDING MODE (Desktop macOS HIG 32-36px single row pulse bar + Mobile iOS HIG 24px Bottom Sheet)
	if (isListening) {
		return (
			<>
				{/* Desktop macOS HIG: 32-36px single row pulse bar */}
				<div
					role="region"
					aria-label="Голосовая диктовка у кресла"
					className={`w-full min-h-[32px] sm:h-[36px] px-2.5 py-1 rounded-lg border border-[var(--teal,var(--brand-primary))] bg-[var(--teal-soft,rgba(13,148,136,0.1))] hidden sm:flex items-center justify-between gap-2 transition-all shadow-xs animate-in fade-in duration-200 select-none ${className}`}
					data-testid="clinical-stenographer-recording-bar"
				>
					{/* Left: Animated Pulse Dot & Mic Status */}
					<div className="flex items-center gap-2 min-w-0">
						<div className="relative flex items-center justify-center shrink-0 w-3.5 h-3.5">
							<span className="absolute inline-flex h-full w-full rounded-full bg-[var(--danger,#ef4444)] opacity-75 animate-ping" />
							<span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--danger,#ef4444)]" />
						</div>
						<span className="text-xs font-semibold text-[var(--teal,var(--brand-primary))] shrink-0">
							Диктовка:
						</span>
						<span
							className="text-xs font-semibold text-[var(--ink)] truncate max-w-[260px] sm:max-w-[460px] italic"
							title={interimSpeechText || "Говорите у кресла (номера зубов, диагнозы, протокол)..."}
						>
							{interimSpeechText ? `«${interimSpeechText}»` : "Слушаю врача у кресла..."}
						</span>
					</div>

					{/* Right: Quick Commit & Cancel Actions */}
					<div className="flex items-center gap-1.5 shrink-0">
						{interimSpeechText && onApplyInterim && (
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								onClick={(e) => {
									e.preventDefault();
									onApplyInterim();
								}}
								className="px-2.5 py-0.5 h-7 min-h-[28px] rounded-md text-[11px] font-bold shadow-xs select-none"
								title="Применить распознанный текст в дневник"
								data-testid="btn-steno-apply-speech"
								leftIcon={<Check className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Применить в дневник</span>
							</DenteButton>
						)}

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={(e) => {
								e.preventDefault();
								if (onCancelVoice) onCancelVoice();
								else if (onToggleVoice) onToggleVoice();
							}}
							className="w-7 h-7 min-h-[28px] px-0 rounded-md bg-[var(--paper-soft)] hover:bg-[var(--bad-bg,rgba(239,68,68,0.1))] text-[var(--ink-muted)] hover:text-[var(--bad-fg,#ef4444)] border-[var(--line-subtle)] select-none"
							title="Остановить запись"
							aria-label="Остановить голосовую запись"
							data-testid="btn-steno-stop-speech"
							leftIcon={<X className="w-3.5 h-3.5 shrink-0 text-current" />}
						/>
					</div>
				</div>

				{/* Mobile iOS HIG: Dedicated Bottom Sheet Drawer in Natural Thumb Zone */}
				<div
					role="dialog"
					aria-label="Мобильная голосовая диктовка у кресла"
					className="sm:hidden fixed inset-x-0 bottom-0 z-50 rounded-t-[24px] bg-[var(--paper-strong)] border-t border-[var(--line)] shadow-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] flex flex-col gap-3 animate-in slide-in-from-bottom duration-250 backdrop-blur-xl"
					data-testid="clinical-stenographer-mobile-sheet"
				>
					{/* Tactile Drag Handle 36x5px */}
					<div className="w-9 h-1 rounded-full bg-[var(--line-strong)] mx-auto opacity-70" />

					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<div className="relative flex items-center justify-center shrink-0 w-4 h-4">
								<span className="absolute inline-flex h-full w-full rounded-full bg-[var(--danger,#ef4444)] opacity-75 animate-ping" />
								<span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[var(--danger,#ef4444)]" />
							</div>
							<span className="text-xs font-semibold text-[var(--primary)]">
								Стенографист у кресла
							</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={(e) => {
								e.preventDefault();
								if (onCancelVoice) onCancelVoice();
								else if (onToggleVoice) onToggleVoice();
							}}
							className="w-11 h-11 min-w-[44px] min-h-[44px] px-0 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--bad-fg,#ef4444)] border-[var(--line-subtle)]"
							aria-label="Закрыть голосовую шторку"
							leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
						/>
					</div>

					<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] min-h-[52px] flex items-center">
						<p className="text-sm font-medium text-[var(--ink)] italic line-clamp-3 leading-relaxed">
							{interimSpeechText ? `«${interimSpeechText}»` : "Говорите формулу зуба, диагноз или протокол лечения..."}
						</p>
					</div>

					{/* Natural Thumb Zone Action Buttons (Min Height >= 48px) */}
					<div className="flex items-center gap-2 pt-1">
						{interimSpeechText && onApplyInterim && (
							<DenteButton
								type="button"
								variant="primary"
								size="lg"
								onClick={(e) => {
									e.preventDefault();
									onApplyInterim();
								}}
								className="flex-1 min-h-[48px] px-4 rounded-xl text-sm font-bold shadow-sm"
								data-testid="btn-steno-apply-speech-mobile"
								leftIcon={<Check className="w-4 h-4 shrink-0" />}
							>
								<span>Применить в дневник</span>
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="lg"
							onClick={(e) => {
								e.preventDefault();
								if (onCancelVoice) onCancelVoice();
								else if (onToggleVoice) onToggleVoice();
							}}
							className={`${interimSpeechText ? "w-12 px-0" : "flex-1"} min-h-[48px] rounded-xl bg-[var(--paper-soft)] text-[var(--ink-muted)] font-bold text-sm`}
							aria-label="Остановить"
						>
							{interimSpeechText ? <X className="w-5 h-5 shrink-0" /> : <span>Завершить</span>}
						</DenteButton>
					</div>
				</div>
			</>
		);
	}

	// NORMAL STANDBY MODE (1-row Chips + Microphone Trigger)
	return (
		<div
			role="toolbar"
			aria-label="Быстрые стенограммы и голосовой ввод"
			className={`dente-filter-chips items-center gap-1.5 py-1 max-w-full overflow-x-auto no-scrollbar flex-nowrap ${className}`}
			data-testid="clinical-stenographer-bar"
		>
			{/* 1-Click Chairside Sterile Microphone Button */}
			{enableVoice && onToggleVoice && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={(e) => {
						e.preventDefault();
						onToggleVoice();
					}}
					disabled={isProcessing}
					className="px-2.5 max-sm:min-h-[44px] rounded-xl sm:rounded-md bg-[var(--teal-soft,rgba(13,148,136,0.1))] hover:bg-[var(--teal-surface,#ccfbf1)] border-[var(--teal,var(--brand-primary))] text-[var(--teal,var(--brand-primary))] font-semibold shrink-0 select-none"
					title="Голосовой ввод у кресла в перчатках (Hands-Free FDI / СтАР)"
					aria-label="Начать голосовую диктовку"
					data-testid="btn-steno-mic-trigger"
					leftIcon={isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--teal)] shrink-0" /> : <Mic className="w-3.5 h-3.5 text-[var(--teal)] shrink-0" />}
				>
					<span>Диктовать</span>
				</DenteButton>
			)}

			{/* Keyboard Shortcut Indicator */}
			<div
				className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold text-[var(--teal,var(--brand-primary))] shrink-0 select-none bg-[var(--paper-soft)] border border-[var(--line-subtle)]"
				title="Вводите короткую аббревиатуру и нажимайте Tab или Пробел для мгновенного развёртывания"
			>
				<Zap size={11} className="text-[var(--teal,var(--brand-primary))] shrink-0" />
				<span className="hidden sm:inline">Стенограф:</span>
				<span className="text-[10px] text-[var(--muted)] font-mono font-normal">Tab / Space</span>
			</div>
		</div>
	);
}
