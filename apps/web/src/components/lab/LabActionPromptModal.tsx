import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { DenteButton, ResponsiveModalSurface } from "../ui/index.js";

export interface LabPromptHeaderProps {
	readonly title: string;
	readonly icon?: React.ReactNode;
	readonly isDanger?: boolean;
	readonly onClose: () => void;
}

export function LabPromptHeader({
	title,
	icon,
	isDanger,
	onClose,
}: LabPromptHeaderProps) {
	return (
		<div
			className={`flex items-center justify-between px-4 py-3 border-b border-[var(--line)] ${isDanger ? "bg-rose-500/10" : "bg-[var(--paper-soft)]"}`}
		>
			<div className="flex items-center gap-2.5 min-w-0">
				{icon && (
					<div
						className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${isDanger ? "bg-rose-500/15 border-rose-500/30 text-rose-600 dark:text-rose-400" : "bg-[var(--primary)]/10 border-[var(--primary)]/25 text-[var(--primary)]"}`}
					>
						{icon}
					</div>
				)}
				<h3
					id="lab-prompt-modal-title"
					className="text-sm sm:text-base font-bold text-[var(--ink)] m-0 truncate"
				>
					{title}
				</h3>
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onClose}
				className="min-h-[32px] min-w-[32px] px-0"
				aria-label="Закрыть"
				leftIcon={<X className="w-4 h-4" />}
			/>
		</div>
	);
}

export interface LabPromptQuickPresetsProps {
	readonly quickPresets: string[];
	readonly value: string;
	readonly onSelect: (preset: string) => void;
}

export function LabPromptQuickPresets({
	quickPresets,
	value,
	onSelect,
}: LabPromptQuickPresetsProps) {
	if (!quickPresets || quickPresets.length === 0) return null;

	return (
		<div className="space-y-1.5 pt-0.5">
			<span className="text-[11px] font-semibold text-[var(--ink-muted)] block">
				Быстрый выбор причины:
			</span>
			<div className="flex flex-wrap gap-1.5">
				{quickPresets.map((preset) => (
					<DenteButton
						key={preset}
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onSelect(preset)}
						className={`text-[11px] text-left ${
							value === preset
								? "bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-300 font-bold"
								: ""
						}`}
					>
						{preset}
					</DenteButton>
				))}
			</div>
		</div>
	);
}

export interface LabPromptInputProps {
	readonly multiline?: boolean | undefined;
	readonly placeholder?: string | undefined;
	readonly value: string;
	readonly onChange: (val: string) => void;
	readonly onSubmit: () => void;
	readonly onClose: () => void;
	readonly inputRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
}

export function LabPromptInput({
	multiline,
	placeholder,
	value,
	onChange,
	onSubmit,
	onClose,
	inputRef,
}: LabPromptInputProps) {
	return (
		<div className="space-y-1">
			{multiline ? (
				<textarea
					ref={inputRef as React.RefObject<HTMLTextAreaElement>}
					value={value}
					onChange={(e) => onChange(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
							e.preventDefault();
							onSubmit();
						} else if (e.key === "Escape") {
							e.preventDefault();
							onClose();
						}
					}}
					rows={4}
					placeholder={placeholder}
					className="w-full p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--ink)] focus:ring-2 focus:ring-[var(--primary)] focus:outline-none resize-y leading-relaxed"
				/>
			) : (
				<input
					ref={inputRef as React.RefObject<HTMLInputElement>}
					type="text"
					value={value}
					onChange={(e) => onChange(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							onSubmit();
						} else if (e.key === "Escape") {
							e.preventDefault();
							onClose();
						}
					}}
					placeholder={placeholder}
					className="w-full h-9 min-h-[36px] max-sm:min-h-[44px] px-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--ink)] focus:ring-2 focus:ring-[var(--primary)] focus:outline-none"
				/>
			)}

			<div className="flex items-center justify-between text-[10px] text-[var(--ink-muted)] px-0.5">
				<span>
					{multiline
						? "Нажмите Ctrl+Enter для отправки, Esc для отмены"
						: "Нажмите Enter для отправки, Esc для отмены"}
				</span>
				{value && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							onChange("");
							inputRef.current?.focus();
						}}
						className="text-[var(--primary)] hover:text-[var(--primary-hover)] text-[10px] h-7 px-2"
					>
						Очистить
					</DenteButton>
				)}
			</div>
		</div>
	);
}

export interface LabPromptDialogState {
	title: string;
	description?: string;
	icon?: React.ReactNode;
	initialValue?: string;
	placeholder?: string;
	submitLabel?: string;
	submitVariant?: "teal" | "danger" | "primary";
	multiline?: boolean;
	quickPresets?: string[];
	onSubmit: (value: string) => void;
}

export function LabActionPromptModal({
	state,
	onClose,
}: {
	readonly state: LabPromptDialogState | null;
	readonly onClose: () => void;
}) {
	const [value, setValue] = useState("");
	const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

	useEffect(() => {
		if (state) {
			setValue(state.initialValue || "");
			const timer = setTimeout(() => {
				inputRef.current?.focus();
				inputRef.current?.select?.();
			}, 30);
			return () => clearTimeout(timer);
		}
	}, [state]);

	if (!state) return null;

	const handleFormSubmit = (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		state.onSubmit(value);
	};

	const isDanger = state.submitVariant === "danger";

	return (
		<ResponsiveModalSurface
			open={Boolean(state)}
			onClose={onClose}
			title={state.title}
			subtitle={state.description}
			size="md"
			testId="lab-action-prompt-modal"
		>
			<form onSubmit={handleFormSubmit} className="flex flex-col gap-3 m-0">
				{state.quickPresets && (
					<LabPromptQuickPresets
						quickPresets={state.quickPresets}
						value={value}
						onSelect={(preset) => {
							setValue(preset);
							inputRef.current?.focus();
						}}
					/>
				)}
				<LabPromptInput
					multiline={state.multiline}
					placeholder={state.placeholder}
					value={value}
					onChange={setValue}
					onSubmit={handleFormSubmit}
					onClose={onClose}
					inputRef={inputRef}
				/>

				<div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--line)]">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						variant={isDanger ? "destructive" : "primary"}
						size="md"
					>
						{state.submitLabel || "Сохранить"}
					</DenteButton>
				</div>
			</form>
		</ResponsiveModalSurface>
	);
}
