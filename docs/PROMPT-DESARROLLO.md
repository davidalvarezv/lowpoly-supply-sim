# Prompt de desarrollo para Claude Code Web

Copia el bloque siguiente en una **nueva sesión de Claude Code Web** con el repositorio
`davidalvarezv/lowpoly-supply-sim` seleccionado.

---

```text
Desarrolla la "Simulación Low-Poly de Líneas de Producción" de este repositorio.

1. Lee completo CLAUDE.md y abre docs/diagrama-lowpoly.png: CLAUDE.md es la especificación obligatoria
   y la imagen es la referencia visual del mundo 3D. Si algo de CLAUDE.md no se puede cumplir, dímelo
   antes de desviarte.

2. Implementa por fases. Al terminar cada fase ejecuta lint, tests y build, y haz commit (mensajes en
   español, estilo convencional) y push a la rama de esta sesión:
   F1. Esqueleto: Vite + TypeScript strict + Three.js + PeerJS + Vitest + Playwright + ESLint/Prettier,
       base '/lowpoly-supply-sim/', estructura de carpetas de CLAUDE.md §3, workflow .github/workflows/deploy.yml.
   F2. Motor de simulación determinista (sim/): roles, proveedores (2 por sector), flujo diario, KPIs,
       índice de salud, bots para todos los roles. Tests de determinismo y conservación de unidades.
   F3. Métricas de España (Banco Mundial + Eurostat) con caché y public/data/fallback-es.json con valores
       reales descargados ahora (anota la fecha). Si la red del entorno bloquea esas APIs, pídeme permiso
       para añadir api.worldbank.org y ec.europa.eu a la red del entorno.
   F4. Monte Carlo en Web Worker y generador de propuestas con la regla de CLAUDE.md §7.
   F5. Red PeerJS host-authoritative: lobby, códigos de sala, selección de rol, bots en puestos libres,
       reconexión, chat, propuestas con Aceptar/Rechazar.
   F6. Mundo 3D low-poly fiel al diagrama, con todo el movimiento de CLAUDE.md §8.3 ligado al motor,
       etiquetas, calidad Alta/Baja y controles táctiles.
   F7. UI completa en español (lobby, panel de rol, panel de anfitrión, pantalla final), responsive.
   F8. Bitácora: logger, docs/log-schema.json sincronizado, descarga, botón "Subir a GitHub",
       script scripts/analyze-logs.ts y logs/PROCESADOS.md vacío con cabecera.
   F9. Prueba E2E de humo, capturas comparadas con el diagrama, README.md (cómo jugar, enlace a la web,
       cómo subir bitácoras) y CHANGELOG.md.

3. Verifica de verdad: ejecuta la partida con 1 anfitrión + 5 bots en Playwright, revisa la consola,
   toma capturas y compáralas con docs/diagrama-lowpoly.png; corrige lo que no se parezca.

4. Al terminar, abre un Pull Request hacia main con un resumen por fase, capturas, el resultado de las
   pruebas y la lista de lo que yo debo hacer manualmente en GitHub (según docs/CONFIGURAR-GITHUB.md).
   Después suscríbete a la actividad del PR y corrige lo que falle en CI.
```

---

Para las etapas posteriores (mejoras a partir de bitácoras) usa `docs/PROMPT-ANALISIS-LOGS.md`.
