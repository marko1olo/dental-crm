const CATEGORY_MAP: Record<string, { label: string; className: string }> = {
	material: { label: "Материалы", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	materials: { label: "Материалы", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	anesthesia: { label: "Анестезия", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	therapy: { label: "Терапия", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	composite: { label: "Композиты", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	disposables: { label: "Расходники", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	ppe: { label: "Расходники", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	surgery: { label: "Хирургия", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	hygiene: { label: "Гигиена", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	endo: { label: "Эндодонтия", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	endo_file: { label: "Эндодонтия", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	implant: { label: "Имплантаты", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	implant_system: { label: "Имплантаты", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	ortho_archwire: { label: "Ортодонтия", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	prostho_a_silicone: { label: "Ортопедия", className: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]" },
	lab_cad_material: { label: "ЗТЛ", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	consumables: { label: "Расходники", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
	suture: { label: "Шовный матер.", className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" },
};

export function getCategoryBadge(category?: string): { label: string; className: string } {
	if (!category) {
		return { label: "Материалы", className: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)]" };
	}
	const norm = category.toLowerCase().trim();
	if (CATEGORY_MAP[norm]) {
		return CATEGORY_MAP[norm];
	}
	const fallbackLabel = category.trim() || "Материалы";
	return { label: fallbackLabel, className: "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]" };
}
