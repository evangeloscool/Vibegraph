/**
 * The editing agent. It looks at the photo and the document, plans, and works through its plan with the app's
 * tools, looking again at what each step did. It stops when the request is met, when the user stops it, or at the
 * turn limit. The parts are in agent/: what it is told (prompt, turn, pictures), what it answers (decision, plan),
 * what it remembers (memory, refs) and the request itself.
 */
import { filmstrip } from '../batch/filmstrip.svelte';
import { layerScope } from '../layers/layerScope.svelte';
import { activateMask } from '../selection/masks';
import { renderRubylithMaskAuditUrl } from '../selection/smartMaskRefine';
import { studio } from '../studio.svelte';
import type { AgentCall, AgentDecision } from './agent/decision';
import { showFinishedControls, type AgentFocus } from './agent/finishedControls';
import { NO_EDIT } from './agent/loopTools';
import { factsOf, type AgentStep } from './agent/memory';
import { beforeAndAfter, workspaceMap } from './agent/pictures';
import { PictureBudget, currentItem, openItems, type PlanItem } from './agent/plan';
import { RefBook } from './agent/refs';
import { agentRequestError, agentWasLate, askAgent, clearRequestError } from './agent/request';
import { closeUpText, turnText } from './agent/turn';
import { aiCursor, type FollowUp } from './aiCursor.svelte';
import { chat, type ChatEntry } from './chat.svelte';
import { askUser } from './stepPlanner.svelte';
import type { Idea } from './ideas';
import { ideaStore } from './ideaStore.svelte';
import { requestsWholePhoto } from './editScope';
import { gradientStops } from './gradient';
import { layerBackgroundRequest, previewProgram, requestsObjectCopy, resolveEditAction } from './intent';
import { FULL_VIEW, PLACED, isFull, readBox, viewAround, viewToPhoto, type View } from './maskFrame';
import { generateOpenUIConsole, localLooks, showIdeas, streamProgram, validPanel } from './panels';
import { bringIdeas } from './requests/moreIdeas';
import { captureStudioState, documentParts, executeStudioTool, isolatedPreview } from './studioTools';
import { VISUAL, compareLooks, takeLook } from './visibleChange';

export { agentRequestError };

// Enough for a request with several parts. Each turn can hold a few calls; simple edits finish in one or two.
const MAX_TURNS = 24;
/** Failing this often in a row means it is not getting anywhere. */
const MAX_FAILURES = 5;

/** Notes to the model hold measurements and tool names. People get the outcome. */
const plainReason = (summary: string) =>
  summary.startsWith('NO VISIBLE CHANGE')
    ? 'The last edit changed nothing you can see. Try describing it differently.'
    : summary;

/** They only open something for the user, so there is nothing to look at afterwards. */
const OPENS = ['open_openui_panel', 'open_feature'];

/** Edits a measurement can confirm. Anything placed, painted or generated has to be looked at. */
const FINAL = new Set([
  'apply_look',
  'apply_effect',
  'adjust_layer',
  'remove_effect',
  'fill_color',
  'edit_selected_mask',
  'adjustment_layer',
  'set_photo_adjustments',
  'gradient_recolor',
  'set_layer_blend',
  'set_layer_opacity',
  'add_layer_smart_filter',
  'layer_style',
  'history_action',
]);

/** Results nothing may be built on before they were seen. */
const LOOK_FIRST = new Set([
  'mask_object',
  'draw_mask',
  'mask_by_color',
  'paint_mask',
  'add_to_mask',
  'subtract_from_mask',
  'cut_pen_hole',
  'edit_pen_mask_nodes',
  'convert_mask_to_pen_path',
  'refine_mask_edges',
  'mask_layer_subject',
  'remove_photo_background',
  'remove_object',
  'add_object',
  'copy_object',
  'generative_image_edit',
  'place_surface_text',
  'place_surface_graphic',
  'history_action',
  'sample_pixel',
]);
const needsLook = (action: string, args: Record<string, unknown>) =>
  LOOK_FIRST.has(action) ||
  (action === 'manage_mask' && ['subject', 'sky', 'background', 'combine', 'invert'].includes(String(args.action)));

/** After these the mask itself has to be judged up close. Otherwise the map says more. */
const checksMask = (last?: AgentStep) =>
  !!last &&
  !['history_action', 'sample_pixel'].includes(last.action) &&
  (needsLook(last.action, last.args) || last.action === 'edit_selected_mask' || PLACED.has(last.action));

const changesPicture = (action: string) =>
  VISUAL.has(action) ||
  [
    'add_text_layer',
    'edit_text',
    'place_surface_text',
    'place_surface_graphic',
    'vector_shape',
    'transform_layer',
    'manage_layer',
    'warp_layer',
    'puppet_warp',
  ].includes(action);

/** Tools that work on the selected mask: given a maskId, it is selected first. */
const USES_MASK = new Set([
  'apply_effect',
  'edit_selected_mask',
  'fill_color',
  'adjustment_layer',
  'gradient_recolor',
  'separate_mask_to_layer',
  'refine_mask_edges',
  'convert_mask_to_pen_path',
  'edit_pen_mask_nodes',
  'cut_pen_hole',
  'add_to_mask',
  'subtract_from_mask',
  'paint_mask',
  'draw_mask',
  'mask_by_color',
  'remove_object',
  'copy_object',
  'generative_image_edit',
  'channel_curve',
]);

/** The short names on each open photo, kept between requests: L2 stays L2. */
const names = new Map<string, RefBook>();
function namesHere() {
  const key = filmstrip.activeId ?? '';
  let refs = names.get(key);
  if (!refs) {
    if (names.size > 30) names.clear();
    names.set(key, (refs = new RefBook()));
  }
  return refs;
}

/** Asking more often than this in one request means it should decide. */
const MAX_QUESTIONS = 2;

/** Runs the agent. False when there is no vision model or it did not answer. */
export const runAutonomousStudioAgent = (userGoal: string, messages: FollowUp[] = []): Promise<boolean> =>
  chat.during('ask', userGoal, (entry) => work(userGoal, entry, messages));

/** `messages` came in before it could start, and are the first thing it reads. */
async function work(userGoal: string, entry: ChatEntry, messages: FollowUp[]): Promise<boolean> {
  clearRequestError();
  if (!studio.hasImage) return false;
  const picked = layerScope.layer;
  const removeBackground = layerBackgroundRequest(userGoal);
  if (removeBackground && picked?.kind !== 'cutout' && /\b(?:grabbed|layer|pasted|cutout)\b/i.test(userGoal)) {
    studio.showToast('Select the grabbed or pasted layer first.', 'info', 3000);
    return true;
  }
  if (removeBackground && (!picked || picked.kind === 'cutout')) {
    const stop = aiCursor.stopSeq;
    const result = await executeStudioTool(
      picked ? 'mask_layer_subject' : 'remove_photo_background',
      picked ? { layerId: picked.id } : {},
      {
        signal: {
          get aborted() {
            return stop !== aiCursor.stopSeq;
          },
        },
        thought: 'Removing the background.',
      },
    );
    if (stop === aiCursor.stopSeq) {
      aiCursor.finishSession(result.ok ? 'Background removed' : 'Check the selection', 800);
      studio.showToast(result.summary, result.ok ? 'success' : 'info', 3600);
    }
    return true;
  }
  if (!studio.hasGeminiConfigured && !studio.hasLlmConfigured) return false;

  let checkpointId = studio.history[studio.activeHistoryIndex]?.id;
  let expectedStep = checkpointId;
  const batchIds = filmstrip.selected.filter((id) => id !== filmstrip.activeId);
  const run = aiCursor.startRun(MAX_TURNS);
  run.inbox = messages;
  const refs = namesHere();
  const talk = chat.here;
  let plan: PlanItem[] = [];
  const setPlan = (next: PlanItem[]) => (run.plan = plan = next);
  const pictures = new PictureBudget();
  const sourcePhoto = studio.uploadedImageUrl;
  const startStopSeq = aiCursor.stopSeq;
  const signal = {
    get aborted() {
      return aiCursor.stopSeq !== startStopSeq || studio.uploadedImageUrl !== sourcePhoto;
    },
    set aborted(_v: boolean) {
      /* read-only getter synced with aiCursor.stop() */
    },
  };

  const selectedAtStart = studio.selectedObjectId;
  const leftOver = !!selectedAtStart && selectedAtStart === talk.aiSelection;
  const history: AgentStep[] = [];
  let focus: AgentFocus = 'photo';
  let lastCallSig = '';
  let completed = false;
  /** The user added to the request, or changed it, while it ran. */
  let redirected = messages.length > 0;
  let stopReason = 'Step limit reached. Check the current edit.';
  let closing = '';
  let questions = 0;
  /** Calls the agent already decided on. */
  let queue: AgentCall[] = [];
  let decided: AgentDecision | null = null;
  /** What it would do next, from its last answer that said so. */
  let ideas: Idea[] = [];
  let askedAgain = false;
  let hurry = false;
  let firstPicture = '';
  let compare = false;
  let compared = false;
  let remindedOfPlan = false;
  /** Work left besides the item in progress: one part that can't be done must not end the rest. */
  const moreToDo = () => openItems(plan).length > 1;
  const dropQueue = (why: string) => {
    if (queue.length && history.length)
      history.at(-1)!.summary += ` Not run, because ${why}: ${queue.map((c) => c.action).join(', ')}.`;
    queue = [];
  };
  const requestsCorrection = (goal: string) =>
    /\b(?:refine|subtract|expand|contract|feather|correct|fix|add to (?:the )?mask|cut out|redraw|retrace|pen)\b/i.test(
      goal,
    );
  const automaticMaskChanges = new Set([
    'add_to_mask',
    'subtract_from_mask',
    'cut_pen_hole',
    'refine_mask_edges',
    'edit_pen_mask_nodes',
    'convert_mask_to_pen_path',
    'paint_mask',
  ]);
  // These make a new mask, or change the selected one when op says so
  const changesMask = (action: string, args: Record<string, unknown>) =>
    automaticMaskChanges.has(action) ||
    (['draw_mask', 'mask_by_color'].includes(action) && ['add', 'subtract', 'intersect'].includes(String(args.op)));
  let lookAt: View | null = null;
  let repeated = false;
  let direction = userGoal;
  let copying = false;
  let corrected = false;

  // What the last question showed; the calls that follow from its answer are judged by it
  let view: View = FULL_VIEW;
  let keepMask = false;
  let keepPanel = false;
  let scoped = layerScope.layer;

  aiCursor.clearTrail();
  aiCursor.setThought('Inspecting canvas…');

  try {
    for (let step = 1; step <= MAX_TURNS; step++) {
      if (signal.aborted) {
        studio.showToast('AI agent stopped', 'info', 1500);
        return true;
      }

      run.step = step;
      if (run.inbox.length) dropQueue('the user wrote something');
      if (studio.history[studio.activeHistoryIndex]?.id !== expectedStep) dropQueue('the user changed something');
      let call = queue.shift();
      if (call) step--;
      else {
        run.phase = history.length ? 'Checking the edit' : 'Planning the edit';
        // Let the canvas settle, then take a picture of it
        await new Promise((r) => setTimeout(r, 50));
        for (let i = 0; i < (studio.layerEffectsWaiting ? 240 : 40) && !signal.aborted && !studio.exportReady(); i++)
          await new Promise((r) => setTimeout(r, 50));
        if (signal.aborted) return true;

        // An intervening manual edit establishes a new rollback boundary.
        const currentStep = studio.history[studio.activeHistoryIndex]?.id;
        if (currentStep !== expectedStep) checkpointId = expectedStep = currentStep;
        const revision = studio.historyRevision;
        const snapshots = studio.history;
        const selection = studio.selectedObjectId;
        const layer = studio.activeLayerId;
        const snapshotUrl = studio.getCanvasDataUrl?.('image/jpeg', 0.88, 0.85) ?? '';
        if (!snapshotUrl) {
          stopReason = 'Canvas preview unavailable. Check the current edit.';
          break;
        }

        // Keep the edited photo and the mask audit in the same coordinate system.
        keepMask = run.keepEdges || /keep the current mask exactly as it is/i.test(userGoal);
        keepPanel = keepMask || (!!studio.selectedObject?.panelSelection && !requestsCorrection(userGoal));
        const masked =
          (checksMask(history.at(-1)) || requestsCorrection(userGoal)) &&
          !keepPanel &&
          studio.selectedObject?.maskDataUrl
            ? studio.selectedObject
            : null;
        view = lookAt ?? FULL_VIEW;
        if (!lookAt && masked) {
          const { box } = masked,
            cr = studio.contentRect;
          const x0 = (box.x - cr.x) / cr.w,
            y0 = (box.y - cr.y) / cr.h;
          view = viewAround({ x0, y0, x1: x0 + box.w / cr.w, y1: y0 + box.h / cr.h });
        }
        firstPicture ||= snapshotUrl;
        const review = compare && !lookAt ? await beforeAndAfter(firstPicture, snapshotUrl) : null;
        compare = false;
        const rubylithUrl = !review && (masked || lookAt) ? await renderRubylithMaskAuditUrl(masked, view) : null;
        if (!rubylithUrl) view = FULL_VIEW;
        lookAt = null;

        if (signal.aborted) return true;
        const lastAction = history[history.length - 1]?.action ?? '';
        aiCursor.setThought(
          step === 1
            ? 'Inspecting photo & planning…'
            : rubylithUrl
              ? 'Checking the edges up close…'
              : lastAction === 'place_surface_graphic' || lastAction === 'place_surface_text'
                ? 'Checking surface visibility & blend…'
                : 'Inspecting updated canvas…',
        );

        scoped = layerScope.layer;
        const preview =
          !review && !rubylithUrl && scoped?.kind === 'cutout' && !requestsWholePhoto(direction)
            ? await isolatedPreview(scoped)
            : null;
        if (signal.aborted) return true;
        if (scoped?.id !== layerScope.layer?.id) continue;
        refs.sync(documentParts());
        const map = review || rubylithUrl || preview ? null : await workspaceMap(refs);
        if (signal.aborted) return true;
        const news = run.inbox;
        const decision: AgentDecision | null = await askAgent({
          canvas: snapshotUrl,
          second: review ?? preview ?? rubylithUrl ?? map,
          careful: !hurry && (Boolean(review || rubylithUrl) || history.at(-1)?.ok === false || (step === 1 && !map)),
          text: turnText({
            goal: userGoal,
            turn: step,
            of: MAX_TURNS,
            state: {
              ...captureStudioState(refs),
              selectionOrigin: !studio.selectedObjectId
                ? 'nothing selected'
                : studio.selectedObjectId !== selectedAtStart
                  ? 'made by you for this request'
                  : leftOver
                    ? 'left over from an earlier request of yours'
                    : 'selected by the user',
            },
            plan,
            steps: history,
            earlier: talk.text((t) => refs.hideIds(t)),
            hideIds: (t) => refs.hideIds(t),
            messages: news,
            waiting: talk.waiting.map((w) => w.text),
            shown: ideaStore.shownText(),
            second: review
              ? 'IMAGE 2 is the whole photo BEFORE this request and NOW. Check that every part of the request is there, nothing else changed, and there are no leftovers, hard edges or patches. Fix what is wrong, or finish.'
              : preview
                ? `IMAGE 2 shows only layer ${refs.ref(scoped?.id)} before transforms and filters, on neutral gray. Use this to identify its subject. IMAGE 1 is the composite.`
                : rubylithUrl
                  ? closeUpText(view, !!studio.selectedObject?.maskDataUrl)
                  : map
                    ? 'IMAGE 2 is the MAP: the uncropped photo with each mask outlined in colour and named, each layer in a dashed box with its name, and below it each layer by itself, topmost first.'
                    : '',
          }),
        });
        if (signal.aborted) return true;

        // Do not execute a decision made before another message or a manual workspace change.
        if (
          run.inbox !== news ||
          snapshots !== studio.history ||
          revision !== studio.historyRevision ||
          selection !== studio.selectedObjectId ||
          scoped?.id !== layerScope.layer?.id ||
          layer !== studio.activeLayerId
        ) {
          if (run.inbox !== news) step--;
          continue;
        }
        if (!decision && !askedAgain && (!agentRequestError() || agentWasLate())) {
          // An answer that makes no sense, or none in time, is rare. The next one is usually fine
          askedAgain = hurry = true;
          step--;
          continue;
        }
        hurry = false;
        if (!decision) {
          if (!history.length && !redirected) {
            if (agentRequestError()) studio.showToast(agentRequestError(), 'error', 6000);
            return false;
          }
          stopReason =
            agentRequestError() || 'The AI gave no clear answer after the last edit. What was done so far stays.';
          break;
        }
        if (news.length) {
          run.take();
          const later = news.filter((m) => decision.followUps[m.id] === 'after');
          if (later.length) talk.waiting = [...talk.waiting, ...later];
          const now = news.filter((m) => !later.includes(m));
          if (now.length) {
            for (const m of now) entry.heard(m.text);
            direction = now.map((m) => m.text).join('\n');
            userGoal += '\nUpdated user direction: ' + direction;
            copying = corrected = remindedOfPlan = compared = false;
            pictures.reset();
            redirected = true;
            lastCallSig = '';
          }
        }
        if (decision.plan) {
          pictures.planned(decision.plan);
          setPlan(decision.plan);
        }
        decided = decision;
        if (decision.suggestions.length) ideas = decision.suggestions;
        if (decision.reply) closing = decision.reply;
        [call, ...queue] = decision.calls;
      }
      const thought = decided!.thought;
      const decision = { ...call!, thought, done: decided!.done && !queue.length };
      const note = (ok: boolean, summary: string, args = decision.args, extra: Partial<AgentStep> = {}) => {
        history.push({ step, thought, action: decision.action, args, ok, summary, ...extra });
        if (!ok) dropQueue('the call before failed');
      };
      if (history.length >= MAX_FAILURES && history.slice(-MAX_FAILURES).every((h) => !h.ok)) {
        stopReason = plainReason(history.at(-1)!.summary);
        break;
      }
      refs.sync(documentParts());
      const named = refs.resolve(decision.args);
      if ('error' in named) {
        note(false, named.error);
        continue;
      }
      decision.args = named.args;
      if (typeof decision.args.maskId === 'string' && USES_MASK.has(decision.action)) {
        activateMask(decision.args.maskId);
        delete decision.args.maskId;
        if (decision.action === 'apply_effect') decision.args.target ??= 'object';
      }

      if (
        decision.action === 'preview_looks' ||
        (decision.action === 'open_openui_panel' && decision.args.panel === 'looks')
      ) {
        aiCursor.endRun(run);
        entry.answer(closing || 'Pick a look to put it on the photo.');
        const program = previewProgram(decision.args.looks, localLooks);
        await streamProgram(validPanel(program) ? program : localLooks, 0);
        return true;
      }
      if (decision.action === 'manual_heal') {
        aiCursor.endRun(run);
        studio.selectedObjectId = null;
        studio.retouchBrush.mode = 'heal';
        studio.retouchSourcePin = null;
        studio.activeTool = 'retouch';
        studio.showToast('Click a blemish to heal. Use [ and ] to resize the brush.', 'info', 4000);
        entry.answer(closing || 'The healing brush is ready. Click a blemish to remove it.');
        return true;
      }
      if (decision.action === 'request_controls') {
        aiCursor.endRun(run);
        entry.answer(closing || 'Here are controls for that.');
        await generateOpenUIConsole(userGoal);
        return true;
      }
      if (decision.action === 'answer') {
        const text = String(decision.args.text ?? '').trim() || closing;
        if (!text) {
          note(false, 'Give the text of your answer.');
          continue;
        }
        aiCursor.endRun(run);
        aiCursor.finishSession('', 100);
        chat.tell(entry, text.slice(0, 600));
        if (ideas.length) showIdeas(ideas);
        return true;
      }
      if (decision.action === 'ask_user') {
        const question = String(decision.args.question ?? '').trim();
        const options = (Array.isArray(decision.args.options) ? decision.args.options : [])
          .filter((o) => typeof o === 'string' && !!o.trim())
          .slice(0, 4) as string[];
        if (!question || options.length < 2 || questions >= MAX_QUESTIONS) {
          note(
            false,
            questions >= MAX_QUESTIONS
              ? 'You asked enough. Decide yourself now and say in your reply what you assumed.'
              : 'Give a question and two to four options.',
          );
          continue;
        }
        questions++;
        run.phase = 'Waiting for your answer';
        aiCursor.setThought('');
        entry.asked(question);
        const said = await askUser(question, options);
        if (signal.aborted) return true;
        if (!said) {
          stopReason = history.some((h) => h.ok && !NO_EDIT.has(h.action))
            ? 'No answer, so I stopped here.'
            : 'No answer, so nothing was changed.';
          break;
        }
        entry.heard(said);
        note(true, `You asked "${question}". The user answered: "${said}". Go on with that.`);
        dropQueue('the answer may change them');
        lastCallSig = '';
        continue;
      }
      Object.assign(
        decision,
        resolveEditAction(decision.action, decision.args, userGoal, Boolean(studio.selectedObjectId)),
      );
      if (
        scoped?.kind === 'cutout' &&
        !requestsWholePhoto(direction) &&
        decision.action === 'generative_image_edit' &&
        decision.args.wholePhoto !== true
      )
        decision.args.layerId ??= scoped.id;
      if (decision.action === 'finish') {
        // "Never mind" leaves nothing to do, and that is no failure
        if (redirected && closing && history.every((h) => NO_EDIT.has(h.action))) {
          aiCursor.endRun(run);
          aiCursor.finishSession('', 100);
          chat.tell(entry, closing);
          return true;
        }
        if (!history.length) {
          stopReason = 'No changes made. Try a more specific direction.';
          break;
        }
        if (history.every((h) => NO_EDIT.has(h.action))) {
          stopReason = 'No changes made. Try a more specific direction.';
          break;
        }
        if (!history.some((h) => h.ok && !h.repeat && !NO_EDIT.has(h.action))) {
          stopReason = plainReason(history[history.length - 1].summary);
          break;
        }
        if (openItems(plan).length && !remindedOfPlan) {
          remindedOfPlan = true;
          note(
            false,
            `Not finished yet. Still open in your plan: ${openItems(plan)
              .map((p) => p.text)
              .join(
                '; ',
              )}. Do them, or send the plan with them marked done (if you see them in the picture) or skipped, and finish.`,
            {},
          );
          continue;
        }
        // One look at before and after, when there was more than one edit to get wrong
        if (!compared && history.filter((h) => h.ok && !h.repeat && changesPicture(h.action)).length > 1) {
          compared = compare = true;
          note(true, 'Compare BEFORE and NOW in IMAGE 2 once more, then finish or correct.', {}, { repeat: true });
          continue;
        }
        completed = true;
        if (!closing && typeof decision.args.summary === 'string') closing = decision.args.summary.trim().slice(0, 300);
        const f = String(decision.args.openuiFocus ?? '');
        if (['layer', 'mask', 'photo', 'export', 'panel', 'none'].includes(f)) {
          focus = f as typeof focus;
        }
        break;
      }

      if (signal.aborted) return true;
      if (decision.action === 'gradient_recolor') {
        const stops = gradientStops(userGoal);
        if (!plan.length && history.some((h) => h.ok && h.action === 'gradient_recolor')) {
          completed = true;
          break;
        }
        if (stops && (!decision.args.color || !decision.args.color2)) Object.assign(decision.args, stops);
        if (studio.selectedObjectId && !requestsWholePhoto(userGoal) && decision.args.target !== 'outside') {
          decision.args.target = 'selection';
        }
      }
      if (
        decision.action === 'remove_photo_background' &&
        scoped?.kind === 'cutout' &&
        !requestsWholePhoto(direction)
      ) {
        decision.action = 'mask_layer_subject';
        decision.args.layerId = scoped.id;
      }
      const removingBackground =
        decision.action === 'mask_layer_subject' || decision.action === 'remove_photo_background';
      if (removingBackground && pictures.spent && !plan.length) {
        stopReason = 'Stopped before another image request. Check the last edit.';
        break;
      }
      const generates = ['generative_image_edit', 'add_object', 'place_surface_graphic'].includes(decision.action);
      // A rephrased prompt or a different generation tool still costs another image call.
      if (generates && !pictures.allows(plan)) {
        if (moreToDo()) {
          note(
            false,
            'Nothing was done: this item already had its generated picture. Adjust that layer with other tools, or go on with the next item of the plan.',
          );
          continue;
        }
        stopReason = 'Stopped before another image request. Check the last edit.';
        break;
      }
      if (copying && (generates || decision.action === 'copy_object') && requestsObjectCopy(direction)) {
        stopReason = 'The copy is already on its own layer. Adjust its placement with Move.';
        break;
      }
      if (generates && (copying || requestsObjectCopy(direction))) {
        if (corrected) {
          stopReason = 'Select the original object and ask to copy it again.';
          break;
        }
        corrected = true;
        note(false, 'Skipped generation. Use copy_object with the original target or layerId and the destination.', {});
        continue;
      }
      if (['generative_image_edit', 'add_object'].includes(decision.action) && !studio.hasImageModelConfigured) {
        if (moreToDo()) {
          note(false, 'Nothing was done: there is no image model. Mark this item skipped and go on with the others.');
          continue;
        }
        stopReason =
          studio.settings.imageEngine === 'off'
            ? 'This edit needs the image model, which is off in Preferences.'
            : 'This edit needs an AI that makes pictures. Add one in Preferences.';
        break;
      }
      if (
        keepPanel &&
        ((decision.action === 'copy_object' && !decision.args.layerId && !!decision.args.target) ||
          changesMask(decision.action, decision.args) ||
          (decision.action === 'manage_mask' &&
            !['select', 'rename', 'duplicate', 'adjust'].includes(String(decision.args.action))) ||
          (keepMask && ['mask_object', 'draw_mask', 'mask_by_color'].includes(decision.action)))
      ) {
        // An audit can report a problem, but cannot overwrite the user's panel.
        if (history.some((entry) => entry.ok && entry.action === 'edit_selected_mask')) {
          stopReason = 'Color applied. Check the panel edges before continuing.';
          break;
        }
        note(false, 'Keep the panel mask intact. Apply the requested color with edit_selected_mask or finish.');
        continue;
      }
      if (!requestsWholePhoto(userGoal) && studio.selectedObjectId) {
        if (decision.action === 'generative_image_edit') decision.args.mode ??= 'inpaint';
        if (decision.action === 'set_photo_adjustments' && decision.args.wholePhoto !== true) {
          note(
            false,
            'Nothing was done: something is selected. For the selected area use adjustment_layer or edit_selected_mask. If the request is about the whole picture, repeat this with "wholePhoto":true.',
          );
          continue;
        }
        if (decision.action === 'apply_effect' && !decision.args.layerId) decision.args.target ??= 'object';
      }
      if (PLACED.has(decision.action)) {
        const inView = decision.args.frame === 'view';
        if (
          !inView &&
          decision.args.frame !== 'photo' &&
          !isFull(view) &&
          JSON.stringify(decision.args).match(/"(x|x0|points|strokes)"/)
        ) {
          note(
            false,
            'Nothing was done: say whose coordinates these are. Repeat the call with "frame":"view" if you read them from IMAGE 2, or "frame":"photo" for IMAGE 1.',
            {},
          );
          // the same close-up again, so the positions still fit
          lookAt = view;
          continue;
        }
        decision.args = viewToPhoto(decision.action, decision.args, inView ? view : FULL_VIEW);
      }
      if (decision.action === 'look_closer') {
        const box = readBox(decision.args);
        lookAt = box && viewAround(box, 0.04);
        note(!!box, box ? 'Enlarged in IMAGE 2.' : 'Give x0, y0, x1, y1');
        dropQueue('you asked to look first');
        continue;
      }
      const callSig = `${decision.action}:${JSON.stringify(decision.args)}`;
      if (callSig === lastCallSig) {
        // Say so and let it think again. A second repeat means it has nothing to add.
        if (repeated) {
          const before = history.filter((h) => !h.repeat && !NO_EDIT.has(h.action)).at(-1);
          completed = Boolean(before?.ok);
          if (!completed)
            stopReason = before ? plainReason(before.summary) : 'No changes made. Try a more specific direction.';
          break;
        }
        repeated = true;
        note(
          history.at(-1)?.ok ?? false,
          'Skipped: this exact call was already made and its result is in the picture. If the request is fulfilled, finish. Otherwise change the settings, the target or the tool.',
          decision.args,
          { repeat: true },
        );
        dropQueue('the call before was a repeat');
        continue;
      }
      repeated = false;
      lastCallSig = callSig;
      const before = VISUAL.has(decision.action) ? await takeLook() : null;

      run.phase = currentItem(plan)?.text ?? thought.slice(0, 68);
      aiCursor.setThought(currentItem(plan)?.text ?? thought.slice(0, 68));
      if (generates) pictures.spend(plan);
      if (decision.action === 'copy_object') copying = true;
      const res = await executeStudioTool(decision.action, decision.args, {
        signal,
        thought: decision.thought,
        checkpointId,
        batchIds,
      });
      expectedStep = studio.history[studio.activeHistoryIndex]?.id;
      if (signal.aborted) return true;
      const change =
        before && res.ok
          ? compareLooks(
              before,
              await takeLook(),
              decision.action === 'fill_color' ||
                decision.action === 'gradient_recolor' ||
                (decision.action === 'edit_selected_mask' && !!decision.args.tintHex),
            )
          : null;
      if (change) {
        res.summary = change.seen
          ? `${res.summary} ${change.note}`
          : `NO VISIBLE CHANGE. ${res.summary} ${change.note} Undo it with history_action and use a different kind of tool.`;
        res.ok = change.seen;
      }

      if (signal.aborted) return true;
      if (res.focusHint) focus = res.focusHint;

      note(res.ok, res.summary);
      if (needsLook(decision.action, decision.args)) dropQueue('this has to be looked at first');
      if (decision.action === 'look_up') dropQueue('you asked to read this first');

      if (signal.aborted) return true;
      if (run.inbox.length) continue;

      if (removingBackground || (decision.action === 'generative_image_edit' && decision.args.layerId)) {
        if (!res.ok && !moreToDo()) {
          stopReason = plainReason(res.summary);
          break;
        }
        if (res.ok && !moreToDo() && (decision.done || removingBackground)) {
          completed = true;
          break;
        }
      }
      if (!res.ok && !moreToDo() && (generates || decision.action === 'copy_object')) {
        stopReason = plainReason(res.summary);
        break;
      }

      // The agent said this would be all, and the pixels show that it worked
      if (
        decision.done &&
        res.ok &&
        !moreToDo() &&
        FINAL.has(decision.action) &&
        (change?.seen || decision.action === 'history_action')
      ) {
        completed = true;
        break;
      }

      // Immediate terminal actions that don't need another visual review turn
      if (
        res.ok &&
        !moreToDo() &&
        (decision.action === 'batch_sync' || decision.action === 'export_file' || OPENS.includes(decision.action))
      ) {
        completed = true;
        break;
      }
    }

    if (signal.aborted) return true;

    aiCursor.endRun(run);
    if (!completed) {
      aiCursor.finishSession('Check the edit', 1200);
      chat.tell(entry, stopReason, 'failed');
      return true;
    }

    aiCursor.finishSession('Done', 650);
    const last = history.filter((h) => !NO_EDIT.has(h.action) && !h.repeat).at(-1);
    if (last?.ok && ['sample_pixel', 'batch_sync', 'history_action'].includes(last.action))
      studio.showToast(last.summary, 'success', 4000);
    else if (closing) chat.tell(entry, closing);
    if (closing) entry.answer(closing);
    // Keep the live mask controls, including the exact chosen color, ready for handoff.
    const keepControls =
      [...OPENS, 'export_file', 'batch_sync', 'history_action', 'sample_pixel'].includes(last?.action ?? '') ||
      (last?.ok && last.action === 'adjust_layer') ||
      history.some((h) => h.ok && h.action === 'gradient_recolor') ||
      (studio.selectedObject &&
        studio.openuiResponse.includes('MaskReviewCard(') &&
        (focus === 'mask' || last?.action === 'edit_selected_mask' || last?.action === 'mask_object')) ||
      (focus === 'photo' &&
        history.every((h) => h.action === 'set_photo_adjustments') &&
        studio.openuiResponse.includes('ToneSlider('));
    if (!keepControls) await showFinishedControls(userGoal, focus, history);
    // What was opened for the user stays as it is
    const opened = [...OPENS, 'export_file', 'batch_sync'].includes(last?.action ?? '');
    if (!opened && focus !== 'export' && focus !== 'panel') {
      if (ideas.length) showIdeas(ideas);
      else void bringIdeas(`The user asked: "${userGoal}". It was just done: ${closing || last?.summary || ''}`);
    }
    return true;
  } catch (error) {
    if (!signal.aborted) {
      console.warn('Studio edit interrupted', error);
      studio.showToast('Editing interrupted. Check the current canvas.', 'info', 4200);
    }
    return true;
  } finally {
    // What it never got to read is a request of its own now
    const unread = run.take();
    if (unread.length) talk.waiting = [...unread, ...talk.waiting];
    if (agentRequestError()) talk.paused = true;
    entry.facts = [...entry.facts, ...factsOf(history)];
    if (signal.aborted)
      entry.answer(
        history.some((h) => h.ok && !NO_EDIT.has(h.action)) ? 'Stopped. What was done so far stays.' : 'Stopped.',
        'stopped',
      );
    if (aiCursor.run === run) {
      if (signal.aborted) aiCursor.stop();
      else aiCursor.endRun(run);
    }
    if (!signal.aborted && !aiCursor.run) {
      aiCursor.clearTrail();
      if (studio.activeTool === 'pen') studio.activeTool = 'select';
      if (aiCursor.active) aiCursor.finishSession();
    }
  }
}
