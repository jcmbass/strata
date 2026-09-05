# Strata — Dev Log

Registro cronológico de desarrollo, decisiones y bugs. Orden: más reciente al final.

---

## 2026-05-25 — Día 1: Infraestructura base (Python proxy + cliente TypeScript)

### Contexto
Tras dos sesiones de planning (`/office-hours` + `/plan-eng-review`), el plan de 8 días quedó aprobado. El pivot clave: en lugar de llamar a xAI directamente desde el browser, se pone un proxy FastAPI en Vercel serverless functions entre el frontend y la API. Esto resuelve tres problemas de una vez: (1) la API key nunca llega al browser, (2) el stack se vuelve Python+React (full-stack), y (3) el streaming SSE pasa por el servidor donde se puede rate-limitar y mapear errores.

### Lo que se construyó

**Python layer (`api/`)**
- `api/__init__.py` — módulo vacío para que Python trate `api/` como paquete.
- `api/schemas.py` — Pydantic models: `Op` con 6 variantes discriminadas (`create_card`, `delete_card`, `connect_cards`, `disconnect_cards`, `move_card`, `set_label`), `SerializedCanvasState`, `ChatRequest`. Single source of truth para tipos compartidos Python↔TypeScript.
- `api/rate_limit.py` — `RateLimiter` basado en sliding window (token bucket). 10 req/min por IP. Thread-safe con `threading.Lock`. In-memory (no distribuido — suficiente para demo).
- `api/tools.py` — Definiciones JSON Schema de las 2 tools del agente (`get_state`, `apply_canvas_ops`) en el formato que espera la xAI API (OpenAI-compatible). Incluye `execute_tool()` que valida ops server-side y devuelve resultado para la siguiente iteración del loop.
- `api/agent.py` — FastAPI ASGI app. Ruta `POST /api/agent/chat` que: (a) aplica rate limiting por IP, (b) construye system prompt con estado del canvas inyectado, (c) corre el loop agente multi-turno (máx 5 iteraciones) llamando a `https://api.x.ai/v1/chat/completions` con streaming, (d) acumula tool_calls chunk a chunk (por índice, no por ID, ya que el ID solo llega en el primer chunk del stream), (e) ejecuta cada tool call y emite eventos SSE tipados al cliente. Ruta `GET /api/agent/health` para smoke test. CORS configurado para localhost:5173 y *.vercel.app.

**TypeScript layer (`src/agent/`)**
- `src/agent/types.gen.ts` — Mirror manual de `api/schemas.py`. Tipos: `StreamEvent` (union discriminada), `Op` (union discriminada), `ChatMessage`, `SerializedCanvasState`, `ChatRequest`. Anotado con instrucción de codegen para cuando se agregue `datamodel-code-generator`.
- `src/agent/transaction.ts` — `snapshot(state)` hace deep-clone vía `JSON.parse(JSON.stringify(...))`. `rollback(saved, dispatch)` emite `RESET_CANVAS` al reducer de CanvasContext. Usado por el harness para revertir un batch fallido.
- `src/agent/client.ts` — `streamChat(request, handlers, signal)` hace `fetch` a `/api/agent/chat`, lee el body como stream de bytes, decodifica línea por línea, parsea eventos SSE y llama al handler correspondiente. Maneja AbortSignal para que el usuario pueda cancelar. Maneja errores de red, HTTP no-200, y stream interrumpido.

**Cambios a archivos existentes**
- `src/context/CanvasContext.tsx` — Se agregaron dos acciones al reducer:
  - `UPDATE_CARD_TITLE` — necesaria para el op `set_label` del agente.
  - `RESET_CANVAS` — reemplaza todo el estado; usada por `rollback()` en `transaction.ts`.
- `vite.config.ts` — Se agregó `server.proxy`: `/api/*` → `http://localhost:8000` para desarrollo local (en producción, Vercel sirve directamente las Python functions).
- `.gitignore` — Se agregaron `.venv/`, `__pycache__/`, `*.pyc`.

**Archivos de infraestructura**
- `.env.local` — `XAI_API_KEY` + `XAI_MODEL=grok-3-mini`. Gitignoreado via `*.local`.
- `requirements.txt` — `fastapi`, `uvicorn[standard]`, `httpx`, `python-dotenv`.
- `vercel.json` — `framework: vite`, `outputDirectory: dist`, Python runtime 3.12 para `api/**/*.py`.
- `.venv/` — Virtualenv local (gitignoreado).

### Verificación
- `python -c "from api.schemas import ...; from api.tools import ...; from api.rate_limit import ..."` → todos los imports OK.
- Smoke test manual de schemas, tools y rate limiter → resultados correctos.
- `FastAPI app loaded` + routes `['/api/agent/chat', '/api/agent/health']` confirmados.
- `uvicorn api.agent:app --port 8000` → `GET /api/agent/health` → `{"status":"ok","model":"grok-3-mini"}` ✅
- `npx tsc --noEmit` → 0 errores ✅
- `npm test` → 3 archivos, 11 tests, todos passed ✅

### Bugs / decisiones de implementación
- **Bug de acumulación de tool_calls:** el stream de xAI envía el `id` del tool call solo en el primer chunk; los chunks siguientes solo traen `index` + `function.arguments`. Si se usa el `id` como key del buffer, los chunks sin ID se pierden. **Solución:** usar `index` (integer) como key del buffer `dict[int, dict]`. El `id` se guarda cuando llega (primer chunk) y se reutiliza en los siguientes.

---

## 2026-05-25 — Días 2-3-4 (compactados): Harness + Hook + Tests

### Contexto
Compactamos 3 días en una sesión porque al terminar el Día 1 ya teníamos `api/agent.py` completo (era Día 2) y `transaction.ts` (era Día 3). La sesión se dedicó al corazón del sistema del lado TypeScript + todos los tests.

### Cambios a archivos existentes

**`src/context/UndoRedoContext.tsx`**
- Se agregó `pushCommandSilent(cmd)` al contexto: push al stack de undo SIN llamar `execute()`. Necesario para el harness, que ya aplicó las ops al canvas y no debe re-ejecutarlas al registrarlas en el undo stack. El `pushCommand` existente llama `execute()` internamente — eso causaría cards duplicadas si el harness lo usara.

**`src/context/CanvasContext.tsx`**
- Se agregó acción `UPDATE_CARD_TITLE` — para el op `set_label` del agente.
- Se agregó acción `RESET_CANVAS` — reemplaza todo el estado; usada por `rollback()` en `transaction.ts`.

### Nuevos archivos

**`src/agent/harness.ts`** — Núcleo del sistema agente del lado cliente.
- `serializeCanvasState()` — convierte `CanvasState` (formato React, `position.x`, `size.width`) al formato plano de la API (`x`, `width`).
- `executeOp(op, dispatch)` — ejecuta un `Op` del discriminated union contra el `dispatch` de CanvasContext. 6 variantes: create_card, delete_card, connect_cards, disconnect_cards, move_card, set_label. Retorna `boolean` para detección de ops desconocidas.
- `runAgent(userMessage, history, callbacks, signal)` — loop principal:
  1. Toma snapshot del canvas antes del batch.
  2. Llama `streamChat` con el estado serializado.
  3. En `onToolCall / apply_canvas_ops` → ejecuta cada op inmediatamente en el canvas via dispatch.
  4. En `onToolResult` con `success: false` → rollback + onError.
  5. En `onError` → rollback (si hubo ops) + onError.
  6. En `onDone` → `pushCommandSilent` con execute (re-aplica ops) y undo (rollback snapshot) para que Ctrl+Z funcione.
  7. Flag `failed` + controlador interno de AbortController para ignorar eventos posteriores a un fallo (evita rollback doble).

**`src/agent/useAgent.ts`** — Hook React que conecta harness + ActivityLog + CanvasContext + UndoRedo.
- Estado: `status` ("idle" | "running" | "done" | "error"), `log` (array de `AgentLogEntry`).
- `submit(message)` — lanza el agent loop, no-op si ya está corriendo, ignora strings vacíos.
- `abort()` — cancela el AbortController activo, regresa a idle.
- `clearLog()` — limpia el log y el historial de conversación.
- Manejo de historial multi-turno: guarda pares user+assistant en `historyRef` después de cada run exitoso para que el próximo mensaje tenga contexto.
- Entry de assistant para streaming: se crea vacía al inicio del run y se actualiza token a token con `setLog(prev => prev.map(...))`.
- ID generator simple: contador `_idCounter` + timestamp (no necesita UUID para el log).
- Timeout de 800ms después de `done` para volver a idle (permite que el UI refleje el estado "done" brevemente).

**`tests/conftest.py`** — Fixture del TestClient FastAPI + fixture `autouse` que resetea el rate limiter entre tests para evitar bleed-over entre tests del mismo archivo.

**`tests/test_schemas.py`** (7 tests) — Validación Pydantic: defaults de `CreateCardOp`, roles válidos/inválidos de `ChatMessage`, defaults de `SerializedCanvasState`.

**`tests/test_rate_limit.py`** (4 tests) — `RateLimiter` unit: permite hasta limit, bloquea al superarlo, IPs independientes, evicción de entradas expiradas.

**`tests/test_agent_api.py`** (7 tests) — Tests del endpoint FastAPI con xAI mockeado via `unittest.mock.patch` en `httpx.AsyncClient`:
  - Health check
  - Error config (sin XAI_API_KEY)
  - Rate limit 429 después de 10 requests
  - Stream de token events
  - Stream de tool_call + tool_result events
  - xAI 401 → auth error SSE
  - xAI 429 → rate_limit error SSE

**`src/tests/transaction.test.ts`** (7 tests) — `snapshot()`: copia profunda sin referencias compartidas; `rollback()`: dispatch RESET_CANVAS exactamente una vez.

**`src/tests/harness.test.ts`** (26 tests) — `serializeCanvasState`, `executeOp` (6 variantes), `runAgent` (13 casos: happy path, rollback en error, rollback en tool_result fallo, no-rollback sin ops, undo command push, label truncado, doble-fallo ignorado, historial multi-turno).

### Resultado
- **TypeScript:** 5 archivos de test, **40 tests**, todos passed ✅
- **Python:** 3 archivos de test, **18 tests**, todos passed ✅
- **`npx tsc --noEmit`** → 0 errores ✅
- **Total acumulado:** 58 tests, 0 fallos

---

## 2026-05-25 — Día 5: Chat UI + Card animations

### Contexto
Transformar `ActivityLog.tsx` de log pasivo a interfaz de chat interactiva. El componente ahora es el punto de entrada del usuario para hablar con el agente. Se agrega animación de aparición a las cards para el efecto "optimistic UI" visible durante el streaming.

### Cambios a archivos existentes

**`src/index.css`**
- Animación `@keyframes card-appear`: las cards nuevas hacen fade-in + scale desde 0.95 en 220ms. Aplica a TODAS las cards (user-created y agent-created), lo que es deliberado — da feedback visual de creación.
- Animación `.cursor-blink`: `@keyframes` step-start a 0.9s para el cursor de streaming en mensajes del assistant. Usa `step-start` para un blink abrupto (más natural que fade).

**`src/components/cards/Card.tsx`**
- Se agrega `animation: "card-appear 0.22s ease-out both"` al style prop del div raíz. `both` asegura que la card empieza invisible y termina opaca. React monta un nuevo componente por cada card nueva, por lo que la animación se dispara exactamente una vez por card.

**`src/components/activity/ActivityLog.tsx`** — reescritura completa.

### Arquitectura del nuevo ActivityLog

**Componentes internos:**
- `StatusPill` — badge visual "● Running" / "● Error" en el header.
- `UserBubble` — burbuja derecha con `bg-accent/15`. Max-width 88%, wraps en múltiples líneas.
- `AssistantBubble` — burbuja izquierda con ícono `✦`. Si `content` está vacío y está streaming, muestra 3 puntos bouncing (thinking indicator). Si tiene contenido, lo muestra con `cursor-blink` al final si sigue streaming.
- `StepRow` — fila compacta para tool_call + tool_result paired. Ícono diferente para `get_state` (⊙) vs `apply_canvas_ops` (⚡). Muestra spinner de 3 puntos mientras espera result, luego ✓/✗.
- `ErrorBubble` — burbuja con border-error/35 y bg-error/8.
- `EmptyState` — estado inicial con 3 hint buttons clicables para demos. Clicks envían directamente al agente sin escribir.

**Función `groupEntries(log)`:**
Reduce los `AgentLogEntry[]` en `RenderGroup[]`. Empareja cada `tool_call` con su `tool_result` correspondiente (por `callId`) en un single "step" group. Los `tool_result` sin pareja se ignoran (evita render duplicado). Resultado: no hay IDs de tool_result flotando solos en el log.

**Otras features:**
- Auto-scroll al bottom con `useEffect([log])` + `scrollIntoView({ behavior: "smooth" })`.
- Auto-resize del textarea con `useEffect([input])` + `el.style.height = "auto"` trick. Max height 120px.
- Ctrl+Enter → submit, Shift+Enter → newline, Escape → abort cuando running.
- Botón send/abort combina dos funciones en un solo botón: ↑ cuando idle, ✕ cuando running.
- Input deshabilitado mientras running (cursor not-allowed, opacity 40%).
- Panel resize mantiene la misma lógica de PointerEvents del original.

### Bugs encontrados y resueltos
- **Ninguno** en este bloque — TypeScript 0 errores, 58 tests passing en primera pasada.

### Decisiones de implementación
- **Sin Pretext en el chat:** Los mensajes de chat son plain strings. Forzar Pretext aquí sería artificial. Pretext sigue siendo el showcase en `Card.tsx` (chip rendering vía RichLabelChips) y `TextReflowCard.tsx`. El devlog lo documenta para que no parezca un olvido.
- **Hint buttons en EmptyState:** Permiten a hiring managers hacer click y ver el demo sin tener que escribir. Cada hint dispara directamente `submit(hint)` — ideal para una demo en vivo.
- **`groupEntries` como función pura (no hook):** Fácil de testear, no necesita React. Se memoiza con `useMemo` en el componente.
- **`lastAssistantId` via `useMemo`:** En lugar de exponer un ref desde `useAgent`, el componente computa el ID del último assistant entry por sí solo iterando el log al revés. Mantiene `useAgent` limpio.

### Estado del proyecto tras Día 5
- **`npx tsc --noEmit`** → 0 errores ✅
- **TypeScript tests:** 40 passed ✅
- **Python tests:** 18 passed ✅
- **Total acumulado:** 58 tests, 0 fallos

---

## 2026-05-25 — Bug #1: xAI HTTP 403 al enviar prompt

### Síntoma
Al hacer click en cualquier hint del empty state del chat, el agente responde con:
`Error (api_error): xAI returned HTTP 403`

### Diagnóstico
Se curlió el endpoint de modelos de xAI con la key real:
```
GET https://api.x.ai/v1/models
→ {"error": "Your newly created team doesn't have any credits or licenses yet. You can purchase those on https://console.x.ai/team/81dd692c-..."}
```

**No es un bug de código.** La API key es válida (el request autentica correctamente) pero la cuenta xAI no tiene créditos/licencias asignadas al team.

### Causa raíz
La API key fue generada para un team recién creado en xAI que aún no tiene balance de créditos. xAI devuelve 403 con un mensaje descriptivo en el body JSON.

### Resolución
1. Agregar créditos en `https://console.x.ai/team/...` (link en la respuesta de la API).
2. Mejorada: el código manejaba 403 genéricamente con `"xAI returned HTTP 403"`. Se actualizó `api/agent.py` para leer el body JSON del 403 y surfacearlo como mensaje legible al usuario (ej: `"xAI access denied: Your team doesn't have any credits yet."`).

### Cambios de código (mejora de error handling)
- **`api/agent.py`**: Nuevo bloque para `status_code == 403`. Lee `response.aread()`, parsea el JSON, extrae `error` field, lo incluye en el SSE de error con code `"forbidden"`. Fallback a mensaje genérico si el body no parsea.
- **`tests/test_agent_api.py`**: Nuevo test `test_xai_403_streams_forbidden_error_with_detail` que verifica que el mensaje del body de xAI llega al cliente.
- **Resultado:** 19 Python tests, todos passed ✅

### Estado
✅ **Resuelto** — créditos agregados por el usuario.

---

## 2026-05-25 — Bug #2: xAI HTTP 404 tras cambiar modelo en .env.local

### Síntoma
Tras agregar créditos y cambiar `XAI_MODEL=grok-4.20-0309-non-reasoning` en `.env.local`, el chat respondía con `Error (api_error): xAI returned HTTP 404`.

### Diagnóstico
```bash
curl http://localhost:8000/api/agent/health
→ {"status":"ok","model":"grok-3-mini"}  ← modelo incorrecto
```
El servidor reportaba `grok-3-mini` a pesar del cambio en `.env.local`.

### Causa raíz
`XAI_MODEL` se asignaba a nivel de módulo en `api/agent.py`:
```python
load_dotenv(".env.local")
XAI_MODEL = os.getenv("XAI_MODEL", "grok-3-mini")  # evaluado UNA sola vez al importar
```
Uvicorn con `--reload` solo observa archivos `.py` para hot-reload. Cuando el usuario modificó `.env.local`, el módulo NO se recargó → `XAI_MODEL` mantuvo el valor original `grok-3-mini`. Ese modelo no existe en la API de xAI → HTTP 404.

`grok-3-mini` retornaba 404 porque no es un modelo válido en la cuenta del usuario.

### Resolución
1. Se mató el proceso uvicorn con el modelo viejo (`kill $(lsof -ti:8000)`).
2. Se refactorizó `api/agent.py`:
   - `load_dotenv(".env.local", override=True)` — garantiza que reloads sí sobreescriben.
   - Se extrae `_xai_model()` como función que llama `os.getenv()` en cada request, en lugar de leer el módulo-level `XAI_MODEL` fijo.
3. Se reinició uvicorn → health endpoint reporta `grok-4.20-0309-non-reasoning`. ✅

### Cambios de código
- **`api/agent.py`**: `XAI_MODEL` removido como constante de módulo. Reemplazado por función `_xai_model()` que lee `os.getenv` en cada llamada. `load_dotenv` ahora usa `override=True`.

### Verificación
- `curl http://localhost:8000/api/agent/health` → `{"status":"ok","model":"grok-4.20-0309-non-reasoning"}` ✅
- 19 Python tests passed ✅

### Estado
✅ **Resuelto**

### Bugs encontrados y resueltos
- **Ninguno** — todos los tests pasaron en el primer intento. El diseño del mock de `streamChat` (mockImplementation que llama handlers sincrónicamente) resultó en un patrón limpio que mapea 1:1 con el contrato del harness.

### Decisiones de implementación
- **`pushCommandSilent` vs re-implementar `pushCommand`:** Se eligió agregar el método silencioso al contexto existente en lugar de hacer el harness responsible de no-dup-executing. Razón: el contrato es claro — "ya está aplicado, solo registra para undo".
- **AbortController interno en `runAgent`:** en lugar de exponer abortar desde callbacks (que no es posible directamente), se crea un `AbortController` interno linkeado al signal externo. Cuando se detecta fallo dentro de un handler, se aborta el inner controller. Esto hace que `streamChat` termine de drenar el stream sin procesar más eventos.
- **`uid()` con contador vs `crypto.randomUUID()`:** se eligió el contador simple para `useAgent` porque los IDs solo necesitan ser únicos dentro de la vida del hook, no globalmente únicos. Evita la dependencia de `crypto` en el entorno de test.



---

## 2026-05-25 — Bug #3: modelo no genera tool_calls, responde con JSON en texto

### Síntoma
Al enviar un hint (`"CI/CD pipeline for Node.js"`), el modelo respondía con un bloque JSON en el chat pero no se creaban cards en el canvas. El único output visible era el JSON crudo que el modelo generó.

### Diagnóstico
El modelo `grok-4.20-0309-non-reasoning` no soporta el formato de function calling de OpenAI. En lugar de emitir un evento `tool_calls` en el delta, devuelve los ops como texto plano (a veces con fences de markdown ` ```json `) dentro del campo `content`.

El harness frontend solo ejecuta ops cuando recibe un evento SSE `tool_call` del servidor. Si el servidor no sintetiza ese evento, los ops nunca llegan al canvas.

### Causa raíz
El agente loop en `api/agent.py` acumulaba tool_calls en `tool_calls_buffer`. Si ese buffer quedaba vacío (porque el modelo no hizo una llamada a función real), simplemente hacía `break` sin ejecutar nada. El `content_buffer` con el JSON quedaba sin procesar.

### Resolución
Dos cambios en `api/agent.py`:

1. **`_try_parse_ops(text)`** — función de fallback que intenta parsear el `content_buffer` como ops JSON:
   - Strips fences de markdown (` ``` ` o ` ```json `)
   - `json.loads()` y valida que exista `{"ops": [...]}` 
   - Retorna el dict de args o `None` si no parsea / no tiene forma de ops

2. **Bloque fallback en el agent loop** — cuando `not tool_calls_buffer` y `content_buffer` tiene contenido:
   ```python
   synthesized = _try_parse_ops(content_buffer)
   if synthesized is not None:
       synthetic_id = f"synthetic_{ts}_{iteration}"
       yield _sse({"type": "tool_call", "call_id": synthetic_id, "name": "apply_canvas_ops", "args": synthesized})
       result = execute_tool("apply_canvas_ops", synthesized, canvas_state)
       yield _sse({"type": "tool_result", ...})
   break
   ```
   Si el texto es prosa (no JSON de ops), `_try_parse_ops` retorna `None` y se hace `break` sin sintetizar nada — comportamiento correcto.

3. **System prompt**: se agregó instrucción explícita para modelos sin tool calling:
   > "If you cannot call tools directly, output ONLY a raw JSON object (no prose, no markdown fences) matching the apply_canvas_ops format: `{"ops": [...]}`"

### Cambios de código
- **`api/agent.py`**: función `_try_parse_ops()` + bloque fallback en loop + instrucción en system prompt
- **`tests/test_agent_api.py`**: dos nuevos tests:
  - `test_fallback_parser_executes_ops_from_json_text` — JSON directo sin fences → sintetiza `tool_call` + `tool_result` con `success: true`
  - `test_fallback_parser_ignores_plain_prose` — prosa sin JSON → solo evento `done`, sin `tool_call`

### Verificación
```bash
.venv/bin/pytest tests/ -q
→ 21 passed ✅

curl -s -N -X POST http://localhost:8000/api/agent/chat ...
→ tool_call (get_state) → tool_call (apply_canvas_ops, 3 ops) → tool_result (success) → done
```

### Estado
✅ **Resuelto** — el sistema es compatible con modelos que soportan function calling nativo y con modelos que emiten ops como JSON en texto.

### Decisión de diseño
El fallback es un shim transparente: el frontend recibe exactamente los mismos eventos SSE (`tool_call`, `tool_result`) sin importar si el modelo usó function calling real o emitió JSON texto. Esto hace el sistema robusto ante cambios de modelo sin modificar el cliente.

---

## 2026-05-26 — Card overhaul: pipeline stages con tech detection, terminal logs y runner topológico

### Contexto
Las cards default (rebote del demo de Pretext) eran genéricas: título + placeholder "Connected Service / Pretext Bootstrap" + chips de servicios sample. Funcionalmente correctas pero no comunicaban valor — a un reviewer le parecían placeholders. El pivote del producto al agente exige que cada card creada por el modelo (`create_card`) se vea como un stage de pipeline real: con tech identificable, output simulado convincente, y posibilidad de "correr" el pipeline para que el demo no sea sólo estático.

### Diseño

**Una card = un stage de CI/CD simulado.** Anatomía:
- **Header**: TechIcon (SVG inline, 16px) + título + sublabel (`Vite`, `Docker`, etc.) + `StatusGlyph` que cicla entre ▶ (idle, clickable) → spinner (running) → ✓ verde (success) → ✗ rojo (failed).
- **Body**: terminal oscuro con prompt `$ <command>` y log lines que streamean con timing realista. Cada línea anima `log-line-in` (180ms fade + translateY).
- **Footer**: dot color tech + nombre tech + duración (`1.42s`) o `running…` o `idle`.

**Cero dependencias nuevas, cero assets.** 10 iconos SVG inline (`github`, `npm`, `vite`, `webpack`, `vitest`, `eslint`, `docker`, `kubernetes`, `prometheus`, `terminal`) cubren ~90% de los stacks. Los "logos" son siluetas simplificadas que leen bien a 16-20px.

### Nuevos archivos

- **`src/components/cards/cardTech.ts`** — `TechKey` type, `TECH_META` con label/color/tint por tech, y `detectTech(title)` que matchea keywords contra el título (`/vite|build/` → `vite`, `/docker|image/` → `docker`, etc.). Fallback a `terminal`.

- **`src/components/cards/TechIcon.tsx`** — 10 glyphs SVG inline + componente `<TechIcon tech={...} size={...} chip={...} />` que renderea con chip de color tint o glyph plano. Cada glyph ~10-15 líneas de SVG, sin libs externas.

- **`src/components/cards/cardLogs.ts`** — `TEMPLATES: Record<TechKey, Template>` con `cmd` + `body[]` por tech. Cada template tiene `durationRange [lo, hi]` y `pickDuration(tech, seed)` hashea el card.id para que la misma card siempre tarde lo mismo (determinístico). Ejemplo del template de `vite`:
  ```ts
  cmd: "vite build"
  body: [
    "vite v8.0.1 building for production…",
    "✓ 247 modules transformed",
    "dist/assets/index-a3b2c.js   142.7 kB │ gzip: 47.3 kB",
    "✓ built in 1.42s",
  ]
  ```

- **`src/components/cards/useCardRunner.ts`** — hook que orquesta la simulación. Toma `(cardId, tech, runState, onComplete)` y:
  - Cuando `play()`: dispatch `SET_CARD_RUN_STATE running`, schedule de timeouts cumulativos para cada línea, al final dispatch `success` con `durationMs`.
  - Watch externo: si algo externo (PipelineControls) cambia `runState → running`, kickea la simulación sin re-dispatchear (evita feedback loop).
  - Cleanup en unmount: `clearTimeout` de todos los pending.

- **`src/components/canvas/PipelineControls.tsx`** — overlay top-left con "▶ Run pipeline" y "⟳ Reset". `buildRunWaves()` hace BFS topológico sobre las connections y devuelve `string[][]` (cada inner array = wave que corre en paralelo). El orchestrador dispara todas las cards de una wave simultaneamente y espera por la más lenta antes de avanzar. Cards orphan/cycle se flushean al final.

### Cambios a archivos existentes

- **`src/types/index.ts`**: nuevos exports `TechKey` (union de 10 strings) y `RunState` (`idle | running | success | failed`). `CardData` gana 3 campos opcionales: `tech?`, `runState?`, `runDurationMs?`.

- **`src/context/CanvasContext.tsx`**: 2 nuevas acciones — `SET_CARD_RUN_STATE` (id, state, optional duration) y `RESET_ALL_RUN_STATES` (vuelve todas a idle).

- **`src/components/cards/Card.tsx`** — reescritura completa. Reemplaza el body de Pretext-chips + paragraph por el terminal stage. Mantiene drag/resize/connect existentes. Único uso de Pretext que se conserva en Card.tsx: `useRichText(cmdSpec, ...)` para reflowear el `$ command` cuando es largo (ej `docker build -t app:latest .`) y el card está angosto. Justificación: el text-reflow de Pretext sigue siendo visible aunque sea sutilmente.

- **`src/components/canvas/DrawboardCanvas.tsx`**: monta `<PipelineControls />`. La `TextReflowCard` ahora solo se renderea cuando `cards.length === 0 && showReflow` — antes competía visualmente con las stages.

- **`src/components/toolbar/FloatingToolbar.tsx`**: `createCard` ahora produce pipeline stages con `tech` y `title` de un preset (`STAGE_PRESETS` con 7 entradas reales tipo "Build App / vite", "Run Tests / vitest"). Quita las constantes muertas `SAMPLE_ICONS` + `SAMPLE_CONTENTS`.

- **`src/agent/harness.ts`**: `executeOp` para `create_card` ahora forwards `op.tech ?? undefined` al `ADD_CARD` y setea `runState: "idle"`. Defaults de size cambian a `260×200` (de `200×120`).

### Cambios end-to-end del agente

- **`api/schemas.py`**: `CreateCardOp` gana `tech: TechKey | None = None` (TechKey es `Literal` de las 10 opciones, Pydantic valida). Defaults de `width/height` actualizados a `260/200`.

- **`src/agent/types.gen.ts`**: mirror de TechKey + `tech?: TechKey | null` en la op `create_card`.

- **`api/tools.py`**: el JSON Schema del tool `apply_canvas_ops` ahora incluye `tech` como enum string con descripción "drives icon and simulated logs. Omit to auto-detect from title."

- **`api/agent.py`** (system prompt):
  - Sección nueva "TECH OPTIONS" lista las 10 opciones con descripción corta.
  - El ejemplo de `create_card` ahora muestra `"tech": "vite"` para que el modelo aprenda por few-shot.
  - LAYOUT RULES actualizado para el nuevo tamaño (`next_x = current_x + 320`).

### Tests

- **`tests/test_schemas.py`**: actualizado para nuevos defaults `260×200`, + 2 tests nuevos: `test_create_card_op_accepts_tech_hint` y `test_create_card_op_rejects_unknown_tech` (valida el `Literal`).
- **`src/tests/harness.test.ts`**: assert defaults `260×200 + runState: "idle"`, + test nuevo `create_card forwards tech hint when provided`.
- **`src/tests/Card.test.tsx`**: removido el test obsoleto de `serviceIcons`. Reemplazado por 3 tests nuevos: auto-detect tech del título (`"Test Pipeline"` → vitest), uso de tech hint explícito (`tech: "docker"`), e "idle hint" cuando no se ha corrido.

### Resultado
- **25 Python tests passed** ✅ (era 23)
- **43 TypeScript tests passed** ✅ (era 40)
- `npx tsc --noEmit` → 0 errores ✅
- Verificado en browser: agente crea cards con tech correcta, conexiones se rendean, Run pipeline ejecuta waves topológicas (paralelo donde es posible), parallel branches confirmadas funcionando por usuario.

### Decisiones de diseño

- **Simulado, no real.** Los logs son hand-crafted, las durations son determinísticas (`hash(card.id) % range`). Razón: el demo necesita ser confiable (sin red, sin CI, sin docker daemon) y rápido (`vite build` real toma 8s, el simulado 1.4s). Hacer click en ▶ y ver el output fluir en 1.5s es lo que convence al reviewer; uno real frustraría.
- **Tech detection con hint opcional.** El modelo puede mandar `tech: "vite"` explícito si está seguro, o omitirlo y dejar que `detectTech()` haga match por keyword. Esto deja el sistema robusto a modelos viejos (sin hint) y aprovecha modelos nuevos (con hint).
- **Pretext sigue visible pero secundario.** `TextReflowCard` se mantiene como demo de Pretext (renderea solo en canvas vacío) y `Card.tsx` usa `useRichText` para reflowear el `$ command`. El usuario quería no descartar Pretext, este es el equilibrio: el showcase principal es el entorno agentic, Pretext es la tech que demuestra capacidad técnica sin competir por la atención.
- **Topological waves vs DAG estricto.** El runner no exige acyclic; cualquier ciclo o orphan se flushea como wave final. Esto evita que el reviewer rompa el demo con un grafo malformado y se quede mirando un spinner infinito.
- **Cards orphan corren igual.** Si el usuario crea una card sin conexiones, igual entra como wave 0 y corre — el demo nunca "no hace nada".

---

## 2026-05-26 — Día 6 Bloque B: microinteractions polish

### Contexto
Las interacciones existentes (card-appear, log-line-in, cursor-blink) eran sólidas pero inconsistentes con el resto de la UI: focus states ad-hoc por componente, transitions de duraciones variadas (`transition-colors` sin `duration-*`), conexiones que aparecían instantáneamente sin sensación de "trazo", y ninguna pista visual de qué cards estaban encoladas en la próxima wave del pipeline. Bloque B unifica esos detalles y suma una capa de accesibilidad.

### Cambios

**`src/index.css`** — fundación de polish a nivel global:
- `.focus-ring` reutilizable — `outline:none` + `box-shadow` doble (canvas color + accent) en `:focus-visible`. Reemplaza patchwork por componente.
- `@keyframes connector-draw` — anima `stroke-dashoffset` desde `--connector-len` (CSS var, seteada en el line element con la longitud calculada) hasta `0`. Da el efecto de "trazo" del source al target.
- `@keyframes queued-pulse` + `.is-queued` — box-shadow ring que late cada 1.4s para cards encoladas.
- `@media (prefers-reduced-motion: reduce)` — colapsa TODAS las animaciones y transiciones a 0.001ms. Selectores universales `*, *::before, *::after` con `!important` para garantizar que keyframes locales también se desactiven. Accesibilidad strict-off según preferencia del Bloque B.

**`src/components/connectors/ConnectorLines.tsx`** — draw-in animation:
- `seenRef: Set<string>` (ref) acumula los IDs de connections ya vistas. Pruning automático cuando se eliminan.
- `drawingIds: Set<string>` (state) marca las connections que están actualmente animando.
- `useEffect([connections])` diffea: IDs nuevos entran a `drawingIds`, setTimeout de `DRAW_DURATION_MS + 40` los saca.
- Render: si `isDrawing`, la `<line>` usa `strokeDasharray={length}` + animation con CSS var `--connector-len`. Si no, vuelve al estilo `4 3` dashed (o solid si selected). La longitud se calcula con `Math.hypot(dx, dy)`.

**`src/types/index.ts`** + **`src/context/CanvasContext.tsx`** — soporte de queued state:
- `CanvasState.queuedCardIds: string[]` (campo transitorio).
- Nuevas acciones `SET_QUEUED_CARDS` y `RESET_ALL_RUN_STATES` ahora también limpia queued.

**`src/components/canvas/PipelineControls.tsx`** — orquestación de queued:
- Antes de la wave 0: `dispatch SET_QUEUED_CARDS` con TODAS las cards de waves[1..]. Pulsan desde el inicio del run.
- Antes de cada wave i: dispatch con `waves[i+1..]` (descontamos las que ya completaron y la actual). El pulse "se va" wave por wave.
- Al finalizar / reset: `SET_QUEUED_CARDS ids: []` limpia.
- Buttons "Run pipeline" y "Reset" ganan `.focus-ring` + `duration-150` para consistencia.

**`src/components/cards/Card.tsx`**:
- Lee `queuedCardIds` del estado y calcula `isQueued = runState === "idle" && queuedCardIds.includes(id)`.
- Si queued, agrega `is-queued ` al className del root div → activa el pulse.
- Play button gana `.focus-ring` + `duration-150`.
- Root div gana `duration-150` explícito en su `transition-colors`.

**`src/components/activity/ActivityLog.tsx`**:
- `StatusPill` running/error: `transition-colors duration-200` para que el cambio entre estados (running → done implícito al ocultar; running → error visible) sea suave.
- Hint buttons del `EmptyState`, botón "Stop", textarea de input, y botón send/abort: todos ahora con `.focus-ring` + `duration-150`. La clase reemplaza los `focus:outline-none focus:border-accent/50` ad-hoc.

### Decisiones de diseño

- **`.focus-ring` con `:focus-visible`, no `:focus`**: `:focus-visible` solo dispara cuando el usuario navega con teclado (Tab) o cuando el browser determina que un anillo es apropiado. Mouse clicks NO disparan el ring, lo cual evita el "anillo molesto" después de cada click. Estándar moderno de a11y.
- **Box-shadow doble en focus ring**: `0 0 0 2px var(--color-canvas)` crea un "gap" del color del fondo, y `0 0 0 4px var(--color-accent)` el anillo de color real. Funciona sobre cualquier fondo sin recortar el contenido y sin necesidad de `outline-offset`.
- **CSS variable `--connector-len` en lugar de inline animation**: necesario porque cada línea tiene una longitud distinta y los keyframes son globales. La var resuelve por-elemento sin generar N keyframes.
- **`queuedCardIds` en CanvasState vs Context separado**: opté por extender CanvasState. Argumento: es estado del canvas (qué cards están en qué fase del run), no algo ortogonal. Snapshot/rollback lo incluye, lo cual es inocuo porque rollback solo ocurre cuando no hay pipeline corriendo.
- **Strict-off de motion, no damped**: el media query mata animaciones completas en lugar de hacerlas más cortas. Decisión de usuario: si alguien tiene `prefers-reduced-motion: reduce`, espera estática total, no "menos movimiento". Más simple y más respetuoso.
- **`isQueued` requiere `runState === "idle"`**: una card que ya está running no debería pulsar (ya tiene su propio indicador via spinner). El guard evita doble visual.

### Verificación
- `npx tsc --noEmit` → 0 errores ✅
- `npx vitest run` → 43 passed ✅
- `.venv/bin/pytest tests/ -q` → 25 passed ✅
- Verificación manual pendiente del usuario: focus rings al tabular, draw-in al crear conexión, queued pulse al darle "Run pipeline" sobre un grafo con waves.

---

## 2026-05-26 — Día 6 Bloque A: command palette (cmdk)

### Contexto
La UI tenía dos formas de actuar: mouse + chat. Sumar un command palette al estilo Linear/Raycast da un tercer eje (teclado puro) y, sobre todo, hace evidente para un reviewer que el producto se piensa como herramienta de developer. cmdk era la elección obvia: 12kb, sin styling impuesto, accesible por default, mismo paquete que usa Vercel y compañía.

### Refactors previos para que el palette y la UI compartan estado

El palette necesita disparar exactamente las mismas acciones que los botones existentes — sin esos refactors habría dos fuentes de verdad. Dos contextos nuevos:

**`src/agent/AgentProvider.tsx`** — wrapper alrededor de `useAgent()`. Antes el hook se instanciaba dentro de `ActivityLog`; ahora el provider vive en `App.tsx` y expone `status`, `log`, `submit`, `abort`, `clearLog`, más un `inputRef` mutable. `ActivityLog` consume del context y asigna su textarea ref al `inputRef.current` durante `useEffect`, lo cual permite al palette enfocarlo desde un comando "Focus chat input" sin acoplarse al árbol DOM.

**`src/components/canvas/PipelineRunnerContext.tsx`** — extrae `buildRunWaves` + `runAll` + `reset` + `isRunning` que vivían inline en `PipelineControls`. Ahora el orquestador es único: `PipelineControls` consume `usePipelineRunner()` y el palette consume el mismo context. Disparar "Run pipeline" desde el palette deja `PipelineControls.isRunning` en `true` consistentemente.

### Nuevos archivos

**`src/components/palette/commands.ts`** — registry pura, sin React:
- `PaletteCommand` interface: `{ id, label, group, hint?, disabled?, keywords?, accent?, run }`.
- `CommandGroup` union: `stages | pipeline | agent | tech`.
- `buildCommands(args)` toma handlers tipados (`addCard`, `startConnecting`, `deleteCard`, `runPipeline`, etc.) + flags (`hasSelection`, `hasCards`, `agentStatus`) y devuelve la lista completa. Los comandos de "Quick create" (1 por tech) se generan iterando `TECH_META` con `defaultTitleFor(tech)` (ej `vite` → "Build App", `docker` → "Build Image").
- Decoupling explícito: la registry no importa de los contexts, solo recibe funciones. Esto la mantiene testeable y movible.

**`src/components/palette/CommandPalette.tsx`** — UI:
- Hook propio dentro del componente: `useEffect` con `window.addEventListener("keydown")` que captura `Ctrl/Cmd+K` (toggle) y `Escape` (close). Cleanup correcto en unmount, dependency `[open]` para re-leer el closure.
- `useMemo` arma `commands` con `buildCommands(...)` consumiendo `useCanvasState`, `useCanvasDispatch`, `useAgentContext`, `usePipelineRunner`. Re-render barato porque el componente solo monta cuando `open`.
- `useMemo` agrupa `commands` por `group` y la lista renderea en orden fijo: `stages → pipeline → agent → tech`.
- Estructura cmdk: `<Command>` raíz, `<Command.Input>`, `<Command.List>` con `<Command.Empty>` y N `<Command.Group>`. Cada `<Command.Item>` tiene `value` compuesto por label + keywords concatenados → cmdk fuzzy-matches ambos.
- Estética: modal centrado a 18vh del top, ancho `min(560px,92vw)`, backdrop con `bg-black/40` + `backdrop-blur-sm`, `palette-in` fade keyframe en 120ms.
- Footer con hints: `↑↓ navigate · ↵ run · ⌘K/Ctrl K`.
- Items disabled (ej `Run pipeline` sin cards, `Stop agent` sin agente running) se muestran tenues con `data-[disabled=true]:opacity-40` — visible para el usuario que existe pero no aplica ahora mismo.

### Otros cambios

**`src/App.tsx`** — nueva jerarquía: `UndoRedoProvider > CanvasProvider > [KeyboardShortcuts, PipelineRunnerProvider > AgentProvider > main]`. PipelineRunner adentro de Canvas porque consume `useCanvasState/Dispatch`, Agent adentro de PipelineRunner solo por orden de dependencia (Agent no usa runner, pero el resto del árbol sí).

**`src/components/canvas/PipelineControls.tsx`** — reducido a ~30 líneas: solo render + consumo de `usePipelineRunner()`. Toda la lógica de waves vive ahora en `PipelineRunnerContext.tsx`.

**`src/components/activity/ActivityLog.tsx`** — `useAgent()` reemplazado por `useAgentContext()`. `useEffect` asigna `inputRef.current = textareaRef.current` y limpia en unmount.

**`src/index.css`** — `@keyframes palette-in` + `.animate-fade-in` para el backdrop.

**`package.json`** — `+ cmdk@1.1.1` (única dep nueva).

### Comandos disponibles (16 totales)

| Grupo | Comando | Hint | Enable |
|---|---|---|---|
| Stages | Add stage | A | siempre |
| Stages | Start connecting from selected | C | con selección |
| Stages | Delete selected stage | Del | con selección |
| Pipeline | Run pipeline | R | con cards, no running |
| Pipeline | Reset all stages | ⇧R | con cards |
| Pipeline | Reset zoom & pan | 0 | siempre |
| Agent | Focus chat input | / | siempre |
| Agent | Clear chat history | — | siempre |
| Agent | Stop agent | Esc | agent running |
| Quick create | Create {GitHub/npm/Vite/webpack/Vitest/ESLint/Docker/Kubernetes/Prometheus/Shell} stage | — | siempre (10 entries) |

### Decisiones de diseño

- **Registry pura vs componente con commands inline**: la registry separada permite refactorear cmdk a cualquier otra UI (Radix Command, custom modal) sin tocar la lógica. También facilita testeo (test que asserta "Run pipeline está disabled cuando cards.length === 0").
- **`keywords` array en cada comando**: cmdk búsqueda por defecto solo matchea label. Sumando keywords (`["execute", "play", "start", "all"]` en "Run pipeline") el usuario puede tipear "play" y encontrar el comando aunque el label sea "Run pipeline".
- **Tech commands como grupo separado "Quick create"**: visualmente al final, accent dot del color del tech. Cuando el usuario tipea "docker" o "k8s" el palette automáticamente prioriza ese grupo. Para crear un Vite stage: Ctrl+K → "vite" → Enter — 3 keystrokes.
- **Disabled visible vs hidden**: comandos no aplicables (`Delete` sin selección, `Stop agent` sin agente running) aparecen tenues pero presentes. Razón: enseñan al usuario qué existe en el producto sin que tenga que descubrirlo de la nada. Comparable a "ghost" entries en menús de macOS.
- **`requestAnimationFrame` para `Focus chat input`**: el `close()` ocurre sincrónicamente, pero React necesita un tick para desmontar el modal y devolver el focus management. Sin el rAF el focus se reasigna al body. Con rAF entra en el textarea correctamente.
- **`PipelineRunnerProvider` antes de `AgentProvider`**: no hay dependencia real entre ambos, pero pongo PipelineRunner primero para sugerir su lifecycle es más "core" del canvas. Si en el futuro el agente quiere disparar `runPipeline` (ej "después de crear las cards, córrelas"), está bien posicionado.

### Verificación
- `npx tsc --noEmit` → 0 errores ✅
- `npx vitest run` → 43 passed ✅
- `npx vite build` → 344kb js (109kb gzip), 30kb css (6kb gzip), 448ms ✅
- Bundle: cmdk agrega ~12kb gzip — aceptable para lo que aporta UX-wise.

---

## 2026-05-26 — Día 6 Bloque C: Playwright E2E happy-path

### Contexto
Hasta acá teníamos buena cobertura unitaria (43 TS + 25 Python tests) pero ningún test que apretara el botón "user hace click → cards aparecen → pipeline corre verde". Eso es lo que finalmente prueba el producto. Bloque C agrega un E2E single-test que cubre exactamente ese flujo, sin quemar créditos de xAI (mock del stream en el browser layer).

### Nuevos archivos

**`playwright.config.ts`** — un solo project (chromium), `testMatch: /.*\.e2e\.ts/` para que vitest no recoja los specs por error. `webServer` arranca `npm run dev` con `reuseExistingServer: true` para dev local. `baseURL: http://localhost:5173`. Traces/video/screenshots solo en failure para no llenar disco.

**`e2e/mock-agent-stream.ts`** — `mockAgentResponse()` arma el body SSE: 5 stages (`github`, `npm`, `vitest`, `vite`, `kubernetes`) + 4 connections en cadena lineal. Eventos: `get_state → tool_result → apply_canvas_ops → tool_result → done`. El proxy real (`/api/agent/chat` → uvicorn) nunca se llama porque Playwright lo intercepta antes de la red.

**`e2e/agent-flow.e2e.ts`** — único test:
1. `page.route("**/api/agent/chat", ...)` instala el mock.
2. `page.goto("/")` y verifica que EmptyState renderea ("Strata Agent" + el hint button).
3. Click en hint "CI/CD pipeline for Node.js".
4. `expect(stages).toHaveCount(5)` con timeout 8s. Selector: `[role="region"][aria-label*="pipeline stage"]`.
5. Verifica el contador "5 stages · 4 links" del PipelineControls overlay.
6. Click "Run pipeline" y asserta que el button muestra "Running…" — usa `runBtn.filter({ hasText: "Running…" })` para desambiguar contra los `running…` que aparecen en los footers de cards individuales.
7. `expect(successCards).toHaveCount(5)` con timeout 25s — la última card (kubernetes) tarda ~2.6s y corre en wave 5 después de las anteriores, así que el peor caso ronda los 9-12s.
8. `expect(failedCards).toHaveCount(0)`.

**`tsconfig.e2e.json`** — nuevo proyecto de TS solo para la carpeta `e2e/`. Misma config base que `tsconfig.app.json` pero con `types: ["node", "@playwright/test"]`. Referenciado desde `tsconfig.json` para que `tsc --noEmit` también valide los tests.

**`.gitignore`** — agregado `/test-results/`, `/playwright-report/`, `/playwright/.cache/`.

### Cambios menores

- **`package.json`**: `"test:e2e": "playwright test"` y `"test:e2e:headed": "playwright test --headed"`. Dep nueva: `@playwright/test@1.60.0`.
- **`tsconfig.json`**: agrega `tsconfig.e2e.json` a la lista de references.

### Bugs encontrados durante la implementación

1. **Bug del selector "Running…"**: la primera versión usaba `getByRole("button", { name: /Running…/ })`. Falló porque el `aria-label` del botón es siempre "Run pipeline" — solo el texto visible cambia. Fix: switch a text matching, luego desambiguar con `runBtn.filter({ hasText: "..." })` cuando dos elementos tienen el mismo texto.
2. **Colisión vitest ↔ playwright**: el primer nombre de archivo (`agent-flow.spec.ts`) hizo que vitest tratara de correrlo como unit test, falló porque importa `@playwright/test`. Fix: renombrar a `.e2e.ts` y configurar `testMatch` en playwright.config para matchear ese pattern.
3. **Decisión de no tocar `vite.config.ts`**: la alternativa cleanest hubiera sido agregar `test.exclude: ["e2e/**"]` ahí, pero ese archivo tiene cambios locales no commiteados (tailscale config), así que opté por la solución por convención de naming (`.e2e.ts`).

### Verificación

```bash
$ npx playwright test
Running 1 test using 1 worker
  ✓  1 [chromium] › e2e/agent-flow.e2e.ts:14:1 › agent creates pipeline and run-all turns every stage green (9.6s)
  1 passed (10.7s)
```

- `npx tsc --noEmit` → 0 errores ✅ (incluye ahora `e2e/` via tsconfig.e2e.json)
- `npx vitest run` → 43 passed ✅ (no recoge `.e2e.ts`)
- `.venv/bin/pytest tests/ -q` → 25 passed ✅
- `npx playwright test` → 1 passed en 9.6s ✅

### Decisiones de diseño

- **Mock client-side, no server stub**: `page.route()` intercepta dentro del browser, antes de que la request salga. Esto evita tener que arrancar uvicorn para el test E2E, y permite que el mismo test corra en CI sin secretos. Trade-off: no testeamos la integración real con FastAPI — para eso ya están los Python tests con `TestClient`.
- **SSE como single chunk vs streaming real**: `route.fulfill({ body: text })` entrega el body completo de una. El parser de SSE del frontend funciona idéntico vs chunks línea-por-línea, así que la cobertura efectiva es la misma. Si en el futuro quisiéramos testear comportamiento de streaming parcial (ej cómo se ve la UI con tokens llegando lentamente), eso requiere `route.continue` con un body chunked custom.
- **Un solo test happy-path**: como acordamos al planear el Día 6, esta es la base. Variantes (fallback parser, error de red, abort durante run) son fáciles de agregar después siguiendo el mismo patrón.
- **`testMatch` convention en lugar de tsconfig wizardry**: separar tests E2E por sufijo de archivo (`.e2e.ts` vs `.test.ts`/`.spec.ts`) es la convención más común en projects con vitest+playwright. Cero ambigüedad para el lector futuro, cero configuración compartida en `vite.config.ts`.

### Estado del proyecto tras Día 6 completo
- **Bloque A** (command palette): ✅
- **Bloque B** (microinteractions polish): ✅
- **Bloque C** (Playwright E2E): ✅
- **Tests totales**: 43 TS unit + 25 Python unit + 1 Playwright E2E = 69 tests, todos verdes.
- **Bundle**: 344kb JS / 30kb CSS (uncompressed); 109kb / 6kb gzipped.

---

## 2026-05-26 — Pipeline cards: Pretext-driven log reflow + retiro del TextReflowCard legacy

### Contexto
El `TextReflowCard` (drag-an-orb-y-el-texto-se-acomoda) era una demo aislada de Pretext que se renderizaba en el canvas vacío. Funcionaba pero desentonaba con el resto: estaba ahí como "showcase técnico" sin participar del producto. Mientras tanto, las pipeline cards usaban Pretext SOLO para el `$ command` (vía `useRichText`), y las log lines del terminal se renderizaban con `truncate` — si la card se hacía angosta, el texto se cortaba con `...` en lugar de wrappear. El usuario notó la inconsistencia: "el texto en el card no reacciona al size del card".

Esta entrada documenta el reemplazo: integrar el mismo principio del demo (Pretext recalculando layout dinámicamente sin sobrecargar el DOM) directamente en las cards productivas, y eliminar la demo separada.

### Nuevo: `src/pretext/useLogReflow.ts`

Hook + función pura `reflowLogLines<K extends string>(lines, font, width, lineHeight, options?)` que:

- Usa la misma API de Pretext que `useTextReflow` (`prepareWithSegments` + `layoutNextLine`) pero optimizada para el caso "N source lines secuenciales, cada una puede wrappear a M physical rows, preservando un `kind` tagger por línea para colorización".
- Devuelve `{ rows: ReflowedRow<K>[], totalHeight: number }` — cada row tiene `x, y, width, text, kind, sourceIndex, isFirstRow`. `isFirstRow` permite identificar la primera fila visual de cada fuente (útil para prefijos como el `$` del prompt).
- Acepta `options.firstRowIndents: number[]` para indentar la primera physical row de source lines específicas. La card usa `[14]` para reservar 14px de la primera fila del cmd para el `$` accent overlay.
- Manejo defensivo: si Pretext falla en `prepareWithSegments` (font no cargada, edge case), emite la línea como una single row sin wrap — el usuario sigue viendo el texto aunque no esté laid out óptimamente.
- Re-exportado desde `src/pretext/index.ts` junto con los tipos `SourceLogLine`, `ReflowedRow`, `ReflowOptions`.

### Cambios en `Card.tsx`

**Antes:**
- `useRichText(cmdSpec, ...)` para reflowear sólo el `$ command`.
- `visibleLines.slice(1).map(...)` rendereaba cada log line como `<div class="truncate">` — texto largo cortado.

**Después:**
- Combina cmd + visibleLines en un solo `logSource: SourceLogLine[]`.
- Un único `useLogReflow(logSource, TERMINAL_FONT, terminalBodyWidth, TERMINAL_LINE_HEIGHT, { firstRowIndents: [PROMPT_INDENT] })` produce las rows finales.
- Render del terminal body es ahora absoluto: contenedor `position: relative` con `height: totalHeight`, cada row absolute-positioned por `(row.x, row.y, row.width)`.
- El `$` accent queda como overlay independiente en `(0, 0)`. La primera physical row del cmd parte en `x=14` gracias a `firstRowIndents`, así no se solapa.
- La animación `log-line-in` se aplica sólo a la primera physical row de source lines distintas al cmd (`sourceIndex > 0 && isFirstRow`) para no re-disparar la animación cuando la wrap line cae bajo la primera.
- Auto-scroll del terminal ahora se dispara por `reflowHeight` (cambia tanto al streamear líneas nuevas como al wrappear por resize).

**Constantes nuevas en Card.tsx:**
- `TERMINAL_FONT = '11px ui-monospace, Consolas, "Liberation Mono", monospace'` — Pretext necesita un font string compatible con Canvas 2D API para `prepareWithSegments`.
- `PROMPT_INDENT = 14` — ancho reservado para el `$ ` (un char monospace + espacio en 11px ≈ 14px).

### Eliminado

- **`src/components/text-reflow/TextReflowCard.tsx`** — borrado.
- **`src/components/text-reflow/`** carpeta — borrada.
- **`src/components/canvas/DrawboardCanvas.tsx`**: removidas `useState showReflow`, import + mount de `TextReflowCard`. El empty state ahora muestra siempre el hint "Right-click to add a stage, or describe a pipeline in the chat →".

### Lo que se mantiene

- **`src/pretext/useTextReflow.ts`** y **`src/tests/useTextReflow.test.ts`**: el hook con soporte de obstáculos (circle bounds) queda en la librería. Está tested, es independiente, y representa la capacidad técnica más avanzada de Pretext en este proyecto. Es código de librería viable para reutilizar — solo perdimos su único consumer (el demo card).

### Tests

**Nuevo: `src/tests/useLogReflow.test.ts`** — 4 tests sobre la función pura:
- Empty result para width 0.
- Empty result para input vacío.
- Source line vacía aún ocupa una row de altura vertical.
- `firstRowIndents` se aplica correctamente solo a la primera physical row del source index correspondiente.

**Mock setup actualizado:** `src/tests/setup.ts` agrega `layoutNextLine: vi.fn(() => null)` al mock de `@chenglou/pretext`. Sin esto el componente Card crashea en cualquier render porque el reflow llama a `layoutNextLine` y recibe `undefined` del mock parcial.

### Verificación

```bash
$ npx tsc --noEmit
→ 0 errores ✅

$ npx vitest run
→ 47 passed (era 43) ✅

$ .venv/bin/pytest tests/ -q
→ 25 passed ✅

$ npx playwright test
→ ✓ agent creates pipeline and run-all turns every stage green (11.0s) ✅
```

### Decisiones de diseño

- **Hook nuevo vs extender `useTextReflow`**: opté por nuevo. `useTextReflow` está acoplado a obstáculos (carve-text-line-slots), una abstracción cara para el caso simple "wrap secuencial". Componerlos en uno requería complicarlo con `obstacles: []` defaults + el `firstRowIndents`. Separar mantiene cada hook simple y enseñable.
- **`firstRowIndents` como array indexado**: alternativa sería un map o callback. El array es la representación más densa: indexar por source line, sparse implícitamente (acceso a `arr[i] ?? 0`). Más legible en sitios de llamada (`{ firstRowIndents: [14] }` vs `{ getIndent: (i) => i === 0 ? 14 : 0 }`).
- **`$` como overlay vs incluir en el texto del cmd**: incluido sería más simple pero perdés el accent color. El usuario aprecia detalles visuales, mantengo el overlay. Trade-off: 1 LOC más + 1 useState de offset implícito = vale.
- **Absolute positioning del terminal**: la alternativa era CSS `flex-wrap` o el comportamiento natural del texto. Pretext requiere absolute para preservar su layout. Como bonus, hace el container scroll automáticamente cuando `totalHeight > terminalHeight`, sin trabajo extra.
- **Mantengo `useTextReflow` en src/pretext/**: dudé por un momento si borrarlo también (es dead code post-removal). Lo dejé porque (a) tiene tests independientes que cubren la lógica de obstacle carving, (b) es código de librería de calidad demo-able, (c) el usuario fue específico — "el card legado" — no la implementación.

---

## 2026-05-26 — Bug: empty-state hint mal posicionado + barrido de orphans post-eliminación

### Síntoma
Tras eliminar `TextReflowCard`, el hint `"Right-click to add a stage, or describe a pipeline in the chat →"` aparecía comprimido en la esquina superior izquierda del canvas en vez de centrado.

### Causa raíz
El hint vivía dentro del wrapper de zoom/pan:
```tsx
<div className="absolute top-0 left-0 w-0 h-0" style={{ transform: canvasTransform }}>
  ...
  {cards.length === 0 && (
    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ...">
      <p>Right-click to add a stage...</p>
    </div>
  )}
</div>
```
Las clases `left-1/2 top-1/2` resuelven contra el parent. Pero el parent es `w-0 h-0` (truco intencional para que los hijos absolutos puedan vivir en un sistema de coordenadas escalado sin ocupar layout). 50% de cero = 0px. Y `-translate-x-1/2 -translate-y-1/2` traslada el div media-altura/ancho hacia la izquierda y arriba — el hint terminaba con sus coordenadas negativas, visualmente apilado contra la esquina (0,0).

El bug era **latente**: en la versión previa nunca se mostraba porque `showReflow` arrancaba en `true`, así que el hint solo aparecía después de que el usuario cerrara el demo TextReflowCard. Al eliminar la condición `showReflow`, el bug se hizo visible.

### Fix
Mover el hint **fuera** del wrapper transformado, al nivel del contenedor del canvas. Ahí `left-1/2 top-1/2` resuelven contra el viewport completo. Adicional: `pointer-events-none` y `aria-hidden` para no interferir con el handleCanvasClick ni con SR (es decoración informativa, no semántica navegable).

```tsx
{cards.length === 0 && (
  <div
    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ... pointer-events-none"
    aria-hidden="true"
  >
    <p>Right-click to add a stage, or describe a pipeline in the chat →</p>
  </div>
)}
```

### Lección + barrido de orphans

El bug surgió porque al borrar `TextReflowCard` solo limpié las referencias inmediatas (import, state, mount) sin revisar qué otras suposiciones dependían de ello (el hint vivía bajo la misma condición). Más en general, el patrón "eliminar un componente y olvidar que dejó código asociado huérfano" se repite en este proyecto:

**Orphans encontrados por barrido sistemático (grep de los símbolos que tocaba el componente eliminado):**

| Archivo | Estado | Origen |
|---|---|---|
| `src/components/cards/RichLabelChips.tsx` | huérfano desde el overhaul de cards | Eliminado |
| `src/pretext/useRichLabels.ts` | único consumer era RichLabelChips | Eliminado |
| `src/pretext/useRichText.ts` | único consumer era el cmd line del Card pre-reflow | Eliminado |
| `ServiceIcon` interface en `types/index.ts` | solo usado por RichLabelChips + CardData.serviceIcons | Eliminado |
| `RichInlineSpec` type en `types/index.ts` | solo usado por useRichText + CardData.content | Eliminado |
| `CardData.content: RichInlineSpec[]` | nunca leído desde el rewrite del Card | Eliminado |
| `CardData.serviceIcons: ServiceIcon[]` | nunca leído desde el rewrite del Card | Eliminado |
| `content: []` y `serviceIcons: []` en 6 call sites | defaults a propiedades muertas | Eliminados |
| `vi.mock("@chenglou/pretext/rich-inline", ...)` en setup.ts | mocks de hooks eliminados | Eliminado |
| `layoutNextLineRange` y `materializeLineRange` en el mock de pretext | API solo usada por useRichText | Eliminados |
| Doc comment en `useCardRunner.ts` que mencionaba "useRichText machinery" | obsoleto | Reescrito |
| `queuedCardIds: []` faltante en fixtures de `transaction.test.ts` y `harness.test.ts` | añadido cuando extendí CanvasState en Bloque B, los fixtures nunca se actualizaron | Añadido |

### Qué se mantiene (decisión explícita)

- **`useTextReflow`** + `useTextReflow.test.ts`: hook con soporte de obstacles, único consumer ya eliminado pero tests robustos que cubren la lógica de carve-text-line-slots. Es código de librería viable, no huérfano de bug.
- **`useBubbleLayout`** + `useBubbleLayout.test.ts`: misma categoría — hook tested, sin consumer en el árbol actual, queda como API de librería.

Estos no son orphans porque tienen tests propios (intención explícita de mantenerlos como utilidades reutilizables). La regla aplicada: **un símbolo es huérfano cuando no hay consumer Y no hay test que lo ejercite**.

### Proceso preventivo a partir de ahora

Cada vez que elimine un componente, debo correr este barrido antes de commitear:

```bash
grep -rn "<NOMBRE-COMPONENTE>\|<HOOK-EXPORTADO>\|<TIPO-RELACIONADO>" src/
```

Y verificar que cada match sigue teniendo sentido. Si un campo del modelo (ej `CardData.content`) ya no tiene consumer, debe ser eliminado, no quedar como `: []` ceremonial en todos los call sites.

### Verificación

- `npx tsc --noEmit` → 0 errores ✅
- `npx vitest run` → 47 passed ✅
- `.venv/bin/pytest tests/ -q` → 25 passed ✅
- `npx playwright test` → 1 passed ✅
- Empty state hint ahora aparece centrado correctamente en canvas vacío.

---

## 2026-05-26 — Polish: hint del card centrado + scrollbar floating pill

### Cambios

**1. Hint "press ▶ to simulate" centrado en el body del card**

Antes vivía con `top: TERMINAL_LINE_HEIGHT + 4` (= 20px), pegado debajo de la primera línea del cmd. Cuando el cmd wrappeaba a 2+ líneas (cards angostas con cmds largos tipo `docker build -t ...`), la línea wrappeada caía sobre el hint con resultado visualmente roto.

Fix: el hint ahora se posiciona con `absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2` dentro del terminal body. El terminal body tiene `position: relative` y altura explícita (`terminalHeight`), así que el centrado resuelve contra el viewport visible. `pointer-events-none` para no interferir con clicks/drag.

Edge case considerado: si el usuario hace la card ultra-angosta (~80px ancho) y el cmd wrappea a 4 líneas, hint y cmd se solapan. Es aceptable — es una situación que solo aparece en idle (sin logs) y el usuario puede expandir la card.

**2. Scrollbar floating pill en todos los containers scrollables**

Antes: scrollbar nativo del SO (en Linux con GTK, una barra blanca chunky a la izquierda) reservaba gutter incluso cuando no había overflow. Visualmente feo y rompía la estética dark del app.

Nueva utility class en `src/index.css`:
```css
.scrollbar-floating {
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
}
.scrollbar-floating::-webkit-scrollbar {
  width: 6px; background: transparent;
}
.scrollbar-floating::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.18);
  border-radius: 999px;
  background-clip: content-box;
  border: 1px solid transparent;
}
.scrollbar-floating::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.32);
}
```

- Firefox usa los standards (`scrollbar-width: thin`, `scrollbar-color`).
- WebKit/Chromium usan `::-webkit-scrollbar` pseudo-elements.
- Track transparente, thumb pill blanco translucido (18% opacity, sube a 32% en hover).
- `background-clip: content-box` + `border: 1px solid transparent` da padding alrededor del thumb sin engrosarlo.

Aplicado a 4 containers: textarea del chat, message list del chat, terminal body del card, command palette list.

**3. Toggle dinámico de `overflow-y` en el textarea del chat**

`overflow-y: auto` por sí solo no era suficiente: en Linux el browser reserva gutter incluso cuando no hay overflow, así que aparecía un thumb mínimo aún con input vacío.

Fix en el `useEffect([input])` que ya hacía auto-resize:
```ts
const next = Math.min(el.scrollHeight, 120);
el.style.height = `${next}px`;
el.style.overflowY = el.scrollHeight > 120 ? "auto" : "hidden";
```

Y el initial inline style cambia a `overflowY: "hidden"` para que el primer paint también esté limpio. El effect activa "auto" solo cuando el contenido excede los 120px máximos.

### Decisiones

- **`scrollbar-floating` como class utilitaria, no estilo global**: tenta poner los estilos en `*` o `body` para aplicar a todo. Decidí scoped explícitamente porque (a) los selectores `::-webkit-scrollbar` globales son lentos y se aplican a contenedores muy profundos donde no aporta nada, (b) escalar a otros containers debería ser una decisión explícita.
- **Toggle dinámico en JS vs solo CSS**: CSS no tiene "overflow-y: auto cuando scrollHeight > maxHeight". La única alternativa pura-CSS sería un wrapper div con `max-height` y `overflow: auto`, pero el textarea ya hace auto-resize en JS, así que sumar 1 línea para el toggle es trivial y centraliza la lógica.
- **`pointer-events-none` en el hint del card**: si no, el hint capturaría el click cuando el usuario quiere hacer drag desde el centro del terminal body. Pequeño detalle pero importante para que la card siga siendo arrastrable desde cualquier parte.

### Verificación
- `npx tsc --noEmit` → 0 errores ✅
- `npx vitest run` → 47 passed ✅
- `npx playwright test` → 1 passed ✅
- Visual: confirmado por el usuario que ahora (a) el hint queda centrado correctamente cuando cmd wrappea, (b) en cards no aparece scrollbar si no hace falta, (c) en el chat input no aparece scrollbar con input vacío y aparece como pill cuando excede 120px.

---

## 2026-05-26 — Agent op nueva: `update_card` (edición de pasos vía agente)

### Contexto
El usuario notó que faltaba la capacidad de editar un paso existente: cambiarle el tech (ej de vite a webpack), reescribir lo que simula, o renombrarlo + cambiar tech en un solo gesto. Las ops anteriores cubrían crear (`create_card`), renombrar (`set_label`), mover (`move_card`), borrar (`delete_card`), pero no edición integral de una card existente.

### Diseño del op

Una sola op nueva, `update_card`, con semántica de patch:

```jsonc
{
  "op": "update_card",
  "id": "existing-id",
  "title": "Optional — omit/null = no change",
  "tech": "docker",             // optional, one of the 10 TechKey values
  "custom_logs": [              // optional override of simulated body
    { "text": "$ ./deploy.sh", "kind": "cmd" },
    { "text": "deploying to staging…", "kind": "info" },
    { "text": "✓ deployed", "kind": "success" }
  ]
}
```

Reglas:
- Cualquier campo omitido o `null` → no se toca.
- `custom_logs: [...]` (no vacío) → reemplaza el body simulado de la card.
- `custom_logs: []` (lista vacía) → señal explícita de "borrar override, volver al template del tech".
- Solo `id` es required; el resto es opcional.

### Cambios end-to-end

**Backend (Python):**

- **`api/schemas.py`**:
  - `LogKind` literal (mismos 6 valores que el frontend: cmd/info/dim/success/warn/error).
  - `CustomLogLine` BaseModel con `text: str` + `kind: LogKind = "info"`.
  - `UpdateCardOp` BaseModel agregado al union `Op` discriminado.
- **`api/tools.py`**:
  - Nueva entrada en el `oneOf` del tool schema con descripción clara de cuándo usarla, incluyendo el caso `custom_logs: []` como reset.
  - `update_card` agregado al set `VALID_OPS`.
- **`api/agent.py`** system prompt:
  - Nueva línea `update_card` en el OP REFERENCE con ejemplo completo.
  - Nueva sección "USE update_card WHEN:" con 3 ejemplos de prompts que disparan el uso del op ("use webpack instead of vite", "make tests show 200 tests passed", etc.).

**Frontend (TypeScript):**

- **`src/types/index.ts`**:
  - `LogKind` y `CustomLogLine` exportados (consolidados con la copia local que tenía `cardLogs.ts`).
  - `CardData.customLogs?: CustomLogLine[]` agregado.
- **`src/agent/types.gen.ts`**:
  - Mirror de `LogKind` + `CustomLogLine` + variante `update_card` en el union `Op`.
- **`src/context/CanvasContext.tsx`**:
  - Nueva acción `UPDATE_CARD` con `patch: { title?, tech?, customLogs? }`.
  - Reducer: aplica el patch campo por campo, con `customLogs: []` (length 0) interpretado como "set to undefined" (clear override).
  - **Side effect intencional del reducer**: al editar una card vía `UPDATE_CARD`, su `runState` vuelve a `idle` y se borra `runDurationMs`. Razón: si la card ya había corrido y mostraba `success ✓ 1.42s`, después de cambiar su tech esos datos son del run anterior y mentirían sobre la nueva simulación. Reset es lo correcto.
- **`src/agent/harness.ts`**:
  - Case `update_card` en `executeOp` que construye el patch solo con los campos no-null y los mapea al shape interno (snake_case → camelCase, `kind` default de "info" si la línea custom no lo especificó).
- **`src/components/cards/cardLogs.ts`**:
  - `buildLogLines(tech, customLogs?)` — si recibe `customLogs` no vacío, devuelve esas líneas mapeadas a `LogLine` con un `delayMs` uniforme (`CUSTOM_LINE_DELAY_MS = 200`); si no, fallback al template del tech.
- **`src/components/cards/useCardRunner.ts`**:
  - Acepta `customLogs` como nuevo parámetro y lo pasa a `buildLogLines`.
  - Refactor menor: la lógica del schedule de timers (que estaba duplicada en `play()` y el `useEffect` del external trigger) se extrajo a `scheduleStream()`.
  - Guard nuevo: si `buildLogLines` devuelve `[]` (no debería pasar pero defensivo), se dispara `success` con duration 0 para no colgar al orchestrator del pipeline.
- **`src/components/cards/Card.tsx`**:
  - Nueva lógica `previewCmd`: cuando hay `customLogs`, el cmd visible idle viene de `customLogs[0]` si esa línea es `kind: "cmd"`; si no es cmd, se muestra como preview pero sin el `$` prompt. Sin override, fallback al `getTemplate(tech).cmd` de siempre.
  - `showPromptOverlay` deriva del kind de la primera fuente: el `$` accent solo renderea cuando esa línea es cmd. Si el agente reemplaza los logs por algo que no empieza con cmd, no inventamos un prompt que no existe.
  - `firstRowIndents` se ajusta condicionalmente — solo indenta 14px cuando `showPromptOverlay` es true.

### Tests

**Python (`tests/test_schemas.py`)** — 7 tests nuevos:
- `update_card_op_minimal` — solo `id` required, resto None
- `update_card_op_partial_fields` — title + tech sin custom_logs
- `update_card_op_with_custom_logs` — 3 líneas con kinds variados
- `update_card_op_custom_logs_default_kind` — `kind` defaultea a "info"
- `update_card_op_empty_custom_logs_means_clear` — `[]` aceptado
- `update_card_op_rejects_unknown_tech` — Pydantic valida el enum
- `update_card_op_rejects_unknown_log_kind` — idem para kind

**TypeScript (`src/tests/harness.test.ts`)** — 5 tests nuevos:
- update_card con solo title → patch `{title}`
- update_card con solo tech → patch `{tech}`
- update_card con custom_logs (incluye uno sin kind para validar default "info")
- update_card con `custom_logs: []` → patch `{customLogs: []}` (el reducer lo trata como clear)
- update_card con todos los campos null → patch `{}` (no-op)

### Verificación
- `npx tsc --noEmit` → 0 errores ✅
- `.venv/bin/pytest tests/ -q` → **32 passed** (era 25) ✅
- `npx vitest run` → **52 passed** (era 47) ✅
- `npx playwright test` → 1 passed (18.7s) ✅

### Decisiones de diseño

- **Un solo op `update_card` vs varios (`set_tech`, `set_logs`, etc.)**: una sola op con campos opcionales es más expresivo y permite cambios combinados en un solo gesto del agente. Para "rename + change tech" no hay que coordinar dos ops, una basta. Costo: el schema es ligeramente más complejo pero Pydantic + JSON Schema lo manejan bien.
- **`custom_logs: []` como clear vs `null` como clear**: usé `[]` porque `null`/omitido ya tiene el significado convencional "no change" en patches. Hacer que `null` signifique algo distinto rompería la convención. `[]` es claramente "una lista de cero elementos" — el agente puede inferir que cero elementos significa "ningún log custom, usa el default".
- **Reset de `runState` al editar**: alternativa era preservar el estado anterior, pero entonces una card que mostraba "✓ 1.42s" después de un edit seguiría mostrando esa data del run viejo. Reset es más honesto y el usuario simplemente vuelve a darle play.
- **`CUSTOM_LINE_DELAY_MS = 200` para las líneas custom**: en lugar de pedirle al agente que especifique timing por línea (lo cual sería ruido en el prompt y resultaría en cadencias raras), aplicamos un default uniforme. El total se escala vía `pickDuration(tech)` igual que los templates, así un override mantiene la sensación temporal del tech (docker tarda más que eslint).
- **`previewCmd` con kind != cmd**: la primera línea del override podría no ser un cmd (ej el agente devuelve "Compilando con ajustes personalizados…" como `kind: "info"`). En ese caso mostramos esa línea como preview sin el `$` — más fiel a la intención del agente que forzar un prompt falso.

### Ejemplos de uso (lo que el usuario le puede pedir al agente)

| Prompt | Op resultante |
|---|---|
| "Renombra el segundo paso a 'Deploy to staging'" | `set_label` (sigue siendo el correcto, update_card también funcionaría) |
| "Cambia el paso de build para que use webpack" | `update_card({ id, tech: "webpack" })` |
| "Haz que el paso de tests muestre 200 tests passed" | `update_card({ id, custom_logs: [...con la línea de 200 tests passed...] })` |
| "Vuelve a los logs default del paso de docker" | `update_card({ id, custom_logs: [] })` |
| "Renombra X a Y, cambia su tech a docker y reescribe los logs" | `update_card({ id, title, tech, custom_logs })` en una sola op |

---

## 2026-05-26 — Bug #4 (resuelto sin código): timeout falso por lentitud upstream de xAI

### Síntoma
Después de mergear `update_card`, el agente dejó de responder. Mensaje del usuario en el chat: `Agent did not respond in 30s — try again`. La primera reacción razonable era sospechar del cambio reciente (schema más grande, system prompt extendido).

### Investigación

1. **Hipótesis inicial — schema bloquea al modelo**: la idea era que el oneOf con 7 variantes y el nesting de `custom_logs` confundieran al modelo. Hice un test removiendo `update_card` del tool schema → timeout igual. Descartada.
2. **Hipótesis 2 — payload muy grande**: medí el payload completo (system prompt + tools) → 5731 chars. Nada absurdo. Descartada.
3. **Hipótesis 3 — xAI lento upstream**: hice una request mínima `"say hi"` SIN tools al modelo (`grok-4.20-0309-non-reasoning`) → tardó **38.8 segundos** en responder el primer chunk. Confirmada.

Total de tiempo de investigación: ~15 minutos. La clave fue aislar cada variable (con tools / sin tools, con schema completo / sin update_card) en lugar de asumir que el cambio reciente era el culpable.

### Resolución

Bump del timeout de 30s a 90s, centralizado en una constante `AGENT_TIMEOUT_S` para que el valor del mensaje de error siempre matchee la realidad del código:

```python
AGENT_TIMEOUT_S = 90.0  # was 30
# ...
yield _sse({"type": "error", "code": "timeout",
            "message": f"Agent did not respond in {int(AGENT_TIMEOUT_S)}s — xAI may be under load, try again"})
```

El mensaje de error también se actualizó para que sugiera causa upstream — antes decía simplemente "try again", que daba a entender que era problema del cliente.

### Segundo episodio (mismo día): timeout en iter 2 incluso con 90s

Tras el bump, el usuario reportó que `Reading canvas state… ✓ Done | Agent did not respond in 90s`. Es decir: iter 1 (`get_state`) completó, pero iter 2 (la llamada con el resultado de get_state en contexto) timeoutó.

Para diagnosticar metí 5 prints estructurados al loop del agente:
- Inicio de cada iter con número de mensajes + tamaño del payload
- Status code y tiempo a headers
- Primer chunk recibido
- `[DONE]` recibido + total de chunks
- Stream end con conteo de tool_calls y content_buffer

Reproducción CLI inmediata: ambas iter completaron en <5s. El logging me dejaba listo para ver el problema en la próxima ocurrencia, pero el usuario reportó que ya funcionaba sin más cambios — la lentitud de xAI se había normalizado en ese momento.

### Limpieza
- Los `print()` de diagnóstico se removieron (cumplieron su función puntual, no quiero ruido constante en el log del server).
- El timeout bump quedó como fix definitivo.

### Lección
La latencia upstream de servicios LLM es variable e impredecible. Un timeout de cliente debe ser generoso (90s+) pero el código debe estar preparado para que un timeout sea diagnosticable cuando vuelva a ocurrir. Si vuelve a pasar, los prints structurados se vuelven a meter rápido — están versionados en devlog como referencia.

---

## 2026-05-26 — Verificación end-to-end de `update_card`

### Test
Una vez que xAI volvió a responder en tiempos normales, validé el flujo completo con un script Python que simula 2 turnos del agente:

**Turn 1** — prompt: `CI/CD pipeline for Node.js`
- Modelo crea 7 cards: Checkout/github, Install/npm, Lint/eslint, Test/vitest, Build/vite, Dockerize/docker, Deploy/kubernetes
- Tiempo total: 4.2s

**Turn 2** — prompt: `Change the third stage to use docker instead of eslint`, con historial completo + canvas state actual
- Modelo llama `get_state` → recibe el state → llama `update_card({id: "s...-3", title: "Dockerize", tech: "docker"})`
- Bonus observado: el modelo cambió el title de "Lint" a "Dockerize" sin que se lo pidieran, porque "Lint" no tenía sentido bajo tech docker
- Tiempo total: 3.0s

### Confirmación
- El modelo elige `update_card` cuando corresponde (no abusa de `set_label` que solo cambia title)
- Identifica el `id` correcto desde el canvas state que le pasamos en el contexto
- Combina campos en una sola op (`title` + `tech` juntos)
- El frontend renderea el cambio: ícono pasa de eslint a docker, footer label actualiza, runState vuelve a idle (descarta el ✓ del run viejo del Lint)

## 2026-05-27 — Pretext "logo" del chat: ASCII flow field → rostro animado

### Brief del usuario
"Quiero mostrar un elemento inspirado en `pretext/pages/demos/variable-typographic-ascii.ts` donde se muestra una animacion en ASCII… debe usar el espacio donde ahorita esta el logo y no debe afectar las proporciones del chat… debe verse claramente que es una animacion en ASCII."

Después de iterar: "esos blobs al ser tan pequenios se ven raros. Se me acaba de ocurrir algo… en lugar de blobs moviendose, se puede hacer que parezca un rostro? tipo un emoji sonriente que cambia a un emoji pensativo cuando esta consultando a la API de Grok? Pero cuidado, debe ser siempre animado en ASCII."

### Decisión
Componente `AsciiFlow` con dos moods (`smile` / `thinking`), siempre animado, ubicado en el `EmptyState` del chat (donde antes vivía el `✦` estático). Reusa la técnica del demo de Pretext — brightness field + paleta tipográfica variable — pero en vez de simular partículas con atractores, pinta features faciales (ojos + boca + puntos de pensamiento) como splats elípticos en el field.

### Implementación
- `src/components/agent/AsciiFlow.tsx` — componente nuevo, ~230 líneas:
  - **Paleta Pretext** (singleton cacheado): construida con `prepareWithSegments(ch, font)` sobre 6 variantes de Georgia (300/500/800 × normal/italic) × 70 glyphs. Cada char se mide en ancho y se estima brillo via canvas. Score = `2.5 · brightnessError + widthError / targetCellW`, igual que el demo original. 256 entradas HTML pre-renderizadas con clases `af-w{weight}`, `af-it`, `af-a{1..10}`.
  - **Grid 22×6** (132×72px canvas), oversample 2× para muestreo de brillo más suave.
  - **Stamps elípticos** con radios x/y separados — permite ojos cerrados (blink) como ovalos planos (`makeStamp(6, 0.6)`).
  - **Painter** corre en `requestAnimationFrame`, limpia el field cada frame (face shape sin trails) y splatea features según mood:
    - `smile`: dos ojos (`r=5,5`) + 7 dots de boca siguiendo `y = cy + (1 − t²) · 6` (arco hacia abajo).
    - `thinking`: ojos suben 3px y derivan lateralmente, boca colapsa a una `o`, tres puntos de pensamiento suben sobre la cabeza con alpha pulsando en secuencia.
  - **Animaciones siempre activas** (cumple "siempre animado"):
    - Respiración: `sin(t · 0.0018) · 0.7` sobre y de todas las features.
    - Sway lateral: `sin(t · 0.0009) · 0.5` sobre x.
    - Parpadeo: ~150ms cerrado cada 4.5s (`blinkPhase < 0.035` del ciclo).
  - **Mood vía ref**: el RAF lee `moodRef.current`, no se reinicia al cambiar mood — transición instantánea sin re-mount.
  - **Reduced motion**: respeta `prefers-reduced-motion: reduce` (renderea un frame y para el loop).
- `src/index.css` — agregadas clases `.af-box` (container con border accent + glow interno), `.af-row` (Georgia serif, color accent, proportional layout), `.af-w300/500/800`, `.af-it`, `.af-a2..a10` (opacity ramp).
- `src/components/activity/ActivityLog.tsx` — `EmptyState` ahora recibe `status` y pasa `mood={status === "running" ? "thinking" : "smile"}` a `AsciiFlow`. Reemplaza la caja estática `w-12 h-12 rounded-2xl bg-accent/10` + emoji `✦`.

### Por qué pretext es "evidente" aquí
El demo original es la firma visual de Pretext (variable typographic ASCII). Reusando exactamente esa técnica (palette por `prepareWithSegments` + scoring brillo/ancho + spans con peso/italic/alpha variables), el logo del agente literalmente no se puede confundir con un emoji, SVG o canvas-renderer. Cada caracter se mide individualmente con la API de Pretext.

### Trade-off pendiente (mood thinking)
El `EmptyState` se desmonta apenas el log gana un mensaje (que sucede sincrónico con `submit`). En consecuencia la cara `thinking` solo es visible en una ventana de transición instantánea — en uso real prácticamente no se ve. El código está listo; falta una ubicación persistente (ej. al lado de "Agent" en el header, o como banner sobre la lista de mensajes) para que la mood reactiva sea útil. Se dejó sin hacer porque cambiaría la altura del header (~20px) — el usuario fue explícito en no afectar las proporciones del chat. Es candidato para un follow-up corto si la cara thinking termina siendo importante en el portfolio.

### Iteraciones descartadas
1. Primera versión usaba partículas con dos atractores (copia más fiel del demo). Visualmente era "blobs moviéndose" — el usuario lo describió como "se ven raros" a este tamaño chico. El field resolution (44×12) no daba para que los blobs leyeran como nada reconocible.
2. Consideré poner una versión mini (24px) en el header del chat para que `thinking` fuera siempre visible. Requería re-tunear el grid (cols/font-size) y el layout del header crecía. Descartado para mantener proporciones.

---

## 2026-09-05 — Migración a Next.js App Router (F0-F6): cutover a producción sin downtime

### Contexto
Objetivo del plan (`docs/nextjs-migration/plan.md`): portar el frontend de Vite+React 19 SPA a Next.js App Router en el mismo repo y el mismo proyecto Vercel, sin tocar el backend FastAPI (`api/`), para poder afirmar con honestidad "Next.js en producción" en entrevistas. 6 fases (F0-F6), rama `nextjs-migration`, Vite siguió siendo la fuente de producción hasta F4.

### Lo que se construyó
- **Shell Next**: `app/layout.tsx` (metadata con title/favicon exactos de `index.html`) + `app/page.tsx` con `dynamic(() => import("../src/App"), { ssr: false })`. Este boundary es la decisión central: `@chenglou/pretext` mide texto en render (`useTextReflow`/`useLogReflow`/`useBubbleLayout` y `AsciiFlow.buildPalette`) y **explota sin DOM** durante el prerender de `next build` — no basta con `"use client"`.
- **CSS**: `src/index.css` → `app/globals.css`-style import en el layout; el selector `#root` de las reglas de height se mantiene (compatible con ambos marcos durante la convivencia).
- **Rewrites**: `next.config.ts` con rewrite condicional — dev proxy a `localhost:8000` (mismo rol que el viejo `server.proxy` de Vite), prod reenvía el subpath completo a la función Vercel.
- **Tests portados**: `vitest.config.ts` nuevo (jsdom, sin `vite/client`), `playwright.config.ts` apuntando a `:3000` con `webServer: pnpm dev`. Las suites quedaron intactas porque `streamChat` hace `fetch` real del navegador — `page.route` sigue interceptando igual.
- **Limpieza Vite (F5)**: fuera `index.html`, `src/main.tsx`, `vite.config.ts`, `tsconfig.node.json`, `tsconfig.app.json` (plegado en `tsconfig.json`), `tsconfig.e2e.json` (plegado también en F6), deps `vite`/`@vitejs/plugin-react`/`@tailwindcss/vite`. `vercel.json` quedó en `framework` + `functions` (maxDuration 60) + `rewrites`.
- **Cutover (F4)**: deploy a producción desde la rama; `package.json` scripts → `next dev/build/start`.

### Hallazgos de producción (lo que el plan no asumía)
1. **Framework-null settings trap**: el preset de framework en Vercel decide qué bloques de `vercel.json` se respetan. Con framework detectado como Next, parte de la configuración pensada para Vite (output directory, etc.) se ignora silenciosamente — y a la inversa, dejar settings "heredados" de la era Vite puede pisar defaults de Next sin error visible. El síntoma fue comportamiento de routing que no cuadraba con ninguna de las dos configs por separado.
2. **Los `rewrites` de `vercel.json` SÍ funcionan bajo Next** (contrario al riesgo #1 del plan): con `"framework": "nextjs"`, el rewrite `/api/agent/(.*)` → `/api/agent` se respetó en producción. Se mantuvieron ambos (vercel.json + next.config.ts) por defensa en profundidad; en dev el de `next.config.ts` es el que actúa.
3. **El scope ASGI de la función preserva el path original**: la rewrite "aplana" a `/api/agent`, pero la función Python recibe el path original (`/api/agent/chat`) en el scope ASGI, así que las rutas FastAPI (`@app.post("/api/agent/chat")`, `@app.get("/api/agent/health")`) matchean sin cambios. Sin esto, cada subpath habría dado 404.

### Verificación (cierre F6, sobre master)
- `pnpm build` → 0 errores, rutas `/` y `/_not-found` estáticas ✅
- `pnpm test` → 6 archivos, 52 tests ✅
- `pnpm test:e2e` → 1 passed ✅
- `pnpm lint` → 7 issues conocidos (6 errores, 1 warning; baseline pre-migración) ✅
- `pnpm check:deps` → policy OK (next 16.3.2, edad ≥ 14 días) ✅
- **Producción** (`strata-two-chi.vercel.app`): `GET /` → 200 con payload Next (`__next_f` en el HTML); `GET /api/agent/health` → 200; 1 POST real a `/api/agent/chat` con streaming SSE completo (tool_call → tool_result → token → done) ✅
- e2e corrida contra producción (override temporal de baseURL, sin dev server) → 1 passed ✅
- Merge `nextjs-migration` → master con merge commit (--no-ff, historial de fases preservado); sin push ni deploy manual (producción ya sirve este código vía branch deploy).

### Bugs / decisiones de implementación
- **`tsconfig.e2e.json` eliminado**: tras plegar `tsconfig.app.json` en F5 nadie lo referenciaba (Playwright type-checkea contra `@playwright/test` sin proyecto separado); `e2e/` vive ahora en el `include` del tsconfig raíz y `tsc --noEmit` lo valida.
- **Clave `start` duplicada en `package.json`**: detectada en la auditoría de F5; pnpm tolera el JSON duplicado pero es ruido — dedupeada en F6.
- **Prerender vs medición de texto**: el hallazgo central de la migración. Tres hooks de `src/pretext/` + `AsciiFlow.buildPalette` miden/dependen del DOM durante render; el guard server-side correcto no era `"use client"` sino `ssr: false` en la raíz de la app.

---

## 2026-09-05 — Glifo persistente en el chat + pase de expresividad del rostro ASCII

### Contexto
La restauración del rostro denso (commit `9618bd2`) recuperó el componente pero no su ubicación: en el deploy del 2026-05-31 el glifo vivía en un **banner fijo** sobre la lista de mensajes; la migración lo dejó dentro de `EmptyState`, que se desmonta al primer mensaje del log. Resultado: el rostro desaparecía en cuanto el usuario escribía. Es exactamente el trade-off que la entrada del 2026-05-27 dejó documentado como pendiente.

Fuente de verdad: se bajó el bundle del deploy `strata-rcq6cgjxh` (protegido por SSO; `vercel curl` hace el bypass) y se leyó el `ActivityLog` viejo. El banner era `flex-shrink-0 … border-b border-card-border/20` con `<AsciiFlow mood>` siempre montado y los hints sólo con log vacío. El mood se derivaba de `status` + `usePipelineRunner().isRunning` + un flag "acaba de terminar" de 3.2s.

### Lo que se hizo
- **`ActivityLog.tsx`**: `EmptyState` → `EmptyHints` (sólo título + hints). Nuevo banner persistente con `data-testid="agent-face-banner"`. Nuevo hook `useFaceMood` con la tabla de prioridades: running+prosa streaming → `talking`; running → `thinking`; pipeline corriendo → `excited`; agente/pipeline recién terminado (3.2s) → `happy`; error → `concerned`; textarea enfocado o con texto → `listening`; resto → `smile`. `talking` exige que la entrada del assistant sea la **última** del log: cuando aterriza un `tool_call` el agente trabaja, no habla.
- **`AsciiFlow.tsx`** (geometría intacta: 42×26, caja 214×246):
  - 2 moods nuevos: `listening` (pupilas bajan hacia el input, cejas arriba, cabeza ligeramente ladeada) y `talking` (boca que "chatea" con dos senos inconmensurables para que no parezca metrónomo).
  - 3 parámetros nuevos en la tabla: `tilt` (rotación de todas las facciones alrededor del centro del rostro — el "hmm" de thinking, el caído de concerned), `browAsym` (una ceja arriba, otra abajo), `scan` (barrido de pupilas izq↔der mientras corre el pipeline).
  - Micro-expresiones deterministas (hash, sin `Math.random` en render): parpadeo irregular 2.4–5.6s con ~20% de dobles, miradas rápidas (sacada 45%/frame, hold 450ms, retorno 15%/frame) cada 5–9s, "brow flash" de 260ms cada 8–14s (suprimido en concerned).
  - "Pop" al cambiar de mood: escala 1.06 → 1.0 con decaimiento 0.82/frame, para que la transición se lea como reacción y no como morph lento.
  - **Contraste**: gamma 0.8 sobre el brillo antes de elegir glifo y piso de opacidad 0.1 → 0.25; cejas 0.55 → 0.7, cuenca del ojo 0.3 → 0.38. Motivo: en pantalla real (Georgia ausente en Linux → Noto Serif) los medios tonos quedaban a 0.1–0.3 de opacidad y el rostro apenas se leía. Verificado con capturas a 2× del deploy viejo vs. el nuevo: mismos glifos base, facciones ahora legibles.
  - Reduced motion: antes pintaba un frame y no volvía a reaccionar; ahora repinta un frame estático (sin pop, con `snap` al target) en cada cambio de mood.
  - `moodRef.current = mood` salía en el lint como "ref during render" (error preexistente); ahora se sincroniza en un effect.
- **`index.css`**: `.af-row` alineado al bundle viejo (9px/9px), `.af-e` y rampa `.af-a1..a10` completa (paridad; el componente sigue inlineando opacidad).
- **Tests**: `src/tests/ActivityLog.test.tsx` nuevo (10 casos: rostro presente con log vacío y con mensajes, cada mood, celebración con fake timers). e2e amplía el happy-path: el rostro (`role=img`) sigue visible tras el primer mensaje y marca `data-mood="excited"` con el pipeline corriendo.

### Verificación
- `pnpm test` → 7 archivos, 62 tests ✅ · `pnpm test:e2e` → 1 passed ✅ · `pnpm build` ✅ · `pnpm lint` → 5 errores + 1 warning, todos preexistentes (baseline era 6+1; se corrigió el del ref).
- QA visual con un mock SSE en `:8000` que emite tokens despacio (el proxy de `next dev` **bufferea SSE**, así que Playwright hizo `route.continue` directo al mock): capturas a 2× de smile / listening / thinking / talking / happy / excited / concerned y del panel completo tras enviar.

### Hallazgo colateral (no tocado)
El bundle del 31 de mayo también tenía la acción **"Edit Agent"** (`ask-agent`, `editingCardId`/`editingCardTitle` en el contexto del agente, chip "Editing: <card>" sobre el input). Nada de eso está en el repo actual: se perdió con el mismo deploy no comiteado. Candidato a restauración aparte.
