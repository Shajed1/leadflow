#!/usr/bin/env bash
# ==============================================================================
# LeadFlow Private AI Speech Server — Contabo VPS Setup Script (Ubuntu Linux)
# ==============================================================================
# VPS Hardware Profile: 4 vCPU, 8GB RAM, ~84GB available disk
# Co-existing services: FROZEX website, n8n
# Safety rule: Does NOT alter FROZEX, n8n, MongoDB, or Nginx configurations!
# ==============================================================================

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}====================================================================${NC}"
echo -e "${BLUE}  LeadFlow Private AI Speech Server — Automated Setup on Contabo VPS  ${NC}"
echo -e "${BLUE}====================================================================${NC}"

# Check available memory & disk
TOTAL_MEM_MB=$(free -m | awk '/^Mem:/{print $2}')
AVAIL_DISK_GB=$(df -BG . | awk 'NR==2 {print $4}' | sed 's/G//')

echo -e "Total System RAM: ${GREEN}${TOTAL_MEM_MB} MB${NC}"
echo -e "Available Disk:   ${GREEN}${AVAIL_DISK_GB} GB${NC}"

if [ "$AVAIL_DISK_GB" -lt 5 ]; then
    echo -e "${RED}[ERROR] Less than 5GB disk space available. Aborting.${NC}"
    exit 1
fi

# 1. Choose installation mode: Docker Compose (recommended) or Native Systemd
INSTALL_MODE="${1:-docker}"

if [ "$INSTALL_MODE" = "docker" ]; then
    echo -e "\n${YELLOW}--> [1/4] Checking Docker and Docker Compose...${NC}"
    if ! command -v docker &> /dev/null; then
        echo -e "Installing Docker..."
        sudo apt-get update
        sudo apt-get install -y ca-certificates curl gnupg
        sudo install -m 0755 -d /etc/apt/keyrings
        curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
        sudo chmod a+r /etc/apt/keyrings/docker.gpg
        echo \
          "deb [arch=\"$(dpkg --print-architecture)\" signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
          \"$(. /etc/os-release && echo \"$VERSION_CODENAME\")\" stable" | \
          sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
        sudo apt-get update
        sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    fi

    # Ensure .env exists
    if [ ! -f .env ]; then
        echo -e "${YELLOW}Creating default .env from .env.example...${NC}"
        cp .env.example .env
        RANDOM_KEY=$(openssl rand -hex 24)
        sed -i "s/your_secret_speech_api_key_here/$RANDOM_KEY/" .env
        echo -e "${GREEN}Generated secret SPEECH_API_KEY: $RANDOM_KEY${NC}"
    fi

    echo -e "\n${YELLOW}--> [2/4] Building and launching Docker container (bound strictly to 127.0.0.1:8000)...${NC}"
    docker compose up -d --build

    echo -e "\n${YELLOW}--> [3/4] Waiting for model warmup and health check...${NC}"
    for i in {1..20}; do
        if curl -s http://127.0.0.1:8000/health | grep -q '"status":"healthy"'; then
            echo -e "${GREEN}[SUCCESS] Speech server is UP and HEALTHY!${NC}"
            break
        fi
        echo -n "."
        sleep 3
    done

    echo -e "\n${YELLOW}--> [4/4] Verifying health metrics:${NC}"
    curl -s http://127.0.0.1:8000/health | python3 -m json.tool || true

elif [ "$INSTALL_MODE" = "native" ]; then
    echo -e "\n${YELLOW}--> [1/4] Installing system dependencies (ffmpeg, python3-venv)...${NC}"
    sudo apt-get update
    sudo apt-get install -y ffmpeg libsndfile1 python3 python3-pip python3-venv curl

    echo -e "\n${YELLOW}--> [2/4] Setting up Python virtual environment...${NC}"
    python3 -m venv .venv
    .venv/bin/pip install --upgrade pip
    .venv/bin/pip install -r requirements.txt

    if [ ! -f .env ]; then
        cp .env.example .env
        RANDOM_KEY=$(openssl rand -hex 24)
        sed -i "s/your_secret_speech_api_key_here/$RANDOM_KEY/" .env
    fi

    echo -e "\n${YELLOW}--> [3/4] Installing systemd service...${NC}"
    sudo cp leadflow_speech.service /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable leadflow_speech.service
    sudo systemctl restart leadflow_speech.service

    echo -e "\n${YELLOW}--> [4/4] Testing health endpoint...${NC}"
    sleep 5
    curl -s http://127.0.0.1:8000/health | python3 -m json.tool || true
fi

echo -e "\n${GREEN}====================================================================${NC}"
echo -e "${GREEN}  LeadFlow Speech Server setup complete! Bound strictly to 127.0.0.1:8000 ${NC}"
echo -e "${GREEN}====================================================================${NC}"
