#!/bin/sh
set -eu

invalid_config() {
    printf '%s\n' 'invalid public runtime configuration' >&2
    exit 1
}

key="${SUPABASE_PUBLISHABLE_KEY-}"

case "$key" in
    sb_publishable_?*)
        suffix="${key#sb_publishable_}"
        case "$suffix" in
            *[!A-Za-z0-9_-]*) invalid_config ;;
        esac
        ;;
    *) invalid_config ;;
esac
