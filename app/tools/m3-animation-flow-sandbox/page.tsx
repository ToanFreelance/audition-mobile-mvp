"use client";

import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { M3CharacterAssembler } from "@/components/character/m3-character-assembler";
import { LOOKS, WINDOWS, type Rig, type Pipeline } from "@/lib/m3-animation-flow-sandbox/fixtures";
import { bone, loadPipeline, soleMarkers } from "@/lib/m3-animation-flow-sandbox/pipelines";
import { SandboxPlayback, type Snapshot } from "@/lib/m3-animation-flow-sandbox/playback";
import { WebAudioTransport, createWebAudioContext } from "@/game/web-audio-transport";
import { DEFAULT_FINISH, FINISH_PHRASES, type FinishId, LIBRARY, SONG, readSong } from "@/lib/m3-animation-flow-sandbox/studio";
import { DANCE_PHRASES } from "@/lib/m3-animation-flow-sandbox/dance-phrases";
import { createPhraseBaker } from "@/lib/m3-animation-flow-sandbox/phrase-baker";
import type { Phrase } from "@/lib/m3-animation-flow-sandbox/phrase-types";
import styles from "./sandbox.module.css";

const DEFAULTS = { bpm: 120, fade: .5 };
type Run = { playback: SandboxPlayback; audio: AudioContext | null; previous: number; prepareStudio: () => Promise<SandboxPlayback>; studio?: SandboxPlayback; transport?: WebAudioTransport; activeSong?: FinishId; finishPreview?: FinishId };
const vector = () => new T.Vector3();
const decimal = (x: number) => x.toFixed(3);
const degrees = (x: number) => (x * 180 / Math.PI).toFixed(1);

export default function Lab() {
  const mount = useRef<HTMLDivElement>(null);
  const run = useRef<Run | null>(null);
  const settings = useRef(DEFAULTS);
  const [rig, setRig] = useState<Rig>("m3-drophunter");
  const [mode, setMode] = useState<Pipeline>("cmu");
  const [bpm, setBpm] = useState(DEFAULTS.bpm);
  const [fade, setFade] = useState(DEFAULTS.fade);
  const [angle, setAngle] = useState<"front"|"side"|"rear">("front");
  const angleRef = useRef(angle);
  const [tracking, setTracking] = useState<"follow" | "fixed">("fixed");
  const trackingRef = useRef(tracking);
  const [ready, setReady] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [label, setLabel] = useState("Loading actual VRM and motion…");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [finish, setFinish] = useState<FinishId>(DEFAULT_FINISH);
  const [previewing, setPreviewing] = useState(false);
  const [song, setSong] = useState<ReturnType<typeof readSong> | null>(null);
  const [songState, setSongState] = useState<"idle" | "loading" | "playing" | "ended">("idle");
  const [snap, setSnap] = useState<Snapshot | null>(null);

  useEffect(() => {
    const host = mount.current!;
    const abort = new AbortController();
    let raf = 0;
    let assembly: M3CharacterAssembler | undefined;
    let playback: SandboxPlayback | undefined;
    let renderer: T.WebGLRenderer | undefined;
    let resize: ResizeObserver | undefined;
    let control: Run | undefined;
    let lastReport = -1;
    const scene = new T.Scene();
    scene.background = new T.Color("#111b2d");
    const grid = new T.GridHelper(6, 24, "#4ccab3", "#354962");
    scene.add(grid);
    const light = new T.HemisphereLight(0xfffffa, 0x7291be, 2.2);
    const key = new T.DirectionalLight(0xfff2db, 2.7);
    const fill = new T.DirectionalLight(0x87cfff, 1.4);
    key.position.set(3, 4, 5); fill.position.set(-2, 2, -3);
    scene.add(light, key, fill);
    const camera = new T.PerspectiveCamera(32, 1, .025, 30);
    const fit = (playerHeight: number, worldCenter: T.Vector3, bearing: number, minimumRadius = 0) => {
      camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      const vertical = playerHeight * 1.46;
      const effective = Math.max(vertical, playerHeight * 1.25 / camera.aspect);
      const radius = Math.max(minimumRadius, effective / (2 * Math.tan(T.MathUtils.degToRad(16))));
      camera.position.set(worldCenter.x + radius * Math.sin(bearing), worldCenter.y + playerHeight * .18,
        worldCenter.z + radius * Math.cos(bearing));
      camera.lookAt(worldCenter);
      camera.updateProjectionMatrix();
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      abort.abort();
      cancelAnimationFrame(raf);
      void control?.transport?.destroy();
      if (control?.audio) void control.audio.close().catch(() => {});
      run.current = null;
      setSongState("idle"); setSong(null); setPreviewing(false);
      setReady(false); setEnabled(false); setError("WebGL context lost. Retry to reload the real rig.");
      delete host.dataset.renderer;
    };

    async function start() {
      try {
        const gl = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
        renderer = gl;
        gl.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
        gl.outputColorSpace = T.SRGBColorSpace;
        gl.toneMapping = T.ACESFilmicToneMapping;
        gl.domElement.setAttribute("aria-label", "Real M3 WebGL stage");
        gl.domElement.addEventListener("webglcontextlost", onContextLost);
        host.appendChild(gl.domElement);
        host.dataset.renderer = "webgl";
        resize = new ResizeObserver(() => gl.setSize(host.clientWidth, host.clientHeight, false));
        resize.observe(host);
        gl.setSize(host.clientWidth, host.clientHeight, false);

        assembly = await M3CharacterAssembler.create(rig, LOOKS[rig], { signal: abort.signal });
        if (abort.signal.aborted) { assembly.dispose(); return; }
        const skel = assembly.skeleton!;
        scene.add(assembly.root);
        scene.updateMatrixWorld(true);
        const bounds = new T.Box3().setFromObject(assembly.root, true);
        const height = bounds.max.y - bounds.min.y;
        if (height < .3 || height > 4) throw Error("Invalid M3 body bounds");
        const floor = bounds.min.y;
        grid.position.y = floor - .003;
        const center = bounds.getCenter(vector());
        center.y = floor + height * .54;
        const hips = bone(skel, "hips");
        const feet = [bone(skel, "toes.L"), bone(skel, "toes.R")];
        const facing = bone(skel, "upper_arm.L").getWorldPosition(vector())
          .sub(bone(skel, "upper_arm.R").getWorldPosition(vector()))
          .cross(new T.Vector3(0, 1, 0)).normalize();
        const frontalBearing = Math.atan2(facing.x, facing.z);
        const soles = soleMarkers(skel, floor);
        const result = await loadPipeline(mode, skel, floor, abort.signal);
        if (abort.signal.aborted) return;
        playback = new SandboxPlayback(assembly.root, hips, soles, result.clips, result.bindRotation, mode, floor, facing);
        const player = playback;
        let studio: SandboxPlayback | undefined;
        let preparing = false;
        const c: Run = { playback, audio: null, previous: 0, async prepareStudio() {
          if (studio) return studio;
          preparing = true;
          player.dispose();
          const baker = createPhraseBaker(skel, assembly!.root, floor);
          const neutral: Phrase = { label:"REST", style:"Recovery", keys:[{b:0},{b:4}] };
          const readyPose: Phrase = { label:"Ready", style:"Groove", keys:[
            {b:0},{b:1,root:[0,0,-.035],torso:[7,0,0],arms:[13,18,30,13,18,30]},
            {b:2.5,root:[0,0,-.02],torso:[2,0,0]},{b:4},
          ] };
          const clips:Record<string,T.AnimationClip> = {};
          try {
            for (const [id,phrase] of Object.entries({ ...DANCE_PHRASES, ...FINISH_PHRASES, Ready:readyPose, REST:neutral })) {
              abort.signal.throwIfAborted();
              clips[id]=baker.bake(id,phrase);
              // Allow an iPhone loading frame between bakes. The silent mixer is disabled above.
              await new Promise<void>(resolve=>setTimeout(resolve,0));
            }
          } finally { baker.restore(); preparing=false; }
          abort.signal.throwIfAborted();
          studio = new SandboxPlayback(assembly!.root, hips, soles,
            clips, baker.bindRotation, "cmu", floor, facing.clone(), true);
          return studio;
        } };
        control = c;
        run.current = c;
        const look = LOOKS[rig];
        let skinned = 0;
        assembly.root.traverse(obj => {
          if (!(obj as T.SkinnedMesh).isSkinnedMesh) return;
          // The preview can translate the pelvis across the floor while the
          // SkinnedMesh object/bind-space bounds stay at the original anchor.
          obj.frustumCulled = false;
          skinned++;
        });
        host.dataset.skinned = String(skinned);
        host.dataset.wardrobe = look.m3Outfit.top + "/" + look.m3Outfit.bottom;
        host.dataset.rig = rig;
        host.dataset.pipeline = mode;
        host.dataset.bones = String(result.mapped);
        host.dataset.supportFrames = JSON.stringify(result.supportFrames ?? {});
        host.dataset.bindDelta = String(assembly.maxBindDelta);
        setLabel(result.source);
        const head = bone(skel, "head");
        const hands = [bone(skel, "hand.L"), bone(skel, "hand.R")];
        const thighs = [bone(skel, "upper_leg.L"), bone(skel, "upper_leg.R")];
        const knees = [bone(skel, "lower_leg.L"), bone(skel, "lower_leg.R")];
        const frame = () => {
          if (abort.signal.aborted) return;
          if (preparing) { raf=requestAnimationFrame(frame); return; }
          const time = c.audio?.currentTime ?? 0;
          // rAF merely samples the audio clock. A suspended tab never replays queued turns.
          const elapsed = time - c.previous;
          const seconds = !document.hidden && elapsed <= .25 ? Math.max(0, elapsed) : 0;
          c.previous = time;
          const { bpm, fade } = settings.current;
          const score = c.transport && c.studio && c.activeSong ? readSong(c.transport.getCurrentTimeMs(),c.activeSong) : null;
          const sample = score && c.studio ? c.studio.advanceSong(score.time, fade) :
            c.studio ? c.studio.advance(c.finishPreview ? Math.max(0,elapsed) : 0, SONG.bpm, .25) :
            player.advance(seconds, bpm, fade);
          if (c.finishPreview && sample.phase==="REST" && sample.progress>=1) {
            c.finishPreview=undefined; delete host.dataset.preview; setPreviewing(false);
          }
          if (score) host.dataset.song = JSON.stringify(score);
          const offset = angleRef.current === "side" ? Math.PI / 2 : angleRef.current === "rear" ? Math.PI : 0;
          const fixed = trackingRef.current === "fixed";
          const bearing = frontalBearing + offset;
          const viewCenter = fixed ? center : center.clone().add(new T.Vector3(sample.x, 0, sample.z));
          fit(fixed ? height * 1.3 : height, viewCenter, bearing);
          host.dataset.camera = trackingRef.current;
          gl.render(scene, camera);
          const pts = [head, hips, ...hands, ...feet].map(b => {
            const point = b.getWorldPosition(vector()).project(camera);
            return [point.x, point.y];
          });
          // Machine-readable per-frame evidence. Text telemetry is throttled separately.
          const lateral = thighs[0].getWorldPosition(vector()).sub(thighs[1].getWorldPosition(vector()));
          lateral.y = 0;
          lateral.normalize();
          const stanceWidth = lateral.dot(feet[0].getWorldPosition(vector()).sub(feet[1].getWorldPosition(vector())));
          const kneeWidth = lateral.dot(knees[0].getWorldPosition(vector()).sub(knees[1].getWorldPosition(vector())));
          host.dataset.snapshot = JSON.stringify({ ...sample, jointsNdc: pts, stanceWidth, kneeWidth, cameraPosition: camera.position.toArray(),
            draws: gl.info.render.calls, triangles: gl.info.render.triangles });
          if (time - lastReport >= .045 || lastReport < 0) {
            setSnap(sample);
            if (score) {
              setSong(score);
              if (!c.transport?.playing && score.ended) setSongState("ended");
            }
            lastReport = time;
          }
          raf = requestAnimationFrame(frame);
        };
        frame();
        setReady(true);
      } catch (cause) {
        if (abort.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Real WebGL stage unavailable");
        setLabel("No fallback rig");
      }
    }
    void start();
    return () => {
      abort.abort(); cancelAnimationFrame(raf); resize?.disconnect();
      run.current = null;
      void control?.transport?.destroy();
      if (control?.audio) void control.audio.close().catch(() => {});
      (control?.studio ?? playback)?.dispose();
      if (assembly) { scene.remove(assembly.root); assembly.dispose(); }
      grid.geometry.dispose();
      const materials = Array.isArray(grid.material) ? grid.material : [grid.material];
      materials.forEach(m => m.dispose());
      renderer?.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
      for (const key of ["renderer", "skinned", "wardrobe", "rig", "pipeline", "bones", "supportFrames", "camera", "bindDelta", "snapshot", "song", "preview"]) {
        delete host.dataset[key];
      }
    };
  }, [rig, mode, retry]);

  function reset() {
    setSongState("idle"); setSong(null); setPreviewing(false); setReady(false); setEnabled(false); setSnap(null); setError(""); setLabel("Loading actual VRM and motion…");
  }

  async function enable() {
    const c = run.current;
    if (!c) return;
    try {
      c.audio ??= createWebAudioContext();
      await c.audio.resume();
      if (run.current !== c) return;
      if (c.audio.state !== "running") throw Error("WebAudio is not running");
      c.previous = c.audio.currentTime;
      setError("");
      setEnabled(true);
    } catch (cause) {
      if (run.current === c) setError(cause instanceof Error ? cause.message : "WebAudio unavailable");
    }
  }

  async function previewFinish() {
    const c=run.current;
    if (!c || mode!=="cmu" || previewing || songState==="loading" || songState==="playing") return;
    setPreviewing(true); setError(""); setSong(null); setSongState("idle");
    try {
      c.audio ??= createWebAudioContext();
      await c.audio.resume();
      if (run.current!==c) return;
      c.transport?.reset(); c.activeSong=undefined;
      c.studio=await c.prepareStudio();
      if (run.current!==c) return;
      c.previous=c.audio.currentTime;
      c.finishPreview=finish;
      delete mount.current!.dataset.song;
      mount.current!.dataset.preview=finish;
      c.studio.beginFinish(finish);
    } catch (err) {
      if (run.current===c) { setPreviewing(false); setError(err instanceof Error?err.message:"Finish unavailable"); }
    }
  }

  async function playSong() {
    const c = run.current;
    if (!c || mode !== "cmu" || songState === "loading" || songState === "playing" || previewing) return;
    setSongState("loading"); setError("");
    try {
      // Unlock before fetching or baking; required by iOS gesture policy.
      c.audio ??= createWebAudioContext();
      c.transport ??= new WebAudioTransport(SONG.audioUrl, c.audio, "force-cache");
      await c.transport.unlock();
      await c.transport.prepare();
      if (run.current !== c) return;
      c.studio = await c.prepareStudio();
      if (run.current !== c) return;
      c.studio.beginSong(finish);
      c.activeSong=finish;
      c.transport.reset();
      await c.transport.play();
      if (run.current === c) setSongState("playing");
    } catch (cause) {
      if (run.current === c) {
        setSongState("idle");
        setError(cause instanceof Error ? cause.message : "Song unavailable");
      }
    }
  }

  function transition(kind: "dance" | "finish" | "auto") {
    run.current?.playback.request(kind, settings.current.bpm, settings.current.fade);
  }

  const musicMode = songState !== "idle" || Boolean(song) || previewing;
  const locked = musicMode || Boolean(run.current?.studio) || !ready || !enabled || Boolean(snap?.previous) || snap?.phase === "Finish" ||
    Boolean(snap?.recovering);
  return (
    <main className={styles.lab}>
      <header>
        <p className={styles.kicker}>AUDITION · M3 MOTION / 02</p>
        <h1>M3 Dance Animation Studio</h1>
        <p>Two selectable M3 rigs. One full track. Dance library preview only.</p>
      </header>
      <div className={styles.layout}>
        <section className={styles.screen} aria-label="Stage">
          <div className={styles.stage} ref={mount} data-testid="stage" data-ready={ready}>
            {!ready && <div className={styles.loading}>{error ? "Stage unavailable" : "Loading actual VRM and motion…"}</div>}
            {ready && <div className={styles.badge}>{mode === "cmu" ? (musicMode || run.current?.studio ? "M3 DANCE V2.1" : "CMU V1.1 AFTER") : mode === "cmu-v1" ? "CMU V1 BEFORE" : "QUATERNIUS BASELINE"} · WEBGL</div>}
          </div>
          <div className={styles.caption}>
            <span>{musicMode ? "M3 · stage-authored phrases" : label}</span>
            <span>{snap?.phase ?? "—"}{snap?.previous ? " ← " + snap.previous : ""}</span>
          </div>
          <div className={styles.songHud} data-testid="song-hud" aria-label="Song playback">
            <div className={styles.songTitle}><strong>{SONG.title}</strong><span>{SONG.bpm} BPM · {songState === "ended" ? "AUDIO END" : songState === "loading" ? "Preparing…" : songState === "playing" ? "Playing" : "Ready"}</span></div>
            <div className={styles.beats} aria-label={`Beat ${song?.beat ?? 1} of 4`}>
              {[1,2,3,4].map(i => <span key={i} data-active={song?.beat === i}>{i}</span>)}
            </div>
            <div className={styles.songMeta}>
              <span>{song?.level ? "Level " + song.level : "Ready"} · Turn {song?.turn ?? 0}/{song?.total ?? readSong(0).total}</span>
              <span data-finish={Boolean(song && song.cue.id in FINISH_PHRASES)}>{song && song.cue.id in LIBRARY
                ? (song.cue.id in FINISH_PHRASES ? "Finish · " : "") + LIBRARY[song.cue.id as keyof typeof LIBRARY].label + " · " + song.cue.id
                : song?.cue.id ?? "Ready"}</span>
            </div>
          </div>
        </section>
        <aside className={styles.panel} aria-label="Playback controls">
          <button className={styles.primary} type="button" disabled={!ready || mode !== "cmu" || songState === "loading" || songState === "playing" || previewing}
            onClick={() => void playSong()}>{songState === "loading" ? "Preparing motion library…" : songState === "ended" ? "Play full song again" : "Play full song"}</button>
          <div className={styles.selects}>
            <label>Finish candidate<select value={finish} disabled={previewing || songState==="loading" || songState==="playing"}
              onChange={e=>setFinish(e.target.value as FinishId)}>
              {Object.entries(FINISH_PHRASES).map(([id,phrase])=><option key={id} value={id}>{phrase.label}</option>)}
            </select></label>
            <button type="button" disabled={!ready || mode!=="cmu" || previewing || songState==="loading" || songState==="playing"}
              onClick={()=>void previewFinish()}>{previewing?"Previewing…":"Preview Finish"}</button>
          </div>
          <div className={styles.selects}>
            <label>Character<select value={rig} onChange={event => { reset(); setRig(event.target.value as Rig); }}>
              <option value="m3-drophunter">M3 Drophunter</option>
              <option value="m3-neurohacker">M3 Neurohacker</option>
            </select></label>
            <label>Pipeline<select value={mode} onChange={event => { reset(); setMode(event.target.value as Pipeline); }}>
              <option value="cmu">CMU V1.1 After</option>
              <option value="cmu-v1">CMU V1 Before</option>
              <option value="quaternius">Quaternius baseline</option>
            </select></label>
            <label>Camera<select value={angle} onChange={e => {
              const value = e.target.value as typeof angle; angleRef.current = value; setAngle(value);
            }}>
              <option value="front">Front · full body</option><option value="side">Side · feet</option>
              <option value="rear">Rear · wardrobe</option>
            </select></label>
            <label>Camera tracking<select value={tracking} onChange={event => {
              const value = event.target.value as typeof tracking;
              trackingRef.current = value; setTracking(value);
            }}>
              <option value="follow">Follow root</option><option value="fixed">Fixed stage</option>
            </select></label>
          </div>
          <div className={styles.selects}>
            <label>BPM <output>{bpm}</output><input aria-label="BPM" type="range" min="90" max="180" step="5" value={bpm}
              onChange={e => { const value = e.target.valueAsNumber; setBpm(value); settings.current = { ...settings.current, bpm: value }; }} /></label>
            <label>Crossfade <output>{fade.toFixed(2)} beat</output><input aria-label="Crossfade" type="range" min=".25" max="1" step=".25" value={fade}
              onChange={e => { const value = e.target.valueAsNumber; setFade(value); settings.current = { ...settings.current, fade: value }; }} /></label>
          </div>
          {!enabled && !musicMode && !run.current?.studio && <button className={styles.primary} type="button" disabled={!ready} onClick={() => void enable()}>Enable playback</button>}
          <div className={styles.actions}>
            <button type="button" disabled={locked} onClick={() => transition("auto")}>Auto sequence</button>
            <button type="button" disabled={locked} onClick={() => transition("dance")}>Dance transition</button>
            <button type="button" disabled={locked} onClick={() => transition("finish")}>Finish → REST</button>
          </div>
          {ready && <button type="button" onClick={() => { reset(); setRetry(i => i + 1); }}>Reset stage</button>}
          {error && <div role="alert" className={styles.error}>{error} <button type="button" onClick={() => { reset(); setRetry(i => i + 1); }}>Retry</button></div>}
          <dl className={styles.meters} data-testid="telemetry">
            <div><dt>Root X / Z (m)</dt><dd>{snap ? decimal(snap.x) + " / " + decimal(snap.z) : "—"}</dd></div>
            <div><dt>Pelvis (m) / yaw</dt><dd>{snap ? decimal(snap.pelvis) + " / " + degrees(snap.yaw) + "°" : "—"}</dd></div>
            <div><dt>Sole contact L / R</dt><dd>{snap ? snap.feet.map(f => f.contact ? "near" : "off").join(" / ") : "—"}</dd></div>
            <div><dt>Blend</dt><dd>{snap ? Math.round(snap.blend * 100) + "%" : "—"}</dd></div>
          </dl>
          <p className={styles.note}>{snap && mode !== "quaternius" && snap.phase in WINDOWS
            ? WINDOWS[snap.phase as keyof typeof WINDOWS].label + " · " : ""}Contact is a proxy. The full track and Finish previews use the V2.1 choreography at 120 BPM. Reset stage to return to the V1.1 comparison.</p>
        </aside>
      </div>
      <footer>Not gameplay. No motion or timing is exported back to the match.</footer>
    </main>
  );
}
