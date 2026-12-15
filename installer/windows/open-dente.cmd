@echo off
:: ============================================================================
:: DENTE Dental CRM — Browser Launch Shortcut
:: ============================================================================

set "PORT=4443"
set "SCHEME=https"
if exist "%ProgramData%\DenteCRM\dente.env" (
    for /f "tokens=1,2 delims==" %%A in ('type "%ProgramData%\DenteCRM\dente.env"') do (
        if "%%A"=="PORT" set "PORT=%%B"
        if "%%A"=="DENTE_LAN_HTTPS_ENABLED" if "%%B"=="0" set "SCHEME=http"
    )
)

start %SCHEME%://localhost:%PORT%
exit /b 0
