export type MigrationAction = 'move' | 'group' | 'exclude';
export type UnmatchedMode = 'rules' | 'leave';

/** One pass in the migration. Several extensions share the same how and where. */
export interface MigrationDecision {
  id: string;
  extensions: string[];
  action: MigrationAction;
  /** Empty uses the run's destination root. */
  destination: string;
  /** Group folder, or a move-folder override. Empty move uses the extension rule. */
  folder: string;
}

export interface Placement {
  kind: 'move' | 'group' | 'rules' | 'leave';
  destinationRoot: string;
  folder: string;
}

export function normalizeExtensionToken(token: string): string | null {
  const trimmed = token.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === '*' || trimmed === '.*' || trimmed === 'all') return '*';
  return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
}

/** Accepts ".png, jpg webp" and returns unique dotted extensions, in order. */
export function parseExtensionList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const ext = normalizeExtensionToken(part);
    if (!ext || seen.has(ext)) continue;
    seen.add(ext);
    out.push(ext);
  }
  return out;
}

function activeDecisions(decisions: MigrationDecision[]): MigrationDecision[] {
  return decisions.filter((decision) => decision.extensions.length > 0);
}

/**
 * First matching decision wins. With no usable decisions, every file follows
 * the extension rules, even if unmatched is "leave".
 */
export function resolvePlacement(
  ext: string,
  decisions: MigrationDecision[],
  unmatched: UnmatchedMode,
  rules: Record<string, string>,
  runDestination: string,
): Placement {
  const normalizedExt = ext.toLowerCase();
  const active = activeDecisions(decisions);
  const match = active.find(
    (decision) => decision.extensions.includes('*') || decision.extensions.includes(normalizedExt),
  );

  if (!match) {
    if (active.length > 0 && unmatched === 'leave') {
      return { kind: 'leave', destinationRoot: runDestination, folder: '' };
    }
    return {
      kind: 'rules',
      destinationRoot: runDestination,
      folder: rules[normalizedExt] || 'MISC',
    };
  }

  if (match.action === 'exclude') {
    return { kind: 'leave', destinationRoot: runDestination, folder: '' };
  }

  const root = match.destination.trim() || runDestination;
  if (match.action === 'group') {
    return { kind: 'group', destinationRoot: root, folder: match.folder.trim() || 'GROUPED' };
  }
  return {
    kind: 'move',
    destinationRoot: root,
    folder: match.folder.trim() || rules[normalizedExt] || 'MISC',
  };
}
