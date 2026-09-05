# Plan de QA headless — Migración Vite+React → Next.js App Router

> Proyecto: **Strata** (`/home/icarus/git-projects/sos`)
> Audiencia: implementadores de la migración (subagents) y Josue.
> Alcance: **QA headless únicamente** — HTTP, terminal, test-runners. **Cero revisión visual con navegador** (eso lo hace el lead agent, sección 6).

---

## 1. Inventario actual de tests

### 1.1 Frontend — Vitest (`src/tests/`, 6 archivos + setup)

La configuración de Vitest **vive dentro de `vite.config.ts`** (bloque `test`): `environment: "jsdom"`, `setupFiles: ["./src/tests/setup.ts"]`, `globals: true`, `css: false`. **Al borrar Vite, esa config desaparece** — hay que moverla a un `vitest.config.ts` propio.

| Archivo | Qué cubre | ¿Crítico para la migración? |
|---|---|---|
| `src/tests/setup.ts` | Carga `@testing-library/jest-dom` y **mock global de `@chenglou/pretext`** (`prepare`, `layout`, `prepareWithSegments`, `layoutNextLine`) — evita medir texto real en jsdom. | **Sí** — se reutiliza tal cual en el nuevo `vitest.config.ts`. Si el mock se pierde, ~4 archivos de tests fallan. |
| `src/tests/Card.test.tsx` (66 lín.) | Render de `Card` dentro de `CanvasProvider`: título, `role="region"` con aria-label, auto-detección de tech desde el título (`"Test Pipeline"` → Vitest). | Sí (render de componentes React, independiente del bundler). |
| `src/tests/harness.test.ts` (427 lín.) | El corazón del agente: `executeOp`, `serializeCanvasState`, `runAgent` con `streamChat` y `snapshot`/`rollback` mockeados (`vi.mock("../agent/client")`, `vi.mock("../agent/transaction")`). | **Sí, el más crítico** — lógica pura de TS, corre sin cambios siempre que los imports relativos sigan resolviendo. |
| `src/tests/transaction.test.ts` (76 lín.) | `snapshot` (deep copy) y `rollback` de `CanvasState`. | Sí (lógica pura). |
| `src/tests/useBubbleLayout.test.ts` (29 lín.) | Hook `useBubbleLayout` (`src/pretext/useBubbleLayout`); usa el mock de pretext del setup. | Sí. |
| `src/tests/useLogReflow.test.ts` (66 lín.) | `reflowLogLines`: líneas vacías, `firstRowIndents`, ancho cero. | Sí. |
| `src/tests/useTextReflow.test.ts` (40 lín.) | `useTextReflow`: texto vacío, wrap alrededor de obstáculo circular. | Sí. |

**Nota:** el contexto decía "7 archivos Vitest"; el conteo real es **6 archivos de test + `setup.ts`**. No falta nada.

**Cómo se corren hoy:**

```bash
pnpm test          # "vitest run" — una pasada
pnpm test:watch    # "vitest" — watch mode
```

Ningún test Vitest toca `window` de forma que requiera un browser real (jsdom basta), y ninguno hace fetch de red — todo está mockeado. **Todos deberían correr sin cambios bajo Next.js** salvo el tema de config (ver §2.4).

### 1.2 E2E — Playwright (`e2e/`)

| Archivo | Qué cubre |
|---|---|
| `e2e/agent-flow.e2e.ts` (62 lín.) | Happy path completo: clic en hint "CI/CD pipeline for Node.js" → **intercepta `**/api/agent/chat` con `page.route`** y sirve el mock SSE → espera 5 cards con `role="region"` y `aria-label*="pipeline stage"` → verifica "5 stages · 4 links" → clic en "Run pipeline" → texto del botón cambia a "Running…" → las 5 cards llegan a `aria-label*="Status: success"` (timeout 25s) y **cero** en `"Status: failed"`. |
| `e2e/mock-agent-stream.ts` (38 lín.) | `mockAgentResponse()` — payload SSE que imita `_agent_stream` de `api/agent.py`: `get_state` → `apply_canvas_ops` con 5 `create_card` + 4 `connect_cards` → `done`. Exporta `EXPECTED_STAGE_COUNT = 5`. |
| `playwright.config.ts` | `testDir: "./e2e"`, `testMatch: /.*\.e2e\.ts/`, baseURL `http://localhost:5173`, proyecto chromium único, `webServer: { command: "npm run dev", url: "http://localhost:5173" }`. **No requiere uvicorn**: la red se intercepta en el browser. |
| `tsconfig.e2e.json` | Compilación aislada de `e2e/` + `playwright.config.ts` (`noEmit`, types `node` + `@playwright/test`). |

**Cómo se corren hoy:**

```bash
pnpm test:e2e           # "playwright test" (headless)
pnpm test:e2e:headed    # "--headed" (NO usar en QA headless)
```

**Verificación importante:** el contexto mencionaba `playwright.cv.config.mjs` y `render-playwright.js` — **no existen** en el árbol actual ni en el historial reciente de git (verificado con `ls` y `git log --all`). La única config de Playwright es `playwright.config.ts`. Si aparecen en algún clon viejo, ignorarlos.

### 1.3 Backend — pytest (`tests/`)

| Archivo | Qué cubre |
|---|---|
| `tests/conftest.py` | Setea `XAI_API_KEY` fake, fixture `client` (Starlette `TestClient` sobre `api.agent.app`), reset autouse del rate limiter. |
| `tests/test_agent_api.py` (318 lín., 12 tests) | `/api/agent/health`, SSE de `token`/`tool_call`/`tool_result`, errores de config/401/403/429 de xAI, fallback parser (JSON en texto, fenced JSON, ops embebidas), rate limit 429. xAI mockeado con `unittest.mock` — corre offline. |
| `tests/test_schemas.py` (121 lín., 16 tests) | Pydantic: `create_card`, `connect_cards`, `update_card` (defaults, tech hints, custom logs), `CanvasState`, `ChatRequest`, roles de `ChatMessage`. |
| `tests/test_rate_limit.py` (34 lín., 4 tests) | `RateLimiter.allow`: límite, bloqueo, IPs independientes, evicción por expiración. |

**Cómo se corren hoy** (no hay script en `package.json`; `pytest` no está en `requirements.txt` — instalar aparte):

```bash
python -m pytest tests/ -v
```

**Estos tests NO tocan el frontend.** Corren contra `api/` vía TestClient sin servidor HTTP. Son la **frontera de aislamiento**: mientras `api/` no cambie, este suite es intocable por la migración (ver §2.6).

### 1.4 Otros scripts relevantes

- `scripts/enforce-pnpm.mjs` — corre en `preinstall`; **bloquea npm/yarn**. Todo comando de la migración debe ser `pnpm`, y la config de Playwright actualmente dice `"npm run dev"` (inconsistencia a corregir al migrar).
- `scripts/check-dependency-policy.mjs` — `pnpm check:deps`; política de versiones (`minimumReleaseAge: 10080`, `trustPolicy: no-downgrade` en `pnpm-workspace.yaml`). **Al añadir `next` al lockfile, correrlo** — Next recién publicado puede quedar bloqueado 7 días por `minimumReleaseAge`.
- **No hay workflows de CI** (no existe `.github/`). Las gates de QA son locales, por fase.

### 1.5 Endpoints y assets que el QA headless debe conocer

- `POST /api/agent/chat` — FastAPI `StreamingResponse`, `media_type="text/event-stream"` (ver `api/agent.py`, línea ~336). En dev, Vite lo proxya a `http://localhost:8000`; en producción, `vercel.json` reescribe `/api/agent/(.*)` → función `/api/agent`.
- `GET /api/agent/health` — health check simple.
- Assets estáticos: `public/favicon.svg`, `public/icons.svg`.
- `index.html` (que se elimina en la migración) contiene: `lang="en"`, favicon `/favicon.svg`, viewport meta, `<title>Strata — Enterprise Workflow Canvas</title>`. **Estos 4 valores deben sobrevivir en `app/layout.tsx`** y el QA headless los verifica con `curl` (§2.2).
- Fuentes: no hay `<link>` a Google Fonts; `src/index.css` define `--font-sans: "Inter", system-ui...` y `--font-mono: "JetBrains Mono", ...` con fallbacks de sistema. No hay riesgo de pérdida de fuente externa, solo de que el import del CSS global no llegue al layout.
- **No hay ninguna variable `VITE_*` ni `import.meta.env` en `src/`** (verificado por grep). El único secreto, `XAI_API_KEY`, vive en `.env.local` y lo lee el **backend** (`api/agent.py` con `python-dotenv`). La renominación `VITE_→NEXT_PUBLIC_` no aplica — documentarlo para que nadie "migre" variables que no existen.

---

## 2. QA headless durante la migración (protocolo por verificación)

Cada verificación es terminal/HTTP. Nada requiere abrir un navegador con ojos humanos; Playwright corre headless.

### 2.1 Gate de build: `next build` cero errores + smoke con `next start`

Después de **cada fase** que toque código compilable:

```bash
pnpm build            # hoy: "tsc -b && vite build" → debe convertirse en "next build"
```

Gate: exit code 0, **sin errores de TypeScript ni warnings de prerender**. Prestar atención especial a:
- `ReferenceError: window is not defined` durante prerender → falta `"use client"` en un componente que toca `window` (`src/components/connectors/ConnectorLines.tsx`, `src/components/palette/CommandPalette.tsx`, `src/components/toolbar/FloatingToolbar.tsx`, `src/components/agent/AsciiFlow.tsx`, `src/context/UndoRedoContext.tsx` usan `window`/`document`).
- Errores de hidratación reportados por React 19 durante el build/prerender.

Smoke tras build:

```bash
pnpm start &          # "next start" en :3000 (o next dev si la fase aún no tiene build limpio)
curl -s -o /dev/null -w "%{http_code}" http://localhost:3000   # esperado: 200
```

### 2.2 Checks HTTP sobre `/`

Con el servidor corriendo (`next start` o `next dev` en `http://localhost:3000`):

```bash
# 1. Status 200
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000

# 2. Meta heredada de index.html (el título exacto)
curl -s http://localhost:3000 | grep -o "<title>[^<]*</title>"
# esperado: <title>Strata — Enterprise Workflow Canvas</title>

# 3. Viewport + lang + favicon presentes en el HTML servido
curl -s http://localhost:3000 | grep -c 'name="viewport"'
# esperado: >= 1
curl -s http://localhost:3000 | grep -o '<html lang="[^"]*"'
# esperado: <html lang="en"
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/favicon.svg
# esperado: 200

# 4. El HTML servido referencia JS/CSS de la app (chunks de Next, no 404)
curl -s http://localhost:3000 | grep -oE 'src="[^"]*\.js"' | head -5
curl -s http://localhost:3000 | grep -oE 'href="[^"]*\.css"' | head -5
# luego, por cada URL listada: curl -s -o /dev/null -w "%{http_code}\n" <URL> → 200

# 5. Cero rutas rotas: los assets estáticos existentes siguen sirviéndose
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/icons.svg
# esperado: 200
```

Nota sobre "404 de consola": sin browser visual, el equivalente headless es (a) verificar que todo asset referenciado en el HTML devuelva 200 con `curl`, y (b) el log de `next start`/`next dev` en stderr (queda libre de stack traces de 404/hydration). El suite Playwright (§2.5) complementa esto porque falla si el JS no hidrata.

### 2.3 Smoke de SSE a través de Next

Objetivo: comprobar que el streaming `text/event-stream` **no lo bufferea** el servidor Next y que la reescritura `/api/agent/*` sigue llegando a FastAPI.

**Caso A — con backend real (uvicorn + proxy/rewrite):**

```bash
# terminal 1: backend
uvicorn api.agent:app --port 8000     # necesita XAI_API_KEY en .env.local

# terminal 2: frontend Next (next dev hace proxy si se configura rewrites → localhost:8000;
# en producción el rewrite es el de vercel.json)
curl -N -X POST http://localhost:3000/api/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"hello"}],"canvas_state":{"cards":[],"connections":[],"viewport":{"offset":{"x":0,"y":0},"scale":1},"selectedCardId":null,"connectingFromId":null,"toolbarPosition":null,"toolbarVisible":false,"queuedCardIds":[]}}'
```

Esperado: eventos `event: token`/`tool_call`... llegando **línea a línea** (ver `curl -N` — sin `-N` el buffering de curl engaña). Si todo llega de golpe al final, el stream está siendo buffereado por un proxy intermedio.

**Caso B — health check, siempre disponible y sin key:**

```bash
curl -s http://localhost:3000/api/agent/health
# esperado: JSON de health (test_health_returns_ok en tests/test_agent_api.py define el shape)
```

**Caso C — sin backend: el mock de Playwright.** `e2e/agent-flow.e2e.ts` intercepta `**/api/agent/chat` en el browser con `page.route` + `mockAgentResponse()`. Esto valida que el **parser SSE del frontend** sigue funcionando a través del stack Next sin tocar red. Es la forma más barata de smoke de streaming y ya está integrada en el suite e2e.

Importante: **la respuesta SSE es un POST** (`fetch("/api/agent/chat", ...)` en `src/agent/client.ts`). Un `curl -N` con GET al path del chat no es un smoke válido — solo el health es GET.

### 2.4 Vitest bajo Next.js

Qué cambia:
- El bloque `test` de `vite.config.ts` se pierde al borrar Vite. Crear `vitest.config.ts` en la raíz (Vitest no necesita el plugin de Vite para esto):

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./src/tests/setup.ts"],
    globals: true,
    css: false,
    include: ["src/tests/**/*.test.{ts,tsx}"],
  },
})
```

- `src/tests/` **no se mueve ni se copia**: los 6 archivos viven donde están; Vitest los levanta por glob. Los imports relativos (`../agent/harness`, `../context/CanvasContext`, etc.) siguen resolviendo porque `src/` no cambia de lugar (Next lo sirve desde `src/app/` pero el resto de `src/` queda intacto).
- `src/tests/setup.ts` se reutiliza **tal cual** (incluye el mock de `@chenglou/pretext`).
- Ningún test usa `import.meta.env`, así que no hay que tocar nada por ese lado.
- Si algún test empieza a fallar por resolver JSX/TSX: verificar que Vitest levanta `@vitejs/plugin-react`… en realidad basta con `@testing-library/react` + `environment: jsdom` tal como hoy; no añadir dependencias nuevas.

Qué corre sin cambios: **todo el suite** (`pnpm test`). Es la gate de regresión lógica más fuerte y rápida de la migración — correrla en cada fase.

### 2.5 Playwright headless contra Next

Diff exacto necesario en `playwright.config.ts`:

```ts
// ANTES (hoy)
use: { baseURL: "http://localhost:5173", ... },
webServer: {
  command: "npm run dev",
  url: "http://localhost:5173",
  reuseExistingServer: !process.env.CI,
  ...
},

// DESPUÉS (Next.js)
use: { baseURL: "http://localhost:3000", ... },
webServer: {
  command: "pnpm dev",        // "next dev" — o "pnpm build && pnpm start" para el build productivo
  url: "http://localhost:3000",
  reuseExistingServer: !process.env.CI,
  ...
},
```

(Con `next start`, `command: "pnpm start"`; `url` sigue siendo `http://localhost:3000`.)

Lo demás **no cambia**: `testDir: "./e2e"`, `testMatch: /.*\.e2e\.ts/` (que ya mantiene los e2e fuera del glob de Vitest), proyecto chromium, timeouts, y la interceptación `page.route("**/api/agent/chat", ...)` — que es agnóstica del puerto y del servidor.

Corrida headless:

```bash
pnpm test:e2e
```

Expectativas del test (`e2e/agent-flow.e2e.ts`) que actúan como gate headless de la fase e2e:
1. `page.goto("/")` carga — si Next no hidrata o tira error de runtime, el test muere aquí.
2. `"Strata Agent"` visible (EmptyState renderiza → la app arrancó de verdad).
3. Botón hint `"CI/CD pipeline for Node.js"` visible.
4. 5 regions con `aria-label*="pipeline stage"` en < 8s (el mock SSE se parsea y los `create_card` llegan al canvas).
5. Texto `"5 stages · 4 links"` visible (PipelineControls cuenta cards y conexiones).
6. Botón "Run pipeline" habilitado → texto `"Running…"` (orquestador corre).
7. 5 regions `aria-label*="Status: success"` en < 25s, cero `"Status: failed"`.

**Advertencia:** la interceptación con `page.route` devuelve el body SSE **en un solo chunk** (lo dice el comentario de `mock-agent-stream.ts`) — así que este e2e NO detecta buffering de red intermedio; para eso está el `curl -N` del §2.3 caso A. Ambos son necesarios.

### 2.6 pytest — frontera de aislamiento

**Nada de la migración puede afectar a pytest**, y viceversa:

- Los tests de `tests/` importan `api.agent` directamente (TestClient, sin HTTP). No importan nada de `src/`, no conocen Vite/Next.
- La migración **no debe tocar** `api/`, `tests/`, ni los rewrites de `/api/agent/*` en producción (si `vercel.json` cambia `framework` a `nextjs`, el rewrite `{ "source": "/api/agent/(.*)", "destination": "/api/agent" }` debe quedar **idéntico**).
- Verificación de la frontera (correr una vez por fase o al menos en scaffold y al final):

```bash
python -m pytest tests/ -v
# esperado: 32 passed (12 + 16 + 4), 0 failed
```

- Cualquier fallo aquí durante la migración = se rompió algo del backend o del rewrite, **no** del frontend. Bloquea la fase hasta identificar el causante (casi seguro un cambio en `vercel.json`).

---

## 3. Criterios de aceptación por fase

Fases de la migración (scaffold → globals → components → e2e → Vite removal). **Verde = todo pasa. Un solo rojo = fase bloqueada.**

| Fase | Checks headless obligatorios | Verde cuando… |
|---|---|---|
| **1. Scaffold Next** (crear `src/app/`, `next.config.*`, añadir `next` a deps) | `pnpm check:deps` (política de versiones acepta `next`) · `pnpm build` con Next exit 0 · `next start` → `curl` `/` = 200 con `<title>Strata — Enterprise Workflow Canvas</title>` · `pnpm test` (Vitest) todo verde · `python -m pytest tests/ -v` todo verde · health: `curl http://localhost:3000/api/agent/health` responde | Build 0 errores, Vitest verde, pytest verde, `/` sirve 200 con el título correcto |
| **2. Globals** (index.css, index.html → layout/metadata, favicon) | `curl` `/` → `lang="en"`, viewport meta, title correcto · `curl /favicon.svg` y `/icons.svg` = 200 · el CSS referenciado en el HTML responde 200 · `pnpm test` verde (los hooks de reflow dependen del CSS solo en runtime, no en test) | Todas las metas y assets sobreviven a la eliminación de `index.html` |
| **3. Components** (mover/componer componentes, `"use client"`, contexts) | `pnpm build` 0 errores — **especial atención a errores de prerender por `window`/`document`** (fuentes de riesgo: `ConnectorLines.tsx`, `CommandPalette.tsx`, `FloatingToolbar.tsx`, `AsciiFlow.tsx`, `UndoRedoContext.tsx`) · `pnpm test` verde (Card, hooks, harness, transaction) · `curl /` = 200 y los chunks JS referenciados responden 200 | Build limpio + suite Vitest completo verde = la lógica de componentes quedó intacta |
| **4. E2E** (Playwright contra Next) | `playwright.config.ts` actualizado (baseURL 3000, `webServer: pnpm dev`) · `pnpm test:e2e` headless verde (las 7 expectativas de §2.5) · SSE real: `curl -N -X POST /api/agent/chat` (con uvicorn) entrega chunks incrementales · `curl /api/agent/health` OK | El happy path completo (mock SSE → 5 cards → 4 links → run → 5 success) pasa headless |
| **5. Vite removal** (borrar vite.config.ts, `@vitejs/plugin-react`, `@tailwindcss/vite`, `vite`; scripts `dev`/`build`/`preview` → Next) | `vitest.config.ts` existe y `pnpm test` verde (config rescatada del bloque `test` de vite.config.ts) · `pnpm build` verde · `pnpm test:e2e` verde · `pnpm lint` verde · `python -m pytest tests/ -v` verde · `pnpm check:deps` verde (lockfile consistente tras quitar Vite) · **doble check**: `grep -r "vite" package.json` no debe dejar restos en scripts | Todas las suites verdes SIN Vite en el árbol; nada referencia `localhost:5173` |

---

## 4. Qué puede romperse silenciosamente (y cómo lo caza el protocolo)

| Regresión silenciosa | Síntoma | Detección headless |
|---|---|---|
| **Error de hidratación SSR** (HTML del servidor ≠ primer render del cliente — típico en apps client-heavy con `Date.now()`, ids random (`uid()` en `src/agent/useAgent.ts`), o estado inicial divergente) | React 19 logea el mismatch en consola; la app puede quedar en blanco | (a) stderr de `next build`/`next dev` (Next los reporta); (b) `pnpm test:e2e` — si la hidratación falla, `page.goto("/")` + `getByText("Strata Agent")` no aparece y el test muere en el paso 2 |
| **Falta `"use client"`** en un componente/context que usa hooks o `window` | `ReferenceError: window is not defined` en prerender, o "useState can only be used in Client Components" en build | `pnpm build` — gate dura de la fase 3; lista de archivos sospechosos en §3 |
| **Crash de `window` durante prerender** (mismo caso, más general) | Build falla con `window is not defined` aunque en `next dev` funcione | `pnpm build` (prerender estático) — **por eso la gate es `next build` y no solo `next dev`** |
| **Pérdida de meta/título** al borrar `index.html` | La tab queda sin título, sin favicon, viewport roto en móvil | `curl -s localhost:3000 \| grep` de `<title>`, viewport, `lang`, y `curl /favicon.svg` = 200 — verificado en fases 1–2 y re-check en 5 |
| **Pérdida de CSS global** (import de `index.css` no llega al layout) | Canvas negro sin estilo; los tests de lógica pasan igual | (a) el HTML servido referencia un `.css` que responde 200; (b) Playwright: el layout de la página cambia, aunque las expectativas de texto pasan — **ojo: esto es mayormente visual, el grep del CSS en el HTML es la única detección headless confiable** |
| **Variables de entorno** `VITE_` → `NEXT_PUBLIC_` | Referencias a `import.meta.env` quedan `undefined` | **No aplica**: grep confirma que `src/` no usa `VITE_*` ni `import.meta.env`; `XAI_API_KEY` es solo backend. Si alguien "migra" variables, el grep de §1.5 lo delata |
| **Rutas/asset 404** (favicon, icons.svg, o chunks huérfanos tras cambiar estructura) | Errores 404 en consola del browser | Enumeración con `curl` de cada asset referenciado en el HTML (§2.2, paso 4–5) + log de `next start` |
| **SSE buffereado por el servidor/proxy Next** (streaming colapsado a un solo flush al final) | El chat del agente "se cuelga" visualmente y llega todo de golpe | `curl -N -X POST /api/agent/chat` (§2.3 caso A): si los eventos llegan incrementalmente, el streaming pasa intacto. **El e2e con mock NO detecta esto** (el mock ya entrega el body de golpe) — por eso el curl con backend real es obligatorio en la fase 4 |
| **Rewrite roto de `/api/agent/*`** en `vercel.json` al cambiar `framework: vite` → `nextjs` | En producción el chat da fetch_error | Localmente: `curl /api/agent/health` a través del servidor Next (§2.3 caso B). En producción: mismo curl contra el deploy. pytest (TestClient directo) NO lo detecta — prueba la función, no la reescritura |
| **Config de Vitest perdida** al borrar `vite.config.ts` | `pnpm test` no encuentra setup, falla el mock de pretext, o directamente no matchea archivos | Fase 5: `vitest.config.ts` en la raíz con el bloque rescatado + `pnpm test` verde. Si `setup.ts` se pierde, fallan los hooks de pretext primero |
| **Restos de Vite en scripts/port** | `playwright.config.ts` apuntando a `localhost:5173` → webServer nunca arranca | Fase 5: `pnpm test:e2e` (falla por timeout de webServer si el puerto está mal) y grep final de "5173"/"vite" |

---

## 5. QA visual — SOLO para el lead agent (FUERA de alcance de los implementadores)

Los implementadores headless **no verifican nada de esta lista**. Solo el lead agent, con navegador, tras las fases 3 y 5:

- Render del canvas: cards con fondo/borde correctos, drag & drop de cards.
- Dibujo de conectores (`ConnectorLines.tsx`): líneas que siguen a las cards al moverlas, color de conector activo.
- Paleta de comandos (cmdk): abrir con atajo, buscar, cerrar, foco.
- Reflow visual: burbujas del chat (`useBubbleLayout`), logs de cards (`useLogReflow`), texto alrededor de obstáculos (`useTextReflow`) — los tests unitarios verifican la **lógica de layout**, no el pixel-perfect.
- Tipografías Inter / JetBrains Mono renderizando (vs fallback de sistema).
- Animaciones/glow de acento, toolbar flotante posicionada sobre la card seleccionada.
- Consola del navegador manual: errores de hidratación residuales, warnings de React.
- Responsive: viewport móvil con la meta viewport del layout.

---

## 6. Comandos de verificación (copy-paste)

### Gates de cada fase (resumen ejecutable)

```bash
# --- Siempre disponibles ---
pnpm test                       # Vitest (6 archivos, jsdom) — gate lógica frontend
python -m pytest tests/ -v       # pytest (32 tests) — gate backend (frontera de aislamiento)
pnpm lint                       # eslint
pnpm check:deps                 # política de dependencias (importante al añadir `next`)

# --- Con servidor Next corriendo (ajustar puerto si difiere) ---
# pnpm dev   (o: pnpm build && pnpm start)
curl -s -o /dev/null -w "GET / → %{http_code}\n" http://localhost:3000
curl -s http://localhost:3000 | grep -o "<title>[^<]*</title>"
curl -s -o /dev/null -w "favicon → %{http_code}\n" http://localhost:3000/favicon.svg
curl -s -o /dev/null -w "icons → %{http_code}\n"  http://localhost:3000/icons.svg
curl -s http://localhost:3000/api/agent/health

# --- SSE real (requiere uvicorn en :8000 con XAI_API_KEY en .env.local) ---
curl -N -X POST http://localhost:3000/api/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"hello"}],"canvas_state":{"cards":[],"connections":[],"viewport":{"offset":{"x":0,"y":0},"scale":1},"selectedCardId":null,"connectingFromId":null,"toolbarPosition":null,"toolbarVisible":false,"queuedCardIds":[]}}'
# esperado: eventos SSE entrando línea a línea, no un solo flush final

# --- E2E headless (requiere playwright.config.ts ya migrado a :3000/pnpm) ---
pnpm test:e2e

# --- Gate de build (fases 1, 3 y 5) ---
pnpm build                      # next build, cero errores, sin fallos de prerender
```

### Gate final de la migración (fase 5)

```bash
pnpm build && pnpm test && pnpm test:e2e && python -m pytest tests/ -v && pnpm lint && pnpm check:deps && \
grep -ri "vite\|5173" package.json playwright.config.ts src/ e2e/ --include="*" -l | grep -v node_modules
# esperado: todas las suites verdes y el grep final SIN resultados (cero referencias a Vite)
```

---

*Documento generado como parte del plan de migración a Next.js App Router. Basado en el estado real del repo (commit `2a1fa75`, rama `master`).*