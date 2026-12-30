import { CLINIC_SLUG_REGEX, escapeHtml } from "@dental/shared";
import { ChevronDown, Code, Copy, ExternalLink, Globe } from "lucide-react";
import React, { useState } from "react";
import { EMBED_BOOKING_PORTAL_PATH } from "../../../lib/publicPortalRoute";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard, DenteButton, DenteCheckbox, DenteTextarea } from "../../ui";

interface Props {
	bookingUrl: string;
	clinicName: string;
	publicSlug?: string | null | undefined;
}

const RAW_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const RAW_UUID_GLOBAL_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const RESERVED_ROUTE_SEGMENTS = new Set([
	"booking",
	"book",
	"portal",
	"public",
	"embed",
	"p",
	"tgapp",
	"kiosk",
	"checkin",
	"cabinet",
	"patient",
]);

export const EMBED_RESIZE_MIN_HEIGHT_PX = 320;
export const EMBED_RESIZE_MAX_HEIGHT_PX = 4000;

/**
 * Replaces the raw organization UUID with a verified server-registered clinic slug.
 * Never fabricates an unregistered transliterated slug that would 404 when copied.
 */
export function resolveShareableBookingUrl(
	bookingUrl: string,
	publicSlug?: string | null,
): string {
	const cleanSlug = publicSlug?.trim().toLowerCase() ?? "";
	if (!cleanSlug || !CLINIC_SLUG_REGEX.test(cleanSlug)) {
		return bookingUrl;
	}
	return bookingUrl.replace(RAW_UUID_GLOBAL_RE, cleanSlug);
}

/**
 * Formats the booking link consistently with the copied URL (no preview-vs-clipboard mismatch).
 */
export function formatBookingLinkPreview(
	bookingUrl: string,
	_clinicName: string,
	publicSlug?: string | null,
): string {
	return resolveShareableBookingUrl(bookingUrl, publicSlug);
}

function parseSafeHttpOrigin(rawUrl: string): URL | null {
	const trimmed = rawUrl.trim();
	if (!trimmed) return null;
	if (typeof URL.canParse === "function" && !URL.canParse(trimmed)) {
		return null;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
			return null;
		}
		return parsed;
	} catch (err: unknown) {
		clientLogger.warn("[BookingLinkShareCard] Invalid embed URL", err);
		return null;
	}
}

function extractTrailingSegment(parsed: URL): string {
	const hashPath = parsed.hash ? parsed.hash.replace(/^#/, "").split(/[?#]/, 1)[0] ?? "" : "";
	const sourcePath = hashPath || parsed.pathname;
	const segments = sourcePath.split("/").filter(Boolean);
	const last = segments[segments.length - 1] ?? "";
	if (last.toLowerCase() === "booking" && segments.length >= 2) {
		return segments[segments.length - 2] ?? "";
	}
	return last;
}

/**
 * Builds the canonical chromeless iframe URL:
 * - `/embed/:slug/booking` when a verified active clinic slug is available (or present in URL)
 * - `/embed/booking/:orgId` when only the organization UUID is available
 * Returns "" when no safe HTTP(S) URL or clinic identifier can be resolved.
 */
export function resolveEmbedBookingUrl(
	bookingUrl: string,
	publicSlug?: string | null,
): string {
	const parsed = parseSafeHttpOrigin(bookingUrl);
	if (!parsed) return "";

	const base = `${parsed.origin}${EMBED_BOOKING_PORTAL_PATH}`;
	const cleanSlug = publicSlug?.trim().toLowerCase() ?? "";
	if (cleanSlug && CLINIC_SLUG_REGEX.test(cleanSlug)) {
		return `${base}${encodeURIComponent(cleanSlug)}/booking`;
	}

	const uuidMatch = RAW_UUID_RE.exec(bookingUrl);
	if (uuidMatch?.[0]) {
		return `${base}booking/${encodeURIComponent(uuidMatch[0])}`;
	}

	const trailing = extractTrailingSegment(parsed).trim().toLowerCase();
	if (trailing && !RESERVED_ROUTE_SEGMENTS.has(trailing) && CLINIC_SLUG_REGEX.test(trailing)) {
		return `${base}${encodeURIComponent(trailing)}/booking`;
	}

	return "";
}

function serializeScriptLiteral(value: string): string {
	return JSON.stringify(value)
		.replace(/</g, "\\u003c")
		.replace(/>/g, "\\u003e")
		.replace(/&/g, "\\u0026")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

function buildEmbedFrameId(embedUrl: string): string {
	const parsed = parseSafeHttpOrigin(embedUrl);
	const rawKey = parsed ? extractTrailingSegment(parsed).toLowerCase() : "";
	const safeKey = rawKey.replace(/[^a-z0-9_-]/g, "").slice(0, 48);
	return safeKey ? `dente-booking-${safeKey}` : "dente-booking-frame";
}

/**
 * Generates an optional DENTE_EMBED_RESIZE listener script.
 * Enforces exact event.origin match, frame.contentWindow source check,
 * numeric height validation, and clamp [320..4000] px with zero eval/XSS.
 */
export function buildEmbedResizeListenerScript(frameId: string, expectedOrigin: string): string {
	const parsedOrigin = parseSafeHttpOrigin(expectedOrigin);
	if (!parsedOrigin) return "";
	const safeFrameId = serializeScriptLiteral(frameId);
	const safeOrigin = serializeScriptLiteral(parsedOrigin.origin);
	return `<script>(function(){var f=document.getElementById(${safeFrameId});if(!f)return;var o=${safeOrigin};window.addEventListener("message",function(e){if(e.origin!==o||e.source!==f.contentWindow)return;var d=e.data;if(!d||typeof d!=="object"||d.type!=="DENTE_EMBED_RESIZE")return;if(typeof d.height!=="number"||!Number.isFinite(d.height))return;var h=Math.max(${EMBED_RESIZE_MIN_HEIGHT_PX},Math.min(${EMBED_RESIZE_MAX_HEIGHT_PX},Math.round(d.height)));f.style.height=h+"px";},false);})();</script>`;
}

export function buildBookingEmbedSnippet(options: {
	readonly bookingUrl: string;
	readonly publicSlug?: string | null | undefined;
	readonly includeAutoResize?: boolean | undefined;
}): { readonly embedUrl: string; readonly frameId: string; readonly html: string } {
	const embedUrl = resolveEmbedBookingUrl(options.bookingUrl, options.publicSlug);
	if (!embedUrl) {
		return { embedUrl: "", frameId: "", html: "" };
	}
	const parsed = parseSafeHttpOrigin(embedUrl);
	if (!parsed) {
		return { embedUrl: "", frameId: "", html: "" };
	}
	const frameId = buildEmbedFrameId(embedUrl);
	const iframeHtml = `<iframe id="${escapeHtml(frameId)}" src="${escapeHtml(embedUrl)}" title="Онлайн-запись" width="100%" height="700" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" style="border: 0; border-radius: 16px;"></iframe>`;
	if (!options.includeAutoResize) {
		return { embedUrl, frameId, html: iframeHtml };
	}
	const listener = buildEmbedResizeListenerScript(frameId, parsed.origin);
	return {
		embedUrl,
		frameId,
		html: listener ? `${iframeHtml}\n${listener}` : iframeHtml,
	};
}

export const BookingLinkShareCard: React.FC<Props> = ({
	bookingUrl,
	clinicName,
	publicSlug,
}) => {
	const [showEmbedCode, setShowEmbedCode] = useState(false);
	const [includeAutoResize, setIncludeAutoResize] = useState(false);
	const effectiveUrl = resolveShareableBookingUrl(bookingUrl, publicSlug);
	const displayPreviewUrl = formatBookingLinkPreview(bookingUrl, clinicName, publicSlug);
	const hasRawUuidInUrl = RAW_UUID_RE.test(effectiveUrl);
	const embedSnippet = buildBookingEmbedSnippet({
		bookingUrl,
		publicSlug,
		includeAutoResize,
	});
	const iframeCode = embedSnippet.html;

	const handleCopy = () => {
		void copyToClinicClipboard(effectiveUrl).then((copied) => {
			showToast(
				copied ? "Ссылка на онлайн-запись скопирована" : "Не удалось скопировать ссылку на онлайн-запись",
				copied ? "success" : "warning",
			);
		});
	};

	const handleCopyEmbed = () => {
		if (!iframeCode) return;
		void copyToClinicClipboard(iframeCode).then((copied) => {
			showToast(
				copied ? "HTML-код виджета скопирован" : "Не удалось скопировать HTML-код виджета",
				copied ? "success" : "warning",
			);
		});
	};

	return (
		<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-card)] space-y-3">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<Globe size={18} className="text-[var(--teal-text)]" />
					<h4 className="m-0 text-sm font-semibold text-[var(--ink)]">Ссылка на онлайн-запись</h4>
				</div>
				<div className="flex items-center gap-1.5">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleCopy}
						className="px-3 text-xs font-medium gap-1 max-md:min-h-[44px] max-md:h-11 max-md:px-3.5 max-md:text-sm max-md:rounded-xl"
						leftIcon={<Copy size={13} className="shrink-0" />}
					>
						<span>Копировать</span>
					</DenteButton>
					<a
						href={effectiveUrl}
						target="_blank"
						rel="noopener noreferrer"
						className="h-8 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer no-underline transition-colors max-md:min-h-[44px] max-md:h-11 max-md:px-3.5 max-md:text-sm max-md:rounded-xl"
					>
						<ExternalLink size={13} className="shrink-0" />
						<span>Открыть</span>
					</a>
				</div>
			</div>

			{hasRawUuidInUrl ? (
				<div className="space-y-1.5 pb-2">
					<p
						data-testid="booking-share-url-display"
						className="m-0 text-xs leading-relaxed text-[var(--ink-muted)]"
					>
						Прямая ссылка готова
					</p>
					<p className="m-0 text-[11px] leading-relaxed text-[var(--ink-muted)]">
						Короткий адрес появится, когда зададите имя клиники для витрины. Пока копируется прямая ссылка.
					</p>
					<details className="group text-xs text-[var(--ink-muted)] overflow-hidden">
						<summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none py-0.5 flex w-fit items-center gap-1 hover:text-[var(--ink)] max-md:min-h-[44px]">
							<ChevronDown size={13} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
							<span>Показать полный адрес</span>
						</summary>
						<div
							data-testid="booking-share-full-url"
							className="mt-1.5 w-full min-w-0 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs font-mono leading-relaxed text-[var(--ink)] break-all select-all"
						>
							{effectiveUrl}
						</div>
					</details>
				</div>
			) : (
				<div className="pb-2">
					<div
						role="region"
						aria-label="Ссылка на онлайн-запись"
						data-testid="booking-share-url-display"
						className="w-full min-w-0 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs font-mono leading-relaxed text-[var(--ink)] break-all select-all"
					>
						{displayPreviewUrl}
					</div>
				</div>
			)}

			<div className="mt-3 pt-3 border-t border-[var(--line-subtle)]">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={() => setShowEmbedCode(!showEmbedCode)}
					className="h-auto min-h-0 px-1 py-0.5 text-xs text-[var(--primary-text)] hover:underline gap-1 max-sm:min-h-[44px]"
					title="Получить код виджета для сайта и Яндекс.Карт"
					leftIcon={<Code size={13} className="shrink-0" />}
				>
					<span>{showEmbedCode ? "Скрыть код для сайта" : "Код для сайта"}</span>
				</DenteButton>
				{showEmbedCode && (
					<div className="mt-2 space-y-2">
						{iframeCode ? (
							<>
								<p className="m-0 text-[11px] leading-relaxed text-[var(--ink-muted)]">
									Вставьте код в блок HTML на вашем сайте — откроется чистое окно записи без меню программы.
								</p>
								<DenteCheckbox
									checked={includeAutoResize}
									onCheckedChange={setIncludeAutoResize}
									label="Автоподстройка высоты окна"
									data-testid="booking-embed-autoresize-checkbox"
								/>
								<DenteTextarea
									aria-label="Код виджета для вставки на сайт"
									data-testid="booking-embed-snippet-textarea"
									readOnly
									rows={includeAutoResize ? 6 : 3}
									value={iframeCode}
									className="text-[11px] font-mono resize-none select-all"
								/>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={handleCopyEmbed}
									className="px-3 text-xs font-medium gap-1"
									leftIcon={<Copy size={13} className="shrink-0" />}
								>
									<span>Скопировать код</span>
								</DenteButton>
							</>
						) : (
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								Сначала сохраните профиль клиники — после этого здесь появится код для сайта.
							</p>
						)}
					</div>
				)}
			</div>
		</div>
	);
};
