import hmac

from fastapi import Header, HTTPException, status

from .config import settings


def require_operator_write_token(
    token: str | None = Header(default=None, alias="X-Vanguard-Operator-Token"),
) -> None:
    """Restrict operational writes to the authenticated web proxy or an approved client."""
    if not settings.OPERATOR_WRITE_TOKEN:
        return
    if token is None or not hmac.compare_digest(token, settings.OPERATOR_WRITE_TOKEN):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid operator write token",
        )
