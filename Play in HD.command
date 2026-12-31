#!/bin/zsh
cd -- "${0:A:h}" || exit 1
exec ./Play\ in\ Browser.command --hd "$@"
