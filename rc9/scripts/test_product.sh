#!/bin/sh
set -eu

if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--loopback" ]; }; then
    printf '%s\n' "Usage: $0 [--loopback]" >&2
    exit 2
fi
loopback=${1:-}

node_bin=$(command -v "${COSMOS_TEST_NODE:-node}") || {
    printf '%s\n' 'Node is required. Set COSMOS_TEST_NODE to its absolute executable path.' >&2
    exit 1
}
python_bin=$(command -v "${COSMOS_TEST_PYTHON:-python3.12}") || {
    printf '%s\n' 'Python 3.12 is required. Set COSMOS_TEST_PYTHON to its absolute executable path.' >&2
    exit 1
}
case "$node_bin" in /*) ;; *) printf '%s\n' 'Node executable path must be absolute.' >&2; exit 1 ;; esac
case "$python_bin" in /*) ;; *) printf '%s\n' 'Python executable path must be absolute.' >&2; exit 1 ;; esac

root=$(CDPATH= cd "$(dirname "$0")/.." && pwd -P)
cd "$root"
scratch=$(/usr/bin/mktemp -d /private/tmp/cosmos-product-tests.XXXXXX)
trap '/bin/rm -rf -- "$scratch"' 0
trap 'exit 130' INT
trap 'exit 143' TERM
/bin/mkdir -m 0700 "$scratch/home" "$scratch/tmp"

run_isolated() {
    /usr/bin/env -i \
        "HOME=$scratch/home" "TMPDIR=$scratch/tmp" \
        "XDG_CONFIG_HOME=$scratch/home/config" "XDG_DATA_HOME=$scratch/home/data" \
        "PATH=${node_bin%/*}:${python_bin%/*}:/usr/bin:/bin" \
        "COSMOS_TEST_PYTHON=$python_bin" LANG=en_US.UTF-8 "$@"
}

run_isolated "$python_bin" -I -S -B -c 'import sys; sys.exit(0 if sys.version_info[:2] == (3, 12) else "Python 3.12 is required")'

if [ "$loopback" = "--loopback" ]; then
    # These two suites start in-process HTTP fixtures on 127.0.0.1.
    run_isolated "$node_bin" --test \
        apps/desktop/tests/local11_model_onboarding.test.cjs \
        apps/desktop/tests/native_model_providers.test.cjs
else
    set --
    for test_file in apps/desktop/tests/*.test.cjs; do
        case "$test_file" in
            */local11_model_onboarding.test.cjs|*/native_model_providers.test.cjs) continue ;;
        esac
        set -- "$@" "$test_file"
    done
    run_isolated "$node_bin" --test "$@"
    run_isolated "$python_bin" -I -S -B -m unittest discover -s cosmos-memory/tests
fi
