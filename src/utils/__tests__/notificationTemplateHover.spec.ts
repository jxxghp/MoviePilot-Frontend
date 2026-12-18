import { describe, expect, it } from 'vitest'
import {
  formatTemplateHoverValue,
  formatTemplateValuePreview,
  resolveTemplateHover,
  templateLocalNames,
} from '@/utils/notificationTemplateHover'
import type { Ace } from 'ace-builds'

function tokens(...values: Array<[string, string]>): Ace.Token[] {
  return values.map(([value, type]) => ({ value, type }))
}

describe('notificationTemplateHover', () => {
  it('resolves a root variable and nested property from token positions', () => {
    const target = resolveTemplateHover(
      tokens(
        ['{{', 'constant.language.jinja2'],
        [' ', 'text'],
        ['media', 'identifier'],
        ['.', 'punctuation.operator.jinja2'],
        ['title', 'identifier'],
        [' }}', 'constant.language.jinja2'],
      ),
      12,
      { media: { title: '战车椅子' } },
    )
    expect(target).toEqual({ path: 'media.title', value: '战车椅子', start: 9, end: 14 })
  })

  it('does not resolve filters, calls, local bindings, or missing values', () => {
    const values = { title_year: 2026, default: 'wrong' }
    expect(
      resolveTemplateHover(
        tokens(
          ['{{', 'constant.language.jinja2'],
          [' ', 'text'],
          ['title_year', 'variable.language.jinja2'],
          [' ', 'text'],
          ['|', 'keyword.operator.other.jinja2'],
          [' ', 'text'],
          ['default', 'support.function.jinja2'],
          ['(', 'paren.lparen'],
          [')', 'paren.rparen'],
          [' }}', 'constant.language.jinja2'],
        ),
        22,
        values,
      ),
    ).toBeNull()
    expect(
      resolveTemplateHover(
        tokens(
          ['{%', 'keyword.control.jinja2'],
          [' ', 'text'],
          ['for', 'keyword.control.jinja2'],
          [' ', 'text'],
          ['title_year', 'identifier'],
          [' %}', 'keyword.control.jinja2'],
        ),
        10,
        values,
        new Set(['title_year']),
      ),
    ).toBeNull()
  })

  it('preserves JSON values and resolves only static array and object access', () => {
    const values = { rows: [{ enabled: false, count: 0, missing: null, empty: '' }] }
    for (const [key, value] of Object.entries(values.rows[0])) {
      const input = tokens(
        ['{{ ', 'constant.language.jinja2'],
        ['rows', 'identifier'],
        ['[', 'paren.lparen'],
        ['0', 'constant.numeric'],
        [']', 'paren.rparen'],
        ['.', 'punctuation.operator.jinja2'],
        [key, 'identifier'],
        [' }}', 'constant.language.jinja2'],
      )
      expect(resolveTemplateHover(input, 12, values)).toMatchObject({ path: `rows[0].${key}`, value })
    }
    expect(
      resolveTemplateHover(
        tokens(['rows', 'identifier'], ['.', 'punctuation.operator.jinja2'], ['constructor', 'identifier']),
        6,
        values,
      ),
    ).toBeNull()
    expect(
      resolveTemplateHover(
        tokens(['rows', 'identifier'], ['[', 'paren.lparen'], ['index', 'identifier'], [']', 'paren.rparen']),
        7,
        { ...values, index: 0 },
      ),
    ).toBeNull()
    expect(resolveTemplateHover(tokens(['rows', 'text']), 2, values)).toBeNull()
    expect(resolveTemplateHover(tokens(['rows', 'comment.block.jinja2']), 2, values)).toBeNull()
    expect(resolveTemplateHover(tokens(['rows', 'string']), 2, values)).toBeNull()
    expect(resolveTemplateHover(tokens(['rows', 'identifier'], ['(', 'paren.lparen']), 2, values)).toBeNull()
  })

  it('resolves static quoted keys but never calls members or filters', () => {
    const values = { media: { title: '<script>alert(1)</script>' }, title: 'filter name' }
    expect(
      resolveTemplateHover(
        tokens(['media', 'identifier'], ['[', 'paren.lparen'], ['"title"', 'string'], [']', 'paren.rparen']),
        2,
        values,
      )?.value,
    ).toEqual(values.media)
    expect(
      resolveTemplateHover(
        tokens(['media', 'identifier'], ['.', 'punctuation.operator.jinja2'], ['title', 'variable.language.jinja2']),
        7,
        values,
      )?.value,
    ).toBe(values.media.title)
    expect(
      resolveTemplateHover(
        tokens(
          ['media', 'identifier'],
          ['.', 'punctuation.operator.jinja2'],
          ['title', 'variable.language.jinja2'],
          ['(', 'paren.lparen'],
        ),
        7,
        values,
      ),
    ).toBeNull()
    expect(
      resolveTemplateHover(
        tokens(['media', 'identifier'], ['|', 'keyword.operator.other.jinja2'], ['title', 'identifier']),
        7,
        values,
      ),
    ).toBeNull()
  })

  it('tracks template locals and separates full hover values from bounded previews', () => {
    expect([...templateLocalNames('{% for episode in episodes %}{{ episode.title }}{% endfor %}')]).toEqual(['episode'])
    expect([...templateLocalNames('{% macro title_year() %}local{% endmacro %}')]).toEqual(['title_year'])
    expect(
      resolveTemplateHover(
        tokens(
          ['{{ ', 'constant.language.jinja2'],
          ['title_year', 'identifier'],
          ['.', 'punctuation.operator.jinja2'],
          ['name', 'identifier'],
          [' }}', 'constant.language.jinja2'],
        ),
        5,
        { title_year: { name: 'outer' } },
        templateLocalNames('{% macro title_year() %}local{% endmacro %}'),
      ),
    ).toBeNull()
    expect(formatTemplateHoverValue('')).toBe('""')
    expect(formatTemplateHoverValue(null)).toBe('null')
    const longValue = 'x'.repeat(1201)
    expect(formatTemplateHoverValue(longValue)).toBe(longValue)
    expect(formatTemplateValuePreview(longValue)).toBe(`${'x'.repeat(160)}…`)
    expect(formatTemplateValuePreview({ blocks: [{ text: 'x'.repeat(300) }] })).toBe(
      `${JSON.stringify({ blocks: [{ text: 'x'.repeat(300) }] }).slice(0, 160)}…`,
    )
    expect(formatTemplateValuePreview([{ title: 'check-in failed', text: 'x'.repeat(300) }])).toBe(
      `${JSON.stringify([{ title: 'check-in failed', text: 'x'.repeat(300) }]).slice(0, 160)}…`,
    )
  })
})
