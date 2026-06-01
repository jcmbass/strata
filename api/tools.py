from .schemas import SerializedCanvasState

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "get_state",
            "description": "Get the current canvas state — all cards and connections on the board.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "apply_canvas_ops",
            "description": (
                "Apply a batch of canvas operations atomically. "
                "All ops succeed together or none are applied. "
                "Use this once with ALL operations in a single call."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "ops": {
                        "type": "array",
                        "description": "Ordered list of canvas operations",
                        "items": {
                            "oneOf": [
                                {
                                    "type": "object",
                                    "description": "Create a new pipeline stage card",
                                    "properties": {
                                        "op": {"type": "string", "enum": ["create_card"]},
                                        "id": {"type": "string", "description": "Unique ID, e.g. 's1748000000-1'"},
                                        "title": {"type": "string", "description": "Short stage name, e.g. 'Build App', 'Run Tests'"},
                                        "x": {"type": "number", "default": 80},
                                        "y": {"type": "number", "default": 200},
                                        "width": {"type": "number", "default": 260},
                                        "height": {"type": "number", "default": 200},
                                        "tech": {
                                            "type": "string",
                                            "enum": ["github", "npm", "vite", "webpack", "vitest", "eslint", "docker", "kubernetes", "prometheus", "terminal"],
                                            "description": "Tech stack for this stage — drives icon and simulated logs. Omit to auto-detect from title.",
                                        },
                                    },
                                    "required": ["op", "id", "title"],
                                },
                                {
                                    "type": "object",
                                    "description": "Delete an existing card",
                                    "properties": {
                                        "op": {"type": "string", "enum": ["delete_card"]},
                                        "id": {"type": "string"},
                                    },
                                    "required": ["op", "id"],
                                },
                                {
                                    "type": "object",
                                    "description": "Connect two cards with a directed edge",
                                    "properties": {
                                        "op": {"type": "string", "enum": ["connect_cards"]},
                                        "from_id": {"type": "string"},
                                        "to_id": {"type": "string"},
                                    },
                                    "required": ["op", "from_id", "to_id"],
                                },
                                {
                                    "type": "object",
                                    "description": "Move a card to a new position",
                                    "properties": {
                                        "op": {"type": "string", "enum": ["move_card"]},
                                        "id": {"type": "string"},
                                        "x": {"type": "number"},
                                        "y": {"type": "number"},
                                    },
                                    "required": ["op", "id", "x", "y"],
                                },
                                {
                                    "type": "object",
                                    "description": "Rename a card",
                                    "properties": {
                                        "op": {"type": "string", "enum": ["set_label"]},
                                        "id": {"type": "string"},
                                        "title": {"type": "string"},
                                    },
                                    "required": ["op", "id", "title"],
                                },
                                {
                                    "type": "object",
                                    "description": (
                                        "Edit an existing pipeline stage. Any field omitted is left "
                                        "unchanged. Use this to change tech (re-simulates with the new "
                                        "template), rename, or replace the simulated log output. "
                                        "Pass custom_logs: [] to clear an override and revert to the "
                                        "default tech template."
                                    ),
                                    "properties": {
                                        "op": {"type": "string", "enum": ["update_card"]},
                                        "id": {"type": "string"},
                                        "title": {"type": "string"},
                                        "tech": {
                                            "type": "string",
                                            "enum": ["github", "npm", "vite", "webpack", "vitest", "eslint", "docker", "kubernetes", "prometheus", "terminal"],
                                        },
                                        "custom_logs": {
                                            "type": "array",
                                            "description": "Replaces the simulated log body. Each item is one terminal line.",
                                            "items": {
                                                "type": "object",
                                                "properties": {
                                                    "text": {"type": "string"},
                                                    "kind": {
                                                        "type": "string",
                                                        "enum": ["cmd", "info", "dim", "success", "warn", "error"],
                                                        "default": "info",
                                                    },
                                                },
                                                "required": ["text"],
                                            },
                                        },
                                    },
                                    "required": ["op", "id"],
                                },
                            ]
                        },
                    }
                },
                "required": ["ops"],
            },
        },
    },
]

VALID_OPS = {"create_card", "delete_card", "connect_cards", "disconnect_cards", "move_card", "set_label", "update_card"}


def _sanitize_title(t: str) -> str:
    """Strip newlines from card titles before returning them in tool results."""
    return t.replace("\n", " ").replace("\r", " ").strip()


def execute_tool(name: str, args: dict, canvas_state: SerializedCanvasState) -> dict:
    if name == "get_state":
        state = canvas_state.model_dump()
        for card in state.get("cards", []):
            card["title"] = _sanitize_title(card["title"])
        return {"success": True, "state": state}

    if name == "apply_canvas_ops":
        ops = args.get("ops", [])
        for op in ops:
            if op.get("op") not in VALID_OPS:
                return {"success": False, "error": f"Unknown op: {op.get('op')}"}
        return {"success": True, "summary": f"Applied {len(ops)} op(s) — canvas will update shortly"}

    return {"success": False, "error": f"Unknown tool: {name}"}
