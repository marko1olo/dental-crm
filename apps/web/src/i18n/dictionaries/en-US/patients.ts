export const enUsPatients = {
	title: "Patient directory",
	newPatient: "New patient",
	fullNameLabel: "Patient full name",
	phoneLabel: "Phone",
	birthDateLabel: "Date of birth",
	preferredLocaleLabel: "Patient preferred language",
	allergyWarning: "Allergy: {allergens}",
	noAllergies: "No known allergies",
	balanceLabel: "Patient balance",
	visitsCount:
		"{count, plural, =0 {No visits} one {# visit} other {# visits}}",
	teethAffected:
		"{count, plural, =0 {No affected teeth} one {# tooth} other {# teeth}}",
	patientGreeting: "Patient: {patientName}",
} as const;
