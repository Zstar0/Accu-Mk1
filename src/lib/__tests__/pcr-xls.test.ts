import { describe, expect, it } from 'vitest'
import { readXls } from '@/lib/pcr-xls'
import { makeXls } from '@/test/qs-export'

describe('readXls', () => {
  it('reads strings, numbers, blanks and booleans from two sheets', () => {
    const sheets = {
      'Sample Setup': [
        ['Well', 'Name'],
        ['A1', 'P-0101'],
      ],
      Results: [
        ['CT'],
        [28.454],
        ['Undetermined'],
        [],
        ['µ°—', '', 'c', true, false, -3],
      ],
    }
    expect(readXls(makeXls(sheets))).toEqual(sheets)
  })

  it('reads strings that run on into a second record', () => {
    const rows = Array.from({ length: 400 }, (_, i) => [
      `sample ${i} — µ value ° x`,
      `P-${1000 + i}-S03 plain ascii text`,
    ])
    expect(readXls(makeXls({ Results: rows }, { splitSst: true }))).toEqual({
      Results: rows,
    })
  })

  it('reads compact numbers, and a small workbook kept in the mini stream', () => {
    const S = [['Ct', 37, 28.45, -3, 36.99]]
    expect(readXls(makeXls({ S }, { numbers: 'rk', mini: true }))).toEqual({
      S,
    })
  })

  it('refuses an .xlsx by name, and anything else', () => {
    const text = (s: string) => new TextEncoder().encode(s)
    expect(() => readXls(text('PK\x03\x04rest'))).toThrow(
      /not the Data Results copy/
    )
    const whole = makeXls({ A: [['x']] })
    for (const bad of [
      new Uint8Array(0),
      text('Sample Name,CT\n'),
      whole.subarray(0, 700),
    ])
      expect(() => readXls(bad)).toThrow(
        /not an Excel \.xls file|could not be read/
      )
  })

  it('a file damaged anywhere is refused or read, and never hangs', () => {
    const whole = makeXls({
      Results: [
        ['Sample Name', 'CT'],
        ['P-1', 30],
      ],
    })
    for (let at = 0; at < whole.length; at += 37) {
      const bad = whole.slice()
      bad.fill(0xff, at, at + 4)
      try {
        readXls(bad)
      } catch (e) {
        expect((e as Error).message).toMatch(/^This (is not|\.xls could not)/)
      }
    }
  })
})
