import type { DoctorSpecialtyTheme } from "./types";
import { isAppointmentInChair } from "./statusHelpers";

/**
 * Resolves doctor specialty clinical theme (WCAG AAA pastel differentiation).
 */
export function getDoctorSpecialtyTheme(rawSpecialty?: string | null): DoctorSpecialtyTheme | null {
	if (!rawSpecialty) return null;
	const s = rawSpecialty.toLowerCase().trim();

	if (s.includes("therap") || s.includes("терап") || s.includes("лечен")) {
		return {
			specialtyKey: "therapist",
			cardBgClass: "bg-indigo-500/10 dark:bg-indigo-950/30",
			borderClass: "border-indigo-500/30 dark:border-indigo-500/40",
			textClass: "text-indigo-900 dark:text-indigo-200",
			badgeClass: "bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-500/30",
			label: "Терапия",
		};
	}
	if (s.includes("orthoped") || s.includes("ортопед") || s.includes("протез")) {
		return {
			specialtyKey: "orthopedist",
			cardBgClass: "bg-purple-500/10 dark:bg-purple-950/30",
			borderClass: "border-purple-500/30 dark:border-purple-500/40",
			textClass: "text-purple-900 dark:text-purple-200",
			badgeClass: "bg-purple-500/15 text-purple-800 dark:text-purple-300 border-purple-500/30",
			label: "Ортопедия",
		};
	}
	if (s.includes("surg") || s.includes("хирург") || s.includes("implant") || s.includes("имплант") || s.includes("удал")) {
		return {
			specialtyKey: "surgeon",
			cardBgClass: "bg-rose-500/10 dark:bg-rose-950/30",
			borderClass: "border-rose-500/30 dark:border-rose-500/40",
			textClass: "text-rose-900 dark:text-rose-200",
			badgeClass: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
			label: "Хирургия",
		};
	}
	if (s.includes("orthodont") || s.includes("ортодонт") || s.includes("брекет") || s.includes("элайнер")) {
		return {
			specialtyKey: "orthodontist",
			cardBgClass: "bg-emerald-500/10 dark:bg-emerald-950/30",
			borderClass: "border-emerald-500/30 dark:border-emerald-500/40",
			textClass: "text-emerald-900 dark:text-emerald-200",
			badgeClass: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
			label: "Ортодонтия",
		};
	}
	if (s.includes("hygien") || s.includes("гигиен") || s.includes("periodont") || s.includes("пародонт") || s.includes("чистк")) {
		return {
			specialtyKey: "hygienist",
			cardBgClass: "bg-[var(--teal-surface)]",
			borderClass: "border-[var(--teal-border)]",
			textClass: "text-[var(--primary-text)]",
			badgeClass: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]",
			label: "Гигиена",
		};
	}
	if (s.includes("pediatr") || s.includes("детск")) {
		return {
			specialtyKey: "pediatric",
			cardBgClass: "bg-amber-500/10 dark:bg-amber-950/30",
			borderClass: "border-amber-500/30 dark:border-amber-500/40",
			textClass: "text-amber-900 dark:text-amber-200",
			badgeClass: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
			label: "Детская",
		};
	}
	return null;
}

/**
 * Resolves container classes for Grid appointment card based on status, theme, collision, and CITO.
 */
export function getGridAppointmentCardContainerClasses(
	status: string | undefined | null,
	options: {
		collision?: boolean;
		isCito?: boolean;
		docTheme?: DoctorSpecialtyTheme | null;
	} = {},
): string {
	const { collision, isCito } = options;
	const base =
		"border border-[var(--line)] border-l-[3px] text-[var(--ink)] shadow-[0_1px_2px_rgba(15,23,42,0.05)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.35)]";
	if (collision) {
		return `${base} bg-[var(--warn-bg)] hover:border-[var(--warn-border)] border-l-[var(--warn-fg)]`;
	}
	if (isCito) {
		return `${base} bg-[var(--bad-bg)] hover:border-[var(--bad-line)] border-l-[var(--bad-fg)]`;
	}
	if (isAppointmentInChair(status)) {
		return `${base} bg-[var(--teal-surface)] hover:bg-[var(--teal-soft)] border-l-[var(--primary)]`;
	}
	const s = String(status || "").toLowerCase();
	if (s === "arrived" || s === "in_clinic" || s === "waiting") {
		return `${base} bg-[var(--warn-bg)] hover:border-[var(--warn-border)] border-l-amber-500`;
	}
	if (s === "completed") {
		return `${base} bg-[var(--paper-soft)] hover:bg-[var(--paper-soft)] border-l-[var(--line-strong)] text-[var(--ink-2)]`;
	}
	if (s === "cancelled" || s === "no_show") {
		return "bg-[var(--paper-soft)] border border-[var(--line)] border-l-[3px] border-l-[var(--line-strong)] text-[var(--muted)] opacity-75";
	}
	if (s === "confirmed") {
		return `${base} bg-[var(--ok-bg)] hover:border-[var(--ok-border)] border-l-[var(--ok-fg)]`;
	}
	return `${base} bg-[var(--paper)] hover:bg-[var(--paper-soft)] border-l-[var(--info-fg)]`;
}
