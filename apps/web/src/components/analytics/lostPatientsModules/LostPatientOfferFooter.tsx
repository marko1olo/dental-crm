import React from "react";
import { sanitizeTelHref } from "@dental/shared";
import { Check, Copy, MessageSquare, Phone } from "lucide-react";
import type { PersonalizedOfferResult } from "../analyticsWidgetData.js";
import type { LostPatientRow } from "./lostPatientTypes";
import { DenteButton } from "../../ui";

interface OfferFooterProps {
	readonly patient: LostPatientRow;
	readonly activeOffer: PersonalizedOfferResult;
	readonly copiedText: boolean;
	readonly onCopy: () => void;
	readonly onClose: () => void;
}

export function LostPatientOfferFooter({
	patient,
	activeOffer,
	copiedText,
	onCopy,
	onClose,
}: OfferFooterProps) {
	const telHref = sanitizeTelHref(patient.phone);
	return (
		<div className="flex items-center justify-between gap-2 flex-wrap w-full">
			<div className="flex items-center gap-2">
				<a
					href={`https://wa.me/${patient.phone?.replace(/\D/g, "")}?text=${encodeURIComponent(activeOffer.messageText)}`}
					target="_blank"
					rel="noopener noreferrer"
					className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold bg-[var(--primary)] text-[var(--primary-fg)] hover:bg-[var(--primary-hover)] shadow-xs"
				>
					<MessageSquare className="w-3.5 h-3.5" />
					<span>WhatsApp</span>
				</a>

				{telHref ? (
					<a
						href={telHref}
						className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] hover:bg-[var(--paper-soft)] shadow-xs"
					>
						<Phone className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						<span>Позвонить</span>
					</a>
				) : null}
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onCopy}
					clinicalAutonomy
					leftIcon={
						copiedText ? (
							<Check className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						) : (
							<Copy className="w-3.5 h-3.5" />
						)
					}
				>
					{copiedText ? "Скопировано!" : "Скопировать текст"}
				</DenteButton>
				<DenteButton variant="ghost" size="sm" onClick={onClose} clinicalAutonomy>
					Закрыть
				</DenteButton>
			</div>
		</div>
	);
}
