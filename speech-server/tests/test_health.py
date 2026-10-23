"""
Integration tests for /health and /info endpoints.
"""

import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app
from app.engine import engine


@pytest.mark.asyncio
async def test_health_endpoint():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert "status" in data
        assert data["status"] in ("healthy", "degraded")
        assert "model" in data
        assert "compute_type" in data
        assert data["compute_type"] == "int8"
        assert "device" in data
        assert data["device"] == "cpu"
        assert "memory_process_mb" in data
        assert data["memory_process_mb"] >= 0
        assert "cpu_usage_percent" in data
        assert "active_requests" in data
        assert "uptime_seconds" in data


@pytest.mark.asyncio
async def test_info_endpoint():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.get("/info")
        assert response.status_code == 200
        data = response.json()
        assert data["service"] == "LeadFlow Private AI Speech Server"
        assert "bn" in data["supported_languages"]
        assert "en" in data["supported_languages"]
        assert data["max_file_size_mb"] > 0
        assert data["max_duration_seconds"] == 120.0
