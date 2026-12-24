import { build, transform } from 'esbuild';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';

// Exercise the real decision loop with scripted model replies and no network access.
const stubs = {
  '../batch/filmstrip.svelte': 'export const filmstrip={selected:[]}',
  '../studio.svelte': 'export const HISTORY_LIMIT=50,studio=globalThis.fixture',
  '../layers/layerScope.svelte': 'export const layerScope={get layer(){return globalThis.fixture.picked??null;}}',
  '../layers/smartObjects': 'export const layerEffect=()=>undefined',
  './panels': `export const quickToolsProgram=()=>'';export const localLooks='fallback', validPanel=()=>true,
    streamProgram=p=>globalThis.fixture.panel=p, generateOpenUIConsole=()=>{}, showIdeas=i=>globalThis.fixture.ideas=i, runPanelTurn=()=>{}`,
  './aiCursor.svelte': `export const aiCursor={stops:0,startRun:()=>globalThis.fixture.run={inbox:[],take(){const m=this.inbox;this.inbox=[];return m}},
    clearTrail(){},setThought(){},endRun(){},finishSession(){}};export const followUp=text=>({id:'X',text})`,
  './runtime': 'export const isTauriRuntime=()=>true,stripDataUrlPrefix=x=>x,stripMarkdownFences=x=>x',
  './ideas': 'export const parseIdeas=v=>v??[],IDEA_RULES=""',
  './ideaStore.svelte': 'export const ideaStore={shownText:()=>""}',
  './stepPlanner.svelte':
    'export const askUser=async (q,o)=>{globalThis.fixture.questions.push([q,...o]);return globalThis.fixture.answers.shift()??null}',
  './requests/moreIdeas': 'export const bringIdeas=async what=>{globalThis.fixture.askedIdeas=what}',
  '@tauri-apps/api/core':
    'export const invoke=async(_, {req})=>{globalThis.fixture.request=req;globalThis.fixture.requests.push(req);const s=globalThis.fixture.steps.shift();if(s instanceof Error)throw s;return JSON.stringify(s)}',
  '../openui/aiApply': 'export const suppressAiAutoApplyForNextRun=()=>{}',
  '../selection/smartMaskRefine': 'export const renderRubylithMaskAuditUrl=async()=>""',
  './tools/manifest': `export const toolManifest=()=>''`,
  '../selection/masks': 'export const activateMask=id=>{globalThis.fixture.selectedObjectId=id}',
  './studioTools': `export const captureStudioState=()=>({}),isolatedPreview=async()=> 'layer-preview',
    documentParts=()=>globalThis.fixture.parts,
    executeStudioTool=async (name,args)=>{globalThis.fixture.lastArgs=args;globalThis.fixture.tools.push(name);
      return globalThis.fixture.results?.[name]?.(args)??{ok:true,summary:'done'}}`,
};
// Modules are named from where they sit: '../runtime' in agent/ is './runtime' here
const named = (path) => path.replace(/^(\.{1,2}\/)+/, '');
const byName = Object.fromEntries(Object.entries(stubs).map(([k, v]) => [named(k), v]));
const { outputFiles } = await build({
  stdin: {
    contents: "export * from './studioAgent'; export { chat } from './chat.svelte'",
    resolveDir: process.cwd() + '/src/lib/ai',
    loader: 'ts',
  },
  platform: 'browser',
  bundle: true,
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'mock-io',
      setup(b) {
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(byName, named(path)) ? { path: named(path), namespace: 'mock' } : undefined,
        );
        // The conversation is the real one, runes included
        b.onLoad({ filter: /chat\.svelte\.ts$/ }, async ({ path }) => {
          const { code } = await transform(readFileSync(path, 'utf8'), { loader: 'ts', target: 'esnext' });
          return { contents: compileModule(code, { filename: path, generate: 'client' }).js.code, loader: 'js' };
        });
        b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: byName[path] }));
      },
    },
  ],
});
export const fixture = (globalThis.fixture = {
  hasImage: true,
  hasGeminiConfigured: true,
  settings: { mainEngine: 'gemini', llmKey: '', geminiKey: 'mock', geminiVisionModel: '' },
  history: [],
  activeHistoryIndex: 0,
  getCanvasDataUrl: () => 'image',
  exportReady: () => true,
  tools: [],
  requests: [],
  toasts: [],
  questions: [],
  answers: [],
  parts: { layers: [], masks: [], texts: [] },
  retouchBrush: {},
  showToast(text) {
    this.toasts.push(text);
  },
});
export const { runAutonomousStudioAgent: run, chat } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);
