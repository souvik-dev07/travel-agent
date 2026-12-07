"""API routes for automated benchmark suites and system evaluations."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from config.config import settings
from functions.api.benchmarks.runner import BenchmarkRunner
from middleware.auth import get_current_user
from middleware.rate_limit import public_request_rate_limiter

router = APIRouter(
    prefix="/api/v1/benchmarks",
    tags=["benchmarks"],
    dependencies=[Depends(public_request_rate_limiter), Depends(get_current_user)],
)


@router.get("")
def run_benchmarks() -> dict[str, Any]:
    """Execute the 50-scenario benchmark suite against invariant rules and return verification results."""
    if settings.ENVIRONMENT == "production":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Benchmark execution is disabled in production",
        )
    runner = BenchmarkRunner()
    return runner.run_all()
