# Traccar to VANGUARD Integration

## Scope

This integration forwards valid GPS locations from local Traccar into the existing FastAPI telemetry API and then to the existing frontend REST and WebSocket consumers. It does not control a tracker, alter its firmware, or make the MacBook reachable from Vercel.

## Data Flow

```text
GT06 tracker -> Traccar (Docker, local TCP 5023) -> position forwarding
-> FastAPI /api/telemetry/traccar/positions -> database -> REST/WebSocket -> VANGUARD UI
```

The physical Traccar device ID `1` maps to VANGUARD vehicle ID `1` (`B 1234 KJT`). Its assigned driver is `Ivander`. The tracker identifier/IMEI is deliberately not stored in this repository.

## Local Configuration

1. Copy `.env.example` to `.env` and generate separate long random values for
   `TRACCAR_FORWARD_TOKEN` and `TELEMETRY_WRITE_TOKEN`.
2. Keep `TRACCAR_DEVICE_VEHICLE_MAP=1:1` unless the fleet mapping changes.
3. Run FastAPI locally on port 8000.
4. In the Traccar device attributes for device ID 1, configure documented position forwarding to:

   ```text
   forward.url=http://host.docker.internal:8000/api/telemetry/traccar/positions
   forward.type=json
   forward.header=X-Vanguard-Token: <TRACCAR_FORWARD_TOKEN>
   forward.retry.enable=true
   ```

   The `host.docker.internal` address reaches the Mac host from the Traccar Docker container. Do not put the token in source, screenshots, or Git.

## Ingestion Rules

- Header authentication is mandatory.
- A Traccar `position.id` can be accepted once only; receipts enforce idempotency.
- `valid=false`, `0,0`, stale, and future locations are ignored.
- GT06 speed is converted from knots to km/h.
- UTC timestamps are retained internally.
- Missing ignition, fuel, or satellite data remains unavailable; no replacement values are invented.
- Non-Traccar writes are rejected for mapped physical vehicles, preventing manual or simulator drift from overwriting GPS data.

The tracking inspector labels a vehicle as `GPS fisik` only after an accepted Traccar receipt exists. It otherwise stays marked as `Simulator`.

## Validation

Run:

```bash
python -m unittest backend.tests.test_contracts backend.tests.test_traccar
```

For a real-device validation, inspect Traccar's latest valid position first, then verify the matching vehicle record in `GET /api/vehicles/`, a `traccar_position` entry in telemetry history, and a WebSocket update. Never copy raw device identifiers or tokens into test fixtures.

## Troubleshooting

- A device can be online while it has no valid satellite fix. Only `valid=true` coordinates are forwarded.
- Pinggy is only the temporary inbound TCP path for the tracker. Its expiry can take the tracker offline; do not send a new tracker SMS until a replacement endpoint is verified and approved.
- If forwarding fails, confirm FastAPI is reachable from the Traccar container and the forwarding header matches the local `.env` token. Traccar retry is configured at the device level.
- Existing historical simulator records are left untouched; only new writes to the mapped vehicle are blocked.

## Production Boundary and Rollback

Vercel cannot directly access the MacBook, its local Docker network, or Traccar. Production needs a persistent, publicly reachable HTTPS ingestion backend, durable PostgreSQL database, and a GPS gateway/Traccar instance before this forwarding URL can be used outside local development. The backend refuses production startup when `DATABASE_URL` is not PostgreSQL or either telemetry secret is unset. The current in-process WebSocket registry is also local-instance only; frontend REST polling remains the cross-instance fallback.

To roll back locally, remove the `forward.*` device attributes in Traccar and remove `1:1` from `TRACCAR_DEVICE_VEHICLE_MAP`; then restart FastAPI. This leaves historical telemetry and the tracker configuration intact.
