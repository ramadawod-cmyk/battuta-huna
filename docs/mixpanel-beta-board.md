# Mixpanel "Beta launch" board

The board to build in the **production** Mixpanel project (US servers). Staging uses a separate
EU project with test data only. Event and property names match `track(...)` calls in `src/`.

Project settings first: time zone **Asia/Dubai**.

## 1. Main funnel: planner to shared trip
Funnel, unique users, 1-day window, breakdown by `first_source`:
Plan Started → Trip Details Submitted → Itinerary Build Completed → Trip Saved → Trip Shared

## 2. Trip chat funnel
Funnel, unique users, 1-day window:
Itinerary Build Completed → Trip Chat Opened → Trip Chat Message Sent → Trip Chat Edit Proposed

## 3. Health
- Trip build failure rate: Itinerary Build Failed ÷ Itinerary Build Started, daily line; failures broken down by `reason`.
- Trip chat failures: Trip Chat Failed by `code` (`rate_limited` and `ai_busy` are expected).
- Feedback: Feedback Sent by `rating` (1–5), bar chart.
- Place problems: Place Problem Reported by `reason`.

## 4. Growth
- Daily users: All Events, unique users, daily line.
- Waitlist sign-ups: Waitlist Joined, daily, by `country`; a second copy by `first_source`.
- Invites: Beta Invite Used vs Beta Invite Refused, daily.

## 5. Retention
Retention report: start Itinerary Build Completed, return Any event, weekly.

## Properties registered on every event
`device_id`, `visit_source`, `visit_campaign` (this visit), `first_source`, `first_campaign` (first visit ever).
