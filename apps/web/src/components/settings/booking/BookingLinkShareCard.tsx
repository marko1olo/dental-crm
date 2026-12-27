import { CLINIC_SLUG_REGEX } from "@dental/shared";
import { ChevronDown, Code, Copy, ExternalLink, Globe } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard, DenteButton, DenteTextarea } from "../../ui";

interface Props {
	bookingUrl: string;
	clinicName: string;
	publicSlug?: string | null | undefined;
}

const RAW_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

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
	return bookingUrl.replace(RAW_UUID_RE, cleanSlug);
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

export const BookingLinkShareCard: React.FC<Props> = ({
	bookingUrl,
	clinicName,
	publicSlug,
}) => {
	const [showEmbedCode, setShowEmbedCode] = useState(false);
	const effectiveUrl = resolveShareableBookingUrl(bookingUrl, publicSlug);
	const displayPreviewUrl = formatBookingLinkPreview(bookingUrl, clinicName, publicSlug);
	const hasRawUuidInUrl = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(effectiveUrl);

	const handleCopy = () => {
		void copyToClinicClipboard(effectiveUrl).then((copied) => {
			showToast(
				copied ? "Ссылка на онлайн-запись скопирована" : "Не удалось скопировать ссылку на онлайн-запись",
				copied ? "success" : "warning",
			);
		});
	};

	const iframeCode = `<iframe src="${effectiveUrl}" title="Онлайн-запись" width="100%" height="700" loading="lazy" style="border: 0; border-radius: 16px;"></iframe>`;

	const handleCopyEmbed = () => {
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
					<Globe size={18} className="text-[var(--teal)]" />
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
					<div
						role="region"
						aria-label="Статус ссылки на онлайн-запись"
						data-testid="booking-share-url-display"
						className="w-full min-w-0 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs leading-relaxed text-[var(--ink)]"
					>
						Прямая ссылка готова
					</div>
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
						<DenteTextarea
							aria-label="Код виджета для вставки на сайт"
							readOnly
							rows={3}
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
					</div>
				)}
			</div>
		</div>
	);
};
