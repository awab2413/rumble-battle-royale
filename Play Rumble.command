#!/bin/zsh
cd -- "${0:A:h}" || exit 1
# Finder sometimes starts with just the macOS system directories.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
python3 browser/serve.py --auto "$@" || {
    echo
    read -r "?Couldn't start Rumble. Press Return to close."
    exit 1
}
