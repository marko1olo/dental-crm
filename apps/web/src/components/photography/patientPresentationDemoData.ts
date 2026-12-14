/**
 * DENTE Dental CRM — Patient Presentation Empty State Helpers
 *
 * Honest clinical empty state, zero synthetic SVG placeholders.
 */

export const DEMO_PATIENT_PRESENTATION_PAYLOAD = {
	beforeImageUrl: null as string | null,
	afterImageUrl: null as string | null,
	beforeLabel: 'Исходная ситуация',
	afterLabel: 'Моделирование улыбки',
	beforeShade: 'A3.5',
	afterShade: 'BL2',
	clinicName: 'Клиника ДЕНТЕ',
	patientName: 'Воронова Елена Павловна',
	mode: 'split' as const,
	splitDirection: 'vertical' as const,
	splitPercent: 50,
	clinicalStages: [
		{
			id: 'stage-hygiene',
			title: 'Профессиональная гигиена и санация полости рта',
			status: 'done' as const,
			durationLabel: 'Этап 1 · Выполнен',
		},
		{
			id: 'stage-dsd',
			title: 'Цифровое моделирование улыбки и примерка прототипа',
			status: 'active' as const,
			durationLabel: 'Этап 2 · Текущий визит',
		},
		{
			id: 'stage-veneers',
			title: 'Фиксация цельнокерамических реставраций 13–23',
			status: 'planned' as const,
			durationLabel: 'Этап 3 · 10–14 дней',
		},
	],
};
