import { Code, Copy, ExternalLink, Globe } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard, DenteButton, DenteInput, DenteTextarea } from "../../ui";

interface Props {
	bookingUrl: string;
	clinicName: string;
}

const RAW_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const CYRILLIC_SLUG_MAP: Readonly<Record<string, string>> = {
	а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
	и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
	с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
	ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

function toClinicSlug(clinicName: string): string {
	const transliterated = clinicName
		.trim()
		.toLowerCase()
		.split("")
		.map((ch) => CYRILLIC_SLUG_MAP[ch] ?? ch)
		.join("")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return transliterated || "clinic";
}

/**
 * Formats a clean human-readable preview of the public booking URL without exposing raw UUIDs.
 */
export function formatBookingLinkPreview(bookingUrl: string, clinicName: string): string {
	const slug = toClinicSlug(clinicName);
	return bookingUrl.replace(RAW_UUID_RE, slug);
}

export const BookingLinkShareCard: React.FC<Props> = ({ bookingUrl, clinicName }) => {
	const [showEmbedCode, setShowEmbedCode] = useState(false);
	const displayPreviewUrl = formatBookingLinkPreview(bookingUrl, clinicName);

	const handleCopy = () => {
		void copyToClinicClipboard(bookingUrl).then((copied) => {
			showToast(
				copied ? "Ссылка на онлайн-запись скопирована" : "Не удалось скопировать ссылку на онлайн-запись",
				copied ? "success" : "warning",
			);
		});
	};

	const iframeCode = `<iframe src="${bookingUrl}" width="100%" height="700" frameborder="0" style="border-radius: 16px;"></iframe>`;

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
						className="px-3 text-xs font-medium gap-1"
						leftIcon={<Copy size={13} className="shrink-0" />}
					>
						<span>Копировать</span>
					</DenteButton>
					<a
						href={bookingUrl}
						target="_blank"
						rel="noopener noreferrer"
						className="h-8 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer no-underline transition-colors max-md:min-h-[44px] max-md:h-11 max-md:px-3.5 max-md:text-sm max-md:rounded-xl"
					>
						<ExternalLink size={13} className="shrink-0" />
						<span>Открыть</span>
					</a>
				</div>
			</div>

			<DenteInput
				type="text"
				aria-label="Ссылка на онлайн-запись"
				readOnly
				value={displayPreviewUrl}
				className="font-mono select-all"
			/>

			<div className="pt-2 border-t border-[var(--line-subtle)]">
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
