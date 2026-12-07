# backend/src/functions/optimizer/constraints.py
"""Constraint handlers for time windows, festivals, and closures."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from contracts.routing import TimeWindow

_WEEKDAY_ALIASES: dict[int, tuple[str, ...]] = {
    0: ("mon", "monday"),
    1: ("tue", "tues", "tuesday"),
    2: ("wed", "wednesday"),
    3: ("thu", "thur", "thurs", "thursday"),
    4: ("fri", "friday"),
    5: ("sat", "saturday"),
    6: ("sun", "sunday"),
}


def _match_closure(dest: dict[str, Any], start_datetime: datetime) -> str | None:
    if dest.get("is_closed") is True:
        return str(dest.get("closure_reason") or "Marked closed on requested date")

    trip_weekday = start_datetime.weekday()
    weekday_tokens = _WEEKDAY_ALIASES[trip_weekday]
    closed_days = dest.get("closed_days") or []
    for day in closed_days:
        if isinstance(day, int) and day == trip_weekday:
            return f"Closed on {start_datetime.strftime('%A')}"
        if isinstance(day, str) and day.strip().lower() in weekday_tokens:
            return f"Closed on {start_datetime.strftime('%A')}"

    trip_date = start_datetime.date().isoformat()
    closed_dates = list(dest.get("closed_dates") or []) + list(dest.get("festival_closures") or [])
    for closed_date in closed_dates:
        if str(closed_date).strip()[:10] == trip_date:
            reason = dest.get("closure_reason") or f"Closed on {trip_date}"
            return str(reason)

    return None


def apply_time_window_constraints(
    destinations: list[dict[str, Any]],
    start_datetime: datetime,
) -> list[TimeWindow]:
    """Applies time window and closure constraints to destinations."""
    windows: list[TimeWindow] = [TimeWindow(start_minute=0, end_minute=2879)]

    for dest in destinations:
        closure_reason = _match_closure(dest, start_datetime)
        if closure_reason is not None:
            windows.append(
                TimeWindow(
                    start_minute=0,
                    end_minute=0,
                    is_closed=True,
                    closure_reason=closure_reason,
                )
            )
            continue

        tw = dest.get("time_window")
        if tw and isinstance(tw, dict):
            windows.append(
                TimeWindow(
                    start_minute=int(tw.get("start_minute", 0)),
                    end_minute=int(tw.get("end_minute", 2879)),
                )
            )
        else:
            windows.append(TimeWindow(start_minute=0, end_minute=2879))

    return windows
