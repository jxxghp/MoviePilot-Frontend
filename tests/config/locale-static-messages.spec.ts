import { describe, expect, it } from 'vitest'
import { compactLocaleMessages } from '../../scripts/locale-static-messages'

describe('生产词典静态消息压缩', () => {
  it('保留转义字符和独立的节点结构，插值与复数继续使用编译器输出', () => {
    const text = JSON.stringify('MoviePilot "简体中文"\n$1\\')
    const message = '{"t":0,"b":{"t":2,"i":[{"t":3}],"s":' + text + '}}'
    const dynamic = '  "prompt": {"t":0,"b":{"t":2,"i":[{"t":4,"k":"name"}]}},'
    const plural = '  "count": {"t":0,"b":{"t":1,"c":[]}},'
    const input = [
      'const resource = {',
      '  "title": ' + message + ',',
      dynamic,
      plural,
      '  "other": ' + message,
      '}',
      'export default resource',
    ].join('\n')
    const compacted = compactLocaleMessages(input)
    expect(compacted).toContain('return {t:0,b:{t:2,i:[{t:3}],s}}')
    expect(compacted).toContain('  "title": staticMessage(' + text + '),')
    expect(compacted).toContain('  "other": staticMessage(' + text + ')\n}')
    expect(compacted).toContain(dynamic)
    expect(compacted).toContain(plural)
  })

  it('编译格式发生改变时保留原文', () => {
    const source = 'const resource = {\n  "title": {"t":0,"b":{"t":2,"s":"title"}}\n}\nexport default resource'
    expect(compactLocaleMessages(source)).toBe(source)
  })
})
