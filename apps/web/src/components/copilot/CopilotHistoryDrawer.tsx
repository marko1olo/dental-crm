/**
 * @file CopilotHistoryDrawer.tsx
 * @description Dialog history, date grouping (Сегодня, Вчера, Ранее),
 * message text search, session switcher & pin manager (Mandate 8b <= 300 lines).
 */

import React, { useEffect, useState } from "react";
import {
	ArrowLeft, Calendar, MessageSquare, Pin, Plus, Search, Trash2, User
} from "lucide-react";
import { shiftCalendarDay } from "@dental/shared";
import {
	formatInClinicTz,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { useCopilotStore, type CopilotThread } from "../../store/copilotStore";
import { useAppStore } from "../../store/appStore";
import { DenteButton, DenteInput, ResponsiveModalSurface } from "../ui/index.js";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { fetchRemoteSessions } from "../../store/copilotSessionApi";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import { showToast } from "../GlobalToast";

export interface CopilotHistoryDrawerProps {
	isOpen: boolean;
	embedded?: boolean | undefined;
	onClose: () => void;
	onSelectThread: (threadId: string) => void;
}

function resolveHistoryTimeZone(clinicTimezone?: string | null): string {
	if (clinicTimezone && clinicTimezone.trim().length > 0) {
		return resolveClinicTimeZone(clinicTimezone);
	}
	const runtimeTz =
		typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function"
			? Intl.DateTimeFormat().resolvedOptions().timeZone
			: undefined;
	return resolveClinicTimeZone(runtimeTz);
}

function resolveThreadClinicYmd(rawDate: string, tz: string): string | null {
	const trimmed = rawDate.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		return trimmed;
	}
	const parsed = new Date(trimmed);
	if (!Number.isNaN(parsed.getTime())) {
		return formatInClinicTz(parsed, tz, "YYYY-MM-DD");
	}
	return null;
}

export function getThreadDateCategory(
	thread: {
		id?: string | undefined;
		title?: string | undefined;
		pinned?: boolean | undefined;
		createdAt?: string | undefined;
		updatedAt?: string | undefined;
		updatedAtIso?: string | undefined;
	},
	clinicTimezone?: string | null,
): "pinned" | "today" | "yesterday" | "earlier" {
	if (thread.pinned) return "pinned";
	const tz = resolveHistoryTimeZone(clinicTimezone);
	const now = new Date();
	const todayStr = getClinicTodayYmd(tz, now);
	const yesterdayStr = shiftCalendarDay(todayStr, -1);

	const primaryCandidate = thread.updatedAtIso ?? thread.updatedAt ?? thread.createdAt;
	if (primaryCandidate) {
		const threadDateStr = resolveThreadClinicYmd(primaryCandidate, tz);
		if (threadDateStr === todayStr) return "today";
		if (threadDateStr === yesterdayStr) return "yesterday";
		if (threadDateStr !== null) return "earlier";
		const lower = primaryCandidate.toLowerCase();
		if (/^\d{1,2}:\d{2}/.test(lower)) return "today";
		if (lower.includes("вчера")) return "yesterday";
	}
	if (thread.createdAt && primaryCandidate !== thread.createdAt) {
		const threadDateStr = resolveThreadClinicYmd(thread.createdAt, tz);
		if (threadDateStr === todayStr) return "today";
		if (threadDateStr === yesterdayStr) return "yesterday";
	}
	return "earlier";
}

export function CopilotHistoryDrawer({ isOpen, embedded = false, onClose, onSelectThread }: CopilotHistoryDrawerProps) {
	const clinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const threads = useCopilotStore((s) => s.threads);
	const threadMessages = useCopilotStore((s) => s.threadMessages);
	const activeThreadId = useCopilotStore((s) => s.activeThreadId);
	const searchQuery = useCopilotStore((s) => s.threadSearchQuery);
	const setSearchQuery = useCopilotStore((s) => s.setThreadSearchQuery);
	const createThread = useCopilotStore((s) => s.createThread);
	const deleteThread = useCopilotStore((s) => s.deleteThread);
	const clearThreads = useCopilotStore((s) => s.clearThreads);
	const togglePinThread = useCopilotStore((s) => s.togglePinThread);

	const [isConfirmingClear, setIsConfirmingClear] = useState(false);
	const [remoteThreads, setRemoteThreads] = useState<CopilotThread[]>([]);

	useEffect(() => {
		const trimmed = searchQuery.trim();
		if (!isOpen || isDemoShowcaseMode() || !trimmed) { setRemoteThreads([]); return; }
		let active = true;
		let timer: ReturnType<typeof setTimeout> | null = null;
		let activeAbort: AbortController | null = null;
		const runSearch = () => {
			if (!active || !hasClinicalAuthToken()) return;
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => {
				if (!active || !hasClinicalAuthToken()) return;
				activeAbort?.abort();
				const controller = new AbortController();
				activeAbort = controller;
				void fetchRemoteSessions({ q: trimmed, signal: controller.signal }).then((res) => {
					if (active && !controller.signal.aborted && Array.isArray(res)) setRemoteThreads(res);
				});
			}, 250);
		};
		runSearch();
		window.addEventListener("dente:auth-updated", runSearch);
		window.addEventListener("storage", runSearch);
		return () => {
			active = false;
			if (timer) clearTimeout(timer);
			activeAbort?.abort();
			window.removeEventListener("dente:auth-updated", runSearch);
			window.removeEventListener("storage", runSearch);
		};
	}, [isOpen, searchQuery]);

	useOverlayEscapeStack({
		id: "copilot-history-drawer",
		isOpen: Boolean(isOpen && embedded),
		priority: OVERLAY_PRIORITY.SUB_OVERLAY,
		onClose,
	});

	if (!isOpen) return null;

	const localFiltered = threads.filter((t) => {
		const q = searchQuery.toLowerCase().trim();
		if (!q) return true;
		const inTitle = t.title.toLowerCase().includes(q);
		const inPatient = Boolean(t.patientName && t.patientName.toLowerCase().includes(q));
		const inPreview = Boolean(t.previewText && t.previewText.toLowerCase().includes(q));
		const inMessages = (threadMessages[t.id] || []).some((m) => String(m.text || m.content || "").toLowerCase().includes(q));
		return inTitle || inPatient || inPreview || inMessages;
	});
	const existingIds = new Set(localFiltered.map((t) => t.id));
	const filteredThreads = searchQuery.trim()
		? [...localFiltered, ...remoteThreads.filter((r) => !existingIds.has(r.id))]
		: localFiltered;

	const pinnedThreads = filteredThreads.filter((t) => t.pinned);
	const unpinned = filteredThreads.filter((t) => !t.pinned);
	const todayThreads = unpinned.filter((t) => getThreadDateCategory(t, clinicTimezone) === "today");
	const yesterdayThreads = unpinned.filter((t) => getThreadDateCategory(t, clinicTimezone) === "yesterday");
	const earlierThreads = unpinned.filter((t) => getThreadDateCategory(t, clinicTimezone) === "earlier");

	const handleCreateNew = () => {
		const newId = createThread("", "Клинический диалог");
		onSelectThread(newId);
	};

	const renderThreadCard = (thread: CopilotThread) => {
		const isActive = thread.id === activeThreadId;
		const cardCls = isActive
			? "border-[var(--primary)] bg-[var(--primary-soft)] shadow-xs"
			: "border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)]";
		return (
			<div key={thread.id} className={`p-3 rounded-xl border text-xs transition-all space-y-1.5 ${cardCls}`}>
				<div className="flex items-center justify-between gap-2">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectThread(thread.id)}
						className="h-auto min-h-0 px-0 justify-start font-bold text-[var(--ink)] truncate min-w-0 flex-1 text-left"
					>
						{thread.title}
					</DenteButton>
					<div className="flex items-center gap-0.5 shrink-0">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => togglePinThread(thread.id)}
							className={thread.pinned ? "text-[var(--primary-text)]" : "text-[var(--muted)]"}
							title={thread.pinned ? "Открепить" : "Закрепить"}
							aria-label={thread.pinned ? "Открепить" : "Закрепить"}
							leftIcon={<Pin size={14} className={thread.pinned ? "fill-current" : ""} />}
						/>
						<DenteButton
							type="button"
							variant="destructive-ghost"
							size="sm"
							onClick={() => { deleteThread(thread.id); showToast("Диалог удалён из истории", "info"); }}
							title="Удалить диалог"
							aria-label="Удалить диалог"
							leftIcon={<Trash2 size={14} />}
						/>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					onClick={() => onSelectThread(thread.id)}
					className="h-auto min-h-0 px-0 py-0 justify-start text-left flex-col items-stretch space-y-1.5"
				>
					{thread.previewText && <p className="text-xs text-[var(--muted)] m-0 truncate leading-relaxed">{thread.previewText}</p>}
					<div className="flex items-center justify-between text-xs text-[var(--muted)] pt-1 border-t border-[var(--line)]/50 w-full">
						{thread.patientName ? (
							<span className="flex items-center gap-1 truncate font-medium">
								<User size={10} className="text-[var(--primary-text)] shrink-0" />
								<span>{thread.patientName}</span>
							</span>
						) : <span>Общий приём</span>}
						<span>{thread.updatedAt}</span>
					</div>
				</DenteButton>
			</div>
		);
	};

	const searchBlock = (
		<div className="px-5 py-2.5 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
			<DenteInput
				type="text"
				value={searchQuery}
				onChange={(e) => setSearchQuery(e.target.value)}
				onClear={searchQuery ? () => setSearchQuery("") : undefined}
				leftIcon={<Search size={14} />}
				placeholder="Поиск по диалогам, сообщениям и пациентам..."
				aria-label="Поиск по диалогам"
				className="text-sm sm:text-xs"
			/>
		</div>
	);

	const listBlock = (
		<div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
			{pinnedThreads.length > 0 && (
				<div className="space-y-1.5">
					<div className="text-[10px] font-semibold text-[var(--primary-text)] flex items-center gap-1"><Pin size={10} /><span>Закрепленные</span></div>
					{pinnedThreads.map(renderThreadCard)}
				</div>
			)}
			{todayThreads.length > 0 && (
				<div className="space-y-1.5">
					<div className="text-[10px] font-semibold text-[var(--muted)] flex items-center gap-1 pt-1"><Calendar size={10} /><span>Сегодня</span></div>
					{todayThreads.map(renderThreadCard)}
				</div>
			)}
			{yesterdayThreads.length > 0 && (
				<div className="space-y-1.5">
					<div className="text-[10px] font-semibold text-[var(--muted)] flex items-center gap-1 pt-1"><Calendar size={10} /><span>Вчера</span></div>
					{yesterdayThreads.map(renderThreadCard)}
				</div>
			)}
			{earlierThreads.length > 0 && (
				<div className="space-y-1.5">
					<div className="text-[10px] font-semibold text-[var(--muted)] flex items-center gap-1 pt-1"><Calendar size={10} /><span>Ранее</span></div>
					{earlierThreads.map(renderThreadCard)}
				</div>
			)}
			{filteredThreads.length === 0 && (
				<div className="p-8 text-center text-[var(--muted)] border border-dashed border-[var(--line)] rounded-xl space-y-2">
					<p className="m-0">По запросу ничего не нашлось. Попробуйте другое слово или начните новый диалог.</p>
					<DenteButton type="button" variant="secondary" size="sm" onClick={handleCreateNew} className="max-md:min-h-[44px]">
						Новый диалог
					</DenteButton>
				</div>
			)}
		</div>
	);

	const footerContent = isConfirmingClear ? (
		<div className="flex items-center justify-between w-full gap-2">
			<span className="text-[var(--danger)] font-semibold text-xs">Очистить все диалоги?</span>
			<div className="flex items-center gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setIsConfirmingClear(false)}
				>
					Отмена
				</DenteButton>
				<DenteButton
					type="button"
					variant="destructive"
					size="sm"
					onClick={() => { clearThreads(); setIsConfirmingClear(false); showToast("История диалогов очищена", "info"); }}
				>
					Очистить историю
				</DenteButton>
			</div>
		</div>
	) : (
		<div className="flex items-center justify-between w-full gap-2">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => setIsConfirmingClear(true)}
				className="text-[var(--muted)] hover:text-[var(--danger)]"
			>
				Очистить историю
			</DenteButton>
			<span className="text-xs text-[var(--muted)] whitespace-nowrap">{`Диалогов: ${threads.length}`}</span>
		</div>
	);

	if (embedded) {
		return (
			<div
				className="flex-1 min-h-0 w-full flex flex-col bg-[var(--paper)] text-[var(--ink)] overflow-hidden"
				data-testid="copilot-history-drawer"
			>
				<header className="px-4 sm:px-5 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2 shrink-0">
					<div className="flex items-center gap-2 min-w-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onClose}
							aria-label="Вернуться к диалогу"
							className="copilot-back-btn max-md:[&.dente-ui-btn]:min-h-[46px] max-md:[&.dente-ui-btn]:h-[46px] max-md:[&.dente-ui-btn]:px-4"
							leftIcon={<ArrowLeft size={15} />}
						>
							Назад
						</DenteButton>
						<h3 className="text-sm font-bold text-[var(--ink)] m-0 truncate">История диалогов</h3>
					</div>
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={handleCreateNew}
						leftIcon={<Plus size={14} />}
					>
						Новый диалог
					</DenteButton>
				</header>
				{searchBlock}
				{listBlock}
				<footer className="px-5 py-2.5 max-md:pb-[calc(10px+env(safe-area-inset-bottom,0px))] border-t border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between text-xs shrink-0">
					{footerContent}
				</footer>
			</div>
		);
	}

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="История диалогов"
			subtitle={`Сохранено диалогов: ${threads.length}`}
			size="md"
			testId="copilot-history-drawer"
			headerActions={
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={handleCreateNew}
					leftIcon={<Plus size={14} />}
				>
					Новый диалог
				</DenteButton>
			}
			footer={footerContent}
		>
			<div className="-mx-6 -my-6 max-md:-mx-4 max-md:-my-4 flex flex-col">
				{searchBlock}
				{listBlock}
			</div>
		</ResponsiveModalSurface>
	);
}
