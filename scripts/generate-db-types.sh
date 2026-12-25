#!/usr/bin/env bash
set -euo pipefail

if ! supabase_cli=$(command -v supabase); then
    echo 'error: supabase CLI not found' >&2
    exit 1
fi
if [[ "$supabase_cli" != /* || ! -f "$supabase_cli" || ! -x "$supabase_cli" ]]; then
    echo 'error: supabase CLI must resolve to an absolute executable file' >&2
    exit 1
fi

# Keep the replacement on the same filesystem so readers only see a complete file.
directory=$(mktemp -d 'src/shared/types/.database-types-XXXXXX')
trap 'rm -rf -- "$directory"' EXIT
temporary="$directory/database.types.ts"

"$supabase_cli" gen types typescript --linked > "$temporary"
if [[ ! -s "$temporary" ]]; then
    echo 'error: Supabase type generation returned no types' >&2
    exit 1
fi
node scripts/append-db-aliases.mjs --stdout >> "$temporary"
mv -- "$temporary" src/shared/types/database.types.ts
