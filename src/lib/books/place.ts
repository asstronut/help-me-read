import { z } from 'zod';
import type { ReadingLocation } from '@/lib/types';

const LocationSchema = z.union([
  z.strictObject({ page: z.number().int().min(1) }),
  z.strictObject({ cfi: z.string().min(1) }),
]);

const MAX_CHAPTER_CHARS = 200;

// A long label is cut, not refused: a refusal would stop the place being saved at all.
const ChapterSchema = z
  .string()
  .trim()
  .min(1)
  .transform((label) => [...label].slice(0, MAX_CHAPTER_CHARS).join(''))
  .nullable()
  .optional();

export type Place = {
  location: ReadingLocation;
  progress: number | undefined;
  /** A string names the chapter, null says no chapter covers the place, undefined is left out. */
  chapter: string | null | undefined;
};

/**
 * A place in a book from a request body: a location, optionally with how far through the book it
 * is (0 to 1) and the chapter it is in, which the Library shows. Null when it is not valid.
 */
export function parsePlace(raw: unknown): Place | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { progress, chapter, ...rest } = raw as Record<string, unknown>;
  const location = LocationSchema.safeParse(rest);
  const fraction = z.number().min(0).max(1).optional().safeParse(progress);
  const label = ChapterSchema.safeParse(chapter);
  if (!location.success || !fraction.success || !label.success) return null;
  return { location: location.data, progress: fraction.data, chapter: label.data };
}
