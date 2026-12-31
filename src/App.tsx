import { useState, useCallback, useEffect, useRef, type CSSProperties, type Ref } from 'react';
import { FilePanel, FILE_INPUT_ID, type ReadingProgress, type ReadingTracker } from './components/FilePanel/FilePanel';
import { GraphView } from './components/Graph/GraphView';
import { TangleLogo } from './components/ui/TangleLogo';
import { saveFile, loadAllFiles, removeFile, clearAllFiles, type StoredFile } from './lib/storage';
import { compareVersions, type VersionChanges } from './lib/changes';
import { parseFileAsync } from './lib/parseAsync';
import { planImport, resolveImportedWorkbooks, type ImportedFile, type ImportMessage, type ImportPlan } from './components/FilePanel/importUtils';
import { C } from './components/Graph/constants';
import { useCompact } from './components/useCompact';
import type { WorkbookFile } from './types';

const SIDEBAR_KEY = 'tangle.sidebar';
const SIDEBAR_WIDTH = 252;

/** Where a message stands: in the middle, or over a graph in the corner the legend leaves to it, where it covers no sheet. */
const IN_THE_MIDDLE: CSSProperties = { left: '50%', bottom: 72, transform: 'translateX(-50%)' };
const inTheCorner = (sidebarOpen: boolean): CSSProperties => ({ left: sidebarOpen ? SIDEBAR_WIDTH + 20 : 24, bottom: 16, maxWidth: 'min(420px, calc(100vw - 396px))' }); // short of the zoom buttons beside an open pane

/** Shows how far the files being read have got, wherever the user dropped them. */
function ReadingPill({ reading, place }: { reading: ReadingProgress; place: CSSProperties }) {
  const { done, total } = reading;
  const label = total === 1 ? 'Reading the file…' : `Reading files: ${done} of ${total}`;
  return (
    <div
      data-testid="reading-progress"
      role="status"
      className="tg-glass flex items-center"
      style={{
        position: 'absolute', ...place, zIndex: 40,
        gap: 12, height: 36, padding: '0 16px', borderRadius: 18, fontSize: 12, color: C.textSecondary, whiteSpace: 'nowrap',
      }}
    >
      {label}
      <span aria-hidden="true" style={{ width: 96, height: 4, borderRadius: 2, background: C.surface, overflow: 'hidden' }}>
        <span
          className={done === 0 ? 'animate-pulse' : undefined}
          style={{ display: 'block', height: '100%', borderRadius: 2, background: C.accent, width: `${Math.max(12, (done / total) * 100)}%`, transition: 'width 0.3s' }}
        />
      </span>
    </div>
  );
}

/** How long a message that needs nothing done stays up. */
const NOTICE_MS = 8000;

/** Says what the last import couldn't do while the sidebar, which also says it, is closed. */
function ImportToast({ message, place, onClose, ref }: { message: ImportMessage; place: CSSProperties; onClose: () => void; ref: Ref<HTMLDivElement> }) {
  const { error, notice } = message;
  // A failed file waits to be read; a notice alone goes by itself
  useEffect(() => {
    if (error) return;
    const timer = setTimeout(onClose, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [error, notice, onClose]);
  return (
    <div
      ref={ref}
      data-testid="import-toast"
      role={error ? 'alert' : 'status'}
      className="tg-glass flex items-start"
      style={{
        position: 'absolute', maxWidth: 'min(420px, calc(100vw - 32px))', ...place, zIndex: 40,
        width: 'max-content', boxSizing: 'border-box', gap: 10,
        padding: '12px 10px 12px 16px', borderRadius: 18, fontSize: 12, lineHeight: 1.5, color: C.textPrimary, overflowWrap: 'anywhere',
      }}
    >
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, marginTop: 6, background: C.amber }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
        {error && <span style={{ whiteSpace: 'pre-line' }}>{error}</span>}
        {notice && <span style={{ color: C.textSecondary }}>{notice}</span>}
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Dismiss"
        title="Dismiss"
        style={{ width: 24, height: 24, margin: '-3px 0', flexShrink: 0, border: 0, borderRadius: 12, padding: 0, background: 'transparent', color: C.textMuted, cursor: 'pointer', fontSize: 16, lineHeight: 1 }}
      >
        ×
      </button>
    </div>
  );
}

/** The sidebar starts closed, so the graph gets the whole window, and then remembers the user's choice. */
function readSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === 'open';
  } catch {
    return false;
  }
}

/** Files dropped anywhere outside the sidebar go through the sidebar's file input, as if picked there. */
function forwardDroppedFiles(files: FileList) {
  const input = document.getElementById(FILE_INPUT_ID) as HTMLInputElement | null;
  if (!input || files.length === 0) return;
  const transfer = new DataTransfer();
  for (const file of Array.from(files)) transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function hasFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

export default function App() {
  const [workbooks, setWorkbooks] = useState<WorkbookFile[]>([]);
  // The loaded files as of the last change, ahead of the next render, so two
  // uploads that finish close together each plan against the other's result
  const workbooksRef = useRef<WorkbookFile[]>([]);
  useEffect(() => { workbooksRef.current = workbooks; }, [workbooks]);
  const [highlightedFile, setHighlightedFile] = useState<string | null>(null);
  /** The sheet last picked in the sidebar; a new object each time, so the same one can be picked again. */
  const [openedSheet, setOpenedSheet] = useState<{ workbook: string; sheet: string } | null>(null);
  const [hiddenFiles, setHiddenFiles] = useState<Set<string>>(new Set());
  const [restoredCount, setRestoredCount] = useState(0);
  // What changed in each workbook replaced by a newer version since the page opened
  const [changes, setChanges] = useState<VersionChanges[]>([]);
  // Files being read and parsed, summed over every batch still running: uploads and the restore at start.
  const [reading, setReading] = useState<ReadingProgress | null>(null);
  const batchesRef = useRef(new Map<number, ReadingProgress>());
  const batchIdRef = useRef(0);
  const startReading = useCallback((total: number): ReadingTracker => {
    const batches = batchesRef.current;
    const publish = () => {
      let done = 0, sum = 0;
      for (const b of batches.values()) { done += b.done; sum += b.total; }
      setReading(batches.size > 0 ? { done, total: sum } : null);
    };
    const id = ++batchIdRef.current;
    batches.set(id, { done: 0, total });
    publish();
    return {
      step: () => {
        const batch = batches.get(id);
        if (batch) { batch.done++; publish(); }
      },
      end: () => { if (batches.delete(id)) publish(); },
    };
  }, []);
  // Settles when the files saved last time are in `workbooks` (or could not be restored).
  const restoredRef = useRef<Promise<void>>(Promise.resolve());
  const whenRestored = useCallback(() => restoredRef.current, []);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [importMessage, setImportMessage] = useState<ImportMessage | null>(null);
  const closeToast = useCallback(() => { setImportMessage(null); setStorageError(null); }, []);
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen);
  const compact = useCompact();

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? 'open' : 'closed');
    } catch {
      // localStorage blocked: the choice lasts for this visit only.
    }
  }, [sidebarOpen]);

  // Restore files from IndexedDB on mount. StrictMode runs this effect twice in
  // development: the first run is cancelled, and merging by id makes any
  // repeat harmless. Files uploaded while restoring are kept.
  useEffect(() => {
    let cancelled = false;
    let finish!: () => void;
    restoredRef.current = new Promise<void>((resolve) => { finish = resolve; });
    loadAllFiles().then(
      async (stored) => {
        if (cancelled || stored.length === 0) return;
        const tracker = startReading(stored.length);
        const settled = await Promise.allSettled(stored.map(async (sf) => {
          try {
            return await parseFileAsync(sf.data, sf.name, sf.id);
          } finally {
            tracker.step();
          }
        }));
        tracker.end();
        if (cancelled) return;
        const restored: WorkbookFile[] = [];
        const failed: StoredFile[] = [];
        settled.forEach((result, i) => {
          if (result.status === 'fulfilled') restored.push(result.value);
          else {
            console.warn(`[tangle] could not restore ${stored[i].name}:`, result.reason);
            failed.push(stored[i]);
          }
        });
        if (restored.length > 0) {
          const prev = workbooksRef.current;
          const loaded = new Set(prev.map((wb) => wb.id));
          const fresh = restored.filter((wb) => !loaded.has(wb.id));
          const next = [...prev, ...resolveImportedWorkbooks(prev, fresh).workbooks];
          workbooksRef.current = next;
          setWorkbooks(next);
          setRestoredCount(restored.length);
        }
        if (failed.length > 0) {
          // An unreadable copy would fail again on every load; the original file is still on disk.
          for (const sf of failed) removeFile(sf.id).catch(() => {});
          setStorageError(`Could not restore ${failed.map((sf) => sf.name).join(', ')}. Upload ${failed.length === 1 ? 'it' : 'them'} again if needed.`);
        }
      },
      () => {
        if (!cancelled) setStorageError('Could not open saved files. Starting empty.');
      },
    ).finally(finish);
    return () => { cancelled = true; };
  }, [startReading]);

  const handleAddWorkbooks = useCallback((files: ImportedFile[]): ImportPlan => {
    const plan = planImport(workbooksRef.current, files);
    const replaced = new Map(plan.replace.map(({ old, next }) => [old.id, next.workbook]));
    // A new version takes the old one's place and name, so hidden state and links carry over
    const kept = workbooksRef.current.map((wb) => {
      const next = replaced.get(wb.id);
      return next ? { ...next, name: wb.name } : wb;
    });
    const next = [...kept, ...resolveImportedWorkbooks(kept, plan.add.map((a) => a.workbook)).workbooks];
    workbooksRef.current = next;
    setWorkbooks(next);
    if (plan.replace.length > 0) {
      const latest = plan.replace.map(({ old, next }) => ({ workbook: old.name, changes: compareVersions(old, next.workbook) }));
      const names = new Set(latest.map((v) => v.workbook));
      // A comparison with a file that has a new version now is out of date too
      setChanges((prev) => [...latest, ...prev.filter((v) => !names.has(v.workbook) && !names.has(v.against ?? ''))]);
    }
    for (const { old } of plan.replace) removeFile(old.id).catch(() => {});
    for (const { workbook, data } of [...plan.add, ...plan.replace.map((r) => r.next)]) {
      saveFile(workbook.id, workbook.originalName, data).catch(() =>
        setStorageError(`Could not save ${workbook.originalName} for next time. It stays open for now.`));
    }
    return plan;
  }, []);

  const handleRemoveWorkbook = useCallback((removed: WorkbookFile) => {
    setWorkbooks((prev) => prev.filter((wb) => wb.id !== removed.id));
    setChanges((prev) => prev.filter((v) => v.workbook !== removed.name && v.against !== removed.name));
    setHiddenFiles((prev) => {
      if (!prev.has(removed.name)) return prev;
      const next = new Set(prev);
      next.delete(removed.name);
      return next;
    });
    removeFile(removed.id).catch(() =>
      setStorageError(`Could not remove ${removed.originalName} from saved files. It may come back next time.`));
  }, []);

  const handleClearAll = useCallback(() => {
    setWorkbooks([]);
    setChanges([]);
    setHiddenFiles(new Set());
    clearAllFiles().catch(() =>
      setStorageError('Could not clear saved files. They may come back next time.'));
  }, []);

  const handleLocateFile = useCallback((workbookName: string) => {
    setHighlightedFile(workbookName);
    if (compact) setSidebarOpen(false); // it covers the sheets being shown
  }, [compact]);

  const handleOpenSheet = useCallback((workbook: string, sheet: string) => {
    setOpenedSheet({ workbook, sheet });
    if (compact) setSidebarOpen(false);
  }, [compact]);

  const handleCompare = useCallback((workbook: WorkbookFile, older: WorkbookFile) => {
    const found = { workbook: workbook.name, against: older.name, changes: compareVersions(older, workbook) };
    setChanges((prev) => [found, ...prev.filter((v) => v.workbook !== workbook.name)]);
    if (compact) setSidebarOpen(false);
  }, [compact]);

  const handleToggleHidden = useCallback((workbookName: string) => {
    setHiddenFiles((prev) => {
      const next = new Set(prev);
      if (next.has(workbookName)) {
        next.delete(workbookName);
      } else {
        next.add(workbookName);
      }
      return next;
    });
  }, []);

  const toastShown = !reading && !sidebarOpen && (importMessage !== null || storageError !== null);
  const [toastHeight, setToastHeight] = useState(0);
  const toastRef = useCallback((toast: HTMLDivElement | null) => {
    if (!toast) return;
    const observer = new ResizeObserver(() => setToastHeight(toast.offsetHeight));
    observer.observe(toast);
    return () => { observer.disconnect(); setToastHeight(0); };
  }, []);
  const inCorner = workbooks.length > 0 && !compact;
  const place = inCorner ? inTheCorner(sidebarOpen) : IN_THE_MIDDLE;

  const sidebarLabel = sidebarOpen ? 'Hide workbooks' : 'Show workbooks';

  return (
    <div
      className="app-shell relative h-screen overflow-hidden"
      style={{ background: C.bg }}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
      onDrop={(e) => {
        // The sidebar's own drop zone handles its drops and marks them handled.
        if (e.defaultPrevented || !hasFiles(e)) return;
        e.preventDefault();
        forwardDroppedFiles(e.dataTransfer.files);
      }}
    >
      <div className="app-main absolute inset-0 flex flex-col">
        <GraphView
          workbooks={workbooks}
          changes={changes}
          highlightedFile={highlightedFile}
          openedSheet={openedSheet}
          onHighlightClear={() => setHighlightedFile(null)}
          hiddenFiles={hiddenFiles}
          onToggleHidden={handleToggleHidden}
          sidebarOpen={sidebarOpen}
          noticeShown={inCorner && (reading !== null || toastShown)}
          noticeHeight={inCorner ? toastHeight : 0}
        />
      </div>

      {reading ? <ReadingPill reading={reading} place={place} /> : toastShown && (
        <ImportToast
          ref={toastRef}
          place={place}
          message={{ error: [importMessage?.error, storageError].filter(Boolean).join('\n') || null, notice: importMessage?.notice ?? null }}
          onClose={closeToast}
        />
      )}

      {/* On a phone the sidebar covers most of the graph; tapping beside it closes it */}
      {compact && sidebarOpen && (
        <div
          data-testid="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
          style={{ position: 'absolute', inset: 0, zIndex: 44, background: 'rgba(0,0,0,0.25)' }}
        />
      )}

      <aside
        className="app-sidebar tg-glass flex flex-col"
        aria-label="Workbooks"
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
        style={{
          position: 'absolute', left: 8, top: 8, bottom: 8, width: SIDEBAR_WIDTH,
          borderRadius: 20, overflow: 'hidden', zIndex: compact ? 45 : 30,
          transform: sidebarOpen ? 'none' : `translateX(-${SIDEBAR_WIDTH + 24}px)`,
          opacity: sidebarOpen ? 1 : 0,
          transition: 'transform 0.35s cubic-bezier(0.2,0.8,0.2,1), opacity 0.25s',
        }}
      >
        <div style={{ height: 52, flexShrink: 0 }} />
        <div className="flex-1 min-h-0 overflow-hidden">
          <FilePanel
            workbooks={workbooks}
            onAddWorkbooks={handleAddWorkbooks}
            onRemoveWorkbook={handleRemoveWorkbook}
            onLocateFile={handleLocateFile}
            onOpenSheet={handleOpenSheet}
            onCompare={handleCompare}
            hiddenFiles={hiddenFiles}
            onToggleHidden={handleToggleHidden}
            onClearAll={handleClearAll}
            restoredCount={restoredCount}
            onRestoredDismiss={() => setRestoredCount(0)}
            storageError={storageError}
            onStorageErrorDismiss={() => setStorageError(null)}
            onReadingStart={startReading}
            whenRestored={whenRestored}
            message={importMessage}
            onMessage={setImportMessage}
          />
        </div>
        <div className="flex items-center gap-2" style={{ padding: '10px 18px 14px', fontSize: 11, color: C.textMuted }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          Stays on this device
        </div>
      </aside>

      <div
        className="tg-glass flex items-center"
        style={{ position: 'absolute', left: 16, top: 14, height: 36, gap: 8, padding: '0 4px 0 12px', borderRadius: 18, zIndex: compact ? 46 : 31 }}
      >
        <TangleLogo size={22} showText={false} />
        <button
          type="button"
          data-testid="sidebar-toggle"
          onClick={() => setSidebarOpen((open) => !open)}
          aria-label={sidebarLabel}
          title={sidebarLabel}
          aria-expanded={sidebarOpen}
          style={{
            width: 34, height: 28, border: 0, borderRadius: 14, padding: 0, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: sidebarOpen ? C.surfaceHi : 'transparent',
            color: sidebarOpen ? C.accent : C.textPrimary,
          }}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round" aria-hidden="true">
            <rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="M9.5 5v14" />
          </svg>
        </button>
      </div>
    </div>
  );
}
