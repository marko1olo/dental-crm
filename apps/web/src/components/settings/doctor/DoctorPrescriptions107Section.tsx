/**
 * apps/web/src/components/settings/doctor/DoctorPrescriptions107Section.tsx
 *
 * Шаблоны рецептов с латинскими сигнатурами и защитой от передозировки:
 * Амоксиклав, Цифран СТ, Найз, Дексалгин, Супрастин, Хлоргексидин 0.05%.
 * Decomposed strictly <= 120 lines following Mandate 8b.
 */

import { Pill } from "lucide-react";
import React, { useState } from "react";
import {
	FAVORITE_MEDICATION_OPTIONS,
	type FavoriteMedicationOption,
	useDoctorPreferencesStore,
} from "../../../store/doctorPreferencesStore";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard, DenteButton } from "../../ui";
import { DoctorPrescriptions107Card } from "./DoctorPrescriptions107Card";
import { DoctorPrescriptions107Grid } from "./DoctorPrescriptions107Grid";

const CATEGORIES = [
	{ id: "all", label: "Все" },
	{ id: "antibiotic", label: "Антибиотики" },
	{ id: "nsaid", label: "НПВП" },
	{ id: "antiseptic", label: "Антисептики" },
	{ id: "antihistamine", label: "Противоотечные" },
] as const;

export function DoctorPrescriptions107Section() {
	const preferences = useDoctorPreferencesStore((s) => s.preferences);
	const updatePreferences = useDoctorPreferencesStore((s) => s.updatePreferences);

	const [activeCategoryFilter, setActiveCategoryFilter] = useState<string>("all");
	const [selectedMedId, setSelectedMedId] = useState<string>("amoxiclav_875_125");

	const favoriteIds = preferences.favoriteMedicationIds || [];

	const handleToggleFavorite = (id: string) => {
		const next = favoriteIds.includes(id) ? favoriteIds.filter((item) => item !== id) : [...favoriteIds, id];
		updatePreferences({ favoriteMedicationIds: next });
		const med = FAVORITE_MEDICATION_OPTIONS.find((m) => m.id === id);
		showToast(favoriteIds.includes(id) ? `${med?.tradeName || id} удален из избранного` : `${med?.tradeName || id} добавлен в избранные`, "info");
	};

	const filteredMedications = FAVORITE_MEDICATION_OPTIONS.filter((m) => activeCategoryFilter === "all" || m.category === activeCategoryFilter);
	const currentMed: FavoriteMedicationOption | undefined =
		FAVORITE_MEDICATION_OPTIONS.find((m) => m.id === selectedMedId) ?? FAVORITE_MEDICATION_OPTIONS[0];
	if (!currentMed) return null;

	const handleCopyLatin = () => {
		void copyToClinicClipboard(currentMed.rpLatin).then((copied) => {
			showToast(
				copied
					? `Рецепт на латыни для «${currentMed.tradeName}» скопирован`
					: "Не удалось скопировать пропись рецепта",
				copied ? "success" : "warning",
			);
		});
	};

	return (
		<div className="p-4 sm:p-5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-4" data-testid="doctor-prescriptions-107-section">
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
				<div className="flex items-center gap-2.5">
					<div className="w-9 h-9 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Pill size={18} />
					</div>
					<div>
						<h4 className="font-extrabold text-sm sm:text-base text-[var(--ink)] m-0">Шаблоны рецептурных бланков</h4>
						<p className="text-xs text-[var(--muted)] m-0 mt-0.5">Латинские прописи (Rp.), суточные лимиты, курсы и противопоказания</p>
					</div>
				</div>

				<div className="flex items-center gap-1.5 flex-wrap">
					{CATEGORIES.map((cat) => {
						const isActive = activeCategoryFilter === cat.id;
						return (
							<DenteButton
								key={cat.id}
								type="button"
								size="sm"
								variant="secondary"
								aria-pressed={isActive}
								onClick={() => setActiveCategoryFilter(cat.id)}
								className={
									isActive
										? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-bold"
										: "text-[var(--muted)]"
								}
							>
								{cat.label}
							</DenteButton>
						);
					})}
				</div>
			</div>

			<DoctorPrescriptions107Grid medications={filteredMedications} selectedMedId={selectedMedId} onSelectMedId={setSelectedMedId} favoriteIds={favoriteIds} onToggleFavorite={handleToggleFavorite} />
			<DoctorPrescriptions107Card currentMed={currentMed} onCopyLatin={handleCopyLatin} />
		</div>
	);
}
