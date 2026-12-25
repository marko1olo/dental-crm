import React from "react";
import { ArrowRight, Building, Eye, EyeOff, KeyRound, Mail, User, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteCheckbox } from "../../ui/DenteCheckbox";
import { DenteInput } from "../../ui/DenteInput";
import type { PracticeScale } from "./registerHelpers";

interface RegisterFormFieldsProps {
	scale: PracticeScale;
	name: string;
	setName: (val: string) => void;
	email: string;
	setEmail: (val: string) => void;
	password: string;
	setPassword: (val: string) => void;
	showPassword: boolean;
	setShowPassword: React.Dispatch<React.SetStateAction<boolean>>;
	seedDemoData: boolean;
	setSeedDemoData: (val: boolean) => void;
	loading: boolean;
	errorMessage?: string | null | undefined;
	onSubmit: (e: React.FormEvent) => void;
}

export function RegisterFormFields({
	scale, name, setName, email, setEmail, password, setPassword,
	showPassword, setShowPassword, seedDemoData, setSeedDemoData, loading, errorMessage, onSubmit,
}: RegisterFormFieldsProps) {
	return (
		<form onSubmit={onSubmit} className="auth-form">
			<div className="auth-form-group">
				<div className="auth-label-row">
					<label htmlFor="register-name-input" className="auth-label">
						{scale === "solo" ? <User size={15} /> : <Building size={15} />}
						{scale === "solo" ? "ФИО врача" : "Название клиники"}
					</label>
					<span className="auth-input-subhint">Необязательно</span>
				</div>
				<DenteInput
					id="register-name-input"
					type="text"
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder={scale === "solo" ? "Иванов Иван Иванович" : "Стоматология Улыбка"}
					className="auth-input"
					disabled={loading}
					autoComplete="name"
				/>
			</div>

			<div className="auth-form-group">
				<label htmlFor="register-email-input" className="auth-label">
					<Mail size={15} /> Email или телефон
				</label>
				<DenteInput
					id="register-email-input"
					type="text"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					placeholder="+7 (999) 123-45-67 или doctor@clinic.com"
					className="auth-input"
					disabled={loading}
					autoComplete="email"
				/>
			</div>

			<div className="auth-form-group">
				<div className="auth-label-row">
					<label htmlFor="register-password-input" className="auth-label">
						<KeyRound size={15} /> Пароль
					</label>
					<span className="auth-input-subhint">От 8 символов</span>
				</div>
				<DenteInput
					id="register-password-input"
					type={showPassword ? "text" : "password"}
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					placeholder="••••••••"
					className="auth-input auth-input--with-icon"
					disabled={loading}
					autoComplete="new-password"
					rightSlot={
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
							onClick={() => setShowPassword((v) => !v)}
							tabIndex={-1}
							aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
							leftIcon={showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
						/>
					}
				/>
			</div>

			<div className="auth-checkbox-label">
				<DenteCheckbox
					checked={seedDemoData}
					onCheckedChange={setSeedDemoData}
					label="Добавить примеры пациентов и расписания"
					className="auth-checkbox-text"
				/>
			</div>

			{errorMessage && (
				<div
					role="alert"
					data-testid="register-error-banner"
					className="flex flex-col gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs font-medium text-[var(--danger)]"
				>
					<span>{errorMessage}</span>
					<div className="flex justify-end">
						<DenteButton
							type="submit"
							variant="secondary"
							size="sm"
							loading={loading}
							data-testid="register-retry-btn"
						>
							Повторить
						</DenteButton>
					</div>
				</div>
			)}

			<DenteButton type="submit" variant="primary" size="lg" fullWidth loading={loading} className="auth-submit-btn auth-submit-btn--glow" leftIcon={!loading ? <Zap size={18} /> : undefined} rightIcon={!loading ? <ArrowRight size={18} /> : undefined}>
				Создать кабинет бесплатно
			</DenteButton>
		</form>
	);
}
