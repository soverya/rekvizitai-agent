#!/bin/bash


# 3. Install Spawn CLI
curl -fsSL https://openrouter.ai/labs/spawn/cli/install.sh | bash

# 4. Configure local paths (adjust the paths below to match your setup)
export HERMES_CONFIG="./hermes_config.yaml"
export HERMES_SECRETS="./.env"

# 5. Launch Hermes locally
spawn hermes local
