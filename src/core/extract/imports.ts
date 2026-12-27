/** Imports and local exports of one file (1.5 and 1.6 of docs/query-conventions.md), and references to types (1.7). */
import type { Node } from '../parse/runtime.ts';
import { EdgeFlag, type ExportFact, type ImportFact, type ImportName, type RefFact } from '../types.ts';
import { bySpan, innermost, type Span } from './spans.ts';
import type { ParsedSource, Structure } from './structure.ts';
import { breaksToSpaces, collapseSpace, stripped, unquote, wellFormed } from './text.ts';

const NEVER = -1;

interface ImportSite extends Span {
  node: Node;
  /** From the first `@spec` node of the match to the last. */
  spec: Span | null;
  specAt: number;
  verbatim: boolean;
  alias: Node | null;
  aliasAt: number;
  flags: number;
  form: string | undefined;
  formAt: number;
  names: ImportName[];
}

interface BindingSite extends Span {
  /** The import captured in the same match, which the binding may stand beside; otherwise the import around it. */
  of: ImportSite | undefined;
  name: Node | null;
  setName: string | undefined;
  alias: Node | null;
  typeOnly: boolean;
}

interface ExportSite extends Span {
  node: Node;
  local: Node | null;
  alias: Node | null;
  setAlias: string | undefined;
}

export function readImports(source: ParsedSource): { imports: ImportFact[]; exports: ExportFact[] } {
  const { text, root, pack } = source;
  if (!pack.imports) return { imports: [], exports: [] };
  const { query, roles, sets } = pack.imports;
  const span = (node: Node): Span => ({ start: node.startIndex, end: node.endIndex });
  /** A name without quotes: `import { 'a-b' as c }` and `export { c as 'a-b' }` give names as strings. */
  const textOf = (node: Node): string => unquote(stripped(wellFormed(text.slice(node.startIndex, node.endIndex)), pack.nameStrip));

  const sites = new Map<number, ImportSite>();
  const bindings = new Map<number, BindingSite>();
  const exported = new Map<number, ExportSite>();
  const lazy: Span[] = [];
  const typeOnly: Span[] = [];

  for (const match of query.matches(root)) {
    const at = match.patternIndex;
    const set = sets[at]!;
    let imported: Node | undefined;
    let spec: Span | undefined;
    let alias: Node | undefined;
    let binding: Node | undefined;
    let name: Node | undefined;
    let exportNode: Node | undefined;
    for (const { name: capture, node } of match.captures) {
      switch (roles.get(capture)) {
        case 'import':
          imported ??= node;
          break;
        case 'spec':
          spec = spec ? { start: Math.min(spec.start, node.startIndex), end: Math.max(spec.end, node.endIndex) } : span(node);
          break;
        case 'alias':
          alias ??= node;
          break;
        case 'binding':
          binding ??= node;
          break;
        case 'name':
          name ??= node;
          break;
        case 'export':
          exportNode ??= node;
          break;
        case 'lazy':
          lazy.push(span(node));
          break;
        case 'typeonly':
          typeOnly.push(span(node));
          break;
        default:
          break;
      }
    }

    let importSite: ImportSite | undefined;
    if (imported) {
      importSite = sites.get(imported.id);
      if (!importSite) {
        importSite = { ...span(imported), node: imported, spec: null, specAt: NEVER, verbatim: false, alias: null, aliasAt: NEVER, flags: 0, form: undefined, formAt: NEVER, names: [] };
        sites.set(imported.id, importSite);
      }
      if (spec && at >= importSite.specAt) [importSite.spec, importSite.specAt, importSite.verbatim] = [spec, at, set.verbatim];
      if (!binding && !exportNode) {
        if (alias && at >= importSite.aliasAt) [importSite.alias, importSite.aliasAt] = [alias, at];
        importSite.flags |= set.flags;
      } else {
        importSite.flags |= set.flags & ~EdgeFlag.typeOnly;
      }
      if (set.form !== undefined && at >= importSite.formAt) [importSite.form, importSite.formAt] = [set.form, at];
    }

    // `@name`, `@alias` and `typeOnly` describe the binding or the export when the match has one, the module otherwise.
    if (binding) {
      let site = bindings.get(binding.id);
      if (!site) bindings.set(binding.id, (site = { ...span(binding), of: undefined, name: null, setName: undefined, alias: null, typeOnly: false }));
      site.of = importSite ?? site.of;
      site.name = name ?? site.name;
      site.alias = alias ?? site.alias;
      site.setName = set.name ?? site.setName;
      site.typeOnly ||= (set.flags & EdgeFlag.typeOnly) !== 0;
    } else if (exportNode) {
      let site = exported.get(exportNode.id);
      if (!site) exported.set(exportNode.id, (site = { ...span(exportNode), node: exportNode, local: null, alias: null, setAlias: undefined }));
      site.local = name ?? site.local;
      site.alias = alias ?? site.alias;
      site.setAlias = set.alias ?? site.setAlias;
    }
  }

  const all = [...sites.values()].sort(bySpan);
  const bound = [...bindings.values()].sort(bySpan);
  innermost(all, bound).forEach((around, i) => {
    const binding = bound[i]!;
    const site = binding.of ?? around;
    const name = binding.setName ?? (binding.name ? textOf(binding.name) : '');
    if (!site || name === '') return;
    const entry: ImportName = { name };
    const alias = binding.alias ? textOf(binding.alias) : name;
    if (alias !== name) entry.alias = alias;
    if (binding.typeOnly) entry.typeOnly = true;
    site.names.push(entry);
  });
  const inLazy = innermost(lazy, all);
  const inTypeOnly = innermost(typeOnly, all);

  const imports: ImportFact[] = [];
  all.forEach((site, i) => {
    if (!site.spec) return;
    const spec = breaksToSpaces(wellFormed(text.slice(site.spec.start, site.spec.end)));
    const flags = site.flags | (inLazy[i] ? EdgeFlag.lazy : 0) | (inTypeOnly[i] ? EdgeFlag.typeOnly : 0);
    imports.push({
      line: site.node.startPosition.row + 1,
      spec: site.verbatim ? spec : unquote(stripped(spec, pack.nameStrip)),
      ...(site.alias ? { alias: textOf(site.alias) } : {}),
      names: site.names,
      flags,
      ...(site.form !== undefined ? { form: site.form } : {}),
    });
  });

  const exports: ExportFact[] = [];
  for (const site of [...exported.values()].sort(bySpan)) {
    const local = site.local ? textOf(site.local) : '';
    if (local === '') continue;
    const name = site.setAlias ?? (site.alias ? textOf(site.alias) : local);
    exports.push({ name, local, line: site.node.startPosition.row + 1 });
  }
  return { imports, exports };
}

/** Every mention of a type that uses.scm captures and no declaration tells already, with the node of the innermost declaration around it. */
export function readRefs(source: ParsedSource, { scopes, named }: Structure): RefFact[] {
  const { text, root, pack } = source;
  if (!pack.uses) return [];
  const { query, roles } = pack.uses;

  const mentions = new Map<number, { ref: Node; qual: Node | null }>();
  for (const match of query.matches(root)) {
    let ref: Node | undefined;
    let qual: Node | undefined;
    for (const { name: capture, node } of match.captures) {
      const role = roles.get(capture);
      if (role === 'ref') ref ??= node;
      else if (role === 'qual') qual ??= node;
    }
    if (!ref) continue;
    const seen = mentions.get(ref.id);
    if (!seen) mentions.set(ref.id, { ref, qual: qual ?? null });
    else seen.qual ??= qual ?? null;
  }

  const found = [...mentions.values()].sort((a, b) => a.ref.startIndex - b.ref.startIndex);
  const spans = found.map(({ ref }) => ({ start: ref.startIndex, end: ref.endIndex }));
  const around = innermost(scopes, spans);
  const naming = innermost(named, spans);
  const refs: RefFact[] = [];
  found.forEach(({ ref, qual }, i) => {
    const name = collapseSpace(wellFormed(text.slice(ref.startIndex, ref.endIndex)));
    if (name === '' || naming[i]) return;
    refs.push({
      name,
      ...(qual ? { qual: collapseSpace(wellFormed(text.slice(qual.startIndex, qual.endIndex))) } : {}),
      line: ref.startPosition.row + 1,
      from: around[i]?.index ?? -1,
    });
  });
  return refs;
}
