import React from "react";
import { Scan } from "lucide-react";
import { DenteButton } from "../../ui";
import { showToast } from "../../GlobalToast";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { usePatientStore } from "../../../store/patientStore";

export function DiagnosticsMenuSection({
	appointmentPatient,
	appointmentPatientName,
	onClose,
}: {
	appointmentPatient: { id?: string | null | undefined } | null | undefined;
	appointmentPatientName: string;
	onClose: () => void;
}) {
	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-t border-[var(--line)] mt-1 pt-1">
				Диагностика
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-left text-[var(--ink)] hover:bg-[var(--teal-soft)] hover:text-[var(--primary-text)]"
				role="menuitem"
				data-testid="appointment-open-cbct-radiology-btn"
				leftIcon={<Scan size={14} className="text-[var(--teal-text)] shrink-0" />}
				onClick={() => {
					onClose();
					if (appointmentPatient?.id) {
						usePatientStore.getState().setSelectedPatientId(appointmentPatient.id);
					}
					navigateClinicHash({
						view: "imaging",
						...(appointmentPatient?.id ? { patientId: appointmentPatient.id } : {}),
						preserveParams: true,
					});
					showToast(`Открыты снимки и КТ пациента ${appointmentPatientName}`, "info");
				}}
				title="Открыть рентген и 3D КТ (Клавиша X)"
			>
				КТ / Рентген снимки <span className="font-mono text-[10px] opacity-70">X</span>
			</DenteButton>
		</>
	);
}
