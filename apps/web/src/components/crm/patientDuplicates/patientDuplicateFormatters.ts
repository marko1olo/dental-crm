import { formatKopecksToRub } from "@dental/shared";

/** Дата рождения в человеческом виде: «10.01.1970», а не «1970-01-10». */
export function formatBirthDate(value: string | null | undefined): string {
	if (!value) return "Дата рождения не указана";
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
	if (isoMatch) {
		return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
	}
	return value;
}

/** Баланс пациента в рублях из копеек с явной подписью долга или переплаты. */
export function formatDuplicateBalanceLabel(balanceKopecks: number | undefined): {
	readonly text: string;
	readonly tone: "debt" | "credit" | "zero";
} {
	const value = typeof balanceKopecks === "number" && Number.isFinite(balanceKopecks) ? balanceKopecks : 0;
	if (value < 0) {
		return { text: `Долг ${formatKopecksToRub(Math.abs(value))}`, tone: "debt" };
	}
	if (value > 0) {
		return { text: `Аванс ${formatKopecksToRub(value)}`, tone: "credit" };
	}
	return { text: formatKopecksToRub(0), tone: "zero" };
}
