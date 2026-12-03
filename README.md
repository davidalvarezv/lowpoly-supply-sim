# Simulación Low-Poly · Líneas de Producción

Simulación multijugador en tiempo real de una cadena de suministro (panadería, textil y ensamble electrónico)
en estilo low-poly 3D. El anfitrión hace de servidor, descarga métricas reales de España y ejecuta Monte Carlo
para proponer mejoras a los jugadores.

**▶ Jugar:** https://davidalvarezv.github.io/lowpoly-supply-sim/

![Diagrama](docs/diagrama-lowpoly.png)

## Cómo jugar

1. **Anfitrión**: abre la web → *Crear sala*. Comparte el código de 6 letras o el enlace de invitación.
2. **Jugadores**: abren la web → *Unirse* con el código, eligen alias y un rol libre:
   - **Productor** (Panadería, Textil o Electrónica): capacidad, turnos, precio, proveedor, reorden, lote, mantenimiento.
   - **Distribuidor**: camiones, capacidad, frecuencia de rutas, margen, stock objetivo y prioridad de entrega.
   - **Comprador**: cuánto quiere de cada producto, presupuesto, precio máximo y tolerancia a retrasos.
   Los puestos vacíos los juega un bot 🤖.
3. El anfitrión pulsa **Iniciar**. Cada día simulado (5 s por defecto) se produce, se vende y se entrega; todo se ve moverse en 3D.
4. El anfitrión abre **Monte Carlo**, ejecuta la simulación y **envía** propuestas; el jugador las **acepta o rechaza**.
5. Al terminar: ranking, índice de salud de la cadena y **Descargar bitácora**.

Modo sin conexión (solo bots): marca la casilla al crear la sala o abre `?offline=1`.
Si tu red bloquea el servidor público de PeerJS, usa otro con `?peer=host:puerto/ruta`.

## Subir bitácoras

En la pantalla final pulsa **Subir a GitHub (/logs)**: se descarga el `.json` y se abre la página de subida de
[`logs/`](logs/). Arrastra el archivo y pulsa *Commit changes*. Se abrirá automáticamente un issue `bitacora`.
Claude Code las analiza con [`docs/PROMPT-ANALISIS-LOGS.md`](docs/PROMPT-ANALISIS-LOGS.md) siguiendo `CLAUDE.md §11`.

## Desarrollo

```bash
npm ci
npm run dev        # http://localhost:5173/lowpoly-supply-sim/
npm run lint
npm test
npm run e2e        # requiere Playwright + Chromium instalados
npm run build
npm run analyze-logs
```

Especificación y reglas: [`CLAUDE.md`](CLAUDE.md) · Configuración de GitHub: [`docs/CONFIGURAR-GITHUB.md`](docs/CONFIGURAR-GITHUB.md) ·
Cambios: [`CHANGELOG.md`](CHANGELOG.md)
