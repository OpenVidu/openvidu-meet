# Proposal

## Decisions

1. An anonymous participant sees their saved messages as their own in the same meeting and the same browser tab, no longer in every tab of the browser. (User, 2026-12-19, after a robustness round found two people in two tabs of one browser seeing each other's messages as their own.)

## Assumptions

- A tab that reloads keeps the record, since the session storage of a tab survives a reload. A new tab opened after the earlier one closed does not. A tab duplicated by the browser copies the record of the tab it duplicates, so a second anonymous participant who joins from a duplicated tab sees the first one's messages as their own; this is accepted.

## Why

The record of what an anonymous participant sent lives in `localStorage`, shared by every tab of the browser. Two people who join one meeting from two tabs see each other's saved messages labelled as their own. The record is also rewritten by several tabs at once, which can drop entries.

## What Changes

- The record of the messages a browser sent moves from the local storage area to the session storage area, one per tab.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: Senders and their labels (an anonymous participant's own messages are those of the same tab).

## Impact

- Meeting UI: `ChatHistoryService` only. No public contract or persisted server data changes.
- openvidu.io: none; the chat page does not describe how an anonymous participant's own messages are remembered.
