# reach1s

Zero-server, sub-second road reachability (isochrones) and emergency-access optimization — running 100% client-side in the browser.

## Vision & Milestones

1. **Milestone 1 — Copenhagen 1-Hour Drive in < 1 Second (Zero Server):**
   - Preprocess OpenStreetMap road data (starting with Denmark / Greater Copenhagen) into a compact binary graph (< 100 MB).
   - Run full 1-hour car reachability expansion client-side in the browser in **< 1,000 ms** (target: **< 200 ms**) with zero backend API calls.
   - Render live interactive isochrone contours on an interactive map.
2. **Milestone 2 — Interactive Emergency & Healthcare Access Optimizer:**
   - Multi-source reachability from all hospitals, fire stations, or AEDs in one pass.
   - Drop a candidate pin anywhere to compute population coverage gains in real time ("where does 1 new ambulance or defibrillator save the most lives?").
3. **Milestone 3 — Dynamic Disruptions & Multimodal Extensions:**
   - Instant road closures (floods, fires, bridge outages) and walk/bike/shade cost profiles.

## License

MIT
