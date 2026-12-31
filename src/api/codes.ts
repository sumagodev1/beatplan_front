/**
 * A code the server answers from a list that can grow (the kind of a log row, a reason, a source). `z.enum` refuses a
 * value it does not know, and with it the whole answer: one row of a new kind makes a list page fail (GAPS 2026-12-31,
 * FORM_ANSWER). `openCode` takes every code. Its type keeps the known values for the editor and still says that others
 * are possible, so tsc refuses a table (`Record<Kind, …>`) that is read without a fallback.
 *
 * Use it for answers. What the web SENDS, and codes it decides by where a wrong guess could do harm (channels, scopes,
 * roles), stay `z.enum`.
 */
import { z } from 'zod';

export type OpenCode<K extends string> = K | (string & {});

export function openCode<const V extends readonly string[]>(known: V): z.ZodType<OpenCode<V[number]>, OpenCode<V[number]>> {
  return z.string().min(1).meta({ known: [...known] }) as unknown as z.ZodType<OpenCode<V[number]>, OpenCode<V[number]>>;
}

/** The place of a code in a list, for sorting; a code this web does not know comes last. */
export const placeOf = (known: readonly string[], code: string): number => {
  const i = known.indexOf(code);
  return i < 0 ? known.length : i;
};

/** The value a table has for a code; `fallback` for a code this web does not know (never a member of Object.prototype). */
export const byCode = <T>(table: Readonly<Record<string, T>>, code: string, fallback: T): T => (Object.hasOwn(table, code) ? table[code]! : fallback);
