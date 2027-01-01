import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { pathToFileURL } from 'node:url'
import postcss, { type Rule } from 'postcss'
import { compileString } from 'sass'
import { describe, expect, it } from 'vitest'

function compileResponsiveInputCss() {
  const stylesDir = resolve(cwd(), 'src/styles')
  return compileString(
    "@use 'responsive-input' as mp-responsive-input;\n@include mp-responsive-input.responsive-input;",
    {
      url: new URL(pathToFileURL(resolve(stylesDir, 'entry.scss')).href),
      loadPaths: [stylesDir],
      logger: { warn: () => undefined, debug: () => undefined },
    },
  ).css
}

function splitTopLevelSelectors(selectorList: string) {
  const result: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selectorList.length; i += 1) {
    const ch = selectorList[i]
    if (ch === '(' || ch === '[') depth += 1
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      result.push(selectorList.slice(start, i).trim())
      start = i + 1
    }
  }
  result.push(selectorList.slice(start).trim())
  return result.filter(Boolean)
}

function collectMatchingDeclarations(rules: Rule[], element: Element) {
  const declarations = new Map<string, string>()
  for (const rule of rules) {
    const selectors = splitTopLevelSelectors(rule.selector).filter(selector => !selector.includes(':has('))
    if (selectors.some(selector => element.matches(selector))) {
      rule.walkDecls(decl => {
        declarations.set(decl.prop, decl.value)
      })
    }
  }
  return declarations
}

function createMultipleControlFixture(
  kind: 'select' | 'autocomplete' | 'combobox',
  options: { dirty: boolean; focused: boolean },
) {
  const doc = document.implementation.createHTMLDocument('responsive-input-multiple')
  const root = doc.createElement('div')
  root.className = 'app-responsive-input app-responsive-input--field'

  const control = doc.createElement('div')
  control.className = 'app-responsive-input__control'

  const native = doc.createElement('div')
  native.className = `app-responsive-input__native v-${kind} v-${kind}--multiple`

  const field = doc.createElement('div')
  field.className = ['v-field', options.dirty ? 'v-field--dirty' : '', options.focused ? 'v-field--focused' : '']
    .filter(Boolean)
    .join(' ')

  const fieldInput = doc.createElement('div')
  fieldInput.className = 'v-field__input'

  const selection = doc.createElement('div')
  selection.className = `v-${kind}__selection`

  const input = doc.createElement('input')
  input.type = 'text'

  fieldInput.append(selection, input)
  field.append(fieldInput)
  native.append(field)
  control.append(native)
  root.append(control)
  doc.body.append(root)

  return { fieldInput, selection, input }
}

describe('mobile responsive input actions', () => {
  it('keeps functional trailing controls without restoring decorative icons', () => {
    const responsiveInputStyles = readFileSync(resolve(cwd(), 'src/styles/_responsive-input.scss'), 'utf8')
    const commonStyles = readFileSync(resolve(cwd(), 'src/styles/common.scss'), 'utf8')

    expect(commonStyles).toContain('@include mp-responsive-input.responsive-input;')
    expect(responsiveInputStyles).toMatch(
      /\.app-responsive-input__native \.v-field__clearable,\s*\.app-responsive-input__native\s+\.v-field__append-inner:has\([\s\S]*?\)\s*\{\s*display: inline-flex;/,
    )
    expect(responsiveInputStyles).toContain("[role='button']:not(")
    expect(responsiveInputStyles).toContain('.v-select__menu-icon')
    expect(responsiveInputStyles).toContain('.v-autocomplete__menu-icon')
    expect(responsiveInputStyles).toContain('.v-combobox__menu-icon')
    expect(responsiveInputStyles).not.toContain('app-responsive-input--keep-append-action')
  })

  it('aligns multi-select selections symmetrically and stops trailing search inputs from displacing the last row', () => {
    const rules: Rule[] = []
    postcss.parse(compileResponsiveInputCss()).walkRules(rule => {
      if (rule.parent?.type === 'root') rules.push(rule)
    })

    for (const kind of ['select', 'autocomplete', 'combobox'] as const) {
      const dirtyIdle = createMultipleControlFixture(kind, { dirty: true, focused: false })
      const fieldInputDecls = collectMatchingDeclarations(rules, dirtyIdle.fieldInput)
      const selectionDecls = collectMatchingDeclarations(rules, dirtyIdle.selection)

      expect(fieldInputDecls.get('flex-wrap')).toBe('wrap')
      expect(fieldInputDecls.get('gap')).toBe('0.25rem')
      expect(selectionDecls.get('margin-inline')).toBe('0')
      expect(selectionDecls.get('block-size')).toBe('auto')
      expect(selectionDecls.get('max-inline-size')).toBe('100%')
    }

    for (const kind of ['autocomplete', 'combobox'] as const) {
      const dirtyIdle = createMultipleControlFixture(kind, { dirty: true, focused: false })
      const idleInputDecls = collectMatchingDeclarations(rules, dirtyIdle.input)
      expect(idleInputDecls.get('position')).toBe('absolute')
      expect(idleInputDecls.get('flex')).toBe('0 0 0')
      expect(idleInputDecls.get('opacity')).toBe('0')
      expect(idleInputDecls.get('pointer-events')).toBe('none')

      const dirtyFocused = createMultipleControlFixture(kind, { dirty: true, focused: true })
      const focusedInputDecls = collectMatchingDeclarations(rules, dirtyFocused.input)
      expect(focusedInputDecls.get('position')).toBeUndefined()
      expect(focusedInputDecls.get('flex')).toBe('1 0 100%')
      expect(focusedInputDecls.get('inline-size')).toBe('100%')

      const cleanIdle = createMultipleControlFixture(kind, { dirty: false, focused: false })
      const cleanInputDecls = collectMatchingDeclarations(rules, cleanIdle.input)
      expect(cleanInputDecls.get('position')).toBeUndefined()
      expect(cleanInputDecls.get('opacity')).toBeUndefined()
    }
  })
})
