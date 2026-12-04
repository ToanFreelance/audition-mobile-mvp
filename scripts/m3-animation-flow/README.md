# M3 Animation Flow Sandbox V1

Implementation plan (Studio v1.0.0; baseline development `021466fa5b0772508b713cdbdd4ecfbc13f67038`):
1. Add an independent lab route; reuse the accepted Step 3 looks and modular assembler. Keep the assembled VRM in canonical bind space.
2. Compare the existing Quaternius → M3 bake (label published vs fallback) with only four pinned CMU excerpts from legacy V2: Groove, Macarena, a short upright Finish and authored REST. Share only the source-window policy and anatomical retarget approach, not gameplay scheduling or legacy character code.
3. Transfer world rest-relative rotations; give hips exactly one positional track, scaled by anatomical proportions. Align incoming placement and heading at the actual fade boundary. Run the lab from silent WebAudio elapsed time only.
4. Test layout, motion and controls in real WebGL, measure world-space contact proxies and visually inspect both modular outfits. Publish only the new work branch and Draft PR after independent QA and QC.

### Reproduce

Open `/tools/m3-animation-flow-sandbox` in the existing Next app (`npm ci`, then
`npx next dev --webpack --hostname 127.0.0.1 --port 3138`). Run
`npx playwright test --config scripts/m3-animation-flow/config.ts`. Use
`M3_CHROMIUM` for an existing Chromium executable if needed. When cloud egress
fails, `M3_REPLAY_DIR` may point to public fixture bytes downloaded separately:
`m3/<family>/<original asset path>` from the catalog's public asset source and
`cmu/<id>.bvh` from revision `09a07f54f3bbb58797325f009282d0b2048a2871`.
This is local test interception only. Verify cached bytes against the original
sources; do not claim live network availability from a replay.

### What is and isn't evaluated

Same approved Stage 3 wardrobe and appearance settings in both comparison
modes. Quaternius uses the existing library/retarget path and explicitly labels
the no-release fallback. CMU uses only controlled excerpt windows: 111_05
Groove, 143_35 Macarena, 120_03 upright reach, and 83_01 closing sidestep to REST.
Source data obtained from [CMU Graphics Lab](https://mocap.cs.cmu.edu/);
NSF EIA-0196217; Bruce Hahn BVH conversion; una-dinosauria/cmu-mocap mirror.
No source BVHs or M3 assets are modified or checked in here.

Use **Enable playback** once per rig/pipeline and **Auto sequence** for A→B→Finish→REST,
or **Dance transition** and **Finish → REST** independently. BPM changes local
sampling speed; fade in beats applies at the next handoff. Initial REST is
held at its settled endpoint. Auto completes once; sustained XZ/heading changes
are authored travel, not a hidden reset. **Reset stage** explicitly recenters.
Camera follows root XZ; use Side and Rear to inspect shoes and wardrobe.
Telemetry is in scene units (approximately meters for these VRMs), yaw is the
anatomical heading; the contact proxy is not foot IK, a collision detector,
or a foot-lock claim. Browser GPU emulation is not physical iPhone performance.
This sandbox does not change or consume the production match timeline.

## V1.1 Motion Quality Pass

Select **CMU V1 Before** / **CMU V1.1 After** to compare the exact same four
windows, rig, preset wardrobe, BPM, crossfade and camera angle. **Fixed stage**
keeps the camera still so toe drift is visible against the floor grid.
**Follow root** follows XZ without changing root motion. Switch mode, Enable
playback, then Auto sequence; do the same for the other mode. No source clip
is replaced in this comparison.

V1 detected low/slow target toes for telemetry but did not constrain them.
V1.1 bakes bounded two-bone leg correction only across sustained low source
toe + ankle velocities. Tapered contact edges leave transient glides,
pivots, and lifts under authored control. Pelvis XZ and authored heading
remain authoritative; no second root channel. During the first closing step of the
existing recovery, settle toward the same M3 assembler's neutral pose
without resetting XZ/heading. In the settled tail, keep both foot targets
stationary through small pelvis sway and allow a little knee flex. The per-frame sole height is a proxy, not a
physics or garment collision test. Crossfades are not world-space foot
locks, and the source can still prescribe a raised crossover.

Macarena 143_35 is a deliberately retained low-travel arm-led source
control, not a showcase of full-body choreography. Candidate next review: 94_08 Point-step (19.5–22.7 s, wider steps with
about 15° heading range and no source crossover in the sampled window);
141_12 Twist (0.6–4.4 s, wider steps, screen for its larger heading range);
94_06 Diagonal (7.5–10.7 s, more energetic but higher crossover risk).
These are raw-source proposals, not runtime or approval claims.

## Audition Low Usage Validation (Owner policy, starting V1.1)

Apply focused TypeScript, lint, unit/regression and WebGL only by default.
Reuse independently verified pinned asset bytes; label replay vs live network.
No protected QA, core/full CI, full multiplayer E2E or stress tests without
explicit integration-gate approval. Keep Independent QA and QC, repair and
targeted retest. Do not repeat PASS on one SHA without a technical reason.
Inspect both push and PR synchronization triggers before advancing any ref.
Existing Draft PR #35 still automatically runs core shards on synchronization;
do not push until a safe deferral is agreed. Do not alter branch protection,
workflow or required checks, nor represent skipped checks as PASS.
Keep the stable work-branch preview; do not create a new hostname per pass.

## V2 — Full-track motion preview

Open the same sandbox route, select one of the two M3 characters and press **Play full song**.
The full track always uses the V1.1 contact-aware pipeline. The short silent V1 / V1.1 /
Quaternius comparisons remain separate. Use **Fixed stage** to expose travel and **Follow root**
to check anatomy and wardrobe up close. Reset stage to return to manual playback.

**Pocket Voltage** is a new, 88 s, 120 BPM, original synthesized studio score, with no
third-party samples. The pre-existing repository track is not copied or republished as video
audio. The score uses one intro bar, the existing Solo turn budget (39 four-beat turns)
and four outro bars. Level 9 Finish enters on turn 39; REST follows it, while WebAudio
continues. Render frames sample the existing WebAudioTransport. Motion cues may span two
turns; they do not schedule or alter global turns. No production scoring/clock or backend calls.

Motion catalogue (see `studio.ts` for exact IDs, intervals and source IDs):

| Group | Motions |
| --- | --- |
| Ready | Settled stance |
| Basic | Pocket Groove, Point Step, Swing Kick, Twist Groove, Heel Switch |
| Intermediate | Swing Return, Cross Step, Upright Hit, Point & Turn, Twist Release, Charleston Pulse |
| Advanced | Break Combo, Fancy Swing, Upright Break, Step Accent, Quick Feet |
| Finish | Upright Reach |
| REST | Close and settle |

These are curated excerpts, not 19 distinct mocap sessions. The source includes street
footwork, social/swing steps and turn phrases; they are not certified original K-pop,
popping, locking or shuffle routines. No claim of a full 30-clip library or performance
using a specific artist's choreography. Motion data from the [CMU Graphics Lab Motion
Capture Database](https://mocap.cs.cmu.edu/); the [FAQ](https://mocap.cs.cmu.edu/faqs.php)
allows use and redistribution, but not resale of the motion files themselves. The source
route only mirrors allowlisted excerpts' files at the commit pinned in `fixtures.ts`.

## V2.1 — Modern library, anchored stage

The music sandbox is a new original beat-keyed stage score, distinct from the retained
four-clip CMU comparison. Each score describes planted ankle positions, timed releases
and hand/torso accents on a four-beat grid; the same score is baked against each
accepted M3 bind skeleton. The old CMU excerpts are not counted toward the V2.1
library. Small steps and complete turns are authored in stage coordinates; residual
start/end placement is removed before the clip is baked, not clamped at runtime.
Camera Fixed is a stationary shot at the original stage, not a camera tracking a
moving bound. Select a Finish to audition it in isolation and set the song's Level 9
Finish. Song clock, beat/turn budget and audio end semantics do not change.
See [V2.1 source manifest](V21-MOTION-SOURCES.md).
