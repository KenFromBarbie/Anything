import * as React from "react";
import { Binary, Search } from "lucide-react";

import { cn } from "@/shared/lib/cn";

/**
 * A program an agent took apart with Ghidra (`reverse.py`, the Office tool):
 * a `.binary.json` with the program's facts, sections, imports, exports,
 * strings and functions (callers, callees, disassembly, decompiled C).
 */
type Edge = [name: string, address: string];
type Fn = {
  name: string;
  address: string;
  size: number;
  signature: string;
  thunk?: boolean;
  callers: Edge[];
  callees: Edge[];
  disassembly: [address: string, bytes: string, text: string][];
  decompiled?: string;
};
export type BinaryFile = {
  format: "anything-binary";
  version: number;
  tool?: string;
  program: {
    name: string;
    path?: string;
    format?: string;
    language?: string;
    compiler?: string;
    imageBase?: string;
    sha256?: string;
    size?: number;
    entryPoints?: string[];
  };
  sections: { name: string; start: string; end: string; size: number; perms: string; initialized: boolean }[];
  imports: { name: string; library: string }[];
  exports: { name: string; address: string }[];
  strings: { address: string; value: string }[];
  functions: Fn[];
};

function useBinary(src: string) {
  const [state, setState] = React.useState<BinaryFile | "error" | null>(null);
  React.useEffect(() => {
    let gone = false;
    setState(null);
    fetch(src)
      .then((r) => r.json())
      .then((data: BinaryFile) => {
        if (!gone) setState(data?.format === "anything-binary" ? data : "error");
      })
      .catch(() => !gone && setState("error"));
    return () => {
      gone = true;
    };
  }, [src]);
  return state;
}

const bytes = (n?: number) =>
  n == null ? "" : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(0)} KB` : `${n} B`;

/** The card's look: the program's name and a few counts. */
export function BinaryThumb({ src }: { src: string }) {
  const data = useBinary(src);
  if (!data || data === "error") return null;
  return (
    <div className="flex h-full flex-col justify-center gap-1 bg-[#14161c] p-4 font-mono text-[11px] text-emerald-300/90">
      <div className="flex items-center gap-2 text-sm text-white">
        <Binary className="h-4 w-4" />
        {data.program.name}
      </div>
      <div className="text-white/50">{data.program.format} · {data.program.language}</div>
      <div>{data.functions.length} functions · {data.imports.length} imports</div>
      <div className="truncate text-white/40">{data.functions.find((f) => f.decompiled)?.signature}</div>
    </div>
  );
}

type Tab = "code" | "asm" | "calls";
type Overview = "functions" | "imports" | "exports" | "sections" | "strings";

/** The whole thing: a function list beside the chosen function's code. */
export function BinaryViewer({ src }: { src: string }) {
  const data = useBinary(src);
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<Tab>("code");
  const [overview, setOverview] = React.useState<Overview>("functions");
  const [decompiledOnly, setDecompiledOnly] = React.useState(false);

  const fns = React.useMemo(() => (data && data !== "error" ? data.functions : []), [data]);
  const byAddress = React.useMemo(() => new Map(fns.map((f) => [f.address, f])), [fns]);
  const shown = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return fns.filter(
      (f) =>
        (!decompiledOnly || f.decompiled) &&
        (!q || f.name.toLowerCase().includes(q) || f.address.includes(q)),
    );
  }, [fns, query, decompiledOnly]);

  if (data === "error") {
    return <p className="p-6 text-sm text-muted-foreground">This analysis couldn't be read.</p>;
  }
  if (!data) return null;

  // Opens on the program's entry point (where it starts), else the first
  // decompiled function.
  const entry = data.program.entryPoints?.map((a) => byAddress.get(a)).find(Boolean);
  const current = (picked && byAddress.get(picked)) || entry || fns.find((f) => f.decompiled) || fns[0];
  const go = (address: string) => {
    if (!byAddress.has(address)) return;
    setPicked(address);
    setOverview("functions");
  };
  const p = data.program;

  return (
    <div className="flex h-full min-h-[480px] flex-col bg-[#101217] text-[13px] text-white/90">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-white/10 px-4 py-2">
        <span className="flex items-center gap-2 font-medium text-white">
          <Binary className="h-4 w-4 text-emerald-400" />
          {p.name}
        </span>
        <span className="text-white/50">{p.format}</span>
        <span className="font-mono text-white/50">{p.language}</span>
        {p.size ? <span className="text-white/50">{bytes(p.size)}</span> : null}
        {p.imageBase ? <span className="font-mono text-white/50">base {p.imageBase}</span> : null}
        <span className="ml-auto text-xs text-white/35">{data.tool}</span>
      </div>
      <div className="flex gap-1 border-b border-white/10 px-2 py-1 text-xs">
        {(
          [
            ["functions", `Functions ${fns.length}`],
            ["imports", `Imports ${data.imports.length}`],
            ["exports", `Exports ${data.exports.length}`],
            ["sections", `Sections ${data.sections.length}`],
            ["strings", `Strings ${data.strings.length}`],
          ] as [Overview, string][]
        ).map(([id, label]) => (
          <button
            className={cn(
              "rounded px-2.5 py-1 text-white/60 hover:bg-white/5",
              overview === id && "bg-white/10 text-white",
            )}
            key={id}
            onClick={() => setOverview(id)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {overview === "functions" ? (
        <div className="flex min-h-0 flex-1">
          <div className="flex w-72 shrink-0 flex-col border-r border-white/10">
            <div className="flex items-center gap-2 border-b border-white/10 px-2 py-1.5">
              <Search className="h-3.5 w-3.5 text-white/40" />
              <input
                aria-label="Find a function"
                className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-white/30"
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name or address"
                value={query}
              />
            </div>
            <label className="flex items-center gap-2 border-b border-white/10 px-2 py-1 text-[11px] text-white/50">
              <input
                checked={decompiledOnly}
                onChange={(e) => setDecompiledOnly(e.target.checked)}
                type="checkbox"
              />
              Decompiled only
            </label>
            <div className="min-h-0 flex-1 overflow-auto">
              {shown.slice(0, 2000).map((f) => (
                <button
                  className={cn(
                    "flex w-full items-baseline gap-2 px-2 py-1 text-left font-mono text-[11px] hover:bg-white/5",
                    current?.address === f.address && "bg-emerald-500/15",
                  )}
                  key={f.address}
                  onClick={() => setPicked(f.address)}
                  type="button"
                >
                  <span className="shrink-0 text-white/35">{f.address}</span>
                  <span className={cn("truncate", f.decompiled ? "text-white" : "text-white/55")}>{f.name}</span>
                </button>
              ))}
            </div>
          </div>
          {current ? (
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="border-b border-white/10 px-3 py-2 font-mono text-xs">
                <div className="truncate text-emerald-300">{current.signature}</div>
                <div className="text-white/40">
                  {current.address} · {current.size} bytes · {current.callers.length} callers · {current.callees.length} callees
                </div>
              </div>
              <div className="flex gap-1 border-b border-white/10 px-2 py-1 text-xs">
                {(
                  [
                    ["code", "Decompiled"],
                    ["asm", "Disassembly"],
                    ["calls", "Calls"],
                  ] as [Tab, string][]
                ).map(([id, label]) => (
                  <button
                    className={cn("rounded px-2.5 py-1 text-white/60 hover:bg-white/5", tab === id && "bg-white/10 text-white")}
                    key={id}
                    onClick={() => setTab(id)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-5">
                {tab === "code" ? (
                  current.decompiled ? (
                    <pre className="whitespace-pre">{current.decompiled}</pre>
                  ) : (
                    <p className="font-sans text-white/50">
                      Not decompiled in this analysis. Ask the agent to run reverse.py again with --only {current.name}.
                    </p>
                  )
                ) : tab === "asm" ? (
                  <table>
                    <tbody>
                      {current.disassembly.map(([address, hex, text]) => (
                        <tr key={address}>
                          <td className="pr-4 text-white/35">{address}</td>
                          <td className="pr-4 text-white/30">{hex}</td>
                          <td className="whitespace-pre text-white/90">{text}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="grid grid-cols-2 gap-6 font-sans">
                    {(
                      [
                        ["Called by", current.callers],
                        ["Calls", current.callees],
                      ] as [string, Edge[]][]
                    ).map(([title, list]) => (
                      <div key={title}>
                        <div className="mb-1 text-white/50">{title}</div>
                        {list.length === 0 ? <div className="text-white/30">None</div> : null}
                        {list.map(([name, address]) => (
                          <button
                            className="block w-full truncate rounded px-1 py-0.5 text-left font-mono text-[11px] hover:bg-white/5 disabled:opacity-50"
                            disabled={!byAddress.has(address)}
                            key={address}
                            onClick={() => go(address)}
                            type="button"
                          >
                            <span className="text-white/35">{address}</span> {name}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs">
          <table className="w-full">
            <tbody>
              {overview === "imports"
                ? data.imports.map((i) => (
                    <tr key={`${i.library}:${i.name}`}>
                      <td className="pr-6 text-white/45">{i.library}</td>
                      <td>{i.name}</td>
                    </tr>
                  ))
                : overview === "exports"
                  ? data.exports.map((e) => (
                      <tr key={e.address}>
                        <td className="pr-6 text-white/45">{e.address}</td>
                        <td>
                          <button className="hover:underline" onClick={() => go(e.address)} type="button">
                            {e.name}
                          </button>
                        </td>
                      </tr>
                    ))
                  : overview === "sections"
                    ? data.sections.map((s) => (
                        <tr key={s.start}>
                          <td className="pr-6">{s.name}</td>
                          <td className="pr-6 text-white/45">{s.start}–{s.end}</td>
                          <td className="pr-6 text-white/45">{bytes(s.size)}</td>
                          <td className="text-emerald-300">{s.perms}</td>
                        </tr>
                      ))
                    : data.strings.map((s) => (
                        <tr key={s.address}>
                          <td className="whitespace-nowrap pr-6 align-top text-white/45">{s.address}</td>
                          <td className="break-all">{s.value}</td>
                        </tr>
                      ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
