import type { NotificationTemplate, NotificationTemplateDefaults } from '@/api/notificationTemplateTypes'
import {
  createNotificationTemplateDraft,
  isNotificationTemplate,
  isNotificationTemplateDefaults,
  isNotificationTemplates,
  serializeNotificationTemplateDraft,
} from '@/utils/notificationTemplateDraft'
import { describe, expect, expectTypeOf, it } from 'vitest'

describe('notification template draft', () => {
  it('keeps absent fields inherited and explicitly empty custom fields present', () => {
    const draft = createNotificationTemplateDraft({ title: '', rich_message: '' })
    expect(draft.title).toEqual({ custom: true, value: '' })
    expect(draft.text).toEqual({ custom: false, value: '' })
    expect(draft.rich_message).toEqual({ custom: true, value: '' })
    expect(serializeNotificationTemplateDraft(draft)).toEqual({ title: '', rich_message: '' })
  })

  it('preserves Jinja, whitespace, Unicode and literal escapes without parsing or normalization', () => {
    const template = {
      title: '{{ title_year | default("未命名") }}',
      text: '{% for item in items %}{{ item.name }}{% endfor %}\\n\n中文',
      rich_message: '  <b>{{ title_year }}</b>\n**literal Markdown is not migrated**\n ',
    }
    expect(serializeNotificationTemplateDraft(createNotificationTemplateDraft(template))).toEqual(template)
  })

  it('restores inheritance by omitting a field while retaining its unsaved input for toggling back', () => {
    const draft = createNotificationTemplateDraft({ title: 'custom', text: '' })
    draft.title.custom = false
    draft.text.custom = false
    expect(serializeNotificationTemplateDraft(draft)).toEqual({})
    draft.title.custom = true
    expect(serializeNotificationTemplateDraft(draft)).toEqual({ title: 'custom' })
  })

  it('omits inherited rich content and preserves a custom rich body without extra metadata', () => {
    for (const template of [{}, { title: '', text: '' }]) {
      const draft = createNotificationTemplateDraft(template)
      expect(draft.rich_message.custom).toBe(false)
      expect(serializeNotificationTemplateDraft(draft)).toEqual(template)
    }
    const template = { rich_message: '<b>{{ title_year }}</b>' }
    expect(serializeNotificationTemplateDraft(createNotificationTemplateDraft(template))).toEqual(template)
  })

  it('omits restored rich content and retains unsaved HTML for re-enabling', () => {
    const draft = createNotificationTemplateDraft({ rich_message: '<b>custom</b>' })
    draft.rich_message.custom = false
    expect(serializeNotificationTemplateDraft(draft)).toEqual({})
    expect(draft.rich_message.value).toBe('<b>custom</b>')
    draft.rich_message.custom = true
    expect(serializeNotificationTemplateDraft(draft)).toEqual({ rich_message: '<b>custom</b>' })
  })

  it('writes an explicit empty rich field when customization is enabled', () => {
    const draft = createNotificationTemplateDraft({})
    draft.rich_message.custom = true
    expect(serializeNotificationTemplateDraft(draft)).toEqual({ rich_message: '' })
  })

  it('exposes only the three content fields in custom templates and defaults', () => {
    expectTypeOf<keyof NotificationTemplate>().toEqualTypeOf<'title' | 'text' | 'rich_message'>()
    expectTypeOf<keyof NotificationTemplateDefaults>().toEqualTypeOf<'title' | 'text' | 'rich_message'>()
  })

  it.each(['title', 'text', 'rich_message'] as const)('rejects null %s at read and serialization boundaries', field => {
    const template = { [field]: null }
    expect(isNotificationTemplate(template)).toBe(false)
    expect(() => createNotificationTemplateDraft(template as NotificationTemplate)).toThrow(
      'Invalid notification template',
    )
    const draft = createNotificationTemplateDraft({})
    Object.assign(draft[field], { custom: true, value: null })
    expect(() => serializeNotificationTemplateDraft(draft)).toThrow('Invalid notification template')
  })

  it.each([
    null,
    [],
    '',
    '{}',
    "{'title': 'old'}",
    { title: null },
    { text: 1 },
    { rich_message: false },
    { image: 'x' },
  ])('rejects old source strings, delivery fields and non-string field values: %j', value => {
    expect(isNotificationTemplate(value)).toBe(false)
    expect(isNotificationTemplateDefaults(value)).toBe(false)
    expect(isNotificationTemplates({ downloadAdded: value })).toBe(false)
    expect(() => createNotificationTemplateDraft(value as NotificationTemplate)).toThrow(
      'Invalid notification template',
    )
  })

  it.each(['**{{ title_year }}**', '<b>{{ title_year }}</b>'])(
    'preserves system and plugin default source %s without interpreting its format',
    rich_message => {
      expect(isNotificationTemplateDefaults({ title: '', text: '{{ title_year }}', rich_message })).toBe(true)
    },
  )

  it('accepts only fixed scenes and structured content in the single configuration map', () => {
    expect(isNotificationTemplates({})).toBe(true)
    expect(isNotificationTemplates({ organizeSuccess: {}, downloadAdded: { text: '' } })).toBe(true)
    expect(isNotificationTemplates({ customScene: {} })).toBe(false)
    expect(isNotificationTemplates({ subscribeAdded: null })).toBe(false)
    expect(isNotificationTemplates({ subscribeComplete: '{}' })).toBe(false)
  })
})
