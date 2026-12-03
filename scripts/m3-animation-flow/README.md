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
