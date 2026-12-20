import React, { useState } from "react";
import {
	generateUuidV7,
	type BactericidalDeviceType,
	type CreateBactericidalEquipmentDto,
} from "@dental/shared";
import { showToast } from "../../GlobalToast";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";

export function useNewEquipmentForm({
	onSuccess,
}: {
	onSuccess: () => void;
}) {
	const [newRoomName, setNewRoomName] = useState("Кабинет терапевтической стоматологии №1");
	const [newRoomVolume, setNewRoomVolume] = useState<number>(45.0);
	const [newDeviceBrand, setNewDeviceBrand] = useState("Дезар-4 (ОРУБн-3-3-«КРОНТ»)");
	const [newSerialNumber, setNewSerialNumber] = useState("DZ-004812");
	const [newDeviceType, setNewDeviceType] = useState<BactericidalDeviceType>("recirculator_closed");
	const [newMaxHours, setNewMaxHours] = useState<number>(8000);
	const [submitting, setSubmitting] = useState(false);

	const handleAddEquipment = async (e: React.FormEvent) => {
		e.preventDefault();
		if (submitting) return;
		try {
			setSubmitting(true);
			const payload: CreateBactericidalEquipmentDto = {
				roomName: newRoomName,
				roomVolumeM3: Number(newRoomVolume),
				deviceBrand: newDeviceBrand,
				serialNumber: newSerialNumber,
				deviceType: newDeviceType,
				maxLampHours: Number(newMaxHours),
			};
			const res = await fetch("/api/registers/bactericidal/equipments", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify(payload),
			});
			if (res.ok) {
				showToast("Облучатель/рециркулятор успешно поставлен на учет", "success");
				onSuccess();
			} else {
				let message = "Ошибка при регистрации прибора";
				try {
					const rawErr: unknown = await res.json();
					const errPayload = unwrapApiEnvelope(rawErr);
					const fallbackMsg =
						isPlainRecord(errPayload) && typeof errPayload.message === "string" && errPayload.message.trim()
							? errPayload.message.trim()
							: message;
					message = extractErrorMessageFromPayload(rawErr, fallbackMsg, res.status);
				} catch (parseErr) {
					clientLogger.warn("useNewEquipmentForm error body parse failed", parseErr);
				}
				clientLogger.warn("useNewEquipmentForm request rejected", { status: res.status });
				showToast(message, "error");
			}
		} catch (err) {
			clientLogger.warn("useNewEquipmentForm failed", err);
			showToast("Сетевая ошибка", "error");
		} finally {
			setSubmitting(false);
		}
	};

	return {
		newRoomName, setNewRoomName,
		newRoomVolume, setNewRoomVolume,
		newDeviceBrand, setNewDeviceBrand,
		newSerialNumber, setNewSerialNumber,
		newDeviceType, setNewDeviceType,
		newMaxHours, setNewMaxHours,
		handleAddEquipment,
		isSubmitting: submitting,
	};
}
