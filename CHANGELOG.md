# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [0.1.0] - 2026-12-03

### Añadido
- Motor de simulación determinista (semilla) con 3 líneas de producción (pan, textil, electrónica), 6 proveedores bot,
  distribuidor con camiones y comprador; KPIs por rol (OEE, OTIF, satisfacción…) e índice de salud de la cadena.
- Bots para todos los puestos libres y toma de puesto por bot tras 10 s de desconexión.
- Métricas de España (Banco Mundial + Eurostat) con caché de 24 h y datos de respaldo.
- Monte Carlo en Web Worker con números aleatorios comunes y regla de propuestas (P50 ≥ +3 %, prob. ≥ 60 %, salud no empeora).
- Multijugador en tiempo real con PeerJS (anfitrión autoritativo), códigos de sala, reconexión, chat y propuestas aceptar/rechazar.
- Mundo 3D low-poly fiel al diagrama con movimiento ligado al motor (molino, humo, LEDs, cajas, camiones, monedas, alertas, bombillas).
- Interfaz en español, responsive (cajón inferior en móvil), calidad gráfica alta/baja automática.
- Bitácora JSON validada por esquema, descarga y enlace de subida a `/logs`; script `npm run analyze-logs`.
- Pruebas unitarias (Vitest) y E2E (Playwright: anfitrión con bots y partida anfitrión + jugador por WebRTC).
- Despliegue automático en GitHub Pages.
