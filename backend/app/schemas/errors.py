from __future__ import annotations

from pydantic import BaseModel


class ErrorDetail(BaseModel):
    """Structured, user-facing error (spec §12).

    - ``message``: what failed, in plain language.
    - ``reason``: a likely cause when known.
    - ``nextAction``: a useful thing the user can do.
    - ``details``: technical detail for the "copy details" button (never the
      primary message shown to the user).
    """

    message: str
    reason: str | None = None
    nextAction: str | None = None
    details: str | None = None


class ErrorResponse(BaseModel):
    error: ErrorDetail
