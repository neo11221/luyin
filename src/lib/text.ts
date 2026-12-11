import type { Font } from 'opentype.js'
import type { PlaqueFields } from './types'

type Poly = [number, number][]

interface PathCommand {
  type: string
  x: number
  y: number
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface TextLine {
  text: string
  weight: number
}

function cubic(p0: number[], p1: number[], p2: number[], p3: number[], t: number): [number, number] {
  const u = 1 - t
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
  ]
}

function quadratic(p0: number[], p1: number[], p2: number[], t: number): [number, number] {
  const u = 1 - t
  return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]
}

function contoursFromCommands(commands: PathCommand[]): Poly[] {
  const contours: Poly[] = []
  let current: Poly = []
  const steps = 7
  const push = (x: number, y: number) => {
    const point: [number, number] = [x, y]
    const prev = current[current.length - 1]
    if (!prev || Math.hypot(point[0] - prev[0], point[1] - prev[1]) > 0.04) current.push(point)
  }
  for (const command of commands) {
    if (command.type === 'M') {
      if (current.length >= 3) contours.push(current)
      current = [[command.x, command.y]]
    } else if (command.type === 'L') {
      push(command.x, command.y)
    } else if (command.type === 'Q') {
      const p0 = current[current.length - 1] ?? [command.x, command.y]
      const p1 = [command.x1, command.y1]
      const p2 = [command.x, command.y]
      for (let step = 1; step <= steps; step++) push(...quadratic(p0, p1, p2, step / steps))
    } else if (command.type === 'C') {
      const p0 = current[current.length - 1] ?? [command.x, command.y]
      const p1 = [command.x1, command.y1]
      const p2 = [command.x2, command.y2]
      const p3 = [command.x, command.y]
      for (let step = 1; step <= steps; step++) push(...cubic(p0, p1, p2, p3, step / steps))
    } else if (command.type === 'Z') {
      if (current.length >= 3) {
        const first = current[0]
        const last = current[current.length - 1]
        if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05) current.pop()
        if (current.length >= 3) contours.push(current)
      }
      current = []
    }
  }
  if (current.length >= 3) contours.push(current)
  return contours
}

export function missingGlyphs(font: Font, text: string): string[] {
  const missing = new Set<string>()
  for (const char of text) {
    if (char.trim() === '') continue
    const glyph = font.charToGlyph(char)
    if (!glyph || glyph.index === 0 || glyph.name === '.notdef') missing.add(char)
  }
  return [...missing]
}

function keepSupported(font: Font, text: string, missing: Set<string>): string {
  let out = ''
  for (const char of text) {
    if (char.trim() === '') {
      out += char
      continue
    }
    const glyph = font.charToGlyph(char)
    if (!glyph || glyph.index === 0 || glyph.name === '.notdef') missing.add(char)
    else out += char
  }
  return out.replace(/\s+/g, ' ').trim()
}

export function linesFromFields(fields: PlaqueFields): TextLine[] {
  const stats = [fields.distance, fields.time, fields.elevation].map((part) => part.trim()).filter(Boolean).join('   ')
  return [
    { text: fields.title.trim(), weight: 1.22 },
    { text: fields.date.trim(), weight: 0.58 },
    { text: stats, weight: 0.74 },
    { text: fields.name.trim(), weight: 0.68 },
  ].filter((line) => line.text.length > 0)
}

/** Glyph outlines in font space, Y downward, stacked from the top. Holes keep the font's original winding. */
export function layoutText(font: Font, lines: TextLine[]): { polygons: Poly[]; missing: string[] } {
  const missing = new Set<string>()
  const usable = lines
    .map((line) => ({ text: keepSupported(font, line.text, missing), weight: line.weight }))
    .filter((line) => line.text.length > 0)
  if (!usable.length) return { polygons: [], missing: [...missing] }

  const baseSize = 120
  let cursor = 0
  const polygons: Poly[] = []
  for (const line of usable) {
    const size = baseSize * line.weight
    const path = font.getPath(line.text, 0, cursor, size)
    polygons.push(...contoursFromCommands(path.commands as PathCommand[]))
    cursor += size * 1.28
  }
  return { polygons, missing: [...missing] }
}
