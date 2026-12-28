import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleDot,
  Code2,
  FileDiff,
  GitBranch,
  GitPullRequest,
  Layers,
  ListChecks,
  Lock,
  MessageSquare,
  MonitorSmartphone,
  Play,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Terminal,
  Workflow,
  Zap,
} from 'lucide-react';
import { CopyCommand, LandingReplay, MobileMenu } from './landing-client';
import styles from './landing.module.css';

const githubUrl = 'https://github.com/kush34/Eniloop';
const setupUrl = `${githubUrl}/blob/master/docs/SETUP.md`;
const navLinks = [
  { label: 'Product', href: '#product' },
  { label: 'Feedback loop', href: '#feedback-loop' },
  { label: 'Loops', href: '#loops' },
  { label: 'CLI', href: '#cli' },
  { label: 'GitHub', href: githubUrl, external: true },
];
const mobileLinks = navLinks;

function GitHubMark({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.4-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.4 1.1 2.9.8.1-.7.4-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7 3.6 3.6 0 0 1 .1-2.7s.8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.3 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z"/></svg>;
}

function LoopMark() {
  return <svg viewBox="0 0 673 306" aria-hidden="true"><path fill="currentColor" d="M132 0h104l92 95-50 51-94-95-93 99 98 109L433 0h107l133 150-130 156H429l-84-84 52-55 91 91 94-108-94-98L247 306H130L0 150z"/></svg>;
}

function Brand({ href = '#top' }: { href?: string }) {
  const content = <><span className={styles.brandMark}><LoopMark/></span><span className={styles.brandWord}>Eniloop</span></>;
  return href ? <a className={styles.brand} href={href} aria-label="Eniloop home">{content}</a> : <span className={styles.brand}>{content}</span>;
}

function WindowBar({ title, tag }: { title: React.ReactNode; tag: string }) {
  return <div className={styles.windowBar}>
    <div className={styles.windowDots} aria-hidden="true"><i/><i/><i/></div>
    <span className={styles.windowTitle}>{title}</span>
    <span className={styles.sampleTag}>{tag}</span>
  </div>;
}

export function LandingPage() {
  return <div className={styles.landing} id="top">
    <a className={styles.skipLink} href="#main">Skip to content</a>

    <header className={styles.nav}>
      <div className={`${styles.container} ${styles.navInner}`}>
        <Brand/>
        <nav className={styles.desktopNav} aria-label="Primary navigation">
          {navLinks.slice(0, 4).map(link => <a key={link.href} href={link.href}>{link.label}</a>)}
        </nav>
        <div className={styles.navActions}>
          <a className={styles.navSource} href={githubUrl} target="_blank" rel="noreferrer" aria-label="Eniloop on GitHub"><GitHubMark size={17}/><span>GitHub</span></a>
          <a className={styles.navCta} href="/api/auth/login">Connect a repository <ArrowRight size={15} aria-hidden="true"/></a>
          <MobileMenu links={mobileLinks}/>
        </div>
      </div>
    </header>

    <main id="main" className={styles.main}>
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={styles.heroBackdrop} aria-hidden="true"><i className={styles.heroGlowA}/><i className={styles.heroGlowB}/><i className={styles.heroGrid}/></div>
        <div className={styles.container}>
          <div className={styles.heroGridWrap}>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}><span aria-hidden="true"/>The feedback loop for coding agents</p>
              <h1 id="hero-title" className={styles.heroTitle}>Fix it once.<span>Make it a rule<span className={styles.titleDot}>.</span></span></h1>
              <p className={styles.heroLede}>Eniloop turns GitHub issues into draft pull requests — then turns your review feedback into versioned rules your coding agent follows on future runs.</p>
              <div className={styles.heroActions}>
                <a className={styles.primaryButton} href="/api/auth/login">Connect a repository <ArrowRight size={16} aria-hidden="true"/></a>
                <a className={styles.ghostButton} href="#feedback-loop"><Play size={14} fill="currentColor" aria-hidden="true"/> See the replay</a>
                <a className={styles.textLink} href={githubUrl} target="_blank" rel="noreferrer"><GitHubMark size={15}/> Source on GitHub</a>
              </div>
            </div>

            <div className={styles.heroVisual} aria-label="Illustrative Eniloop run showing a GitHub issue, an applied rule, checks, and a draft pull request">
              <div className={styles.heroWindow}>
                <WindowBar title={<>northstar/api <span>/</span> Run #482</>} tag="Illustrative run"/>
                <div className={styles.heroIssue}>
                  <div className={styles.heroIssueMeta}>
                    <span className={styles.issueChip}><CircleDot size={12} aria-hidden="true"/> Issue #482</span>
                    <span className={styles.branchChip}><GitBranch size={12} aria-hidden="true"/> eniloop/482-cursor-pagination</span>
                  </div>
                  <p className={styles.heroIssueTitle}>Add cursor pagination to <code>/v1/events</code></p>
                </div>
                <div className={styles.ruleApplied}>
                  <span className={styles.ruleAppliedIcon} aria-hidden="true"><Sparkles size={15}/></span>
                  <div><strong>Rule v1 applied before the first edit</strong><p>Add regression coverage when a change touches list filters or route state.</p></div>
                </div>
                <ol className={styles.heroSteps}>
                  <li>
                    <span className={styles.stepIcon} aria-hidden="true"><ScanSearch size={15}/></span>
                    <div><strong>Inspected the repository</strong><p>Ranked 5 relevant files around events and pagination.</p></div>
                    <span className={styles.stepDone} aria-label="Done"><Check size={13} aria-hidden="true"/></span>
                  </li>
                  <li>
                    <span className={styles.stepIcon} aria-hidden="true"><ListChecks size={15}/></span>
                    <div><strong>Plan ready</strong><p>Add cursor helpers, wire the route, cover tie-breaking.</p></div>
                    <span className={styles.stepDone} aria-label="Done"><Check size={13} aria-hidden="true"/></span>
                  </li>
                  <li>
                    <span className={styles.stepIcon} aria-hidden="true"><Code2 size={15}/></span>
                    <div><strong>Agent changed 3 files</strong><p><code>events.ts</code> <code>pagination.ts</code> <code>events.test.ts</code></p></div>
                    <span className={styles.diffStat}><b>+84</b><i>−12</i></span>
                  </li>
                  <li>
                    <span className={styles.stepIcon} aria-hidden="true"><ShieldCheck size={15}/></span>
                    <div><strong>Checks passed</strong><p>npm test · tsc --noEmit</p></div>
                    <span className={styles.stepDone} aria-label="Done"><Check size={13} aria-hidden="true"/></span>
                  </li>
                </ol>
                <div className={styles.heroPr}>
                  <span className={styles.prIcon} aria-hidden="true"><GitPullRequest size={16}/></span>
                  <div><strong>Draft pull request #517</strong><small>Diff and checks ready for review in GitHub</small></div>
                  <span className={styles.prOpen}>Open <ArrowUpRight size={13} aria-hidden="true"/></span>
                </div>
              </div>

              <div className={styles.floatReplay}>
                <div className={styles.floatHead}><span><ShieldCheck size={12} aria-hidden="true"/> Replay gate</span><em>Unlocked</em></div>
                <div className={styles.floatRow}><code>7ac14e8</code><span>buggy</span><strong>fails as expected</strong></div>
                <div className={styles.floatRow}><code>d81a9c2</code><span>fixed</span><strong className={styles.floatPass}>passes</strong></div>
              </div>
              <div className={styles.floatIssue}>
                <span className={styles.floatIssueAvatar} aria-hidden="true">MK</span>
                <div><strong>@maya left feedback</strong><small>Linked to commit 7ac14e8</small></div>
                <span className={styles.floatIssueDot} aria-hidden="true"/>
              </div>
            </div>
          </div>

          <div className={styles.stackStrip}>
            <span className={styles.stackLabel}>Works across your stack</span>
            <ul className={styles.stackList}>
              <li><span className={`${styles.stackIcon} ${styles.maskGithub}`} aria-hidden="true"/>GitHub</li>
              <li><span className={`${styles.stackIcon} ${styles.maskPosthog}`} aria-hidden="true"/>PostHog</li>
              <li><span className={`${styles.stackIcon} ${styles.stackIconColor}`} aria-hidden="true"><img src="/connectors/whatsapp.svg" alt="" width={17} height={17}/></span>WhatsApp</li>
              <li><span className={`${styles.stackIcon} ${styles.stackIconColor}`} aria-hidden="true"><img src="/brand/superlinked.svg" alt="" width={17} height={17}/></span>Superlinked SIE</li>
              <li><span className={styles.stackIcon} aria-hidden="true"><Terminal size={15}/></span>CLI &amp; self-hosting</li>
            </ul>
          </div>
        </div>
      </section>

      <section className={styles.productSection} id="product" aria-labelledby="product-title">
        <div className={styles.container}>
          <div className={styles.sectionHead}>
            <p className={styles.kicker}>01 · The run</p>
            <h2 id="product-title" className={styles.sectionTitle}>From issue to pull request.<br/><span className={styles.dim}>Nothing hidden.</span></h2>
            <p className={styles.sectionLede}>Pick a GitHub issue or describe a task. Eniloop plans it, edits the repo in an E2B sandbox, and opens a draft pull request.</p>
          </div>

          <div className={styles.runWindow} role="img" aria-label="Illustrative Eniloop run view for issue 482 with a six-step timeline, a code diff, checks, and draft pull request 517">
            <WindowBar title={<>northstar/api <span>/</span> Runs <span>/</span> #482</>} tag="Illustrative product view"/>
            <div className={styles.runLayout}>
              <div className={styles.runMain}>
                <div className={styles.runHead}>
                  <div>
                    <div className={styles.runHeadMeta}><span className={styles.runStatus}><i aria-hidden="true"/> Draft PR open</span><span>Started from issue #482</span></div>
                    <p className={styles.runTitle}>Add cursor pagination to <code>/v1/events</code></p>
                  </div>
                  <div className={styles.modeGroup} aria-label="Agent mode: Agent selected">
                    <span data-active="true">Agent</span><span>Plan</span><span>Supervised</span>
                  </div>
                </div>

                <ol className={styles.timeline}>
                  <li className={styles.timelineItem}>
                    <span className={styles.timelineMarker} aria-hidden="true"><MessageSquare size={14}/></span>
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineHead}><strong>Request</strong><span>GitHub issue #482</span></div>
                      <p>“Add cursor pagination to <code>/v1/events</code> and cover tie-breaking in tests.”</p>
                    </div>
                  </li>
                  <li className={styles.timelineItem}>
                    <span className={styles.timelineMarker} aria-hidden="true"><ScanSearch size={14}/></span>
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineHead}><strong>Inspected repository</strong><span>5 files read</span></div>
                      <div className={styles.fileChips}><code>src/api/events.ts</code><code>src/api/pagination.ts</code><code>tests/events.test.ts</code></div>
                    </div>
                  </li>
                  <li className={styles.timelineItem}>
                    <span className={styles.timelineMarker} aria-hidden="true"><ListChecks size={14}/></span>
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineHead}><strong>Plan</strong><span>3 steps</span></div>
                      <ul className={styles.planList}>
                        <li>Add opaque cursor encode and decode helpers.</li>
                        <li>Apply cursor and limit in the events route.</li>
                        <li>Add pagination and tie-breaking tests.</li>
                      </ul>
                    </div>
                  </li>
                  <li className={styles.timelineItem}>
                    <span className={styles.timelineMarker} aria-hidden="true"><Code2 size={14}/></span>
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineHead}><strong>Agent step</strong><span>Edited 3 files · ran checks</span></div>
                      <p>Added cursor helpers, updated the route, and covered ordering by <code>(created_at, id)</code>.</p>
                    </div>
                  </li>
                  <li className={styles.timelineItem}>
                    <span className={styles.timelineMarker} aria-hidden="true"><ShieldCheck size={14}/></span>
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineHead}><strong>Verification</strong><span className={styles.inlinePass}><Check size={12} aria-hidden="true"/> Passed</span></div>
                      <p><code>npm test</code> and <code>tsc --noEmit</code> completed in the sandbox.</p>
                    </div>
                  </li>
                  <li className={styles.timelineItem}>
                    <span className={`${styles.timelineMarker} ${styles.timelineMarkerAccent}`} aria-hidden="true"><GitPullRequest size={14}/></span>
                    <div className={styles.timelineBody}>
                      <div className={styles.timelineHead}><strong>Draft pull request</strong><span>#517 · eniloop/482-cursor-pagination</span></div>
                      <p>Ready for review in GitHub.</p>
                    </div>
                  </li>
                </ol>
              </div>

              <div className={styles.runSide}>
                <div className={styles.diffCard}>
                  <div className={styles.sideCardHead}><span><FileDiff size={14} aria-hidden="true"/> Changes</span><small>3 files <b>+84</b> <i>−12</i></small></div>
                  <div className={styles.diffFile}>
                    <div className={styles.diffFileHead}><code>src/api/events.ts</code><span><b>+18</b> <i>−4</i></span></div>
                    <pre><code><span className={styles.diffCtx}><i> </i>export async function listEvents(req: Request) {'{'}</span>
<span className={styles.diffDel}><i>−</i>  const rows = await query({'{'} limit: 50 {'}'});</span>
<span className={styles.diffAdd}><i>+</i>  const {'{'} cursor, limit {'}'} = parseCursor(req.url);</span>
<span className={styles.diffAdd}><i>+</i>  const rows = await query({'{'} limit, after: cursor {'}'});</span>
<span className={styles.diffCtx}><i> </i>  return Response.json({'{'} rows, next {'}'});</span>
<span className={styles.diffCtx}><i> </i>{'}'}</span></code></pre>
                  </div>
                  <div className={styles.diffMore}><span><code>src/api/pagination.ts</code><b>+42</b></span><span><code>tests/events.test.ts</code><b>+24</b></span></div>
                </div>

                <div className={styles.checksCard}>
                  <div className={styles.sideCardHead}><span><ShieldCheck size={14} aria-hidden="true"/> Checks</span><small>2 passed</small></div>
                  <ul className={styles.checksList}>
                    <li><span><Check size={12} aria-hidden="true"/> npm test</span><em>38 passed</em></li>
                    <li><span><Check size={12} aria-hidden="true"/> tsc --noEmit</span><em>clean</em></li>
                  </ul>
                  <div className={styles.checksPr}>
                    <span className={styles.prIcon} aria-hidden="true"><GitPullRequest size={15}/></span>
                    <div><strong>Draft PR #517</strong><small>Ready for maintainer review</small></div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.featureGrid}>
            <article className={styles.featureCard}>
              <span className={styles.featureIcon} aria-hidden="true"><ShieldCheck size={18}/></span>
              <h3>Nothing hidden</h3>
              <p>Commands, file reads, and check output stay on the timeline.</p>
            </article>
            <article className={styles.featureCard}>
              <span className={styles.featureIcon} aria-hidden="true"><ListChecks size={18}/></span>
              <h3>Three ways to run</h3>
              <p><strong>Agent</strong> runs commands. <strong>Plan</strong> stops at a plan. <strong>Supervised</strong> asks before each command.</p>
            </article>
            <article className={styles.featureCard}>
              <span className={styles.featureIcon} aria-hidden="true"><GitPullRequest size={18}/></span>
              <h3>Review the real artifact</h3>
              <p>Diff and check results sit beside the run. Merge stays in GitHub.</p>
            </article>
          </div>
        </div>
      </section>

      <section className={styles.feedbackSection} id="feedback-loop" aria-labelledby="feedback-title">
        <div className={styles.feedbackTexture} aria-hidden="true"/>
        <div className={styles.container}>
          <div className={styles.feedbackHead}>
            <div>
              <p className={styles.kickerLight}>02 · The feedback loop</p>
              <h2 id="feedback-title" className={styles.sectionTitleLight}>Your review shouldn&apos;t<br/>die in the PR thread.</h2>
            </div>
            <div className={styles.feedbackIntro}>
              <p>Link a review comment. Eniloop ties it to the run and commit, then proposes a rule change — with a regression test when it reports a bug.</p>
              <p className={styles.feedbackDemoNote}><Sparkles size={15} aria-hidden="true"/> Sample data · run the replay to unlock approval.</p>
            </div>
          </div>

          <LandingReplay/>

          <div className={styles.ruleFacts}>
            <article><span>01</span><div><h3>Versioned</h3><p>Every proposal keeps its source run, approver, timestamp, and replay evidence.</p></div></article>
            <article><span>02</span><div><h3>Proof for bugs only</h3><p>Bug feedback needs a regression test and a passing replay. Habit feedback is rule-only.</p></div></article>
            <article><span>03</span><div><h3>Merge stays separate</h3><p>Approving a rule changes future runs. Merging happens in GitHub.</p></div></article>
          </div>
        </div>
      </section>

      <section className={styles.loopsSection} id="loops" aria-labelledby="loops-title">
        <div className={styles.container}>
          <div className={styles.splitHead}>
            <div>
              <p className={styles.kicker}>03 · Loops</p>
              <h2 id="loops-title" className={styles.sectionTitle}>When one run<br/>isn&apos;t enough.</h2>
            </div>
            <div className={styles.splitCopy}>
              <p>Chain agent steps, checks, approvals, and pull requests into a workflow you can edit. Describe it in plain language, or trigger it from GitHub or a PostHog error.</p>
            </div>
          </div>

          <div className={styles.loopsWindow} role="img" aria-label="Illustrative Loops canvas: a PostHog error is classified, a GitHub issue is created for a simple crash, an agent fixes it, checks run, a maintainer approves, and a draft pull request opens">
            <WindowBar title={<>northstar <span>/</span> Loops <span>/</span> Crash triage &amp; fix</>} tag="Illustrative canvas"/>
            <div className={styles.canvasToolbar}>
              <div className={styles.canvasTitle}><Workflow size={15} aria-hidden="true"/><span>Crash triage &amp; fix</span><em>Draft</em></div>
              <div className={styles.canvasTools} aria-hidden="true"><span>−</span><span>100%</span><span>+</span><span className={styles.canvasSave}>Save workflow</span></div>
            </div>
            <div className={styles.canvas}>
              <div className={styles.flow} aria-hidden="true">
                <div className={`${styles.node} ${styles.nodeTrigger}`}>
                  <div className={styles.nodeHead}><span><Zap size={14}/></span><small>Trigger</small></div>
                  <strong>PostHog error</strong>
                  <p>New exception event</p>
                </div>
                <span className={styles.flowLink}><i/><ChevronRight size={15}/></span>
                <div className={`${styles.node} ${styles.nodeAgent}`}>
                  <div className={styles.nodeHead}><span><ScanSearch size={14}/></span><small>Classify</small></div>
                  <strong>Classify error</strong>
                  <p>Simple crash → issue</p>
                </div>
                <span className={styles.flowLink}><i/><ChevronRight size={15}/></span>
                <div className={`${styles.node} ${styles.nodeIssue}`}>
                  <div className={styles.nodeHead}><span><CircleDot size={14}/></span><small>GitHub</small></div>
                  <strong>Create issue</strong>
                  <p>Repro &amp; affected route</p>
                </div>
                <span className={styles.flowLink}><i/><ChevronRight size={15}/></span>
                <div className={`${styles.node} ${styles.nodeAgent}`}>
                  <div className={styles.nodeHead}><span><Code2 size={14}/></span><small>Agent step</small></div>
                  <strong>Fix &amp; test</strong>
                  <p>Work in a clean sandbox</p>
                </div>
                <span className={styles.flowLink}><i/><ChevronRight size={15}/></span>
                <div className={`${styles.node} ${styles.nodeCheck}`}>
                  <div className={styles.nodeHead}><span><ShieldCheck size={14}/></span><small>Verify</small></div>
                  <strong>Run checks</strong>
                  <p>Tests and typecheck</p>
                </div>
                <span className={styles.flowLink}><i/><ChevronRight size={15}/></span>
                <div className={`${styles.node} ${styles.nodeApproval}`}>
                  <div className={styles.nodeHead}><span><Lock size={14}/></span><small>Approval</small></div>
                  <strong>Maintainer</strong>
                  <p>Approve the change</p>
                </div>
                <span className={styles.flowLink}><i/><ChevronRight size={15}/></span>
                <div className={`${styles.node} ${styles.nodePr}`}>
                  <div className={styles.nodeHead}><span><GitPullRequest size={14}/></span><small>Pull request</small></div>
                  <strong>Draft PR</strong>
                  <p>Ready for review</p>
                </div>
              </div>
            </div>
            <div className={styles.assistantBar}>
              <span className={styles.assistantIcon} aria-hidden="true"><Sparkles size={15}/></span>
              <span className={styles.assistantPrompt}>Describe a workflow, or ask for a change…</span>
              <span className={styles.assistantSend} aria-hidden="true"><ArrowRight size={14}/></span>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.cliSection} id="cli" aria-labelledby="cli-title">
        <div className={styles.container}>
          <div className={styles.cliGrid}>
            <div className={styles.cliCopy}>
              <p className={styles.kicker}>04 · CLI &amp; remote machines</p>
              <h2 id="cli-title" className={styles.sectionTitle}>Cloud sandbox.<br/>Your machine.<br/><span className={styles.dim}>Your terminal.</span></h2>
              <p className={styles.cliLede}>Install the CLI, sign in once, and use the same workspace from your terminal.</p>
              <ul className={styles.cliList}>
                <li>
                  <span className={styles.cliIcon} aria-hidden="true"><Terminal size={17}/></span>
                  <div><strong>Agents and chat</strong><p>Chat, run agents, switch permission modes, and resume sessions from connected machines.</p></div>
                </li>
                <li>
                  <span className={styles.cliIcon} aria-hidden="true"><MonitorSmartphone size={17}/></span>
                  <div><strong>Remote when you need it</strong><p>Use <code>/remote</code> in an interactive session, or run <code>eniloop serve on</code> to keep a folder reachable without an open terminal.</p></div>
                </li>
                <li>
                  <span className={styles.cliIcon} aria-hidden="true"><Workflow size={17}/></span>
                  <div><strong>Local workflows and MCP</strong><p>Run a workflow on a connected computer, or connect MCP clients with <code>eniloop threads-mcp</code>.</p></div>
                </li>
                <li>
                  <span className={styles.cliIcon} aria-hidden="true"><Layers size={17}/></span>
                  <div><strong>Self-host the whole stack</strong><p>Bring your own GitHub App, PostgreSQL, E2B account, and Superlinked SIE server.</p></div>
                </li>
              </ul>
              <div className={styles.commandStack}>
                <CopyCommand command="npm install -g eniloop" label="Install"/>
                <CopyCommand command="eniloop login" label="Sign in"/>
                <CopyCommand command="eniloop serve on" label="Stay remote"/>
              </div>
            </div>

            <div className={styles.terminalCol}>
              <div className={styles.terminalWindow} role="img" aria-label="Illustrative terminal session showing Eniloop install, sign in, remote mode, and a run opening draft pull request 517">
                <WindowBar title={<>Terminal <span>—</span> northstar/api</>} tag="Sample session"/>
                <div className={styles.terminalBody}>
                  <p><span className={styles.termPrompt}>$</span> eniloop</p>
                  <p className={styles.termDim}>Eniloop CLI · northstar/api</p>
                  <p><span className={styles.termAccent}>●</span> Remote enabled — this computer is listed in Machines.</p>
                  <p><span className={styles.termAccent}>›</span> Fix #482 and add pagination tests</p>
                  <p className={styles.termDim}>  Agent · /mode to switch</p>
                  <p><span className={styles.termOk}>✓</span> Checks passed · 38 tests</p>
                  <p><span className={styles.termOk}>✓</span> Draft PR #517 opened</p>
                  <p><span className={styles.termAccent}>›</span> <span className={styles.termCursor} aria-hidden="true"/></p>
                </div>
              </div>
              <div className={styles.machineCard}>
                <div className={styles.machineHead}><span><MonitorSmartphone size={14} aria-hidden="true"/> Connected machine</span><em><i aria-hidden="true"/> Online</em></div>
                <strong>MacBook Pro <span>· northstar/api</span></strong>
                <dl>
                  <div><dt>Remote control</dt><dd>On</dd></div>
                  <div><dt>Run workflows on</dt><dd>This machine</dd></div>
                </dl>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.closer} aria-labelledby="closer-title">
        <div className={styles.closerGlow} aria-hidden="true"/>
        <div className={`${styles.container} ${styles.closerInner}`}>
          <h2 id="closer-title" className={styles.closerTitle}>The agent proposes.<br/><span className={styles.dim}>The maintainer decides.</span></h2>
          <p className={styles.closerLede}>Connect a repository. Run your first issue.</p>
          <div className={styles.closerActions}>
            <a className={styles.primaryButtonLarge} href="/api/auth/login">Connect a repository <ArrowRight size={16} aria-hidden="true"/></a>
            <a className={styles.ghostButton} href={githubUrl} target="_blank" rel="noreferrer"><GitHubMark size={16}/> View source <ArrowUpRight size={14} aria-hidden="true"/></a>
          </div>
        </div>
      </section>
    </main>

    <footer className={styles.footer}>
      <div className={`${styles.container} ${styles.footerInner}`}>
        <div className={styles.footerBrand}><Brand href="#top"/></div>
        <nav className={styles.footerNav} aria-label="Footer navigation">
          <a href="#product">Product</a>
          <a href="#feedback-loop">Feedback loop</a>
          <a href="#loops">Loops</a>
          <a href="#cli">CLI</a>
          <a href={githubUrl} target="_blank" rel="noreferrer">GitHub</a>
          <a href={setupUrl} target="_blank" rel="noreferrer">Setup</a>
        </nav>
        <span className={styles.footerCopy}>© 2026 Eniloop</span>
      </div>
    </footer>
  </div>;
}
