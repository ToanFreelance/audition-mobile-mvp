# M3 Character Review Studio V8

Isolated scope: static review UI in `public/dance-review-studio-v8/` and one Next.js renderer route
`/tools/m3-character-review-studio-v8/actor`. Baseline: `021466fa5b0772508b713cdbdd4ecfbc13f67038`.
No production gameplay, catalogue, wardrobe asset, timing, CI or database changes.

## Review on iPhone

1. Open `/dance-review-studio-v8/index.html` in the work branch preview. Use the V7 Private Motion Bank and V8 Private M3 Rig Pack from the owner's Library. Import both files locally; the application verifies exact SHA-256. The motion bytes are not uploaded or part of deployment. The origin may cache your imports and reviews locally; export reviews before switching hosts or browsers.
2. Select the same motion and switch Stick Figure / Drophunter / Neurohacker. Choose the default or alternate current wardrobe, Front, Side, Rear or 3/4, Fixed or Follow. Use Motion Preview for full source-length isolated playback, including diagnostic clips.
3. For Gameplay Rehearsal choose vetted Dance clips and a vetted Finish for your rig. This V8 pilot has **no Ready M3 Finish**; enable the opt-in **Bỏ qua Finish chưa đạt** for a diagnostic run without a Finish move. The same level, turn and RestFinish markers continue. Neurohacker does not yet have a Ready Dance clip; inspect its clips individually in Motion Preview. Studio Click uses WebAudio; Pocket Voltage requires a lawfully held local file. The preview is not production gameplay.
4. Review labels are rig-specific. **Ready** means eligible for this isolated review/rehearsal only, not production or compatibility with every wardrobe. **Needs refinement** plays for visual diagnosis only; **Failed** is not eligible for rehearsal; **Not exercised** has no tested V8 rig payload and can still be reviewed on Stick Figure. No automatic substitution for a missing rig clip.

## Boundaries

The one renderer uses the existing Character Catalog and M3CharacterAssembler, lazy-loads a character and retains the body across wardrobe changes. Native skeletal tracks and position-derived tracks are distinguished in the private manifest; the latter have no observable palm or finger articulation. The stage clips preserve authored timing and use pose blending to re-anchor, not a hard clamp. None of these guarantees planted contact at every transition.

Motion, restricted source bytes, M3 fixture copies, and review evidence are deliberately not checked in. For local testing, run the existing development setup and visit the same path. The tests used Chromium software WebGL with replayed canonical VRM bytes; this is not iPhone GPU/FPS or an asset network/load test.
