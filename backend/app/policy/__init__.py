"""Deterministic contract guards; no Phase 1B state machine."""

from .authorization import ensure_action_executable, ensure_authorization_transition

__all__ = ["ensure_action_executable", "ensure_authorization_transition"]
