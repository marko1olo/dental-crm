/**
 * DENTE Dental CRM — Lead Form Contact Fields (Name, Phone, Source)
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import type { Lead } from "../../../store/leadsStore";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";

interface LeadFormContactFieldsProps {
	editForm: Partial<Lead>;
	setEditForm: React.Dispatch<React.SetStateAction<Partial<Lead>>>;
	fieldStyle: React.CSSProperties;
	rowStyle: React.CSSProperties;
	borderColor: string;
}

const QUICK_SOURCES = ["Яндекс Карты", "2ГИС", "Сайт", "Рекомендация", "Прямой звонок"] as const;

export const LeadFormContactFields: React.FC<LeadFormContactFieldsProps> = ({
	editForm,
	setEditForm,
	rowStyle,
}) => {
	return (
		<>
			<div style={rowStyle}>
				<DenteInput
					id="edit-lead-name"
					label="Имя пациента / лида"
					type="text"
					value={editForm.name || ""}
					onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
					placeholder="Иван Иванов"
					required
				/>
			</div>
			<div style={rowStyle}>
				<DenteInput
					id="edit-lead-phone"
					label="Телефон"
					type="tel"
					value={editForm.phone || ""}
					onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
					placeholder="+7 (999) 123-45-67"
				/>
			</div>
			<div style={rowStyle}>
				<DenteInput
					id="edit-lead-source"
					label="Источник (откуда пришёл)"
					type="text"
					value={editForm.source || ""}
					onChange={(e) => setEditForm({ ...editForm, source: e.target.value })}
					placeholder="Яндекс Карты, 2ГИС, сайт, рекомендация"
				/>
				<div className="flex gap-1.5 flex-wrap mt-0.5">
					{QUICK_SOURCES.map((src) => {
						const active = editForm.source === src;
						return (
							<DenteButton
								key={src}
								variant="secondary"
								size="sm"
								onClick={() => setEditForm((prev) => ({ ...prev, source: src }))}
								className={
									active
										? "sm:!h-6 sm:!min-h-[24px] !px-2 text-[11px] !bg-[var(--primary-soft)] !text-[var(--primary-text)] !border-[var(--primary)]"
										: "sm:!h-6 sm:!min-h-[24px] !px-2 text-[11px]"
								}
							>
								{src}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</>
	);
};
