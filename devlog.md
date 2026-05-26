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
