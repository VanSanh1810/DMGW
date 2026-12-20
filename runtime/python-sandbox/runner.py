import ast
import builtins
import json
import sys
import traceback
from typing import Any

import pandas as pd

MANIFEST_PATH = "/inputs/manifest.json"
RESULT_META_PATH = "/outputs/_result_meta.json"

EXIT_OK = 0
EXIT_RUNTIME_ERROR = 1
EXIT_IMPORT_GUARD = 42
EXIT_OUTPUT_CONTRACT = 43

SAFE_STDLIB = frozenset({
    "math",
    "cmath",
    "decimal",
    "fractions",
    "statistics",
    "datetime",
    "time",
    "calendar",
    "json",
    "re",
    "string",
    "collections",
    "itertools",
    "functools",
    "operator",
    "typing",
    "dataclasses",
    "enum",
    "copy",
    "uuid",
    "hashlib",
    "hmac",
    "base64",
    "bisect",
    "heapq",
    "random",
    "textwrap",
    "unicodedata",
    "numbers",
    "abc",
    "warnings",
    "pprint",
})

FORBIDDEN_MODULES = frozenset({
    "os",
    "sys",
    "subprocess",
    "socket",
    "http",
    "urllib",
    "requests",
    "shutil",
    "pathlib",
    "ctypes",
    "importlib",
    "builtins",
    "io",
    "tempfile",
    "glob",
    "signal",
    "multiprocessing",
    "threading",
    "concurrent",
    "asyncio",
    "ssl",
    "pty",
    "pickle",
    "inspect",
    "posix",
    "nt",
    "fcntl",
    "resource",
    "gc",
    "code",
    "runpy",
    "pkgutil",
    "zipimport",
    "site",
    "sysconfig",
    "venv",
    "ensurepip",
    "pip",
})

FORBIDDEN_BUILTINS = frozenset({
    "open",
    "eval",
    "exec",
    "compile",
    "__import__",
    "breakpoint",
    "input",
    "globals",
    "locals",
    "vars",
    "dir",
})

FORBIDDEN_ATTRS = frozenset({
    "__subclasses__",
    "__bases__",
    "__mro__",
    "__globals__",
    "__builtins__",
    "__code__",
    "__closure__",
    "__loader__",
    "__spec__",
    "__import__",
    "__class__",
    "__dict__",
    "__module__",
    "__getattribute__",
    "__reduce__",
    "__reduce_ex__",
})

OMITTED_BUILTINS = FORBIDDEN_BUILTINS | frozenset({"memoryview", "exit", "quit", "help", "license", "credits", "copyright"})


class ImportGuardError(Exception):
    pass


class OutputContractError(Exception):
    pass


def flush_and_exit(code: int) -> None:
    sys.stdout.flush()
    sys.stderr.flush()
    sys.exit(code)


def check_ast(source_code: str, effective_allowed: frozenset[str]) -> ast.Module:
    tree = ast.parse(source_code, filename="<transform>", mode="exec")
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root_mod = alias.name.split(".")[0]
                if root_mod not in effective_allowed:
                    raise ImportGuardError(f"Import of '{alias.name}' is not allowed")
        elif isinstance(node, ast.ImportFrom):
            if node.level and node.level > 0:
                raise ImportGuardError("Relative imports are not allowed")
            root_mod = (node.module or "").split(".")[0]
            if not root_mod or root_mod not in effective_allowed:
                raise ImportGuardError(f"Import from '{node.module}' is not allowed")
        elif isinstance(node, ast.Name):
            if node.id in FORBIDDEN_BUILTINS:
                raise ImportGuardError(f"Use of forbidden builtin '{node.id}' is not allowed")
        elif isinstance(node, ast.Attribute):
            if node.attr in FORBIDDEN_ATTRS:
                raise ImportGuardError(f"Access to forbidden attribute '{node.attr}' is not allowed")
    return tree


def build_safe_builtins(effective_allowed: frozenset[str]) -> dict[str, Any]:
    real_import = builtins.__import__
    real_getattr = builtins.getattr

    def restricted_import(
        name: str,
        globals_dict: Any = None,
        locals_dict: Any = None,
        fromlist: tuple[str, ...] = (),
        level: int = 0,
    ) -> Any:
        if level != 0:
            raise ImportGuardError("Relative imports are not allowed")
        root_mod = name.split(".")[0]
        if root_mod not in effective_allowed:
            raise ImportGuardError(f"Import of '{name}' is not allowed")
        return real_import(name, globals_dict, locals_dict, fromlist, level)

    def safe_print(*args: Any, **kwargs: Any) -> None:
        kwargs.setdefault("flush", True)
        builtins.print(*args, **kwargs)

    def safe_getattr(obj: Any, name: str, *default: Any) -> Any:
        if isinstance(name, str) and name in FORBIDDEN_ATTRS:
            raise ImportGuardError(f"Access to forbidden attribute '{name}' is not allowed")
        return real_getattr(obj, name, *default)

    safe: dict[str, Any] = {}
    for attr in dir(builtins):
        if attr in OMITTED_BUILTINS:
            continue
        if attr.startswith("__") and attr != "__build_class__":
            continue
        safe[attr] = getattr(builtins, attr)

    safe["__import__"] = restricted_import
    safe["print"] = safe_print
    safe["getattr"] = safe_getattr
    return safe


def main() -> None:
    try:
        with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
            manifest = json.load(f)

        source_code = manifest["source_code"]
        raw_allowed = manifest.get("allowed_packages") or []
        allowed_pkg_set = frozenset(
            str(pkg).split(".")[0].strip() for pkg in raw_allowed if str(pkg).strip()
        )
        effective_allowed = (SAFE_STDLIB | allowed_pkg_set) - FORBIDDEN_MODULES

        tree = check_ast(source_code, effective_allowed)
        compiled = compile(tree, "<transform>", "exec")

        inputs_spec: dict[str, str] = manifest.get("inputs") or {}
        outputs_spec: dict[str, str] = manifest.get("outputs") or {}

        inputs_dict = {
            name: pd.read_parquet(path) for name, path in inputs_spec.items()
        }

        # Scope restricted builtins strictly to user code; never patch global builtins.__import__
        # so pandas/pyarrow internal lazy imports continue to work.
        user_globals: dict[str, Any] = {
            "__builtins__": build_safe_builtins(effective_allowed),
            "__name__": "__transform__",
        }
        exec(compiled, user_globals, user_globals)

        transform = user_globals.get("transform")
        if not callable(transform):
            raise OutputContractError("User code must define a callable 'transform(inputs, context)'")

        context = {
            "run_id": manifest.get("run_id"),
            "run_mode": manifest.get("run_mode"),
            "transformation_version_id": manifest.get("transformation_version_id"),
            "parameters": manifest.get("parameters") or {},
        }

        result = transform(inputs_dict, context)

        if not isinstance(result, dict):
            raise OutputContractError(
                f"transform() must return a dict, got {type(result).__name__}"
            )

        expected_keys = set(outputs_spec.keys())
        actual_keys = set(result.keys())
        if actual_keys != expected_keys:
            raise OutputContractError(
                f"Output keys mismatch: expected {sorted(expected_keys)}, got {sorted(actual_keys)}"
            )

        meta_outputs: dict[str, dict[str, Any]] = {}
        for out_name, out_path in outputs_spec.items():
            df = result[out_name]
            if not isinstance(df, pd.DataFrame):
                raise OutputContractError(
                    f"Output '{out_name}' must be a pandas DataFrame, got {type(df).__name__}"
                )
            df.to_parquet(out_path, engine="pyarrow", index=False)
            meta_outputs[out_name] = {
                "row_count": int(len(df)),
                "columns": [str(c) for c in df.columns],
            }

        with open(RESULT_META_PATH, "w", encoding="utf-8") as f:
            json.dump({"outputs": meta_outputs}, f)

        flush_and_exit(EXIT_OK)

    except ImportGuardError as exc:
        print(f"[IMPORT_GUARD] {exc}", file=sys.stderr, flush=True)
        flush_and_exit(EXIT_IMPORT_GUARD)
    except OutputContractError as exc:
        print(f"[OUTPUT_CONTRACT] {exc}", file=sys.stderr, flush=True)
        flush_and_exit(EXIT_OUTPUT_CONTRACT)
    except Exception:
        traceback.print_exc(file=sys.stderr)
        flush_and_exit(EXIT_RUNTIME_ERROR)


if __name__ == "__main__":
    main()
