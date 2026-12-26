import type { ComponentType } from "react";
import { AlertOctagon, Receipt, Save, Scan } from "lucide-react";
import type { ProceduralSignalType } from "../../../../services/audio/clinicalProceduralAudio.js";

export interface SignalDescriptor {
	title: string;
	freq: string;
	desc: string;
	icon: ComponentType<{ className?: string }>;
}

export const SIGNAL_LABELS: Record<ProceduralSignalType, SignalDescriptor> = {
	scanner_beep: {
		title: "Считывание маркировки",
		freq: "Двойной тон",
		desc: "Подтверждает сканирование маркировки препаратов или браслета пациента.",
		icon: Scan,
	},
	cashier_kaching: {
		title: "Печать кассового чека",
		freq: "Короткий звон",
		desc: "Подтверждает оплату картой, по QR-коду или отправку чека.",
		icon: Receipt,
	},
	autosave_whisper: {
		title: "Фоновое автосохранение",
		freq: "Тихий сигнал",
		desc: "Тихо подтверждает сохранение черновика без отвлечения врача.",
		icon: Save,
	},
	somatic_danger_chord: {
		title: "Клинический стоп-фактор",
		freq: "Тревожный аккорд",
		desc: "Предупреждает об аллергии на анестетики или противопоказаниях в карте.",
		icon: AlertOctagon,
	},
};
