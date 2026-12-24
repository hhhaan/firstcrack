#!/bin/bash
# .agent/after-edit.sh

pnpm biome check --write "$1" || pnpm format "$1"

if [[ "$1" == *.ts ]] || [[ "$1" == *.tsx ]]; then
  pnpm tsc --noEmit
fi
