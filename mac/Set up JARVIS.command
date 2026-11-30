#!/bin/bash
# Opened in Terminal by the JARVIS app on first launch.
clear
echo "Setting up JARVIS on this Mac. This takes about 5 minutes the first time."
echo
cd "$(dirname "$0")" || exit 1
if /bin/bash ./install-mac.sh; then
  echo
  echo "All set. Next time, just open the JARVIS app."
else
  echo
  echo "Setup didn't finish. Fix what it says above, then open the JARVIS app again."
fi
echo
read -rp "Press Return to close this window. " _
