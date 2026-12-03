/**
 * DENTE Dental CRM — Patient Presentation Clinical Graphic Assets & Empty State Helpers
 *
 * Mandate 8c: Honest clinical empty state, zero cartoon mockery.
 * Clean, neutral monochromatic clinical vectors for aesthetic demonstrations.
 */

export const DEMO_BEFORE_SMILE_SVG =
	'data:image/svg+xml;utf8,' +
	encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">
  <defs>
    <radialGradient id="bgClinicalBefore" cx="50%" cy="50%" r="70%">
      <stop offset="0%" stop-color="#15211f"/>
      <stop offset="100%" stop-color="#0b1110"/>
    </radialGradient>
    <linearGradient id="teethClinicalBefore" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#e7e5d8"/>
      <stop offset="60%" stop-color="#d6d2be"/>
      <stop offset="100%" stop-color="#b8b29b"/>
    </linearGradient>
  </defs>
  <rect width="960" height="720" fill="url(#bgClinicalBefore)"/>
  <ellipse cx="480" cy="380" rx="280" ry="140" fill="#172220" opacity="0.85"/>
  <path d="M 280,360 Q 480,330 680,360 Q 640,430 480,440 Q 320,430 280,360 Z" fill="#0b1110"/>
  <!-- Анатомически выверенные контуры резцов и премоляров -->
  <rect x="425" y="340" width="48" height="65" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="487" y="340" width="48" height="65" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="370" y="348" width="45" height="58" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="545" y="348" width="45" height="58" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="320" y="355" width="42" height="54" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="600" y="355" width="42" height="54" rx="6" fill="url(#teethClinicalBefore)"/>
</svg>
`);

export const DEMO_AFTER_SMILE_SVG =
	'data:image/svg+xml;utf8,' +
	encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">
  <defs>
    <radialGradient id="bgClinicalAfter" cx="50%" cy="50%" r="70%">
      <stop offset="0%" stop-color="#15211f"/>
      <stop offset="100%" stop-color="#0b1110"/>
    </radialGradient>
    <linearGradient id="teethClinicalAfter" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#f8fafc"/>
      <stop offset="100%" stop-color="#e9f2ef"/>
    </linearGradient>
  </defs>
  <rect width="960" height="720" fill="url(#bgClinicalAfter)"/>
  <ellipse cx="480" cy="380" rx="280" ry="140" fill="#172220" opacity="0.85"/>
  <path d="M 280,360 Q 480,330 680,360 Q 640,430 480,440 Q 320,430 280,360 Z" fill="#0b1110"/>
  <!-- Анатомически выверенные контуры отреставрированной улыбки -->
  <rect x="428" y="338" width="50" height="68" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="482" y="338" width="50" height="68" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="372" y="345" width="48" height="62" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="540" y="345" width="48" height="62" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="320" y="352" width="44" height="56" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="596" y="352" width="44" height="56" rx="8" fill="url(#teethClinicalAfter)"/>
</svg>
`);

export const DEMO_PATIENT_PRESENTATION_PAYLOAD = {
	beforeImageUrl: DEMO_BEFORE_SMILE_SVG,
	afterImageUrl: DEMO_AFTER_SMILE_SVG,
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
