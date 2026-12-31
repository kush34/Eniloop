'use client';

import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import styles from './mascot.module.css';

export type MascotAction = 'idle' | 'pipe' | 'code' | 'search' | 'cheer' | 'oops';

const fur = '#4a3226';
const furDark = '#2e1f18';
const face = '#b98a68';
const muzzle = '#c99c7a';
const scar = '#e6c2a2';
const ink = '#120c09';
const jacket = '#1d1c21';
const lapel = '#26252c';
const cap = '#ff7a45';
const capDark = '#d9541f';

const shirt = '#ece6dc';
const wood = '#7a3d1d';

const labels: Record<MascotAction, string> = {
  idle: 'Eniloop monkey in a suit with arms crossed',
  pipe: 'Eniloop monkey in a suit smoking a pipe',
  code: 'Eniloop monkey writing code',
  search: 'Eniloop monkey inspecting the repository',
  cheer: 'Eniloop monkey raising a fist',
  oops: 'Eniloop monkey looking unimpressed',
};

// Sleeves start at the shoulder seam; a dark outline keeps them distinct from the jacket body.
function Sleeve({ d }: { d: string }) {
  return <>
    <path d={d} fill="none" stroke="#0b0a0d" strokeWidth={23} strokeLinecap="round" strokeLinejoin="round"/>
    <path d={d} fill="none" stroke={jacket} strokeWidth={19} strokeLinecap="round" strokeLinejoin="round"/>
  </>;
}

// A shirt cuff at the end of the sleeve, then the hand with two knuckle creases.
function Hand({ x, y, r = 10, cuff }: { x: number; y: number; r?: number; cuff?: [number, number] }) {
  return <>
    {cuff && <circle cx={cuff[0]} cy={cuff[1]} r={9} fill={shirt} stroke="#bdb5a8" strokeWidth={1.5}/>}
    <circle cx={x} cy={y} r={r} fill={face} stroke={furDark} strokeWidth={2}/>
    <path d={`M${x - r * 0.45} ${y - r * 0.2} q${r * 0.25} ${r * 0.35} ${r * 0.5} 0 M${x + r * 0.05} ${y - r * 0.2} q${r * 0.25} ${r * 0.35} ${r * 0.5} 0`} fill="none" stroke={furDark} strokeWidth={1.4} strokeLinecap="round"/>
  </>;
}

function CrossedArms() {
  return <>
    <Sleeve d="M178 184 Q184 214 146 218 L100 212"/>
    <Hand x={92} y={210} cuff={[100, 212]}/>
    <Sleeve d="M62 184 Q56 212 94 214 L140 206"/>
    <Hand x={148} y={204} cuff={[140, 206]}/>
  </>;
}

function HangingArm() {
  return <Sleeve d="M62 184 Q56 212 58 244"/>;
}

export type MascotMood = 'calm' | 'angry' | 'inhale' | 'exhale' | 'smirk';

const socket = '#93664a';

// A healed combat scratch beside the right eye: one straight vertical cut that notches the brow, skips the
// eye socket, and runs on down the cheek. Each part tapers at both ends: inflamed pink edge, pale raised ridge,
// a dark crease down the middle, a highlight on the lit side, and stitch marks with needle holes.
function Scar() {
  const x = 150.5;
  const cuts: [number, number][] = [[92.5, 103], [124, 141.5]];
  const lens = (y0: number, y1: number, w: number) => `M${x} ${y0} Q${x + w} ${(y0 + y1) / 2} ${x} ${y1} Q${x - w} ${(y0 + y1) / 2} ${x} ${y0} Z`;
  const stitches = [97.5, 128.5, 133, 137.5];
  const edge = '#a15c4c';
  return <g aria-hidden="true" strokeLinecap="round">
    <path d={`M${x} 93.6 L${x} 101.8`} stroke={face} strokeWidth={3.4}/>
    {cuts.map(([y0, y1]) => <g key={y0}>
      <path d={lens(y0 - 1.2, y1 + 1.2, 3.1)} fill={edge} opacity={0.55}/>
      <path d={lens(y0, y1, 1.9)} fill={scar}/>
      <path d={`M${x} ${y0 + 1.4} L${x} ${y1 - 1.4}`} stroke="#9a5a46" strokeWidth={0.55}/>
      <path d={`M${x - 0.9} ${y0 + 2.2} L${x - 0.9} ${y1 - 2.6}`} stroke="#fff4e8" strokeOpacity={0.7} strokeWidth={0.5}/>
    </g>)}
    {stitches.map(y => <g key={y}>
      <path d={`M${x - 3.2} ${y + 0.4} L${x + 3.2} ${y - 0.4}`} stroke={edge} strokeWidth={0.9}/>
      <circle cx={x - 3.4} cy={y + 0.4} r={0.55} fill="#6d372a"/>
      <circle cx={x + 3.4} cy={y - 0.4} r={0.55} fill="#6d372a"/>
    </g>)}
  </g>;
}

// Monkey eyes: deep-set in a darker socket, almost all iris (dark amber), little sclera, a heavy upper lid.
// The iris group carries data-pupil so the cursor can steer it; a clip keeps it inside the eye.
// A separate lid drops over the eye to blink.
function Eyes({ action, mood, id }: { action: MascotAction; mood: MascotMood; id: string }) {
  const look = action === 'pipe' ? 2 : action === 'oops' ? -2 : 0;
  // Where the resting upper lid sits (eye spans roughly y 106.5 to 116.5).
  const lidY = mood === 'inhale' ? 115.5 : mood === 'angry' ? 108 : mood === 'smirk' ? 111 : action === 'pipe' ? 110 : 109;
  return <g>
    {[99, 141].map(x => {
      const eye = `M${x - 10} 112 C${x - 7} 105 ${x + 7} 105 ${x + 10} 112 C${x + 7} 118 ${x - 7} 118 ${x - 10} 112 Z`;
      const clip = `${id}-eye-${x}`;
      return <g key={x}>
        <ellipse cx={x} cy={112} rx={15} ry={10} fill={socket}/>
        <path d={`M${x - 12} 118 Q${x} 123 ${x + 12} 118`} fill="none" stroke={furDark} strokeOpacity={0.45} strokeWidth={1.2} strokeLinecap="round"/>
        <clipPath id={clip}><path d={eye}/></clipPath>
        <path d={eye} fill="#2b1a10"/>
        <g clipPath={`url(#${clip})`}>
          <g data-pupil={x + look}>
            <circle cx={x + look} cy={112} r={mood === 'angry' ? 4.3 : 4.8} fill={`url(#${id}-iris)`}/>
            <circle cx={x + look} cy={112} r={mood === 'angry' ? 1.8 : 2.4} fill="#0a0604"/>
            <circle cx={x + look - 1.7} cy={110.2} r={1.25} fill="#fff" opacity={0.92}/>
            <circle cx={x + look + 1.6} cy={113.6} r={0.55} fill="#fff" opacity={0.5}/>
          </g>
          <path d={`M${x - 12} 100 L${x + 12} 100 L${x + 12} ${lidY} Q${x} ${lidY + 1.6} ${x - 12} ${lidY} Z`} fill={socket}/>
          <path d={`M${x - 11} ${lidY} Q${x} ${lidY + 1.6} ${x + 11} ${lidY}`} fill="none" stroke={ink} strokeWidth={1.6}/>
          <rect className={styles.lid} x={x - 12} y={104} width={24} height={15} fill={socket}/>
        </g>
        <path d={eye} fill="none" stroke={ink} strokeWidth={1.4}/>
      </g>;
    })}
  </g>;
}

function Brows({ action, mood }: { action: MascotAction; mood: MascotMood }) {
  if (mood === 'angry') return <g stroke={ink} strokeWidth={8} strokeLinecap="round">
    <path d="M83 90 L114 106"/><path d="M126 106 L157 90"/>
  </g>;
  // The left brow lifts when he is unimpressed or smug.
  const left = mood === 'smirk' || action === 'oops' || action === 'cheer' ? 'M82 90 L112 99' : 'M82 96 L112 104';
  return <g stroke={ink} strokeWidth={7} strokeLinecap="round">
    <path d={left}/><path d="M128 104 L158 96"/>
  </g>;
}

function Mouth({ action, mood }: { action: MascotAction; mood: MascotMood }) {
  if (mood === 'angry') return <path d="M103 151 Q120 139 137 151" fill="none" stroke={ink} strokeWidth={4.5} strokeLinecap="round"/>;
  if (mood === 'exhale') return <><path d="M114 146 Q120 145 126 146" fill="none" stroke={ink} strokeWidth={4} strokeLinecap="round"/><ellipse cx={109} cy={148} rx={3.6} ry={3} fill={ink}/></>;
  if (mood === 'smirk') return <><path d="M106 148 Q117 147 127 141" fill="none" stroke={ink} strokeWidth={4} strokeLinecap="round"/><path d="M130 137 q2.5 1.5 1.5 4.5" fill="none" stroke={furDark} strokeWidth={1.6} strokeLinecap="round"/></>;
  if (action === 'pipe') return <path d="M106 147 Q116 144 126 146" fill="none" stroke={ink} strokeWidth={4} strokeLinecap="round"/>;
  const d = action === 'cheer' ? 'M104 146 Q122 149 137 140'
    : action === 'oops' ? 'M104 149 Q120 142 136 149'
    : 'M104 147 Q120 143 136 146';
  return <path d={d} fill="none" stroke={ink} strokeWidth={4} strokeLinecap="round"/>;
}

// Pipe smoke: thin ribbons that leave the bowl, sway and curl away from the head. Dashes travel up each
// ribbon so it reads as puffs drifting; a turbulence filter roughens the edges so they look like smoke.
const bowl = { x: 168, y: 158 };
const ribbons = [
  { d: 'M168 156 C166 146 172 138 170 128 C168 118 164 110 168 99 C172 88 184 84 182 70 C181 60 174 52 180 40', w: 1.5, dash: '12 16', speed: 3.2 },
  { d: 'M168 156 C171 147 166 139 169 129 C173 118 180 112 179 100 C178 90 172 82 178 70 C182 62 192 60 194 48', w: 1.1, dash: '7 13', speed: 2.6 },
  { d: 'M168 156 C167 150 170 145 168 137 C166 128 172 122 172 113 C172 106 176 100 182 96', w: 2.4, dash: '16 12', speed: 3.6 },
];
function BowlSmoke({ id }: { id: string }) {
  return <g className={styles.bowlSmoke} aria-hidden="true" filter={`url(#${id}-smokefx)`}>
    <g className={styles.smokeCol}>
      {ribbons.map((r, n) => <g key={n}>
        <path d={r.d} fill="none" stroke={`url(#${id}-smoke)`} strokeWidth={r.w * 2.6} strokeOpacity={0.18} strokeLinecap="round"/>
        <path className={styles.ribbon} d={r.d} fill="none" stroke={`url(#${id}-smoke)`} strokeWidth={r.w} strokeLinecap="round" strokeDasharray={r.dash} style={{ animationDuration: `${r.speed}s`, ['--loop' as string]: `-${r.dash.split(' ').map(Number).reduce((a, b) => a + b) * 2}` }}/>
      </g>)}
    </g>
  </g>;
}

// Intro: he raises his free hand with a lit match and holds the flame over the bowl until it catches.
function LightingArm() {
  return <g className={styles.match}>
    <Sleeve d="M62 184 Q74 214 130 192"/>
    <Hand x={139} y={187} r={9.5} cuff={[130, 192]}/>
    <path d="M141 180 L158 158" stroke="#0b0806" strokeWidth={3.2} strokeLinecap="round"/>
    <path d="M141 180 L158 158" stroke="#e9c78c" strokeWidth={1.8} strokeLinecap="round"/>
    <ellipse cx={158.6} cy={157.2} rx={2.1} ry={2.6} transform="rotate(38 158.6 157.2)" fill="#8f2416" stroke="#0b0806" strokeWidth={0.8}/>
    <g className={styles.flame}>
      <path d="M159 156 C154 151 156 145 160 139 C161 144 166 147 163 153 C162 155 161 156 159 156 Z" fill="#ff8a2a"/>
      <path d="M159.4 155 C157 152 158 148 160.2 145 C161 148 163 150 161.6 153 C161 154.5 160.4 155 159.4 155 Z" fill="#ffe7a0"/>
    </g>
    <g className={styles.sparks} fill="#ffc46b">
      <circle cx={162} cy={150} r={0.9}/><circle cx={155} cy={149} r={0.7}/><circle cx={164} cy={156} r={0.7}/><circle cx={157} cy={145} r={0.6}/>
    </g>
  </g>;
}

// The cloud he blows out of the free corner of his mouth after a puff.
function Exhale({ id }: { id: string }) {
  return <g aria-hidden="true" filter={`url(#${id}-smokefx)`}>
    {[0, 1, 2, 3].map(n => <ellipse key={n} className={styles.cloud} cx={104 - n * 2} cy={148 - n} rx={5 + n} ry={3.5 + n * 0.8} fill="#e7e1d8" style={{ animationDelay: `${n * 0.18}s` }}/>)}
  </g>;
}

// A bent briar pipe hanging from the right corner of the mouth. The bowl sits off the face, over the shoulder,
// and every wooden part has a dark outline so it never melts into the fur.
function Pipe({ id, mood, grab, lighting }: { id: string; mood: MascotMood; grab: boolean; lighting: boolean }) {
  const { x, y } = bowl;
  const edge = { stroke: '#0b0806', strokeWidth: 1.6, paintOrder: 'stroke' } as const;
  return <>
    {grab ? <><Sleeve d="M62 184 Q32 140 64 86"/><Hand x={68} y={78} r={11} cuff={[64, 88]}/></> : !lighting && <HangingArm/>}
    <path d="M124 146 C134 148 142 156 149 166" fill="none" stroke="#0b0806" strokeWidth={7} strokeLinecap="round"/>
    <path d="M124 146 C134 148 142 156 149 166" fill="none" stroke="#1b1a1d" strokeWidth={4.4} strokeLinecap="round"/>
    <path d="M127 145.6 C134 147 140 152 145 158" fill="none" stroke="#5b5a63" strokeWidth={1} strokeLinecap="round"/>
    <path d="M147.5 163.5 L152 170" stroke="#0b0806" strokeWidth={8.4}/>
    <path d="M147.5 163.5 L152 170" stroke="#d8b26a" strokeWidth={5.8}/>
    <path d="M151 168 L159 177" stroke="#0b0806" strokeWidth={9.6} strokeLinecap="round"/>
    <path d="M151 168 L159 177" stroke={wood} strokeWidth={7} strokeLinecap="round"/>
    <path d={`M${x - 11} ${y + 2} Q${x - 13} ${y + 27} ${x} ${y + 29} Q${x + 13} ${y + 27} ${x + 11} ${y + 2} Z`} fill={`url(#${id}-wood)`} {...edge}/>
    <path d={`M${x - 7} ${y + 7} Q${x - 7.5} ${y + 20} ${x - 1} ${y + 24}`} fill="none" stroke="#c77a45" strokeOpacity={0.7} strokeWidth={1.6} strokeLinecap="round"/>
    <path d={`M${x + 4} ${y + 9} Q${x + 6} ${y + 16} ${x + 3} ${y + 22}`} fill="none" stroke="#3a1a0b" strokeOpacity={0.55} strokeWidth={1.2} strokeLinecap="round"/>
    <ellipse cx={x} cy={y + 2} rx={11.5} ry={3.6} fill="#c27a45" stroke="#0b0806" strokeWidth={1.4}/>
    <ellipse cx={x} cy={y + 2.3} rx={8.6} ry={2.5} fill="#1a0c05"/>
    <ellipse className={styles.heat} cx={x} cy={y + 2.3} rx={6} ry={1.7} fill="#ff6a2a"/>
    <circle className={styles.glow} cx={x} cy={y + 1} r={15} fill={`url(#${id}-glow)`}/>
    <Sleeve d="M178 184 Q194 199 184 202"/>
    <Hand x={170} y={192} r={10} cuff={[183, 201]}/>
    <BowlSmoke id={id}/>
    {mood === 'exhale' && <Exhale id={id}/>}
    {lighting && <LightingArm/>}
  </>;
}

function Props({ action, id, mood, grab, lighting }: { action: MascotAction; id: string; mood: MascotMood; grab: boolean; lighting: boolean }) {
  switch (action) {
    case 'pipe':
      return <Pipe id={id} mood={mood} grab={grab} lighting={lighting}/>;
    case 'code':
      return <>
        <Sleeve d="M62 184 Q62 204 82 202"/><Sleeve d="M178 184 Q178 204 158 202"/>
        <rect x={72} y={198} width={96} height={46} rx={6} fill="#33363e" stroke="#4a4e57" strokeWidth={2}/>
        <path transform="translate(108 214) scale(0.036)" fill={cap} d="M132 0h104l92 95-50 51-94-95-93 99 98 109L433 0h107l133 150-130 156H429l-84-84 52-55 91 91 94-108-94-98L247 306H130L0 150z"/>
        <g className={styles.typeLeft}><Hand x={92} y={198} cuff={[82, 202]}/></g>
        <g className={styles.typeRight}><Hand x={148} y={198} cuff={[158, 202]}/></g>
      </>;
    case 'search':
      return <>
        <HangingArm/>
        <g className={styles.scan}>
          <path d="M172 156 L158 132" stroke="#565b64" strokeWidth={9} strokeLinecap="round"/>
          <circle cx={141} cy={111} r={24} fill="rgba(170, 215, 255, 0.18)" stroke="#8d939d" strokeWidth={6}/>
          <path d="M127 103 Q131 95 140 93" fill="none" stroke="#fff" strokeOpacity={0.7} strokeWidth={3} strokeLinecap="round"/>
          <Sleeve d="M178 184 Q194 176 182 166"/>
          <Hand x={174} y={158} cuff={[182, 166]}/>
        </g>
      </>;
    case 'cheer':
      return <>
        <HangingArm/>
        <g className={styles.pump}>
          <Sleeve d="M178 184 Q200 164 196 140"/>
          <Hand x={195} y={127} r={13} cuff={[196, 140]}/>
        </g>
      </>;
    default:
      return <CrossedArms/>;
  }
}

const snatchDistance = 58; // viewBox units the cap can be dragged before he takes it back

/**
 * Interactive mode (used in the landing hero): pupils follow the cursor, the cap can be dragged off
 * until he snatches it back angrily, and he takes a puff from the pipe every few seconds.
 */
export function Mascot({ action = 'idle', mood: initialMood = 'calm', intro, size, className, title, interactive = false }: { action?: MascotAction; mood?: MascotMood; intro?: 'unlit' | 'lighting'; size?: number; className?: string; title?: string; interactive?: boolean }) {
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const capRef = useRef<SVGGElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const busy = useRef(false);
  const [mood, setMascotMood] = useState<MascotMood>(initialMood);
  const [grab, setGrab] = useState(false);
  // While the intro runs he can't puff or be teased; when it ends he blows out his first cloud.
  const introRef = useRef(intro);
  useEffect(() => {
    const was = introRef.current;
    introRef.current = intro;
    if (was === 'lighting' && !intro) {
      busy.current = true;
      setMascotMood('exhale');
      const done = setTimeout(() => { setMascotMood('calm'); busy.current = false; }, 2000);
      return () => clearTimeout(done);
    }
  }, [intro]);
  const shown: MascotMood = intro === 'lighting' ? 'inhale' : mood;

  const later = useCallback((ms: number, run: () => void) => { timers.current.push(setTimeout(run, ms)); }, []);
  const toSvg = useCallback((clientX: number, clientY: number) => {
    const el = svg.current, matrix = el?.getScreenCTM();
    if (!el || !matrix) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  }, []);
  const moveCap = (x: number, y: number, ease?: string) => {
    const el = capRef.current;
    if (!el) return;
    el.style.transition = ease ?? 'none';
    el.style.transform = `translate(${x}px, ${y}px) rotate(${x * 0.25}deg)`;
  };

  // Inhale (ember brightens, eyes close), then exhale a cloud from the free corner of the mouth.
  const puff = useCallback(() => {
    busy.current = true;
    setMascotMood('inhale');
    later(1300, () => setMascotMood('exhale'));
    later(3200, () => { setMascotMood('calm'); busy.current = false; });
  }, [later]);

  useEffect(() => {
    if (!interactive) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const list = timers.current;
    // Periodic puffs, skipped while he is busy being angry.
    let next: ReturnType<typeof setTimeout>;
    const schedule = () => { next = setTimeout(() => { if (!busy.current && !introRef.current && action === 'pipe') puff(); schedule(); }, 6500 + Math.random() * 4000); };
    if (!still) schedule();
    // Pupils follow the pointer, at most one update per frame. Near a [data-mascot-smirk] element he smirks.
    let frame = 0, pointer: { x: number; y: number } | null = null, near = false;
    const update = () => {
      frame = 0;
      const el = svg.current, at = pointer && toSvg(pointer.x, pointer.y);
      if (!el || !at || !pointer) return;
      const target = document.querySelector('[data-mascot-smirk]')?.getBoundingClientRect();
      const close = !!target && Math.hypot(Math.max(target.left - pointer.x, 0, pointer.x - target.right), Math.max(target.top - pointer.y, 0, pointer.y - target.bottom)) < 70;
      if (busy.current) near = false;
      else if (close !== near) { near = close; setMascotMood(close ? 'smirk' : 'calm'); }
      el.querySelectorAll<SVGGElement>('[data-pupil]').forEach(pupil => {
        const dx = at.x - Number(pupil.dataset.pupil), dy = at.y - 112, distance = Math.hypot(dx, dy) || 1, reach = Math.min(1, distance / 90);
        pupil.setAttribute('transform', `translate(${(dx / distance * 5 * reach).toFixed(2)} ${(dy / distance * 1.8 * reach).toFixed(2)})`);
      });
    };
    const onMove = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener('pointermove', onMove);
    return () => { window.removeEventListener('pointermove', onMove); cancelAnimationFrame(frame); clearTimeout(next); list.forEach(clearTimeout); };
  }, [interactive, action, puff, toSvg]);

  const onCapDown = (event: ReactPointerEvent<SVGGElement>) => {
    if (!interactive || busy.current || introRef.current) return;
    const at = toSvg(event.clientX, event.clientY);
    if (!at) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = at;
    moveCap(0, 0);
  };
  const onCapMove = (event: ReactPointerEvent<SVGGElement>) => {
    const start = drag.current, at = start && toSvg(event.clientX, event.clientY);
    if (!start || !at) return;
    const dx = at.x - start.x, dy = at.y - start.y;
    if (Math.hypot(dx, dy) < snatchDistance) { moveCap(dx, dy); return; }
    // Too far: he grabs it back, fumes, then calms down with a puff.
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    busy.current = true;
    setGrab(true);
    setMascotMood('angry');
    later(120, () => moveCap(0, 0, 'transform 0.32s cubic-bezier(.3, 1.5, .5, 1)'));
    later(520, () => setGrab(false));
    later(1900, () => (action === 'pipe' ? puff() : (setMascotMood('calm'), busy.current = false)));
  };
  const onCapUp = () => {
    if (!drag.current) return;
    drag.current = null;
    moveCap(0, 0, 'transform 0.45s cubic-bezier(.3, 1.4, .5, 1)');
  };

  return <svg ref={svg} data-mood={shown} data-intro={intro} className={[styles.mascot, styles[action], interactive && styles.interactive, className].filter(Boolean).join(' ')} width={size} height={size} viewBox="0 0 240 240" role="img" aria-label={title ?? labels[action]}>
    <defs>
      <linearGradient id={`${id}-wood`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#a5582c"/><stop offset=".55" stopColor={wood}/><stop offset="1" stopColor="#4a220f"/>
      </linearGradient>
      <radialGradient id={`${id}-iris`}>
        <stop offset="0" stopColor="#d99a3e"/><stop offset=".55" stopColor="#8a4e1c"/><stop offset="1" stopColor="#2a1608"/>
      </radialGradient>
      <linearGradient id={`${id}-smoke`} gradientUnits="userSpaceOnUse" x1="0" y1="158" x2="0" y2="40">
        <stop offset="0" stopColor="#efe9e0" stopOpacity=".9"/><stop offset=".45" stopColor="#e4ded5" stopOpacity=".55"/><stop offset="1" stopColor="#e4ded5" stopOpacity="0"/>
      </linearGradient>
      <filter id={`${id}-smokefx`} filterUnits="userSpaceOnUse" x="60" y="20" width="160" height="160">
        <feTurbulence type="fractalNoise" baseFrequency="0.05 0.11" numOctaves={2} seed={7} result="noise"/>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale={7} xChannelSelector="R" yChannelSelector="G" result="warp"/>
        <feGaussianBlur in="warp" stdDeviation={0.7}/>
      </filter>
      <radialGradient id={`${id}-glow`}>
        <stop offset="0" stopColor="#ffb45a" stopOpacity=".85"/><stop offset="1" stopColor="#ff4a1a" stopOpacity="0"/>
      </radialGradient>
    </defs>
    <g className={styles.figure}>
      {/* Suit: notched lapels, white shirt, orange tie and pocket square, two buttons. */}
      <path d="M52 244 L58 186 C62 166 86 156 104 154 L136 154 C154 156 178 166 182 186 L188 244 Z" fill={jacket} stroke="#3a3942" strokeWidth={1.5}/>
      <path d="M66 176 Q74 168 88 164 M174 176 Q166 168 152 164" fill="none" stroke="#2c2b32" strokeWidth={1.5}/>
      <path d="M104 154 L120 196 L136 154 Z" fill={shirt}/>
      <path d="M104 154 L112 170 L120 158 Z M136 154 L128 170 L120 158 Z" fill="#fff" stroke="#cfc7bb" strokeWidth={1}/>
      <path d="M115 158 L125 158 L123 166 L117 166 Z" fill={capDark}/>
      <path d="M117 166 L123 166 L127 194 L120 202 L113 194 Z" fill={cap}/>
      <path d="M104 154 L92 165 L97 172 L91 177 L112 204 L118 193 Z" fill={lapel} stroke="#3d3c45" strokeWidth={1}/>
      <path d="M136 154 L148 165 L143 172 L149 177 L128 204 L122 193 Z" fill={lapel} stroke="#3d3c45" strokeWidth={1}/>
      <path d="M142 196 L162 193" stroke="#34333b" strokeWidth={2} strokeLinecap="round"/>
      <path d="M147 195 L150 187 L154 190 L157 186 L159 194 Z" fill={cap}/>
      {[214, 228].map(y => <circle key={y} cx={120} cy={y} r={2.6} fill="#0e0d10" stroke="#3a3942" strokeWidth={1}/>)}
      <g className={styles.head}>
        {[58, 182].map(x => <g key={x}><circle cx={x} cy={110} r={17} fill={fur}/><circle cx={x} cy={110} r={8} fill={face}/></g>)}
        <path d="M62 100 C62 60 88 44 120 44 C152 44 178 60 178 100 C178 132 166 156 146 166 L94 166 C74 156 62 132 62 100 Z" fill={fur}/>
        <path d="M80 104 C80 90 96 86 120 92 C144 86 160 90 160 104 C164 128 150 158 120 160 C90 158 76 128 80 104 Z" fill={face}/>
        <ellipse cx={120} cy={138} rx={28} ry={19} fill={muzzle}/>
        <Eyes action={action} mood={shown} id={id}/>
        <Brows action={action} mood={shown}/>
        <ellipse cx={114} cy={129} rx={2.6} ry={2} fill={furDark}/><ellipse cx={126} cy={129} rx={2.6} ry={2} fill={furDark}/>
        <Mouth action={action} mood={shown}/>
        {mood === 'angry' && <g aria-hidden="true">
          <ellipse cx={90} cy={134} rx={9} ry={5} fill="#ff4a3a" opacity={0.35}/><ellipse cx={150} cy={134} rx={9} ry={5} fill="#ff4a3a" opacity={0.35}/>
          <path className={styles.vein} d="M70 120 q5 -1 6 -6 M84 120 q-5 -1 -6 -6 M70 128 q5 1 6 6 M84 128 q-5 1 -6 6" fill="none" stroke="#ff3b30" strokeWidth={2.5} strokeLinecap="round"/>
        </g>}
        <g ref={capRef} className={styles.cap} onPointerDown={onCapDown} onPointerMove={onCapMove} onPointerUp={onCapUp} onPointerCancel={onCapUp}>
          {/* Cap pulled low; the strip under the brim shades the brow. */}
          <path d="M68 96 Q120 84 172 96 L170 103 Q120 92 70 103 Z" fill="rgba(0, 0, 0, 0.35)"/>
        <Scar/>
          <path d="M64 86 C62 48 88 34 120 34 C152 34 178 48 176 86 Q120 74 64 86 Z" fill={cap}/>
          <path d="M62 84 Q120 70 178 84 Q186 96 172 96 Q120 84 68 96 Q54 96 62 84 Z" fill={capDark}/>
          <circle cx={120} cy={35} r={4.5} fill={capDark}/>
          <path transform="translate(98 50) scale(0.065)" fill="#fff" d="M132 0h104l92 95-50 51-94-95-93 99 98 109L433 0h107l133 150-130 156H429l-84-84 52-55 91 91 94-108-94-98L247 306H130L0 150z"/>
        </g>
      </g>
      <Props action={action} id={id} mood={shown} grab={grab} lighting={intro === 'lighting'}/>
    </g>
  </svg>;
}
