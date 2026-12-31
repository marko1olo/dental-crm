/**
 * DENTE Dental CRM — Central Island: Unified Command Hub / Search (Layer 4)
 * 
 * Mandate 8d (Apple HIG / Studio Clinical Standard), Mandate 8e (Doctor Autonomy)
 * 1-click & Ctrl+K Omnibar Spotlight trigger with Voice Search & Command Routing.
 */

import React, { useCallback } from "react";
import { Mic, Search } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { useTranslation } from "../../i18n";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { useAppStore } from "../../store/appStore";
import type { AppView } from "../../utils/routeUtils";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { navigateClinicHash } from "../../router/hashRouteBus";

export function WorkspaceTopBarCommandHub() {
	const { t } = useTranslation("nav");
	const handleOpenCommandHud = useCallback((initialQuery?: string) => {
		useAppStore.getState().setOmnibarOpen(true);
		if (typeof window !== "undefined") {
			emitClinicEvent("ui:open-command-hud", initialQuery ? { query: initialQuery } : undefined);
		}
	}, []);

	const routeVoiceCommand = useCallback((rawText: string) => {
		const text = rawText.trim().toLowerCase();
		if (!text) return;

		const navMap: Record<string, AppView> = {
			"касса": "finance",
			"кассу": "finance",
			"оплата": "finance",
			"чеки": "finance",
			"расписание": "schedule",
			"календарь": "schedule",
			"пациенты": "patients",
			"пациентов": "patients",
			"картотека": "patients",
			"планы": "pipeline",
			"план": "pipeline",
			"снимки": "imaging",
			"снимок": "imaging",
			"рентген": "imaging",
			"кт": "imaging",
			"прием": "visit",
			"приём": "visit",
			"визит": "visit",
			"документы": "documents",
			"договор": "documents",
			"склад": "inventory",
			"материалы": "inventory",
			"сканер": "scanner",
			"честный знак": "scanner",
			"лаборатория": "lab",
			"наряды": "lab",
			"лиды": "leads",
			"онлайн-запись": "leads",
			"аналитика": "analytics",
			"отчеты": "analytics",
			"отчёты": "analytics",
			"настройки": "settings",
			"cashbox": "finance",
			"billing": "finance",
			"schedule": "schedule",
			"patients": "patients",
			"plans": "pipeline",
			"imaging": "imaging",
			"visit": "visit",
			"documents": "documents",
			"inventory": "inventory",
			"lab": "lab",
			"analytics": "analytics",
			"settings": "settings",
		};

		for (const [trigger, view] of Object.entries(navMap)) {
			const escaped = trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const triggerPattern = new RegExp(`(?<![0-9A-Za-zА-Яа-яЁё])${escaped}(?![0-9A-Za-zА-Яа-яЁё])`, "i");
			if (triggerPattern.test(text)) {
				useAppStore.getState().setCurrentView(view);
				navigateClinicHash({ view, preserveParams: true });
				return;
			}
		}

		// Поиск пациента или номер зуба: "найди Иванова", "пациент Петров", "зуб 46"
		const cleanQuery = text
			.replace(/^(найди|найти|пациент|пациента|открой|открыть|поиск)\s+/i, "")
			.trim();

		handleOpenCommandHud(cleanQuery || text);
	}, [handleOpenCommandHud]);

	const {
		isRecording,
		audioLevel,
		toggleDictation,
	} = useUnifiedDictation({
		context: "general",
		onResult: (text) => {
			if (!text.trim()) return;
			routeVoiceCommand(text);
		},
	});

	const handleMicClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		void toggleDictation();
	};

	return (
		<div className="topbar-command-hub flex-initial w-auto sm:w-[132px] md:w-[144px] min-[1380px]:w-[180px] 2xl:w-[248px] min-w-[44px] sm:min-w-[120px] min-[1380px]:min-w-[144px] max-w-[300px] shrink-0 2xl:mx-auto flex items-center gap-1.5 z-10">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				id="topbar-command-hud-btn"
				data-testid="topbar-command-hud-btn"
				onClick={() => handleOpenCommandHud()}
				className="flex-1 min-w-0 max-sm:flex-none max-sm:w-11 max-sm:min-w-[44px] max-sm:px-0 max-sm:gap-0 max-sm:justify-center justify-start sm:justify-between px-2.5 sm:px-3 bg-[var(--paper-soft)] hover:bg-[var(--paper)] hover:border-[var(--primary)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
				title={t("nav.topbarCommandTitle")}
				aria-label={t("nav.topbarCommandAria")}
				leftIcon={<Search size={14} className="text-[var(--primary)] shrink-0 opacity-80" aria-hidden="true" />}
				rightIcon={
					<kbd className="topbar-kbd-shortcut hidden min-[1560px]:inline-flex items-center text-[11px] font-mono font-medium px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)] shrink-0">
						Ctrl+K
					</kbd>
				}
			>
				<span className="topbar-cmd-label hidden sm:inline 2xl:hidden text-xs text-[var(--ink-muted)] font-medium whitespace-nowrap">
					{t("nav.topbarCommandSearchShort")}
				</span>
				<span className="topbar-cmd-label hidden 2xl:inline text-xs text-[var(--ink-muted)] font-medium whitespace-nowrap">
					{t("nav.topbarCommandSearch")}
				</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant={isRecording ? "destructive" : "secondary"}
				size="sm"
				onClick={handleMicClick}
				className={`btn-header-voice-search shrink-0 max-sm:hidden ${
					isRecording
						? "animate-pulse"
						: "bg-[var(--paper-soft)] hover:bg-[var(--paper)] hover:border-[var(--primary)] text-[var(--primary)]"
				}`}
				data-testid="btn-header-voice-search"
				title={isRecording ? t("nav.topbarVoiceStop") : t("nav.topbarVoiceStart")}
				aria-label={isRecording ? t("nav.topbarVoiceStop") : t("nav.topbarVoiceStart")}
				style={
					isRecording && audioLevel > 0.05
						? { transform: `scale(${1 + Math.min(audioLevel * 0.25, 0.2)})` }
						: undefined
				}
				leftIcon={<Mic size={14} />}
			/>
		</div>
	);
}
