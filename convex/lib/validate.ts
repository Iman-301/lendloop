import { ConvexError } from "convex/values";

export function cleanText(value: string, label: string, min: number, max: number): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length < min) throw new ConvexError(`${label} must be at least ${min} characters.`);
  if (trimmed.length > max) throw new ConvexError(`${label} must be at most ${max} characters.`);
  return trimmed;
}

export const LIMITS = {
  toolName: { min: 2, max: 80 },
  description: { min: 0, max: 500 },
} as const;
