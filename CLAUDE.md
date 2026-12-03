# CLAUDE.md — Simulación Low-Poly de Líneas de Producción

Reglas para desarrollar, desplegar y mejorar esta simulación. Léelas completas antes de tocar código.
Referencia visual obligatoria: `docs/diagrama-lowpoly.png` (el mundo 3D debe parecerse a ese diagrama).

---

## 1. Qué es

Simulación multijugador en tiempo real, en el navegador, de una cadena de suministro con tres líneas de
producción (panadería, textil y ensamble electrónico), en estilo **low-poly 3D**, desplegada en **GitHub Pages**
(`https://davidalvarezv.github.io/lowpoly-supply-sim/`).

| Rol | Puestos | Qué hace |
|---|---|---|
| **Anfitrión** | 1 (obligatorio, humano) | Crea la sala y **es el servidor** de la simulación. Ve métricas, descarga datos de España de APIs públicas, ejecuta Monte Carlo y **propone mejoras** a los jugadores. |
| **Productor** | 3 (uno por sector: Panadería, Textil, Electrónica) | Compra materia prima a sus proveedores, fabrica y vende al distribuidor. Cambia sus parámetros de producción. |
| **Distribuidor** | 1 | Compra a los productores, almacena, vende y **entrega** al comprador con camiones. Cambia sus parámetros de distribución. |
| **Comprador** | 1 | Compra pan, textil o electrónica según su elección. Cambia sus parámetros de compra. |
| **Proveedores** | 6 (2 por sector) | Siempre bots: entregan materia prima a los productores. |

**Cualquier puesto de jugador que no esté ocupado lo ocupa un bot** (y un jugador que se desconecta es
reemplazado por un bot tras 10 s de gracia; si vuelve, recupera su puesto).

---

## 2. Stack y comandos

- **Vite + TypeScript (strict) + Three.js** (sin frameworks de UI; DOM + CSS para paneles).
- **PeerJS** (WebRTC) para tiempo real. El navegador del anfitrión es la autoridad (host-authoritative).
- **Vitest** para pruebas unitarias, **Playwright** para la prueba de humo (Chromium ya preinstalado en Claude Code Web:
  no ejecutes `playwright install`).
- **ESLint + Prettier**.
- Despliegue con **GitHub Actions → GitHub Pages**. `vite.config.ts` debe tener `base: '/lowpoly-supply-sim/'`.

```bash
npm ci            # instalar
npm run dev       # desarrollo local
npm run lint      # lint + typecheck (tsc --noEmit)
npm test          # vitest run
npm run e2e       # smoke: Playwright preinstalado + PeerServer local (no ejecutar playwright install)
npm run build     # build de producción en dist/
npm run analyze-logs   # script de análisis de bitácoras (ver §11)
```

Ningún cambio se da por terminado si `npm run lint`, `npm test` y `npm run build` no pasan.

---

## 3. Estructura del repositorio

```
CLAUDE.md
README.md
index.html
vite.config.ts
package.json
public/
  data/fallback-es.json        # métricas de España en caché (respaldo si la API falla)
src/
  main.ts                      # arranque: lobby → vista de anfitrión o de jugador
  config/                      # constantes de juego (ÚNICO sitio para números de balance)
    game.ts  roles.ts  palette.ts
  sim/                         # motor puro, determinista, SIN Three.js ni DOM
    engine.ts  rng.ts  types.ts  kpi.ts  bots.ts
  montecarlo/
    runner.ts                  # Monte Carlo puro (testeable)
    worker.ts  client.ts       # Web Worker y su cliente
  metrics/
    fetch.ts                   # Banco Mundial + Eurostat, caché 24 h y respaldo
    mapping.ts                 # datos → parámetros del modelo
  net/
    protocol.ts                # mensajes y validación
    peer.ts                    # envoltorio PeerJS (anfitrión / jugador)
  game/
    hostSession.ts             # autoridad: bucle, puestos, bots, propuestas, bitácora completa
    clientSession.ts           # jugador: estado recibido, reconexión, bitácora propia
  render/
    world.ts                   # todo el mundo 3D y sus animaciones
  ui/
    common.ts  lobby.ts  layout.ts  hostView.ts  clientView.ts  styles.css
  log/
    logger.ts                  # bitácora (formato = docs/log-schema.json)
scripts/
  analyze-logs.ts              # informe automático de /logs (node --experimental-strip-types)
tests/
  unit/*.test.ts               # Vitest
  e2e/smoke.mjs                # Playwright preinstalado + PeerServer local
docs/
  diagrama-lowpoly.png  diagrama-lowpoly-fuente.html  PROMPT-DESARROLLO.md  PROMPT-ANALISIS-LOGS.md  CONFIGURAR-GITHUB.md  log-schema.json
  informes/                    # informes de análisis de bitácoras
logs/                          # bitácoras subidas por los jugadores (NUNCA editar ni borrar)
.github/workflows/
  deploy.yml  logs-issue.yml
```

Regla de capas: `sim/` no importa nada de `render/`, `ui/` ni `net/`. `render/` solo lee snapshots.

---

## 4. Arquitectura de red (PeerJS)

- El anfitrión pulsa **Crear sala** → se genera un código de 6 caracteres (`A–Z2–9`, sin ambiguos) y abre un
  `Peer` con id `lpss-<CODIGO>` en el broker público gratuito de PeerJS (`0.peerjs.com`). STUN: `stun:stun.l.google.com:19302`.
  Permitir configurar otro servidor PeerJS por parámetro de URL `?peer=host:port` (para redes que bloqueen el público).
- Los jugadores entran con el código, eligen alias (sin datos personales) y un rol libre.
- **El anfitrión es la única autoridad**: ejecuta el motor, valida toda intención y difunde el estado.
- Protocolo en `src/net/protocol.ts`, mensajes JSON con `v` (versión de protocolo) y `type`:
  - Cliente → anfitrión: `hello`, `pickRole`, `setParams`, `proposalDecision`, `chat`, `ping`, `logRequest`.
  - Anfitrión → cliente: `welcome`, `lobbyState`, `tick` (snapshot compacto + eventos del día), `proposal`,
    `paramsAck`/`paramsReject` (con motivo), `chat`, `pong`, `gameOver`, `logData`.
- Toda intención se valida en el anfitrión contra los rangos de `src/config/roles.ts`. Nunca confiar en el cliente.
- Latencia: `ping` cada 2 s; mostrar ms en la UI y registrarlo en la bitácora.
- Reconexión: el cliente reintenta 5 veces con backoff; guarda `sessionToken` en `sessionStorage` para recuperar el puesto.
- Si el anfitrión se desconecta, la partida se pausa para todos con mensaje claro.

---

## 5. Modelo de simulación

### 5.1 Tiempo
- 1 tick = 1 día simulado. Intervalo por defecto **5 s** (configurable 1–10 s). Duración por defecto **30 días**
  (configurable 10–120). El anfitrión puede **iniciar, pausar, reanudar, cambiar velocidad y terminar**.
- Los cambios de parámetros aceptados se aplican al **inicio del siguiente tick**.

### 5.2 Determinismo
- PRNG con semilla (`mulberry32`) en `sim/rng.ts`. Prohibido `Math.random()` dentro de `sim/` y `montecarlo/`.
- Mismo `seed` + mismas decisiones ⇒ mismo resultado. Hay un test que lo verifica.
- La semilla se guarda en la bitácora para poder reproducir partidas.

### 5.3 Flujo de un día (orden fijo en `engine.ts`)
1. Proveedores entregan pedidos de materia prima cuyo plazo vence (con probabilidad de retraso).
2. Productores fabrican: `producción = min(capacidad × disponibilidad, materia prima)`; se aplican defectos.
3. Comprador genera demanda y emite pedidos al distribuidor.
4. Distribuidor sirve desde stock, programa rutas de camiones y repone comprando a productores.
5. Productores reponen materia prima según punto de reorden.
6. Pagos (flujo de dinero inverso), costes de almacén, caducidad del pan, KPIs del día.
7. Bots deciden; el anfitrión puede lanzar Monte Carlo y emitir propuestas.

### 5.4 Productos
| Producto | Materia prima (proveedores) | Particularidad |
|---|---|---|
| Pan | Harina (Molino local / Harinera importada) | Perecedero: caduca a los 2 días |
| Textil | Algodón (Hilatura nacional / Algodón importado) | Sin caducidad, demanda estacional suave |
| Electrónica | Componentes (Distribuidor UE / Fábrica Asia) | Alto valor, plazo de proveedor largo y variable |

Los dos proveedores de cada sector difieren en precio, plazo medio, variabilidad del plazo y fiabilidad.

### 5.5 Parámetros editables (rangos en `config/roles.ts`)
- **Productor**: capacidad/día, nº turnos (1–3), precio de venta, proveedor elegido, punto de reorden,
  tamaño de lote de compra, % inversión en mantenimiento (reduce averías y defectos), stock de seguridad.
- **Distribuidor**: nº camiones (1–6), capacidad por camión, frecuencia de rutas (cada 1–3 días),
  margen sobre precio de compra, stock objetivo por producto, prioridad de entrega (FIFO / mayor valor / perecederos primero).
- **Comprador**: producto(s) a comprar y mezcla (%), cantidad diaria deseada, presupuesto diario,
  precio máximo aceptado por producto, tolerancia a retrasos (días), frecuencia de compra.

### 5.6 KPIs y puntuación
- **Productor**: beneficio acumulado, **OEE** = disponibilidad × rendimiento × calidad, tasa de servicio.
- **Distribuidor**: **OTIF** (entregas a tiempo y completas), margen, coste logístico por unidad.
- **Comprador**: satisfacción (demanda servida / demanda), coste medio vs. precio de referencia.
- **Índice de salud de la cadena** (0–100, compartido): media ponderada de OTIF, OEE medio, satisfacción,
  roturas de stock y desperdicio. Pesos en `config/game.ts`.
- Pantalla final: ranking por rol (KPI normalizado 0–100) + índice global. Los bots aparecen marcados con 🤖.

---

## 6. Métricas externas (solo las descarga el anfitrión)

APIs gratuitas, **sin cuenta ni clave**, país **España (ES)**:

**Banco Mundial** (`https://api.worldbank.org/v2/country/ES/indicator/<ID>?format=json&per_page=20`):
- `FP.CPI.TOTL.ZG` inflación → deriva de costes y precios de referencia.
- `NY.GDP.MKTP.KD.ZG` crecimiento del PIB → tendencia de la demanda.
- `NV.IND.MANF.ZS` manufactura % PIB → capacidad base relativa.
- `LP.LPI.OVRL.XQ` índice de desempeño logístico → probabilidad de retraso en transporte.

**Eurostat** (`https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/<dataset>?geo=ES&...`):
- `sts_inpr_m` índice de producción industrial mensual, `nace_r2` = `C10` (alimentación), `C13` (textil),
  `C26` (electrónica) → volatilidad por sector (desviación típica de variaciones mensuales).
- `prc_hicp_manr` IPCA mensual (respaldo de inflación más reciente).

Reglas:
- `public/data/fallback-es.json` contiene valores **aproximados** (la red del entorno de desarrollo bloqueaba las APIs). Cuando el entorno lo permita, actualízalo con datos reales y su fecha.
- `metrics/mapping.ts` es el ÚNICO lugar donde los datos se convierten en parámetros del modelo, con funciones puras y testeadas.
- Caché en `localStorage` 24 h. Si la red falla o el formato cambia: usar `public/data/fallback-es.json`
  (con fecha de captura) y mostrar aviso "Datos en caché del AAAA-MM-DD". Nunca bloquear la partida por la API.
- Timeout de 8 s por petición. Validar la respuesta antes de usarla.
- El panel del anfitrión muestra cada indicador, su valor, año/mes, fuente y cómo afecta a la simulación.

---

## 7. Monte Carlo y propuestas de mejora

- Se ejecuta en un **Web Worker** (`montecarlo/worker.ts`) para no congelar el render.
- Entrada: snapshot actual + parámetros externos + horizonte = días restantes. `N` simulaciones (defecto 500, rango 100–5000),
  cada una con semilla derivada.
- Para cada jugador/bot genera candidatos (variaciones de 1–2 parámetros dentro de rango) y compara contra la línea base.
- Salida por candidato: P5 / P50 / P95 del KPI principal del rol y del índice global, y probabilidad de mejora.
- **Regla para proponer**: P50 mejora ≥ 3 % **y** probabilidad de mejora ≥ 60 % **y** el índice global no empeora en P50.
- El anfitrión ve un histograma por propuesta y decide **enviar** (puede editar la propuesta antes de enviarla).
- El jugador recibe la propuesta (cambios `de → a`, impacto esperado, confianza) y **acepta o rechaza**. Puede rechazar sin motivo.
- Los bots aceptan automáticamente si la probabilidad de mejora ≥ 60 %.
- Cada propuesta y decisión se registra; al terminar se compara **predicho vs. real** (sirve para calibrar en §11).

---

## 8. Mundo 3D low-poly (debe respetar `docs/diagrama-lowpoly.png`)

### 8.1 Estilo
- `MeshStandardMaterial` con `flatShading: true`, sin texturas de imagen (solo `CanvasTexture` generadas si hace falta).
- Geometrías de pocos polígonos (conos de 5–8 lados, icosaedros detalle 0–1, cajas). Vértices ligeramente perturbados en montañas y rocas.
- Paleta en `config/palette.ts` (tomada del diagrama):
  terreno `#f2a446`, montañas `#e98b3c`, nieve `#ffffff`, agua `#1f8fe0`, árboles `#57a8e6`/`#7fbcef`, troncos `#a0613a`,
  rocas `#d7dbe3`, carreteras `#d48838`, materia prima `#f0a31a`, producto `#2f7fd8`, dinero `#25a85a`,
  conexión tiempo real `#26c6f0`, API `#8a6ad8`, anfitrión `#2b3a55`, bitácora `#24292f`.
- Cielo con degradado suave `#c9d6ea → #eef1f6`, luz hemisférica + direccional con sombras suaves.

### 8.2 Disposición (coordenadas aproximadas, X → derecha, Z → hacia la cámara)
- Fondo (Z≈-13): cordillera de montañas con nieve.
- Centro-fondo (0, -7): meseta del **Anfitrión**: torre de control, antena parabólica, globo de **API** con bandera de España
  y pantalla holográfica con histograma **Monte Carlo**.
- Izquierda (X≈-17): **Proveedores** (campo de trigo + silo, campo de algodón, planta de componentes).
- Izquierda-centro (X≈-10): **Productores**: molino de viento (panadería), fábrica de dientes de sierra con chimenea (textil),
  edificio azul con placa PCB y antena (electrónica).
- Centro (X≈2.5): **Almacén del distribuidor** con muelles y camiones.
- Derecha (X≈13): **Mercado del comprador** con puestos de toldos y casas.
- Delante-izquierda: **lago** hundido en el terreno (como la imagen de referencia).
- Delante-derecha: **archivo de bitácoras** (caja oscura tipo GitHub) con documentos flotando.
- Árboles y rocas dispersos; carreteras entre nodos.

### 8.3 Movimiento (obligatorio, ligado al estado real del motor)
- **Producción**: aspas del molino giran proporcional a la producción del día; humo de la chimenea textil según utilización;
  LEDs/brillo en electrónica; cajas en una cinta transportadora por cada lote.
- **Materia prima**: cajas color ámbar recorren la ruta proveedor → productor cuando llega un pedido.
- **Venta/entrega**: camiones siguen las carreteras (curvas `CatmullRomCurve3`) con la carga coloreada por producto.
- **Pago**: monedas verdes saltan en sentido inverso.
- **Conexión**: líneas discontinuas cian anfitrión ↔ edificio de cada jugador conectado (grises si es bot).
- **Propuesta**: icono flotante (bombilla) sobre el edificio del jugador que tiene propuesta pendiente.
- **Rotura de stock / avería**: icono rojo intermitente.
- Etiquetas HTML proyectadas sobre cada edificio con rol, alias (o 🤖) y KPI principal.
- Interpolar posiciones entre ticks: el movimiento debe ser fluido aunque el tick dure 5 s.

### 8.4 Rendimiento y dispositivos
- Objetivo: ≥ 50 fps escritorio, ≥ 30 fps móvil. Menos de 150 draw calls (usar `InstancedMesh` para árboles, cajas, monedas).
- `render/quality.ts`: modo **Alta / Baja** automático (móvil o fps < 30 durante 5 s ⇒ Baja: sin sombras, `pixelRatio` 1, menos efectos).
- Cámara `OrbitControls` limitada (sin pasar bajo el terreno), zoom acotado, botón "vista inicial". Táctil en móvil.

---

## 9. Interfaz (español, responsive escritorio + móvil)

1. **Lobby**: Crear sala (anfitrión) / Unirse con código; alias; selector de rol con puestos libres/ocupados/bot.
   El anfitrión configura duración, intervalo de tick, semilla (opcional) y N de Monte Carlo.
2. **Juego**: vista 3D a pantalla completa + panel lateral (cajón inferior en móvil) con:
   parámetros del rol (sliders con rango y valor actual), KPIs con mini-gráficas, propuestas recibidas (Aceptar/Rechazar), chat.
3. **Panel del anfitrión**: estado de la sala (jugadores, latencia, bots), controles de tiempo, métricas de España,
   Monte Carlo (lanzar, histogramas, propuestas candidatas), KPIs globales.
4. **Fin**: ranking, índice global, gráfico de evolución, **Descargar bitácora** y **Subir a GitHub**.
- Accesibilidad: contraste AA, navegación por teclado en paneles, `aria-label` en botones, no depender solo del color.
- Mostrar siempre la versión (`package.json` + hash corto del commit inyectado en el build).

---

## 10. Bitácora (logs)

- Formato JSON validado contra `docs/log-schema.json` (mantener sincronizado con `src/log/logger.ts`; la prueba E2E lo valida con Ajv).
- Cada jugador descarga **su** bitácora; el anfitrión descarga la bitácora **completa** de la sala.
- Nombre: `AAAA-MM-DD_HHMM_<rol>_<CODIGO>.json` (p. ej. `2026-12-03_1730_anfitrion_K7PQ2M.json`).
- Contenido: `meta` (versión, commit, fecha, semilla, config, rol, navegador, dispositivo),
  `ticks` (KPIs por día), `events` (pedidos, entregas, roturas, averías, desconexiones),
  `proposals` (propuesta, decisión, impacto predicho y real), `metricsSource` (API o caché + valores),
  `perf` (fps medio/min, latencia media/p95, duración tick), `errors` (excepciones capturadas con mensaje y pila),
  `feedback` (texto libre opcional del jugador en la pantalla final, máx. 1000 caracteres).
- **Sin datos personales**: solo alias. Nunca incluir IP, emails ni tokens.
- El botón **Subir a GitHub** descarga el archivo y abre
  `https://github.com/davidalvarezv/lowpoly-supply-sim/upload/main/logs` con instrucciones en pantalla.
  La app NUNCA pide ni guarda tokens de GitHub.
- Captura global de errores (`window.onerror`, `unhandledrejection`) hacia la bitácora.

---

## 11. Reglas para mejorar la simulación a partir de `/logs` (etapas posteriores)

Se activan cuando el usuario lo pide (p. ej. con `docs/PROMPT-ANALISIS-LOGS.md`) o al trabajar en un issue con etiqueta `bitacora`
(el workflow `logs-issue.yml` lo crea automáticamente al subir bitácoras).

### 11.1 Procedimiento
1. Leer `logs/PROCESADOS.md` y analizar **solo** las bitácoras que no aparecen en él.
2. Validar cada archivo contra `docs/log-schema.json`. Archivos inválidos: anotarlos en el informe, no borrarlos.
3. Ejecutar `npm run analyze-logs` (genera métricas agregadas) y revisar además a mano errores y `feedback`.
4. Evaluar con la tabla de umbrales (§11.2) y decidir si **requiere mejora**.
5. Escribir `docs/informes/AAAA-MM-DD-informe.md` con: bitácoras analizadas, hallazgos (severidad Alta/Media/Baja,
   evidencia con archivo y tick), decisión y cambios propuestos.
6. Si hay hallazgos: crear un **test de regresión** que reproduzca el problema usando la semilla/config de la bitácora,
   implementar la corrección, verificar (`lint`, `test`, `e2e`, `build`).
7. Añadir los archivos analizados a `logs/PROCESADOS.md` (fecha, archivo, informe) y actualizar `CHANGELOG.md`.
8. Commit + push en la rama de trabajo de la sesión y abrir Pull Request hacia `main` con el informe enlazado.
   Si existe un issue `bitacora` abierto, referenciarlo en el PR (`Closes #N`).

### 11.2 Umbrales "requiere mejora"
| Señal | Umbral | Área |
|---|---|---|
| Errores JS en `errors` | ≥ 1 repetido en ≥ 2 bitácoras, o cualquier error que detenga la partida | Fiabilidad (Alta) |
| Desincronizaciones / reconexiones fallidas | > 2 por partida | Red (Alta) |
| Latencia p95 | > 300 ms | Red (Media) |
| FPS medio | < 30 escritorio, < 25 móvil | Render (Media) |
| Error Monte Carlo (predicho vs. real, P50) | > 25 % de media | Modelo (Media) |
| Aceptación de propuestas | < 20 % o > 95 % | Diseño de propuestas (Baja/Media) |
| Desequilibrio de roles | un mismo rol gana > 80 % de partidas o KPI normalizado medio < 30 | Balance (Media) |
| Roturas de stock | > 30 % de los días en algún producto | Balance (Media) |
| Desperdicio de pan | > 25 % de lo producido | Balance (Baja) |
| Bots dominan a humanos | bots > humanos en KPI en > 70 % de partidas | IA de bots (Baja) |
| Uso de caché de métricas | > 50 % de partidas | Integración API (Baja) |
| `feedback` | ≥ 2 jugadores reportan el mismo problema | Según tema |

### 11.3 Límites al mejorar
- **Nunca** editar, renombrar ni borrar archivos de `logs/`.
- Cambios de balance solo en `src/config/`, con justificación numérica en el informe y sin romper el determinismo.
- No cambiar el protocolo de red sin subir `v` y mantener compatibilidad o mensaje claro de versión incompatible.
- Si `log-schema.json` cambia, subir su `version` y mantener la lectura de versiones anteriores en `analyze-logs`.
- Un cambio por hallazgo en commits separados cuando sea razonable.
- Si no se detecta nada que mejorar, igualmente escribir el informe y actualizar `PROCESADOS.md`.

---

## 12. Calidad y pruebas

- Unit (Vitest): determinismo del motor, conservación de unidades (MP → producto → entregas, sin crear/destruir stock),
  cálculo de KPIs, mapping de métricas, estadísticos de Monte Carlo (percentiles), validación de protocolo, regla de propuestas.
- E2E smoke (Playwright, `--trace off`): anfitrión solo con 5 bots, 30 ticks a 0.2 s sin errores de consola,
  descarga de bitácora válida según el esquema; y una prueba con dos pestañas (anfitrión + productor) conectadas
  (si el broker público no es alcanzable desde el entorno, usar un `PeerServer` local de `peer` en la prueba).
- Para revisar el aspecto visual: capturas con Playwright a `deviceScaleFactor: 1` y compararlas con `docs/diagrama-lowpoly.png`.

---

## 13. Despliegue

- `.github/workflows/deploy.yml` (ya existe): en `push` a `main` → `npm ci`, `npm run lint`, `npm test`, `npm run build`,
  `actions/configure-pages`, `actions/upload-pages-artifact` (`dist/`), `actions/deploy-pages`.
  Permisos: `pages: write`, `id-token: write`, `contents: read`. `concurrency: pages`. En PR solo valida (sin desplegar).
  La E2E no corre en CI (necesita el Chromium preinstalado de Claude Code); ejecútala en la sesión antes de integrar.
- `.github/workflows/logs-issue.yml` (ya existe): crea un issue `bitacora` cuando se suben JSON a `logs/`. No modificar sin motivo.
- No hay secretos en este proyecto. No añadir ninguno.

---

## 14. Convenciones de Git

- Mensajes de commit en español, estilo convencional: `feat(sim): ...`, `fix(net): ...`, `perf(render): ...`,
  `docs: ...`, `test: ...`, `chore: ...`, `balance: ...` (cambios de `src/config/`).
- Trabajar en la rama que asigne la sesión de Claude Code; integrar a `main` mediante Pull Request.
- Mantener `CHANGELOG.md` (formato Keep a Changelog) y `README.md` (cómo jugar, enlace a la web, cómo subir bitácoras).

---

## 15. Definición de Hecho

- [ ] Todo lo de §1–§10 funciona en Chrome/Firefox/Safari de escritorio y en móvil.
- [ ] Una sala con 1 anfitrión + 5 jugadores humanos funciona; con 0 humanos (solo anfitrión) los bots juegan solos.
- [ ] El mundo 3D se reconoce como el diagrama de `docs/diagrama-lowpoly.png` y todo el movimiento refleja el estado del motor.
- [ ] Métricas de España cargan desde API o caché con aviso visible.
- [ ] Monte Carlo genera propuestas; aceptar/rechazar funciona y queda registrado.
- [ ] La bitácora se descarga, valida contra el esquema y el botón lleva a `/logs` en GitHub.
- [ ] `lint`, `test`, `e2e`, `build` en verde; workflow de Pages en verde; URL pública operativa.
