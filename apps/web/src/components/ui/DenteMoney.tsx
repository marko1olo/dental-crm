import React from "react";
import {
	formatKopecksRu,
	formatKopecksToRub,
	RU_MONEY_MINUS,
	toExactKopecks,
} from "@dental/shared";
import "./uiPrimitives.css";

export type DenteMoneySize = "xs" | "sm" | "md" | "hero";
export type DenteMoneyEmphasize = "default" | "positive" | "debt" | "muted";

export interface DenteMoneyProps {
	/** Strictly integer kopecks (BIGINT/number). null/undefined renders "—", never "0 ₽". */
	readonly kopecks: number | bigint | null | undefined;
	readonly showSign?: boolean | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly emphasize?: DenteMoneyEmphasize | undefined;
	readonly size?: DenteMoneySize | undefined;
	readonly align?: "left" | "right" | undefined;
	readonly className?: string | undefined;
}

const SIZE_CLASSES: Readonly<Record<DenteMoneySize, string>> = {
	xs: "text-xs leading-4",
	sm: "text-[13px] leading-[18px]",
	md: "text-sm leading-5 font-semibold",
	hero: "text-[32px] leading-[38px] font-bold tracking-[-0.025em]",
};

const EMPHASIZE_CLASSES: Readonly<Record<DenteMoneyEmphasize, string>> = {
	default: "text-[var(--ink)]",
	positive: "text-[var(--ok-fg)]",
	debt: "text-[var(--bad-fg)]",
	muted: "text-[var(--ink-muted)]",
};

function formatDisplayAmount(
	kopecks: number | bigint | null | undefined,
	showSign: boolean,
	showKopecks: boolean,
): string {
	if (kopecks === null || kopecks === undefined) {
		return "—";
	}

	if (typeof kopecks === "number" && (!Number.isFinite(kopecks) || Number.isNaN(kopecks))) {
		return "—";
	}

	const isPositive = typeof kopecks === "bigint" ? kopecks > 0n : kopecks > 0;
	const exact = typeof kopecks === "bigint" ? kopecks : toExactKopecks(Math.round(kopecks));
	const formatted =
		typeof exact === "bigint" ? formatKopecksToRub(exact) : formatKopecksRu(exact);

	const normalized = showKopecks
		? formatted
		: formatted.replace(/,00(?=\u00a0?₽)/, "");

	if (showSign && isPositive && !normalized.startsWith(RU_MONEY_MINUS)) {
		return `+${normalized}`;
	}

	return normalized;
}

/**
 * Canonical money renderer for DENTE CRM (Mandates 8bm & 8bi).
 * Formats integer kopecks strictly via @dental/shared money engine without float division,
 * and renders "—" for null/undefined instead of misleading "0 ₽".
 */
export const DenteMoney: React.FC<DenteMoneyProps> = ({
	kopecks,
	showSign = false,
	showKopecks = false,
	emphasize = "default",
	size = "md",
	align = "right",
	className = "",
}) => {
	const display = formatDisplayAmount(kopecks, showSign, showKopecks);

	return (
		<span
			className={[
				"dente-money font-mono tabular-nums whitespace-nowrap",
				align === "right" ? "text-right" : "text-left",
				SIZE_CLASSES[size],
				EMPHASIZE_CLASSES[emphasize],
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			{display}
		</span>
	);
};
