#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
cc -std=c11 -Wall -Wextra -Werror native/desktop-layout/test_linux.c native/desktop-layout/linux.c $(pkg-config --cflags --libs gdk-x11-3.0 x11) -o "$work_dir/test-layout"
env -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 xvfb-run -a "$work_dir/test-layout"
