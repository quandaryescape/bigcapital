import { compact } from '../util.js';

/** Drops display-only duplicates (formatted_*, *_formatted) and empty values. */
export function stripFormatted<T>(value: T): T {
  const strip = (v: any): any => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(v)) {
        if (key.startsWith('formatted_') || key.endsWith('_formatted')) continue;
        out[key] = strip(inner);
      }
      return out;
    }
    return v;
  };
  return compact(strip(value));
}

interface TableColumn {
  key?: string;
  label?: string;
  children?: TableColumn[];
}
interface TableRow {
  cells?: Array<{ value?: unknown; key?: string }>;
  children?: TableRow[];
  rowTypes?: unknown[];
}

/**
 * Renders a Bigcapital `application/json+table` report as indented text rows,
 * which is far more compact for a language model than the nested JSON.
 */
export function renderTable(table: { columns?: TableColumn[]; rows?: TableRow[] }): string {
  const leafLabels = (columns: TableColumn[] = [], prefix = ''): string[] =>
    columns.flatMap((column) => {
      const label = [prefix, column.label ?? column.key ?? ''].filter(Boolean).join(' / ');
      return column.children?.length ? leafLabels(column.children, label) : [label];
    });
  const lines = [leafLabels(table.columns).join(' | ')];
  const visit = (rows: TableRow[] = [], depth = 0) => {
    for (const row of rows) {
      const cells = (row.cells ?? []).map((cell) => (cell?.value === undefined || cell?.value === null ? '' : String(cell.value)));
      if (cells.some((c) => c !== '')) lines.push('  '.repeat(depth) + cells.join(' | '));
      visit(row.children, depth + 1);
    }
  };
  visit(table.rows);
  return lines.join('\n');
}
