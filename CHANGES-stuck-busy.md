# SJoy: host stuck on "busy" / "in call"

**Date:** 17 Dec 2026
**Applies to:** sjoy-backend (no admin panel change, no database migration)

A tester reported that a host could not cut a call and still showed "in call". The live data showed that no call was open: every call with that host had ended. The host showed **busy** because a voice room they started on 15 Dec ("Aaj aao") was still live. Nobody had joined it, and the app left the room screen without ending it.

Until now the server only closed a forgotten call or room when the app's socket disconnected for 60 seconds. If the app stays connected (for example, it is open on another screen) and never calls the end API, the host stays busy and gets no calls.

---

## 1. Fix the stuck host now

Admin panel → **Live** → the room "Aaj aao" → **End room**. The host's status is worked out again and the host goes back to offline/online. The same page has **End call** for a stuck call.

---

## 2. What changed in the backend

### a. Empty rooms end by themselves

A live room where no listener has been inside for **30 minutes** ends by itself. The 30 minutes count from when the room started if nobody ever joined, or from when the last listener left. Everyone in the room gets `room.ended` with `reason: "empty"`, and the host stops being busy.

- A job checks every minute.
- Change the time with `ROOM_EMPTY_MINUTES` in `.env`; `0` turns this off.

### b. `POST /calls/{id}/end` works in every state

Before, it only worked on an active call; a ringing call gave `409 INVALID_STATE`, so a cut button could fail. Now:

| Call status | Who calls `/end` | Result | Event |
| --- | --- | --- | --- |
| active | either side | `ended`, endReason `hangup` | both get `call.ended` |
| ringing | caller | `cancelled` | both get `call.ended` |
| ringing | host | `rejected` | caller gets `call.rejected` |
| already over | either side | the call as it is, no change | none |

`/cancel` and `/reject` still work as before.

### c. New: `GET /me/activity`

Returns what is still open for the logged-in account:

```json
{
  "call": { "id": "call_7", "status": "active", "...": "same Call object as GET /calls/{id}" },
  "room": { "id": "room_3", "name": "Night talk", "...": "same Room object as GET /rooms" },
  "roomRole": "host"
}
```

`call`, `room` and `roomRole` are `null` when nothing is open. `roomRole` is `host` or `listener`.

### d. Startup warning

If `DISCONNECT_GRACE_SECONDS=0`, the server log now says that calls and rooms are not ended when an app goes offline. The local `.env` has `0`.

---

## 3. Flutter checklist

1. **Call `GET /me/activity`** when the app starts, when it comes back from the background, and after the socket reconnects. If a call or room is open that the app is not showing, take the user back to that screen, or end it:
   - call → `POST /calls/{id}/end`
   - room with roomRole `host` → `POST /rooms/{id}/end`
   - room with roomRole `listener` → `POST /rooms/{id}/leave`
2. **Every cut / hang-up button calls `POST /calls/{id}/end`**, whatever the state. Close the call screen when the response or `call.ended` / `call.rejected` arrives. Do not keep the call screen open after an error.
3. **Leaving the room screen as host** (back button, swipe away) must call `POST /rooms/{id}/end`, or ask "End room?" first.
4. **Handle `room.ended` with `reason: "empty"`**: close the room screen and show "Room closed because nobody joined for 30 minutes".
5. Keep the socket connected during calls and rooms.

---

## 4. Server check (once)

Make sure the server `.env` has `DISCONNECT_GRACE_SECONDS=60` (or no line at all; 60 is the default). With `0`, nothing is cleaned up when an app goes offline.

```bash
grep -E "DISCONNECT_GRACE|ROOM_EMPTY" ~/htdocs/sjoy-backend/.env
git pull
pm2 restart sjoy-backend --update-env
```

---

## 5. Checks

- App smoke test: 297/297. New checks: cut in every state, `/me/activity` for call, host room and listener room, empty-room close (listener inside, 20 and 30 minutes after the last listener left, room nobody joined, job run twice).
- Admin smoke test: 321/321.
- `npm run docs`: routes match the spec, 126 endpoints. API.md and API-app.md regenerated.
- QA: `POST /dev/jobs/close-empty-rooms { "asOf": "<ISO time>" }` runs the empty-room job as if it were that time (dev server, `x-dev-key`).

## Files

- `src/services/calls.js`: `endCall` works in every state; new `currentCall`
- `src/services/rooms.js`: new `currentRoom` and `closeEmptyRooms`; `forceEndRoom` takes `onlyIf`
- `src/routes/me.js`: `GET /me/activity`
- `src/routes/dev.js`: `POST /dev/jobs/close-empty-rooms`
- `src/jobs/index.js`: empty-room job every minute
- `src/config/env.js`, `.env.example`: `ROOM_EMPTY_MINUTES`
- `app.js`: startup warning
- `src/docs/openapi.js`, `API.md`, `API-app.md`
- `scripts/smoke-test.js`
