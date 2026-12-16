#!/bin/sh
set -e
cd ~/projects/hisabapp

# Restore modified files cleanly from git HEAD before re-applying clean patches
git checkout -- .

mkdir -p "src/ui/components"
cp ".fix1415/GradientButton.tsx" "src/ui/components/GradientButton.tsx"
cp ".fix1415/TelegramSettings.tsx" "src/ui/components/TelegramSettings.tsx"
cp ".fix1415/VoiceAssistantModal.tsx" "src/ui/components/VoiceAssistantModal.tsx"

node .fix1415/patch14.js
node .fix1415/patch15.js

echo "=== Running TypeScript check ==="
npx tsc --noEmit
