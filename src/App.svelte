<script lang="ts">
  import EditorMenu from './lib/components/shell/EditorMenu.svelte';
  import ActionsPanel from './lib/components/panels/ActionsPanel.svelte';
  import ShapeToolOptions from './lib/components/controls/ShapeToolOptions.svelte';
  import ColorRangeDialog from './lib/components/dialogs/ColorRangeDialog.svelte';
  import DocumentSizeDialog from './lib/components/dialogs/DocumentSizeDialog.svelte';
  import InfoPanel from './lib/components/panels/InfoPanel.svelte';
  import MergeDialog from './lib/components/dialogs/MergeDialog.svelte';
  import { saveAsPsd } from './lib/io/psd';
  import { samplers } from './lib/canvas/samplers.svelte';
  import { historyBrush, sourceStep } from './lib/retouch/historyBrush.svelte';
  import { puppet, applyPuppet, finishPuppet, cancelPuppet, startPuppet } from './lib/layers/puppet.svelte';
  import { sizeDialog } from './lib/canvas/sizeDialog.svelte';
  import {
    perspectiveCrop,
    startPerspectiveCrop,
    cancelPerspectiveCrop,
    finishPerspectiveCrop,
  } from './lib/canvas/perspectiveCrop.svelte';
  import { openColorRange } from './lib/selection/colorRange.svelte';
  import { actions } from './lib/actions/actions.svelte';
  import { WARP_PRESETS, type WarpPreset } from './lib/layers/freeTransform';
  import { LIQUIFY_MODES } from './lib/retouch/liquify';
  import { pickSelectShape } from './lib/selection/masks';
  import { selectAll, deselect, SHAPE_LABEL, type SelectShape } from './lib/selection/classicSelect';
  import { reapplySurfaceTextLayer } from './lib/text/surfaceText';
  import { refreshSelectionPanel } from './lib/ai/panels';
  import { onMount, tick } from 'svelte';
  import {
    executeModelPass,
    runIdea,
    handleUserIntent,
    hydrateEnvironment,
    isTauriRuntime,
    openPanelConsole,
    openToolConsole,
    selectObjectAndStreamUI,
    streamBuiltinConsole,
  } from './lib/ai';
  import {
    closeActiveDocument,
    isVibegraphProjectFile,
    isSupportedImageFile,
    loadProjectFromFile,
    saveProjectToDisk,
  } from './lib/io/projectFile';
  import { defaultTransform, studio, type ActiveTool } from './lib/studio.svelte';
  import { MAX_ZOOM } from './lib/render/sharpSize';
  import { RAW_ACCEPT, canDecodeRaw, isRawFile } from './lib/io/rawImport';
  import GrabBar from './lib/components/canvas/GrabBar.svelte';
  import { useMagicGrab } from './lib/grab/grabTool';
  import ScopeBar from './lib/components/panels/ScopeBar.svelte';
  import { placeImages } from './lib/layers/placeImage';
  import {
    addPhotos,
    addProject,
    clearFilmstrip,
    closeDocument,
    copySettings,
    cycleDocument,
    filmstrip,
    pasteSettings,
    setFlag,
    setRating,
    step,
  } from './lib/batch/filmstrip.svelte';
  import DocumentTabs from './lib/components/shell/DocumentTabs.svelte';
  import { resolveKey, shortcutLetter } from './lib/shortcuts';
  import RecoveryDialog from './lib/components/dialogs/RecoveryDialog.svelte';
  import UnsavedDialog from './lib/components/dialogs/UnsavedDialog.svelte';
  import { startAutosave } from './lib/io/autosave.svelte';
  import { guardClosing } from './lib/io/closeApp.svelte';
  import AppMenu from './lib/components/shell/AppMenu.svelte';
  import ToolRail from './lib/components/shell/ToolRail.svelte';
  import NewDocumentDialog from './lib/components/dialogs/NewDocumentDialog.svelte';
  import Filmstrip from './lib/components/shell/Filmstrip.svelte';
  import BatchExportDialog from './lib/components/dialogs/BatchExportDialog.svelte';
  import PhotoCanvas from './lib/components/canvas/PhotoCanvas.svelte';
  import LegalDialog from './lib/components/dialogs/LegalDialog.svelte';
  import SettingsModal from './lib/components/dialogs/SettingsModal.svelte';
  import ExportModal from './lib/components/dialogs/ExportModal.svelte';
  import WikiBrowser from './lib/components/wiki/WikiBrowser.svelte';
  import WikiPage from './lib/components/wiki/WikiPage.svelte';
  import { groupOf, wikiEntries, wikiEntry } from './lib/wiki';
  import HistoryPanel from './lib/components/panels/HistoryPanel.svelte';
  import MasksPanel from './lib/components/panels/MasksPanel.svelte';
  import PresetsPanel from './lib/components/panels/PresetsPanel.svelte';
  import RetouchPanel from './lib/components/panels/RetouchPanel.svelte';
  import TextPanel from './lib/components/panels/TextPanel.svelte';
  import AiThread from './lib/components/ai/AiThread.svelte';
  import AiPromptBar from './lib/components/ai/AiPromptBar.svelte';
  import AiCursor from './lib/components/ai/AiCursor.svelte';
  import TourOverlay from './lib/components/TourOverlay.svelte';
  import { restoreKeys } from './lib/ai/keyStore';
  import LayersDock from './lib/components/panels/LayersDock.svelte';
  import PaintOptions from './lib/components/controls/PaintOptions.svelte';
  import ScrubValue from './lib/components/controls/ScrubValue.svelte';
  import { paint } from './lib/paint/paintBrush.svelte';

  let layersOpen = $state(true);
  let sidePanel = $state<'edit' | 'history' | 'masks' | 'retouch' | 'presets' | 'text'>('edit');
  let docked = $derived(studio.wikiOpen || sidePanel !== 'edit');
  let topTabEl: HTMLDivElement | undefined = $state();
  let topTabIndicator = $state<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });

  $effect(() => {
    const activeKey = studio.wikiOpen ? 'effects' : sidePanel === 'history' ? 'history' : null;
    void tick().then(() => {
      if (!activeKey) {
        topTabIndicator = { ...topTabIndicator, visible: false };
        return;
      }
      const btn = topTabEl?.querySelector<HTMLButtonElement>(`[data-top-tab="${activeKey}"]`);
      if (!btn) return;
      topTabIndicator = { left: btn.offsetLeft, width: btn.offsetWidth, visible: true };
    });
  });
  const WIKI_SECTION_NOUN: Record<string, string> = {
    tools: 'Tool',
    sliders: 'Slider',
    presets: 'Preset',
    features: 'Feature',
  };
  const wikiAll = wikiEntries();
  let activeWikiEntry = $derived(wikiEntry(studio.wikiEntryId));
  let activeWikiGroup = $derived(activeWikiEntry ? groupOf(activeWikiEntry.group) : undefined);
  let activeWikiIndex = $derived(activeWikiEntry ? wikiAll.findIndex((e) => e.id === activeWikiEntry!.id) : -1);
  function goWiki(delta: number) {
    if (activeWikiIndex < 0) return;
    studio.wikiEntryId = wikiAll[(activeWikiIndex + delta + wikiAll.length) % wikiAll.length].id;
  }
  let runtimeBadge = $state<'Tauri' | 'Web'>('Web');
  let dragDepth = $state(0);
  /** Files are held over the open photo: dropping them adds layers instead of opening them. */
  let dropAsLayer = $state(false);
  /** Something from this window is being dragged (a thumbnail, say), not a file. */
  let ownDrag = false;
  let fileInputEl: HTMLInputElement;
  let sidebarWidth = $state(
    Math.max(380, Math.min(640, Number(localStorage.getItem('vibegraph.sidebarWidth')) || 380)),
  );
  let resizingSidebar = $state(false);

  function startSidebarResize(e: PointerEvent) {
    e.preventDefault();
    resizingSidebar = true;
  }

  function onSidebarResizeMove(e: PointerEvent) {
    if (!resizingSidebar) return;
    const maxW = Math.min(640, Math.max(380, window.innerWidth - 320));
    sidebarWidth = Math.max(380, Math.min(maxW, Math.round(window.innerWidth - e.clientX)));
  }

  function stopSidebarResize() {
    if (!resizingSidebar) return;
    resizingSidebar = false;
    try {
      localStorage.setItem('vibegraph.sidebarWidth', String(sidebarWidth));
    } catch {
      /* ignore */
    }
  }

  let windowMaximized = $state(false);

  /** Custom title-bar buttons (the native title bar is hidden in the desktop app). */
  async function windowAction(action: 'minimize' | 'maximize' | 'close') {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    if (action === 'minimize') await win.minimize();
    else if (action === 'close') await win.close();
    else {
      await win.toggleMaximize();
      windowMaximized = await win.isMaximized();
    }
  }

  onMount(async () => {
    runtimeBadge = isTauriRuntime() ? 'Tauri' : 'Web';
    if (runtimeBadge === 'Tauri') {
      void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow();
        windowMaximized = await win.isMaximized();
        void win.onResized(async () => (windowMaximized = await win.isMaximized()));
      });
    }
    void guardClosing();
    void startAutosave();
    studio.runModelAction = executeModelPass;
    studio.refreshSelectionPanel = refreshSelectionPanel;
    studio.selectObjectAndStreamUI = selectObjectAndStreamUI;
    studio.runIdea = runIdea;
    studio.runDirectEdit = handleUserIntent;
    studio.openTool = async (tool, target) => {
      await openToolConsole(tool, target);
    };
    studio.openSidePanel = (id) => {
      sidePanel = id;
      if (id !== 'edit') studio.wikiOpen = false;
    };
    studio.openPanel = async (id) => {
      await openPanelConsole(id);
    };
    studio.openFilePicker = () => fileInputEl?.click();
    studio.saveProject = saveProjectToDisk;
    await hydrateEnvironment();
    await restoreKeys();
    await selectObjectAndStreamUI(null);
  });

  /**
   * Opens dropped / picked files. A .vibegraph project replaces everything; photos (JPG, PNG, WebP,
   * camera RAW) are added to the filmstrip, and the first new one opens.
   */
  async function handleIncomingFiles(files: File[]) {
    const project = files.find(isVibegraphProjectFile);
    if (project) {
      // a project opens as one more document; the open ones stay
      if (!filmstrip.items.length && studio.hasImage) {
        // a photo open outside the filmstrip: replace it, as before
        clearFilmstrip();
        await loadProjectFromFile(project);
      } else await addProject(project);
      return;
    }
    // RAW first: some RAW types report an image/* MIME type the browser can't actually decode
    const photos = files.filter((f) => isRawFile(f) || isSupportedImageFile(f));
    const raws = photos.filter(isRawFile);
    if (raws.length && !canDecodeRaw()) {
      studio.showToast('RAW files open in the Vibegraph desktop app only', 'error', 3200);
    }
    const usable = photos.filter((f) => !isRawFile(f) || canDecodeRaw());
    if (usable.length === 0) {
      if (!raws.length)
        studio.showToast(
          'Unsupported file — drop a photo (JPG, PNG, WebP, PSD or camera RAW) or a .vibegraph project',
          'error',
          2800,
        );
      return;
    }
    await addPhotos(usable);
  }

  async function handleFileUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length) await handleIncomingFiles(files);
  }

  function hasDraggedFiles(e: DragEvent): boolean {
    const types = Array.from(e.dataTransfer?.types ?? []);
    return types.includes('Files') && !ownDrag;
  }

  const overPhoto = (e: DragEvent) =>
    studio.hasImage && !studio.wikiOpen && e.target instanceof Element && !!e.target.closest('[data-photo-area]');
  /** Photoshop files, RAWs and projects hold more than one picture: those always open on their own. */
  const canBeLayer = (f: File) =>
    isSupportedImageFile(f) && !isRawFile(f) && !/\.ps[db]$/i.test(f.name) && !/photoshop/i.test(f.type);

  function onWindowDragEnter(e: DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
  }

  function onWindowDragOver(e: DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    dropAsLayer = overPhoto(e);
  }

  function onWindowDragLeave(e: DragEvent) {
    if (!hasDraggedFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
  }

  async function onWindowDrop(e: DragEvent) {
    dragDepth = 0;
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (!files.length || ownDrag) return;
    e.preventDefault();
    if (overPhoto(e) && files.every(canBeLayer)) await placeImages(files, { x: e.clientX, y: e.clientY });
    else await handleIncomingFiles(files);
  }

  async function onWindowPaste(e: ClipboardEvent) {
    // Text goes into the field being typed in. A picture can't, so it goes onto the photo from there too.
    const el = document.activeElement as HTMLElement | null;
    const typing = el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable;
    if (typing && e.clipboardData?.types.includes('text/plain')) return;

    let files = Array.from(e.clipboardData?.files ?? []).filter(isSupportedImageFile);
    if (!files.length) {
      files = Array.from(e.clipboardData?.items ?? [])
        .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter((f): f is File => !!f);
    }
    if (!files.length) return;
    e.preventDefault();
    if (studio.hasImage && files.every(canBeLayer)) await placeImages(files);
    else await handleIncomingFiles(files);
  }

  let lastClassicShape = $state<SelectShape>('rect');
  function setSelectShape(shape: 'ai' | SelectShape) {
    pickSelectShape(shape);
    if (shape === 'brush') {
      studio.showToast('Paint a mask, or into the selected one · Alt erases · [ ] size', 'info', 1800);
    } else if (shape === 'linear' || shape === 'radial') {
      studio.showToast('Drag on the photo · Shift adds · Alt subtracts', 'info', 1600);
    } else if (shape !== 'ai') {
      lastClassicShape = shape;
      studio.showToast(`${SHAPE_LABEL[shape]} · Shift adds · Alt subtracts · L next shape`, 'info', 1600);
    }
  }

  function applyCrop() {
    studio.pushSnapshot('Crop');
    studio.activeTool = 'select';
    studio.showToast('Crop applied', 'success', 1400);
  }

  async function selectTool(tool: ActiveTool) {
    studio.activeTool = tool;
    if (tool === 'crop') {
      await streamBuiltinConsole('crop');
    }
  }

  function onGlobalKeyDown(e: KeyboardEvent) {
    if (studio.settingsOpen || studio.legalOpen) return;
    if (studio.exportOpen) {
      if (e.key === 'Escape') studio.exportOpen = false;
      return;
    }
    if (filmstrip.newOpen) {
      if (e.key === 'Escape') filmstrip.newOpen = false;
      return;
    }
    const tag = (e.target as HTMLElement)?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'F8') {
      e.preventDefault();
      samplers.open = !samplers.open;
      return;
    }
    if (e.key === 'F1') {
      e.preventDefault();
      if (!studio.wikiOpen) sidePanel = 'edit';
      studio.wikiOpen = !studio.wikiOpen;
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      fileInputEl?.click();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void saveAsPsd();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void saveProjectToDisk();
      return;
    }
    // documents: Ctrl+N new, Ctrl+W close, Ctrl+Tab / Ctrl+PageDown next, Ctrl+Shift+Tab / Ctrl+PageUp previous
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n' && !isTyping) {
      e.preventDefault();
      filmstrip.newOpen = true;
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 'w' &&
      !isTyping &&
      studio.hasImage
    ) {
      e.preventDefault();
      if (filmstrip.activeId) closeDocument(filmstrip.activeId);
      else closeActiveDocument();
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      (e.key === 'Tab' || e.key === 'PageDown' || e.key === 'PageUp') &&
      filmstrip.items.length > 1
    ) {
      e.preventDefault();
      void cycleDocument(e.key === 'PageUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      if (studio.hasImage) studio.exportOpen = true;
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'd') &&
      !isTyping &&
      studio.hasImage
    ) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'a') {
        studio.activeTool = 'select';
        studio.showObjectOverlay = true;
        selectAll();
      } else deselect();
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      e.altKey &&
      !e.shiftKey &&
      (e.code === 'KeyC' || e.code === 'KeyI') &&
      !isTyping &&
      studio.hasImage
    ) {
      e.preventDefault();
      sizeDialog.open = e.code === 'KeyC' ? 'canvas' : 'image';
      return;
    }
    if (e.altKey && e.key === 'F9') {
      e.preventDefault();
      actions.open = !actions.open;
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'r' &&
      !isTyping &&
      studio.hasImage
    ) {
      e.preventDefault();
      studio.setRulers(!studio.showRulers);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === ';' || e.code === 'Semicolon') && !isTyping && studio.hasImage) {
      e.preventDefault();
      if (e.shiftKey) {
        studio.setSnap(!studio.snapEnabled);
        studio.showToast(studio.snapEnabled ? 'Snapping on' : 'Snapping off', 'info', 1000);
      } else studio.showGuides = !studio.showGuides;
      return;
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 't' &&
      !isTyping &&
      studio.hasImage
    ) {
      e.preventDefault();
      if (studio.activeTool === 'transform') studio.activeTool = 'select';
      else if (!studio.startFreeTransform())
        studio.showToast?.('Free Transform works on layers: add or pick an image layer first');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'x' && !isTyping && studio.hasImage) {
      e.preventDefault();
      studio.activeTool = studio.activeTool === 'liquify' ? 'select' : 'liquify';
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g' && !isTyping && studio.hasImage) {
      e.preventDefault();
      const cur = studio.activeLayer;
      if (e.altKey) {
        if (cur) studio.toggleClip(cur.id);
      } else if (e.shiftKey) {
        if (cur?.kind === 'group') studio.ungroupLayer(cur.id);
        else if (cur?.groupId) studio.ungroupLayer(cur.groupId);
      } else if (studio.layers.length) studio.groupLayers();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'i' && !isTyping) {
      e.preventDefault();
      studio.invertSelectedMask?.();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c' && !isTyping) {
      e.preventDefault();
      copySettings();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v' && !isTyping) {
      e.preventDefault();
      pasteSettings();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isTyping) {
      e.preventDefault();
      if (e.shiftKey) studio.redo();
      else studio.undo();
      return;
    }
    if (isTyping || studio.settingsOpen || studio.legalOpen || studio.exportOpen) return;

    if (studio.activeTool === 'crop' && !perspectiveCrop.active && studio.hasImage) {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyCrop();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        studio.activeTool = 'select';
        return;
      }
    }

    if (e.key === 'Escape' && studio.activeTool === 'move') {
      e.preventDefault();
      studio.activeTool = 'select';
      return;
    }

    const letter = shortcutLetter(e);
    const shortcut =
      e.shiftKey || e.ctrlKey || e.metaKey || e.altKey ? letter : resolveKey(letter, studio.settings.shortcuts);
    // Culling keys: arrows browse, 1-5 rate, P pick, X reject, U clear
    if (filmstrip.items.length > 1 && !studio.batchBusy && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const k = shortcut === letter ? letter : '';
      const canBrowse = studio.activeTool !== 'move' && studio.activeTool !== 'crop';
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && canBrowse) {
        e.preventDefault();
        void step(e.key === 'ArrowRight' ? 1 : -1);
        return;
      }
      if (k >= '1' && k <= '5' && k.length === 1) {
        setRating(Number(k));
        return;
      }
      if (k === 'p' || k === 'x' || k === 'u') {
        if (k === 'u') {
          setFlag(null);
        } else {
          setFlag(k === 'p' ? 'pick' : 'reject');
          // Lightroom's habit: after flagging, move on to the next photo
          if (e.shiftKey) void step(1);
        }
        return;
      }
    }

    if (!e.ctrlKey && !e.metaKey && !e.altKey && shortcut === 's' && studio.hasImage) {
      if (e.shiftKey) {
        const on = !studio.softProof.gamut;
        studio.setSoftProof({ gamut: on, enabled: true });
        studio.showToast(on ? "Gamut warning on: pink = can't be reproduced" : 'Gamut warning off', 'info', 1600);
      } else {
        studio.setSoftProof({ enabled: !studio.softProof.enabled });
      }
      return;
    }
    if (e.shiftKey && shortcut === 'j') {
      studio.showClipping = !studio.showClipping;
      studio.showToast(
        studio.showClipping ? 'Clipping warning on: red = pure white, blue = pure black' : 'Clipping warning off',
        'info',
        1600,
      );
      return;
    }
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && shortcut === 'q' && studio.hasImage) {
      studio.openSidePanel?.(!studio.wikiOpen && sidePanel === 'retouch' ? 'edit' : 'retouch');
      return;
    }
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && shortcut === 't' && studio.hasImage) {
      studio.openSidePanel?.(!studio.wikiOpen && sidePanel === 'text' ? 'edit' : 'text');
      return;
    }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && shortcut === 'p') {
      studio.openSidePanel?.(!studio.wikiOpen && sidePanel === 'presets' ? 'edit' : 'presets');
      return;
    }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && shortcut === 'm') {
      studio.openSidePanel?.(!studio.wikiOpen && sidePanel === 'masks' ? 'edit' : 'masks');
      return;
    }
    if (studio.activeTool === 'select' && !e.ctrlKey && !e.metaKey) {
      if (shortcut === 'o') {
        studio.showMaskOverlay = !studio.showMaskOverlay;
        return;
      }
      if (studio.selectShape === 'brush' && (e.key === '[' || e.key === ']')) {
        const f = e.key === ']' ? 1.15 : 1 / 1.15;
        studio.localBrush.size = Math.max(0.005, Math.min(0.3, studio.localBrush.size * f));
        return;
      }
    }

    if (e.key === '\\') {
      studio.peekOriginal = true;
    } else if (e.key === 'Tab' && studio.activeTool === 'select' && studio.selectedObjectId) {
      e.preventDefault();
      studio.cycleSelectedGranularity?.();
    } else if (shortcut === 'g' && e.shiftKey && studio.hasImage) {
      studio.activeTool = 'gradient';
    } else if (shortcut === 'u' && studio.hasImage) {
      // U: shape tool; pressing it again moves to the next shape
      const order = ['rect', 'ellipse', 'polygon', 'star', 'line', 'arrow'] as const;
      if (studio.activeTool === 'shape')
        studio.shapeTool.kind = order[(order.indexOf(studio.shapeTool.kind) + 1) % order.length];
      else studio.activeTool = 'shape';
    } else if ((shortcut === 'b' || shortcut === 'e') && !e.altKey && studio.hasImage) {
      // B: brush (again: brush ↔ pencil), E: eraser
      if (shortcut === 'e') paint.mode = 'eraser';
      else if (studio.activeTool === 'paint' && paint.mode === 'brush') paint.mode = 'pencil';
      else if (!(studio.activeTool !== 'paint' && paint.mode === 'pencil')) paint.mode = 'brush';
      studio.activeTool = 'paint';
    } else if (shortcut === 'x' && !e.shiftKey && studio.activeTool === 'paint') {
      [studio.fgColor, studio.bgColor] = [studio.bgColor, studio.fgColor];
    } else if (shortcut === 'd' && !e.shiftKey && studio.activeTool === 'paint') {
      studio.fgColor = '#000000';
      studio.bgColor = '#ffffff';
    } else if (shortcut === 'y' && studio.hasImage) {
      studio.activeTool = 'historyBrush';
    } else if (shortcut === 'p' && studio.hasImage) {
      studio.activeTool = 'pen';
    } else if (shortcut === 'k' && !e.ctrlKey && !e.metaKey && studio.hasImage) {
      studio.activeTool = 'bucket';
    } else if (shortcut === 'g') {
      useMagicGrab();
    } else if (shortcut === 'v' || shortcut === 'w') {
      studio.activeTool = 'select';
      studio.selectShape = 'ai';
      studio.showObjectOverlay = true;
    } else if (shortcut === 'l' && studio.hasImage) {
      // Classic selections: L picks the last shape used, pressing it again moves to the next
      const order = ['rect', 'ellipse', 'lasso', 'polygon', 'wand'] as const;
      const at = order.indexOf(studio.selectShape as (typeof order)[number]);
      const next = studio.activeTool === 'select' && at >= 0 ? order[(at + 1) % order.length] : lastClassicShape;
      setSelectShape(next);
    } else if (shortcut === 'c') {
      void selectTool('crop');
    } else if (shortcut === 'm') {
      if (studio.hasImage) setSelectShape('brush');
    } else if (shortcut === 'i') {
      studio.activeTool = 'eyedropper';
    } else if (shortcut === 'h') {
      studio.activeTool = 'hand';
    } else if (shortcut === 'j') {
      // Spot Healing (Photoshop's J): heal the selected mask
      void studio.healMaskedArea?.();
    } else if (shortcut === 'a') {
      studio.runAutoTone?.();
    } else if (e.key === '0') {
      studio.resetZoom();
    }
  }

  function onGlobalKeyUp(e: KeyboardEvent) {
    if (e.key === '\\') {
      studio.peekOriginal = false;
    }
  }
  // Free Transform warp preset in the options strip
  let warpBendKind = $state<WarpPreset | null>(null);
  let warpBend = $state(50);
</script>

<EditorMenu />
<svelte:window
  onkeydown={onGlobalKeyDown}
  onkeyup={onGlobalKeyUp}
  onpointermove={onSidebarResizeMove}
  onpointerup={stopSidebarResize}
  ondragenter={onWindowDragEnter}
  ondragover={onWindowDragOver}
  ondragleave={onWindowDragLeave}
  ondrop={onWindowDrop}
  ondragstart={() => (ownDrag = true)}
  ondragend={() => {
    ownDrag = false;
    dragDepth = 0;
  }}
  onpaste={onWindowPaste}
/>

<input
  bind:this={fileInputEl}
  type="file"
  multiple
  accept="image/*,.vibegraph,.vibergraph,.psd,.psb,{RAW_ACCEPT}"
  onchange={handleFileUpload}
  class="hidden"
/>

<div
  class="h-screen w-screen flex flex-col bg-[#111113] text-[#e8e8ec] overflow-hidden select-none {resizingSidebar
    ? 'cursor-ew-resize'
    : ''}"
  style="--sidebar-w: min({sidebarWidth}px, calc(100vw - {docked ? 540 : 320}px));"
>
  <!-- Top bar, and the window's title bar in the desktop app -->
  <header
    data-tauri-drag-region
    class="shrink-0 h-10 border-b border-[#242429] bg-[#141417] pl-2.5 pr-0 flex items-center justify-between z-50 select-none"
  >
    <div data-tauri-drag-region class="flex items-center gap-1.5 min-w-0 shrink-0">
      <AppMenu
        onResetWorkspace={() => {
          sidebarWidth = 380;
          localStorage.removeItem('vibegraph.sidebarWidth');
          sidePanel = 'edit';
          studio.wikiOpen = false;
          actions.open = false;
          samplers.open = false;
          studio.resetZoom();
        }}
        onOpenFile={() => fileInputEl.click()}
      />
    </div>

    <div data-tauri-drag-region class="flex-1 min-w-2 flex items-center justify-center overflow-hidden"></div>

    <!-- Docked panel title + close button, aligned right above the docked panel(s) -->
    {#if studio.wikiOpen}
      {#if activeWikiEntry}
        <div
          class="shrink-0 h-10 w-[360px] border-l border-[#242429] px-2.5 flex items-center gap-2 min-w-0"
          style="max-width: calc(100vw - var(--sidebar-w, 380px) - 328px);"
        >
          <span class="truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-[#dcdce4]">
            {activeWikiEntry.name}
          </span>
          {#if activeWikiGroup}
            <span class="truncate text-[10px] text-[#6a6a76]">
              {activeWikiGroup.label} · {WIKI_SECTION_NOUN[activeWikiGroup.section] ?? ''}
            </span>
          {/if}
          <span class="flex-1"></span>
          <div class="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onclick={() => goWiki(-1)}
              title="Previous ( [ )"
              aria-label="Previous effect"
              class="grid h-5 w-5 place-items-center rounded-none text-[#888894] transition-colors hover:bg-[#2a2a32] hover:text-white cursor-pointer"
            >
              <svg
                viewBox="0 0 16 16"
                class="h-3 w-3"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M10 3L5 8l5 5" />
              </svg>
            </button>
            <span class="px-1 font-mono text-[9.5px] tabular-nums text-[#6e6e7a]">
              {activeWikiIndex + 1}/{wikiAll.length}
            </span>
            <button
              type="button"
              onclick={() => goWiki(1)}
              title="Next ( ] )"
              aria-label="Next effect"
              class="grid h-5 w-5 place-items-center rounded-none text-[#888894] transition-colors hover:bg-[#2a2a32] hover:text-white cursor-pointer"
            >
              <svg
                viewBox="0 0 16 16"
                class="h-3 w-3"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M6 3l5 5-5 5" />
              </svg>
            </button>
            <button
              type="button"
              onclick={() => (studio.wikiEntryId = null)}
              title="Close (Esc)"
              aria-label="Close"
              class="ml-0.5 grid h-5 w-5 place-items-center rounded-none text-[#888894] transition-colors hover:bg-[#2a2a32] hover:text-white cursor-pointer"
            >
              <svg
                viewBox="0 0 16 16"
                class="h-3 w-3"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
              >
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
        </div>
      {/if}
      <div class="shrink-0 h-10 w-[288px] border-l border-[#242429] px-2.5 flex items-center gap-2">
        <span class="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#dcdce4]">Effects</span>
        <span class="font-mono text-[10px] tabular-nums text-[#6e6e7a]">{wikiAll.length}</span>
        <span class="flex-1"></span>
        <button
          type="button"
          onclick={() => (studio.wikiOpen = false)}
          title="Close Effects (F1)"
          aria-label="Close Wiki"
          class="grid h-5 w-5 place-items-center rounded-none text-[#888894] transition-colors hover:bg-[#2a2a32] hover:text-white cursor-pointer"
        >
          <svg
            viewBox="0 0 16 16"
            class="h-3 w-3"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          >
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
    {:else if sidePanel !== 'edit'}
      <div class="shrink-0 h-10 w-[288px] border-l border-[#242429] px-2.5 flex items-center justify-between">
        <span class="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#dcdce4]">{sidePanel}</span>
        <button
          type="button"
          onclick={() => (sidePanel = 'edit')}
          title="Close panel"
          aria-label="Close {sidePanel}"
          class="grid h-5 w-5 place-items-center rounded-none text-[#888894] transition-colors hover:bg-[#2a2a32] hover:text-white cursor-pointer"
        >
          <svg
            viewBox="0 0 16 16"
            class="h-3 w-3"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          >
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
    {/if}

    <!-- Right-side topbar section aligned with and resizing alongside the sidebar -->
    <div
      data-tauri-drag-region
      class="shrink-0 h-10 border-l border-[#242429] pl-2 flex items-center gap-0.5 {runtimeBadge === 'Tauri'
        ? 'pr-0'
        : 'pr-2'}"
      style="width: var(--sidebar-w);"
    >
      <div bind:this={topTabEl} class="relative flex items-center gap-0.5 shrink-0">
        <span
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 left-0 rounded-none bg-[#2680eb]/20 {topTabIndicator.visible
            ? 'opacity-100'
            : 'opacity-0'}"
          style="transform: translateX({topTabIndicator.left}px); width: {topTabIndicator.width}px; transition: transform 420ms ease-in-out, width 420ms ease-in-out, opacity 200ms ease;"
        ></span>
        <button
          type="button"
          data-top-tab="effects"
          onclick={() => {
            const next = !studio.wikiOpen;
            studio.wikiOpen = next;
            if (next) sidePanel = 'edit';
          }}
          title="Browse all effects (F1)"
          class="relative z-10 shrink-0 rounded-none px-1.5 py-1 text-[11px] transition-colors cursor-pointer whitespace-nowrap {studio.wikiOpen
            ? 'text-white font-medium'
            : 'text-[#9e9ea8] hover:text-white'}"
        >
          Effects
        </button>
        <button
          type="button"
          data-top-tab="history"
          onclick={() => {
            const next = sidePanel === 'history' ? 'edit' : 'history';
            sidePanel = next;
            if (next !== 'edit') studio.wikiOpen = false;
          }}
          aria-pressed={sidePanel === 'history'}
          title="History and snapshots"
          class="relative z-10 shrink-0 rounded-none px-1.5 py-1 text-[11px] transition-colors cursor-pointer whitespace-nowrap {sidePanel ===
          'history'
            ? 'text-white font-medium'
            : 'text-[#9e9ea8] hover:text-white'}"
        >
          History
        </button>
      </div>
      <button
        type="button"
        onclick={() => (studio.showLangDrawer = !studio.showLangDrawer)}
        title={studio.showLangDrawer ? 'Hide the generated UI source' : 'Show the generated UI source (debug)'}
        aria-label="Toggle generated UI source"
        class="ml-auto grid h-6 w-6 shrink-0 place-items-center rounded-none font-mono text-[9.5px] transition-colors cursor-pointer {studio.showLangDrawer
          ? 'bg-[#26262d] text-white'
          : 'text-[#62626e] hover:bg-[#222228] hover:text-[#d4d4dc]'}"
      >
        &lt;/&gt;
      </button>

      {#if runtimeBadge === 'Tauri'}
        <div class="h-4 w-px bg-[#242429] ml-1 shrink-0"></div>
        <div class="flex h-10 shrink-0 items-stretch self-stretch">
          <button
            type="button"
            onclick={() => windowAction('minimize')}
            title="Minimise"
            aria-label="Minimise"
            class="w-10 grid place-items-center text-[#a8a8b2] transition-colors hover:bg-white/10 hover:text-white cursor-default"
          >
            <svg class="h-2.5 w-2.5" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1">
              <path d="M0 5h10" />
            </svg>
          </button>
          <button
            type="button"
            onclick={() => windowAction('maximize')}
            title={windowMaximized ? 'Restore' : 'Maximise'}
            aria-label="Maximise"
            class="w-10 grid place-items-center text-[#a8a8b2] transition-colors hover:bg-white/10 hover:text-white cursor-default"
          >
            {#if windowMaximized}
              <svg class="h-2.5 w-2.5" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1">
                <rect x="0.5" y="2.5" width="7" height="7" /><path d="M2.5 2.5V0.5h7v7h-2" />
              </svg>
            {:else}
              <svg class="h-2.5 w-2.5" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1">
                <rect x="0.5" y="0.5" width="9" height="9" />
              </svg>
            {/if}
          </button>
          <button
            type="button"
            onclick={() => windowAction('close')}
            title="Close"
            aria-label="Close"
            class="w-10 grid place-items-center text-[#a8a8b2] transition-colors hover:bg-[#e81123] hover:text-white cursor-default"
          >
            <svg class="h-2.5 w-2.5" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1">
              <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
            </svg>
          </button>
        </div>
      {/if}
    </div>
  </header>

  <div class="flex-1 min-h-0 flex">
    <ToolRail
      masksOpen={sidePanel === 'masks'}
      onSelectTool={(t) => void selectTool(t)}
      onSelectShape={setSelectShape}
      onOpenSidePanel={(p) => studio.openSidePanel?.(p)}
    />

    <!-- Center Document Tabs + Pasteboard + Floating Zero-Chat OpenUI Trigger Bar -->
    <section class="flex-1 min-w-0 min-h-0 flex flex-col bg-[#111113] relative">
      <DocumentTabs />
      <UnsavedDialog />
      <RecoveryDialog />

      {#if filmstrip.items.length || studio.hasImage}
        <Filmstrip />
      {/if}

      <!-- Contextual Tool Options Strip only when Crop / Mask / Eyedropper / Hand is active -->
      {#if studio.hasImage || studio.activeTool !== 'select'}
        <div
          class="shrink-0 h-9 border-b border-[#242429] bg-[#141417] px-3 flex items-center justify-between gap-3 text-[11px] overflow-x-auto [scrollbar-width:none]"
        >
          <div class="flex items-center gap-2 min-w-0">
            {#if studio.activeTool === 'select'}
              <div class="flex items-center gap-0.5 shrink-0" role="group" aria-label="Selection shape">
                {#each [['ai', 'Object', 'Click an object (W)'], ['rect', 'Rect', 'Rectangle marquee (L)'], ['ellipse', 'Ellipse', 'Ellipse marquee (L)'], ['lasso', 'Lasso', 'Freehand lasso (L)'], ['polygon', 'Polygon', 'Polygon lasso: click corners (L)'], ['wand', 'Wand', 'Magic wand: click a colour (L)'], ['brush', 'Brush', 'Paint a mask, or into the selected one (M)'], ['linear', 'Linear', 'Linear gradient mask'], ['radial', 'Radial', 'Radial gradient mask']] as const as [id, label, hint] (id)}
                  <button
                    type="button"
                    title={hint}
                    aria-pressed={studio.selectShape === id}
                    onclick={() => setSelectShape(id)}
                    class="rounded-none px-1.5 py-1 transition-colors cursor-pointer {studio.selectShape === id
                      ? 'bg-[#2680eb]/20 text-white font-medium'
                      : 'text-[#9e9ea8] hover:text-white'}"
                  >
                    {label}
                  </button>
                {/each}
              </div>
              <div class="h-3.5 w-px bg-[#242429] shrink-0"></div>
              {#if studio.selectShape === 'brush'}
                <div class="flex items-center gap-0.5 shrink-0" role="group" aria-label="Mask brush">
                  {#each [[false, 'Paint', 'Add to the mask'], [true, 'Erase', 'Take away from the mask (Alt)']] as const as [erase, label, hint] (label)}
                    <button
                      type="button"
                      title={hint}
                      aria-pressed={studio.localBrush.erase === erase}
                      onclick={() => (studio.localBrush.erase = erase)}
                      class="rounded-none px-1.5 py-1 transition-colors cursor-pointer {studio.localBrush.erase ===
                      erase
                        ? 'bg-white/10 text-white font-medium'
                        : 'text-[#9e9ea8] hover:text-white'}"
                    >
                      {label}
                    </button>
                  {/each}
                </div>
                <ScrubValue
                  label="Size"
                  bind:value={() => Math.round(studio.localBrush.size * 100), (v) => (studio.localBrush.size = v / 100)}
                  min={1}
                  max={30}
                  step={1}
                />
                <ScrubValue label="Softness" bind:value={studio.localBrush.feather} min={0} max={100} step={1} />
                <ScrubValue label="Flow" bind:value={studio.localBrush.flow} min={5} max={100} step={1} />
                <button
                  type="button"
                  disabled={!studio.selectedObject}
                  title="Start another mask with the next stroke"
                  onclick={() => deselect()}
                  class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white disabled:opacity-35 disabled:cursor-default transition-colors cursor-pointer shrink-0"
                >
                  New mask
                </button>
              {:else}
                <div class="flex items-center gap-0.5 shrink-0" role="group" aria-label="Combine with selection">
                  {#each [['new', 'New', 'New selection'], ['add', 'Add', 'Add to selection (Shift)'], ['subtract', 'Subtract', 'Subtract from selection (Alt)'], ['intersect', 'Intersect', 'Keep only the overlap (Shift+Alt)']] as const as [id, label, hint] (id)}
                    <button
                      type="button"
                      title={hint}
                      aria-pressed={studio.selectOp === id}
                      onclick={() => (studio.selectOp = id)}
                      class="rounded-none px-1.5 py-1 transition-colors cursor-pointer {studio.selectOp === id
                        ? 'bg-white/10 text-white font-medium'
                        : 'text-[#9e9ea8] hover:text-white'}"
                    >
                      {label}
                    </button>
                  {/each}
                </div>
              {/if}
              {#if studio.selectShape === 'wand'}
                <ScrubValue
                  label="Tolerance"
                  bind:value={studio.wandTolerance}
                  min={0}
                  max={128}
                  step={1}
                  title="How different a colour can be and still be picked · drag or click to type"
                />
                <label
                  class="flex items-center gap-1 text-[#9e9ea8] hover:text-white cursor-pointer shrink-0 transition-colors"
                  title="Only the connected area, not every matching pixel in the photo"
                >
                  <input type="checkbox" bind:checked={studio.wandContiguous} />Contiguous
                </label>
              {/if}
              {#if studio.selectedObject?.maskDataUrl}
                {@const so = studio.selectedObject}
                <div class="h-3.5 w-px bg-[#404040] shrink-0"></div>
                <span class="text-[#a8a8a8] shrink-0" title="Grow or shrink the selection edge, in pixels">Grow</span>
                <button
                  type="button"
                  aria-label="Shrink selection"
                  onclick={() =>
                    studio.refineSelectedMask?.(
                      { expandPx: Math.max(-12, (so.maskExpand ?? 0) - 1) },
                      'Shrink selection',
                    )}
                  class="rounded-none px-1 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
                >
                  −
                </button>
                <span class="font-mono text-[10px] w-5 text-center shrink-0">{so.maskExpand ?? 0}</span>
                <button
                  type="button"
                  aria-label="Grow selection"
                  onclick={() =>
                    studio.refineSelectedMask?.({ expandPx: Math.min(12, (so.maskExpand ?? 0) + 1) }, 'Grow selection')}
                  class="rounded-none px-1 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
                >
                  +
                </button>
                <span class="text-[#a8a8a8] shrink-0" title="Soften the selection edge, in pixels">Feather</span>
                <button
                  type="button"
                  aria-label="Less feather"
                  onclick={() =>
                    studio.refineSelectedMask?.(
                      { featherPx: Math.max(0, (so.maskFeather ?? 0) - 1) },
                      'Feather selection',
                    )}
                  class="rounded-none px-1 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
                >
                  −
                </button>
                <span class="font-mono text-[10px] w-5 text-center shrink-0">{so.maskFeather ?? 0}</span>
                <button
                  type="button"
                  aria-label="More feather"
                  onclick={() =>
                    studio.refineSelectedMask?.(
                      { featherPx: Math.min(20, (so.maskFeather ?? 0) + 1) },
                      'Feather selection',
                    )}
                  class="rounded-none px-1 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
                >
                  +
                </button>
                <div class="h-3.5 w-px bg-[#242429] shrink-0"></div>
              {/if}
              <div class="h-3.5 w-px bg-[#242429] shrink-0"></div>
              <button
                type="button"
                onclick={() => openColorRange()}
                title="Colour Range: select every pixel of a colour, or reds, skin tones, highlights…"
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Colour Range
              </button>
              <button
                type="button"
                onclick={() => selectAll()}
                title="Select the whole photo (Ctrl+A)"
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer shrink-0"
              >
                All
              </button>
              <button
                type="button"
                onclick={() => deselect()}
                title="Deselect (Ctrl+D)"
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Deselect
              </button>
              <button
                type="button"
                onclick={() => studio.invertSelectedMask?.()}
                disabled={!studio.selectedObject}
                title="Invert the selection (Ctrl+Shift+I)"
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white disabled:opacity-35 disabled:cursor-default transition-colors cursor-pointer shrink-0"
              >
                Invert
              </button>
            {:else if studio.activeTool === 'gradient' || studio.activeTool === 'bucket'}
              <div class="flex items-center gap-1 shrink-0" title="Foreground and background colours">
                <input
                  type="color"
                  bind:value={studio.fgColor}
                  aria-label="Foreground colour"
                  class="h-5 w-6 cursor-pointer rounded-none border border-[#555] bg-transparent"
                />
                <button
                  type="button"
                  title="Swap colours"
                  aria-label="Swap colours"
                  onclick={() => ([studio.fgColor, studio.bgColor] = [studio.bgColor, studio.fgColor])}
                  class="rounded-none px-1 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer"
                >
                  ⇄
                </button>
                <input
                  type="color"
                  bind:value={studio.bgColor}
                  aria-label="Background colour"
                  class="h-5 w-6 cursor-pointer rounded-none border border-[#555] bg-transparent"
                />
              </div>
              {#if studio.activeTool === 'gradient'}
                <div class="flex items-center gap-0.5 shrink-0" role="group" aria-label="Gradient shape">
                  {#each [['linear', 'Linear'], ['radial', 'Radial']] as const as [k, label] (k)}
                    <button
                      type="button"
                      aria-pressed={studio.gradientTool.kind === k}
                      onclick={() => (studio.gradientTool.kind = k)}
                      class="rounded-none px-1.5 py-1 transition-colors cursor-pointer {studio.gradientTool.kind === k
                        ? 'bg-[#2680eb]/20 text-white font-medium'
                        : 'text-[#9e9ea8] hover:text-white'}"
                    >
                      {label}
                    </button>
                  {/each}
                </div>
                <label class="flex items-center gap-1 text-[#a8a8a8] cursor-pointer shrink-0">
                  <input type="checkbox" bind:checked={studio.gradientTool.toTransparent} />To transparent
                </label>
              {:else}
                <ScrubValue label="Tolerance" bind:value={studio.bucketTool.tolerance} min={0} max={128} step={1} />
                <label
                  class="flex items-center gap-1 text-[#9e9ea8] hover:text-white cursor-pointer shrink-0 transition-colors"
                >
                  <input type="checkbox" bind:checked={studio.bucketTool.contiguous} />Contiguous
                </label>
              {/if}
            {:else if studio.activeTool === 'transform'}
              <div class="flex items-center gap-0.5 shrink-0" role="group" aria-label="Transform mode">
                {#each [['free', 'Free', 'Move, scale and rotate (Shift keeps steps / aspect, Alt from the centre)'], ['skew', 'Skew', 'Drag a side handle along its edge'], ['distort', 'Distort', 'Drag any corner anywhere'], ['perspective', 'Perspective', 'A corner and its partner move together'], ['warp', 'Warp', 'Drag the 16 grid points, or pick a preset']] as const as [k, label, tip] (k)}
                  <button
                    type="button"
                    title={tip}
                    aria-pressed={studio.transformMode === k}
                    disabled={(k === 'free' || k === 'skew') && !!studio.activeLayer?.transform?.mesh}
                    onclick={() => (studio.transformMode = k)}
                    class="rounded-none px-1.5 py-1 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed {studio.transformMode ===
                    k
                      ? 'bg-[#2680eb]/20 text-white font-medium'
                      : 'text-[#9e9ea8] hover:text-white'}"
                  >
                    {label}
                  </button>
                {/each}
              </div>
              <button
                type="button"
                title="Puppet Warp: pin the layer at its joints and bend it"
                onclick={() => startPuppet()}
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Puppet
              </button>
              {#if studio.transformMode === 'warp'}
                <select
                  aria-label="Warp preset"
                  onchange={(e) => {
                    const v = (e.currentTarget as HTMLSelectElement).value;
                    if (v) {
                      warpBendKind = v as WarpPreset;
                      studio.warpPresetRequest = { kind: warpBendKind, bend: warpBend / 100 };
                    }
                  }}
                  class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2] shrink-0"
                >
                  <option value="">Preset…</option>
                  {#each WARP_PRESETS as [k, label] (k)}<option value={k}>{label}</option>{/each}
                </select>
                {#if warpBendKind}
                  <ScrubValue
                    label="Bend"
                    bind:value={warpBend}
                    min={-100}
                    max={100}
                    step={1}
                    onchange={() =>
                      warpBendKind && (studio.warpPresetRequest = { kind: warpBendKind, bend: warpBend / 100 })}
                  />
                {/if}
              {/if}
              {#if studio.activeLayer?.transform?.mesh || studio.activeLayer?.transform?.skewX || studio.activeLayer?.transform?.skewY}
                <button
                  type="button"
                  onclick={() => {
                    if (studio.activeLayer) {
                      studio.resetLayerWarp(studio.activeLayer.id);
                      studio.transformMode = 'free';
                      warpBendKind = null;
                    }
                  }}
                  title="Back to a plain box (keeps the size and position of a box, drops skew, distort and warp)"
                  class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
                >
                  Unwarp
                </button>
              {/if}
              <button
                type="button"
                onclick={() => studio.transformCancel?.()}
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Cancel
              </button>
              <button
                type="button"
                onclick={() => (studio.activeTool = 'select')}
                class="rounded-none bg-[#2680eb]/20 px-2 py-1 text-white font-medium cursor-pointer shrink-0"
              >
                Done
              </button>
            {:else if studio.activeTool === 'puppet' && puppet.active}
              <ScrubValue
                label="Reach"
                value={Number((3 - puppet.alpha).toFixed(1))}
                min={0.6}
                max={2.4}
                step={0.1}
                onchange={(v) => {
                  puppet.alpha = 3 - v;
                  applyPuppet();
                }}
                title="How far a bend spreads from the pin you drag · drag or click to type"
              />
              <label class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0">
                <input type="checkbox" bind:checked={puppet.showMesh} /> Mesh
              </label>
              <button
                type="button"
                onclick={() => cancelPuppet()}
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Cancel
              </button>
              <button
                type="button"
                onclick={() => finishPuppet()}
                class="rounded-none bg-[#2680eb]/20 px-2 py-1 text-white font-medium cursor-pointer shrink-0"
              >
                Done
              </button>
            {:else if studio.activeTool === 'paint'}
              <PaintOptions />
            {:else if studio.activeTool === 'historyBrush'}
              <label
                class="flex items-center gap-1.5 text-[#a8a8a8] shrink-0"
                title="The history step to paint back in"
              >
                From
                <select
                  value={sourceStep()?.id ?? ''}
                  onchange={(e) => (historyBrush.source = (e.currentTarget as HTMLSelectElement).value || null)}
                  class="max-w-44 rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[10.5px] text-[#e2e2e2]"
                >
                  {#each studio.history as h, i (h.id)}<option value={h.id}>{i + 1}. {h.label}</option>{/each}
                </select>
              </label>
              <ScrubValue
                label="Size"
                value={Number((historyBrush.size * 100).toFixed(1))}
                min={0.3}
                max={30}
                step={0.1}
                suffix="%"
                onchange={(v) => (historyBrush.size = v / 100)}
                title="Drag or click to type · [ and ] change it too"
              />
              <ScrubValue label="Softness" bind:value={historyBrush.softness} min={0} max={100} step={1} suffix="%" />
              <ScrubValue label="Strength" bind:value={historyBrush.opacity} min={5} max={100} step={1} suffix="%" />
            {:else if studio.activeTool === 'shape' || studio.activeTool === 'pen'}
              <ShapeToolOptions />
            {:else if studio.activeTool === 'liquify'}
              <div class="flex items-center gap-0.5 shrink-0" role="group" aria-label="Liquify brush">
                {#each LIQUIFY_MODES as [k, label, tip] (k)}
                  <button
                    type="button"
                    title={tip}
                    aria-pressed={studio.liquifyTool.mode === k}
                    onclick={() => (studio.liquifyTool.mode = k)}
                    class="rounded-none px-1.5 py-1 transition-colors cursor-pointer {studio.liquifyTool.mode === k
                      ? 'bg-[#2680eb]/20 text-white font-medium'
                      : 'text-[#9e9ea8] hover:text-white'}"
                  >
                    {label}
                  </button>
                {/each}
              </div>
              <ScrubValue
                label="Size"
                bind:value={studio.liquifyTool.size}
                min={10}
                max={600}
                step={1}
                suffix="px"
                title="Drag or click to type · [ and ] change it too"
              />
              <ScrubValue
                label="Strength"
                bind:value={studio.liquifyTool.strength}
                min={5}
                max={100}
                step={1}
                suffix="%"
              />
              <button
                type="button"
                disabled={!studio.liquify}
                onclick={() => {
                  studio.liquify = null;
                  studio.pushSnapshot('Restore all (liquify)');
                }}
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white disabled:opacity-35 transition-colors cursor-pointer shrink-0"
              >
                Restore all
              </button>
              <button
                type="button"
                onclick={() => (studio.activeTool = 'select')}
                class="rounded-none bg-[#2680eb]/20 px-2 py-1 text-white font-medium cursor-pointer shrink-0"
              >
                Done
              </button>
            {:else if studio.activeTool === 'move' && studio.activeLayer?.surfaceText}
              {@const layer = studio.activeLayer}
              <label class="flex items-center gap-1 text-[#a8a8a8]">
                Wrap
                <select
                  class="bg-[#292929] rounded-none px-1 py-0.5"
                  value={layer.surfaceText?.wrap ?? 0}
                  onchange={(e) =>
                    void reapplySurfaceTextLayer(layer.id, undefined, { wrap: Number(e.currentTarget.value) })}
                >
                  <option value={0}>Flat</option>
                  <option value={0.65}>Gentle</option>
                  <option value={1.15}>Rounded</option>
                  <option value={1.48}>Cylinder</option>
                </select>
              </label>
              <button
                type="button"
                class="rounded-none bg-[#292929] px-2 py-0.5 hover:bg-[#404040]"
                onclick={() => void reapplySurfaceTextLayer(layer.id, undefined, { offset: [0, 0] })}
              >
                Centre artwork
              </button>
            {:else if studio.activeTool === 'move'}
              <GrabBar />
            {:else if studio.activeTool === 'crop' && perspectiveCrop.active}
              <button
                type="button"
                onclick={() => cancelPerspectiveCrop()}
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer shrink-0"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={perspectiveCrop.busy}
                onclick={() => void finishPerspectiveCrop()}
                class="rounded-none bg-[#2680eb]/20 px-2 py-1 text-white font-medium disabled:opacity-40 cursor-pointer shrink-0"
              >
                Crop
              </button>
            {:else if studio.activeTool === 'crop'}
              <button
                type="button"
                onclick={() => startPerspectiveCrop()}
                title="Perspective crop: square up a slanted document, sign or painting"
                class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer"
              >
                Perspective
              </button>
              {#each ['free', '1:1', '4:5', '16:9', '3:2', '9:16'] as const as ratio}
                <button
                  type="button"
                  onclick={() => {
                    studio.setCropAspect(ratio);
                    studio.pushSnapshot(`Crop ${ratio}`);
                  }}
                  class="rounded-none px-1.5 py-0.5 uppercase cursor-pointer {studio.transform.aspect === ratio
                    ? 'bg-[#2680eb] text-white font-medium'
                    : 'text-[#bdbdbd] hover:bg-[#3a3a3a]'}"
                >
                  {ratio}
                </button>
              {/each}
              <ScrubValue
                label="Angle"
                bind:value={studio.transform.straighten}
                min={-45}
                max={45}
                step={0.5}
                suffix="°"
              />
              <button
                type="button"
                onclick={() => studio.rotate90(-90)}
                class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
              >
                ↺ 90°
              </button>
              <button
                type="button"
                onclick={() => studio.rotate90(90)}
                class="rounded-none px-1.5 py-0.5 text-[#ccc] hover:bg-[#3a3a3a] cursor-pointer shrink-0"
              >
                ↻ 90°
              </button>
              <button
                type="button"
                onclick={() => {
                  studio.transform = defaultTransform();
                  studio.pushSnapshot('Reset Crop');
                }}
                class="rounded-none px-1.5 py-0.5 text-[#9a9a9a] hover:text-white cursor-pointer shrink-0"
              >
                Reset
              </button>
              <button
                type="button"
                onclick={() => {
                  const cur = studio.history[studio.activeHistoryIndex];
                  if (cur && /^Crop\b/i.test(cur.label) && studio.activeHistoryIndex > 0) {
                    studio.undo();
                    studio.history = studio.history.slice(0, studio.activeHistoryIndex + 1);
                  } else {
                    studio.transform = defaultTransform();
                  }
                  studio.activeTool = 'select';
                }}
                title="Cancel crop (Esc)"
                class="rounded-none px-1.5 py-0.5 text-[#bdbdbd] hover:bg-[#3a3a3a] hover:text-white cursor-pointer shrink-0"
              >
                Cancel
              </button>
              <button
                type="button"
                onclick={applyCrop}
                title="Apply crop (Enter)"
                class="rounded-none bg-[#2680eb] px-2.5 py-0.5 font-medium text-white transition-colors hover:bg-[#3b8ff5] cursor-pointer shrink-0"
              >
                Apply
              </button>
            {:else if studio.activeTool === 'eyedropper'}
              {#if studio.sampledColor}<span class="font-mono text-[11px] shrink-0">
                  {studio.sampledColor.hex} · RGB({studio.sampledColor.r}, {studio.sampledColor.g}, {studio.sampledColor
                    .b})
                </span>{/if}
              <button
                type="button"
                onclick={() => (samplers.open = !samplers.open)}
                aria-pressed={samplers.open}
                class="rounded-none px-1.5 py-1 transition-colors cursor-pointer shrink-0 {samplers.open
                  ? 'bg-[#2680eb]/20 text-white font-medium'
                  : 'text-[#9e9ea8] hover:text-white'}"
              >
                Info (F8)
              </button>
            {:else if studio.activeTool === 'hand'}
              <button
                type="button"
                onclick={() => studio.resetZoom()}
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer"
              >
                Fit
              </button>
              <button
                type="button"
                onclick={() => (studio.zoom = 2)}
                class="rounded-none px-1.5 py-1 text-[#9e9ea8] hover:text-white transition-colors cursor-pointer"
              >
                200%
              </button>
            {/if}
          </div>
        </div>
      {/if}

      <div class="relative flex-1 min-h-0 flex flex-col" data-photo-area>
        <PhotoCanvas />
        <AiPromptBar />

        {#if studio.wikiOpen}
          <WikiPage />
        {/if}
      </div>
    </section>

    <!-- A separate column keeps the tab strip and tool options inside the canvas. -->
    {#if studio.wikiOpen}
      <WikiBrowser
        onLayer={(id) => {
          studio.activeLayerId = id;
          layersOpen = true;
        }}
      />
    {:else if sidePanel !== 'edit'}
      <aside
        class="shrink-0 w-[288px] border-l border-[#222228] bg-[#161619] flex flex-col min-h-0 select-none"
        aria-label={sidePanel}
      >
        <div class="flex min-h-0 flex-1 flex-col">
          {#if sidePanel === 'history'}
            <HistoryPanel />
          {:else if sidePanel === 'masks'}
            <MasksPanel />
          {:else if sidePanel === 'retouch'}
            <RetouchPanel />
          {:else if sidePanel === 'text'}
            <TextPanel />
          {:else if sidePanel === 'presets'}
            <PresetsPanel />
          {/if}
        </div>
      </aside>
    {/if}

    <!-- Right Sidebar: 100% Pure OpenUI Generative Interface + Layers Dock (resizable left edge) -->
    <div class="relative shrink-0 border-l border-[#242429] flex flex-col min-h-0" style="width: var(--sidebar-w);">
      <!-- Drag handle to resize sidebar left/right (double-click resets width) -->
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        title="Drag to resize sidebar · double-click to reset"
        onpointerdown={startSidebarResize}
        ondblclick={() => {
          sidebarWidth = 380;
          try {
            localStorage.setItem('vibegraph.sidebarWidth', '380');
          } catch {}
        }}
        class="absolute -left-[3px] inset-y-0 z-30 w-[6px] cursor-ew-resize group"
      >
        <div
          class="mx-auto h-full w-[2px] transition-colors {resizingSidebar
            ? 'bg-[#2680eb]'
            : 'bg-transparent group-hover:bg-[#2680eb]/70'}"
        ></div>
      </div>
      <aside data-tour="panel" class="flex-1 bg-[#141417] flex flex-col min-h-0">
        {#if studio.showLangDrawer}
          <pre
            class="shrink-0 max-h-40 overflow-auto border-b border-[#161616] bg-[#191919] p-2.5 font-mono text-[10px] leading-relaxed text-[#9cc8ff] whitespace-pre-wrap">{studio.openuiResponse}</pre>
        {/if}

        {#if studio.openuiErrors.length > 0}
          <div class="shrink-0 border-b border-red-500/30 bg-[#2d1a1a] px-3 py-1.5 text-[10px] text-red-200">
            {studio.openuiErrors[0]}
          </div>
        {/if}

        <ScopeBar />
        {#key filmstrip.activeId}
          <AiThread />
        {/key}
      </aside>
      <LayersDock bind:open={layersOpen} />
    </div>
  </div>

  <footer
    class="shrink-0 h-6 border-t border-[#242429] bg-[#161619] px-2.5 flex items-center justify-between text-[10px] text-[#8f8f99]"
  >
    <div class="flex min-w-0 items-center gap-2.5">
      <div class="flex items-center gap-0.5">
        <button
          type="button"
          onclick={() => (studio.zoom = Math.max(0.25, Number((studio.zoom - 0.25).toFixed(2))))}
          class="rounded-none px-1 transition-colors hover:bg-[#242429] hover:text-white cursor-pointer"
        >
          −
        </button>
        <button
          type="button"
          onclick={() => studio.resetZoom()}
          title="Fit to viewport (click to reset zoom)"
          class="rounded-none px-1 font-mono tabular-nums text-[#dcdce2] transition-colors hover:bg-[#242429] hover:text-white cursor-pointer min-w-[38px] text-center"
        >
          {studio.zoom === 1 ? 'Fit' : `${Math.round(studio.zoom * 100)}%`}
        </button>
        <button
          type="button"
          onclick={() => (studio.zoom = Math.min(MAX_ZOOM, Number((studio.zoom + 0.25).toFixed(2))))}
          class="rounded-none px-1 transition-colors hover:bg-[#242429] hover:text-white cursor-pointer"
        >
          +
        </button>
      </div>
      {#if studio.hasImage}
        <div class="h-3 w-px bg-[#2c2c34]"></div>
        <span class="font-mono tabular-nums shrink-0 whitespace-nowrap text-[#b4b4be]">
          {#if Math.abs(studio.transform.rotation90) % 180 === 90}
            {Math.round(studio.imageDimensions.height * studio.transform.h)} × {Math.round(
              studio.imageDimensions.width * studio.transform.w,
            )} px
          {:else}
            {Math.round(studio.imageDimensions.width * studio.transform.w)} × {Math.round(
              studio.imageDimensions.height * studio.transform.h,
            )} px
          {/if}
        </span>
      {/if}
      <div class="h-3 w-px bg-[#2c2c34]"></div>
      <button
        type="button"
        aria-pressed={actions.open}
        title="Actions: record edits and play them on other photos (Alt+F9)"
        onclick={() => (actions.open = !actions.open)}
        class="flex shrink-0 items-center gap-1 rounded-none px-1.5 py-0.5 whitespace-nowrap transition-colors cursor-pointer {actions.open
          ? 'bg-[#2680eb]/15 text-[#9cc8ff]'
          : 'hover:bg-[#242429] hover:text-white'}"
      >
        {#if actions.recording}<span class="h-1.5 w-1.5 animate-pulse rounded-full bg-[#ef4444]"></span>{/if}Actions
      </button>
      <button
        type="button"
        aria-pressed={studio.showRulers}
        title="Rulers (Ctrl+R) · drag from a ruler to add a guide"
        onclick={() => studio.setRulers(!studio.showRulers)}
        class="shrink-0 rounded-none px-1.5 py-0.5 whitespace-nowrap transition-colors cursor-pointer {studio.showRulers
          ? 'bg-[#2680eb]/15 text-[#9cc8ff]'
          : 'hover:bg-[#242429] hover:text-white'}"
      >
        Rulers
      </button>
      <button
        type="button"
        aria-pressed={studio.snapEnabled}
        title="Snap to guides, the photo's edges and centre, and other layers (Ctrl+Shift+;) · hold Ctrl while dragging to not snap"
        onclick={() => studio.setSnap(!studio.snapEnabled)}
        class="shrink-0 rounded-none px-1.5 py-0.5 whitespace-nowrap transition-colors cursor-pointer {studio.snapEnabled
          ? 'bg-[#2680eb]/15 text-[#9cc8ff]'
          : 'hover:bg-[#242429] hover:text-white'}"
      >
        Snap
      </button>
      {#if studio.guides.length}
        <button
          type="button"
          aria-pressed={studio.showGuides}
          title="Show or hide guides (Ctrl+;) · double-click a guide to delete it"
          onclick={() => (studio.showGuides = !studio.showGuides)}
          class="shrink-0 rounded-none px-1.5 py-0.5 whitespace-nowrap transition-colors cursor-pointer {studio.showGuides
            ? 'bg-[#2680eb]/15 text-[#9cc8ff]'
            : 'hover:bg-[#242429] hover:text-white'}"
        >
          Guides {studio.guides.length}
        </button>
        <button
          type="button"
          title="Delete all guides"
          onclick={() => studio.clearGuides()}
          class="shrink-0 rounded-none px-1.5 py-0.5 whitespace-nowrap transition-colors cursor-pointer text-[#76767e] hover:bg-[#242429] hover:text-white"
        >
          Clear
        </button>
      {/if}
      <div class="hidden md:block h-3 w-px bg-[#2c2c34]"></div>
      <span class="hidden md:inline min-w-0 truncate text-[#6e6e78]">
        {#if studio.activeTool === 'select' && studio.selectedObject?.grabMarquee && studio.selectOp === 'new' && ['rect', 'ai'].includes(studio.selectShape)}
          Drag inside to move selection. Drag a corner to reshape.
        {:else if studio.activeTool === 'select' && studio.selectShape === 'ai'}
          Click a part or drag a box · Shift add · Alt exclude · Tab Part/Object/Whole · Hold \ Peek
        {:else if studio.maskMode}
          Paint into the selected mask, or start one · Alt erase · [ ] size · O overlay
        {:else if studio.activeTool === 'select'}
          Shift adds to the selection. Alt subtracts.
        {:else}
          Hold \ to preview the original
        {/if}
      </span>
    </div>

    <div class="flex items-center gap-2.5 shrink-0 pl-3">
      <button
        type="button"
        onclick={() => (studio.settingsOpen = true)}
        title="Object selection runs on this device. Click for settings."
        class="max-w-[18vw] truncate font-mono text-[10px] transition-colors cursor-pointer {studio.samStatus ===
        'ready'
          ? 'text-emerald-400/90 hover:text-emerald-300'
          : studio.samStatus === 'loading' || studio.samStatus === 'encoding'
            ? 'text-amber-300'
            : studio.samStatus === 'error'
              ? 'text-rose-400'
              : 'text-[#848490] hover:text-white'}"
      >
        {studio.samMessage || 'EdgeTAM'}
      </button>
      <span class="hidden xl:inline font-mono text-[#72727c]">{runtimeBadge} · @openuidev/svelte-lang</span>
      {#if studio.hasLlmConfigured || studio.hasImageModelConfigured}<span class="max-w-[14vw] truncate text-[#7ab8ff]">
          {studio.activeImageEngineLabel}
        </span>
      {:else}<button
          type="button"
          onclick={() => (studio.settingsOpen = true)}
          class="text-[#7ab8ff] hover:text-white cursor-pointer"
        >
          Add AI key
        </button>{/if}
      <span class="h-3 w-px bg-[#34343b]" aria-hidden="true"></span>
      <button
        type="button"
        title="Privacy, AI and licences"
        aria-haspopup="dialog"
        onclick={() => (studio.legalOpen = true)}
        class="shrink-0 rounded-none px-1.5 py-0.5 text-[#b4b4be] transition-colors hover:bg-[#242429] hover:text-white cursor-pointer"
      >
        Info
      </button>
    </div>
  </footer>

  <SettingsModal />
  <LegalDialog />
  <ExportModal />
  {#if filmstrip.batchExportOpen}
    <BatchExportDialog onclose={() => (filmstrip.batchExportOpen = false)} />
  {/if}
  {#if actions.open}
    <ActionsPanel />
  {/if}
  <ColorRangeDialog />
  <DocumentSizeDialog />
  <NewDocumentDialog />
  <InfoPanel />
  <MergeDialog />
  <AiCursor />
  <TourOverlay />

  {#if dragDepth > 0}
    <div
      class="fixed inset-0 z-50 flex pointer-events-none {dropAsLayer
        ? 'items-start justify-center pt-28'
        : 'items-center justify-center bg-[#09090b]/80 backdrop-blur-xs'}"
    >
      <div
        class="rounded-none border border-dashed border-[#2680eb] bg-[#18181b]/95 px-9 py-7 text-center shadow-[0_24px_60px_rgba(0,0,0,0.75)] space-y-1.5"
      >
        <div class="text-sm font-semibold text-white">
          {dropAsLayer ? 'Drop to add as a layer' : 'Drop image or .vibegraph project to open'}
        </div>
        <div class="text-[11px] text-[#9898a0]">
          {dropAsLayer
            ? 'Drop outside the photo area to open it on its own'
            : 'PNG · JPG · WebP · PSD · RAW · .vibegraph'}
        </div>
      </div>
    </div>
  {/if}
</div>
