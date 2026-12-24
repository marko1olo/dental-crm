/**
 * Emergency SMP 112 Dispatch Cheat Sheet Generator (Layer 2)
 * Instant telephone cheat sheet for reading to emergency dispatchers.
 */

import type { EmergencyIncidentInput } from '../emergencyModules/emergencyIncidentTypes';
import { EMERGENCY_SCENARIOS } from '../emergencyRescuePresets';

export function generateSmpDispatchCheatSheet(input: EmergencyIncidentInput): string {
	const scenario = EMERGENCY_SCENARIOS[input.scenarioId];
	const accessDetails = [
		input.entranceNumber ? `подъезд/вход ${input.entranceNumber}` : '',
		input.floorNumber ? `этаж ${input.floorNumber}` : '',
		input.intercomCode ? `домофон/код ${input.intercomCode}` : '',
	].filter(Boolean).join(', ');

	const trimmedAddress = (input.clinicAddress || '').trim();
	const addressText = trimmedAddress || '[укажите адрес клиники]';
	const addressLine = `${addressText}, Кабинет № ${input.cabinetNumber || '1'}${accessDetails ? ` (${accessDetails})` : ''}.`;

	const trimmedClinicName = (input.clinicName || '').trim();
	const clinicLabel = trimmedClinicName ? `клиника «${trimmedClinicName}»` : 'Стоматологическая клиника';

	const rawDoctor = (input.doctorFullName || '').trim();
	const callerLine = !rawDoctor
		? 'Лечащий врач-стоматолог'
		: /врач/i.test(rawDoctor)
			? rawDoctor
			: `Врач-стоматолог ${rawDoctor}`;

	const patientNameTrimmed = (input.patientFullName || '').trim();
	const patientNamePrefix = patientNameTrimmed ? `${patientNameTrimmed}, ` : '';

	return (
		`Текст для диспетчера скорой помощи (103 / 112):\n\n` +
		`1. Адрес: ${addressLine}\n` +
		`2. Кто вызывает: ${callerLine}, ${clinicLabel}.\n` +
		`3. Пациент: ${patientNamePrefix}${input.patientAgeYears} лет (${input.patientGender === 'male' ? 'мужчина' : 'женщина'}), вес ${input.patientWeightKg} кг.\n` +
		`4. Что случилось: ${scenario.nameRu} (${scenario.icd10Code}).\n` +
		`5. Состояние: АД ${input.initialVitals.bpSystolic}/${input.initialVitals.bpDiastolic} мм рт. ст., пульс ${input.initialVitals.hr} уд/мин, SpO2 ${input.initialVitals.spo2}%, сознание: ${input.initialVitals.consciousnessRu}.\n` +
		`6. Что уже введено: ${(scenario.actionSteps[2]?.dosageHintRu || 'Начата реанимационная терапия по приказу МЗ РФ').replace(/\.+$/, '')}.\n` +
		`7. Требуется: Экстренная реанимационная бригада!`
	);
}
