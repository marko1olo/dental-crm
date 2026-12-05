export interface OrthoZozppCalculationInput {
	totalCoursePriceKopecks: number;
	totalPaidKopecks: number;
	diagnosticsCostKopecks: number;
	manufacturedHardwareCostKopecks: number;
	labActsIncurredKopecks?: number | undefined;
	completedActivationsCount: number;
	activationUnitPriceKopecks: number;
	retentionDeliveredKopecks: number;
	orthodontistAdvancePaidKopecks?: number | undefined;
	orthodontistEarnedKopecks?: number | undefined;
}

export interface OrthoZozppCalculationResult {
	totalCoursePriceKopecks: number;
	totalPaidKopecks: number;
	diagnosticsCostKopecks: number;
	manufacturedHardwareCostKopecks: number;
	labActsIncurredKopecks: number;
	completedActivationsCount: number;
	activationUnitPriceKopecks: number;
	completedActivationsCostKopecks: number;
	retentionDeliveredKopecks: number;
	actualIncurredKopecks: number;
	refundDueToPatientKopecks: number;
	patientAdditionalDueKopecks: number;
	unearnedPayrollClawbackKopecks: number;
	excludedFutureUnmanufacturedKopecks: number;
	cancellationPenaltyKopecks: 0;
}

function assertNonNegativeSafeInt(value: number, fieldName: string): bigint {
	if (!Number.isInteger(value) || !Number.isSafeInteger(value) || value < 0) {
		throw new RangeError(
			`Поле ${fieldName} должно быть целым неотрицательным числом в копейках`,
		);
	}
	return BigInt(value);
}

function bigIntToSafeNumber(value: bigint, fieldName: string): number {
	const asNumber = Number(value);
	if (!Number.isSafeInteger(asNumber)) {
		throw new RangeError(
			`Итоговое значение ${fieldName} выходит за пределы Number.MAX_SAFE_INTEGER`,
		);
	}
	return asNumber;
}

/**
 * Детерминированный BIGINT-калькулятор расторжения ортодонтического курса по ст. 32 ЗоЗПП.
 * Удерживаются только фактически понесённые расходы: диагностика + изготовленная/зафиксированная
 * аппаратура (включая фактические акты ЗТЛ) + проведённые активации + выданные ретейнеры.
 * Будущие неизготовленные шаги и любые штрафы за отказ строго исключаются (0 копеек).
 */
export function calculateOrthoZozppTerminationKopecks(
	input: OrthoZozppCalculationInput,
): OrthoZozppCalculationResult {
	const totalCoursePriceKop = assertNonNegativeSafeInt(
		input.totalCoursePriceKopecks,
		"totalCoursePriceKopecks",
	);
	const totalPaidKop = assertNonNegativeSafeInt(
		input.totalPaidKopecks,
		"totalPaidKopecks",
	);
	const diagnosticsKop = assertNonNegativeSafeInt(
		input.diagnosticsCostKopecks,
		"diagnosticsCostKopecks",
	);
	const hardwareKop = assertNonNegativeSafeInt(
		input.manufacturedHardwareCostKopecks,
		"manufacturedHardwareCostKopecks",
	);
	const labActsKop = assertNonNegativeSafeInt(
		input.labActsIncurredKopecks ?? 0,
		"labActsIncurredKopecks",
	);
	const completedActivationsCount = assertNonNegativeSafeInt(
		input.completedActivationsCount,
		"completedActivationsCount",
	);
	const activationUnitPriceKop = assertNonNegativeSafeInt(
		input.activationUnitPriceKopecks,
		"activationUnitPriceKopecks",
	);
	const retentionKop = assertNonNegativeSafeInt(
		input.retentionDeliveredKopecks,
		"retentionDeliveredKopecks",
	);
	const orthoAdvancePaidKop = assertNonNegativeSafeInt(
		input.orthodontistAdvancePaidKopecks ?? 0,
		"orthodontistAdvancePaidKopecks",
	);
	const orthoEarnedKop = assertNonNegativeSafeInt(
		input.orthodontistEarnedKopecks ?? 0,
		"orthodontistEarnedKopecks",
	);

	const completedActivationsCostKop =
		completedActivationsCount * activationUnitPriceKop;
	const manufacturedPlusLabKop = hardwareKop + labActsKop;
	const actualIncurredKop =
		diagnosticsKop +
		manufacturedPlusLabKop +
		completedActivationsCostKop +
		retentionKop;

	const balanceDeltaKop = totalPaidKop - actualIncurredKop;
	const refundDueKop = balanceDeltaKop > 0n ? balanceDeltaKop : 0n;
	const additionalDueKop = balanceDeltaKop < 0n ? -balanceDeltaKop : 0n;
	const unearnedClawbackKop =
		orthoAdvancePaidKop > orthoEarnedKop
			? orthoAdvancePaidKop - orthoEarnedKop
			: 0n;
	const excludedFutureKop =
		totalCoursePriceKop > actualIncurredKop
			? totalCoursePriceKop - actualIncurredKop
			: 0n;

	return {
		totalCoursePriceKopecks: bigIntToSafeNumber(
			totalCoursePriceKop,
			"totalCoursePriceKopecks",
		),
		totalPaidKopecks: bigIntToSafeNumber(totalPaidKop, "totalPaidKopecks"),
		diagnosticsCostKopecks: bigIntToSafeNumber(
			diagnosticsKop,
			"diagnosticsCostKopecks",
		),
		manufacturedHardwareCostKopecks: bigIntToSafeNumber(
			manufacturedPlusLabKop,
			"manufacturedHardwareCostKopecks",
		),
		labActsIncurredKopecks: bigIntToSafeNumber(
			labActsKop,
			"labActsIncurredKopecks",
		),
		completedActivationsCount: bigIntToSafeNumber(
			completedActivationsCount,
			"completedActivationsCount",
		),
		activationUnitPriceKopecks: bigIntToSafeNumber(
			activationUnitPriceKop,
			"activationUnitPriceKopecks",
		),
		completedActivationsCostKopecks: bigIntToSafeNumber(
			completedActivationsCostKop,
			"completedActivationsCostKopecks",
		),
		retentionDeliveredKopecks: bigIntToSafeNumber(
			retentionKop,
			"retentionDeliveredKopecks",
		),
		actualIncurredKopecks: bigIntToSafeNumber(
			actualIncurredKop,
			"actualIncurredKopecks",
		),
		refundDueToPatientKopecks: bigIntToSafeNumber(
			refundDueKop,
			"refundDueToPatientKopecks",
		),
		patientAdditionalDueKopecks: bigIntToSafeNumber(
			additionalDueKop,
			"patientAdditionalDueKopecks",
		),
		unearnedPayrollClawbackKopecks: bigIntToSafeNumber(
			unearnedClawbackKop,
			"unearnedPayrollClawbackKopecks",
		),
		excludedFutureUnmanufacturedKopecks: bigIntToSafeNumber(
			excludedFutureKop,
			"excludedFutureUnmanufacturedKopecks",
		),
		cancellationPenaltyKopecks: 0,
	};
}
