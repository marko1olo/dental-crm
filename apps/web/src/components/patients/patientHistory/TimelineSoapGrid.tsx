import React from "react";
import { CheckCircle2, Clock, Sparkles, Stethoscope } from "lucide-react";
import type { ClinicalVisitItem } from "./types";

interface TimelineSoapGridProps {
	visit: ClinicalVisitItem;
}

export const TimelineSoapGrid: React.FC<TimelineSoapGridProps> = ({ visit }) => {
	return (
		<div className="clinical-diary-grid">
			<div className="clinical-diary-card">
				<div className="clinical-diary-title">
					<Clock className="w-3 h-3 text-[var(--warn-fg)]" />
					<span>Жалобы</span>
				</div>
				<div className="clinical-diary-body">{visit.complaints || "Активных жалоб не предъявляет."}</div>
			</div>

			<div className="clinical-diary-card">
				<div className="clinical-diary-title">
					<Stethoscope className="w-3 h-3 text-[var(--teal-text)]" />
					<span>Объективно</span>
				</div>
				<div className="clinical-diary-body">{visit.statusLocalis || "Слизистая без воспаления, десневой край интактен."}</div>
			</div>

			<div className="clinical-diary-card md:col-span-2">
				<div className="clinical-diary-title">
					<Sparkles className="w-3 h-3 text-[var(--primary-text)]" />
					<span>Лечение и манипуляции</span>
				</div>
				<div className="clinical-diary-body font-normal">
					{visit.treatmentProtocol || "Проведён плановый осмотр."}
				</div>
			</div>

			{visit.recommendations && (
				<div className="clinical-diary-card md:col-span-2">
					<div className="clinical-diary-title">
						<CheckCircle2 className="w-3 h-3 text-[var(--ok-fg)]" />
						<span>Назначения и рекомендации</span>
					</div>
					<div className="clinical-diary-body">{visit.recommendations}</div>
				</div>
			)}
		</div>
	);
};
