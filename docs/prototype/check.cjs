// Dependency-free behavior smoke check: node docs/prototype/check.cjs
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(`${__dirname}/index.html`, 'utf8');
const nodes = new Map();
const stored=new Map();
const listeners = new Proxy({}, {set(target,key,fn){const old=target[key];target[key]=old?(...args)=>{old(...args);fn(...args)}:fn;return true}});
function node(id) {
  if (!nodes.has(id)) nodes.set(id, {
    innerHTML: '', textContent: '', value: '148',
    classList: { add() {}, remove() {}, toggle() {} },
    showModal() { this.open = true; }, close() { this.open = false; },
    selectedOptions: [{ textContent: '#148 — Handle expired session tokens' }],
  });
  return nodes.get(id);
}
const context = vm.createContext({
  localStorage:{getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value)},
  confirm: () => true, setTimeout: () => 1, clearTimeout() {}, location: { _hash: '', get hash(){return this._hash}, set hash(value){this._hash=value.startsWith('#')?value:'#'+value} },
  document: { getElementById: node, addEventListener: (name, fn) => listeners[name] = fn, querySelectorAll: () => [], querySelector: () => null },
  window: { addEventListener() {}, scrollTo() {} },
});
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
for (const route of ['home', 'loops', 'executions', 'tickets', 'rules', 'verification', 'connectors', 'settings', 'run/LOOP-024']) {
  context.location.hash = `#${route}`;
  vm.runInContext('render()', context);
  assert(node('view').innerHTML.length > 300, route);
}
assert(node('view').innerHTML.includes('Expected failure reproduced'));
context.location.hash='#settings';vm.runInContext('render()',context);
assert(node('view').innerHTML.includes('name="sidebar-mode" value="full" checked'));
assert(node('view').innerHTML.includes('class="sidebar-narrow-note"'));
assert(require('fs').readFileSync(require('path').join(__dirname,'index.html'),'utf8').includes('.sidebar-narrow-note{display:block}'));
listeners.change({target:{name:'sidebar-mode',value:'collapsed'}});
assert.equal(stored.get('eniloo-sidebar'),'collapsed');
for(const expected of ['hidden','full','collapsed']){listeners.click({target:{closest:()=>({dataset:{action:'cycle-sidebar'}})}});assert.equal(stored.get('eniloo-sidebar'),expected);}
assert(node('sidebar-toggle').title.includes('Switch to Hidden'));
context.location.hash='#run/LOOP-024';vm.runInContext('render()',context);
const side=vm.runInContext('threadSidebar()',context);
assert(side.indexOf('Threads needing attention')<side.indexOf('>Working<'));
assert(side.indexOf('>Working<')<side.indexOf('>Settled<'));
context.location.hash='#thread/LOOP-022';vm.runInContext('render()',context);
assert(node('side-runs').innerHTML.includes('class="thread-card active" href="#thread/LOOP-022" aria-current="page"'));
context.location.hash='#run/LOOP-024';vm.runInContext('render()',context);
assert(vm.runInContext('runs.filter(needsAttention).length',context)===2);
assert(!html.includes('<div class="workspace">'));
context.location.hash='#loops';vm.runInContext('render()',context);
assert(!node('view').innerHTML.includes('id="run-table"'));
context.location.hash='#executions';vm.runInContext('render()',context);
assert(node('view').innerHTML.includes('id="run-table"'));
context.location.hash='#run/LOOP-024';vm.runInContext('render()',context);

vm.runInContext("search='no-match';filter='All runs'", context);
assert.equal(vm.runInContext('filteredRuns().length', context), 0);
vm.runInContext("search='';filter='Needs attention'", context);
assert.equal(vm.runInContext('filteredRuns().length', context), 2);
listeners.click({ target: { closest: () => ({ dataset: { action: 'approve' } }) } });
assert.equal(vm.runInContext('approved', context), true);
assert(node('view').innerHTML.includes('Approved for future runs'));
node('run-form').onsubmit({ preventDefault() {} });
assert.equal(vm.runInContext('runs.length', context), 5);
assert.equal(vm.runInContext('runs[0].stage', context), 'Queued');
context.location.hash = '#run/LOOP-027';
vm.runInContext('render()', context);
assert(node('view').innerHTML.includes('No commit, checks, or PR exists'));
assert(!node('view').innerHTML.includes('d81a9c2'));
const click = dataset => listeners.click({ target: { closest: () => ({ dataset }) } });
click({complete: 'LOOP-026'});
assert.equal(vm.runInContext("runs.find(r=>r.id==='LOOP-026').stage",context),'Awaiting review');
click({merge: 'LOOP-026'});
assert.equal(vm.runInContext("runs.find(r=>r.id==='LOOP-026').stage",context),'Merged');
for (const mode of ['rerun','redo']) {
  click({feedback:'LOOP-026',mode});
  node('feedback-input').value='Keep keyboard focus after navigation';
  node('feedback-form').onsubmit({preventDefault(){}});
  assert.equal(vm.runInContext('runs[0].mode',context),mode);
  assert.equal(vm.runInContext('runs[0].parent',context),'LOOP-026');
  assert.equal(vm.runInContext('runs[0].stage',context),'Queued');
}
assert.equal(vm.runInContext("runs.find(r=>r.id==='LOOP-026').stage",context),'Merged');
context.location.hash='#loops';vm.runInContext('render()',context);
assert(node('view').innerHTML.includes('Your workflows'));
click({layout:'cards'});assert(node('view').innerHTML.includes('workflow-card'));
click({editWorkflow:'issue-to-pr'});
assert(!node('view').innerHTML.includes('node-inspector'));
assert(node('view').innerHTML.includes('class="ai-chat"'));
click({selectStep:'n2'});
assert(node('view').innerHTML.includes('Step settings'));
click({workflowAction:'close-panel'});
assert(!node('view').innerHTML.includes('node-inspector'));
click({workflowAction:'details'});
assert(node('view').innerHTML.includes('id="workflow-settings"'));
assert.equal(vm.runInContext('workflowProblems(editorDraft).length',context),0);
vm.runInContext("editorDraft.edges.push({from:'n5',to:'n3',port:'next'})",context);
assert(vm.runInContext("workflowProblems(editorDraft).some(p=>p.includes('cycle'))",context));
assert.equal(vm.runInContext('saveWorkflow()',context),false);
vm.runInContext('editorDraft.edges.pop()',context);
node('add-type').value='approval';click({workflowAction:'add'});
assert.equal(vm.runInContext('editorDraft.nodes.length',context),7);
assert(vm.runInContext("workflowProblems(editorDraft).some(p=>p.includes('Connect every'))",context));
click({workflowAction:'delete'});
assert.equal(vm.runInContext('editorDraft.nodes.length',context),6);
assert.equal(vm.runInContext('saveWorkflow()',context),true);
assert.equal(vm.runInContext('workflows[0].version',context),2);
assert(stored.get('eniloo-workflows-v1').includes('issue-to-pr'));
click({selectStep:'n2'});
listeners.input({target:{id:'step-name',value:'Preserved typed edit',matches:()=>false}});
assert.equal(vm.runInContext("editorDraft.nodes.find(n=>n.id===selectedStep).name",context),'Preserved typed edit');
click({editWorkflow:'regression-replay'});click({editWorkflow:'issue-to-pr'});
assert(vm.runInContext("editorDraft.nodes.some(n=>n.name==='Preserved typed edit')",context));
assert.equal(vm.runInContext('editorDirty',context),true);
assert.equal(vm.runInContext('saveWorkflow()',context),true);
assert(stored.get('eniloo-workflows-v1').includes('Preserved typed edit'));
vm.runInContext("editorDraft.name=' '",context);
assert.equal(vm.runInContext('saveWorkflow()',context),false);
assert(html.includes('section class="home-sidebar hidden"'));
assert(!html.match(/<aside>[\s\S]*?id="side-runs"[\s\S]*?<\/aside>/));
// AI chat: simulated generation, nothing changes until Apply, nothing persists until Save.
const run=code=>vm.runInContext(code,context);
const ask=text=>{node('ai-prompt').value=text;listeners.submit({target:{id:'ai-chat-form'},preventDefault(){}})};
const lastProposal=()=>run('chatFor(editorDraft.id).messages.length-1');
click({workflowAction:'new'});
assert(node('view').innerHTML.includes('no model connected'));
const savedBefore=stored.get('eniloo-workflows-v1');
ask('Fix GitHub issues <script>alert(1)</script>: plan, implement, run tests and lint, get approval, open a draft PR');
assert(node('view').innerHTML.includes('Apply to canvas'));
assert(node('view').innerHTML.includes('&lt;script&gt;alert(1)'));
assert(!node('view').innerHTML.includes('<script>alert'));
assert.equal(run('editorDraft.nodes.length'),1);
click({ai:'apply',message:String(lastProposal())});
assert.equal(run('workflowProblems(editorDraft).length'),0);
assert.equal(run("editorDraft.nodes.map(n=>n.name).join('|')"),'GitHub issue|Plan the change|Implement|Run checks|Maintainer approval|Create draft PR|Review failed checks');
assert.equal(run("editorDraft.nodes.find(n=>n.type==='check').config"),'npm test\nnpm run lint');
assert.equal(run('editorDirty'),true);
assert.equal(stored.get('eniloo-workflows-v1'),savedBefore);
assert.equal(run('workflows.some(w=>w.id===editorDraft.id)'),false);
assert(node('view').innerHTML.includes('data-ai="undo"'));
click({ai:'undo',message:String(lastProposal())});
assert.equal(run('editorDraft.nodes.length'),1);
assert.equal(run('editorDraft.name'),'Untitled workflow');
click({ai:'apply',message:String(lastProposal())});
run("editorDraft.nodes[1].name='Hand edited';render()");
assert(!node('view').innerHTML.includes('data-ai="undo"'));
click({ai:'undo',message:String(lastProposal())});
assert.equal(run('editorDraft.nodes[1].name'),'Hand edited');
assert.equal(run('saveWorkflow()'),true);
run('render()');
ask('plan, then open a pr');click({ai:'apply',message:String(lastProposal())});
assert(node('view').innerHTML.includes('Not saved until'));
assert.equal(run('saveWorkflow()'),true);run('render()');
assert(node('view').innerHTML.includes('Saved with the workflow.'));
assert.notEqual(stored.get('eniloo-workflows-v1'),savedBefore);
// every example and a spread of prompts must yield a valid graph
for(const prompt of [...run('aiExamples'),'lint only','open a pr','type check then build check','plan it','fix the bug']){
  context.prompt=prompt;
  assert.equal(run('workflowProblems(generateWorkflow(prompt)).length'),0,prompt);
}
const names=prompt=>{context.prompt=prompt;return run("generateWorkflow(prompt)?.nodes.map(n=>n.name).join('|')")};
assert.equal(names('fix bugs and run tests, no approval, no PR'),'GitHub issue|Implement|Run checks');
assert.equal(names('hello there'),undefined);
assert.equal(names('make me a sandwich'),undefined);
assert.equal(names('reproduce review feedback with a regression test then ask for approval'),'Linked feedback|Write regression test|Maintainer approval');
ask('what is the weather');
assert(node('view').innerHTML.includes('could not find any workflow steps'));
// unsent text and history survive re-renders; closing the chat keeps both
listeners.input({target:{id:'ai-prompt',value:'half typed <b>',matches:()=>false}});
run('render()');
assert(node('view').innerHTML.includes('half typed &lt;b&gt;</textarea>'));
click({ai:'close'});assert(!node('view').innerHTML.includes('class="ai-chat"'));
click({ai:'toggle'});assert(node('view').innerHTML.includes('half typed'));
assert(node('view').innerHTML.includes('what is the weather'));
click({editWorkflow:'regression-replay'});
assert(!node('view').innerHTML.includes('what is the weather'));
context.location.hash='#home';vm.runInContext('render()',context);
assert(node('view').innerHTML.includes('id="home-start"'));
assert(!node('view').innerHTML.includes('running-title'));
assert(!node('view').innerHTML.includes('completed-title'));
assert(vm.runInContext('threadSidebar()',context).includes('#thread/LOOP-026'));
context.location.hash='#thread/LOOP-026';vm.runInContext('render()',context);
assert(node('view').innerHTML.includes('Worker conversation'));
node('thread-message').value='Explain <script>unsafe</script> changes';
listeners.submit({target:{id:'thread-chat'},preventDefault(){}});
assert(node('view').innerHTML.includes('&lt;script&gt;unsafe&lt;/script&gt;'));
assert(!node('view').innerHTML.includes('<script>unsafe'));
assert.equal(vm.runInContext("conversations.get('LOOP-026').length",context),3);
context.location.hash='#thread/LOOP-024';vm.runInContext('render()',context);
assert(!node('view').innerHTML.includes('unsafe'));
vm.runInContext("queueAttempt('New task','Manual task')",context);
assert(context.location.hash.startsWith('#thread/'));
console.log('PASS: routes, run actions, workflow views, editor add/delete, graph validation, save versioning, AI chat workflow generation, sidebar states, and the Home thread panel layout. Browser layout is not covered.');

context.confirm=()=>false;
assert.equal(vm.runInContext("queueAttempt('Duplicate','#151')",context),false);
context.confirm=()=>true;
assert.equal(vm.runInContext("queueAttempt('Duplicate','#151')",context),true);
