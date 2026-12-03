#!/bin/sh
set -eu

extensions="$HOME/.local/share/code-server/extensions"
mkdir -p "$HOME/workspace" "$HOME/.local/share/code-server/User" "$extensions"
cp -R /opt/ogentic/samples/. "$HOME/workspace/"
ln -s /opt/extensions/ogentic.ogentic-cloudformation "$extensions/ogentic.ogentic-cloudformation"

cat > "$HOME/.local/share/code-server/User/settings.json" <<'SETTINGS'
{
  "workbench.startupEditor": "readme",
  "workbench.colorTheme": "Default Dark Modern",
  "chat.disableAIFeatures": true,
  "extensions.autoCheckUpdates": false,
  "extensions.autoUpdate": false
}
SETTINGS

# Docker retains the gateway volume through container restarts.
rm -f /ide-socket/editor.sock
exec code-server --socket /ide-socket/editor.sock --socket-mode 0666 \
    --auth none --disable-proxy --disable-telemetry --disable-update-check --disable-workspace-trust \
    --extensions-dir "$extensions" "$HOME/workspace"
