import { useEffect } from 'react';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useStore } from './store';
import { ProjectManager } from './components/ProjectManager';
import { Editor } from './components/Editor';

export default function App() {
  const screen = useStore((s) => s.screen);
  const ready = useStore((s) => s.ready);
  const init = useStore((s) => s.init);
  const toast = useStore((s) => s.toast);
  const dismissToast = useStore((s) => s.dismissToast);

  useEffect(() => { void init(); }, [init]);

  return (
    <div className="app-root">
      {!ready ? (
        <div className="boot"><div className="boot-mark">PocketCut</div><div className="boot-sub">Starting the editor…</div></div>
      ) : screen === 'editor' ? <Editor /> : <ProjectManager />}
      {toast ? (
        <div className={`toast ${toast.kind}`} role="status" data-testid="toast">
          {toast.kind === 'success' ? <CheckCircle2 size={19} /> : toast.kind === 'error' ? <XCircle size={19} /> : <Info size={19} />}
          <span>{toast.text}</span>
          <button type="button" onClick={() => dismissToast(toast.id)} aria-label="Dismiss message"><X size={17} /></button>
        </div>
      ) : null}
    </div>
  );
}
