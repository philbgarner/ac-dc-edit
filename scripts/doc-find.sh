#!/usr/bin/env bash
# doc-find.sh — look something up in docs/ without reading whole files.
#
#   scripts/doc-find.sh skillcheck          # the entry that defines it, then who mentions it
#   scripts/doc-find.sh "Graphics panel"    # panels and other bold names too
#   scripts/doc-find.sh --section 11.6b     # one section; 11.6 lists its parts
#   scripts/doc-find.sh --toc 11            # sections under a number, with their cost
#
# No model in the loop: it prints the docs' own text. Exit: 0 found, 1 nothing found, 2 usage/error.
exec node "$(dirname "$0")/doc-find.mjs" "$@"
