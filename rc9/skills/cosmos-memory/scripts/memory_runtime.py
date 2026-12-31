#!/usr/bin/env python3
"""Official daily Skill entry with a runtime recall gate.

This delegates to the product's CLI implementation, installed under the v1
compatibility name frozen_memory.py. Only this process's organize adapter
import is replaced.
"""
import sys

# Keep a direct agent invocation from adding caches to the verified Skill.
if __name__ == '__main__':
    sys.dont_write_bytecode = True

import importlib
from pathlib import Path
import runpy


def paths():
    here = Path(__file__).resolve().parent
    frozen = here / 'frozen_memory.py'
    if not frozen.is_file():
        frozen = here / 'memory.py'
    if (not frozen.is_file() or frozen.is_symlink() or
            frozen.resolve() == Path(__file__).resolve()):
        raise ValueError('FROZEN_DAILY_CLI_REQUIRED')
    bundled = here / 'core'
    if (bundled / 'agent_memory_runtime.py').is_file():
        adapters = scripts = bundled
    else:
        if len(here.parents) < 3:
            raise ValueError('RUNTIME_AGENT_ADAPTER_NOT_INSTALLED')
        repository = here.parents[2] / 'cosmos-memory'
        adapters, scripts = repository / 'adapters', repository / 'scripts'
    if not (adapters / 'agent_memory_runtime.py').is_file():
        raise ValueError('RUNTIME_AGENT_ADAPTER_NOT_INSTALLED')
    return frozen, adapters, scripts


def main():
    frozen, adapters, scripts = paths()
    sys.path[:0] = [str(adapters), str(scripts)]
    # The runtime adapter first imports and holds the original module. The
    # process-local alias then redirects the underlying CLI's late organize import;
    # all other commands, parsing, IO bounds and binding checks remain intact.
    runtime = importlib.import_module('agent_memory_runtime')
    previous = sys.modules.get('agent_memory')
    sys.modules['agent_memory'] = runtime
    try:
        runpy.run_path(str(frozen), run_name='__main__')
    finally:
        if previous is None:
            sys.modules.pop('agent_memory', None)
        else:
            sys.modules['agent_memory'] = previous


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        sys.stderr.write('Cosmos Memory runtime: ' + str(error) + '\n')
        raise SystemExit(10)
