import { test, expect } from '@playwright/test';
import { RhythmRuntime, type RhythmRuntimeCallbacks } from '../game/runtime';
import { createChartFromMusicConfig } from '../game/chart';
import { DEFAULT_MUSIC_CONFIG, isPlayableMusicConfig } from '../game/music-config';
import { DEFAULT_SOLO_SETTINGS, createArrowCommand, oppositeDirection, planAfterFinish, renderedArrowDirection, repeatCycleTurns, seededRandom, soloCycle, targetSpaceMs, turnDurationMs, zoneEntryMs, zoneExitMs } from '../game/solo-easy';
import { getGaugeTiming } from '../game/gauge-timing';
import { PERFECT_CENTER } from '../game/rhythm';

function fixture(durationMs = 600000, compact = false, bpm = 101.0544, spaceStartMs = 10060, callbacks: RhythmRuntimeCallbacks = {}) {
  let time = 0;
  const chart = createChartFromMusicConfig({ ...DEFAULT_MUSIC_CONFIG, BPM_exact: bpm, spaceStartMs, durationMs,
    gameplay: { ...DEFAULT_MUSIC_CONFIG.gameplay, levelSequenceCounts: compact ? [1,1,1,1,1,1,1,1,1] : [1,2,3,4,5,6,6,6,6] } });
  const runtime = new RhythmRuntime(chart, callbacks, { seed: 123 });
  runtime.setTimeSource(() => time); runtime.start(false);
  const at = (ms: number) => { time = ms; runtime.advance(); };
  const show = () => at(Math.max(time, runtime.debug.revealAtMs + 0.001));
  const hit = (percent = PERFECT_CENTER) => {
    show(); runtime.arrowCommand.forEach(token => runtime.handleDirection(token.requiredDirection));
    at(runtime.currentTurn.targetSpaceMs + (percent - PERFECT_CENTER) / 100 * turnDurationMs(chart.bpm));
    return runtime.handleSpace();
  };
  return { runtime, chart, at, show, hit };
}

test('saved charts require all authored timing values; never fall back to display BPM', () => {
  for (const patch of [{ audioUrl:'' }, { title:' ' }, { BPM_exact:undefined }, { BPM_exact:0 }, { durationMs:0 }, { spaceStartMs:0 }]) {
    const invalid = { ...DEFAULT_MUSIC_CONFIG, ...patch };
    expect(isPlayableMusicConfig(invalid)).toBe(false);
    expect(() => createChartFromMusicConfig(invalid)).toThrow();
  }
});

test('Aloha seed 123 keeps Finish on deterministic global turns and scores visible Finish', () => {
  const f = fixture(277432, false, 101.0504, 10083);
  const finishes:number[] = [];
  for (let guard=0; f.runtime.currentPhase!=='ending' && guard<200; guard++) {
    f.at(Math.max(0, f.runtime.debug.revealAtMs + 0.001));
    const turn = f.runtime.currentTurn;
    if (turn.isFinish) {
      finishes.push(turn.absoluteTurn);
      expect(f.runtime.debug.commandVisible).toBe(true);
      expect(f.runtime.currentPhase).toBe('finish');
    }
    turn.arrowCommand.forEach(token=>f.runtime.handleDirection(token.requiredDirection));
    f.at(turn.targetSpaceMs);
    expect(f.runtime.handleSpace()).toBe('perfect');
  }
  expect(finishes).toEqual([38,62,86,110]);
  expect(f.runtime.currentPhase).toBe('ending');
  expect(f.runtime.isFinished).toBe(false);
});

test('Finish miss keeps the shared four-turn post-Finish rest and resumes L6 at the same turn', () => {
  const f = fixture(277432, false, 101.0504, 10083);
  expect(f.chart.soloSettings?.finishRestTurns).toBe(4);
  while (!f.runtime.currentTurn.isFinish) {
    f.show();
    f.at(zoneExitMs(f.runtime.currentTurn.targetSpaceMs, f.chart.bpm) + 0.001);
  }
  const finishTurn = f.runtime.currentTurn.absoluteTurn;
  const before = f.runtime.stats;
  f.show();
  expect(f.runtime.debug.commandVisible).toBe(true);
  expect(f.runtime.currentPhase).toBe('finish');
  expect(f.runtime.arrowCommand.some(token=>token.reverse)).toBe(true);
  f.at(zoneExitMs(f.runtime.currentTurn.targetSpaceMs, f.chart.bpm) + 0.001);
  expect(f.runtime.stats.miss).toBe(before.miss + 1);
  expect(f.runtime.currentTurn.absoluteTurn).toBe(finishTurn + 5);
  expect(f.runtime.currentTurn).toMatchObject({ level: 6, sequenceIndex: 4 });
  expect(f.runtime.currentPhase).toBe('post-finish-rest');
  expect(f.runtime.penaltyTurnsRemaining).toBe(0);
  for (const hiddenTurn of [finishTurn + 1, finishTurn + 2, finishTurn + 3, finishTurn + 4]) {
    f.at(targetSpaceMs(10083, 101.0504, hiddenTurn));
    expect(f.runtime.debug.commandVisible).toBe(false);
  }
  f.at(f.runtime.debug.revealAtMs + 0.001);
  expect(f.runtime.debug.commandVisible).toBe(true);
});

test('Finish success and Finish miss produce the same shared next turn and reveal schedule', () => {
  const success = fixture(277432, false, 101.0504, 10083);
  const miss = fixture(277432, false, 101.0504, 10083);
  while (!success.runtime.currentTurn.isFinish) {
    expect(success.hit()).toBe('perfect');
    expect(miss.hit()).toBe('perfect');
  }
  expect(success.runtime.currentTurn.absoluteTurn).toBe(38);
  expect(miss.runtime.currentTurn.absoluteTurn).toBe(38);

  expect(success.hit()).toBe('perfect');
  miss.show();
  miss.at(zoneExitMs(miss.runtime.currentTurn.targetSpaceMs, miss.chart.bpm) + 0.001);

  expect(success.runtime.currentTurn).toMatchObject({ absoluteTurn: 43, level: 6, sequenceIndex: 4 });
  expect(miss.runtime.currentTurn).toMatchObject({ absoluteTurn: 43, level: 6, sequenceIndex: 4 });
  expect(success.runtime.currentPhase).toBe('post-finish-rest');
  expect(miss.runtime.currentPhase).toBe('post-finish-rest');
  expect(success.runtime.debug.revealAtMs).toBe(miss.runtime.debug.revealAtMs);
  expect(success.runtime.debug.finishRestTurns).toBe(4);
  expect(miss.runtime.debug.finishRestTurns).toBe(4);
});

test('successful Finish hides turns 39-42, resumes L6 at 43, and keeps the next Finish at 62', () => {
  const f = fixture(277432, false, 101.0504, 10083);
  expect(f.chart.soloSettings?.finishRestTurns).toBe(4);
  while (!f.runtime.currentTurn.isFinish) f.hit();
  expect(f.runtime.currentTurn.absoluteTurn).toBe(38);
  const finishToken = f.runtime.currentTurn.arrowCommand.find(token => token.reverse);
  expect(finishToken).toBeTruthy();
  expect(finishToken?.requiredDirection).toBe(oppositeDirection(finishToken!.displayDirection));

  expect(f.hit()).toBe('perfect');
  expect(f.runtime.currentTurn.absoluteTurn).toBe(43);
  expect(f.runtime.currentPhase).toBe('post-finish-rest');
  expect(f.runtime.debug.commandVisible).toBe(false);

  for (const hiddenTurn of [39, 40, 41, 42]) {
    f.at(targetSpaceMs(10083, 101.0504, hiddenTurn));
    expect(f.runtime.debug.commandVisible).toBe(false);
  }
  f.at(f.runtime.debug.revealAtMs + 0.001);
  expect(f.runtime.debug.commandVisible).toBe(true);
  expect(f.runtime.currentTurn).toMatchObject({ level: 6, sequenceIndex: 4, absoluteTurn: 43 });

  while (!f.runtime.currentTurn.isFinish) f.hit();
  expect(f.runtime.currentTurn).toMatchObject({ level: 9, absoluteTurn: 62, isFinish: true });
});

test('judgement metadata exposes the exact authoritative Finish input timestamp without changing its rest schedule', () => {
  const events: Array<{ judgement: string; atMs: number; absoluteTurn: number; level: number; isFinish: boolean }> = [];
  const f = fixture(277432, false, 101.0504, 10083, {
    onJudgement: (judgement, _streak, meta) => events.push({ judgement, ...meta }),
  });
  while (!f.runtime.currentTurn.isFinish) f.hit();
  const finishTargetMs = f.runtime.currentTurn.targetSpaceMs;
  expect(f.runtime.currentTurn.absoluteTurn).toBe(38);
  expect(f.hit()).toBe('perfect');
  expect(events.at(-1)).toEqual({
    judgement: 'perfect',
    atMs: finishTargetMs,
    absoluteTurn: 38,
    level: 9,
    isFinish: true,
  });
  expect(f.runtime.currentTurn).toMatchObject({ absoluteTurn: 43, level: 6 });
  expect(f.runtime.currentPhase).toBe('post-finish-rest');
  for (const hiddenTurn of [39, 40, 41, 42]) {
    f.at(targetSpaceMs(10083, 101.0504, hiddenTurn));
    expect(f.runtime.debug.commandVisible).toBe(false);
  }
  f.at(f.runtime.debug.revealAtMs + 0.001);
  expect(f.runtime.debug.commandVisible).toBe(true);
});

test('L5 final-turn Miss consumes turn 15 in L6 and reveals on turn 16', () => {
  const f = fixture();
  while (f.runtime.currentTurn.absoluteTurn < 14) f.hit();
  expect(f.runtime.currentTurn).toMatchObject({ level: 5, absoluteTurn: 14 });

  f.show();
  f.at(zoneExitMs(f.runtime.currentTurn.targetSpaceMs, f.chart.bpm) + 0.001);
  expect(f.runtime.currentTurn).toMatchObject({ level: 6, sequenceIndex: 1, absoluteTurn: 16 });
  expect(f.runtime.currentPhase).toBe('miss-penalty');
  f.at(targetSpaceMs(10060, f.chart.bpm, 15));
  expect(f.runtime.debug.commandVisible).toBe(false);
  f.at(f.runtime.debug.revealAtMs + 0.001);
  expect(f.runtime.debug.commandVisible).toBe(true);

  const slots = soloCycle(1);
  expect(slots.slice(15, 21).map(slot => slot.level)).toEqual([6, 6, 6, 6, 6, 6]);
  expect(slots[21].level).toBe(7);
});

test('L6 final-turn Miss consumes turns 21-22 in L7 and reveals on turn 23', () => {
  const f = fixture();
  while (f.runtime.currentTurn.absoluteTurn < 15) f.hit();
  expect(f.runtime.currentTurn).toMatchObject({ level: 6, absoluteTurn: 15 });
  f.show();
  f.at(zoneExitMs(f.runtime.currentTurn.targetSpaceMs, f.chart.bpm) + 0.001);
  expect(f.runtime.currentTurn.absoluteTurn).toBe(18);
  f.hit();
  expect(f.runtime.currentTurn).toMatchObject({ level: 6, absoluteTurn: 20 });

  f.show();
  f.at(zoneExitMs(f.runtime.currentTurn.targetSpaceMs, f.chart.bpm) + 0.001);
  expect(f.runtime.currentTurn).toMatchObject({ level: 7, sequenceIndex: 2, absoluteTurn: 23 });
  expect(f.runtime.currentPhase).toBe('miss-penalty');
  for (const hiddenTurn of [21, 22]) {
    f.at(targetSpaceMs(10060, f.chart.bpm, hiddenTurn));
    expect(f.runtime.debug.commandVisible).toBe(false);
  }
  f.at(f.runtime.debug.revealAtMs + 0.001);
  expect(f.runtime.debug.commandVisible).toBe(true);

  const slots = soloCycle(1);
  expect(slots.slice(21, 27).map(slot => slot.level)).toEqual([7, 7, 7, 7, 7, 7]);
  expect(slots[27].level).toBe(8);
});
for (const [name, bpm, start] of [['Aloha',101.0544,10060], ['Cannon Groove',105,10000], ['Please Tell Me Why',80.28,28870]] as const) {
  test(`${name}: exact phase through a full 10-minute grid and large absolute turn indexes`, () => {
    for (let n=0;n<=Math.ceil(600000/turnDurationMs(bpm));n++) {
      const target = targetSpaceMs(start,bpm,n);
      expect(target).toBeCloseTo(start+n*4*60000/bpm, 7);
      expect(getGaugeTiming({bpm,spaceStartMs:start},target).sliderPercent).toBeCloseTo(PERFECT_CENTER,7);
    }
    const n=100000;
    expect(targetSpaceMs(start,bpm,n)).toBe(start+n*turnDurationMs(bpm));
  });
}
test('sequence counts are global-turn budgets, command lengths are independent', () => {
  const cycle = soloCycle(1);
  expect(Array.from({length:9},(_,i)=>cycle.filter(x=>x.level===i+1).length)).toEqual([1,2,3,4,5,6,6,6,6]);
  expect(cycle.filter(x=>x.isFinish)).toHaveLength(1);
  expect(soloCycle(6)).toHaveLength(24);
  expect(createArrowCommand(9)).toHaveLength(9);
  expect(createArrowCommand(9,false,Math.random,[1,1,1,1,1,1,1,1,3])).toHaveLength(3);
});
test('countdown ends at authored Space Start and intro SPACE is ignored', () => {
  const f=fixture(); f.at(f.runtime.debug.revealAtMs - 1);
  expect(f.runtime.handleSpace()).toBeNull(); expect(f.runtime.stats.score).toBe(0);
  f.at(10060-500); expect(f.runtime.currentPhase).toBe('countdown');
  f.at(10060); expect(f.runtime.currentPhase).toBe('playing-command');
  expect(f.runtime.gaugePercent).toBeCloseTo(PERFECT_CENTER,8);
});
test('L1–5 success reveals immediately and sequence progression counts each appearance', () => {
  const f=fixture(); expect(f.hit()).toBe('perfect');
  expect(f.runtime.debug.commandVisible).toBe(true);
  expect(f.runtime.currentTurn).toMatchObject({level:2,sequenceIndex:0,absoluteTurn:1});
  f.hit(); expect(f.runtime.currentTurn).toMatchObject({level:2,sequenceIndex:1,absoluteTurn:2});
  f.hit(); expect(f.runtime.currentLevel).toBe(3);
});
test('L6–9 reveal is after the suppressed turn Perfect center, not frame-relative time', () => {
  const f=fixture(); for(let i=0;i<15;i++) f.hit();
  expect(f.runtime.currentLevel).toBe(6); const previous=f.runtime.currentTurn.absoluteTurn;
  f.hit(); expect(f.runtime.debug.commandVisible).toBe(false);
  const center=targetSpaceMs(10060,f.chart.bpm,previous+1);
  f.at(center); expect(f.runtime.debug.commandVisible).toBe(false);
  f.at(center+0.001); expect(f.runtime.debug.commandVisible).toBe(true);
  expect(f.runtime.currentTurn.absoluteTurn).toBe(previous+2);
});
for(const level of [1,6]) test(`L${level} Miss hides ${level===1?1:2} whole subsequent turns without recursive misses`,()=>{
  const f=fixture(); if(level===6) for(let i=0;i<15;i++)f.hit();
  f.show(); const previous=f.runtime.currentTurn.absoluteTurn; const hidden=level===1?1:2;
  f.at(zoneExitMs(f.runtime.currentTurn.targetSpaceMs,f.chart.bpm)+0.001);
  expect(f.runtime.stats.miss).toBe(1); expect(f.runtime.penaltyTurnsRemaining).toBe(hidden);
  for(let i=1;i<=hidden;i++){
    const center=targetSpaceMs(10060,f.chart.bpm,previous+i);
    f.at(center); expect(f.runtime.debug.commandVisible).toBe(false); expect(f.runtime.handleSpace()).toBeNull();
    expect(f.runtime.stats.miss).toBe(1);
  }
  f.at(f.runtime.debug.revealAtMs+0.001);
  expect(f.runtime.debug.commandVisible).toBe(true); expect(f.runtime.stats.miss).toBe(1);
  expect(f.runtime.currentTurn.absoluteTurn).toBe(previous+hidden+1);
});
test('wrong direction resets input; all required directions must be completed',()=>{
  const f=fixture();f.show();const token=f.runtime.arrowCommand[0];
  expect(f.runtime.handleDirection(oppositeDirection(token.requiredDirection))).toBe(false);
  expect(f.runtime.awaitingTiming).toBe(false);expect(f.hit()).toBe('perfect');
});
test('Perfect streak is consecutive and resets on Great, Cool, Bad and Miss',()=>{
  for(const percent of [70,65,58,0]) {
    const f=fixture();f.hit();f.hit();expect(f.runtime.perfectStreak).toBe(2);
    f.hit(percent); expect(f.runtime.perfectStreak).toBe(0);
    f.hit();expect(f.runtime.perfectStreak).toBe(1);
  }
});
test('Finish guarantees reverse input and deterministic seeds reproduce commands',()=>{
  expect(['left','right','up','down'].map(d=>oppositeDirection(d as 'left'))).toEqual(['right','left','down','up']);
  const a=seededRandom(123),b=seededRandom(123);
  for(let i=0;i<100;i++){
    const tokens=createArrowCommand(9,true,a);expect(tokens).toEqual(createArrowCommand(9,true,b));
    expect(tokens.some(t=>t.reverse)).toBe(true);
    tokens.forEach(t=>expect(t.requiredDirection).toBe(t.reverse?oppositeDirection(t.displayDirection):t.displayDirection));
  }
});
test('completed reverse rendering uses requiredDirection without changing ordinary tokens',()=>{
  const tokens=createArrowCommand(9,true,seededRandom(123));
  const reverse=tokens.find(token=>token.reverse)!;
  const ordinary=tokens.find(token=>!token.reverse)!;
  expect(renderedArrowDirection(reverse,false)).toBe(reverse.displayDirection);
  expect(renderedArrowDirection(reverse,true)).toBe(reverse.requiredDirection);
  expect(renderedArrowDirection(ordinary,false)).toBe(ordinary.displayDirection);
  expect(renderedArrowDirection(ordinary,true)).toBe(ordinary.displayDirection);
});
test('Finish planner fits complete cycles and is independent from player outcome',()=>{
  expect(repeatCycleTurns()).toBe(24);
  expect(planAfterFinish(60,182)).toMatchObject({repeatCycles:5,restTurns:0,nextAbsoluteTurn:61,finalFinish:false});
  expect(planAfterFinish(60,110)).toMatchObject({repeatCycles:2,restTurns:1});
  expect(planAfterFinish(60,83).finalFinish).toBe(true);
});
test('intermediate Finish enters authoritative rest; final Finish locks input until actual song end',()=>{
  const f=fixture(170000,true); let finishes=0; let guard=0;
  while(f.runtime.currentPhase!=='ending'&&guard++<100){
    if(f.runtime.currentTurn.isFinish){
      expect(f.runtime.currentLevel).toBe(9);expect(f.runtime.currentTurn.arrowCommand.some(t=>t.reverse)).toBe(true);finishes++;
      const final=f.runtime.finalFinish;f.hit();
      if(!final){
        expect(f.runtime.currentPhase).toBe('post-finish-rest');expect(f.runtime.debug.commandVisible).toBe(false);
        // This synthetic fixture budgets one slot per level. Suppression consumes
        // its L6-L8 slots, while the next Level 9 Finish remains unsuppressed.
        expect(f.runtime.currentTurn).toMatchObject({ level: 9, isFinish: true });
      }
    }else f.hit();
  }
  expect(finishes).toBeGreaterThan(1);expect(f.runtime.currentPhase).toBe('ending');
  expect(f.runtime.isFinished).toBe(false);const stats=f.runtime.stats;
  expect(f.runtime.handleSpace()).toBeNull();expect(f.runtime.handleDirection('left')).toBe(false);
  f.at(169999);expect(f.runtime.currentPhase).toBe('ending');expect(f.runtime.stats).toEqual(stats);
  f.at(170000);expect(f.runtime.currentPhase).toBe('song-finished');expect(f.runtime.isFinished).toBe(true);
});
test('dropped frames and all-miss play finish at song end with finite progression',()=>{
  const f=fixture(240000); f.at(240000);
  expect(f.runtime.isFinished).toBe(true);expect(f.runtime.stats.miss).toBeGreaterThan(0);
  expect(f.runtime.stats.miss).toBeLessThan(60);
});

test('saved Aloha: record complete perfect-run Finish decision without changing production rules', () => {
  let time = 0;
  const chart = createChartFromMusicConfig({...DEFAULT_MUSIC_CONFIG, title:'aloha', BPM_exact:101.0504, spaceStartMs:10083, durationMs:277432});
  const runtime = new RhythmRuntime(chart, {}, {seed:123});
  runtime.setTimeSource(()=>time); runtime.start(false);
  const snapshots = [];
  const finishTurns:number[] = [];
  for(let guard=0; runtime.currentPhase!=='ending' && guard<100; guard++){
    time=Math.max(time,runtime.debug.revealAtMs+0.001);runtime.advance();
    if(runtime.currentTurn.isFinish) { finishTurns.push(runtime.currentTurn.absoluteTurn); snapshots.push({when:'before Finish',...runtime.debug}); }
    runtime.arrowCommand.forEach(token=>runtime.handleDirection(token.requiredDirection));
    time=runtime.currentTurn.targetSpaceMs;runtime.advance();
    const finish=runtime.currentTurn.isFinish;
    expect(runtime.handleSpace()).toBe('perfect');
    if(finish) snapshots.push({when:'after Finish',...runtime.debug});
  }
  console.log('SAVED_ALOHA',JSON.stringify(snapshots));
  expect(finishTurns).toEqual([38,62,86,110]);
  expect(runtime.currentPhase).toBe('ending');
  expect(runtime.isFinished).toBe(false);
  time=277432;runtime.advance();expect(runtime.isFinished).toBe(true);
});

test('full default repeat cycle consumes exactly its 24 global-turn budget',()=>{
  const cycle=soloCycle(6);
  expect(cycle.filter(a=>!a.isFinish)).toHaveLength(23);
  expect(cycle.filter(a=>a.isFinish)).toHaveLength(1);
  expect(cycle.filter(a=>a.level===6)).toHaveLength(6);
  expect(cycle.filter(a=>a.level===7)).toHaveLength(6);
  expect(cycle.filter(a=>a.level===8)).toHaveLength(6);
  expect(cycle.filter(a=>a.level===9)).toHaveLength(6);
  expect(repeatCycleTurns()).toBe(24);
});
test('default long-song progression completes repeat cycles and never resumes after final Finish',()=>{
  const f=fixture(600000);const finishes:number[]=[];
  for(let guard=0;guard<200&&f.runtime.currentPhase!=='ending';guard++){
    const wasFinish=f.runtime.currentTurn.isFinish;
    if(wasFinish)finishes.push(f.runtime.currentTurn.absoluteTurn);
    f.hit();
    if(wasFinish&&!f.runtime.finalFinish)expect(f.runtime.currentLevel).toBe(6);
  }
  expect(finishes.length).toBeGreaterThan(1);
  expect(finishes.slice(1).every((turn,i)=>turn-finishes[i]>=repeatCycleTurns())).toBe(true);
  const stats=f.runtime.stats;
  f.at(599999);expect(f.runtime.currentPhase).toBe('ending');expect(f.runtime.stats).toEqual(stats);
  f.at(600000);expect(f.runtime.isFinished).toBe(true);
  console.log('DEFAULT_LONG_SONG_FINISH_TURNS',finishes);
});
test('two players share identical global turns despite different penalties',()=>{
  const a=fixture(),b=fixture();a.hit();
  b.at(zoneExitMs(b.runtime.currentTurn.targetSpaceMs,b.chart.bpm)+1);
  for(const time of [15000,60000,120000,250000]){
    a.at(time);b.at(time);
    expect(a.runtime.debug.globalAbsoluteTurnIndex).toBe(b.runtime.debug.globalAbsoluteTurnIndex);
    expect(a.runtime.gaugePercent).toBe(b.runtime.gaugePercent);
  }
});

test('Q-G6 solo early incomplete SPACE resolves one MISS, and zone entry with incomplete arrows also misses', () => {
  const f = fixture();
  expect(f.hit()).toBe('perfect');
  const turn = f.runtime.currentTurn;
  const at = zoneEntryMs(turn.targetSpaceMs, f.chart.bpm) - 1;
  const before = f.runtime.stats;
  f.at(at);
  expect(f.runtime.debug.commandVisible).toBe(true);
  expect(f.runtime.handleSpace()).toBe('miss');
  expect(f.runtime.stats).toMatchObject({ miss: before.miss + 1, score: before.score });
  f.at(turn.targetSpaceMs);
  expect(f.runtime.handleSpace()).toBeNull();
  expect(f.runtime.stats.miss).toBe(before.miss + 1);

  const boundary = fixture();
  expect(boundary.hit()).toBe('perfect');
  const t = boundary.runtime.currentTurn;
  boundary.at(zoneEntryMs(t.targetSpaceMs, boundary.chart.bpm));
  const score = boundary.runtime.stats.score;
  expect(boundary.runtime.handleSpace()).toBe('miss');
  expect(boundary.runtime.stats).toMatchObject({ miss: 1, score });
  expect(boundary.runtime.handleSpace()).toBeNull();

  const complete = fixture();
  expect(complete.hit()).toBe('perfect');
  const valid = complete.runtime.currentTurn;
  valid.arrowCommand.forEach(token => expect(complete.runtime.handleDirection(token.requiredDirection)).toBe(true));
  complete.at(zoneEntryMs(valid.targetSpaceMs, complete.chart.bpm) + 1);
  expect(complete.runtime.handleSpace()).toBe('bad');
});

for (const [bpm, start, edge] of [
  [101.0504, 10083, 'entry'],
  [101.0544, 10060, 'exit'],
] as const) {
  for (const outside of [false, true]) {
    test(`complete T3 command at ${bpm} ${edge} (${outside ? 'outside' : 'inclusive'})`, () => {
      const judgements: Array<{ judgement: string; turn: number }> = [];
      const f = fixture(277432, false, bpm, start, {
        onJudgement: (judgement, _streak, meta) => {
          judgements.push({ judgement, turn: meta.absoluteTurn });
        },
      });
      for (let turn = 0; turn < 3; turn += 1) expect(f.hit()).toBe('perfect');
      f.show();
      expect(f.runtime.currentTurn.absoluteTurn).toBe(3);
      for (const token of f.runtime.arrowCommand) {
        expect(f.runtime.handleDirection(token.requiredDirection)).toBe(true);
      }

      const target = f.runtime.currentTurn.targetSpaceMs;
      const boundary = edge === 'entry' ? zoneEntryMs(target, bpm) : zoneExitMs(target, bpm);
      // A positive overshoot of the exit is resolved once by advance() before SPACE.
      const sampledAt = boundary + (outside ? (edge === 'entry' ? -0.001 : 0.001) : 0);
      f.at(sampledAt);
      const result = f.runtime.handleSpace();
      expect(result).toBe(outside ? (edge === 'entry' ? 'miss' : null) : 'bad');
      expect(judgements.slice(3)).toEqual([{ judgement: outside ? 'miss' : 'bad', turn: 3 }]);
      expect(f.runtime.stats.bad).toBe(outside ? 0 : 1);
      expect(f.runtime.stats.miss).toBe(outside ? 1 : 0);
    });
  }
}

test('Q-G14 accepts the nearest representable time inside the early edge', () => {
  const bpm = 99.76;
  const f = fixture(277432, false, bpm, 25600);
  for (let turn = 0; turn < 3; turn += 1) expect(f.hit()).toBe('perfect');
  f.show();
  expect(f.runtime.currentTurn.absoluteTurn).toBe(3);
  f.runtime.arrowCommand.forEach(token => expect(f.runtime.handleDirection(token.requiredDirection)).toBe(true));
  const entry = zoneEntryMs(f.runtime.currentTurn.targetSpaceMs, bpm);
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, entry);
  bits.setBigUint64(0, bits.getBigUint64(0) + BigInt(1));
  f.at(bits.getFloat64(0));
  expect(f.runtime.handleSpace()).toBe('bad');
  expect(f.runtime.stats.bad).toBe(1);
});

test('Q-G14 judges the authorized audio sample without reading a later one', () => {
  const marks: string[] = [];
  const f = fixture(277432, false, 101.0544, 10060, {
    onJudgement: judgement => marks.push(judgement),
  });
  for (let turn = 0; turn < 3; turn += 1) expect(f.hit()).toBe('perfect');
  f.show();
  f.runtime.arrowCommand.forEach(token => expect(f.runtime.handleDirection(token.requiredDirection)).toBe(true));
  const accepted = zoneExitMs(f.runtime.currentTurn.targetSpaceMs, f.chart.bpm) - 0.01;
  let reads = 0;
  f.runtime.setTimeSource(() => ++reads <= 2 ? accepted : accepted + 0.1);
  expect(f.runtime.handleSpace()).toBe('bad');
  expect(marks).toEqual(['perfect', 'perfect', 'perfect', 'bad']);
});
