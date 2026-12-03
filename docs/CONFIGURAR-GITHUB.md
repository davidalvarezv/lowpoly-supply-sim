# Configuración de GitHub (pasos manuales)

Lo que **ya está hecho** automáticamente por Claude Code:

- [x] Repositorio `davidalvarezv/lowpoly-supply-sim` creado (privado) con `CLAUDE.md`, diagrama, prompts, esquema de bitácora,
      carpeta `logs/` y workflow `logs-issue.yml`.
- [x] Etiqueta `bitacora` creada para los issues de bitácoras.

Lo que **tienes que hacer tú** (Claude Code no puede o no debe hacerlo por ti):

## 1. Hacer el repositorio público (necesario para GitHub Pages gratis)

GitHub Pages en repositorios privados solo está disponible con planes de pago (Pro/Team/Enterprise).

1. Abre `https://github.com/davidalvarezv/lowpoly-supply-sim/settings`.
2. Baja a **Danger Zone → Change repository visibility → Change to public** y confirma.

> Alternativa: si tienes GitHub Pro, puedes dejarlo privado y Pages funcionará igual.

## 2. Activar GitHub Pages con GitHub Actions

1. `Settings → Pages`.
2. En **Build and deployment → Source** elige **GitHub Actions**.
3. No hace falta elegir rama: el workflow `deploy.yml` (lo crea la sesión de desarrollo) publica `dist/`.
4. Tras el primer merge a `main`, la web quedará en `https://davidalvarezv.github.io/lowpoly-supply-sim/`.

## 3. Permisos de GitHub Actions

1. `Settings → Actions → General`.
2. **Actions permissions**: *Allow all actions and reusable workflows* (o al menos las de `actions/*`).
3. **Workflow permissions**: *Read and write permissions* y marca
   *Allow GitHub Actions to create and approve pull requests*.
   (El workflow de bitácoras necesita crear issues.)

## 4. Dar acceso a Claude Code Web al repositorio

1. Instala o amplía la GitHub App de Claude: `https://github.com/apps/claude/installations/select_target`
   → tu cuenta → *Only select repositories* → añade `lowpoly-supply-sim` (o *All repositories*).
2. En `https://claude.ai/code` inicia una **sesión nueva** y selecciona el repositorio `davidalvarezv/lowpoly-supply-sim`.

## 5. Red del entorno de Claude Code Web

El desarrollo necesita npm (permitido por defecto) y, para descargar datos reales y probar la conexión, estos hosts:

- `api.worldbank.org`
- `ec.europa.eu`
- `0.peerjs.com`

Si la sesión de desarrollo te muestra una solicitud de aprobación para añadirlos al entorno, acéptala. También puedes añadirlos
tú en la configuración del entorno (claude.ai/code → selector de entorno → editar → *Network access* → hosts permitidos).

## 6. Lanzar el desarrollo

Pega el prompt de `docs/PROMPT-DESARROLLO.md` en la nueva sesión. Al terminar, la sesión abrirá un **Pull Request**:

1. Revisa el PR y las capturas.
2. Comprueba que los checks estén en verde.
3. Pulsa **Merge pull request** (Claude no hace merge por ti).
4. Ve a la pestaña **Actions** y espera a que termine *Deploy to GitHub Pages*.
5. Abre `https://davidalvarezv.github.io/lowpoly-supply-sim/`.

## 7. (Opcional) Proteger la rama `main`

`Settings → Branches → Add branch ruleset` (o *Add rule*) para `main`:
*Require a pull request before merging* y *Require status checks to pass* (selecciona el job de build/test cuando exista).

## 8. Cómo suben los jugadores las bitácoras

1. En la pantalla final del juego: **Descargar bitácora** (se guarda un `.json`).
2. **Subir a GitHub** abre `https://github.com/davidalvarezv/lowpoly-supply-sim/upload/main/logs`.
3. Arrastra el archivo, escribe un mensaje (p. ej. `log: partida K7PQ2M productor textil`) y pulsa **Commit changes**.
   - Los jugadores necesitan cuenta de GitHub y permiso de escritura: añádelos en `Settings → Collaborators`,
     **o** que te envíen el `.json` y lo subes tú.
   - Si no tienen permiso de escritura, GitHub les ofrecerá crear un fork + Pull Request: también vale.
4. El workflow **Bitácoras nuevas** abre un issue con etiqueta `bitacora` listando los archivos y validando que sean JSON.

## 9. Analizar bitácoras y mejorar la simulación

Abre una sesión nueva de Claude Code Web en el repo y pega el prompt de `docs/PROMPT-ANALISIS-LOGS.md`.
Claude seguirá `CLAUDE.md §11`, escribirá un informe en `docs/informes/` y, si hace falta, abrirá un PR con las mejoras.

## 10. (Opcional) Análisis automático con `@claude` en issues

Si quieres que Claude responda en los issues sin abrir sesión: instala la GitHub Action oficial
`anthropics/claude-code-action` (requiere añadir el secreto `ANTHROPIC_API_KEY` en `Settings → Secrets and variables → Actions`,
que tiene coste). Después basta con comentar `@claude analiza estas bitácoras según CLAUDE.md §11` en el issue `bitacora`.
