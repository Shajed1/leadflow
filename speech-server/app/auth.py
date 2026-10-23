"""
Authentication dependency for securing the LeadFlow Speech Server API.
"""

import logging
import secrets
from typing import Optional
from fastapi import Header, HTTPException, status
from app.config import settings

logger = logging.getLogger("speech_server.auth")


async def verify_api_key(
    x_api_key: Optional[str] = Header(None, alias="X-API-Key"),
    authorization: Optional[str] = Header(None, alias="Authorization"),
) -> bool:
    """
    Validate that the incoming request contains a valid API key.
    Checks either 'X-API-Key' header or 'Authorization: Bearer <key>'.
    
    If SPEECH_API_KEY is not configured, authentication is bypassed (dev mode).
    """
    expected_key = settings.SPEECH_API_KEY
    if not expected_key:
        # Key not configured; allowed in dev/tunnel mode
        return True

    provided_key: Optional[str] = None

    if x_api_key:
        provided_key = x_api_key
    elif authorization and authorization.lower().startswith("bearer "):
        provided_key = authorization[7:].strip()

    if not provided_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication credentials. Provide 'X-API-Key' or 'Authorization: Bearer <token>' header.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Constant-time comparison to prevent timing attacks
    if not secrets.compare_digest(provided_key, expected_key):
        logger.warning("Unauthorized speech API request attempted.")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid API key provided.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return True
