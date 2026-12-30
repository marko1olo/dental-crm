import {
	buildGoogleCalendarSubscriptionUrl,
	buildYandexCalendarSubscriptionUrl,
} from "@dental/shared";
import {
	Check,
	CheckCircle2,
	Copy,
	ExternalLink,
	Globe,
	Lock,
	Smartphone,
} from "lucide-react";
import React from "react";
import { DenteButton, DenteInput } from "../../ui";

export interface CalendarFeedData {
	doctorId: string;
	doctorName: string;
	feedUrl: string;
	webcalUrl: string | null;
	tokenVersion: number;
	tokenCreatedAt?: string | null;
}

export interface DoctorCalendarSyncLinksProps {
	feedData: CalendarFeedData;
	copiedKey: "feed" | "webcal" | null;
	onCopy: (text: string, key: "feed" | "webcal") => void;
}

export interface CalendarSubscriptionLinks {
	readonly fullFeedUrl: string;
	readonly webcalUrl: string | null;
	readonly yandexUrl: string | null;
	readonly googleUrl: string | null;
	readonly usesRelativeFallback: boolean;
}

export function resolveSafeCalendarSubscriptionLinks(
	feedData: Pick<CalendarFeedData, "feedUrl" | "webcalUrl">,
	browserOrigin: string,
): CalendarSubscriptionLinks {
	const rawFeedPath = feedData.feedUrl.trim();
	const serverWebcal =
		typeof feedData.webcalUrl === "string" &&
		/^webcal:\/\/[^/\s]+/i.test(feedData.webcalUrl.trim())
			? feedData.webcalUrl.trim()
			: null;

	const cleanBrowserOrigin =
		/^https?:\/\/[^/\s]+$/i.test(browserOrigin.trim())
			? browserOrigin.trim().replace(/\/+$/, "")
			: "";

	const serverHttpOrigin = serverWebcal
		? serverWebcal.replace(/^webcal:\/\//i, "https://").match(/^https?:\/\/[^/\s]+/i)?.[0] ?? ""
		: "";

	// When the server returned webcalUrl: null (untrusted/unconfigured public origin),
	// keep external subscription deep-links disabled instead of minting webcal:// from
	// an untrusted window.location.origin (e.g. localhost or spoofed host).
	if (serverWebcal) {
		const baseOrigin = serverHttpOrigin || cleanBrowserOrigin;
		const fullFeedUrl =
			/^https?:\/\//i.test(rawFeedPath)
				? rawFeedPath
				: baseOrigin
					? `${baseOrigin}${rawFeedPath.startsWith("/") ? rawFeedPath : `/${rawFeedPath}`}`
					: rawFeedPath;
		return {
			fullFeedUrl,
			webcalUrl: serverWebcal,
			yandexUrl: baseOrigin
				? buildYandexCalendarSubscriptionUrl(rawFeedPath, baseOrigin)
				: null,
			googleUrl: baseOrigin
				? buildGoogleCalendarSubscriptionUrl(rawFeedPath, baseOrigin)
				: null,
			usesRelativeFallback: false,
		};
	}

	const isExplicitHttpFeed = /^https?:\/\//i.test(rawFeedPath);
	const fullFeedUrl = isExplicitHttpFeed
		? rawFeedPath
		: cleanBrowserOrigin
			? `${cleanBrowserOrigin}${rawFeedPath.startsWith("/") ? rawFeedPath : `/${rawFeedPath}`}`
			: rawFeedPath;
	return {
		fullFeedUrl,
		webcalUrl: null,
		yandexUrl: null,
		googleUrl: null,
		usesRelativeFallback: !isExplicitHttpFeed,
	};
}

export function DoctorCalendarSyncLinks({
	feedData,
	copiedKey,
	onCopy,
}: DoctorCalendarSyncLinksProps) {
	const origin = typeof window !== "undefined" ? window.location.origin : "";
	const {
		fullFeedUrl,
		webcalUrl,
		yandexUrl,
		googleUrl,
		usesRelativeFallback,
	} = resolveSafeCalendarSubscriptionLinks(feedData, origin);
	const copyTarget = webcalUrl ?? fullFeedUrl;

	return (
		<div className="space-y-4">
			<div>
				<div className="flex items-center justify-between mb-1.5">
					<label
						htmlFor="calendar-feed-url-input"
						className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5"
					>
						<Lock className="w-3.5 h-3.5 text-[var(--warning)]" />
						<span>
							{webcalUrl
								? "Персональная ссылка подписки (iCalendar / webcal)"
								: "Персональная ссылка расписания (.ics)"}
						</span>
					</label>
					<span className="text-[10px] font-mono text-[var(--ink-muted)] bg-[var(--paper-soft)] px-2 py-0.5 rounded-md border border-[var(--line)]">
						Версия ключа: v{feedData.tokenVersion}
					</span>
				</div>
				<div className="flex gap-2 items-center">
					<DenteInput
						id="calendar-feed-url-input"
						type="text"
						readOnly
						value={copyTarget}
						containerClassName="flex-1"
						className="font-mono text-xs select-all"
						data-testid="calendar-feed-url-input"
					/>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={() => onCopy(copyTarget, "feed")}
						leftIcon={
							copiedKey === "feed" ? (
								<Check className="w-4 h-4" />
							) : (
								<Copy className="w-4 h-4" />
							)
						}
						data-testid="copy-calendar-link-btn"
					>
						{copiedKey === "feed" ? "Скопировано" : "Копировать"}
					</DenteButton>
				</div>
				{usesRelativeFallback && (
					<p
						className="m-0 mt-1.5 text-xs text-[var(--ink-muted)]"
						data-testid="calendar-public-origin-hint"
					>
						Внешний адрес клиники ещё не настроен — откройте или скопируйте ссылку подписки вручную.
					</p>
				)}
			</div>

			{webcalUrl && yandexUrl && googleUrl ? (
				<div>
					<div className="text-xs font-semibold text-[var(--ink-muted)] mb-2">
						Быстрое подключение календаря
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
						<a
							href={yandexUrl}
							target="_blank"
							rel="noopener noreferrer"
							className="p-3 rounded-2xl border border-red-500/20 bg-red-500/5 hover:bg-red-500/10 text-red-700 dark:text-red-300 flex flex-col items-center justify-center gap-1 text-center transition-all group"
						>
							<div className="flex items-center gap-1.5 font-bold text-xs">
								<span>Яндекс Календарь</span>
								<ExternalLink className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
							</div>
							<span className="text-[10px] text-[var(--muted,#64748b)]">
								Добавить подписку
							</span>
						</a>

						<a
							href={webcalUrl}
							className="p-3 rounded-2xl border border-sky-500/20 bg-sky-500/5 hover:bg-sky-500/10 text-sky-700 dark:text-sky-300 flex flex-col items-center justify-center gap-1 text-center transition-all group"
						>
							<div className="flex items-center gap-1.5 font-bold text-xs">
								<Smartphone className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
								<span>Apple Calendar</span>
							</div>
							<span className="text-[10px] text-[var(--muted,#64748b)]">
								iPhone, iPad, Mac
							</span>
						</a>

						<a
							href={googleUrl}
							target="_blank"
							rel="noopener noreferrer"
							className="p-3 rounded-2xl border border-blue-500/20 bg-blue-500/5 hover:bg-blue-500/10 text-blue-700 dark:text-blue-300 flex flex-col items-center justify-center gap-1 text-center transition-all group"
						>
							<div className="flex items-center gap-1.5 font-bold text-xs">
								<Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
								<span>Google Календарь</span>
							</div>
							<span className="text-[10px] text-[var(--muted,#64748b)]">
								Веб и Android
							</span>
						</a>
					</div>
				</div>
			) : null}

			<div className="p-3.5 rounded-2xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] text-xs text-[var(--ink)] space-y-2">
				<div className="font-bold flex items-center gap-1.5 text-xs text-[var(--ink)]">
					<CheckCircle2 className="w-4 h-4 text-[var(--teal-text)]" />
					<span>Как это работает:</span>
				</div>
				<ul className="list-disc list-inside space-y-1 text-[11px] text-[var(--muted,#64748b)]">
					<li>Календарь автоматически синхронизируется каждые 15 минут.</li>
					<li>Переносы, отмены и новые записи обновляются автоматически.</li>
					<li>События содержат напоминания за 15 минут до начала приёма.</li>
				</ul>
			</div>
		</div>
	);
}
