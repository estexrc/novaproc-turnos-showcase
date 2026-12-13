#!/usr/bin/env bash
# Regenera package-lock.json en un contenedor Linux y lo valida contra las dos
# versiones de Node usadas por los workflows de CI.
# UNICO camino sancionado para modificar el lockfile. Ver CONTEXT.md, Bug #41.
set -euo pipefail

if ! docker version > /dev/null 2>&1; then
  echo "ERROR: Docker no responde. Levantar Docker Desktop y reintentar." >&2
  exit 1
fi

echo "==> Regenerando lockfile en node:20 ..."
MSYS_NO_PATHCONV=1 docker run --rm -v "${PWD}":/host node:20 sh -c '
  cd /host &&
  find . -name package.json -not -path "*/node_modules/*" -not -path "./dist/*" \
    -not -path "./build/*" | while read -r f; do
      mkdir -p "/tmp/build/$(dirname "$f")" && cp "$f" "/tmp/build/$f";
    done &&
  cp /host/package-lock.json /tmp/build/ &&
  if [ -f /host/.npmrc ]; then cp /host/.npmrc /tmp/build/; fi &&
  cd /tmp/build &&
  npm install --no-audit --no-fund --ignore-scripts &&
  cp /tmp/build/package-lock.json /host/package-lock.json
'

for V in 20 22; do
  echo "==> Verificando npm ci en node:${V} ..."
  MSYS_NO_PATHCONV=1 docker run --rm -v "${PWD}":/host "node:${V}" sh -c "
    cd /host &&
    find . -name package.json -not -path '*/node_modules/*' -not -path './dist/*' \
      -not -path './build/*' | while read -r f; do
        mkdir -p \"/tmp/v${V}/\$(dirname \"\$f\")\" && cp \"\$f\" \"/tmp/v${V}/\$f\";
      done &&
    cp /host/package-lock.json /tmp/v${V}/ &&
    if [ -f /host/.npmrc ]; then cp /host/.npmrc /tmp/v${V}/; fi &&
    cd /tmp/v${V} && npm ci --no-audit --no-fund --ignore-scripts
  "
done

echo "==> OK. package-lock.json regenerado y validado en node 20 y 22."
echo "    Revisar el diff y commitear (el commit lo hace el Arquitecto)."
