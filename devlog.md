# Strata — Dev Log

Registro cronológico de desarrollo, decisiones y bugs. Orden: más reciente al final.

---

## 2026-05-25 — Día 1: Infraestructura base (Python proxy + cliente TypeScript)

### Contexto
Tras dos sesiones de planning (`/office-hours` + `/plan-eng-review`), el plan de 8 días quedó aprobado. El pivot clave: en lugar de llamar a xAI directamente desde el browser, se pone un proxy FastAPI en Vercel serverless functions entre el frontend y la API. Esto resuelve tres problemas de una vez: (1) la API key nunca llega al browser, (2) el stack se vuelve Python+React (full-stack, lo que Applaudo requiere), y (3) el streaming SSE pasa por el servidor donde se puede rate-limitar y mapear errores.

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

### Bugs encontrados y resueltos
- **Ninguno** — todos los tests pasaron en el primer intento. El diseño del mock de `streamChat` (mockImplementation que llama handlers sincrónicamente) resultó en un patrón limpio que mapea 1:1 con el contrato del harness.

### Decisiones de implementación
- **`pushCommandSilent` vs re-implementar `pushCommand`:** Se eligió agregar el método silencioso al contexto existente en lugar de hacer el harness responsible de no-dup-executing. Razón: el contrato es claro — "ya está aplicado, solo registra para undo".
- **AbortController interno en `runAgent`:** en lugar de exponer abortar desde callbacks (que no es posible directamente), se crea un `AbortController` interno linkeado al signal externo. Cuando se detecta fallo dentro de un handler, se aborta el inner controller. Esto hace que `streamChat` termine de drenar el stream sin procesar más eventos.
- **`uid()` con contador vs `crypto.randomUUID()`:** se eligió el contador simple para `useAgent` porque los IDs solo necesitan ser únicos dentro de la vida del hook, no globalmente únicos. Evita la dependencia de `crypto` en el entorno de test.


