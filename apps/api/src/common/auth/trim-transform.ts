import type { TransformFnParams } from 'class-transformer';

/** `@Transform(trimmed)`: quita los espacios de los extremos antes de validar (solo si es texto). */
export const trimmed = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : value;
