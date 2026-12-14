#!/bin/zsh
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
echo "Keep this window open. Use the access-codes.tsv file in this folder to sign in."
echo "Open http://127.0.0.1:4179 in your browser. Stop with Control-C."
node team.mjs
