/** Collapsible, colour-coded JSON with AI / DOC markers on the fields the AI or an attachment filled. */
import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

const EMPTY = new Set();

export function Marker({ kind }) {
  return kind === 'ai' ? (
    <span title="Filled by the AI model" className="ml-1.5 rounded bg-violet-500/15 px-1 py-px align-middle font-sans text-[10px] font-semibold text-violet-700 dark:text-violet-300">AI</span>
  ) : (
    <span title="Taken from an attachment" className="ml-1.5 rounded bg-emerald-500/15 px-1 py-px align-middle font-sans text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">DOC</span>
  );
}

function Primitive({ value }) {
  if (value === null || value === undefined) return <span className="j-lit">null</span>;
  if (typeof value === 'string') return <span className="j-str">{JSON.stringify(value)}</span>;
  if (typeof value === 'number') return <span className="j-num">{String(value)}</span>;
  return <span className="j-lit">{String(value)}</span>;
}

function Node({ name, value, path, depth, aiPaths, docPaths, expandDepth, last }) {
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object';
  const [open, setOpen] = useState(depth < expandDepth);
  const comma = last ? '' : <span className="j-punc">,</span>;
  const named = name !== undefined;
  const label = named && <><span className="j-key">&quot;{name}&quot;</span><span className="j-punc">: </span></>;
  const marker = named && (<>{docPaths.has(path) && <Marker kind="doc" />}{aiPaths.has(path) && <Marker kind="ai" />}</>);
  const indent = { paddingLeft: depth ? 16 : 0 };

  if (!isObject) {
    return <div style={indent} className="break-all whitespace-pre-wrap">{label}<Primitive value={value} />{comma}{marker}</div>;
  }
  const entries = isArray ? value.map((v, i) => [String(i), v]) : Object.entries(value);
  const [openBr, closeBr] = isArray ? ['[', ']'] : ['{', '}'];
  if (!entries.length) return <div style={indent}>{label}<span className="j-punc">{openBr}{closeBr}</span>{comma}{marker}</div>;

  return (
    <div style={indent}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open}
        className="-ml-4 inline-flex w-4 items-center justify-center text-fg-3 hover:text-fg">
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      </button>
      {label}<span className="j-punc">{openBr}</span>{marker}
      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="j-punc px-1 hover:text-fg">
          … {entries.length} {isArray ? (entries.length === 1 ? 'item' : 'items') : 'keys'} {closeBr}{comma}
        </button>
      )}
      {open && (
        <>
          {entries.map(([key, child], index) => (
            <Node key={key} name={isArray ? undefined : key} value={child} path={path ? `${path}.${key}` : key} depth={depth + 1}
              aiPaths={aiPaths} docPaths={docPaths} expandDepth={expandDepth} last={index === entries.length - 1} />
          ))}
          <div><span className="j-punc">{closeBr}</span>{comma}</div>
        </>
      )}
    </div>
  );
}

/** `version` re-mounts the tree (expand all / collapse all). */
export function RecordJson({ value, aiPaths = EMPTY, docPaths = EMPTY, expandDepth = 1, version = 0 }) {
  return (
    <div key={version} className="pl-4 font-mono text-[12.5px] leading-[1.6] text-fg" data-testid="json-viewer">
      <Node value={value} path="" depth={0} aiPaths={aiPaths} docPaths={docPaths} expandDepth={expandDepth} last />
    </div>
  );
}
