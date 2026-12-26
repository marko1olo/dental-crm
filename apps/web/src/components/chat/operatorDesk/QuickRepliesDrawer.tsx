import React, { useState } from "react";
import { ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { CLINICAL_QUICK_REPLIES } from "./constants";

export interface QuickRepliesDrawerProps {
	onSelectReply: (text: string) => void;
}

export function QuickRepliesDrawer({ onSelectReply }: QuickRepliesDrawerProps) {
	const [mobileExpanded, setMobileExpanded] = useState(false);

	return (
		<div className="px-3 py-1.5 border-t border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
			<div className="md:hidden flex items-center">
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => setMobileExpanded((prev) => !prev)}
					className="min-h-[44px] whitespace-nowrap shrink-0"
					leftIcon={<Sparkles size={13} className="text-[var(--ink-muted)]" aria-hidden="true" />}
					rightIcon={
						mobileExpanded ? (
							<ChevronUp size={13} className="text-[var(--ink-muted)]" aria-hidden="true" />
						) : (
							<ChevronDown size={13} className="text-[var(--ink-muted)]" aria-hidden="true" />
						)
					}
					aria-expanded={mobileExpanded}
					data-testid="mobile-quick-replies-toggle"
				>
					{`Шаблоны (${CLINICAL_QUICK_REPLIES.length})`}
				</DenteButton>
			</div>

			<div
				className={`${
					mobileExpanded ? "flex mt-1.5" : "hidden"
				} md:flex flex-nowrap md:flex-wrap overflow-x-auto no-scrollbar items-center gap-1.5`}
			>
				<span className="hidden md:flex text-xs font-medium text-[var(--muted)] shrink-0 items-center gap-1 mr-0.5">
					<Sparkles size={12} className="text-[var(--ink-muted)]" aria-hidden="true" />
					<span>Шаблоны:</span>
				</span>
				{CLINICAL_QUICK_REPLIES.map((tpl) => (
					<DenteButton
						key={tpl.label}
						variant="secondary"
						size="sm"
						type="button"
						onClick={() => {
							onSelectReply(tpl.text);
							setMobileExpanded(false);
						}}
						className="shrink-0 whitespace-nowrap max-md:min-h-[44px]"
						title={tpl.text}
					>
						{tpl.label}
					</DenteButton>
				))}
			</div>
		</div>
	);
}
