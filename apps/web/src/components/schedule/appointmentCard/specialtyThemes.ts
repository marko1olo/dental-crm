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
			badgeClass: "bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-500/30",
			label: "Хирургия",
		};
	}
	if (s.includes("orthodont") || s.includes("ортодонт") || s.includes("брекет") || s.includes("элайнер")) {
		return {
			specialtyKey: "orthodontist",
			cardBgClass: "bg-emerald-500/10 dark:bg-emerald-950/30",
			borderClass: "border-emerald-500/30 dark:border-emerald-500/40",
			textClass: "text-emerald-900 dark:text-emerald-200",
			badgeClass: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30",
			label: "Ортодонтия",
		};
	}
	if (s.includes("hygien") || s.includes("гигиен") || s.includes("periodont") || s.includes("пародонт") || s.includes("чистк")) {
		return {
			specialtyKey: "hygienist",
			cardBgClass: "bg-teal-500/10 dark:bg-teal-950/30",
			borderClass: "border-teal-500/30 dark:border-teal-500/40",
			textClass: "text-teal-900 dark:text-teal-200",
			badgeClass: "bg-teal-500/15 text-teal-800 dark:text-teal-200 border-teal-500/30",
			label: "Гигиена",
		};
	}
	if (s.includes("pediatr") || s.includes("детск")) {
		return {
			specialtyKey: "pediatric",
			cardBgClass: "bg-amber-500/10 dark:bg-amber-950/30",
			borderClass: "border-amber-500/30 dark:border-amber-500/40",
			textClass: "text-amber-900 dark:text-amber-200",
			badgeClass: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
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
		return `${base} bg-amber-50/70 dark:bg-amber-950/25 hover:bg-amber-50 dark:hover:bg-amber-950/35 border-l-amber-500`;
	}
	if (isCito) {
		return `${base} bg-rose-50/65 dark:bg-rose-950/25 hover:bg-rose-50 dark:hover:bg-rose-950/35 border-l-rose-500`;
	}
	if (isAppointmentInChair(status)) {
		return `${base} bg-teal-50/65 dark:bg-teal-950/30 hover:bg-teal-50 dark:hover:bg-teal-950/40 border-l-[var(--primary,#0d9488)]`;
	}
	const s = String(status || "").toLowerCase();
	if (s === "arrived" || s === "in_clinic" || s === "waiting") {
		return `${base} bg-amber-50/55 dark:bg-amber-950/20 hover:bg-amber-50/85 dark:hover:bg-amber-950/30 border-l-amber-500`;
	}
	if (s === "completed") {
		return `${base} bg-[var(--paper-soft)]/80 hover:bg-[var(--paper-soft)] border-l-slate-400 text-[var(--ink-soft,var(--ink))]`;
	}
	if (s === "cancelled" || s === "no_show") {
		return "bg-[var(--paper-soft)] border border-[var(--line)] border-l-[3px] border-l-slate-300 dark:border-l-slate-600 text-[var(--muted)] opacity-75";
	}
	if (s === "confirmed") {
		return `${base} bg-emerald-50/45 dark:bg-emerald-950/20 hover:bg-emerald-50/75 dark:hover:bg-emerald-950/30 border-l-emerald-500`;
	}
	return `${base} bg-[var(--paper)] hover:bg-[var(--paper-soft)]/70 border-l-sky-500`;
}
