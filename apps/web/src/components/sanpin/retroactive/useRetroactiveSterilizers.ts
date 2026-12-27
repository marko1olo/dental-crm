import { useState } from "react";
import { POPULAR_STERILIZER_BRAND_PRESETS } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { loadSavedClinicAutoclaves } from "../sanpinCatalogData";
import { fetchSterilizerEquipmentsApi } from "../sterilizerEquipment/sterilizerEquipmentFormApi";

export function useRetroactiveSterilizers() {
	const [sterilizerModel, setSterilizerModel] = useState("");
	const [availableSterilizers, setAvailableSterilizers] = useState<Array<{ id: string; label: string; modelName: string }>>([]);
	const [isEquipmentModalOpen, setIsEquipmentModalOpen] = useState(false);

	const fetchSterilizers = async () => {
		try {
			const data = await fetchSterilizerEquipmentsApi();
			if (data.length > 0) {
				const activeList = data.filter((d) => d.status === "active");
				const mapped = (activeList.length > 0 ? activeList : data).map((d) => {
					const serialPart = d.serialNumber?.trim() ? `, Зав. №${d.serialNumber.trim()}` : "";
					return {
						id: d.id,
						label: `${d.name} (${d.chamberVolumeLiters} л${serialPart})`,
						modelName: d.brandModel || d.name,
					};
				});
				setAvailableSterilizers(mapped);
				if (mapped[0]) setSterilizerModel(mapped[0].modelName);
				return;
			}
		} catch (err) {
			clientLogger.error("Failed to load sterilizers for batch tab", err);
		}

		const organizationId = useAppStore.getState().organizationId ?? useAppStore.getState().dashboard?.clinicSettings?.id ?? null;
		const localDevs = loadSavedClinicAutoclaves(organizationId);
		if (localDevs.length > 0) {
			const mapped = localDevs.map((d) => {
				const serialPart = d.serialNumber?.trim() ? `, Зав. №${d.serialNumber.trim()}` : "";
				return {
					id: d.id,
					label: `${d.brandModelRu} (${d.chamberVolumeLiters} л${serialPart})`,
					modelName: d.brandModelRu,
				};
			});
			setAvailableSterilizers(mapped);
			if (mapped[0]) setSterilizerModel(mapped[0].modelName);
		} else {
			const mapped = POPULAR_STERILIZER_BRAND_PRESETS.map((p) => ({
				id: p.id,
				label: `${p.brandModel} (${p.chamberVolumeLiters} л — ${p.descriptionRu})`,
				modelName: p.brandModel,
			}));
			setAvailableSterilizers(mapped);
			if (mapped[0]) setSterilizerModel(mapped[0].modelName);
		}
	};

	return {
		sterilizerModel, setSterilizerModel,
		availableSterilizers, isEquipmentModalOpen,
		setIsEquipmentModalOpen, fetchSterilizers,
	};
}
