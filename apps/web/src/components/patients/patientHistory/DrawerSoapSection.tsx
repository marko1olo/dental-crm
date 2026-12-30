import React from "react";
import { CheckCircle2, Clock, Sparkles, Stethoscope, User } from "lucide-react";
import type { ClinicalVisitItem } from "./types";

interface DrawerSoapSectionProps {
	visit: ClinicalVisitItem;
}

export const DrawerSoapSection: React.FC<DrawerSoapSectionProps> = ({ visit }) => {
	return (
		<div className="space-y-3">
			<div className="clinical-diary-card">
				<div className="clinical-diary-title">
					<Clock className="w-3 h-3 text-[var(--warn-fg)]" />
					<span>Жалобы</span>
				</div>
				<div className="clinical-diary-body">{visit.complaints || "Активных жалоб не предъявляет."}</div>
			</div>

			{visit.anamnesis && (
				<div className="clinical-diary-card">
					<div className="clinical-diary-title">
						<User className="w-3 h-3 text-[var(--info-fg)]" />
						<span>Анамнез заболевания и жизни</span>
					</div>
					<div className="clinical-diary-body">{visit.anamnesis}</div>
				</div>
			)}

			<div className="clinical-diary-card">
				<div className="clinical-diary-title">
					<Stethoscope className="w-3 h-3 text-[var(--teal-text)]" />
					<span>Объективно</span>
				</div>
				<div className="clinical-diary-body">
					{visit.statusLocalis || "Слизистая оболочка интактна, десна без признаков воспаления."}
				</div>
			</div>

			<div className="clinical-diary-card">
				<div className="clinical-diary-title">
					<Sparkles className="w-3 h-3 text-[var(--primary-text)]" />
					<span>Лечение и манипуляции</span>
				</div>
				<div className="clinical-diary-body font-normal">
					{visit.treatmentProtocol || "Проведено плановое терапевтическое лечение."}
				</div>
			</div>

			{visit.recommendations && (
				<div className="clinical-diary-card">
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
