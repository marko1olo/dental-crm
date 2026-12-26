/**
 * Clinical UI Formatters (Patient Initials, Avatar Palette, Audio Timer & Waveform)
 */

export function formatPatientInitials(fullName: string | null | undefined): string {
	if (!fullName || !fullName.trim()) return "??";
	const letterTokens = fullName
		.trim()
		.split(/\s+/)
		.map((part) => (part.match(/\p{L}/gu) ?? []).join(""))
		.filter((token) => token.length > 0);
	if (letterTokens.length === 0) return "??";
	if (letterTokens.length === 1) {
		return Array.from(letterTokens[0] ?? "").slice(0, 2).join("").toUpperCase();
	}
	const [firstChar = ""] = Array.from(letterTokens[0] ?? "");
	const [secondChar = ""] = Array.from(letterTokens[1] ?? "");
	const combined = `${firstChar}${secondChar}`.toUpperCase();
	return combined || "??";
}

export function getAvatarColor(name: string | null | undefined): {
	bg: string;
	text: string;
	border: string;
} {
	const defaultPalette = {
		bg: "rgba(15, 118, 110, 0.15)",
		text: "#0f766e",
		border: "#14b8a6",
	} as const;
	const palettes = [
		defaultPalette,
		{ bg: "rgba(2, 132, 199, 0.15)", text: "#0284c7", border: "#38bdf8" },
		{ bg: "rgba(99, 102, 241, 0.15)", text: "#6366f1", border: "#818cf8" },
		{ bg: "rgba(168, 85, 247, 0.15)", text: "#a855f7", border: "#c084fc" },
		{ bg: "rgba(236, 72, 153, 0.15)", text: "#ec4899", border: "#f472b6" },
		{ bg: "rgba(245, 158, 11, 0.15)", text: "#d97706", border: "#fbbf24" },
		{ bg: "rgba(168, 85, 247, 0.15)", text: "#059669", border: "#34d399" },
	] as const;

	if (!name) return defaultPalette;
	let hash = 0;
	for (let i = 0; i < name.length; i++) {
		hash = (hash << 5) - hash + name.charCodeAt(i);
		hash |= 0;
	}
	const index = Math.abs(hash) % palettes.length;
	return palettes[index] ?? defaultPalette;
}

export function formatDurationTimer(totalSeconds: number): string {
	if (
		!Number.isFinite(totalSeconds) ||
		Number.isNaN(totalSeconds) ||
		totalSeconds < 0
	) {
		return "00:00";
	}
	const sec = Math.floor(totalSeconds);
	const hours = Math.floor(sec / 3600);
	const minutes = Math.floor((sec % 3600) / 60);
	const remainingSeconds = sec % 60;

	if (hours > 0) {
		return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${remainingSeconds.toString().padStart(2, "0")}`;
	}
	return `${minutes.toString().padStart(2, "0")}:${remainingSeconds.toString().padStart(2, "0")}`;
}

/**
 * Генерирует детерминированную волну-заглушку (Fallback/Placeholder Waveform)
 * для аудиозаписи звонка на время загрузки файла или при отсутствии декодированного AudioBuffer.
 * Служит исключительно визуальным плейсхолдером (Fallback Waveform Placeholder) до загрузки реального потока.
 */
export function generateWaveformFallbackBars(seed: string | null | undefined, count = 48): number[] {
	const barCount = Math.max(1, count);
	const rawSeed = typeof seed === "string" && seed.trim() ? seed.trim() : "dente-telephony-audio-call";

	let hash = 0;
	for (let i = 0; i < rawSeed.length; i++) {
		hash = (hash << 5) - hash + rawSeed.charCodeAt(i);
		hash |= 0;
	}

	const bars: number[] = new Array(barCount);
	const base = 0.35;
	for (let i = 0; i < barCount; i++) {
		// Clean deterministic amplitude fallback distribution without fake sinusoidal speech imitation
		const sampleVal = Math.abs((hash ^ (i * 2654435761)) % 100) / 100;
		const wave = base + sampleVal * 0.45;
		const clamped = Math.max(0.15, Math.min(0.95, wave));
		bars[i] = Math.round(clamped * 100) / 100;
	}
	return bars;
}

export const generateWaveformBars = generateWaveformFallbackBars;
