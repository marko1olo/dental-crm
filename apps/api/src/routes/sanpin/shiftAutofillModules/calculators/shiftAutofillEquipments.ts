export function getDefaultBactericidalEquipments(organizationId: string) {
	return [
		{
			organizationId,
			roomName: "Терапевтический кабинет №1",
			roomAreaM2: "18.00",
			roomVolumeM3: "54.00",
			deviceBrand: "Бактерицидный рециркулятор №1",
			serialNumber: "",
			deviceType: "recirculator_closed" as const,
			lampType: "TUV 15W",
			lampCount: 3,
			maxLampHours: 9000,
			totalOperatingHours: "0.00",
			isCommissioned: true,
		},
		{
			organizationId,
			roomName: "ЦСО (Стерилизационная)",
			roomAreaM2: "12.00",
			roomVolumeM3: "36.00",
			deviceBrand: "Бактерицидный рециркулятор №2",
			serialNumber: "",
			deviceType: "recirculator_closed" as const,
			lampType: "TUV 15W",
			lampCount: 5,
			maxLampHours: 9000,
			totalOperatingHours: "0.00",
			isCommissioned: true,
		},
	];
}

export function getDefaultTemperatureHumidityEquipments(organizationId: string) {
	return [
		{
			organizationId,
			name: "Фармацевтический холодильник №1",
			location: "Кабинет №1 (хранение анестетиков)",
			equipmentType: "refrigerator_cold" as const,
			meterDeviceName: "Электронный термометр",
			meterSerialNumber: null,
			targetTempMinCelsius: "2.00",
			targetTempMaxCelsius: "8.00",
			isActive: true,
		},
		{
			organizationId,
			name: "Психрометрический гигрометр",
			location: "ЦСО (Стерилизационная)",
			equipmentType: "storage_room" as const,
			meterDeviceName: "Психрометрический гигрометр",
			meterSerialNumber: null,
			targetTempMinCelsius: "18.00",
			targetTempMaxCelsius: "25.00",
			targetHumidityMinPercent: "30.00",
			targetHumidityMaxPercent: "60.00",
			isActive: true,
		},
	];
}
