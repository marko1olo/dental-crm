import { AlertTriangle, ExternalLink, Phone } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { PotentialDuplicateItem } from "../patientSearch";

export interface PatientPotentialDuplicatesListProps {
	readonly potentialDuplicates: readonly PotentialDuplicateItem[];
	readonly onSelectExistingPatient: (id: string) => void;
}

export function PatientPotentialDuplicatesList({
	potentialDuplicates,
	onSelectExistingPatient,
}: PatientPotentialDuplicatesListProps) {
	if (potentialDuplicates.length === 0) return null;

	return (
		<div
			className="p-3 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-fg)]/70 text-[var(--warn-fg)] text-xs space-y-2 mt-2"
			data-testid="create-patient-duplicate-warning"
		>
			<div className="flex items-start gap-2">
				<AlertTriangle size={16} className="text-current shrink-0 mt-0.5" />
				<div className="space-y-0.5">
					<p className="font-bold m-0">Похожий пациент уже зарегистрирован:</p>
					<p className="m-0 text-[var(--ink-2)]">
						Чтобы не создавать дубль, откройте существующую карту:
					</p>
				</div>
			</div>
			<div className="space-y-1.5 pl-6">
				{potentialDuplicates.map((item) => {
					const p = item.patient;
					const reasonLabel =
						item.duplicateReason === "both"
							? "ФИО и Телефон"
							: item.duplicateReason === "phone"
								? "Совпадение по телефону"
								: item.duplicateReason === "fuzzy_name"
									? `Похожее ФИО (${item.score}%)`
									: "Совпадение по ФИО";

					return (
						<div
							key={p.id}
							className="w-full p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--warn-fg)]/50 hover:border-[var(--warn-fg)] transition-colors flex items-center justify-between gap-2.5 flex-wrap sm:flex-nowrap"
						>
							<div className="min-w-0 flex-1">
								<div className="flex items-center gap-1.5 flex-wrap">
									<span className="font-bold text-[var(--ink)] break-words text-xs">
										{item.fullNameHighlights.map((part, pIdx) =>
											part.isMatch ? (
												<mark key={pIdx} className="bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/50 rounded px-0.5 font-extrabold">
													{part.text}
												</mark>
											) : (
												<span key={pIdx}>{part.text}</span>
											),
										)}
									</span>
									<span
										className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/60 shrink-0"
										data-testid="duplicate-reason-badge"
									>
										{reasonLabel}
									</span>
								</div>
								<div className="text-[11px] text-[var(--muted)] flex items-center gap-2 mt-0.5 flex-wrap">
									{p.phone && (
										<span className="font-mono flex items-center gap-1">
											<Phone size={10} className="shrink-0 opacity-70" />
											<span>
												{item.phoneHighlights.map((part, pIdx) =>
													part.isMatch ? (
														<mark
															key={pIdx}
															className="bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/50 rounded px-0.5 font-extrabold"
														>
															{part.text}
														</mark>
													) : (
														<span key={pIdx}>{part.text}</span>
													),
												)}
											</span>
										</span>
									)}
									{p.birthDate && <span>д.р. {p.birthDate}</span>}
								</div>
							</div>
							<div className="flex items-center gap-1.5 shrink-0">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onSelectExistingPatient(p.id)}
									className="px-2.5 md:h-8 md:min-h-[30px] max-md:min-h-[44px] max-md:h-11 rounded-md text-xs font-semibold text-[var(--primary-text)] shadow-sm"
									data-testid="select-existing-patient-btn"
									title="Выбрать эту карту и закрыть форму создания"
								>
									Выбрать эту карту
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => {
										window.open(`/patients?id=${p.id}`, "_blank", "noopener,noreferrer");
									}}
									className="p-0 rounded-md text-[var(--muted)] hover:text-[var(--ink)] min-h-[30px] min-w-[30px] h-7.5 w-7.5 max-md:min-h-[44px] max-md:h-11 max-md:min-w-[44px] max-md:w-11"
									title="Открыть карту в новом окне"
									aria-label="Открыть карту в новом окне"
								>
									<ExternalLink size={13} />
								</DenteButton>
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}
