// Draws a form from a JSON Schema (forms and mail actions), and reads it back.
// Handles the shapes units use: text, numbers, yes/no, choices and dates.

export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

interface Prop {
  type?: string | string[];
  enum?: unknown[];
  description?: string;
  title?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  format?: string;
  default?: unknown;
}
export interface ObjectSchema { type?: string; properties?: Record<string, Prop>; required?: string[] }

const label = (key: string, p: Prop) => p.title || p.description || key.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const typeOf = (p: Prop): string => (Array.isArray(p.type) ? p.type.find(t => t !== 'null') ?? 'string' : p.type ?? 'string');

type Choice = { id: string; name: string };

export interface FieldOptions {
  /**
   * From a mail action's args. A list turns a single text field into a list to
   * pick from; {field: list} does that for each named field.
   */
  choices?: Choice[] | Record<string, Choice[]>;
  /** From a mail action's args: {field: value} to pre-fill. */
  defaults?: Record<string, unknown>;
}

/** Returns the fields' HTML. `prefix` keeps ids unique on a page. */
export function formFields(schema: ObjectSchema, prefix: string, opts: FieldOptions = {}): string {
  const props = schema.properties ?? {};
  const keys = Object.keys(props);
  const req = new Set(schema.required ?? []);
  const choicesFor = (key: string): Choice[] | undefined => {
    const c = opts.choices;
    if (Array.isArray(c)) return keys.length === 1 ? c : undefined;
    return c && Array.isArray(c[key]) ? c[key] : undefined;
  };
  return keys.map(key => {
    const p = props[key];
    const id = `${prefix}-${key}`;
    const t = typeOf(p);
    const name = `${esc(label(key, p))}${req.has(key) ? '' : ' (optional)'}`;
    const given = opts.defaults?.[key];
    const value = given ?? p.default;
    const has = value !== undefined && value !== null;
    const sel = (v: unknown) => (has && String(v) === String(value) ? ' selected' : '');
    const list = t === 'string' ? choicesFor(key) : undefined;
    if (list) {
      const known = !has || list.some(c => String(c.id) === String(value));
      return `<label class="fld" for="${id}">${name}<select id="${id}" name="${esc(key)}" data-type="string">${has ? '' : '<option value=""></option>'}${known ? '' : `<option value="${esc(value)}" selected>${esc(value)}</option>`}${list.map(c => `<option value="${esc(c.id)}"${sel(c.id)}>${esc(c.name)}</option>`).join('')}</select></label>`;
    }
    if (p.enum) {
      return `<label class="fld" for="${id}">${name}<select id="${id}" name="${esc(key)}" data-type="${t}">${req.has(key) ? '' : '<option value=""></option>'}${p.enum.map(o => `<option value="${esc(o)}"${sel(o)}>${esc(o)}</option>`).join('')}</select></label>`;
    }
    if (t === 'boolean') {
      return `<label class="fld check" for="${id}"><input type="checkbox" id="${id}" name="${esc(key)}" data-type="boolean"${value === true ? ' checked' : ''}> ${esc(label(key, p))}</label>`;
    }
    const val = has ? ` value="${esc(value)}"` : '';
    if (t === 'number' || t === 'integer') {
      const min = p.minimum ?? (p.exclusiveMinimum != null ? p.exclusiveMinimum + (t === 'integer' ? 1 : 0) : undefined);
      return `<label class="fld" for="${id}">${name}<input type="number" id="${id}" name="${esc(key)}" data-type="${t}" step="${t === 'integer' ? 1 : 'any'}"${min != null ? ` min="${min}"` : ''}${p.maximum != null ? ` max="${p.maximum}"` : ''}${val} inputmode="decimal"></label>`;
    }
    const inputType = p.format === 'date' || /YYYY-MM-DD/.test(p.description ?? '') ? 'date' : p.format === 'date-time' ? 'datetime-local' : 'text';
    const long = /note|body|text|comment|answer/i.test(key) && inputType === 'text';
    return long
      ? `<label class="fld" for="${id}">${name}<textarea id="${id}" name="${esc(key)}" data-type="string" rows="3">${has ? esc(value) : ''}</textarea></label>`
      : `<label class="fld" for="${id}">${name}<input type="${inputType}" id="${id}" name="${esc(key)}" data-type="string"${val}></label>`;
  }).join('');
}

/** Reads the fields back into a value; empty optional fields are left out. */
export function readFields(root: HTMLElement): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-type]').forEach(el => {
    const t = el.dataset.type;
    const key = el.name;
    if (t === 'boolean') { out[key] = (el as HTMLInputElement).checked; return; }
    const v = el.value.trim();
    if (v === '') return;
    out[key] = t === 'number' || t === 'integer' ? Number(v) : v;
  });
  return out;
}
