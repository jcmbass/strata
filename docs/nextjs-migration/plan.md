# Plan de migración a Next.js (App Router) — Strata

> Audiencia: Josue (dev). Idioma: español; código e identificadores en inglés.
> Repo: `/home/icarus/git-projects/sos`. Estado: producción viva en Vercel.
> Objetivo: portar el FRONTEND de Vite+React 19 SPA a Next.js App Router para poder responder con honestidad "tengo experiencia con Next.js en producción" en entrevistas. El backend FastAPI (`api/`) NO se toca.

---

## 0. Resumen ejecutivo

Strata es una SPA de **una sola vista, 100 % cliente**: no hay router, no hay data fetching inicial, no hay SEO. Todo el árbol cuelga de `src/App.tsx` (providers en cascada: `UndoRedoProvider → CanvasProvider → PipelineRunnerProvider → AgentProvider` + canvas/palette/toolbar). Eso hace la migración **más simple de lo que suena** en un aspecto (no hay que "migrar componentes por rutas") y **más traicionera** en otro: Next.js prerenderiza los client components en el servidor al hacer `next build`, y hay código que **explota sin DOM** (ver riesgo #2).

Recomendación en una línea: **migración in-place en el mismo repo** (Next convive con Vite hasta lograr paridad), con `app/page.tsx` renderizando toda la app con `dynamic(..., { ssr: false })`, el SSE de `streamChat` quedándose **exactamente igual** (fetch + `ReadableStream` en el navegador), y el rewrite de `/api/agent/*` moviéndose de `vercel.json` a `next.config.ts` (Vercel **ignora** los `rewrites` de `vercel.json` cuando el framework es Next.js).

---

## 1. Punto de partida (verificado en el código)

Hechos concretos leídos del repo, que fundamentan cada decisión posterior:

| Qué | Dónde | Detalle |
|---|---|---|
| Entrada Vite | `index.html`, `src/main.tsx` | `<title>Strata — Enterprise Workflow Canvas</title>`, favicon `/favicon.svg` (en `public/`), `createRoot` con `StrictMode` |
| Config build | `vite.config.ts` | plugins `react()` + `tailwindcss()`; `server.proxy` de `/api` a `http://localhost:8000`; bloque `test` (jsdom, `src/tests/setup.ts`, `globals: true`) para Vitest |
| App raíz | `src/App.tsx` | 4 providers + 4 componentes; el `div` raíz ya tiene `h-full w-full overflow-hidden bg-canvas` |
| Estado núcleo | `src/context/CanvasContext.tsx` | `useReducer` + 2 contexts separados (`useCanvasState`/`useCanvasDispatch`, fan-in 9 cada uno); **cero** acceso a browser APIs |
| Undo/Redo | `src/context/UndoRedoContext.tsx` | `window.addEventListener("keydown")` **dentro de** `useEffect` (línea ~137) → seguro para SSR |
| SSE | `src/agent/client.ts` → `streamChat` | `fetch("/api/agent/chat", { method: "POST" })` + `response.body.getReader()` con parseo manual de líneas `data: `. **No usa `EventSource`** |
| Harness agente | `src/agent/harness.ts` (`runAgent`, `executeOp`, `doRollback`, `serializeCanvasState`), `src/agent/transaction.ts` (`snapshot`, `rollback`), `src/agent/AgentProvider.tsx`, `src/agent/useAgent.ts` | puro TypeScript + React, sin Vite-ismos |
| Canvas measure | `src/pretext/useTextReflow.ts`, `useLogReflow.ts`, `useBubbleLayout.ts` | `useMemo` llamando a `prepareWithSegments` de `@chenglou/pretext` **en render** |
| Pretext internals | `node_modules/@chenglou/pretext/dist/measurement.js` | línea 21-25: si no hay `document` intenta `OffscreenCanvas`, y si tampoco existe **`throw new Error('Text measurement requires OffscreenCanvas or a DOM canvas context.')`** |
| ASCII art | `src/components/agent/AsciiFlow.tsx` | `buildPalette()` (línea 53) hace guard `typeof document === "undefined"` → devuelve `[]` en servidor; usa `window.matchMedia` en efecto |
| Palette | `src/components/palette/CommandPalette.tsx` | `cmdk` + `window.addEventListener("keydown", …, { capture: true })` en `useEffect` |
| CSS global | `src/index.css` | `@import "tailwindcss";` + bloque `@theme` (colores `--color-canvas`, `--color-accent`, etc.) + estilos `body`/`#root` con `height: 100vh; overflow: hidden` + keyframes |
| tsconfigs | `tsconfig.json` (solo `references`), `tsconfig.app.json` (src, `types: ["vite/client"]`), `tsconfig.node.json` (`vite.config.ts`), `tsconfig.e2e.json` (`e2e/` + `playwright.config.ts`) | `moduleResolution: "bundler"`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noEmit` |
| Deploy | `vercel.json` | `framework: "vite"`, `buildCommand: "pnpm build"`, `outputDirectory: "dist"`, `functions: { "api/agent.py": { "maxDuration": 60 } }`, rewrite `/api/agent/(.*)` → `/api/agent` |
| Tests | `src/tests/*.test.tsx` (Vitest/jsdom), `e2e/agent-flow.e2e.ts` (Playwright, intercepta `**/api/agent/chat` con `page.route`, baseURL `:5173`, `webServer` = `npm run dev`) | la e2e mockea el SSE a nivel navegador → no depende de FastAPI |
| Política deps | `scripts/enforce-pnpm.mjs` (preinstall), `scripts/check-dependency-policy.mjs` (versión exacta + **≥14 días** publicada), `pnpm-workspace.yaml` (`minimumReleaseAge: 10080` = 7 días, `trustPolicy: no-downgrade`) | **restringe qué versión de `next` puedes instalar** |
| Fuentes | `src/index.css` `--font-sans: "Inter"...`, `--font-mono: "JetBrains Mono"...` | **no se cargan archivos de fuente** en `index.html` — hoy en prod se ven fallbacks del sistema |

Rutas del backend (se mantienen): `api/agent.py` con `@app.post("/api/agent/chat")` y `@app.get("/api/agent/health")`; en Vercel el archivo vive como función en `/api/agent` y el rewrite aplana los subpaths.

---

## 2. Decisión de estructura: in-place en el mismo repo

**Recomendación: migración in-place** (Next.js reemplaza a Vite en la raíz del repo, conviviendo hasta el cutover). No subdirectorio, no monorepo.

Razones atadas al código real:

1. **El frontend es un solo árbol client-side.** No hay rutas, no hay páginas múltiples, no hay posibilidad de "migrar página por página". Mover `src/` a `apps/web/` no compra nada y rompe cosas concretas:
   - `vercel.json` declara `"functions": { "api/agent.py": ... }` — las rutas de `functions` son **relativas a la raíz del proyecto Vercel**. Si la raíz del proyecto pasa a ser `apps/web`, la función FastAPI de `api/` deja de desplegarse. Es el punto de fallo más caro de la migración, y el subdirectorio lo introduce gratis.
   - `playwright.config.ts`, `tsconfig.e2e.json`, `scripts/check-dependency-policy.mjs` (lee `../package.json` desde `scripts/`) y `pnpm-lock.yaml` tendrían que reacomodarse sin beneficio alguno.
2. **Next convive trivialmente con Vite en el mismo repo**: Next solo necesita `app/`, `next.config.ts` y `postcss.config.mjs`, e importa el código existente con imports relativos (`../src/App`). Vite sigue usando `index.html` + `src/main.tsx` sin enterarse de que Next existe. Ambos pueden compilar en paralelo hasta el cutover.
3. **La migración real no es de componentes, es de infraestructura.** El 100 % del código de `src/` (contexts, hooks, agent, components) se mueve **sin tocar una línea** — no importa si lo haces hoy o en la fase 5. El trabajo estándar está en: layout/metadata, CSS, rewrites de Vercel, y tests.

Estructura final (target):

```
/                       (raíz igual que hoy; api/ intacto)
├── app/
│   ├── layout.tsx      (metadata + import de globals.css + <body>)
│   └── page.tsx        ("use client" + dynamic ssr:false → src/App)
├── src/                (tal cual hoy, App.tsx incluido)
├── next.config.ts      (rewrites /api/agent/*)
├── postcss.config.mjs  (@tailwindcss/postcss)
├── vitest.config.ts    (lo que hoy vive en vite.config.ts test{})
└── vercel.json         (solo functions; sin framework/buildCommand/outputDirectory/rewrites)
```

---

## 3. Especificidad de App Router: qué es client, qué es server, y a dónde va cada archivo de hoy

### 3.1 El boundary `"use client"`

Todo el árbol de Strata es cliente; el único server component de la app será el layout. Regla concreta:

- `app/layout.tsx` — **server component**. Solo metadata, import de CSS y `<body>`.
- `app/page.tsx` — client component con **render client-only**:

```tsx
// app/page.tsx
"use client";
import dynamic from "next/dynamic";
const Strata = dynamic(() => import("../src/App"), {
  ssr: false, // ver riesgo #2: pretext lanza throw sin DOM canvas
  loading: () => <div className="h-full w-full bg-canvas" />, // evita flash blanco
});
export default function Page() { return <Strata />; }
```

**Por qué `ssr: false` y no solo `"use client"`**: en App Router un client component **igual se prerenderiza a HTML en el servidor durante `next build`**. `"use client"` no significa "esto corre solo en el navegador", significa "esto también se hidrata en el navegador". Y Strata tiene medición de texto en render:

- `src/pretext/useTextReflow.ts` (y `useLogReflow`, `useBubbleLayout`) llaman a `prepareWithSegments(...)` de `@chenglou/pretext` dentro de `useMemo`, es decir **en el pase de render**. En `@chenglou/pretext/dist/measurement.js`, sin `document` y sin `OffscreenCanvas` (Node no tiene `OffscreenCanvas`), eso **lanza un `throw`** y `next build` muere.
- `src/components/agent/AsciiFlow.tsx` → `buildPalette()` (línea 53) sí tiene guard `typeof document === "undefined"` y devuelve `[]`, pero eso genera un HTML servidor ≠ HTML cliente → hydration mismatch.

Conclusión honesta: para una herramienta canvas sin requisitos de SEO/contenido indexable, `ssr: false` es la solución correcta, no un parche. El "trabajo App Router" real de Strata es **definir bien el layout server + saber por qué el resto NO puede prerenderizarse** — y eso es exactamente lo que podrás contar en una entrevista.

No hace falta poner `"use client"` en cada archivo de `src/`: la directiva se hereda desde `app/page.tsx` hacia el árbol importado. Los archivos de `src/` quedan intactos y Vite-compatible durante toda la coexistencia.

### 3.2 Destino de cada archivo de infraestructura

| Archivo hoy | Destino |
|---|---|
| `index.html` (title, meta, favicon) | `app/layout.tsx`: `export const metadata: Metadata = { title: "Strata — Enterprise Workflow Canvas" }` + `icons: { icon: "/favicon.svg" }`. `public/favicon.svg` se sirve igual en Next (carpeta `public/` es idéntica). `lang="en"` va en `<html lang="en">` del layout. |
| `src/main.tsx` | **Se elimina** en la fase de limpieza. Su único contenido (`createRoot`, `StrictMode`, import de `index.css`) lo absorben el layout (CSS) y Next (mount). `StrictMode` ya lo aplica React 19 en dev por defecto en Next. |
| `vite.config.ts` | **Se elimina**. El bloque `test` se muda a `vitest.config.ts` (ver §3.4); el proxy `/api` lo cubren los rewrites de `next.config.ts` (ver §4). |
| `tsconfig.app.json` | **Se pliega en `tsconfig.json`** (Next gestiona el tsconfig raíz y crea `next-env.d.ts` en el primer `next dev`/`next build`). Cambios concretos: quitar `types: ["vite/client"]` (Next inyecta sus tipos vía `next-env.d.ts`), quitar `allowImportingTsExtensions` si molesta al build (Next lo tolera con `noEmit`, evaluar), mantener `verbatimModuleSyntax`/`erasableSyntaxOnly`/`noUnusedLocals` — son compatibles con Next 15+. |
| `tsconfig.node.json` | **Se elimina** (su único `include` era `vite.config.ts`). El tipado de `next.config.ts` lo da `import type { NextConfig } from "next"`. |
| `tsconfig.e2e.json` | **Queda igual** (Playwright corre fuera del build de Next). |
| `src/index.css` | Queda en su ruta durante la coexistencia (lo importa `app/layout.tsx` con import relativo); en la limpieza se puede mover a `app/globals.css` por convención. Ver §5. |

### 3.3 Punto fácil de olvidar: el selector `#root`

`src/index.css` tiene:

```css
#root { height: 100vh; width: 100vw; }
```

Next no genera un `<div id="root">`. Hay que reemplazarlo — la forma con menos fricción es darle la altura al wrapper de `app/page.tsx` (`h-dvh` o mantener los estilos de `body` que ya existen: `body { height: 100vh; overflow: hidden; }` en `index.css` ya cubre el viewport) y confiar en el `h-full w-full` que `src/App.tsx` ya tiene. Si no se hace, el canvas puede quedar con altura 0 y el bug aparece como "pantalla en blanco" — difícil de rastrear.

### 3.4 Vitest sin `vite.config.ts`

El bloque `test` de `vite.config.ts` se muda tal cual a un `vitest.config.ts` nuevo:

```ts
import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./src/tests/setup.ts"],
    globals: true,
    css: false,
  },
});
```

Vitest 4 trae Vite internamente (dependencia propia), así que quitar `vite` de `devDependencies` no rompe los tests. El JSX/TSX lo transforma esbuild; `@vitejs/plugin-react` no es necesario para Vitest. Los 6 archivos de `src/tests/` (incluido el mock de `@chenglou/pretext` en `setup.ts`) no cambian.

---

## 4. SSE/streaming: `streamChat` no se toca

`src/agent/client.ts` → `streamChat` hace:

```ts
response = await fetch("/api/agent/chat", { method: "POST", ... });
const reader = response.body.getReader(); // parse manual de líneas "data: ..."
```

Hechos que deciden la recomendación:

1. **Ya es la arquitectura correcta para Next.** POST + `ReadableStream` leído incrementalmente en el navegador es exactamente el patrón que App Router espera para streaming desde el cliente. `EventSource` ni se usa (y no serviría: es GET-only). **Cero cambios en `client.ts`, `AgentProvider`, `harness` ni `useAgent`.**
2. **No hace falta un route handler de Next como proxy** (p. ej. `app/api/chat/route.ts` re-transmitiendo el SSE). Hoy el flujo es: navegador → Vercel rewrite → función Python `api/agent.py`. Meter un route handler Node en el medio añadiría un hop, buffering potencial del stream (los tokens dejarían de fluir suave), y código nuevo que mantener — sin ganar nada: el endpoint ya vive en el mismo dominio y mismo proyecto Vercel.
3. **Lo que sí cambia es dónde vive el rewrite.** Hoy `vercel.json` lo declara; bajo framework Next.js, **Vercel ignora los `rewrites` de `vercel.json`** y exige `next.config.ts`. Es el riesgo #1 de este plan.

`next.config.ts` (dev + prod en un solo lugar):

```ts
import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/agent/:path*",
        // En dev apuntamos al uvicorn local (mismo rol que el
        // server.proxy de vite.config.ts); en prod a la función Vercel.
        destination: isDev
          ? "http://localhost:8000/api/agent/:path*"
          : "/api/agent",
      },
    ];
  },
};

export default nextConfig;
```

Notas:

- El rewrite de prod replica **exactamente** el de `vercel.json` (`/api/agent/(.*)` → `/api/agent`): aplana `/api/agent/chat` hacia la función `api/agent.py`, que internamente expone `@app.post("/api/agent/chat")` y `@app.get("/api/agent/health")`.
- En dev, el destination externo preserva el subpath contra `uvicorn api.agent:app --port 8000`, igual que hacía el proxy de Vite.
- Los handlers de abort (`AbortError` → return silencioso en `streamChat`) y la interfaz `StreamHandlers` (onToken/onToolCall/onToolResult/onDone/onError) son agnósticos del framework.

---

## 5. Tailwind v4 y CSS

Hoy: plugin `@tailwindcss/vite` en `vite.config.ts` + `@import "tailwindcss"` en `src/index.css`.

En Next.js el plugin correcto para Tailwind v4 es el de PostCSS:

1. Dependencia: `pnpm add -D @tailwindcss/postcss` (misma versión 4.2.4 que `tailwindcss` — ya publicada hace >14 días, cumple la política).
2. Crear `postcss.config.mjs`:

```js
export default { plugins: { "@tailwindcss/postcss": {} } };
```

3. `src/index.css` **no cambia ni un carácter**: `@import "tailwindcss";`, el bloque `@theme` completo (`--color-canvas`, `--color-accent`, `--font-sans`, etc.), keyframes (`card-appear`, `cursor-blink`, `palette-in`) y clases `.frag--*` funcionan idéntico. Solo se corrige el selector `#root` (§3.3).
4. Se importa desde `app/layout.tsx`: `import "../src/index.css"` (path relativo durante coexistencia; `app/globals.css` tras la limpieza).
5. Quitar `@tailwindcss/vite` de `devDependencies` solo en la fase de limpieza (Vite lo necesita hasta el cutover).

Fonts: `index.html` **no** carga Inter ni JetBrains Mono (solo están en el stack de `--font-sans`/`--font-mono` como nombres). Nada que migrar. Mejora opcional post-migración: `next/font/google` para Inter y JetBrains Mono — hoy en producción se ven fallbacks del sistema y quizá nadie lo notó. No bloquea la migración; listar como pregunta abierta.

---

## 6. Cambios en el deploy de Vercel

`vercel.json` hoy:

```json
{
  "buildCommand": "pnpm build",
  "outputDirectory": "dist",
  "framework": "vite",
  "functions": { "api/agent.py": { "maxDuration": 60 } },
  "rewrites": [ { "source": "/api/agent/(.*)", "destination": "/api/agent" } ]
}
```

`vercel.json` después del cutover:

```json
{
  "functions": { "api/agent.py": { "maxDuration": 60 } }
}
```

Cambio por cambio:

- **`framework`**: quitar la clave (o poner `"nextjs"`). Vercel autodetecta Next por la dependencia en `package.json`; el preset aplica build command (`next build`) y output (`.next`) por sí solo.
- **`buildCommand` / `outputDirectory`**: eliminar — el preset de Next los define y estas claves confundirían al build (apuntarían a un `dist/` muerto).
- **`rewrites`**: mover a `next.config.ts` (§4). **Este es el cambio que rompe el agente en producción si se olvida** — el resto de la app se vería bien y `/api/agent/chat` daría 404.
- **`functions`**: **se queda** — las funciones Python se siguen declarando en `vercel.json` aunque el framework sea Next. El bloque es compatible y `maxDuration: 60` se conserva (el loop Grok lo necesita).

Chequeos del proyecto Vercel (dashboard): Framework preset pasará de "Vite" a "Next.js" en el deploy del cutover; el runtime de `api/agent.py` se sigue detectando como Python por la extensión `.py` + `requirements.txt` en la raíz. Root Directory del proyecto debe seguir siendo la raíz del repo (otro argumento contra el subdirectorio, §2).

Rollback: los deploys de Vercel son inmutables — `vercel rollback` (o "Instant Rollback" en el dashboard) vuelve al último build Vite sin recompilar. Eso hace que el cutover sea de bajo riesgo siempre que se haga un deploy verde justo antes.

---

## 7. Plan por fases (sesiones de 45-60 min, 3/semana)

Principio rector: **Vite sigue siendo la fuente de producción hasta la fase 5**. Cada fase termina en un estado commiteable y desplegable; nada intermedio rompe prod.

### Fase 0 — Línea base y rama (30-45 min) · Shippable: nada cambia
- Crear rama `nextjs-migration` desde master limpio.
- Correr y documentar la línea base verde: `pnpm test` (6 archivos Vitest), `pnpm test:e2e`, `pnpm lint`, `pnpm check:deps`, deploy actual vivo.
- Elegir versión de `next`: debe ser exacta (`x.y.z`) y publicada **hace ≥14 días** (regla de `scripts/check-dependency-policy.mjs`, MIN_DEPENDENCY_AGE_DAYS=14) y ≥7 días (`minimumReleaseAge` de `pnpm-workspace.yaml` — pnpm lo impone solo al instalar). Anotar la versión elegida.
- **Verificación**: todo verde en la rama. **Qué puede romper**: nada.

### Fase 1 — Scaffold Next en paralelo (1 sesión) · Shippable: rama con Next corriendo
- `pnpm add next@<versión elegida>` + `pnpm add -D @tailwindcss/postcss`.
- Crear `next.config.ts` (§4), `postcss.config.mjs` (§5), `app/layout.tsx` y `app/page.tsx` (§3.1).
- Corregir el selector `#root` en `src/index.css` (§3.3) — compatible con Vite también.
- Scripts en `package.json` **sin tocar los existentes**: agregar `dev:next` (`next dev`), `build:next` (`next build`), `start:next` (`next start`).
- **Verificación**: `pnpm dev:next` + `uvicorn api.agent:app --port 8000` → abrir `localhost:3000`, prompt de agente real (o mock con `page.route`), Ctrl+K palette, drag/zoom, undo/redo, Run pipeline. Además verificar que `pnpm dev` (Vite, :5173) sigue sirviendo la app igual.
- **Qué puede romper**: `next build` puede fallar por prerender (si alguien lo corre antes de tener `ssr: false` — ya cubierto en §3.1); el `dev:next` en puerto 3000 puede chocar si hay otro proceso. **Vite/prod intactos.**

### Fase 2 — Metadata, favicon y shell completo (0.5-1 sesión) · Shippable: rama
- `app/layout.tsx` completo: `<html lang="en">`, `metadata` con title exacto de `index.html`, `icons`, import del CSS; clase de fondo en `<body>` para evitar flash blanco antes del CSS.
- Comparar lado a lado `:5173` (Vite) vs `:3000` (Next): favicon, title, colores del theme, fuente efectiva (DevTools → Computed → font-family), tamaño del viewport al redimensionar.
- **Verificación**: `pnpm test` sigue verde (Vitest no depende de esto). Diff visual 1:1 entre ambos servidores.
- **Qué puede romper**: nada en producción; solo la rama.

### Fase 3 — Tests corriendo contra Next (1 sesión) · Shippable: rama con suites verdes bajo Next
- Crear `vitest.config.ts` (§3.4) y verificar `pnpm test` verde **con Next como marco mental** (Vitest es agnóstico, pero confirma que nada en `src/` dependía de `vite/client`).
- `playwright.config.ts`: `baseURL: "http://localhost:3000"`, `webServer.command: "pnpm dev:next"`. El resto no cambia: la e2e intercepta `**/api/agent/chat` a nivel navegador, así que `page.route` sigue funcionando idéntico porque `streamChat` hace un fetch real del navegador.
- Correr `pnpm test:e2e` contra Next dev.
- **Verificación**: `pnpm test` y `pnpm test:e2e` verdes apuntando a Next. Vite queda como build de respaldo.
- **Qué puede romper**: timing del `webServer` (Next tarda más en arrancar que Vite — subir `timeout` a 90_000 si hace falta).

### Fase 4 — Cutover de scripts + Vercel (1 sesión) · Shippable: PRODUCCIÓN en Next
- `package.json`: `dev` → `next dev`, `build` → `next build`, `preview` → `next start`; eliminar `dev:next`/`build:next`.
- `vercel.json` → dejar solo el bloque `functions` (§6).
- Deploy a producción. **Checklist obligatorio en la URL viva**: (1) `GET /api/agent/health` responde 200; (2) un prompt real genera pipeline con tokens en streaming (prueba el flujo completo: hint → 5 stages → conexiones → Run pipeline → todos success); (3) F5 duro y navegación básica; (4) logs de la función en el dashboard.
- Si algo falla: `vercel rollback` al deploy Vite anterior y diagnosticar en un deploy de preview.
- **Verificación**: URL de producción idéntica en comportamiento. **Qué puede romper**: el rewrite (riesgo #1), detección del framework en el proyecto Vercel, build de la función Python junto al preset Next.

### Fase 5 — Limpieza de Vite (1 sesión) · Shippable: repo sin Vite
- Eliminar archivos: `index.html`, `src/main.tsx`, `vite.config.ts`, `tsconfig.node.json`, `eslint-plugin-react-refresh` de `devDependencies` (regla pensada para HMR de Vite; revisar su bloque en `eslint.config.js`).
- Eliminar deps: `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, (evaluar `vitest` explícito ya está bien quedarse).
- Plegar `tsconfig.app.json` en `tsconfig.json` (Next lo gestiona; borrar `references`), mantener `tsconfig.e2e.json`.
- Mover `src/index.css` → `app/globals.css` (opcional, por convención) actualizando el import del layout.
- Actualizar `README.md` (los comandos de dev cambian de "Vite on :5173" a "Next on :3000").
- **Verificación**: `pnpm build` (ahora Next) verde, `pnpm test`, `pnpm test:e2e`, `pnpm lint`, `pnpm check:deps` verde, deploy verde.
- **Qué puede romper**: imports que referenciaran archivos borrados (`main.tsx` no lo referencia nadie fuera de `index.html`; verificar `tsc -b` tras plegar tsconfigs).

### Fase 6 — Verificación final y relato (0.5 sesión) · Shippable: cierre
- e2e completa contra producción, no contra dev.
- Recorrer la Definition of Done (§9) ítem por ítem.
- (Opcional, no bloquea) `next/font`, migrar eslint a `eslint-plugin-next`-amigable, analizar el bundle (`.next` vs `dist`).

**Total: ~6 sesiones ≈ 2 semanas calendario** a ritmo 3/semana.

---

## 8. Riesgos y orden de ataque (rankeados)

1. **ALTO — Rewrite de `/api/agent/*` perdido en el cutover.** Vercel ignora `rewrites` de `vercel.json` bajo framework Next; si no está en `next.config.ts`, prod sirve la UI pero el agente da 404. Toca: `vercel.json`, `next.config.ts`, `src/agent/client.ts` (que llama a `/api/agent/chat`). Mitigación: fase 4 con checklist de `health` + chat real ANTES de cerrar el deploy; rollback inmediato disponible.
2. **ALTO — Prerender de `next build` revienta con `@chenglou/pretext`.** `src/pretext/useTextReflow.ts`/`useLogReflow.ts`/`useBubbleLayout.ts` miden texto en `useMemo` durante render; `node_modules/@chenglou/pretext/dist/measurement.js` hace `throw` sin DOM ni OffscreenCanvas. Toca: los 3 hooks de `src/pretext/` y `src/components/agent/AsciiFlow.tsx` (`buildPalette`, que además diverge servidor/cliente → hydration mismatch). Mitigación: `app/page.tsx` con `dynamic(..., { ssr: false })` — ya incorporado en fase 1. **Este es el hallazgo que hace la migración más riesgosa de lo que asume una SPA "normal": no basta con `"use client"`.**
3. **MEDIO — Selector `#root` en `src/index.css`.** Sin `#root`, el contenedor pierde `height: 100vh` → canvas invisible ("pantalla en blanco") y el error no suena a CSS. Mitigación: fix en fase 1, no postergar.
4. **MEDIO — Deriva de tests.** Hasta la fase 3, las suites siguen corriendo contra Vite; un bug introducido solo bajo Next pasa inadvertido. Mitigación: fase 3 explícita ANTES del cutover, no después.
5. **MEDIO — Política de dependencias.** `scripts/check-dependency-policy.mjs` exige versión exacta + ≥14 días de publicada; `pnpm-workspace.yaml` añade `minimumReleaseAge: 10080` (7 días) y `trustPolicy: no-downgrade`. La versión de `next` no puede ser la del día. Mitigación: elegir versión en fase 0 y dejar que `check:deps` la valide.
6. **BAJO — Proxy de dev.** Next no tiene `server.proxy` como Vite; el rewrite condicional a `http://localhost:8000` (§4) lo cubre, pero conviene probarlo con un chat real en dev en la fase 1 (no solo el e2e mockeado).
7. **BAJO — Config de ESLint/React-doctor.** `eslint-plugin-react-refresh` y las reglas `react-doctor` del repo asumen contexto Vite/React SPA; pueden quejarse de `app/` (p. ej. por export default en page). Mitigación: ajustar `eslint.config.js` en la limpieza; no bloquea el cutover.

Hallazgo explícito de riesgo adicional (pedido por el brief): el uso de `window`/`document` en componentes está, en todos los casos verificados, **dentro de `useEffect`** (`UndoRedoContext.tsx` KeyboardShortcuts, `CommandPalette.tsx`, `FloatingToolbar.tsx`, `useCardRunner.ts`, `ConnectorLines.tsx`) — seguro para SSR. Las dos excepciones son las del riesgo #2 (render-time): pretext en render y `AsciiFlow.buildPalette` (que tiene guard pero diverge). `src/components/canvas/DrawboardCanvas.tsx` no toca browser APIs directamente.

---

## 9. Definition of Done

La migración está completa cuando:

1. **Producción**: la URL viva de Vercel sirve la app construida con `next build` (framework Next.js detectado) con comportamiento idéntico: prompt → streaming de tokens → creación de pipeline → conexiones → Run pipeline verde, palette Ctrl+K, drag/resize/zoom/pan, undo/redo, activity log, abort con Escape.
2. **Backend intacto**: `api/` sin cambios; `GET /api/agent/health` 200 en prod; `maxDuration: 60` conservado en `vercel.json`.
3. **Tests**: `pnpm test` (Vitest, 6 archivos en `src/tests/`) verde; `pnpm test:e2e` (Playwright, `agent-flow.e2e.ts`) verde contra el server Next; `pnpm lint` y `tsc` limpios; `pnpm check:deps` verde.
4. **Repo limpio**: sin `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `index.html`, `src/main.tsx`, `vite.config.ts`, `tsconfig.node.json`; `vercel.json` reducido al bloque `functions`; rewrites viviendo en `next.config.ts`.
5. **Lo que el owner puede afirmar honestamente en una entrevista**: "Migré una SPA React 19 en producción (con usuarios y despliegue continuo) a Next.js App Router en el mismo proyecto Vercel: definí el boundary server/client (layout server + app client-only con `ssr: false` por medición de texto en canvas), mantuve streaming SSE por fetch/ReadableStream, integré rewrites de API con una función Python coexistente, porté la suite de tests (Vitest + Playwright), y ejecuté el cutover con rollback en Vercel sin downtime perceptible."

---

## 10. Preguntas abiertas para el QA-plan

1. **Vercel + Next + función Python en el mismo proyecto**: ¿el bloque `functions` de `vercel.json` se respeta igual cuando el preset pasa a Next.js? Verificar en un **deploy de preview en la fase 1-2** (no esperar al cutover). Es la suposición más grande del plan.
2. **Duración del arranque de `next dev` para Playwright**: ¿el `webServer.timeout` de 60s alcanza, o hay que subirlo? (Fase 3.)
3. **Fuentes**: ¿se adopta `next/font` para Inter/JetBrains Mono, o se acepta que hoy se ven fallbacks del sistema? Decidir antes del cierre para no reabrir el layout después.
4. **`public/icons.svg`**: ninguna referencia encontrada en `src/` ni `index.html` — ¿es asset muerto? (Candidato a limpieza; confirmar que nada externo lo linkea.)
5. **Estrategia tsconfig final**: ¿un solo `tsconfig.json` gestionado por Next + `tsconfig.e2e.json` separado, o mantener `references`? Next puede reescribir claves del tsconfig raíz en cada build — decidir si se acepta esa gestión automática o se congela con `typescript.ignoreBuildErrors`-style overrides (no recomendado, pero hay que elegir conscientemente).
6. **`allowImportingTsExtensions` + `verbatimModuleSyntax` bajo Next**: confirmar que `next build` los tolera con `noEmit: true`; si el tsconfig de Next los elimina al patchear, ¿algún import `.tsx` explícito se rompe? (Solo `src/main.tsx` usa extensión explícita y se elimina; verificar.)
7. **Abort del stream y navegación**: con `ssr: false` la app nunca hace navegación client-side, pero ¿el QA debe cubrir que un abort de Escape durante streaming no deja handlers colgando bajo el runtime de Next (React 19 hydration timing distinto a Vite CSR)? La e2e actual no prueba el abort.
8. **`types.gen.ts` es un espejo manual de `api/schemas.py`** (comentario: "Run `make gen-types`" — no existe Makefile). La migración no lo toca, pero el QA debería confirmar que el archivo no quedó divergente durante las semanas del plan.
9. **`scripts/check-dependency-policy.mjs` con `next` en el grafo**: añadir una dependencia grande con muchas transparencias — ¿el script valida solo deps directas? (Lee `dependencies`/`devDependencies` de `package.json`, parece que sí — confirmar que `pnpm install` de `next` no dispara el `minimumReleaseAge` para subdeps de forma que bloquee el install.)
10. **Paridad de bundle/perf**: ¿se exige comparar tamaño inicial Vite vs Next (dist vs .next) o solo paridad funcional? Definir el criterio para no reabrir la migración por "perf" sin datos.