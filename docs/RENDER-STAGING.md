# VANGUARD Semi-Production Staging

## Topology

The Render Blueprint creates three services:

- `vanguard-staging-web`: protected public Next.js user interface.
- `vanguard-staging-api`: FastAPI, operations lifecycle, and telemetry ingestion.
- `vanguard-staging-db`: persistent PostgreSQL data store.

For the initial road test, Traccar remains on the MacBook. The GPS continues to
connect to Traccar over its existing TCP tunnel. Traccar forwards valid location
packets to `https://<api-host>/api/telemetry/traccar/positions`. The MacBook and
its Traccar/tunnel process must remain online during that test.

## Deploy

1. In Render, create a Blueprint from this repository and select `render.yaml`.
2. Supply values for `TRACCAR_FORWARD_TOKEN`, `STAGING_ACCESS_USER`, and
   `STAGING_ACCESS_PASSWORD` when prompted. Render generates the two write
   tokens and keeps them secret.
3. After the API is healthy, the startup command safely bootstraps exactly the
   15 reference vehicles used by the interface. It never drops tables or
   overwrites an existing vehicle.
4. In Traccar, configure the forwarding target with the API public URL and the
   exact `TRACCAR_FORWARD_TOKEN` entered in Render. Do not expose the generated
   operator or telemetry write tokens to Traccar or the browser.
5. Open the web URL. The browser will request the staging username and password.

## Road-test acceptance

- `/api/health` reports `operational` and `database: online`.
- Vehicle ID `1` is `B 1234 KJT` with driver `Ivander`.
- A valid GT06 location creates one telemetry receipt and updates only vehicle 1.
- A geofence-completion task progresses only after actual received positions
  enter origin, leave origin, and enter destination.
- The public UI can create and view a task without directly exposing an operator
  write token.

## Limits

This is not a raw-GPS receiver. Render web services accept HTTP(S), while GT06
uses TCP; Traccar on the MacBook remains the receiver for this phase. The
current history model stores received points and lifecycle events, but does not
yet calculate a road-snapped route or audited travelled distance.
