export class ImplantOrthoDomainError extends Error {
	public readonly statusCode: number;
	public readonly code: string;
	public readonly details?: unknown;

	public constructor(
		statusCode: number,
		code: string,
		message: string,
		details?: unknown,
	) {
		super(message);
		this.name = "ImplantOrthoDomainError";
		this.statusCode = statusCode;
		this.code = code;
		this.details = details;
	}
}
