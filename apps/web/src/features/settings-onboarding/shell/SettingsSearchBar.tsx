import React, { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search } from "lucide-react";
import {
	SETTINGS_SECTIONS,
	searchSettingsRegistry,
	type SettingDefinition,
	type SettingsSearchMatchField,
	type SettingsSectionId,
} from "@dental/shared/settings";
import { DenteBadge, DenteButton, DenteInput } from "../../../components/ui/index.js";
import { useIsMobile } from "../../../hooks/useIsMobile";
import {
	isSoloClinicContext,
	normalizeStaffRoleForShell,
	type SettingsVisibilityContext,
} from "./types.js";

export interface SettingsSearchBarProps {
	readonly visibility: SettingsVisibilityContext;
	readonly onSelectSetting: (definition: SettingDefinition) => void;
	readonly className?: string | undefined;
}

const MATCH_FIELD_LABELS: Readonly<Record<SettingsSearchMatchField, string>> = {
	key: "Ключ",
	titleRu: "Название",
	keywordsRu: "Синоним",
	descriptionRu: "Описание",
	subsection: "Подраздел",
	all: "Параметр",
};

const SECTION_TITLE_BY_ID: ReadonlyMap<SettingsSectionId, string> = new Map(
	SETTINGS_SECTIONS.map((s) => [s.id, s.titleRu]),
);

export const SettingsSearchBar: React.FC<SettingsSearchBarProps> = ({
	visibility,
	onSelectSetting,
	className = "",
}) => {
	const isMobile = useIsMobile(768);
	const [query, setQuery] = useState("");
	const [isFocused, setIsFocused] = useState(false);
	const [activeIndex, setActiveIndex] = useState(0);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const results = useMemo(() => {
		const trimmed = query.trim();
		if (trimmed.length === 0) return [];
		return searchSettingsRegistry({
			query: trimmed,
			role: normalizeStaffRoleForShell(visibility.role),
			clinicMode: visibility.clinicMode ?? undefined,
			isSoloDoctor: isSoloClinicContext(visibility),
			showItAdmin: Boolean(visibility.showItAdmin),
			limit: 16,
		});
	}, [query, visibility]);

	const isOpen = isFocused && query.trim().length > 0;

	useEffect(() => {
		setActiveIndex(0);
	}, [query]);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) {
				return;
			}
			const target = event.target;
			if (
				target instanceof HTMLElement &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			event.preventDefault();
			inputRef.current?.focus();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	useEffect(() => {
		if (typeof document === "undefined" || !isOpen) return;
		const handlePointerDown = (event: MouseEvent) => {
			if (
				containerRef.current &&
				event.target instanceof Node &&
				!containerRef.current.contains(event.target)
			) {
				setIsFocused(false);
			}
		};
		document.addEventListener("mousedown", handlePointerDown);
		return () => document.removeEventListener("mousedown", handlePointerDown);
	}, [isOpen]);

	const selectResult = (definition: SettingDefinition) => {
		onSelectSetting(definition);
		setQuery("");
		setIsFocused(false);
	};

	const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		if (!isOpen || results.length === 0) {
			if (event.key === "Escape") {
				setQuery("");
				setIsFocused(false);
			}
			return;
		}
		if (event.key === "ArrowDown") {
			event.preventDefault();
			setActiveIndex((prev) => (prev + 1) % results.length);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
		} else if (event.key === "Enter") {
			event.preventDefault();
			const hit = results[activeIndex] ?? results[0];
			if (hit) selectResult(hit.definition);
		} else if (event.key === "Escape") {
			event.preventDefault();
			setIsFocused(false);
		}
	};

	return (
		<div
			ref={containerRef}
			className={`relative w-full min-w-0 ${className}`}
			data-testid="settings-search-container"
		>
			<DenteInput
				ref={inputRef}
				value={query}
				onChange={(e) => setQuery(e.target.value)}
				onFocus={() => setIsFocused(true)}
				onKeyDown={handleInputKeyDown}
				onClear={() => {
					setQuery("");
					inputRef.current?.focus();
				}}
				placeholder={
					isMobile
						? "Поиск настроек..."
						: "Поиск: касса, чеки, копии, голос"
				}
				aria-label="Поиск по всем настройкам"
				data-testid="settings-search-input"
				leftIcon={<Search className="w-4 h-4 shrink-0" aria-hidden="true" />}
				rightSlot={
					query.length === 0 ? (
						<kbd className="hidden sm:inline-flex items-center justify-center h-5 px-1.5 rounded border border-[var(--line)] bg-[var(--paper)] text-[11px] font-mono text-[var(--ink-muted)] mr-1">
							/
						</kbd>
					) : undefined
				}
			/>

			{isOpen ? (
				<div
					role="listbox"
					aria-label="Найденные настройки"
					data-testid="settings-search-results"
					className="absolute right-0 w-full sm:w-[540px] max-w-[calc(100vw-32px)] top-full mt-1.5 z-40 rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] shadow-xl max-h-80 overflow-y-auto p-1.5"
				>
					{results.length === 0 ? (
						<div className="px-3 py-5 text-center text-sm text-[var(--ink-muted)]">
							По запросу «{query.trim()}» настройки не найдены
						</div>
					) : (
						<div className="flex flex-col gap-1">
							{results.map((item, idx) => {
								const isActive = idx === activeIndex;
								const sectionLabel =
									SECTION_TITLE_BY_ID.get(item.definition.section) ??
									item.definition.section;
								return (
									<DenteButton
										key={item.definition.key}
										type="button"
										variant="ghost"
										role="option"
										aria-selected={isActive}
										multiline={true}
										data-testid={`settings-search-option-${item.definition.key}`}
										onMouseEnter={() => setActiveIndex(idx)}
										onClick={() => selectResult(item.definition)}
										className={[
											"w-full h-auto text-left px-3 py-2 min-h-[44px] rounded-lg border-0 justify-between gap-3",
											isActive
												? "bg-[var(--paper-soft)] text-[var(--ink)] ring-1 ring-[var(--primary)]/30"
												: "bg-transparent text-[var(--ink)] hover:bg-[var(--paper-soft)]",
										].join(" ")}
									>
										<span className="flex items-center justify-between gap-3 w-full">
											<span className="min-w-0 flex-1">
												<span className="block text-sm font-medium text-[var(--ink)] leading-snug">
													{item.definition.titleRu}
												</span>
												<span className="block text-xs font-normal text-[var(--ink-muted)] truncate">
													{sectionLabel} · {item.definition.subsection}
												</span>
											</span>
											<span className="flex items-center gap-2 shrink-0">
												<DenteBadge tone="neutral">
													{MATCH_FIELD_LABELS[item.matchedIn]}
												</DenteBadge>
												{isActive ? (
													<CornerDownLeft
														className="w-3.5 h-3.5 text-[var(--primary)] shrink-0"
														aria-hidden="true"
													/>
												) : null}
											</span>
										</span>
									</DenteButton>
								);
							})}
						</div>
					)}
				</div>
			) : null}
		</div>
	);
};
