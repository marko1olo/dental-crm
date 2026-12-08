export const deDePatients = {
	title: "Patientenkartei",
	newPatient: "Neuer Patient",
	fullNameLabel: "Name des Patienten",
	phoneLabel: "Telefon",
	birthDateLabel: "Geburtsdatum",
	preferredLocaleLabel: "Bevorzugte Sprache des Patienten",
	allergyWarning: "Allergie: {allergens}",
	noAllergies: "Keine bekannten Allergien",
	balanceLabel: "Patientenkonto",
	visitsCount:
		"{count, plural, =0 {Keine Besuche} one {# Besuch} other {# Besuche}}",
	teethAffected:
		"{count, plural, =0 {Keine betroffenen Zähne} one {# Zahn} other {# Zähne}}",
	patientGreeting: "Patient: {patientName}",
} as const;
