import { Trash2 } from 'lucide-react';
import { useLive } from '../store/AppStore';
import { controller } from '../store/LiveController';
import { Panel } from './ui';

export function NoteHistory() {
  const history = useLive((l) => l.history);
  const items = history.slice(-40).reverse();
  return (
    <Panel title="Note history" testId="note-history" right={<button title="Clear session" className="text-zinc-500 hover:text-zinc-200" onClick={() => controller.resetSession()}><Trash2 size={14} /></button>}>
      {items.length === 0 ? (
        <p className="text-xs text-zinc-500">Detected notes will appear here.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {items.map((h, i) => (
            <span key={h.id} title={`${h.duration ? h.duration.toFixed(2) + ' s' : 'sounding'}${h.string !== undefined ? ` · string ${6 - h.string} fret ${h.fret}${h.estimated ? ' (est.)' : ''}` : ''}${h.articulation && h.articulation !== 'picked' ? ' · ' + h.articulation : ''}`}
              className={`rounded-md px-2 py-0.5 font-mono text-xs ring-1 ${i === 0 ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40' : h.source === 'simulation' ? 'bg-violet-500/10 text-violet-200 ring-violet-400/20' : 'bg-ink-900 text-zinc-300 ring-white/10'}`}
              style={{ opacity: 1 - i / 55 }}>
              {h.name}
            </span>
          ))}
        </div>
      )}
    </Panel>
  );
}
