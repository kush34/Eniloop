'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, Download, LoaderCircle, Lock, Menu, Play, RotateCcw, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Mascot } from '../components/mascot/mascot';
import styles from './landing.module.css';

type LinkItem = { label: string; href: string; external?: boolean };
type Step = 0 | 1 | 2 | 3;
type ReplayState = 'idle' | 'running' | 'passed';

const steps = [
  { title: 'Link the feedback', blurb: 'Review comment linked to the run and commit.' },
  { title: 'Propose the change', blurb: 'One rule change. A test only for bug feedback.' },
  { title: 'Replay both commits', blurb: 'Fail before the fix, pass after it.' },
  { title: 'Approve the rule', blurb: 'A person approves one version.' },
] as const;

const testCode = `it('keeps the active filter after opening a ticket', async () => {
  await renderTicketList({ filter: 'needs-attention' });
  await openTicket('#482');
  await returnToList();
  expect(activeFilter()).toBe('needs-attention');
});`;

export function MobileMenu({ links }: { links: LinkItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer); };
  }, [open]);

  return <div className={styles.mobileMenu} ref={root}>
    <button type="button" className={styles.menuButton} aria-expanded={open} aria-controls="mobile-nav" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(value => !value)}>
      {open ? <X size={20} aria-hidden="true"/> : <Menu size={20} aria-hidden="true"/>}
    </button>
    {open && <nav id="mobile-nav" className={styles.mobileDropdown} aria-label="Mobile navigation">
      {links.map(link => <a key={link.href} href={link.href} {...(link.external ? { target: '_blank', rel: 'noreferrer' } : {})} onClick={() => setOpen(false)}>{link.label}</a>)}
    </nav>}
  </div>;
}

// Android user agents also say "Linux" and iOS ones say "Mac", so rule phones out first.
function desktopOs() {
  const agent = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod/.test(agent)) return '';
  if (/Windows/.test(agent)) return 'Windows';
  if (/Mac OS X/.test(agent)) return 'macOS';
  return /Linux/.test(agent) ? 'Linux' : '';
}

const noSubscription = () => () => {};

const osIcons: Record<string, string> = {
  // Penguin: the belly and eyes are cut out of the body by the even-odd fill.
  Linux: 'M12 1.500C9.100 1.500 7.600 3.700 7.600 6.400v2.700c0 1.200-.6 2.200-1.500 3.400C4.900 14.100 4 15.800 4 17.600c0 .9.8 1.1 1.500.7.3 1 .8 1.900 1.500 2.500L4.600 22c-.5.3-.3 1 .3 1h5.200c.6 0 .9-.4 1-.9h1.800c.1.5.4.9 1 .9h5.2c.6 0 .8-.7.3-1L17 20.8c.7-.6 1.2-1.5 1.5-2.5.7.4 1.500.2 1.500-.7 0-1.800-.9-3.500-2.100-5.100-.9-1.200-1.500-2.200-1.500-3.400V6.400C16.400 3.700 14.9 1.5 12 1.5ZM9.900 5.200a1 1.3 0 1 0 .01 0ZM14.1 5.2a1 1.3 0 1 0 .01 0ZM12 8.200 9.800 9.500 12 10.900l2.200-1.400ZM12 12.200c-2.2 0-3.800 2.900-3.800 5.400 0 2.100 1.700 3.200 3.800 3.200s3.800-1.100 3.800-3.200c0-2.500-1.600-5.4-3.8-5.4Z',
  macOS: 'M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11Z',
  Windows: 'M3 5.5 10.5 4.4v7.1H3ZM11.5 4.25 21 3v8.5h-9.5ZM3 12.5h7.5v7.1L3 18.5ZM11.5 12.5H21V21l-9.5-1.3Z',
};

export function DownloadButton({ href }: { href: string }) {
  const os = useSyncExternalStore(noSubscription, desktopOs, () => '');
  return <a className={styles.downloadPrimary} href={href}>
    {os ? <svg width={19} height={19} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true"><path d={osIcons[os]}/></svg> : <Download size={18} aria-hidden="true"/>}
    <span>{os ? `Download for ${os}` : 'Download app'}</span>
    <ArrowRight className={styles.downloadArrow} size={17} aria-hidden="true"/>
  </a>;
}

type IntroPhase = 'idle' | 'enter' | 'light' | 'slide' | 'done';
/**
 * The hero opening, like a broadcast player intro: the mascot steps forward into a spotlight at centre,
 * lights his pipe, slides across to the right, and only then does the copy animate in. It plays once per
 * load at the top of the page, but not on small screens, with reduced motion, or when landing mid-page.
 */
export function HeroStage({ copy }: { copy: ReactNode }) {
  const [phase, setPhase] = useState<IntroPhase>('idle');
  useEffect(() => {
    // A reload always starts at the top with the intro, even if the browser would restore the old scroll
    // position or jump to a #section left in the URL by an earlier click (e.g. "Download" goes to #cli).
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === 'reload') {
      history.scrollRestoration = 'manual';
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      window.scrollTo(0, 0);
      // The browser may still restore the old position when the page finishes loading.
      if (document.readyState !== 'complete') window.addEventListener('load', () => window.scrollTo(0, 0), { once: true });
    }
    // Skip it when it can't be seen properly: small screens, reduced motion, or landing mid-page via a link.
    const skip = matchMedia('(prefers-reduced-motion: reduce), (max-width: 960px)').matches || window.scrollY > 40;
    const steps: [IntroPhase, number][] = skip ? [['done', 0]] : [['enter', 0], ['light', 1150], ['slide', 2850], ['done', 3900]];
    const timers = steps.map(([next, at]) => setTimeout(() => setPhase(next), at));
    return () => timers.forEach(clearTimeout);
  }, []);
  const intro = phase === 'idle' || phase === 'enter' ? 'unlit' : phase === 'light' ? 'lighting' : undefined;
  return <section className={styles.hero} data-intro={phase} aria-labelledby="hero-title">
    <span className={styles.heroSpot} aria-hidden="true"/>
    <div className={styles.container}>
      <div className={styles.heroGridWrap}>
        {copy}
        <div className={styles.mascot}>
          <Mascot action="pipe" interactive intro={intro} className={styles.mascotArt}/>
        </div>
      </div>
    </div>
  </section>;
}

// A one-line install command under the hero buttons; the whole chip copies on click.
export function InstallChip({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    try { await navigator.clipboard.writeText(command); setCopied(true); } catch { return; }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  }
  return <button type="button" className={styles.installChip} data-copied={copied || undefined} onClick={() => void copy()} aria-label={`Copy ${command}`}>
    <span className={styles.installPrompt} aria-hidden="true">$</span>
    <code>{command}</code>
    <span className={styles.installIcon} aria-live="polite">{copied ? <><Check size={14} aria-hidden="true"/>Copied</> : <Copy size={14} aria-hidden="true"/>}</span>
  </button>;
}

export function CopyCommand({ command, label }: { command: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'error'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setState('copied');
    } catch {
      setState('error');
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 1800);
  }

  return <div className={styles.commandRow}>
    <span className={styles.commandLabel}>{label}</span>
    <code><span aria-hidden="true">$ </span>{command}</code>
    <button type="button" className={styles.copyButton} onClick={() => void copy()} aria-label={`Copy ${command}`}>
      {state === 'copied' ? <Check size={15} aria-hidden="true"/> : <Copy size={15} aria-hidden="true"/>}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'error' ? 'Copy failed' : 'Copy'}</span>
    </button>
  </div>;
}

function ReplayVerdict({ state }: { state: ReplayState }) {
  if (state === 'running') return <span className={styles.verdictWaiting}><LoaderCircle className={styles.spin} size={14} aria-hidden="true"/> Running test…</span>;
  return <span className={styles.verdictWaiting}>Not run</span>;
}

export function LandingReplay() {
  const [step, setStep] = useState<Step>(2);
  const [replay, setReplay] = useState<ReplayState>('idle');
  const [approved, setApproved] = useState(false);

  useEffect(() => {
    if (replay !== 'running') return;
    const timer = window.setTimeout(() => setReplay('passed'), 1250);
    return () => window.clearTimeout(timer);
  }, [replay]);

  function approve() {
    if (replay !== 'passed' || approved) return;
    setApproved(true);
    setStep(3);
  }

  function reset() {
    setReplay('idle');
    setApproved(false);
    setStep(2);
  }

  const replayPassed = replay === 'passed';
  const status = step === 0 ? { label: 'From PR #517', tone: 'neutral' }
    : step === 1 ? { label: 'Version 2', tone: 'accent' }
    : step === 2 ? { label: approved ? 'Approved' : replay === 'running' ? 'Running replay' : replayPassed ? 'Ready for approval' : 'Approval locked', tone: approved || replayPassed ? 'success' : replay === 'running' ? 'accent' : 'warning' }
    : { label: approved ? 'Active · v1' : replayPassed ? 'Ready for approval' : 'Locked', tone: approved || replayPassed ? 'success' : 'warning' };

  return <div className={styles.loopDemo}>
    <ol className={styles.stepList} aria-label="Feedback loop steps">
      {steps.map((item, index) => {
        const active = step === index;
        return <li key={item.title}>
          <button type="button" className={styles.stepButton} data-active={active || undefined} aria-current={active ? 'step' : undefined} onClick={() => setStep(index as Step)}>
            <span className={styles.stepNumber}>0{index + 1}</span>
            <span className={styles.stepText}><strong>{item.title}</strong><small>{item.blurb}</small></span>
            <span className={styles.stepMark} aria-hidden="true">
              {index === 2 && replayPassed && <Check size={15}/>}
              {index === 3 && approved && <Check size={15}/>}
              {index === 3 && !approved && <Lock size={13}/>}
            </span>
          </button>
        </li>;
      })}
    </ol>

    <div className={styles.loopPanel} aria-live="polite">
      <div className={styles.panelBar}>
        <span className={styles.panelKicker}>{step === 0 ? '01 · Linked feedback' : step === 1 ? '02 · Proposed improvement' : step === 2 ? '03 · Replay evidence' : '04 · Maintainer decision'}</span>
        <span className={styles.panelPill} data-tone={status.tone}>{status.label}</span>
      </div>

      {step === 0 && <>
        <div className={styles.feedbackCard}>
          <span className={styles.avatar} aria-hidden="true">MK</span>
          <div className={styles.feedbackBody}>
            <div className={styles.feedbackWho}><strong>@maya</strong><span>reviewed commit <code>7ac14e8</code></span></div>
            <blockquote>“Filters reset when I open a ticket and come back. The behavior is right, but we keep shipping this bug — add a regression test.”</blockquote>
            <div className={styles.feedbackSource}>
              <span>github.com/northstar/api/pull/517#discussion_r…</span>
              <span>Run #482</span>
              <span>Affected commit <code>7ac14e8</code></span>
            </div>
          </div>
        </div>
        <div className={styles.panelNote}>
          <strong>This isn&apos;t a dead-end comment.</strong>
          <p>Eniloop links it to the run that produced the diff, then keeps the source and commit beside the proposed fix.</p>
        </div>
        <div className={styles.panelActions}>
          <span className={styles.panelHint}>Step 1 of 4</span>
          <button type="button" className={styles.primaryButton} onClick={() => setStep(1)}>See the proposal <ArrowRight size={15} aria-hidden="true"/></button>
        </div>
      </>}

      {step === 1 && <>
        <div className={styles.proposalCard}>
          <div className={styles.proposalTag}><span>Rule change</span><small>Always included</small></div>
          <h3>Add regression coverage for navigation state changes.</h3>
          <p>When a change touches list filters or route state, add a test that covers leaving and returning to the list.</p>
        </div>
        <div className={styles.testCard}>
          <div className={styles.testHead}>
            <div><span className={styles.testBadge}>Regression test</span><small>Only when feedback reports a bug</small></div>
            <code>tests/navigation/filter-persistence.test.ts</code>
          </div>
          <pre><code>{testCode}</code></pre>
        </div>
        <div className={styles.panelActions}>
          <button type="button" className={styles.textButton} onClick={() => setStep(0)}><ArrowLeft size={14} aria-hidden="true"/> Back</button>
          <button type="button" className={styles.primaryButton} onClick={() => setStep(2)}>Run it on both commits <ArrowRight size={15} aria-hidden="true"/></button>
        </div>
      </>}

      {step === 2 && <>
        <p className={styles.panelLede}>The same test must fail on the buggy commit and pass on the fix.</p>
        <div className={styles.replayGrid}>
          <article className={styles.replayCard} data-state={replay === 'running' ? 'running' : replayPassed ? 'fail' : 'idle'}>
            <div className={styles.replayCardHead}><span className={styles.commitChip}>7ac14e8</span><span>Buggy commit</span></div>
            {replayPassed ? <span className={styles.verdictPass}><Check size={14} strokeWidth={2.6} aria-hidden="true"/> Expected failure reproduced</span>
              : <ReplayVerdict state={replay}/>}
            {replayPassed ? <pre className={styles.replayOutput}>
              <span className={styles.outFail}>FAIL</span> tests/navigation/filter-persistence.test.ts{'\n'}
              <span className={styles.outFail}>×</span> keeps the active filter after opening a ticket{'\n'}
              {'  '}Expected: &quot;needs-attention&quot;{'\n'}
              {'  '}Received: &quot;all&quot;{'\n\n'}
              Tests: 1 failed, 1 total
            </pre> : <div className={styles.replayExpect}>
              <span>Expected on the buggy commit</span>
              <p>The new test fails on the intended assertion — not because of setup.</p>
              <div className={styles.skeletonLines} aria-hidden="true"><i/><i/><i/><i/></div>
            </div>}
          </article>
          <article className={styles.replayCard} data-state={replay === 'running' ? 'running' : replayPassed ? 'pass' : 'idle'}>
            <div className={styles.replayCardHead}><span className={styles.commitChip}>d81a9c2</span><span>Fixed commit</span></div>
            {replayPassed ? <span className={styles.verdictPass}><Check size={14} strokeWidth={2.6} aria-hidden="true"/> Fix verified</span>
              : <ReplayVerdict state={replay}/>}
            {replayPassed ? <pre className={styles.replayOutput}>
              <span className={styles.outPass}>PASS</span> tests/navigation/filter-persistence.test.ts{'\n'}
              <span className={styles.outPass}>✓</span> keeps the active filter after opening a ticket{'\n\n'}
              Tests: 1 passed, 1 total{'\n'}
              Time: 0.84s
            </pre> : <div className={styles.replayExpect}>
              <span>Expected on the fix</span>
              <p>The exact same test passes against the fixed commit.</p>
              <div className={styles.skeletonLines} aria-hidden="true"><i/><i/><i/><i/></div>
            </div>}
          </article>
        </div>
        <div className={styles.approvalBar}>
          <div className={styles.approvalInfo}>
            <span className={styles.approvalIcon} data-done={replayPassed || undefined} aria-hidden="true">{replayPassed ? <Check size={16}/> : <Lock size={15}/>}</span>
            <span>
              <strong>{approved ? 'Rule approved for future runs.' : replayPassed ? 'Replay passed. A maintainer can approve v2.' : replay === 'running' ? 'Running the test on both commits…' : 'Waiting for replay evidence.'}</strong>
              <small>{approved ? 'Rule v1 · northstar/api · applied to new runs' : 'Setup failures and stale replays never unlock approval.'}</small>
            </span>
          </div>
          <div className={styles.approvalActions}>
            {approved ? <button type="button" className={styles.primaryButton} onClick={reset}><RotateCcw size={14} aria-hidden="true"/> Run demo again</button> : <>
              {!replayPassed && <button type="button" className={styles.primaryButton} onClick={() => setReplay('running')} disabled={replay === 'running'}>
                {replay === 'running' ? <LoaderCircle className={styles.spin} size={15} aria-hidden="true"/> : <Play size={15} aria-hidden="true"/>}
                {replay === 'running' ? 'Running replay…' : 'Run replay'}
              </button>}
              <button type="button" className={styles.approveButton} onClick={approve} disabled={!replayPassed}>
                {replayPassed ? 'Approve for future runs' : 'Approve locked'} {!replayPassed && <Lock size={13} aria-hidden="true"/>}
              </button>
            </>}
          </div>
        </div>
        <div className={styles.panelFoot}>
          <button type="button" className={styles.textButton} onClick={() => setStep(1)}><ArrowLeft size={14} aria-hidden="true"/> Back to proposal</button>
          <span>Interactive demo · no repository is changed.</span>
        </div>
      </>}

      {step === 3 && (approved ? <>
        <div className={styles.approvedBanner}>
          <span className={styles.approvedIcon} aria-hidden="true"><Check size={18} strokeWidth={2.6}/></span>
          <div><h3>Applied to future runs.</h3><p>Proposal v2 became rule v1. Enabled for <code>northstar/api</code>.</p></div>
        </div>
        <div className={styles.ruleCard}>
          <div className={styles.ruleCardTop}><span>Approved rule · v1</span><span className={styles.toggleOn} aria-label="Enabled"><i/></span></div>
          <h4>Add regression coverage for navigation state changes.</h4>
          <p>When a change touches list filters or route state, add a test that covers leaving and returning to the list.</p>
          <dl className={styles.ruleMeta}>
            <div><dt>Approved by</dt><dd>@maya · maintainer</dd></div>
            <div><dt>Source run</dt><dd>#482</dd></div>
            <div><dt>Replay</dt><dd>reproduced · 7ac14e8 → d81a9c2</dd></div>
            <div><dt>Scope</dt><dd>northstar/api</dd></div>
          </dl>
        </div>
        <div className={styles.panelActions}>
          <button type="button" className={styles.textButton} onClick={reset}><RotateCcw size={14} aria-hidden="true"/> Run the demo again</button>
          <button type="button" className={styles.secondaryButton} onClick={() => setStep(2)}>View replay evidence <ArrowRight size={14} aria-hidden="true"/></button>
        </div>
      </> : <>
        <div className={styles.lockedState}>
          <span className={styles.lockBadge} aria-hidden="true"><Lock size={20}/></span>
          <h3>{replayPassed ? 'Evidence confirmed.' : 'Approval waits for evidence.'}</h3>
          <p>{replayPassed ? 'The replay passed. Approve proposal v2 to add this rule to future runs.' : 'Run the replay on both commits before approving this rule.'}</p>
          <button type="button" className={styles.primaryButton} onClick={replayPassed ? approve : () => setStep(2)}>{replayPassed ? 'Approve for future runs' : 'Go to the replay'} <ArrowRight size={15} aria-hidden="true"/></button>
        </div>
        <div className={styles.panelActions}>
          <button type="button" className={styles.textButton} onClick={() => setStep(2)}><ArrowLeft size={14} aria-hidden="true"/> Back to replay</button>
        </div>
      </>)}
    </div>
  </div>;
}
