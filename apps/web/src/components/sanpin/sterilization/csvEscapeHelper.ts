import { escapeCsvCell } from "@dental/shared";

export function escapeCsvField(val: string | number | boolean | null | undefined): string {
	return escapeCsvCell(val, { delimiter: ";" });
}
